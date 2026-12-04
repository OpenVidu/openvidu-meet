import { describe, expect, it } from '@jest/globals';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import { ChatSaveLimiter } from '../../../src/services/chat-save-limiter.js';

class ClockedLimiter extends ChatSaveLimiter {
	time = 1_000_000;

	protected override now(): number {
		return this.time;
	}

	get size(): number {
		return this.buckets.size;
	}
}

const takes = (limiter: ChatSaveLimiter, count: number, roomId = 'room-1', identity = 'alice') =>
	Array.from({ length: count }, () => limiter.take(roomId, identity)).filter(Boolean).length;

describe('ChatSaveLimiter', () => {
	it('allows the burst, then refuses', () => {
		const limiter = new ClockedLimiter();

		expect(takes(limiter, 100)).toBe(INTERNAL_CONFIG.CHAT_SAVE_BURST);
	});

	it('refills at the rate, up to the burst', () => {
		const limiter = new ClockedLimiter();
		takes(limiter, 100);

		limiter.time += 2000;
		expect(takes(limiter, 100)).toBe(2 * INTERNAL_CONFIG.CHAT_SAVE_RATE_PER_SECOND);

		limiter.time += 60_000;
		expect(takes(limiter, 100)).toBe(INTERNAL_CONFIG.CHAT_SAVE_BURST);
	});

	it('refills a fraction of a token with the time that passes, so that none is lost between messages', () => {
		const limiter = new ClockedLimiter();
		takes(limiter, 100);

		limiter.time += 100;
		expect(limiter.take('room-1', 'alice')).toBe(false);

		limiter.time += 100;
		expect(limiter.take('room-1', 'alice')).toBe(true);
	});

	it('counts each participant of each room on its own', () => {
		const limiter = new ClockedLimiter();
		takes(limiter, 100);

		expect(limiter.take('room-1', 'bob')).toBe(true);
		expect(limiter.take('room-2', 'alice')).toBe(true);
		expect(limiter.take('room-1', 'alice')).toBe(false);
	});

	it('drops the entries that are full again, and only those', () => {
		const limiter = new ClockedLimiter();
		const refill = (INTERNAL_CONFIG.CHAT_SAVE_BURST / INTERNAL_CONFIG.CHAT_SAVE_RATE_PER_SECOND) * 1000;
		limiter.take('room-1', 'idle');
		limiter.time += refill - 1;
		limiter.take('room-1', 'busy');
		expect(limiter.size).toBe(2);

		limiter.time += 1;
		limiter.take('room-1', 'busy');

		expect(limiter.size).toBe(1);
		expect(takes(limiter, 100, 'room-1', 'idle')).toBe(INTERNAL_CONFIG.CHAT_SAVE_BURST);
	});
});
