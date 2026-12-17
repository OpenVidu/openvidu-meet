import { describe, expect, it, jest } from '@jest/globals';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import { FileScheduledTasksService } from '../../../src/services/file-scheduled-tasks.service.js';
import type { IScheduledTask } from '../../../src/models/task-scheduler.model.js';
import type { FileService } from '../../../src/services/file.service.js';
import type { TaskSchedulerService } from '../../../src/services/task-scheduler.service.js';

describe('FileScheduledTasksService', () => {
	it('registers the clean-up of files on its interval, running the file service', async () => {
		const registerTask = jest.fn<(task: IScheduledTask) => void>();
		const cleanUp = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);

		new FileScheduledTasksService(
			{ cleanUp } as unknown as FileService,
			{
				registerTask
			} as unknown as TaskSchedulerService
		);

		expect(registerTask).toHaveBeenCalledWith(
			expect.objectContaining({
				name: 'fileCleanupGC',
				type: 'cron',
				scheduleOrDelay: INTERNAL_CONFIG.FILE_CLEANUP_GC_INTERVAL
			})
		);
		await (registerTask.mock.calls[0][0].callback as () => Promise<void>)();
		expect(cleanUp).toHaveBeenCalledTimes(1);
	});
});
