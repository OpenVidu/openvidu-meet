import { describe, expect, it } from '@jest/globals';
import type { RedisService } from '../../../src/services/redis.service.js';
import { ParticipantNameService } from '../../../src/services/participant-name.service.js';

const noopLogger = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {}, verbose: () => {} };

/**
 * Redis for the name reservations: the reserve script takes the requested name when it is free or its identity
 * holds it, otherwise the lowest numbered name that is free, and the release script frees a name its identity
 * holds. Every keyspace scan is counted in `scans`.
 */
class FakeRedis {
	readonly names = new Map<string, string>();
	scans = 0;
	failing = false;

	async runScript(
		script: string,
		[key]: string[],
		[identity, , , , numberedPrefix, , reserved]: string[]
	): Promise<number> {
		if (this.failing) throw new Error('Redis down');

		const holder = this.names.get(key);

		if (script.includes("redis.call('EXISTS'")) {
			if ((holder === undefined || holder === identity) && reserved !== '1') {
				this.names.set(key, identity);
				return 0;
			}

			let number = 1;

			while (this.names.has(`${numberedPrefix}${number}`)) number++;

			this.names.set(`${numberedPrefix}${number}`, identity);
			return number;
		}

		if (holder !== identity) return 0;

		this.names.delete(key);
		return 1;
	}

	async getKeys(pattern: string): Promise<string[]> {
		this.scans++;

		if (this.failing) throw new Error('Redis down');

		const prefix = pattern.replace(/\*$/, '');
		return [...this.names.keys()].filter((key) => key.startsWith(prefix));
	}
}

const build = () => {
	const redis = new FakeRedis();
	const service = new ParticipantNameService(
		...([redis as unknown as RedisService, noopLogger] as unknown as ConstructorParameters<
			typeof ParticipantNameService
		>)
	);
	return { redis, service };
};

describe('ParticipantNameService', () => {
	it('numbers a taken name from its base, keeping the case it was asked in', async () => {
		const { service } = build();

		expect(await service.reserveUniqueName('room-1', 'Ana', 'p1', false)).toBe('Ana');
		expect(await service.reserveUniqueName('room-1', 'ANA', 'p2', false)).toBe('ANA_1');
		expect(await service.reserveUniqueName('room-1', 'Ana_1', 'p3', false)).toBe('Ana_2');
	});

	it('numbers the reserved name in a room whose names the server reads, in any case', async () => {
		const { service } = build();

		expect(await service.reserveUniqueName('room-1', 'meeting', 'p1', false)).toBe('meeting_1');
		expect(await service.reserveUniqueName('room-1', 'Meeting', 'p2', false)).toBe('Meeting_2');
	});

	it('leaves the reserved name alone in an encrypted room, whose names are opaque', async () => {
		const { service } = build();

		expect(await service.reserveUniqueName('room-1', 'meeting', 'p1', true)).toBe('meeting');
		expect(await service.reserveUniqueName('room-1', 'Meeting', 'p2', true)).toBe('Meeting_1');
	});

	it('gives the lowest free number again once its holder leaves', async () => {
		const { service } = build();
		await service.reserveUniqueName('room-1', 'Ana', 'p1', false);
		await service.reserveUniqueName('room-1', 'Ana', 'p2', false);
		await service.reserveUniqueName('room-1', 'Ana', 'p3', false);

		await service.releaseName('room-1', 'Ana_1', 'p2', Date.now());

		expect(await service.reserveUniqueName('room-1', 'Ana', 'p4', false)).toBe('Ana_1');
		expect(await service.reserveUniqueName('room-1', 'Ana', 'p5', false)).toBe('Ana_3');
	});

	it('numbers a name only after the names that share its whole base', async () => {
		const { service } = build();
		await service.reserveUniqueName('room-1', 'Ana', 'p1', false);
		await service.reserveUniqueName('room-1', 'Ana_Bob_1', 'p2', false);
		await service.reserveUniqueName('room-1', 'Ana_2b', 'p3', false);

		expect(await service.reserveUniqueName('room-1', 'Ana', 'p4', false)).toBe('Ana_1');
	});

	it('reserves a numbered name without scanning the keyspace', async () => {
		const { redis, service } = build();
		await service.reserveUniqueName('room-1', 'Ana', 'p1', false);
		await service.reserveUniqueName('room-1', 'Ana', 'p2', false);
		await service.reserveUniqueName('room-2', 'Ana', 'p3', false);

		expect(await service.reserveUniqueName('room-1', 'Ana', 'p4', false)).toBe('Ana_2');
		expect(await service.reserveUniqueName('room-2', 'ANA', 'p5', false)).toBe('ANA_1');
		expect(redis.scans).toBe(0);
	});

	it('hands every concurrent request for a name its own number', async () => {
		const { service } = build();

		const names = await Promise.all(
			Array.from({ length: 8 }, (_, i) => service.reserveUniqueName('room-1', 'Ana', `p${i}`, false))
		);

		expect(new Set(names).size).toBe(8);
		expect(names).toContain('Ana');
	});

	it('keeps a name released by an identity that does not hold it', async () => {
		const { service } = build();
		await service.reserveUniqueName('room-1', 'Ana', 'p1', false);

		await service.releaseName('room-1', 'Ana', 'p2', Date.now());

		expect(await service.reserveUniqueName('room-1', 'Ana', 'p3', false)).toBe('Ana_1');
	});

	it('never fails the departure whose name it cannot release', async () => {
		const { redis, service } = build();
		redis.failing = true;

		await expect(service.releaseName('room-1', 'Ana', 'p1', Date.now())).resolves.toBeUndefined();
	});
});
