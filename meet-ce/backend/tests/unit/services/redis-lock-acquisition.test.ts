import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Redis } from 'ioredis';
import type { LoggerService } from '../../../src/services/logger.service.js';
import { RedisService } from '../../../src/services/redis.service.js';

const KEY = 'ov_meet_lock:recording_active_room-1';
const TTL = 60_000;

/**
 * Redis behind a connection that closes before the reply of a SET NX and takes a while to come back,
 * so that ioredis sends the command again when part of the TTL has gone by.
 */
class ReplyLosingRedis {
	readonly locks = new Map<string, { value: string; ttl: number }>();

	set = async (key: string, value: string, _px: 'PX', ttl: number): Promise<'OK' | null> => {
		if (!this.locks.has(key)) {
			this.locks.set(key, { value, ttl: ttl - 20_000 });
		}

		return null;
	};

	/** The one script an acquisition runs: renews the lock while it holds the given value. */
	evalsha = async (_sha: string, _keys: number, key: string, value: string, ttl: string): Promise<number> => {
		const lock = this.locks.get(key);

		if (lock?.value !== value) return 0;

		lock.ttl = Number(ttl);
		return 1;
	};
}

describe('Acquiring a lock when Redis takes it but its reply is lost', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	const build = () => {
		jest.spyOn(Redis.prototype, 'connect').mockResolvedValue(undefined);
		const service = new RedisService({ verbose: () => {} } as unknown as LoggerService);
		const redis = new ReplyLosingRedis();
		Object.assign((service as unknown as { client: Redis }).client, { set: redis.set, evalsha: redis.evalsha });
		return { redis, redlock: service.createRedlock(0) };
	};

	it('returns the lock it took, with its whole TTL ahead', async () => {
		const { redis, redlock } = build();

		const lock = await redlock.acquire([KEY], TTL);

		expect(redis.locks.get(KEY)).toEqual({ value: lock.value, ttl: TTL });
	});

	it('refuses a lock that somebody else holds, leaving it as it was', async () => {
		const { redis, redlock } = build();
		redis.locks.set(KEY, { value: 'other holder', ttl: 1000 });

		await expect(redlock.acquire([KEY], TTL)).rejects.toThrow('already held');
		expect(redis.locks.get(KEY)).toEqual({ value: 'other holder', ttl: 1000 });
	});
});
