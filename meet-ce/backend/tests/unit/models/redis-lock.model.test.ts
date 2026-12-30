import { describe, expect, it } from '@jest/globals';
import { RedisRedlock, ResendSafeIoredisAdapter } from '../../../src/models/redis-lock.model.js';

const KEY = 'ov_meet_lock:recording_active_room-1';

/** Redis behind a connection that closes before the first reply, so that ioredis sends the command again. */
class ReplyLosingRedis {
	readonly stored = new Map<string, string>();

	async set(key: string, value: string): Promise<'OK' | null> {
		this.setNX(key, value);
		return this.setNX(key, value);
	}

	async get(key: string): Promise<string | null> {
		return this.stored.get(key) ?? null;
	}

	private setNX(key: string, value: string): 'OK' | null {
		if (this.stored.has(key)) return null;

		this.stored.set(key, value);
		return 'OK';
	}
}

describe('RedisRedlock when the reply to an acquisition is lost', () => {
	const build = () => {
		const redis = new ReplyLosingRedis();
		const adapter = new ResendSafeIoredisAdapter(redis as never);
		return { redis, redlock: new RedisRedlock(adapter, 0, 0) };
	};

	it('returns the lock it took', async () => {
		const { redis, redlock } = build();

		const lock = await redlock.acquire([KEY], 60_000);

		expect(lock.value).toBe(redis.stored.get(KEY));
	});

	it('refuses a lock that somebody else holds', async () => {
		const { redis, redlock } = build();
		redis.stored.set(KEY, 'other holder');

		await expect(redlock.acquire([KEY], 60_000)).rejects.toThrow('already held');
		expect(redis.stored.get(KEY)).toBe('other holder');
	});
});
