import { describe, expect, it, jest } from '@jest/globals';
import ms from 'ms';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import type { WaitingSweepTick } from '../../../src/models/waiting-participant.model.js';
import type { IScheduledTask } from '../../../src/models/task-scheduler.model.js';
import { WaitingParticipantSweepTask } from '../../../src/services/waiting-participants/waiting-participant-sweep.task.js';

const SECOND = 1000;
const UNSEEN_TIMEOUT = 60 * SECOND;
const MIN_PASS_GAP = ms(INTERNAL_CONFIG.WAITING_PARTICIPANT_SWEEP_INTERVAL) / 2;
const MAX_PASS_GAP = ms(INTERNAL_CONFIG.WAITING_PARTICIPANT_SWEEP_MAX_GAP);

/**
 * Redis as the sweep and the presence of each connection see it: one clock, the last time each wait
 * was seen, and the sweep's own record of its passes, which counts one pass per interval and records a gap as the script does.
 * Expiring re-checks staleness, as the script does.
 */
class ClockedRedis {
	now = 1_800_000_000_000;
	seen = new Map<string, number>();
	expired: string[] = [];
	private lastRun?: number;
	private gapAt?: number;

	presence(waitId: string): void {
		this.seen.set(waitId, this.now);
	}

	async sweep(): Promise<WaitingSweepTick | null> {
		if (this.lastRun !== undefined && this.now >= this.lastRun && this.now - this.lastRun < MIN_PASS_GAP) {
			return null;
		}

		if (this.lastRun !== undefined && this.now - this.lastRun > MAX_PASS_GAP) {
			this.gapAt = this.now;
		}

		const tick = {
			now: this.now,
			lastRun: this.lastRun,
			gapAt: this.gapAt,
			due: [...this.seen]
				.filter(([, seenAt]) => seenAt <= this.now - UNSEEN_TIMEOUT)
				.map(([waitId]) => ({ roomId: 'room-1', waitId }))
		};
		this.lastRun = this.now;
		return tick;
	}

	async expire(_roomId: string, waitIds: string[]): Promise<void> {
		for (const waitId of waitIds) {
			if (this.seen.get(waitId)! <= this.now - UNSEEN_TIMEOUT) {
				this.seen.delete(waitId);
				this.expired.push(waitId);
			}
		}
	}
}

const buildReplica = (
	redis: ClockedRedis,
	expire = jest.fn((roomId: string, waitIds: string[]) => redis.expire(roomId, waitIds))
) => {
	const tasks: IScheduledTask[] = [];
	const warn = jest.fn();
	const sweepTask = new WaitingParticipantSweepTask(
		...([
			redis,
			{ expire },
			{ registerTask: (task: IScheduledTask) => tasks.push(task) },
			{ warn, debug: () => {}, verbose: () => {}, info: () => {}, error: () => {} }
		] as unknown as ConstructorParameters<typeof WaitingParticipantSweepTask>)
	);
	return { tasks, warn, sweepTask, expire };
};

const build = () => {
	const redis = new ClockedRedis();
	const { tasks, warn, sweepTask } = buildReplica(redis);

	/** Moves the clock, the sweep running every 5 s and each live connection answering a ping every 20 s. */
	const run = async (forMs: number, connected: string[]) => {
		const end = redis.now + forMs;

		while (redis.now < end) {
			redis.now += 5 * SECOND;

			if (redis.now % (20 * SECOND) === 0) connected.forEach((waitId) => redis.presence(waitId));

			await sweepTask.sweep();
		}
	};

	return { redis, tasks, warn, sweepTask, run };
};

describe('WaitingParticipantSweepTask', () => {
	it('runs at its interval through the scheduler, once per cluster', () => {
		const { tasks } = build();

		expect(tasks).toEqual([
			expect.objectContaining({
				name: 'waitingParticipantSweep',
				type: 'cron',
				scheduleOrDelay: INTERNAL_CONFIG.WAITING_PARTICIPANT_SWEEP_INTERVAL,
				withoutLock: true
			})
		]);
	});

	it('never expires a wait whose connection keeps answering, even after three hours', async () => {
		const { redis, run } = build();
		redis.presence('wait-ana');

		await run(3 * 60 * 60 * SECOND, ['wait-ana']);

		expect(redis.expired).toEqual([]);
	});

	it('expires a wait about a minute after its connection stopped answering', async () => {
		const { redis, run } = build();
		redis.presence('wait-ana');
		redis.presence('wait-ben');

		await run(40 * SECOND, ['wait-ana', 'wait-ben']);
		const lastSeen = redis.seen.get('wait-ben')!;
		await run(55 * SECOND, ['wait-ana']);

		expect(redis.expired).toEqual([]);

		await run(10 * SECOND, ['wait-ana']);

		expect(redis.expired).toEqual(['wait-ben']);
		expect(redis.now - lastSeen).toBeLessThanOrEqual(UNSEEN_TIMEOUT + 5 * SECOND);
	});

	it('expires nobody on the pass after a pause longer than 15 s, nor on the passes within 25 s after it', async () => {
		const { redis, sweepTask, warn, run } = build();
		redis.presence('wait-ana');
		await run(20 * SECOND, ['wait-ana']);

		redis.now += 50 * SECOND + 2;
		redis.seen.set('wait-ana', redis.now - 70 * SECOND);
		await sweepTask.sweep();
		redis.now += 5 * SECOND;
		await sweepTask.sweep();

		expect(warn).toHaveBeenCalledTimes(1);
		expect(redis.expired).toEqual([]);

		redis.presence('wait-ana');
		await run(25 * SECOND, ['wait-ana']);

		expect(redis.expired).toEqual([]);
	});

	it('expires after the pause a wait whose connection did not come back', async () => {
		const { redis, sweepTask, run } = build();
		redis.presence('wait-ana');
		redis.presence('wait-ben');
		await run(20 * SECOND, ['wait-ana', 'wait-ben']);

		redis.now += 50 * SECOND;
		await sweepTask.sweep();
		redis.presence('wait-ana');
		await run(20 * SECOND, ['wait-ana']);

		expect(redis.expired).toEqual([]);

		await run(10 * SECOND, ['wait-ana']);

		expect(redis.expired).toEqual(['wait-ben']);
	});

	it('expires a due wait once when two replicas run their pass in the same instant', async () => {
		const redis = new ClockedRedis();
		const first = buildReplica(redis);
		const second = buildReplica(redis);
		redis.presence('wait-ana');
		redis.now += UNSEEN_TIMEOUT + 5 * SECOND;

		await Promise.all([first.sweepTask.sweep(), second.sweepTask.sweep()]);

		expect(redis.expired).toEqual(['wait-ana']);
		expect(first.expire.mock.calls.length + second.expire.mock.calls.length).toBe(1);
	});

	it('goes on with the other rooms when the waits of one cannot be expired', async () => {
		const { redis, sweepTask, warn } = build();
		const expired: string[] = [];
		Object.assign((sweepTask as unknown as { waitingParticipantService: object }).waitingParticipantService, {
			expire: async (roomId: string) => {
				if (roomId === 'room-1') throw new Error('Redis down');

				expired.push(roomId);
			}
		});
		redis.sweep = async () => ({
			now: redis.now,
			due: [
				{ roomId: 'room-1', waitId: 'wait-ana' },
				{ roomId: 'room-2', waitId: 'wait-ben' }
			]
		});

		await sweepTask.sweep();

		expect(expired).toEqual(['room-2']);
		expect(warn).toHaveBeenCalledTimes(1);
	});
});
