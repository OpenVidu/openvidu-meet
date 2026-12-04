import { injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';

interface Bucket {
	tokens: number;
	updatedAt: number;
}

/**
 * Limits the messages a replica saves of each participant of a meeting, with a token bucket held in the
 * process: a burst of `CHAT_SAVE_BURST` that refills at `CHAT_SAVE_RATE_PER_SECOND`. It is keyed by room and
 * participant identity, not by connection, so reconnecting refills nothing.
 */
@injectable()
export class ChatSaveLimiter {
	protected readonly buckets = new Map<string, Bucket>();
	protected sweptAt = 0;

	/**
	 * @returns Whether the participant may have one more message saved now, which spends a token when so
	 */
	take(roomId: string, participantIdentity: string): boolean {
		const now = this.now();
		const { CHAT_SAVE_BURST: burst, CHAT_SAVE_RATE_PER_SECOND: rate } = INTERNAL_CONFIG;
		this.sweep(now, (burst / rate) * 1000);

		const key = `${roomId}\0${participantIdentity}`;
		const bucket = this.buckets.get(key) ?? { tokens: burst, updatedAt: now };
		bucket.tokens = Math.min(burst, bucket.tokens + ((now - bucket.updatedAt) * rate) / 1000);
		bucket.updatedAt = now;
		this.buckets.set(key, bucket);

		if (bucket.tokens < 1) return false;

		bucket.tokens -= 1;
		return true;
	}

	protected now(): number {
		return Date.now();
	}

	/** A bucket untouched for the time its burst takes to refill is full again, so it is dropped. */
	protected sweep(now: number, refillMs: number): void {
		if (now - this.sweptAt < refillMs) return;

		this.sweptAt = now;

		for (const [key, { updatedAt }] of this.buckets) {
			if (now - updatedAt >= refillMs) this.buckets.delete(key);
		}
	}
}
