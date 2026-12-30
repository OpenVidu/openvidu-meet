import { EventEmitter } from 'events';
import { inject, injectable } from 'inversify';
import type { RedisOptions, SentinelAddress } from 'ioredis';
import { Redis } from 'ioredis';
import ms from 'ms';
import type { IoredisAdapter } from 'redlock-universal';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MEET_ENV } from '../environment.js';
import { internalError } from '../models/error.model.js';
import { RedisRedlock, ResendSafeIoredisAdapter } from '../models/redis-lock.model.js';
import { LoggerService } from './logger.service.js';

@injectable()
export class RedisService extends EventEmitter {
	protected readonly DEFAULT_TTL: number = ms('32 days');
	protected client: Redis;
	protected subscriber?: Redis;
	protected redlockAdapter: IoredisAdapter;
	protected isConnected = false;

	constructor(@inject(LoggerService) protected logger: LoggerService) {
		super();

		const redisOptions = this.loadRedisConfig();
		this.client = new Redis(redisOptions);

		// Shared distributed-lock adapter over the shared client. Reused
		// across every Redlock so the release/extend Lua scripts stay EVALSHA-cached.
		this.redlockAdapter = new ResendSafeIoredisAdapter(this.client);

		this.setupEventHandlers();
	}

	protected setupEventHandlers(): void {
		const onConnect = () => {
			if (!this.isConnected) {
				this.logger.info('Connected to Redis');
			} else {
				this.logger.info('Reconnected to Redis');
			}

			this.isConnected = true;
			this.emit('redisConnected');
		};

		const onError = (error: Error) => {
			this.logger.error('Redis error', error);
			this.emit('redisError', error);

			// If Redis connection fails during startup, terminate the process
			if (!this.isConnected) {
				this.logger.error('Failed to connect to Redis during startup. Terminating process...');
				process.exit(1);
			}
		};

		const onDisconnect = () => {
			this.isConnected = false;
			this.logger.warn('Redis disconnected');
			this.emit('redisDisconnected');
		};

		this.client.on('connect', onConnect);
		this.client.on('error', onError);
		this.client.on('end', onDisconnect);
	}

	/**
	 * Creates a distributed-lock engine backed by `redlock-universal`.
	 *
	 * @param retryCount Retries beyond the first acquisition attempt. `0` means
	 * fail fast on contention. Negative values (the historical "retry forever"
	 * sentinel) are unused and normalised to `0`.
	 * @param retryDelay Delay between retries in milliseconds.
	 */
	createRedlock(retryCount = -1, retryDelay = 200): RedisRedlock {
		return new RedisRedlock(this.redlockAdapter, Math.max(0, retryCount), retryDelay);
	}

	public onReady(callback: () => void) {
		if (this.isConnected) {
			callback();
		}

		this.on('redisConnected', callback);
	}

	public onDisconnected(callback: () => void) {
		this.on('redisDisconnected', callback);
	}

	get database(): number {
		return this.client.options.db ?? 0;
	}

	async publish(channel: string, message: string): Promise<void> {
		await this.client.publish(channel, message);
	}

	/**
	 * Subscribes on a connection of its own, since a subscribed connection runs no other command.
	 * ioredis subscribes it again after every reconnection.
	 */
	async subscribe(channel: string, onMessage: (message: string) => void): Promise<void> {
		this.subscriber ??= this.createSubscriber();
		this.subscriber.on('message', (receivedChannel: string, message: string) => {
			if (receivedChannel === channel) {
				onMessage(message);
			}
		});
		await this.subscriber.subscribe(channel);
	}

	private createSubscriber(): Redis {
		const subscriber = this.client.duplicate();
		subscriber.on('error', (error: Error) => this.logger.warn('Redis subscriber error', error));
		return subscriber;
	}

	/**
	 * Retrieves all keys from Redis that match the specified pattern.
	 *
	 * @param pattern - The pattern to match against Redis keys.
	 * @returns A promise that resolves to an array of matching keys.
	 * @throws {internalRecordingError} If there is an error retrieving keys from Redis.
	 */
	async getKeys(pattern: string): Promise<string[]> {
		let cursor = '0';
		const keys: string[] = [];

		do {
			const [nextCursor, partialKeys] = await this.client.scan(
				cursor,
				'MATCH',
				pattern,
				'COUNT',
				INTERNAL_CONFIG.BATCH_SIZE_REDIS_SCAN
			);
			keys.push(...partialKeys);
			cursor = nextCursor;
		} while (cursor !== '0');

		return keys;
	}

	/**
	 * Checks existence for multiple keys using a pipeline to reduce Redis roundtrips.
	 *
	 * @param keys - Keys to verify
	 * @returns Boolean existence flags ordered as input keys
	 */
	async existsMany(keys: string[]): Promise<boolean[]> {
		if (keys.length === 0) {
			return [];
		}

		try {
			const pipeline = this.client.pipeline();

			for (const key of keys) {
				pipeline.exists(key);
			}

			const pipelineResults = await pipeline.exec();

			if (!pipelineResults) {
				return keys.map(() => false);
			}

			return pipelineResults.map(([error, result], index) => {
				if (error) {
					this.logger.warn(`Error checking existence for Redis key '${keys[index]}'`, error);
					return false;
				}

				return Number(result) === 1;
			});
		} catch (error) {
			this.logger.error('Error checking multiple key existence in Redis', error);
			throw internalError('checking multiple key existence in Redis');
		}
	}

	/**
	 * Checks if a given key exists in the Redis store.
	 *
	 * @param {string} key - The key to check for existence.
	 * @returns {Promise<boolean>} - A promise that resolves to `true` if the key exists, otherwise `false`.
	 */
	async exists(key: string): Promise<boolean> {
		try {
			const result = await this.client.exists(key);
			return result === 1;
		} catch {
			return false;
		}
	}

	/**
	 * Retrieves multiple string values in a single Redis roundtrip.
	 *
	 * @param keys - Keys to fetch
	 * @returns Values ordered as input keys. Missing keys are returned as null.
	 */
	async getMany(keys: string[]): Promise<Array<string | null>> {
		if (keys.length === 0) {
			return [];
		}

		try {
			return await this.client.mget(keys);
		} catch (error) {
			this.logger.error('Error getting multiple values from Redis', error);
			throw internalError('getting multiple values from Redis');
		}
	}

	/**
	 * Retrieves a value from Redis for a given key.
	 *
	 * @param key - The key to retrieve the value for.
	 */
	get(key: string): Promise<string | null> {
		try {
			return this.client.get(key);
		} catch (error) {
			this.logger.error(`Error getting value from Redis for key '${key}'`, error);
			throw internalError('getting value from Redis');
		}
	}

	/**
	 * Sets a value in Redis with a specified TTL (time-to-live) in milliseconds.
	 * @param key - The key under which the value will be stored.
	 * @param value - The value to be stored.
	 * @param ttlMs TTL in milliseconds for the key. If not provided, the key will not expire.
	 * @returns A promise that resolves to 'OK' if the operation is successful.
	 * @throws Error if there is an issue setting the value in Redis.
	 */
	async set(key: string, value: string | number | boolean, ttlMs?: number): Promise<string> {
		try {
			const stringValue = value.toString();

			if (ttlMs !== undefined) {
				await this.client.set(key, stringValue, 'PX', ttlMs);
			} else {
				await this.client.set(key, stringValue);
			}

			return 'OK';
		} catch (error) {
			this.logger.error(`Error setting value in Redis with TTL for key '${key}'`, error);
			throw error;
		}
	}

	/**
	 * Deletes one or more keys from Redis.
	 *
	 * @param keys - A single key string or an array of key strings to delete from Redis
	 * @returns A Promise that resolves to the number of keys that were successfully deleted
	 * @throws {Error} Throws an internal error if the deletion operation fails
	 */
	delete(keys: string | string[]): Promise<number> {
		try {
			if (typeof keys === 'string') {
				keys = [keys];
			}

			return this.client.del(keys);
		} catch {
			throw internalError(`deleting key from Redis`);
		}
	}

	/**
	 * Atomically deletes a key only while it still holds the given value.
	 *
	 * @returns `true` if the key was deleted, `false` if it was gone or holds another value
	 */
	deleteIfEquals(key: string, value: string): Promise<boolean> {
		return this.redlockAdapter.delIfMatch(key, value);
	}

	/**
	 * Atomically sets a value only if the key doesn't exist (SET with NX option).
	 *
	 * @param {string} key - The key to set
	 * @param {string} value - The value to set, unique to this call: it is what tells its own write from that of
	 * another caller when the connection closes before the reply and ioredis sends the command again
	 * @param {number} ttlMs - TTL in milliseconds
	 * @returns {Promise<boolean>} - True if this call set the key, false if it already existed
	 */
	async setIfNotExists(key: string, value: string, ttlMs: number): Promise<boolean> {
		try {
			const result = await this.client.set(key, value, 'PX', ttlMs, 'NX');
			return result === 'OK' || (await this.client.get(key)) === value;
		} catch (error) {
			this.logger.error(`Error setting value with NX option in Redis for key '${key}'`, error);
			throw error;
		}
	}

	/**
	 * Runs a Lua script atomically.
	 *
	 * @param {string} script - The Lua script
	 * @param {string[]} keys - The keys the script reads or writes, available as `KEYS`
	 * @param {Array<string | number>} args - The script arguments, available as `ARGV`
	 * @returns {Promise<unknown>} - The value the script returns
	 */
	async runScript(script: string, keys: string[], args: Array<string | number>): Promise<unknown> {
		try {
			return await this.client.eval(script, keys.length, ...keys, ...args);
		} catch (error) {
			this.logger.error(`Error running a Lua script in Redis for keys '${keys.join(', ')}'`, error);
			throw error;
		}
	}

	/**
	 * Sets an expiration time on an existing key.
	 *
	 * @param {string} key - The key to set expiration on
	 * @param {number} ttlMs - TTL in milliseconds
	 * @returns {Promise<boolean>} - True if expiration was set successfully
	 */
	async setExpiration(key: string, ttlMs: number): Promise<boolean> {
		try {
			const result = await this.client.pexpire(key, ttlMs);
			return result === 1;
		} catch (error) {
			this.logger.error(`Error setting expiration in Redis for key '${key}'`, error);
			throw error;
		}
	}

	/**
	 * Adds a member to a Redis Set and refreshes the key TTL atomically.
	 *
	 * @param key - The key of the set
	 * @param member - The member to add
	 * @param ttlMs - TTL in milliseconds to (re)apply to the key
	 * @returns Number of new members added (0 or 1)
	 */
	async addToSet(key: string, member: string, ttlMs?: number): Promise<number> {
		try {
			if (ttlMs !== undefined) {
				const [added] = (await this.client.multi().sadd(key, member).pexpire(key, ttlMs).exec()) as [
					[Error | null, number],
					unknown
				];
				return added[1];
			}

			return await this.client.sadd(key, member);
		} catch (error) {
			this.logger.error(`Error adding to set in Redis for key '${key}'`, error);
			throw error;
		}
	}

	/**
	 * Removes a member from a Redis Set.
	 *
	 * @param key - The key of the set
	 * @param member - The member to remove
	 * @returns Number of members removed (0 or 1)
	 */
	async removeFromSet(key: string, member: string): Promise<number> {
		try {
			return await this.client.srem(key, member);
		} catch (error) {
			this.logger.error(`Error removing from set in Redis for key '${key}'`, error);
			throw error;
		}
	}

	async isSetMember(key: string, member: string): Promise<boolean> {
		try {
			return (await this.client.sismember(key, member)) === 1;
		} catch (error) {
			this.logger.error(`Error checking set membership in Redis for key '${key}'`, error);
			throw error;
		}
	}

	/** Reads one field of a Redis hash, `null` when the hash has no such field. */
	async getHashField(key: string, field: string): Promise<string | null> {
		try {
			return await this.client.hget(key, field);
		} catch (error) {
			this.logger.error(`Error reading field '${field}' of hash '${key}' from Redis`, error);
			throw error;
		}
	}

	/** Writes one field of a Redis hash and, with `ttlMs`, (re)applies the TTL of the whole hash atomically. */
	async setHashField(key: string, field: string, value: string, ttlMs?: number): Promise<void> {
		try {
			if (ttlMs !== undefined) {
				await this.client.multi().hset(key, field, value).pexpire(key, ttlMs).exec();
				return;
			}

			await this.client.hset(key, field, value);
		} catch (error) {
			this.logger.error(`Error writing field '${field}' of hash '${key}' in Redis`, error);
			throw error;
		}
	}

	/** Removes one field of a Redis hash; the hash goes with its last field. */
	async removeHashField(key: string, field: string): Promise<void> {
		try {
			await this.client.hdel(key, field);
		} catch (error) {
			this.logger.error(`Error removing field '${field}' of hash '${key}' from Redis`, error);
			throw error;
		}
	}

	async hasHashField(key: string, field: string): Promise<boolean> {
		try {
			return (await this.client.hexists(key, field)) === 1;
		} catch (error) {
			this.logger.error(`Error checking field '${field}' of hash '${key}' in Redis`, error);
			throw error;
		}
	}

	/** Every field of a Redis hash with its value, empty when the hash does not exist. */
	async getHash(key: string): Promise<Record<string, string>> {
		try {
			return await this.client.hgetall(key);
		} catch (error) {
			this.logger.error(`Error reading hash '${key}' from Redis`, error);
			throw error;
		}
	}

	/** The field names of a Redis hash, read in one call whatever the size of the keyspace. */
	async getHashFieldNames(key: string): Promise<string[]> {
		try {
			return await this.client.hkeys(key);
		} catch (error) {
			this.logger.error(`Error reading the fields of hash '${key}' from Redis`, error);
			throw error;
		}
	}

	/**
	 * Returns the cardinality (number of members) of a Redis Set.
	 */
	async getCardinality(key: string): Promise<number> {
		try {
			return await this.client.scard(key);
		} catch (error) {
			this.logger.error(`Error reading set cardinality from Redis for key '${key}'`, error);
			throw error;
		}
	}

	cleanup() {
		this.logger.verbose('Cleaning up Redis connections');
		// Detach the connect/error/end handlers from the client itself before quitting: `quit()` can
		// still surface a stray `error` while the socket finishes closing, and with `isConnected` about
		// to be reset to false, onError would misread it as a failed initial connection and exit(1).
		this.client.removeAllListeners();
		void this.client.quit();
		this.subscriber?.removeAllListeners();
		void this.subscriber?.quit();
		this.subscriber = undefined;
		this.removeAllListeners();
		this.isConnected = false;
	}

	private loadRedisConfig(): RedisOptions {
		//Check if Redis Sentinel is configured
		if (MEET_ENV.REDIS_SENTINEL_HOST_LIST) {
			const sentinels: Array<SentinelAddress> = [];
			const sentinelHosts = MEET_ENV.REDIS_SENTINEL_HOST_LIST.split(',');
			sentinelHosts.forEach((host) => {
				const rawHost = host.split(':');

				if (rawHost.length !== 2) {
					throw new Error('The Redis Sentinel host list is required');
				}

				const hostName = rawHost[0];
				const port = parseInt(rawHost[1]);
				sentinels.push({ host: hostName, port });
			});

			if (!MEET_ENV.REDIS_SENTINEL_PASSWORD) throw new Error('The Redis Sentinel password is required');

			this.logger.verbose('Using Redis Sentinel');
			return {
				sentinels,
				sentinelPassword: MEET_ENV.REDIS_SENTINEL_PASSWORD,
				username: MEET_ENV.REDIS_USERNAME,
				password: MEET_ENV.REDIS_PASSWORD,
				name: MEET_ENV.REDIS_SENTINEL_MASTER_NAME,
				db: Number(MEET_ENV.REDIS_DB),
				maxRetriesPerRequest: null // Infinite retries
			};
		} else {
			this.logger.verbose('Using Redis standalone');
			return {
				port: Number(MEET_ENV.REDIS_PORT),
				host: MEET_ENV.REDIS_HOST,
				username: MEET_ENV.REDIS_USERNAME,
				password: MEET_ENV.REDIS_PASSWORD,
				db: Number(MEET_ENV.REDIS_DB),
				maxRetriesPerRequest: null // Infinite retries
			};
		}
	}
}
