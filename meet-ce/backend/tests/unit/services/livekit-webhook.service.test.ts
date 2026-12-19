import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ParticipantInfo_Kind } from '@livekit/protocol';
import type { MeetRecordingInfo, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import {
	MEET_PERMISSION_KEYS,
	MeetingEndAction,
	MeetMeetingEndedReason,
	MeetRecordingStatus,
	MeetRoomMemberUIBadge,
	MeetRoomStatus
} from '@openvidu-meet/typings';
import type { ParticipantInfo, Room } from 'livekit-server-sdk';
import { AccessToken, EgressInfo, EgressStatus } from 'livekit-server-sdk';
import crypto from 'crypto';
import { container, registerDependencies } from '../../../src/config/dependency-injector.config.js';
import { MEET_ENV } from '../../../src/environment.js';
import { RecordingHelper } from '../../../src/helpers/recording.helper.js';
import { EGRESS_LOST_ERROR } from '../../../src/models/egress.model.js';
import { RoomRepository } from '../../../src/repositories/room.repository.js';
import { LivekitWebhookService } from '../../../src/services/livekit-webhook.service.js';
import { MeetingDurationLimitService } from '../../../src/services/meeting-duration-limit.service.js';
import { RedisService } from '../../../src/services/redis.service.js';
import { TokenService } from '../../../src/services/token.service.js';

/**
 * The service under test: `dependencies` are its first constructor arguments, the ones a test does not
 * give are empty objects, the realtime channel is `webSocket` and the files are `fileService`.
 */
const buildWebhookService = (
	dependencies: unknown[],
	webSocket: unknown = { recheck: () => {} },
	fileService: unknown = { settleMeeting: async () => {}, deleteOfRoom: async () => {} }
) =>
	new LivekitWebhookService(
		...([
			...Array.from({ length: 18 }, (_, index) => dependencies[index] ?? {}),
			webSocket,
			fileService
		] as unknown as ConstructorParameters<typeof LivekitWebhookService>)
	);

class FakeRedisService {
	store = new Map<string, string>();

	async get(key: string): Promise<string | null> {
		return this.store.get(key) ?? null;
	}

	async set(key: string, value: string): Promise<string> {
		this.store.set(key, value);
		return 'OK';
	}

	async delete(key: string): Promise<number> {
		return this.store.delete(key) ? 1 : 0;
	}
}

class FakeLogger {
	warnings: unknown[][] = [];
	errors: unknown[][] = [];

	info() {}
	warn(...args: unknown[]) {
		this.warnings.push(args);
	}
	error(...args: unknown[]) {
		this.errors.push(args);
	}
	debug() {}
	verbose() {}
}

class FakeMeetingDurationLimitService {
	scheduled: { room: Room; maxDurationMinutes: number }[] = [];
	cancelled: string[] = [];

	scheduleMeetingEndAtDurationLimit(room: Room, maxDurationMinutes: number): void {
		this.scheduled.push({ room, maxDurationMinutes });
	}

	cancelMeetingEndAtDurationLimit(roomId: string): void {
		this.cancelled.push(roomId);
	}

	async getMeetingEndedReason(): Promise<MeetMeetingEndedReason | undefined> {
		return undefined;
	}
}

type FakeMeetState = { status: MeetRoomStatus; meetingId?: string };

/**
 * A room of the database that follows the real repository's contract: a start activates only an `open`
 * room that did not last run that meeting, an end claims only an `active_meeting` room that records that
 * meeting or none and applies the room's `meetingEndAction`, and the id outlives the end. `events` is the
 * order in which the writes landed, shared with the other fakes.
 */
class FakeRoomRepository {
	activateMeetingCalls: [string, string][] = [];
	finishMeetingCalls: [string, string | undefined][] = [];
	/** Activations that lose to a concurrent write before one can win. */
	activationsToLose = 0;
	meetingEndAction = MeetingEndAction.NONE;
	maxDurationMinutes?: number;

	constructor(
		public state: FakeMeetState | null,
		private events: string[]
	) {}

	async activateMeeting(roomId: string, meetingId: string) {
		this.activateMeetingCalls.push([roomId, meetingId]);

		if (this.activationsToLose > 0) {
			this.activationsToLose--;
			return null;
		}

		if (this.state?.status !== MeetRoomStatus.OPEN || this.state.meetingId === meetingId) {
			return null;
		}

		this.state = { status: MeetRoomStatus.ACTIVE_MEETING, meetingId };
		this.events.push(`activated ${meetingId}`);
		return {
			roomId,
			status: MeetRoomStatus.ACTIVE_MEETING,
			config: { maxDurationMinutes: this.maxDurationMinutes }
		};
	}

	async findMeetingState() {
		return this.state && { ...this.state };
	}

	async finishMeeting(roomId: string, meetingId?: string) {
		this.finishMeetingCalls.push([roomId, meetingId]);
		const state = this.state;

		if (
			state?.status !== MeetRoomStatus.ACTIVE_MEETING ||
			(meetingId && state.meetingId && state.meetingId !== meetingId)
		) {
			return null;
		}

		this.events.push(`finished ${state.meetingId ?? meetingId}`);
		const { meetingEndAction } = this;
		const room = { roomId, meetingEndAction, status: MeetRoomStatus.ACTIVE_MEETING };

		switch (meetingEndAction) {
			case MeetingEndAction.DELETE:
				this.state = null;
				return room;
			case MeetingEndAction.CLOSE:
				this.state = { ...state, status: MeetRoomStatus.CLOSED };
				return { ...room, status: MeetRoomStatus.CLOSED };
			default:
				this.state = { ...state, status: MeetRoomStatus.OPEN };
				return { ...room, status: MeetRoomStatus.OPEN };
		}
	}
}

class FakeRoomService {
	constructor(private roomRepository: FakeRoomRepository) {}

	async getMeetRoom() {
		if (!this.roomRepository.state) {
			throw new Error('Room not found');
		}

		return { status: this.roomRepository.state.status };
	}
}

class FakeLiveKitService {
	deleteRoomCalls: string[] = [];
	unreachable = false;

	constructor(
		public liveRoom: { sid: string } | undefined,
		private events: string[]
	) {}

	async findRoom(roomId: string) {
		if (this.unreachable) {
			throw new Error('LiveKit unreachable');
		}

		return this.liveRoom && { name: roomId, ...this.liveRoom };
	}

	async deleteRoom(roomId: string) {
		this.deleteRoomCalls.push(roomId);
		this.events.push('deleted LiveKit room');
		this.liveRoom = undefined;
		return true;
	}
}

class FakeWebhookDispatcherService {
	sendMeetingStartedWebhookCalls: unknown[] = [];
	sendMeetingEndedWebhookRooms: unknown[] = [];
	sendMeetingEndedWebhookReasons: (MeetMeetingEndedReason | undefined)[] = [];

	constructor(private events: string[]) {}

	sendMeetingStartedWebhook(room: unknown) {
		this.sendMeetingStartedWebhookCalls.push(room);
		this.events.push('meetingStarted');
	}

	sendMeetingEndedWebhook(room: unknown, reason?: MeetMeetingEndedReason) {
		this.sendMeetingEndedWebhookRooms.push(room);
		this.sendMeetingEndedWebhookReasons.push(reason);
		this.events.push('meetingEnded');
	}
}

/**
 * The service under test with a room in `state` (none: the room does not exist), the meeting LiveKit runs
 * in it (`liveSid`, none by default for no meeting) and what every cleanup it runs recorded.
 */
const buildMeetingService = ({
	status = MeetRoomStatus.OPEN as MeetRoomStatus | null,
	meetingId = undefined as string | undefined,
	liveSid = 'sid-1' as string | null,
	maxDurationMinutes = undefined as number | undefined,
	redis = new FakeRedisService(),
	reasonsFromRedis = false
} = {}) => {
	const events: string[] = [];
	const roomRepository = new FakeRoomRepository(status && { status, meetingId }, events);
	roomRepository.maxDurationMinutes = maxDurationMinutes;
	const livekitService = new FakeLiveKitService(liveSid ? { sid: liveSid } : undefined, events);
	const webhookDispatcherService = new FakeWebhookDispatcherService(events);
	const logger = new FakeLogger();
	const cleanups: string[] = [];
	const record = (name: string) => async (roomId: string) => {
		cleanups.push(`${name}(${roomId})`);
	};
	const fileCalls: string[] = [];
	const fileService = {
		settleMeeting: async (roomId: string, meetingId: string) => {
			fileCalls.push(`settleMeeting(${roomId},${meetingId})`);
		},
		deleteOfRoom: async (roomId: string) => {
			fileCalls.push(`deleteOfRoom(${roomId})`);
		}
	};
	const meetingDurationLimit = reasonsFromRedis
		? new MeetingDurationLimitService(
				...([
					logger,
					{},
					{ registerTask: () => {}, cancelTask: () => {} },
					{},
					redis,
					{}
				] as unknown as ConstructorParameters<typeof MeetingDurationLimitService>)
			)
		: new FakeMeetingDurationLimitService();
	const service = buildWebhookService(
		[
			{
				reactivateAutoRecording: async () => {},
				releaseRecordingLockIfNoEgress: record('releaseRecordingLockIfNoEgress'),
				deleteAllRoomRecordings: record('deleteAllRoomRecordings')
			},
			{},
			livekitService,
			new FakeRoomService(roomRepository),
			roomRepository,
			webhookDispatcherService,
			{},
			{ cleanupParticipantNames: record('cleanupParticipantNames') },
			{ removeRoomFromAllUsers: record('removeRoomFromAllUsers') },
			{ deleteAllByRoomId: record('deleteAllByRoomId') },
			{ cleanupState: record('cleanupState') },
			{},
			redis,
			logger,
			{ cleanupRoom: record('cleanupRoom') },
			meetingDurationLimit,
			{ closeRoom: record('endWaits') },
			{ deleteAllByRoomId: record('deleteChatMessages') }
		],
		{ recheck: () => {} },
		fileService
	);

	return {
		fileCalls,
		service,
		roomRepository,
		livekitService,
		webhookDispatcherService,
		meetingDurationLimit: meetingDurationLimit as FakeMeetingDurationLimitService,
		logger,
		cleanups,
		events
	};
};

const ROOM_STATE_CLEANUPS = [
	'cleanupParticipantNames(room-1)',
	'cleanupRoom(room-1)',
	'cleanupState(room-1)',
	'releaseRecordingLockIfNoEgress(room-1)',
	'removeRoomFromAllUsers(room-1)'
];

const startOf = (sid: string) => ({ name: 'room-1', sid }) as unknown as Room;

describe('LivekitWebhookService.handleRoomStarted (closed rooms are not reactivated)', () => {
	it('leaves a closed room closed and deletes the LiveKit room instead of reactivating it', async () => {
		const { service, roomRepository, livekitService, webhookDispatcherService } = buildMeetingService({
			status: MeetRoomStatus.CLOSED
		});

		await service.handleRoomStarted(startOf('sid-1'));

		expect(roomRepository.activateMeetingCalls).toEqual([]);
		expect(webhookDispatcherService.sendMeetingStartedWebhookCalls).toEqual([]);
		expect(livekitService.deleteRoomCalls).toEqual(['room-1']);
	});

	it('activates an open room for the meeting and sends the meeting-started webhook', async () => {
		const { service, roomRepository, livekitService, webhookDispatcherService } = buildMeetingService();

		await service.handleRoomStarted(startOf('sid-1'));

		expect(roomRepository.activateMeetingCalls).toEqual([['room-1', 'sid-1']]);
		expect(webhookDispatcherService.sendMeetingStartedWebhookCalls).toHaveLength(1);
		expect(livekitService.deleteRoomCalls).toEqual([]);
	});

	// G2: a late or reordered room_started (a LiveKit retry, or the reconciler racing room_finished)
	// must not resurrect a room that moved on between the CLOSED check and the atomic write.
	it('ignores a stale room_started when the room is no longer open by the time of the atomic write', async () => {
		const { service, roomRepository, webhookDispatcherService } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-0',
			liveSid: 'sid-0'
		});
		roomRepository.activationsToLose = 1;

		await service.handleRoomStarted(startOf('sid-1'));

		expect(roomRepository.activateMeetingCalls).toEqual([['room-1', 'sid-1']]);
		expect(webhookDispatcherService.sendMeetingStartedWebhookCalls).toEqual([]);
	});
});

describe('LivekitWebhookService.handleRoomStarted (each meeting is started on its own)', () => {
	it('ignores a start reported again for the meeting the room last ran, once it ended', async () => {
		const { service, webhookDispatcherService, roomRepository, livekitService } = buildMeetingService({
			meetingId: 'sid-1'
		});

		await service.handleRoomStarted(startOf('sid-1'));

		expect(webhookDispatcherService.sendMeetingStartedWebhookCalls).toEqual([]);
		expect(roomRepository.state).toEqual({ status: MeetRoomStatus.OPEN, meetingId: 'sid-1' });
		expect(livekitService.deleteRoomCalls).toEqual([]);
	});

	it('ignores a start reported again for the meeting that still runs', async () => {
		const { service, webhookDispatcherService, events } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-1'
		});

		await service.handleRoomStarted(startOf('sid-1'));

		expect(webhookDispatcherService.sendMeetingStartedWebhookCalls).toEqual([]);
		expect(events).toEqual([]);
	});

	it('ignores a start of a room that is active without a recorded meeting', async () => {
		const { service, events } = buildMeetingService({ status: MeetRoomStatus.ACTIVE_MEETING });

		await service.handleRoomStarted(startOf('sid-1'));

		expect(events).toEqual([]);
	});

	it('handles the start once more when the room is no longer active', async () => {
		const { service, roomRepository, events } = buildMeetingService({ meetingId: 'sid-0' });
		roomRepository.activationsToLose = 1;

		await service.handleRoomStarted(startOf('sid-1'));

		expect(roomRepository.activateMeetingCalls).toHaveLength(2);
		expect(events).toEqual(['activated sid-1', 'meetingStarted']);
	});

	it('handles the start only once more', async () => {
		const { service, roomRepository, webhookDispatcherService } = buildMeetingService({ meetingId: 'sid-0' });
		roomRepository.activationsToLose = 5;

		await service.handleRoomStarted(startOf('sid-1'));

		expect(roomRepository.activateMeetingCalls).toHaveLength(2);
		expect(webhookDispatcherService.sendMeetingStartedWebhookCalls).toEqual([]);
	});

	it('ends the meeting the room records and starts the new one when LiveKit runs the new one', async () => {
		const { service, events, cleanups, roomRepository } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-A',
			liveSid: 'sid-B'
		});

		await service.handleRoomStarted(startOf('sid-B'));

		expect(events).toEqual(['finished sid-A', 'meetingEnded', 'activated sid-B', 'meetingStarted']);
		expect(roomRepository.state).toEqual({ status: MeetRoomStatus.ACTIVE_MEETING, meetingId: 'sid-B' });
		expect(cleanups).toEqual(['releaseRecordingLockIfNoEgress(room-1)']);
	});

	it('ignores the start of a meeting LiveKit no longer runs while another one is recorded', async () => {
		const { service, events, roomRepository } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-B',
			liveSid: 'sid-B'
		});

		await service.handleRoomStarted(startOf('sid-A'));

		expect(events).toEqual([]);
		expect(roomRepository.state).toEqual({ status: MeetRoomStatus.ACTIVE_MEETING, meetingId: 'sid-B' });
	});

	it('ignores the start of a meeting when LiveKit runs no meeting in the room', async () => {
		const { service, events } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-B',
			liveSid: null
		});

		await service.handleRoomStarted(startOf('sid-A'));

		expect(events).toEqual([]);
	});

	it('changes nothing when LiveKit cannot be asked about the recorded meeting', async () => {
		const { service, events, livekitService, logger } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-A',
			liveSid: 'sid-B'
		});
		livekitService.unreachable = true;

		await service.handleRoomStarted(startOf('sid-B'));

		expect(events).toEqual([]);
		expect(logger.warnings).toHaveLength(1);
	});

	it('ends the new meeting at once when the recorded meeting ends with a close', async () => {
		const { service, events, roomRepository, livekitService, webhookDispatcherService } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-A',
			liveSid: 'sid-B'
		});
		roomRepository.meetingEndAction = MeetingEndAction.CLOSE;

		await service.handleRoomStarted(startOf('sid-B'));

		expect(events).toEqual(['finished sid-A', 'meetingEnded', 'deleted LiveKit room']);
		expect(roomRepository.state?.status).toBe(MeetRoomStatus.CLOSED);
		expect(livekitService.deleteRoomCalls).toEqual(['room-1']);
		expect(webhookDispatcherService.sendMeetingStartedWebhookCalls).toEqual([]);
	});

	it('ends the new meeting at once when the recorded meeting ends with a deletion', async () => {
		const { service, events, roomRepository, livekitService, logger, cleanups } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-A',
			liveSid: 'sid-B'
		});
		roomRepository.meetingEndAction = MeetingEndAction.DELETE;

		await service.handleRoomStarted(startOf('sid-B'));

		expect(cleanups).toEqual(
			expect.arrayContaining(['deleteAllRoomRecordings(room-1)', 'deleteAllByRoomId(room-1)'])
		);
		expect(events.sort()).toEqual(['deleted LiveKit room', 'finished sid-A', 'meetingEnded']);
		expect(roomRepository.state).toBeNull();
		expect(livekitService.liveRoom).toBeUndefined();
		expect(logger.errors).toEqual([]);
	});
});

describe('LivekitWebhookService.handleRoomStarted (a meeting that no longer runs)', () => {
	it('ends the meeting at once when LiveKit has no room, and the room is open again', async () => {
		const { service, events, roomRepository, cleanups } = buildMeetingService({ liveSid: null });

		await service.handleRoomStarted(startOf('sid-1'));

		expect(events).toEqual(['activated sid-1', 'meetingStarted', 'finished sid-1', 'meetingEnded']);
		expect(roomRepository.state).toEqual({ status: MeetRoomStatus.OPEN, meetingId: 'sid-1' });
		expect(cleanups.sort()).toEqual(ROOM_STATE_CLEANUPS);
	});

	it('ends the meeting at once when LiveKit runs another one, leaving the room state to it', async () => {
		const { service, events, cleanups } = buildMeetingService({ liveSid: 'sid-2' });

		await service.handleRoomStarted(startOf('sid-1'));

		expect(events).toEqual(['activated sid-1', 'meetingStarted', 'finished sid-1', 'meetingEnded']);
		expect(cleanups).toEqual(['releaseRecordingLockIfNoEgress(room-1)']);
	});

	it('ends nothing when LiveKit runs the meeting', async () => {
		const { service, events } = buildMeetingService({ liveSid: 'sid-1' });

		await service.handleRoomStarted(startOf('sid-1'));

		expect(events).toEqual(['activated sid-1', 'meetingStarted']);
	});

	it('ends nothing and warns when LiveKit cannot be asked', async () => {
		const { service, events, livekitService, logger } = buildMeetingService();
		livekitService.unreachable = true;

		await service.handleRoomStarted(startOf('sid-1'));

		expect(events).toEqual(['activated sid-1', 'meetingStarted']);
		expect(logger.warnings).toHaveLength(1);
	});
});

/**
 * D1 (MEET-MEETING-DURATION-PRECISION-PLAN.md): the duration limit is enforced by a timer armed for
 * the meeting's own deadline, so `room_started` is where it gets armed and `room_finished` is where
 * it gets disarmed.
 */
describe('LivekitWebhookService duration-limit timer wiring', () => {
	const startedRoom = { name: 'room-1', sid: 'sid-1', creationTime: 1_700_000_000 } as unknown as Room;

	// The started room itself is handed over, not just its id: the timer's deadline is that room's
	// own creation time plus the limit.
	it('arms the timer with the room limit when a limited meeting starts', async () => {
		const { service, meetingDurationLimit } = buildMeetingService({ maxDurationMinutes: 30 });

		await service.handleRoomStarted(startedRoom);

		expect(meetingDurationLimit.scheduled).toEqual([{ room: startedRoom, maxDurationMinutes: 30 }]);
	});

	it('arms nothing for a room without a duration limit', async () => {
		const { service, meetingDurationLimit } = buildMeetingService();

		await service.handleRoomStarted(startedRoom);

		expect(meetingDurationLimit.scheduled).toEqual([]);
	});

	it('arms nothing for a closed room, whose resurrected LiveKit room is deleted instead', async () => {
		const { service, meetingDurationLimit } = buildMeetingService({
			status: MeetRoomStatus.CLOSED,
			maxDurationMinutes: 30
		});

		await service.handleRoomStarted(startedRoom);

		expect(meetingDurationLimit.scheduled).toEqual([]);
	});

	it('arms nothing for a stale event that does not transition the room', async () => {
		const { service, meetingDurationLimit } = buildMeetingService({
			meetingId: 'sid-1',
			maxDurationMinutes: 30
		});

		await service.handleRoomStarted(startedRoom);

		expect(meetingDurationLimit.scheduled).toEqual([]);
	});

	it('disarms the timer when the meeting it ends finishes by any other means', async () => {
		const { service, meetingDurationLimit } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-1'
		});

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(meetingDurationLimit.cancelled).toEqual(['room-1']);
	});

	it('leaves the timer of the meeting that runs when the end of an earlier one arrives late', async () => {
		const { service, meetingDurationLimit } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-B',
			liveSid: 'sid-B'
		});

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-A' });

		expect(meetingDurationLimit.cancelled).toEqual([]);
	});
});

/**
 * C7: the reconcile GC reports an end it discovered by noticing the room is gone from LiveKit, so it
 * hands over the room id and, at most, the meeting its room recorded. Reaching the handler through its own
 * front door is what covers the seam the previous tests straddled: one side asserted the flag reader in
 * isolation, the other used a double that ignored the sid, and the synthetic `Room` between them type-checked.
 */
describe('LivekitWebhookService.handleRoomFinished', () => {
	const buildFinishedService = (redis = new FakeRedisService(), meetingId = 'sid-1') =>
		buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId,
			liveSid: null,
			redis,
			reasonsFromRedis: true
		});

	it('sends meetingEnded with the room as the end left it and runs every cleanup', async () => {
		const { service, webhookDispatcherService, cleanups } = buildFinishedService();

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(webhookDispatcherService.sendMeetingEndedWebhookRooms).toEqual([
			{ roomId: 'room-1', status: MeetRoomStatus.OPEN, meetingEndAction: MeetingEndAction.NONE }
		]);
		expect(cleanups.sort()).toEqual(ROOM_STATE_CLEANUPS);
	});

	it('also deletes the members, chat messages and recordings of a room the end deleted', async () => {
		const { service, roomRepository, cleanups } = buildFinishedService();
		roomRepository.meetingEndAction = MeetingEndAction.DELETE;

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(cleanups).toContain('deleteAllRoomRecordings(room-1)');
		expect(cleanups).toContain('deleteAllByRoomId(room-1)');
		expect(cleanups).toContain('deleteChatMessages(room-1)');
		expect(cleanups).toContain('endWaits(room-1)');
	});

	it('settles the files of the meeting that ended', async () => {
		const { service, fileCalls } = buildFinishedService();

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(fileCalls).toEqual(['settleMeeting(room-1,sid-1)']);
	});

	it('deletes the files of a room the end deleted, and settles none', async () => {
		const { service, roomRepository, fileCalls } = buildFinishedService();
		roomRepository.meetingEndAction = MeetingEndAction.DELETE;

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(fileCalls).toEqual(['deleteOfRoom(room-1)']);
	});

	it('ends the waits of a room the end closed', async () => {
		const { service, roomRepository, cleanups } = buildFinishedService();
		roomRepository.meetingEndAction = MeetingEndAction.CLOSE;

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(cleanups).toContain('endWaits(room-1)');
	});

	it('deletes the meeting LiveKit runs in a room the end deleted when it is another one', async () => {
		const { service, roomRepository, livekitService, events } = buildFinishedService();
		roomRepository.meetingEndAction = MeetingEndAction.DELETE;
		livekitService.liveRoom = { sid: 'sid-2' };

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(events).toContain('deleted LiveKit room');
		expect(livekitService.deleteRoomCalls).toEqual(['room-1']);
	});

	it('leaves the LiveKit room of a room the end deleted when it is the meeting that ended', async () => {
		const { service, roomRepository, livekitService } = buildFinishedService();
		roomRepository.meetingEndAction = MeetingEndAction.DELETE;
		livekitService.liveRoom = { sid: 'sid-1' };

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(livekitService.deleteRoomCalls).toEqual([]);
	});

	it('leaves the room state to the newer meeting a reopened room runs, and still releases the recording lock', async () => {
		const { service, cleanups } = buildFinishedService();

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' }, { newerMeetingRuns: true });

		expect(cleanups).toEqual(['releaseRecordingLockIfNoEgress(room-1)']);
	});

	it('sends one meetingEnded when the same end is reported twice at once', async () => {
		const { service, webhookDispatcherService } = buildFinishedService();

		await Promise.all([
			service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' }),
			service.handleRoomFinished({ name: 'room-1' })
		]);

		expect(webhookDispatcherService.sendMeetingEndedWebhookRooms).toHaveLength(1);
	});

	it('ends only the meeting it reports: the end of an earlier one leaves the running meeting alone', async () => {
		const { service, webhookDispatcherService, cleanups, roomRepository } = buildMeetingService({
			status: MeetRoomStatus.ACTIVE_MEETING,
			meetingId: 'sid-B',
			liveSid: 'sid-B'
		});

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-A' });

		expect(webhookDispatcherService.sendMeetingEndedWebhookRooms).toEqual([]);
		expect(roomRepository.state).toEqual({ status: MeetRoomStatus.ACTIVE_MEETING, meetingId: 'sid-B' });
		expect(cleanups).toEqual([]);
	});

	it('releases the names of a meeting whose start was never processed when LiveKit runs no meeting', async () => {
		const { service, webhookDispatcherService, cleanups } = buildMeetingService({ liveSid: null });

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(webhookDispatcherService.sendMeetingEndedWebhookRooms).toEqual([]);
		expect(cleanups.sort()).toEqual(ROOM_STATE_CLEANUPS);
	});

	it('cleans nothing up when it cannot ask LiveKit whether a meeting runs', async () => {
		const { service, livekitService, cleanups } = buildMeetingService({ liveSid: null });
		livekitService.unreachable = true;

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-1' });

		expect(cleanups).toEqual([]);
	});

	it('attributes the end to the duration limit for a caller that knows only the room', async () => {
		const redis = new FakeRedisService();
		await redis.set('ov_meet:meeting_ended_reason:room-1', 'sid-N');
		const { service, webhookDispatcherService } = buildFinishedService(redis);

		await service.handleRoomFinished({ name: 'room-1' });

		expect(webhookDispatcherService.sendMeetingEndedWebhookReasons).toEqual([
			MeetMeetingEndedReason.MAX_DURATION_REACHED
		]);
	});

	it('reports a normal end when no force-end flag stands', async () => {
		const { service, webhookDispatcherService } = buildFinishedService();

		await service.handleRoomFinished({ name: 'room-1' });

		expect(webhookDispatcherService.sendMeetingEndedWebhookReasons).toEqual([undefined]);
	});

	it('still scopes the attribution to the meeting when the caller names it', async () => {
		const redis = new FakeRedisService();
		await redis.set('ov_meet:meeting_ended_reason:room-1', 'sid-OLD');
		const { service, webhookDispatcherService } = buildFinishedService(redis, 'sid-NEW');

		await service.handleRoomFinished({ name: 'room-1', sid: 'sid-NEW' });

		expect(webhookDispatcherService.sendMeetingEndedWebhookReasons).toEqual([undefined]);
	});
});

describe('LivekitWebhookService.handleParticipantLeft (an egress leaving the room)', () => {
	const RECORDING_ID = 'room-1--EG_1--uid1';
	const broadcastEgress = new EgressInfo({ egressId: 'EG_1', roomName: 'room-1', streamResults: [{}] });
	const recordingEgress = new EgressInfo({
		egressId: 'EG_1',
		roomName: 'room-1',
		status: EgressStatus.EGRESS_ACTIVE,
		fileResults: [{ filename: 'room-1--uid1.mp4' }]
	});

	const buildEgressLeftService = (
		egress: EgressInfo,
		{ recordingStatus = MeetRecordingStatus.ACTIVE, reachable = false } = {}
	) => {
		const departures: { roomId: string; egressId: string }[] = [];
		const released: string[] = [];
		const finished: MeetRecordingInfo[] = [];
		const service = buildWebhookService([
			{
				finishRecording: async (recording: MeetRecordingInfo) => {
					finished.push(recording);
					return true;
				}
			},
			{
				findByRecordingId: async (recordingId: string) => ({
					recordingId,
					roomId: 'room-1',
					status: recordingStatus
				})
			},
			{ getEgress: async () => [egress], isEgressReachable: async () => reachable },
			{},
			{},
			{},
			{},
			{ releaseParticipantName: async (_roomId: string, name: string) => released.push(name) },
			{},
			{},
			{},
			{},
			new FakeRedisService(),
			new FakeLogger(),
			{
				handleEgressParticipantLeft: async (roomId: string, egressId: string) =>
					departures.push({ roomId, egressId })
			}
		]);
		const leave = () =>
			service.handleParticipantLeft(
				{ name: 'room-1' } as Room,
				{ identity: 'EG_1', name: 'EG_1', kind: ParticipantInfo_Kind.EGRESS } as ParticipantInfo
			);

		return { leave, departures, released, finished };
	};

	it('does nothing when the media server no longer lists the egress that left', async () => {
		const service = buildWebhookService([
			{},
			{},
			{ getEgress: async () => [] },
			{},
			{},
			{},
			{},
			{},
			{},
			{},
			{},
			{},
			{},
			new FakeLogger(),
			{}
		]);

		await expect(
			service.handleParticipantLeft(
				{ name: 'room-1' } as Room,
				{ identity: 'EG_1', kind: ParticipantInfo_Kind.EGRESS } as ParticipantInfo
			)
		).resolves.toBeUndefined();
	});

	it('hands the departure of a broadcast egress to the broadcast, as no participant of the meeting', async () => {
		const { leave, departures, released, finished } = buildEgressLeftService(broadcastEgress);

		await leave();

		expect(departures).toEqual([{ roomId: 'room-1', egressId: 'EG_1' }]);
		expect(released).toEqual([]);
		expect(finished).toEqual([]);
	});

	it('ends as failed a recording in progress whose egress no longer answers', async () => {
		const { leave, departures, finished } = buildEgressLeftService(recordingEgress);

		await leave();

		expect(finished).toEqual([
			expect.objectContaining({
				recordingId: RECORDING_ID,
				status: MeetRecordingStatus.FAILED,
				error: EGRESS_LOST_ERROR,
				endDate: expect.any(Number)
			})
		]);
		expect(departures).toEqual([]);
	});

	it.each([
		['its egress still answers', { reachable: true }],
		['the recording has already ended', { recordingStatus: MeetRecordingStatus.COMPLETE }]
	])('leaves the recording alone when %s', async (_case, state) => {
		const { leave, finished } = buildEgressLeftService(recordingEgress, state);

		await leave();

		expect(finished).toEqual([]);
	});
});

describe('LivekitWebhookService.handleEgressUpdated', () => {
	let reported: MeetRecordingInfo;

	const buildUpdatedService = (storedStatus: MeetRecordingStatus) => {
		const stored = { recordingId: 'room-1--EG_1--uid', roomId: 'room-1', status: storedStatus };
		const inProgress = [MeetRecordingStatus.STARTING, MeetRecordingStatus.ACTIVE, MeetRecordingStatus.ENDING];
		const repository = {
			replaceInProgress: async (recording: MeetRecordingInfo) => {
				if (!inProgress.includes(stored.status)) return null;

				stored.status = recording.status;
				return recording;
			}
		};
		const webhooks: MeetRecordingInfo[] = [];
		const signals: MeetRecordingInfo[] = [];
		const service = buildWebhookService([
			{ toRecordingInfo: async () => reported },
			repository,
			{},
			{},
			{},
			{ sendRecordingUpdatedWebhook: (recording: MeetRecordingInfo) => webhooks.push(recording) },
			{
				sendRecordingUpdatedSignal: async (_roomId: string, recording: MeetRecordingInfo) =>
					signals.push(recording)
			},
			{},
			{},
			{},
			{},
			{},
			{},
			new FakeLogger()
		]);
		return { service, stored, webhooks, signals };
	};

	const egressReporting = (status: MeetRecordingStatus) => {
		reported = { recordingId: 'room-1--EG_1--uid', roomId: 'room-1', status } as MeetRecordingInfo;
		return new EgressInfo({ fileResults: [{}] });
	};

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('stores and reports an update of a recording in progress', async () => {
		const { service, stored, webhooks, signals } = buildUpdatedService(MeetRecordingStatus.STARTING);

		await service.handleEgressUpdated(egressReporting(MeetRecordingStatus.ACTIVE));

		expect(stored.status).toBe(MeetRecordingStatus.ACTIVE);
		expect(webhooks).toHaveLength(1);
		expect(signals).toHaveLength(1);
	});

	it('stores without reporting an update that shouldNotifyRecordingUpdate declines', async () => {
		const { service, stored, webhooks, signals } = buildUpdatedService(MeetRecordingStatus.ACTIVE);
		jest.spyOn(
			service as unknown as { shouldNotifyRecordingUpdate: () => Promise<boolean> },
			'shouldNotifyRecordingUpdate'
		).mockResolvedValue(false);

		await service.handleEgressUpdated(egressReporting(MeetRecordingStatus.ENDING));

		expect(stored.status).toBe(MeetRecordingStatus.ENDING);
		expect(webhooks).toEqual([]);
		expect(signals).toEqual([]);
	});

	it('ignores an update that arrives after the recording ended', async () => {
		const { service, stored, webhooks, signals } = buildUpdatedService(MeetRecordingStatus.COMPLETE);

		await service.handleEgressUpdated(egressReporting(MeetRecordingStatus.ENDING));

		expect(stored.status).toBe(MeetRecordingStatus.COMPLETE);
		expect(webhooks).toEqual([]);
		expect(signals).toEqual([]);
	});
});

// The media server accepts a token until it expires, so a client can reconnect with one a demotion or a member
// update revoked; Meet hears of that session only through its join.
describe('LivekitWebhookService.handleParticipantJoined (a session that joined with a revoked token)', () => {
	const ROOM = {
		name: 'room-1',
		sid: 'RM_1',
		metadata: JSON.stringify({ roomOptions: { roomName: 'Room 1' } })
	} as Room;
	const IDENTITY = 'speaker-1';
	const DEMOTED_AT = 2_000;
	const redis = new FakeRedisService();
	let liveParticipant: ParticipantInfo;
	let deleteParticipant: jest.Mock<(roomId: string, identity: string) => Promise<void>>;
	let webhookDispatcherService: { sendParticipantJoinedWebhook: jest.Mock; sendParticipantLeftWebhook: jest.Mock };
	let waitingParticipantService: { joined: jest.Mock<(roomId: string, identity: string) => Promise<void>> };
	let service: LivekitWebhookService;

	const ISSUED_BEFORE_DEMOTION = {};
	const ISSUED_AFTER_DEMOTION = { issuedAfterRevocation: DEMOTED_AT };

	const session = (issue?: { issuedAfterRevocation?: number }): ParticipantInfo =>
		({
			identity: IDENTITY,
			kind: ParticipantInfo_Kind.STANDARD,
			sid: 'PA_1',
			name: 'Ana',
			metadata:
				issue === undefined
					? ''
					: JSON.stringify({
							iat: DEMOTED_AT,
							...issue,
							roomId: ROOM.name,
							permissions: Object.fromEntries(
								MEET_PERMISSION_KEYS.map((key) => [key, false])
							) as unknown as MeetRoomMemberPermissions,
							badge: MeetRoomMemberUIBadge.OTHER
						})
		}) as ParticipantInfo;

	beforeAll(() => {
		registerDependencies();
		container.rebind(RedisService).toConstantValue(redis as unknown as RedisService);
	});

	beforeEach(() => {
		redis.store.clear();
		redis.store.set(`ov_meet:participant_tokens_revoked_at:${ROOM.name}:${IDENTITY}`, String(DEMOTED_AT));
		jest.spyOn(container.get(RoomRepository), 'findByRoomId').mockResolvedValue({ rolesUpdatedAt: 0 } as never);
		deleteParticipant = jest.fn(async () => {});
		webhookDispatcherService = { sendParticipantJoinedWebhook: jest.fn(), sendParticipantLeftWebhook: jest.fn() };
		waitingParticipantService = { joined: jest.fn(async () => {}) };
		const silent = () => {};

		service = buildWebhookService([
			{ startAutoRecordingIfNeeded: async () => {} },
			{ findAllByRoomIdAndStatus: async () => [] },
			{ getParticipant: async () => liveParticipant, deleteParticipant },
			{ getMeetRoomName: async () => 'Room 1' },
			{},
			webhookDispatcherService,
			{},
			{ releaseParticipantName: async () => {} },
			{},
			{},
			{ cleanupState: async () => {} },
			container.get(TokenService),
			redis,
			{ info: silent, warn: silent, debug: silent, verbose: silent, error: silent },
			{ getBroadcasts: async () => [] },
			{},
			waitingParticipantService
		]);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('removes a session that joined with the token it held before its demotion, and reports neither its join nor its departure', async () => {
		liveParticipant = session(ISSUED_BEFORE_DEMOTION);

		await service.handleParticipantJoined(ROOM, liveParticipant);
		await service.handleParticipantLeft(ROOM, liveParticipant);

		expect(deleteParticipant).toHaveBeenCalledWith(ROOM.name, IDENTITY);
		expect(webhookDispatcherService.sendParticipantJoinedWebhook).not.toHaveBeenCalled();
		expect(webhookDispatcherService.sendParticipantLeftWebhook).not.toHaveBeenCalled();
	});

	it('keeps a session whose token is current, and reports its join and its departure', async () => {
		liveParticipant = session(ISSUED_AFTER_DEMOTION);

		await service.handleParticipantJoined(ROOM, liveParticipant);
		await service.handleParticipantLeft(ROOM, liveParticipant);

		expect(deleteParticipant).not.toHaveBeenCalled();
		expect(webhookDispatcherService.sendParticipantJoinedWebhook).toHaveBeenCalledTimes(1);
		expect(webhookDispatcherService.sendParticipantLeftWebhook).toHaveBeenCalledTimes(1);
	});

	it('keeps a session the server gave current metadata after it joined', async () => {
		liveParticipant = session(ISSUED_AFTER_DEMOTION);

		await service.handleParticipantJoined(ROOM, session(ISSUED_BEFORE_DEMOTION));

		expect(deleteParticipant).not.toHaveBeenCalled();
		expect(webhookDispatcherService.sendParticipantJoinedWebhook).toHaveBeenCalledTimes(1);
	});

	it('keeps a session that joined with a revoked token when the participant has since reconnected as a new session', async () => {
		liveParticipant = { ...session(ISSUED_BEFORE_DEMOTION), sid: 'PA_2' } as ParticipantInfo;

		await service.handleParticipantJoined(ROOM, session(ISSUED_BEFORE_DEMOTION));

		expect(deleteParticipant).not.toHaveBeenCalled();
		expect(webhookDispatcherService.sendParticipantJoinedWebhook).toHaveBeenCalledTimes(1);
	});

	it('does not ask the media server about a session whose token is current', async () => {
		liveParticipant = session(ISSUED_AFTER_DEMOTION);
		const getParticipant = jest.fn(async () => liveParticipant);
		Object.assign((service as unknown as { livekitService: object }).livekitService, { getParticipant });

		await service.handleParticipantJoined(ROOM, liveParticipant);

		expect(getParticipant).not.toHaveBeenCalled();
	});

	it('releases the admission place of the participant, also of a session it then removes', async () => {
		liveParticipant = session(ISSUED_BEFORE_DEMOTION);

		await service.handleParticipantJoined(ROOM, liveParticipant);

		expect(waitingParticipantService.joined).toHaveBeenCalledWith(ROOM.name, IDENTITY);
		expect(waitingParticipantService.joined.mock.invocationCallOrder[0]).toBeLessThan(
			deleteParticipant.mock.invocationCallOrder[0]
		);
	});

	it('does not look for an admission place of a participant that is not a person', async () => {
		await service.handleParticipantJoined(ROOM, {
			...session(),
			kind: ParticipantInfo_Kind.AGENT
		} as ParticipantInfo);

		expect(waitingParticipantService.joined).not.toHaveBeenCalled();
	});

	it('leaves a session without Meet metadata alone', async () => {
		liveParticipant = session();

		await service.handleParticipantJoined(ROOM, liveParticipant);

		expect(deleteParticipant).not.toHaveBeenCalled();
		expect(container.get(RoomRepository).findByRoomId).not.toHaveBeenCalled();
		expect(webhookDispatcherService.sendParticipantJoinedWebhook).toHaveBeenCalledTimes(1);
	});
});

describe('LivekitWebhookService participant presence and meeting state', () => {
	const ROOM = {
		name: 'room-1',
		sid: 'RM_1',
		metadata: JSON.stringify({ roomOptions: { roomName: 'Room 1' } })
	} as Room;
	const recording = {
		recordingId: 'room-1--EG_1--uid',
		roomId: 'room-1',
		status: MeetRecordingStatus.ACTIVE
	} as MeetRecordingInfo;
	const broadcasts = [{ broadcastId: 'EG_2' }, { broadcastId: 'EG_3' }];

	class AlwaysCurrentTokenService extends LivekitWebhookService {
		protected override async checkTokenCurrency() {
			return {};
		}
	}

	const participant = (overrides: Partial<ParticipantInfo> = {}) =>
		({
			identity: 'speaker-1',
			sid: 'PA_1',
			name: 'Ana',
			kind: ParticipantInfo_Kind.STANDARD,
			metadata: JSON.stringify({ userId: 'alice' }),
			...overrides
		}) as ParticipantInfo;

	const build = ({ roomRecordings = [] as MeetRecordingInfo[], roomBroadcasts = [] as unknown[] } = {}) => {
		const calls: string[] = [];
		const record =
			(name: string) =>
			async (...args: unknown[]) => {
				calls.push(
					`${name}(${args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(', ')})`
				);
			};
		const webhooks = { sendParticipantJoinedWebhook: jest.fn(), sendParticipantLeftWebhook: jest.fn() };
		const service = new AlwaysCurrentTokenService(
			...([
				{ startAutoRecordingIfNeeded: async () => {} },
				{
					findAllByRoomIdAndStatus: async (_roomId: string, statuses: MeetRecordingStatus[]) =>
						roomRecordings.filter(({ status }) => statuses.includes(status))
				},
				{},
				{ getMeetRoomName: async () => 'Room 1' },
				{},
				webhooks,
				{
					sendRecordingUpdatedSignal: async (
						roomId: string,
						info: MeetRecordingInfo | undefined,
						sid: string
					) => calls.push(`recordingSignal(${roomId}, ${info?.recordingId}, ${sid})`),
					sendBroadcastUpdatedSignal: async (roomId: string, info: { broadcastId: string }, sid: string) =>
						calls.push(`broadcastSignal(${roomId}, ${info.broadcastId}, ${sid})`)
				},
				{ releaseParticipantName: record('releaseName') },
				{ upsertUserInRoom: record('upsertPresence'), removeUserFromRoom: record('removePresence') },
				{},
				{ cleanupState: record('cleanupAi') },
				{
					parseRoomMemberTokenMetadata: (metadata: string) => {
						const parsed = JSON.parse(metadata);

						if (!parsed.userId && !parsed.anonymous) throw new Error('invalid');

						return parsed;
					}
				},
				new FakeRedisService(),
				new FakeLogger(),
				{ getBroadcasts: async () => roomBroadcasts },
				{},
				{ joined: async () => {} },
				{},
				{ recheck: () => {} }
			] as unknown as ConstructorParameters<typeof LivekitWebhookService>)
		);

		return { service, calls, webhooks };
	};

	it('records the presence of a signed-in user and tells them about the recording and broadcasts in progress', async () => {
		const { service, calls, webhooks } = build({
			roomRecordings: [recording],
			roomBroadcasts: broadcasts
		});

		await service.handleParticipantJoined(ROOM, participant());

		expect(webhooks.sendParticipantJoinedWebhook).toHaveBeenCalledWith(
			expect.objectContaining({ roomId: 'room-1', roomName: 'Room 1' })
		);
		expect(calls).toEqual([
			'upsertPresence(alice, room-1, speaker-1)',
			`recordingSignal(room-1, ${recording.recordingId}, PA_1)`,
			'broadcastSignal(room-1, EG_2, PA_1)',
			'broadcastSignal(room-1, EG_3, PA_1)'
		]);
	});

	it('tells a joining participant about a recording that is still starting', async () => {
		const starting = { ...recording, recordingId: 'room-1--EG_9--uid', status: MeetRecordingStatus.STARTING };
		const { service, calls } = build({ roomRecordings: [starting] });

		await service.handleParticipantJoined(ROOM, participant({ metadata: '' }));

		expect(calls).toEqual([`recordingSignal(room-1, ${starting.recordingId}, PA_1)`]);
	});

	it('prefers the recording that is already recording over one still starting', async () => {
		const starting = { ...recording, recordingId: 'room-1--EG_9--uid', status: MeetRecordingStatus.STARTING };
		const { service, calls } = build({ roomRecordings: [starting, recording] });

		await service.handleParticipantJoined(ROOM, participant({ metadata: '' }));

		expect(calls).toEqual([`recordingSignal(room-1, ${recording.recordingId}, PA_1)`]);
	});

	it('records no presence for a participant whose metadata names no user', async () => {
		const { service, calls, webhooks } = build();

		await service.handleParticipantJoined(ROOM, participant({ metadata: JSON.stringify({ anonymous: true }) }));
		await service.handleParticipantJoined(ROOM, participant({ metadata: 'not json' }));

		expect(webhooks.sendParticipantJoinedWebhook).toHaveBeenCalledTimes(2);
		expect(calls).toEqual([]);
	});

	it('ignores the join of a participant that is not a person', async () => {
		const { service, calls, webhooks } = build({ roomBroadcasts: broadcasts });

		await service.handleParticipantJoined(ROOM, participant({ kind: ParticipantInfo_Kind.EGRESS }));

		expect(webhooks.sendParticipantJoinedWebhook).not.toHaveBeenCalled();
		expect(calls).toEqual([]);
	});

	it('reports the departure, clears the presence and releases the name of a signed-in user', async () => {
		const { service, calls, webhooks } = build();

		await service.handleParticipantLeft(ROOM, participant());

		expect(webhooks.sendParticipantLeftWebhook).toHaveBeenCalledWith(
			expect.objectContaining({ roomId: 'room-1', roomName: 'Room 1' })
		);
		expect(calls).toEqual([
			'removePresence(alice, room-1)',
			expect.stringMatching(/^releaseName\(room-1, /),
			'cleanupAi(room-1, PA_1, speaker-1)'
		]);
	});

	it('clears no presence for an anonymous participant leaving', async () => {
		const { service, calls } = build();

		await service.handleParticipantLeft(ROOM, participant({ metadata: '' }));

		expect(calls).toEqual([expect.stringMatching(/^releaseName/), 'cleanupAi(room-1, PA_1, speaker-1)']);
	});

	it('ignores the departure of a participant that is neither a person nor an egress', async () => {
		const { service, calls, webhooks } = build();

		await service.handleParticipantLeft(ROOM, participant({ kind: ParticipantInfo_Kind.AGENT }));

		expect(webhooks.sendParticipantLeftWebhook).not.toHaveBeenCalled();
		expect(calls).toEqual([]);
	});
});

describe('LivekitWebhookService.webhookEventBelongsToOpenViduMeet', () => {
	const meetMetadata = JSON.stringify({ createdBy: 'openviduMeet' });
	const foreignMetadata = JSON.stringify({ createdBy: 'someone-else' });

	const build = ({ liveMetadata = '', existing = [] as string[] } = {}) => {
		const service = buildWebhookService([
			{},
			{},
			{ getRoomMetadata: async () => liveMetadata },
			{ meetRoomExists: async (roomId: string) => existing.includes(roomId) },
			{},
			{},
			{},
			{},
			{},
			{},
			{},
			{},
			{},
			new FakeLogger()
		]);
		return (event: object) => service.webhookEventBelongsToOpenViduMeet(event as never);
	};

	it('claims a room Meet created that still exists in Meet', async () => {
		const belongs = build({ existing: ['room-1'] });

		expect(await belongs({ room: { name: 'room-1', metadata: meetMetadata } })).toBe(true);
	});

	it('rejects a room Meet created but no longer has', async () => {
		expect(await build()({ room: { name: 'room-1', metadata: meetMetadata } })).toBe(false);
	});

	it('rejects a room someone else created, even under the name of a Meet room', async () => {
		const belongs = build({ existing: ['room-1'] });

		expect(await belongs({ room: { name: 'room-1', metadata: foreignMetadata } })).toBe(false);
	});

	it('reads the live room metadata when the event carries none', async () => {
		expect(await build({ liveMetadata: meetMetadata })({ room: { name: 'room-1', metadata: '' } })).toBe(true);
		expect(await build({ existing: ['room-1'] })({ room: { name: 'room-1', metadata: '' } })).toBe(true);
		expect(await build()({ room: { name: 'room-1', metadata: '' } })).toBe(false);
	});

	it('identifies the room of an egress or ingress event by its room name', async () => {
		expect(await build({ liveMetadata: meetMetadata })({ egressInfo: { roomName: 'room-1' } })).toBe(true);
		expect(await build({ existing: ['room-1'] })({ ingressInfo: { roomName: 'room-1' } })).toBe(true);
		expect(await build()({ egressInfo: { roomName: 'room-1' } })).toBe(false);
	});

	it('rejects an event that names no room at all', async () => {
		expect(await build({ liveMetadata: meetMetadata, existing: [''] })({ egressInfo: {} })).toBe(false);
	});
});

describe('LivekitWebhookService egress routing', () => {
	const build = () => {
		const broadcastEvents: EgressInfo[] = [];
		const created: MeetRecordingInfo[] = [];
		const signals: string[] = [];
		const startedWebhooks: MeetRecordingInfo[] = [];
		const service = buildWebhookService([
			{ toRecordingInfo: async (egress: EgressInfo) => RecordingHelper.toRecordingInfo(egress, 'Room 1') },
			{ create: async (recording: MeetRecordingInfo) => created.push(recording) },
			{},
			{},
			{},
			{ sendRecordingStartedWebhook: (recording: MeetRecordingInfo) => startedWebhooks.push(recording) },
			{
				sendRecordingUpdatedSignal: async (roomId: string, recording: MeetRecordingInfo) =>
					signals.push(`${roomId}:${recording.recordingId}`)
			},
			{},
			{},
			{},
			{},
			{},
			{},
			new FakeLogger(),
			{ handleEgressEvent: async (egress: EgressInfo) => broadcastEvents.push(egress) }
		]);
		return { service, broadcastEvents, created, signals, startedWebhooks };
	};

	it('hands a stream egress to the broadcast and stores nothing as a recording', async () => {
		const { service, broadcastEvents, created } = build();
		const egress = new EgressInfo({ egressId: 'EG_1', roomName: 'room-1', streamResults: [{}] });

		await service.handleEgressStarted(egress);
		await service.handleEgressUpdated(egress);
		await service.handleEgressEnded(egress);

		expect(broadcastEvents).toEqual([egress, egress, egress]);
		expect(created).toEqual([]);
	});

	it('stores a started file egress as a recording, reports it and tells the room', async () => {
		const { service, broadcastEvents, created, signals, startedWebhooks } = build();
		const egress = new EgressInfo({
			egressId: 'EG_1',
			roomName: 'room-1',
			status: EgressStatus.EGRESS_STARTING,
			fileResults: [{ filename: 'room-1--uid1.mp4' }]
		});

		await service.handleEgressStarted(egress);

		expect(broadcastEvents).toEqual([]);
		expect(created).toEqual([
			expect.objectContaining({
				recordingId: 'room-1--EG_1--uid1',
				roomName: 'Room 1',
				status: MeetRecordingStatus.STARTING
			})
		]);
		expect(startedWebhooks).toEqual(created);
		expect(signals).toEqual(['room-1:room-1--EG_1--uid1']);
	});

	it('ignores an egress that writes both a file and a stream', async () => {
		const { service, broadcastEvents, created } = build();

		await service.handleEgressStarted(
			new EgressInfo({ egressId: 'EG_1', roomName: 'room-1', streamResults: [{}], fileResults: [{}] })
		);

		expect(broadcastEvents).toEqual([]);
		expect(created).toEqual([]);
	});
});

/** A webhook is LiveKit telling about something that already happened: failing to process it must not fail it. */
describe('LivekitWebhookService handlers whose collaborators fail', () => {
	const failing = () => Promise.reject(new Error('MongoDB unreachable'));
	const ROOM = { name: 'room-1', sid: 'RM_1', metadata: '' } as Room;
	const person = {
		identity: 'speaker-1',
		sid: 'PA_1',
		name: 'Ana',
		kind: ParticipantInfo_Kind.STANDARD,
		metadata: ''
	} as ParticipantInfo;

	const service = buildWebhookService([
		{ startAutoRecordingIfNeeded: async () => {}, reactivateAutoRecording: async () => {} },
		{ findAllByRoomIdAndStatus: failing },
		{},
		{ getMeetRoom: failing },
		{ finishMeeting: failing },
		{ sendParticipantJoinedWebhook: () => {}, sendParticipantLeftWebhook: () => {} },
		{},
		{ releaseParticipantName: failing },
		{},
		{},
		{ cleanupState: async () => {} },
		{},
		{ get: async () => null, delete: failing },
		new FakeLogger(),
		{ getBroadcasts: async () => [] },
		new FakeMeetingDurationLimitService(),
		{ joined: async () => {} }
	]);

	it.each([
		['a participant join', () => service.handleParticipantJoined(ROOM, person)],
		['a participant departure', () => service.handleParticipantLeft(ROOM, person)],
		['a room start', () => service.handleRoomStarted(ROOM)],
		['a room end', () => service.handleRoomFinished(ROOM)],
		[
			'a recording egress',
			() =>
				service.handleEgressUpdated(
					new EgressInfo({
						egressId: 'EG_1',
						roomName: 'room-1',
						fileResults: [{ filename: 'room-1--u.mp4' }]
					})
				)
		]
	])('resolves %s', async (_case, handle) => {
		await expect(handle()).resolves.toBeUndefined();
	});
});

describe('LivekitWebhookService.getEventFromWebhook', () => {
	const service = buildWebhookService([{}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, new FakeLogger()]);
	const body = JSON.stringify({ event: 'room_started', id: 'EV_1', room: { name: 'room-1' } });
	const signed = async (payload: string, secret = MEET_ENV.LIVEKIT_API_SECRET) => {
		const token = new AccessToken(MEET_ENV.LIVEKIT_API_KEY, secret);
		token.sha256 = crypto.createHash('sha256').update(payload).digest('base64');
		return token.toJwt();
	};

	it('reads an event LiveKit signed', async () => {
		const event = await service.getEventFromWebhook(body, await signed(body));

		expect(event).toMatchObject({ event: 'room_started', id: 'EV_1', room: { name: 'room-1' } });
	});

	it('refuses an event whose body is not the one signed, signed with another secret, or not signed', async () => {
		await expect(
			service.getEventFromWebhook(body.replace('room-1', 'room-2'), await signed(body))
		).rejects.toThrow();
		await expect(service.getEventFromWebhook(body, await signed(body, 'another-secret'))).rejects.toThrow();
		await expect(service.getEventFromWebhook(body)).rejects.toThrow();
	});
});

describe('LivekitWebhookService saving connections', () => {
	const room = { name: 'room-1', sid: 'RM_1', metadata: '{"createdBy":"openviduMeet"}' } as Room;
	const person = {
		identity: 'alice',
		sid: 'PA_1',
		name: 'Alice',
		kind: ParticipantInfo_Kind.STANDARD
	} as ParticipantInfo;

	const build = () => {
		const webSocket = { recheck: jest.fn() };
		const service = buildWebhookService(
			[
				{ startAutoRecordingIfNeeded: async () => {}, reactivateAutoRecording: async () => {} },
				{ findAllByRoomIdAndStatus: async () => [] },
				{},
				{ getMeetRoomName: async () => 'Room 1', getMeetRoom: async () => ({ status: MeetRoomStatus.OPEN }) },
				{ activateMeeting: async () => ({ roomId: 'room-1', config: {} }) },
				{
					sendParticipantJoinedWebhook: jest.fn(),
					sendParticipantLeftWebhook: jest.fn(),
					sendMeetingStartedWebhook: jest.fn()
				},
				{},
				{ releaseParticipantName: jest.fn(async () => {}) },
				{},
				{},
				{},
				{},
				new FakeRedisService(),
				new FakeLogger(),
				{ getBroadcasts: async () => [] },
				new FakeMeetingDurationLimitService(),
				{ joined: async () => {} }
			],
			webSocket
		);
		return { service, webSocket };
	};

	it('has the saving connections of a participant who left checked again, and of no one else', async () => {
		const { service, webSocket } = build();

		await service.handleParticipantLeft(room, person);

		expect(webSocket.recheck.mock.calls).toEqual([['room-1', 'alice']]);
	});

	it('has the saving connections of the room checked again when its meeting finishes', async () => {
		const { service, webSocket } = build();

		await service.handleRoomFinished(room);

		expect(webSocket.recheck.mock.calls).toEqual([['room-1']]);
	});
});
