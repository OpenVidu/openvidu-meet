import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Redis } from 'ioredis';
import type { LoggerService } from '../../../src/services/logger.service.js';
import { RedisService } from '../../../src/services/redis.service.js';
import { UserTokenRevocationService } from '../../../src/services/user-token-revocation.service.js';

/**
 * Redis behind a connection that closes before the reply of a SET NX and takes a while to come back,
 * so that ioredis sends the command again when part of the TTL has gone by.
 */
class ReplyLosingRedis {
	readonly stored = new Map<string, { value: string; ttl: number }>();

	set = async (key: string, value: string, _px: 'PX', ttl: number): Promise<'OK' | null> => {
		if (!this.stored.has(key)) {
			this.stored.set(key, { value, ttl: ttl - 20_000 });
		}

		return null;
	};

	get = async (key: string): Promise<string | null> => this.stored.get(key)?.value ?? null;

	/** The one script an acquisition runs: renews the lock while it holds the given value. */
	evalsha = async (_sha: string, _keys: number, key: string, value: string, ttl: string): Promise<number> => {
		const lock = this.stored.get(key);

		if (lock?.value !== value) return 0;

		lock.ttl = Number(ttl);
		return 1;
	};
}

describe('Redis applies a SET NX but its reply is lost', () => {
	let redis: ReplyLosingRedis;
	let service: RedisService;

	beforeEach(() => {
		jest.spyOn(Redis.prototype, 'connect').mockResolvedValue(undefined);
		redis = new ReplyLosingRedis();
		service = new RedisService({ verbose: () => {} } as unknown as LoggerService);
		const { client } = service as unknown as { client: Redis };
		Object.assign(client, { set: redis.set, get: redis.get, evalsha: redis.evalsha });
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('acquiring a lock', () => {
		const KEY = 'ov_meet_lock:recording_active_room-1';
		const TTL = 60_000;

		it('returns the lock it took, with its whole TTL ahead', async () => {
			const lock = await service.createRedlock(0).acquire([KEY], TTL);

			expect(redis.stored.get(KEY)).toEqual({ value: lock.value, ttl: TTL });
		});

		it('refuses a lock that somebody else holds, leaving it as it was', async () => {
			redis.stored.set(KEY, { value: 'other holder', ttl: 1000 });

			await expect(service.createRedlock(0).acquire([KEY], TTL)).rejects.toThrow('already held');
			expect(redis.stored.get(KEY)).toEqual({ value: 'other holder', ttl: 1000 });
		});
	});

	it('exchanges a refresh token once, also when it is presented twice in the same instant', async () => {
		jest.spyOn(Date, 'now').mockReturnValue(1_000);
		const tokens = new UserTokenRevocationService(service);

		expect(await tokens.claimRefreshToken('rid-1')).toBe(true);
		expect(await tokens.claimRefreshToken('rid-1')).toBe(false);
	});
});
