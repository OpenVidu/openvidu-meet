import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { FileService } from './file.service.js';
import { TaskSchedulerService } from './task-scheduler.service.js';

/**
 * Registers the clean-up of the files shared in the chat, which deletes what a meeting that ended, a message or a
 * room deleted, a replica that stopped or a storage that failed left behind.
 */
@injectable()
export class FileScheduledTasksService {
	constructor(
		@inject(FileService) protected fileService: FileService,
		@inject(TaskSchedulerService) protected taskSchedulerService: TaskSchedulerService
	) {
		this.taskSchedulerService.registerTask({
			name: 'fileCleanupGC',
			type: 'cron',
			scheduleOrDelay: INTERNAL_CONFIG.FILE_CLEANUP_GC_INTERVAL,
			callback: () => this.fileService.cleanUp()
		});
	}
}
