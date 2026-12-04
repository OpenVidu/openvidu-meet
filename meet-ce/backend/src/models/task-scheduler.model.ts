import type { StringValue } from 'ms';

export type TaskType = 'cron' | 'timeout';

export interface IScheduledTask {
	name: string;
	type: TaskType;
	scheduleOrDelay: StringValue;
	callback: () => Promise<void>;
	/** A cron task that decides by itself which replica's run counts takes no cluster lock. */
	withoutLock?: boolean;
}
