import { describe, expect, it } from '@jest/globals';
import { MeetingPresenceService } from '../../../src/services/meeting-presence.service.js';
import type { RedisService } from '../../../src/services/redis.service.js';

class FakeRedis {
	readonly hashes = new Map<string, Map<string, string>>();

	async setHashField(key: string, field: string, value: string): Promise<void> {
		const hash = this.hashes.get(key) ?? new Map<string, string>();
		this.hashes.set(key, hash.set(field, value));
	}

	async removeHashField(key: string, field: string): Promise<void> {
		const hash = this.hashes.get(key);
		hash?.delete(field);

		if (hash?.size === 0) this.hashes.delete(key);
	}

	async getHash(key: string): Promise<Record<string, string>> {
		return Object.fromEntries(this.hashes.get(key) ?? []);
	}

	async getHashFieldNames(key: string): Promise<string[]> {
		return [...(this.hashes.get(key)?.keys() ?? [])];
	}

	/** Whether any key or field still names the text. */
	mentions(text: string): boolean {
		return [...this.hashes].some(([key, hash]) => key.includes(text) || [...hash.keys()].some((f) => f.includes(text)));
	}
}

const build = () => {
	const redis = new FakeRedis();
	const service = new MeetingPresenceService(redis as unknown as RedisService);
	return { redis, service };
};

describe('MeetingPresenceService', () => {
	it('tells which meetings a user is in, and as which participant', async () => {
		const { service } = build();
		await service.upsertUserInRoom('alice', 'room-1', 'alice-p1');
		await service.upsertUserInRoom('alice', 'room-2', 'alice-p2');
		await service.upsertUserInRoom('alice2', 'room-3', 'alice2-p3');

		expect(await service.getUserMeetings('alice')).toEqual([
			{ roomId: 'room-1', participantIdentity: 'alice-p1' },
			{ roomId: 'room-2', participantIdentity: 'alice-p2' }
		]);
		expect(await service.getUserMeetings('bob')).toEqual([]);
	});

	it('forgets a user who left one meeting', async () => {
		const { service } = build();
		await service.upsertUserInRoom('alice', 'room-1', 'alice-p1');
		await service.upsertUserInRoom('alice', 'room-2', 'alice-p2');

		await service.removeUserFromRoom('alice', 'room-1');

		expect(await service.getUserMeetings('alice')).toEqual([{ roomId: 'room-2', participantIdentity: 'alice-p2' }]);
	});

	it('forgets every user of a meeting that ended, both ways', async () => {
		const { redis, service } = build();
		await service.upsertUserInRoom('alice', 'room-1', 'alice-p1');
		await service.upsertUserInRoom('bob', 'room-1', 'bob-p1');
		await service.upsertUserInRoom('bob', 'room-2', 'bob-p2');

		await service.removeRoomFromAllUsers('room-1');
		await service.removeRoomFromAllUsers('room-9');

		expect(await service.getUserMeetings('alice')).toEqual([]);
		expect(await service.getUserMeetings('bob')).toEqual([{ roomId: 'room-2', participantIdentity: 'bob-p2' }]);
		expect(redis.mentions('room-1')).toBe(false);
	});

	it('forgets every meeting of a deleted user, both ways', async () => {
		const { redis, service } = build();
		await service.upsertUserInRoom('alice', 'room-1', 'alice-p1');
		await service.upsertUserInRoom('alice', 'room-2', 'alice-p2');
		await service.upsertUserInRoom('bob', 'room-1', 'bob-p1');

		await service.removeUserFromAllRooms('alice');
		await service.removeUserFromAllRooms('nobody');

		expect(redis.mentions('alice')).toBe(false);
		expect(await service.getUserMeetings('bob')).toEqual([{ roomId: 'room-1', participantIdentity: 'bob-p1' }]);
	});
});
