import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { MEET_ENV } from '../../../src/environment.js';
import {
	errorAiAssistantAlreadyStarting,
	errorAiAssistantCannotBeStopped,
	errorCaptionsDisabled,
	errorCaptionsDisabledInDeployment,
	errorParticipantUpdateInProgress
} from '../../../src/models/error.model.js';
import { AiAssistantService } from '../../../src/services/ai-assistant.service.js';

const ROOM_ID = 'room-1';
const noopLogger = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {}, verbose: () => {} };

class FakeAssistantState {
	readonly sets = new Map<string, Set<string>>();

	private setOf(roomId: string, capability: string): Set<string> {
		const key = `${roomId}:${capability}`;
		return this.sets.get(key) ?? this.sets.set(key, new Set()).get(key)!;
	}

	async addParticipant(roomId: string, capability: string, member: string): Promise<void> {
		this.setOf(roomId, capability).add(member);
	}

	async removeParticipant(roomId: string, capability: string, member: string): Promise<number> {
		return this.setOf(roomId, capability).delete(member) ? 1 : 0;
	}

	async isParticipant(roomId: string, capability: string, member: string): Promise<boolean> {
		return this.setOf(roomId, capability).has(member);
	}

	async countParticipants(roomId: string, capability: string): Promise<number> {
		return this.setOf(roomId, capability).size;
	}

	async clearParticipants(roomId: string, capability: string): Promise<void> {
		this.setOf(roomId, capability).clear();
	}

	members(): string[] {
		return [...this.sets.values()].flatMap((set) => [...set]);
	}
}

class FakeLiveKit {
	dispatch: { id: string } | null = null;
	created = 0;
	stopped: string[] = [];
	failCreate = false;
	/** The LiveKit session of each participant in the meeting, by identity. */
	sessions = new Map<string, string>();

	async findParticipant(_roomId: string, identity: string) {
		const sid = this.sessions.get(identity);
		return sid ? { identity, sid } : undefined;
	}

	async getAgentDispatch() {
		return this.dispatch;
	}

	async createAgent() {
		if (this.failCreate) throw new Error('LiveKit refused the dispatch');

		this.created++;
		this.dispatch = { id: `AD_${this.created}` };
		return this.dispatch;
	}

	async stopAgent(id: string) {
		this.stopped.push(id);
		this.dispatch = null;
	}
}

describe('AiAssistantService (live captions)', () => {
	const originalCaptions = MEET_ENV.CAPTIONS_ENABLED;
	let redis: FakeAssistantState;
	let agents: FakeLiveKit;
	let lockFree: boolean;
	let lockHeld: boolean;
	let roomCaptions: boolean;
	let pushes: { identity: string; lockHeld: boolean }[];
	let pushFailure: Error | undefined;
	let service: AiAssistantService;

	beforeEach(() => {
		MEET_ENV.CAPTIONS_ENABLED = 'true';
		redis = new FakeAssistantState();
		agents = new FakeLiveKit();
		lockFree = true;
		lockHeld = false;
		roomCaptions = true;
		pushes = [];
		pushFailure = undefined;
		const mutex = {
			withRetryLock: async <T>(_key: string, _ttl: number, callback: () => Promise<T>) => {
				if (!lockFree) return null;

				lockHeld = true;

				try {
					return await callback();
				} finally {
					lockHeld = false;
				}
			}
		};
		const roomService = { getMeetRoom: async () => ({ config: { captions: { enabled: roomCaptions } } }) };
		const roomMembers = {
			applyDataTopicsToLiveParticipant: async (_roomId: string, identity: string) => {
				pushes.push({ identity, lockHeld });

				if (pushFailure) throw pushFailure;
			}
		};
		service = new AiAssistantService(
			...([noopLogger, roomService, agents, mutex, redis, roomMembers] as unknown as ConstructorParameters<
				typeof AiAssistantService
			>)
		);
	});

	afterEach(() => {
		MEET_ENV.CAPTIONS_ENABLED = originalCaptions;
	});

	it('starts one assistant for the room and shares it with every participant who asks', async () => {
		const first = await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
		const second = await service.createLiveCaptionsAssistant(ROOM_ID, 'ben');

		expect(first).toEqual({ id: 'AD_1', status: 'active' });
		expect(second).toEqual({ id: 'AD_1', status: 'active' });
		expect(agents.created).toBe(1);
		expect(redis.members().sort()).toEqual(['ana', 'ben']);
	});

	it('stops the assistant only when the last participant using it turns it off', async () => {
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ben');

		await service.cancelAssistant('ignored', ROOM_ID, 'ana');
		expect(agents.stopped).toEqual([]);

		await service.cancelAssistant('ignored', ROOM_ID, 'ben');
		expect(agents.stopped).toEqual(['AD_1']);
	});

	it('leaves the assistant running when someone who never turned it on turns it off', async () => {
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');

		await service.cancelAssistant('ignored', ROOM_ID, 'stranger');

		expect(agents.stopped).toEqual([]);
		expect(redis.members()).toEqual(['ana']);
	});

	it('leaves an assistant nobody is tracked for alone when someone who never turned it on turns it off', async () => {
		agents.dispatch = { id: 'AD_orphan' };

		await service.cancelAssistant('ignored', ROOM_ID, 'stranger');

		expect(agents.stopped).toEqual([]);
	});

	it('turns captions off for the last participant even when the assistant is already gone', async () => {
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
		agents.dispatch = null;

		await expect(service.cancelAssistant('ignored', ROOM_ID, 'ana')).resolves.toBeUndefined();
		expect(redis.members()).toEqual([]);
		expect(agents.stopped).toEqual([]);
	});

	it('does not count a participant whose assistant could not be started', async () => {
		agents.failCreate = true;

		await expect(service.createLiveCaptionsAssistant(ROOM_ID, 'ana')).rejects.toThrow(
			'LiveKit refused the dispatch'
		);
		expect(redis.members()).toEqual([]);
	});

	it('answers 409 to a start or a stop while another change of the assistant holds the room', async () => {
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
		lockFree = false;

		await expect(service.createLiveCaptionsAssistant(ROOM_ID, 'ben')).rejects.toEqual(
			errorAiAssistantAlreadyStarting(ROOM_ID)
		);
		await expect(service.cancelAssistant('ignored', ROOM_ID, 'ana')).rejects.toEqual(
			errorAiAssistantCannotBeStopped(ROOM_ID)
		);
		expect(agents.created).toBe(1);
		expect(redis.members()).toEqual(['ana']);
	});

	it('lets someone who never turned captions on leave without waiting for the room', async () => {
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
		lockFree = false;

		await expect(service.cancelAssistant('ignored', ROOM_ID, 'stranger')).resolves.toBeUndefined();
		expect(redis.members()).toEqual(['ana']);
	});

	it('refuses to start captions disabled for the deployment or for the room', async () => {
		MEET_ENV.CAPTIONS_ENABLED = 'false';
		await expect(service.createLiveCaptionsAssistant(ROOM_ID, 'ana')).rejects.toEqual(
			errorCaptionsDisabledInDeployment()
		);

		MEET_ENV.CAPTIONS_ENABLED = 'true';
		roomCaptions = false;
		await expect(service.createLiveCaptionsAssistant(ROOM_ID, 'ana')).rejects.toEqual(
			errorCaptionsDisabled(ROOM_ID)
		);
		expect(agents.created).toBe(0);
	});

	it('forgets a participant who leaves, and everyone when the meeting ends', async () => {
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ben');

		await service.cleanupState(ROOM_ID, 'ana');
		expect(redis.members()).toEqual(['ben']);
		expect(agents.stopped).toEqual([]);

		await service.cleanupState(ROOM_ID);
		expect(redis.members()).toEqual([]);
		expect(agents.stopped).toEqual(['AD_1']);
	});

	it('never fails the webhook that triggers a cleanup', async () => {
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
		lockFree = false;

		await expect(service.cleanupState(ROOM_ID, 'ana')).resolves.toBeUndefined();
		await expect(service.cleanupState(ROOM_ID)).resolves.toBeUndefined();
		expect(redis.members()).toEqual(['ana']);
	});

	it('pushes no data topics for a caller who is not in the meeting, and counts them by identity', async () => {
		await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
		await service.cancelAssistant('ignored', ROOM_ID, 'ana');

		expect(pushes).toEqual([]);
	});

	describe('for a caller counted by identity before joining the meeting', () => {
		beforeEach(async () => {
			await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
			agents.sessions.set('ana', 'PA_ana_1');
		});

		it('stops counting them when they cancel from their session', async () => {
			await service.cancelAssistant('ignored', ROOM_ID, 'ana');

			expect(redis.members()).toEqual([]);
			expect(agents.stopped).toEqual(['AD_1']);
		});

		it('stops counting them when their session leaves', async () => {
			await service.cleanupState(ROOM_ID, 'PA_ana_1', 'ana');

			expect(redis.members()).toEqual([]);
			expect(agents.stopped).toEqual(['AD_1']);
		});
	});

	describe('for a participant in the meeting', () => {
		beforeEach(() => {
			agents.sessions.set('ana', 'PA_ana_1');
		});

		it('counts their LiveKit session and pushes their data topics once the assistant lock is released', async () => {
			await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');

			expect(redis.members()).toEqual(['PA_ana_1']);
			expect(pushes).toEqual([{ identity: 'ana', lockHeld: false }]);
		});

		it('pushes their data topics on every cancel, also when they were not counted, so a retry repairs a failure', async () => {
			await service.cancelAssistant('ignored', ROOM_ID, 'ana');
			await service.cancelAssistant('ignored', ROOM_ID, 'ana');

			expect(pushes.map(({ identity }) => identity)).toEqual(['ana', 'ana']);
		});

		it('does not count them, and stops an assistant nobody else uses, when the push of a new dispatch fails', async () => {
			pushFailure = errorParticipantUpdateInProgress('ana', ROOM_ID);

			await expect(service.createLiveCaptionsAssistant(ROOM_ID, 'ana')).rejects.toEqual(pushFailure);

			expect(redis.members()).toEqual([]);
			expect(agents.stopped).toEqual(['AD_1']);
		});

		it('leaves the assistant of the others running when the push of a later caller fails', async () => {
			await service.createLiveCaptionsAssistant(ROOM_ID, 'ben');
			pushFailure = errorParticipantUpdateInProgress('ana', ROOM_ID);

			await expect(service.createLiveCaptionsAssistant(ROOM_ID, 'ana')).rejects.toEqual(pushFailure);

			expect(redis.members()).toEqual(['ben']);
			expect(agents.stopped).toEqual([]);
		});

		it('answers the failure of the push on cancel after forgetting them, and a retry pushes again', async () => {
			await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
			pushFailure = new Error('LiveKit refused the update');

			await expect(service.cancelAssistant('ignored', ROOM_ID, 'ana')).rejects.toBe(pushFailure);
			expect(redis.members()).toEqual([]);

			pushFailure = undefined;
			await service.cancelAssistant('ignored', ROOM_ID, 'ana');

			expect(pushes).toHaveLength(3);
		});

		it('keeps the new session of a participant counted when the leave of an older one arrives late', async () => {
			await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
			agents.sessions.set('ana', 'PA_ana_2');
			await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');

			await service.cleanupState(ROOM_ID, 'PA_ana_1');

			expect(redis.members()).toEqual(['PA_ana_2']);
			expect(agents.stopped).toEqual([]);
		});

		it('does not count the new session of a participant who reloads, until they turn captions on', async () => {
			await service.createLiveCaptionsAssistant(ROOM_ID, 'ana');
			await service.createLiveCaptionsAssistant(ROOM_ID, 'ben');

			await service.cleanupState(ROOM_ID, 'PA_ana_1');
			agents.sessions.set('ana', 'PA_ana_2');

			expect(await redis.isParticipant(ROOM_ID, 'live_captions', 'PA_ana_2')).toBe(false);
			expect(redis.members()).toEqual(['ben']);
		});
	});
});
