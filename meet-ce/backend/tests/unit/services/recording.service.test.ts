import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { ParticipantInfo_Kind } from '@livekit/protocol';
import type { MeetRecordingInfo } from '@openvidu-meet/typings';
import { MeetRecordingAutoStartMode, MeetRecordingLayout, MeetRecordingStatus } from '@openvidu-meet/typings';
import type { ParticipantInfo, Room, StartEgressRequest } from 'livekit-server-sdk';
import { EgressInfo, EgressStatus } from 'livekit-server-sdk';
import { PassThrough, Readable } from 'stream';
import {
	errorLivekitNotAvailable,
	errorRecordingAlreadyStopped,
	errorRecordingStopInProgress
} from '../../../src/models/error.model.js';
import type { RedisLockRegistryEntry } from '../../../src/models/redis-lock.model.js';
import { RecordingService } from '../../../src/services/recording.service.js';

const noopLogger = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {}, verbose: () => {} };

const RECORDING_ID = 'room-1--EG_1--uid1';

const recordingEgress = (status: EgressStatus) =>
	new EgressInfo({ egressId: 'EG_1', roomName: 'room-1', status, fileResults: [{ filename: 'room-1--uid1.mp4' }] });

class FakeLiveKitService {
	egressQueries = 0;
	stops: string[] = [];

	constructor(private inProgress: EgressInfo[]) {}

	async getInProgressRecordingsEgress(): Promise<EgressInfo[]> {
		this.egressQueries++;
		return this.inProgress;
	}

	async getEgress(): Promise<EgressInfo[]> {
		return this.inProgress;
	}

	async stopEgressIfRunning(egressId: string): Promise<EgressInfo> {
		this.stops.push(egressId);
		return this.inProgress[0];
	}
}

class FakeRecordingRepository {
	constructor(private statuses: Record<string, MeetRecordingStatus> = {}) {}

	async findByRecordingId(recordingId: string) {
		const status = this.statuses[recordingId];
		return status ? { recordingId, status } : null;
	}
}

const LOCK_UID = 'a1b2c3d4e5';

const recordingLock = ({ uid = LOCK_UID, age = 60_000 } = {}): RedisLockRegistryEntry => ({
	registryKey: 'registry',
	payload: uid,
	data: {
		resources: ['ov_meet_lock:recording_active_room-1'],
		value: `${uid}f6a7b8c9d0e1f2a3b4c5d6`,
		expiration: 9e15,
		createdAt: Date.now() - age
	}
});

class FakeMutexService {
	released: RedisLockRegistryEntry[] = [];

	constructor(public holder: RedisLockRegistryEntry | null = recordingLock()) {}

	async getRegistryEntry(): Promise<RedisLockRegistryEntry | null> {
		return this.holder;
	}

	async releaseWithRegistry(lock: RedisLockRegistryEntry): Promise<void> {
		this.released.push(lock);
	}
}

const buildService = (
	livekit: FakeLiveKitService,
	mutex: FakeMutexService,
	recordings = new FakeRecordingRepository()
) =>
	new RecordingService(
		...([livekit, mutex, recordings, {}, {}, {}, {}, {}, noopLogger] as unknown as ConstructorParameters<
			typeof RecordingService
		>)
	);

/**
 * B3 (MEET-BRANCH-AUDIT-FINDINGS.md): the release check used to only look at EGRESS_ACTIVE, so a
 * duplicate/stale `egress_ended` for a previous egress arriving while a *new* one is still
 * EGRESS_STARTING released the lock — a concurrent request could then re-acquire it and start a
 * second recording. It must treat STARTING and ENDING as "still in progress" too.
 */
describe('RecordingService.releaseRecordingLockIfNoEgress — B3: STARTING egress must block release', () => {
	it('releases the lock when there is no recording egress at all', async () => {
		const mutex = new FakeMutexService();
		const service = buildService(new FakeLiveKitService([]), mutex);

		await service.releaseRecordingLockIfNoEgress('room-1');

		expect(mutex.released).toEqual([mutex.holder]);
	});

	it('keeps the lock held while a new egress is still STARTING, not just ACTIVE', async () => {
		const mutex = new FakeMutexService();
		const service = buildService(new FakeLiveKitService([recordingEgress(EgressStatus.EGRESS_STARTING)]), mutex);

		await service.releaseRecordingLockIfNoEgress('room-1');

		expect(mutex.released).toEqual([]);
	});

	it('keeps the lock held for an ENDING egress', async () => {
		const mutex = new FakeMutexService();
		const service = buildService(new FakeLiveKitService([recordingEgress(EgressStatus.EGRESS_ENDING)]), mutex);

		await service.releaseRecordingLockIfNoEgress('room-1');

		expect(mutex.released).toEqual([]);
	});

	it('keeps the lock held for an ACTIVE egress', async () => {
		const mutex = new FakeMutexService();
		const service = buildService(new FakeLiveKitService([recordingEgress(EgressStatus.EGRESS_ACTIVE)]), mutex);

		await service.releaseRecordingLockIfNoEgress('room-1');

		expect(mutex.released).toEqual([]);
	});
});

/**
 * S6 (MEET-API-CONTRACT-AUDIT-FINDINGS.md): every meeting end asks for the release, so a room that
 * never recorded used to reach the registry and log a WARN for a lock nobody ever took.
 */
describe('RecordingService.releaseRecordingLockIfNoEgress - S6: a lock nobody holds is not released', () => {
	it('returns before querying LiveKit or the registry when the lock is not held', async () => {
		const livekit = new FakeLiveKitService([]);
		const mutex = new FakeMutexService(null);
		const service = buildService(livekit, mutex);

		await service.releaseRecordingLockIfNoEgress('room-1');

		expect(livekit.egressQueries).toBe(0);
		expect(mutex.released).toEqual([]);
	});

	it('still releases a held lock', async () => {
		const livekit = new FakeLiveKitService([]);
		const mutex = new FakeMutexService();
		const service = buildService(livekit, mutex);

		await service.releaseRecordingLockIfNoEgress('room-1');

		expect(livekit.egressQueries).toBe(1);
		expect(mutex.released).toEqual([mutex.holder]);
	});
});

describe('RecordingService.releaseRecordingLockIfNoEgress (a release never frees the lock of the next recording)', () => {
	it('releases the lock it read before checking the egresses, not the one taken meanwhile', async () => {
		const livekit = new FakeLiveKitService([]);
		const lock = recordingLock();
		const mutex = new FakeMutexService(lock);
		const service = buildService(livekit, mutex);
		livekit.getInProgressRecordingsEgress = async () => {
			mutex.holder = recordingLock({ uid: 'ffffffffff' });
			return [];
		};

		await service.releaseRecordingLockIfNoEgress('room-1');

		expect(mutex.released).toEqual([lock]);
	});

	it.each([
		['when a meeting ends', undefined],
		['when an earlier recording ends', RECORDING_ID]
	])('keeps the lock of a start LiveKit has not accepted yet %s', async (_case, endedRecordingId) => {
		const mutex = new FakeMutexService(recordingLock({ age: 29_000 }));
		const service = buildService(new FakeLiveKitService([]), mutex);

		await service.releaseRecordingLockIfNoEgress('room-1', endedRecordingId);

		expect(mutex.released).toEqual([]);
	});

	it('releases the lock of a recording that ends right after its start', async () => {
		const mutex = new FakeMutexService(recordingLock({ age: 0 }));
		const service = buildService(new FakeLiveKitService([]), mutex);

		await service.releaseRecordingLockIfNoEgress('room-1', `room-1--EG_1--${LOCK_UID}`);

		expect(mutex.released).toEqual([mutex.holder]);
	});
});

/**
 * LiveKit keeps listing as in progress an egress whose egress service died, and Meet ends that
 * recording itself, so a recording in progress is one that LiveKit and Meet both still run.
 */
describe('RecordingService.getInProgressEgresses (an egress LiveKit lists after its service died)', () => {
	it('leaves out an egress whose recording Meet has already ended', async () => {
		const service = buildService(
			new FakeLiveKitService([recordingEgress(EgressStatus.EGRESS_ACTIVE)]),
			new FakeMutexService(),
			new FakeRecordingRepository({ [RECORDING_ID]: MeetRecordingStatus.FAILED })
		);

		await expect(service.getInProgressEgresses('room-1')).resolves.toEqual([]);
	});

	it.each([
		['is still in progress in Meet', { [RECORDING_ID]: MeetRecordingStatus.ACTIVE }],
		['Meet has not saved yet, which is still starting', {}]
	])('keeps an egress whose recording %s', async (_case, statuses) => {
		const egress = recordingEgress(EgressStatus.EGRESS_ACTIVE);
		const service = buildService(
			new FakeLiveKitService([egress]),
			new FakeMutexService(),
			new FakeRecordingRepository(statuses)
		);

		await expect(service.getInProgressEgresses('room-1')).resolves.toEqual([egress]);
	});

	it('releases the lock of a room whose listed egress belongs to a recording Meet has ended', async () => {
		const mutex = new FakeMutexService();
		const service = buildService(
			new FakeLiveKitService([recordingEgress(EgressStatus.EGRESS_ACTIVE)]),
			mutex,
			new FakeRecordingRepository({ [RECORDING_ID]: MeetRecordingStatus.FAILED })
		);

		await service.releaseRecordingLockIfNoEgress('room-1');

		expect(mutex.released).toEqual([mutex.holder]);
	});

	it('answers 409 to a stop of that recording without stopping its egress', async () => {
		const livekit = new FakeLiveKitService([recordingEgress(EgressStatus.EGRESS_ACTIVE)]);
		const service = new RecordingService(
			...([
				livekit,
				{ withLock: async (_key: string, _ttl: number, task: () => Promise<unknown>) => task() },
				new FakeRecordingRepository({ [RECORDING_ID]: MeetRecordingStatus.FAILED }),
				{},
				{},
				{},
				{},
				{},
				noopLogger
			] as unknown as ConstructorParameters<typeof RecordingService>)
		);

		await expect(service.stopRecording(RECORDING_ID)).rejects.toMatchObject({ statusCode: 409 });

		expect(livekit.stops).toEqual([]);
	});
});

const ROOM_ID = 'room-1';
const MEETING_ID = 'RM_meeting_1';

class FakeStartLiveKitService {
	egressStarts: string[] = [];
	egressQueries = 0;
	inProgress: Partial<EgressInfo>[] = [];

	async startEgress({ roomName }: StartEgressRequest): Promise<never> {
		this.egressStarts.push(roomName);
		throw new Error('unexpected egress start');
	}

	async getInProgressRecordingsEgress(): Promise<EgressInfo[]> {
		this.egressQueries++;
		return this.inProgress as EgressInfo[];
	}

	async listRoomParticipants(): Promise<ParticipantInfo[]> {
		return [];
	}
}

class FakeLockMutexService {
	readonly lock = recordingLock({ age: 0 });
	released: RedisLockRegistryEntry[] = [];
	acquirable = true;

	async lockExists(): Promise<boolean> {
		return !this.acquirable;
	}

	async acquireWithRegistry(): Promise<RedisLockRegistryEntry | null> {
		return this.acquirable ? this.lock : null;
	}

	async releaseWithRegistry(lock: RedisLockRegistryEntry): Promise<void> {
		this.released.push(lock);
	}
}

class FakeAutoStartState {
	reads: [string, string][] = [];
	thresholdReached = true;

	constructor(private disabled: boolean) {}

	async isDisabled(roomId: string, meetingId: string): Promise<boolean> {
		this.reads.push([roomId, meetingId]);
		return this.disabled;
	}

	hasReachedAutoStartThreshold(): boolean {
		return this.thresholdReached;
	}
}

class FakeFrontendEventService {
	signals: unknown[][] = [];

	async sendRecordingUpdatedSignal(...args: unknown[]): Promise<void> {
		this.signals.push(args);
	}
}

const buildStartService = (latchDisabled: boolean) => {
	const livekit = new FakeStartLiveKitService();
	const mutex = new FakeLockMutexService();
	const frontendEvents = new FakeFrontendEventService();
	const latch = new FakeAutoStartState(latchDisabled);
	const service = new RecordingService(
		...([livekit, mutex, {}, {}, {}, frontendEvents, latch, {}, noopLogger] as unknown as ConstructorParameters<
			typeof RecordingService
		>)
	);
	return { service, livekit, mutex, frontendEvents, latch };
};

// Cuts the flow short right after the latch recheck, before the room is read.
const failAtRoomValidation = (service: RecordingService) => {
	(service as unknown as { validateRoomForStartRecording: () => Promise<never> }).validateRoomForStartRecording =
		async () => {
			throw new Error('reached room validation');
		};
};

/**
 * B8 (MEET-BRANCH-AUDIT-FINDINGS.md): the deliberate-stop latch used to be read only before
 * acquiring the recording_active lock, so a stop completing in the gap let a join acquire the
 * freed lock and restart past the latch. An auto-start now re-checks the latch under the lock —
 * a stop writes it before its egress_ended releases the lock, so it is always visible there.
 */
describe('RecordingService.startRecording — B8: the deliberate-stop latch is re-checked under the lock', () => {
	it('aborts an auto-start whose latch was written after the caller pre-checked it, releasing the lock', async () => {
		const { service, livekit, mutex, frontendEvents, latch } = buildStartService(true);

		const start = service.startRecording(ROOM_ID, undefined, MEETING_ID);
		await expect(start).rejects.toThrow(`Recording auto-start in room '${ROOM_ID}' is disabled`);
		await expect(start).rejects.toMatchObject({ statusCode: 409 });

		expect(latch.reads).toEqual([[ROOM_ID, MEETING_ID]]);
		expect(livekit.egressStarts).toEqual([]);
		expect(frontendEvents.signals).toEqual([]);
		expect(mutex.released).toEqual([mutex.lock]);
	});

	it('lets an auto-start proceed while the latch is clear', async () => {
		const { service, latch } = buildStartService(false);
		failAtRoomValidation(service);

		await expect(service.startRecording(ROOM_ID, undefined, MEETING_ID)).rejects.toThrow('reached room validation');

		expect(latch.reads).toEqual([[ROOM_ID, MEETING_ID]]);
	});

	it('never consults the latch for a manual start', async () => {
		const { service, latch } = buildStartService(true);
		failAtRoomValidation(service);

		await expect(service.startRecording(ROOM_ID)).rejects.toThrow('reached room validation');

		expect(latch.reads).toEqual([]);
	});

	it('startAutoRecordingIfNeeded hands the meeting sid to startRecording for the under-lock recheck', async () => {
		const { service } = buildStartService(false);
		Object.assign(service, {
			roomRepository: {
				findByRoomId: async () => ({
					config: {
						recording: {
							enabled: true,
							autoStart: MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS
						},
						e2ee: { enabled: false }
					}
				})
			}
		});

		let startArgs: unknown[] | undefined;
		service.startRecording = async (...args) => {
			startArgs = args;
			return { recordingId: 'rec-1' } as Awaited<ReturnType<RecordingService['startRecording']>>;
		};

		await service.startAutoRecordingIfNeeded(
			{ name: ROOM_ID, sid: MEETING_ID } as Room,
			{ identity: 'participant-1' } as ParticipantInfo
		);

		expect(startArgs).toEqual([ROOM_ID, undefined, MEETING_ID]);
	});
});

describe('RecordingService.startRecording (the guards that say no)', () => {
	it('answers 409 without asking LiveKit for an egress when the room is already recording', async () => {
		const { service, livekit, mutex } = buildStartService(false);
		mutex.acquirable = false;

		await expect(service.startRecording(ROOM_ID)).rejects.toMatchObject({ statusCode: 409 });

		expect(livekit.egressStarts).toEqual([]);
	});
});

describe('RecordingService.startRecording (the recording is named after its lock)', () => {
	it('requests a file whose uid comes from the lock, so the end of the recording recognizes it', async () => {
		const { service, livekit } = buildStartService(false);
		const requests: StartEgressRequest[] = [];
		Object.assign(service, {
			validateRoomForStartRecording: async () => ({}),
			blobStorageService: { getRecordingOutputPath: (_roomId: string, name: string) => `recordings/${name}.mp4` },
			roomRepository: { findByRoomId: async () => ({ roomName: 'Room 1' }) }
		});
		Object.assign(livekit, {
			startEgress: async (request: StartEgressRequest) => {
				requests.push(request);
				return new EgressInfo({
					egressId: 'EG_1',
					roomName: ROOM_ID,
					request: { case: 'egress', value: request }
				});
			}
		});

		const { recordingId } = await service.startRecording(ROOM_ID);

		expect(recordingId).toBe(`${ROOM_ID}--EG_1--${LOCK_UID}`);
		expect(requests).toHaveLength(1);
	});
});

describe('RecordingService.startRecording (a failed start releases the room hold)', () => {
	it('releases the hold without asking the media server when it fails before requesting the egress', async () => {
		const { service, livekit, mutex } = buildStartService(false);
		(service as unknown as { validateRoomForStartRecording: () => Promise<never> }).validateRoomForStartRecording =
			async () => {
				throw errorLivekitNotAvailable();
			};

		await expect(service.startRecording(ROOM_ID)).rejects.toMatchObject({ statusCode: 503 });

		expect(livekit.egressQueries).toBe(0);
		expect(mutex.released).toEqual([mutex.lock]);
	});

	it('releases its own hold when the media server refuses the egress', async () => {
		const { service, livekit, mutex } = buildStartService(false);
		Object.assign(service, {
			validateRoomForStartRecording: async () => ({}),
			generateFileOutputFromRequest: () => ({})
		});

		await expect(service.startRecording(ROOM_ID)).rejects.toThrow('unexpected egress start');

		expect(livekit.egressQueries).toBe(1);
		expect(mutex.released).toEqual([mutex.lock]);
	});

	it('answers the error of the start, keeping the hold, when the egresses cannot be listed either', async () => {
		const { service, livekit, mutex } = buildStartService(false);
		Object.assign(service, {
			validateRoomForStartRecording: async () => ({}),
			generateFileOutputFromRequest: () => ({})
		});
		livekit.getInProgressRecordingsEgress = async () => Promise.reject(new Error('LiveKit down'));

		await expect(service.startRecording(ROOM_ID)).rejects.toThrow('unexpected egress start');

		expect(mutex.released).toEqual([]);
	});

	it('keeps the hold while the media server reports an egress the failed request left behind', async () => {
		const { service, livekit, mutex } = buildStartService(false);
		Object.assign(service, {
			validateRoomForStartRecording: async () => ({}),
			generateCompositeOptionsFromRequest: () => ({}),
			generateFileOutputFromRequest: () => ({})
		});
		livekit.inProgress = [{ egressId: 'EG_1' }];

		await expect(service.startRecording(ROOM_ID)).rejects.toThrow('unexpected egress start');

		expect(livekit.egressQueries).toBe(1);
		expect(mutex.released).toEqual([]);
	});
});

describe('RecordingService.startAutoRecordingIfNeeded (the guards that say no)', () => {
	const autoStartMode = MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS;

	const buildAutoStartService = (config: unknown, latchDisabled = false) => {
		const { service, livekit, mutex, latch } = buildStartService(latchDisabled);
		Object.assign(service, {
			roomRepository: { findByRoomId: async () => ({ config }) }
		});

		const starts: unknown[][] = [];
		service.startRecording = async (...args) => {
			starts.push(args);
			return { recordingId: 'rec-1' } as Awaited<ReturnType<RecordingService['startRecording']>>;
		};

		const start = () =>
			service.startAutoRecordingIfNeeded(
				{ name: ROOM_ID, sid: MEETING_ID } as Room,
				{ identity: 'participant-1' } as ParticipantInfo
			);

		return { start, starts, latch, livekit, mutex };
	};

	it.each([
		['recording is off for the room', { enabled: false, autoStart: autoStartMode }, { enabled: false }],
		['the room does not auto-start', { enabled: true, autoStart: null }, { enabled: false }],
		['the meeting is end-to-end encrypted', { enabled: true, autoStart: autoStartMode }, { enabled: true }]
	])('does not start a recording when %s', async (_case, recording, e2ee) => {
		const { start, starts } = buildAutoStartService({ recording, e2ee });

		await start();

		expect(starts).toEqual([]);
	});

	it('does not start again after a deliberate stop in the same meeting', async () => {
		const { start, starts } = buildAutoStartService(
			{ recording: { enabled: true, autoStart: autoStartMode }, e2ee: { enabled: false } },
			true
		);

		await start();

		expect(starts).toEqual([]);
	});

	it('neither lists the participants nor tries to start while the room is already recording', async () => {
		const { start, starts, livekit, mutex } = buildAutoStartService({
			recording: { enabled: true, autoStart: autoStartMode },
			e2ee: { enabled: false }
		});
		mutex.acquirable = false;
		const listRoomParticipants = jest.spyOn(livekit, 'listRoomParticipants');

		await start();

		expect(listRoomParticipants).not.toHaveBeenCalled();
		expect(starts).toEqual([]);
	});

	it('does not start before the meeting reaches the threshold of the configured preset', async () => {
		const { start, starts, latch } = buildAutoStartService({
			recording: { enabled: true, autoStart: autoStartMode },
			e2ee: { enabled: false }
		});
		latch.thresholdReached = false;

		await start();

		expect(starts).toEqual([]);
	});
});

describe('RecordingService.startAutoRecordingIfNeeded (who counts towards the threshold)', () => {
	it('counts the people in the meeting, never its recorders or agents', async () => {
		const { service, livekit, latch } = buildStartService(false);
		Object.assign(service, {
			roomRepository: {
				findByRoomId: async () => ({
					config: {
						recording: {
							enabled: true,
							autoStart: MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS
						},
						e2ee: { enabled: false }
					}
				})
			}
		});
		const person = { identity: 'participant-1', kind: ParticipantInfo_Kind.STANDARD } as ParticipantInfo;
		livekit.listRoomParticipants = async () => [
			person,
			{ identity: 'EG_1', kind: ParticipantInfo_Kind.EGRESS } as ParticipantInfo,
			{ identity: 'agent-1', kind: ParticipantInfo_Kind.AGENT } as ParticipantInfo
		];
		const threshold = jest.fn((..._args: unknown[]) => false);
		latch.hasReachedAutoStartThreshold = threshold;

		await service.startAutoRecordingIfNeeded({ name: ROOM_ID, sid: MEETING_ID } as Room, person);

		expect(threshold).toHaveBeenCalledWith(ROOM_ID, expect.anything(), person, [person]);
	});
});

describe('RecordingService.finishRecording', () => {
	const ended = {
		recordingId: `room-1--EG_1--${LOCK_UID}`,
		roomId: 'room-1',
		status: MeetRecordingStatus.ABORTED
	};

	const buildFinishService = ({
		stored = true,
		livekit = new FakeLiveKitService([]),
		announce = async (_recording: MeetRecordingInfo) => {}
	} = {}) => {
		let status = stored ? MeetRecordingStatus.ACTIVE : undefined;
		const repository = {
			replaceInProgress: async (recording: MeetRecordingInfo) => {
				if (status !== MeetRecordingStatus.ACTIVE) return null;

				status = recording.status;
				return recording;
			},
			findByRecordingId: async () => (status ? { status } : null)
		};
		const events: unknown[][] = [];
		const mutex = new FakeMutexService(recordingLock({ age: 0 }));
		mutex.releaseWithRegistry = async (lock: RedisLockRegistryEntry) => {
			events.push(['release', lock.data.resources[0]]);
		};
		const frontendEvents = {
			sendRecordingUpdatedSignal: async (...args: unknown[]) => {
				events.push(['signal', ...args]);
			}
		};
		const webhookDispatcher = {
			sendRecordingEndedWebhook: (recording: MeetRecordingInfo) => events.push(['webhook', recording])
		};
		const service = new RecordingService(
			...([
				livekit,
				mutex,
				repository,
				{},
				{},
				frontendEvents,
				{},
				webhookDispatcher,
				noopLogger,
				{},
				{},
				{
					announceRecording: async (recording: MeetRecordingInfo) => {
						events.push(['announce', recording]);
						await announce(recording);
					}
				}
			] as unknown as ConstructorParameters<typeof RecordingService>)
		);
		return { service, events };
	};

	it('releases the room hold, then reports the end it stores: webhook and in-meeting signal', async () => {
		const { service, events } = buildFinishService();

		expect(await service.finishRecording(ended as MeetRecordingInfo)).toBe(true);

		expect(events).toEqual([
			['release', expect.stringContaining('room-1')],
			['webhook', ended],
			['signal', 'room-1', ended]
		]);
	});

	it('neither reports nor releases again for a recording that had already ended', async () => {
		const { service, events } = buildFinishService();
		await service.finishRecording(ended as MeetRecordingInfo);
		events.length = 0;

		expect(await service.finishRecording(ended as MeetRecordingInfo)).toBe(false);

		expect(events).toEqual([]);
	});

	it('releases the room hold, reporting nothing, for the end of a recording that was never stored', async () => {
		const { service, events } = buildFinishService({ stored: false });

		expect(await service.finishRecording(ended as MeetRecordingInfo)).toBe(false);

		expect(events).toEqual([['release', expect.stringContaining('room-1')]]);
	});

	it('announces a complete recording in the chat after reporting its end', async () => {
		const { service, events } = buildFinishService();
		const complete = { ...ended, status: MeetRecordingStatus.COMPLETE } as MeetRecordingInfo;

		await service.finishRecording(complete);

		expect(events.slice(1)).toEqual([
			['webhook', complete],
			['signal', 'room-1', complete],
			['announce', complete]
		]);
	});

	it.each([MeetRecordingStatus.FAILED, MeetRecordingStatus.ABORTED, MeetRecordingStatus.LIMIT_REACHED])(
		'does not announce a recording that ends %s',
		async (status) => {
			const { service, events } = buildFinishService();

			await service.finishRecording({ ...ended, status } as MeetRecordingInfo);

			expect(events.map(([kind]) => kind)).not.toContain('announce');
		}
	);

	it('announces a complete recording once when its end is reported again', async () => {
		const { service, events } = buildFinishService();
		const complete = { ...ended, status: MeetRecordingStatus.COMPLETE } as MeetRecordingInfo;

		await service.finishRecording(complete);
		await service.finishRecording(complete);

		expect(events.filter(([kind]) => kind === 'announce')).toHaveLength(1);
	});

	it('still ends the recording when the notice fails', async () => {
		const { service, events } = buildFinishService({
			announce: async () => {
				throw new Error('storage unavailable');
			}
		});
		const complete = { ...ended, status: MeetRecordingStatus.COMPLETE } as MeetRecordingInfo;

		expect(await service.finishRecording(complete)).toBe(true);

		expect(events.map(([kind]) => kind)).toEqual(['release', 'webhook', 'signal', 'announce']);
	});

	it('still reports the end when the room hold cannot be checked', async () => {
		const livekit = new FakeLiveKitService([]);
		livekit.getInProgressRecordingsEgress = async () => {
			throw errorLivekitNotAvailable();
		};
		const { service, events } = buildFinishService({ livekit });

		expect(await service.finishRecording(ended as MeetRecordingInfo)).toBe(true);

		expect(events).toEqual([
			['webhook', ended],
			['signal', 'room-1', ended]
		]);
	});
});

describe('RecordingService.stopRecording', () => {
	const recordingId = 'room-1--EG_1--uid';

	const buildStopService = (egresses: Partial<EgressInfo>[]) => {
		const stopped: string[] = [];
		const livekit = {
			getEgress: async () => egresses,
			stopEgress: async (egressId: string) => stopped.push(egressId)
		};
		const mutex = { withLock: async (_key: string, _ttl: number, run: () => Promise<unknown>) => run() };
		const latch = { disabled: [] as string[], markDisabled: async (roomId: string) => latch.disabled.push(roomId) };
		const service = new RecordingService(
			...([livekit, mutex, {}, {}, {}, {}, latch, {}, noopLogger] as unknown as ConstructorParameters<
				typeof RecordingService
			>)
		);
		return { service, stopped, latch };
	};

	it('answers 409 for a recording whose egress the media server no longer knows', async () => {
		const { service, stopped, latch } = buildStopService([]);

		await expect(service.stopRecording(recordingId)).rejects.toMatchObject({
			statusCode: 409,
			message: errorRecordingAlreadyStopped(recordingId).message
		});
		expect(stopped).toEqual([]);
		expect(latch.disabled).toEqual([]);
	});

	const liveEgress = (status: EgressStatus) => new EgressInfo({ ...recordingEgress(status), roomId: 'RM_meeting' });

	it.each([
		['active', EgressStatus.EGRESS_ACTIVE],
		['starting', EgressStatus.EGRESS_STARTING]
	])(
		'stops a recording whose egress is %s, disarming the auto-start for the meeting first',
		async (_case, status) => {
			const egress = liveEgress(status);
			const { service } = buildStopService([egress]);
			const disarmed: string[][] = [];
			const stopped: string[] = [];
			Object.assign(service, {
				recAutoStartStateService: {
					markDisabled: async (roomId: string, meetingId: string) => disarmed.push([roomId, meetingId])
				}
			});
			Object.assign((service as unknown as { livekitService: object }).livekitService, {
				stopEgressIfRunning: async (egressId: string) => {
					expect(disarmed).toEqual([['room-1', 'RM_meeting']]);
					stopped.push(egressId);
					return egress;
				}
			});
			Object.assign(service, { recordingRepository: { findByRecordingId: async () => null } });
			const info = { recordingId, status: MeetRecordingStatus.ENDING } as MeetRecordingInfo;
			jest.spyOn(service, 'toRecordingInfo').mockResolvedValue(info);

			await expect(service.stopRecording(recordingId)).resolves.toBe(info);
			expect(stopped).toEqual(['EG_1']);
			jest.restoreAllMocks();
		}
	);

	it('answers 409 when the egress ended between the check and the stop', async () => {
		const { service } = buildStopService([liveEgress(EgressStatus.EGRESS_ACTIVE)]);
		Object.assign((service as unknown as { livekitService: object }).livekitService, {
			stopEgressIfRunning: async () => null
		});
		Object.assign(service, { recordingRepository: { findByRecordingId: async () => null } });

		await expect(service.stopRecording(recordingId)).rejects.toMatchObject({
			statusCode: 409,
			message: errorRecordingAlreadyStopped(recordingId).message
		});
	});

	it('answers 409 while another stop of the room holds its stop lock', async () => {
		const { service } = buildStopService([]);
		Object.assign(service, { mutexService: { withLock: async () => null } });

		await expect(service.stopRecording(recordingId)).rejects.toMatchObject({
			statusCode: 409,
			message: errorRecordingStopInProgress(recordingId).message
		});
	});

	it('answers 404 for a recording that does not exist', async () => {
		const { service } = buildStopService([]);
		Object.assign(service, { recordingRepository: { findByRecordingId: async () => null } });

		await expect(service.getRecording(recordingId)).rejects.toMatchObject({ statusCode: 404 });
	});

	it('answers 409 for a recording whose egress has ended', async () => {
		const { service, stopped } = buildStopService([{ status: EgressStatus.EGRESS_COMPLETE }]);

		await expect(service.stopRecording(recordingId)).rejects.toMatchObject({ statusCode: 409 });
		expect(stopped).toEqual([]);
	});
});

describe('RecordingService.getRecordingAsStream', () => {
	const buildStreamService = () => {
		const mediaRequests: Array<{ recordingId: string; size?: number; range?: { start: number; end: number } }> = [];
		const reads: string[] = [];
		const recordings = {
			findByRecordingId: async (recordingId: string) => {
				reads.push(recordingId);
				return { recordingId };
			}
		};
		const blobStorage = {
			getRecordingMedia: async (
				recordingId: string,
				size: number | undefined,
				range?: { start: number; end: number }
			) => {
				mediaRequests.push({ recordingId, size, range });
				return { fileSize: 100_000_000, fileStream: Readable.from([]) };
			}
		};
		const service = new RecordingService(
			...([
				new FakeLiveKitService([]),
				new FakeMutexService(),
				recordings,
				{},
				blobStorage,
				{},
				{},
				{},
				noopLogger
			] as unknown as ConstructorParameters<typeof RecordingService>)
		);
		return { service, mediaRequests, reads };
	};

	const complete = { status: MeetRecordingStatus.COMPLETE, size: 100_000_000 };

	it('streams from the status and size it is given without reading the recording again', async () => {
		const { service, mediaRequests, reads } = buildStreamService();

		await service.getRecordingAsStream(RECORDING_ID, complete);

		expect(reads).toEqual([]);
		expect(mediaRequests).toEqual([{ recordingId: RECORDING_ID, size: 100_000_000, range: undefined }]);
	});

	it.each([
		MeetRecordingStatus.STARTING,
		MeetRecordingStatus.ACTIVE,
		MeetRecordingStatus.ENDING,
		MeetRecordingStatus.FAILED,
		MeetRecordingStatus.ABORTED
	])('answers 409 for a recording that is %s without touching the storage', async (status) => {
		const { service, mediaRequests } = buildStreamService();

		await expect(service.getRecordingAsStream(RECORDING_ID, { status })).rejects.toMatchObject({ statusCode: 409 });
		expect(mediaRequests).toEqual([]);
	});

	it('tells the content type and the name the recording is saved under', async () => {
		const { service } = buildStreamService();

		await expect(service.getRecordingAsStream(RECORDING_ID, complete)).resolves.toMatchObject({
			contentType: 'video/mp4',
			attachmentName: `${RECORDING_ID}.mp4`
		});
		await expect(
			service.getRecordingAsStream(RECORDING_ID, { ...complete, filename: 'meeting.mp4' })
		).resolves.toMatchObject({ attachmentName: 'meeting.mp4' });
	});

	it('answers a download with the same stream as playing the recording', async () => {
		const { service, mediaRequests } = buildStreamService();

		const download = await service.getRecordingDownload(
			RECORDING_ID,
			{ ...complete, filename: 'meeting.mp4' },
			'bytes=0-9'
		);

		expect(download).toMatchObject({ contentType: 'video/mp4', attachmentName: 'meeting.mp4' });
		expect(mediaRequests).toEqual([{ recordingId: RECORDING_ID, size: 100_000_000, range: { start: 0, end: 9 } }]);
	});

	it('cuts an open-ended range to a 5 MB chunk and keeps a closed one', async () => {
		const { service, mediaRequests } = buildStreamService();

		await service.getRecordingAsStream(RECORDING_ID, complete, 'bytes=1000-');
		await service.getRecordingAsStream(RECORDING_ID, complete, 'bytes=1000-1999');

		expect(mediaRequests.map(({ range }) => range)).toEqual([
			{ start: 1000, end: 1000 + 5 * 1024 * 1024 - 1 },
			{ start: 1000, end: 1999 }
		]);
	});
});

describe('RecordingService.getRecordingSecretGrant', () => {
	const accessSecrets = { public: 'pub', private: 'priv', publicPlay: 'pubPlay', privatePlay: 'privPlay' };

	const buildGrantService = (found = true) => {
		const reads: string[] = [];
		const recordings = {
			findAccessByRecordingId: async (recordingId: string) => {
				reads.push(recordingId);
				return found
					? {
							accessSecrets,
							status: MeetRecordingStatus.COMPLETE,
							filename: 'room-1--uid1.mp4',
							size: 1024,
							layout: MeetRecordingLayout.GRID
						}
					: null;
			}
		};
		const service = new RecordingService(
			...([
				new FakeLiveKitService([]),
				new FakeMutexService(),
				recordings,
				{},
				{},
				{},
				{},
				{},
				noopLogger
			] as unknown as ConstructorParameters<typeof RecordingService>)
		);
		return { service, reads };
	};

	it.each([
		['pub', 'public', true],
		['pubPlay', 'public', false],
		['priv', 'private', true],
		['privPlay', 'private', false]
	])(
		'tells what the %s secret grants and returns the status, filename, size and layout from the same read',
		async (secret, scope, download) => {
			const { service, reads } = buildGrantService();

			await expect(service.getRecordingSecretGrant(RECORDING_ID, secret)).resolves.toEqual({
				scope,
				download,
				recording: {
					status: MeetRecordingStatus.COMPLETE,
					filename: 'room-1--uid1.mp4',
					size: 1024,
					layout: MeetRecordingLayout.GRID
				}
			});
			expect(reads).toEqual([RECORDING_ID]);
		}
	);

	it('answers 400 to a secret the recording does not have and 404 to a recording that does not exist', async () => {
		await expect(buildGrantService().service.getRecordingSecretGrant(RECORDING_ID, 'nope')).rejects.toMatchObject({
			statusCode: 400
		});
		await expect(
			buildGrantService(false).service.getRecordingSecretGrant(RECORDING_ID, 'pub')
		).rejects.toMatchObject({ statusCode: 404 });
	});
});

describe('RecordingService.writeRecordingsZip', () => {
	const recordings = Array.from({ length: 60 }, (_, index) => ({
		recordingId: `room-1--EG_${index}--abc`,
		status: MeetRecordingStatus.COMPLETE,
		filename: `room-1--EG_${index}--abc.mp4`,
		size: 16
	}));

	const buildZipService = (openStream: () => Readable) => {
		const service = buildService(new FakeLiveKitService([]), new FakeMutexService());
		Object.assign(service, {
			blobStorageService: { getRecordingMedia: async () => ({ fileSize: undefined, fileStream: openStream() }) }
		});
		return service;
	};

	const drainedOutput = () => {
		const chunks: Buffer[] = [];
		const output = new PassThrough();
		output.on('data', (chunk: Buffer) => chunks.push(chunk));
		return {
			output,
			zip: () => Buffer.concat(chunks).toString('latin1'),
			zipEntries: () => Buffer.concat(chunks).toString('latin1').split('PK\x03\x04').length - 1
		};
	};

	it('writes every recording while holding at most one of them open', async () => {
		const opened: Readable[] = [];
		let mostOpenAtOnce = 0;
		const service = buildZipService(() => {
			const stillOpen = opened.filter((stream) => !stream.readableEnded && !stream.destroyed).length;
			mostOpenAtOnce = Math.max(mostOpenAtOnce, stillOpen + 1);
			const stream = Readable.from([Buffer.alloc(1024)]);
			opened.push(stream);
			return stream;
		});
		const { output, zipEntries } = drainedOutput();

		await service.writeRecordingsZip(
			service.zipEntriesOfRecordings(recordings),
			output,
			new AbortController().signal
		);

		expect(opened).toHaveLength(60);
		expect(mostOpenAtOnce).toBe(1);
		expect(zipEntries()).toBe(60);
	});

	it('writes the entries it is given, whatever recording they come from', async () => {
		const service = buildZipService(() => Readable.from([]));
		const opened: string[] = [];
		const entry = (name: string) => ({
			name,
			open: async () => {
				opened.push(name);
				return Readable.from([Buffer.alloc(16)]);
			}
		});
		const { output, zip, zipEntries } = drainedOutput();

		await service.writeRecordingsZip(
			(async function* () {
				yield entry('folder/a.bin');
				yield entry('folder/b.bin');
			})(),
			output,
			new AbortController().signal
		);

		expect(opened).toEqual(['folder/a.bin', 'folder/b.bin']);
		expect(zipEntries()).toBe(2);
		expect(zip()).toContain('folder/a.bin');
	});

	it('leaves out an entry that cannot be opened and writes the others', async () => {
		const service = buildZipService(() => Readable.from([]));
		const { output, zip, zipEntries } = drainedOutput();

		await service.writeRecordingsZip(
			(async function* () {
				yield {
					name: 'broken.bin',
					open: async (): Promise<Readable> => {
						throw new Error('missing');
					}
				};
				yield { name: 'fine.bin', open: async () => Readable.from([Buffer.alloc(16)]) };
			})(),
			output,
			new AbortController().signal
		);

		expect(zipEntries()).toBe(1);
		expect(zip()).toContain('fine.bin');
		expect(zip()).not.toContain('broken.bin');
	});

	it('reads nothing from the database for the recordings it is given', async () => {
		const service = buildZipService(() => Readable.from([Buffer.alloc(16)]));
		Object.assign(service, {
			recordingRepository: {
				findByRecordingId: () => {
					throw new Error('the recordings were already read');
				}
			}
		});
		const { output, zipEntries } = drainedOutput();

		await service.writeRecordingsZip(
			service.zipEntriesOfRecordings(recordings.slice(0, 3)),
			output,
			new AbortController().signal
		);

		expect(zipEntries()).toBe(3);
	});

	it('leaves out a recording that is not complete and names a recording without a filename after its id', async () => {
		const service = buildZipService(() => Readable.from([Buffer.alloc(16)]));
		const { output, zip, zipEntries } = drainedOutput();

		await service.writeRecordingsZip(
			service.zipEntriesOfRecordings([
				{ recordingId: 'room-1--EG_0--abc', status: MeetRecordingStatus.COMPLETE, filename: undefined },
				{
					recordingId: 'room-1--EG_1--abc',
					status: MeetRecordingStatus.ACTIVE,
					filename: 'room-1--EG_1--abc.mp4'
				}
			]),
			output,
			new AbortController().signal
		);

		expect(zipEntries()).toBe(1);
		expect(zip()).toContain('room-1--EG_0--abc.mp4');
		expect(zip()).not.toContain('room-1--EG_1--abc');
	});

	it('leaves out a recording whose file cannot be opened', async () => {
		const service = buildZipService(() => Readable.from([Buffer.alloc(16)]));
		Object.assign(service, {
			blobStorageService: {
				getRecordingMedia: async () => {
					throw new Error('missing');
				}
			}
		});
		const { output, zipEntries } = drainedOutput();

		await service.writeRecordingsZip(
			service.zipEntriesOfRecordings(recordings.slice(0, 2)),
			output,
			new AbortController().signal
		);

		expect(zipEntries()).toBe(0);
	});

	it('destroys the recording being read and opens no other when the download is aborted', async () => {
		const opened: Readable[] = [];
		let firstOpened!: () => void;
		const opening = new Promise<void>((resolve) => (firstOpened = resolve));
		const service = buildZipService(() => {
			const neverEnding = new Readable({ read: () => {} });
			opened.push(neverEnding);
			firstOpened();
			return neverEnding;
		});
		const download = new AbortController();

		const writing = service.writeRecordingsZip(
			service.zipEntriesOfRecordings(recordings),
			drainedOutput().output,
			download.signal
		);
		await opening;
		download.abort();

		await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
		expect(opened).toHaveLength(1);
		expect(opened[0].destroyed).toBe(true);
	});
});

describe('RecordingService.bulkDeleteRecordings', () => {
	const build = () => {
		const actions: string[] = [];
		const service = buildService(new FakeLiveKitService([]), new FakeMutexService());
		Object.assign(service, {
			recordingRepository: {
				findByRecordingId: () => {
					throw new Error('the recordings were already read');
				},
				deleteByRecordingIds: async (ids: string[]) => void actions.push(`mongo:${ids.join(',')}`)
			},
			blobStorageService: {
				deleteRecordingMediaBatch: async (ids: string[]) => void actions.push(`blob:${ids.join(',')}`)
			}
		});
		return { service, actions };
	};

	it('deletes the finished recordings and reports the others as not stopped, in the order given', async () => {
		const { service, actions } = build();

		const result = await service.bulkDeleteRecordings([
			{ recordingId: 'a--EG_1--1', status: MeetRecordingStatus.COMPLETE },
			{ recordingId: 'a--EG_2--2', status: MeetRecordingStatus.ACTIVE },
			{ recordingId: 'a--EG_3--3', status: MeetRecordingStatus.FAILED },
			{ recordingId: 'a--EG_4--4', status: MeetRecordingStatus.ENDING }
		]);

		expect(result).toEqual({
			deleted: ['a--EG_1--1', 'a--EG_3--3'],
			failed: [
				{ recordingId: 'a--EG_2--2', error: "Recording 'a--EG_2--2' is not stopped yet" },
				{ recordingId: 'a--EG_4--4', error: "Recording 'a--EG_4--4' is not stopped yet" }
			]
		});
		expect(actions).toEqual(['mongo:a--EG_1--1,a--EG_3--3', 'blob:a--EG_1--1,a--EG_3--3']);
	});

	it('deletes nothing when no recording is finished', async () => {
		const { service, actions } = build();

		const result = await service.bulkDeleteRecordings([
			{ recordingId: 'a--EG_2--2', status: MeetRecordingStatus.ACTIVE }
		]);

		expect(result.deleted).toEqual([]);
		expect(result.failed).toHaveLength(1);
		expect(actions).toEqual([]);
	});
});

describe('RecordingService.validateRecordingsAccess', () => {
	const stored = [
		{ recordingId: 'r1--EG_1--1', roomId: 'r1', status: MeetRecordingStatus.COMPLETE, filename: 'one.mp4' },
		{ recordingId: 'r2--EG_2--2', roomId: 'r2', status: MeetRecordingStatus.COMPLETE, filename: 'two.mp4' },
		{ recordingId: 'r3--EG_3--3', roomId: 'r3', status: MeetRecordingStatus.COMPLETE, filename: 'three.mp4' },
		{ recordingId: 'r1--EG_4--4', roomId: 'r1', status: MeetRecordingStatus.ACTIVE, filename: 'four.mp4' }
	];

	const build = (permissionsByRoom: Map<string, Record<string, boolean>>) => {
		const reads: { recordings: string[][]; rooms: string[][] } = { recordings: [], rooms: [] };
		const service = buildService(new FakeLiveKitService([]), new FakeMutexService());
		Object.assign(service, {
			recordingRepository: {
				findByRecordingIds: async (ids: string[]) => {
					reads.recordings.push(ids);
					return stored.filter((recording) => ids.includes(recording.recordingId)).reverse();
				}
			},
			roomAccessService: {
				getAuthenticatedRoomMemberPermissionsInRooms: async (roomIds: string[]) => {
					reads.rooms.push(roomIds);
					return permissionsByRoom;
				}
			}
		});
		return { service, reads };
	};

	it('splits the recordings into the accessible ones and the failures, each in the order of the identifiers', async () => {
		const { service } = build(
			new Map([
				['r1', { recordingDelete: true }],
				['r2', { recordingDelete: false }]
			])
		);

		const result = await service.validateRecordingsAccess(
			['r1--EG_4--4', 'nope--EG_0--0', 'r2--EG_2--2', 'r3--EG_3--3', 'r1--EG_1--1'],
			'recordingDelete'
		);

		expect(result.accessible.map(({ recordingId }) => recordingId)).toEqual(['r1--EG_4--4', 'r1--EG_1--1']);
		expect(result.failed).toEqual([
			{ recordingId: 'nope--EG_0--0', error: "Recording 'nope--EG_0--0' not found" },
			{ recordingId: 'r2--EG_2--2', error: 'Insufficient permissions to access this resource' },
			{ recordingId: 'r3--EG_3--3', error: "Room 'r3' does not exist" }
		]);
	});

	it('reads the recordings once and the permissions once for each distinct room', async () => {
		const { service, reads } = build(new Map([['r1', { recordingDownload: true }]]));

		await service.validateRecordingsAccess(['r1--EG_1--1', 'r1--EG_4--4', 'r2--EG_2--2'], 'recordingDownload');

		expect(reads.recordings).toEqual([['r1--EG_1--1', 'r1--EG_4--4', 'r2--EG_2--2']]);
		expect(reads.rooms).toEqual([['r1', 'r2']]);
	});
});

describe('RecordingService.deleteAllRoomRecordings', () => {
	const build = (inProgress: EgressInfo[], storedRecordings: string[]) => {
		const actions: string[] = [];
		const service = new RecordingService(
			...([
				{
					getInProgressRecordingsEgress: async () => inProgress,
					stopEgressIfRunning: async (egressId: string) => actions.push(`stop:${egressId}`)
				},
				{},
				{
					findByRecordingId: async (recordingId: string) => ({
						recordingId,
						roomId: 'room-1',
						status: MeetRecordingStatus.ACTIVE
					}),
					findAllByRoomId: async () => storedRecordings.map((recordingId) => ({ recordingId })),
					deleteByRecordingIds: async (ids: string[]) => actions.push(`deleteDocs:${ids.join(',')}`)
				},
				{},
				{ deleteRecordingMediaBatch: async (ids: string[]) => actions.push(`deleteMedia:${ids.join(',')}`) },
				{},
				{},
				{},
				noopLogger
			] as unknown as ConstructorParameters<typeof RecordingService>)
		);
		Object.assign(service, {
			finishRecording: async (recording: MeetRecordingInfo) => {
				actions.push(`finish:${recording.recordingId}:${recording.status}`);
				return true;
			}
		});
		return { service, actions };
	};

	afterEach(() => {
		jest.useRealTimers();
	});

	it('stops a recording still in progress and ends it as aborted before deleting every recording of the room', async () => {
		jest.useFakeTimers();
		const { service, actions } = build(
			[recordingEgress(EgressStatus.EGRESS_ACTIVE)],
			[RECORDING_ID, 'room-1--EG_0--old']
		);

		const deletion = service.deleteAllRoomRecordings('room-1');
		await jest.advanceTimersByTimeAsync(1000);
		await deletion;

		expect(actions).toEqual([
			'stop:EG_1',
			`finish:${RECORDING_ID}:${MeetRecordingStatus.ABORTED}`,
			`deleteDocs:${RECORDING_ID},room-1--EG_0--old`,
			`deleteMedia:${RECORDING_ID},room-1--EG_0--old`
		]);
	});

	it('still deletes the recordings when stopping one in progress fails', async () => {
		jest.useFakeTimers();
		const { service, actions } = build([recordingEgress(EgressStatus.EGRESS_ACTIVE)], [RECORDING_ID]);
		Object.assign((service as unknown as { livekitService: object }).livekitService, {
			stopEgressIfRunning: async () => Promise.reject(new Error('egress unreachable'))
		});

		await service.deleteAllRoomRecordings('room-1');

		expect(actions).toEqual([`deleteDocs:${RECORDING_ID}`, `deleteMedia:${RECORDING_ID}`]);
	});

	it('deletes nothing in a room without recordings', async () => {
		const { service, actions } = build([], []);

		await service.deleteAllRoomRecordings('room-1');

		expect(actions).toEqual([]);
	});
});
