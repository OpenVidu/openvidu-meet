import { MeetRoomStatus } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type { IScheduledTask } from '../models/task-scheduler.model.js';
import { RoomRepository } from '../repositories/room.repository.js';
import { runConcurrently } from '../utils/concurrency.utils.js';
import { LivekitWebhookService } from './livekit-webhook.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { RoomService } from './room.service.js';
import { TaskSchedulerService } from './task-scheduler.service.js';

/**
 * Owns the periodic sweeps around a room's lifecycle: deleting expired rooms and reconciling the
 * room status with LiveKit.
 */
@injectable()
export class RoomScheduledTasksService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(RoomRepository) protected roomRepository: RoomRepository,
		@inject(RoomService) protected roomService: RoomService,
		@inject(TaskSchedulerService) protected taskSchedulerService: TaskSchedulerService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(LivekitWebhookService) protected livekitWebhookService: LivekitWebhookService
	) {
		this.registerScheduledTasks();
	}

	/**
	 * Registers all scheduled tasks related to rooms.
	 */
	protected registerScheduledTasks(): void {
		const expiredRoomsGCTask: IScheduledTask = {
			name: 'expiredRoomsGC',
			type: 'cron',
			scheduleOrDelay: INTERNAL_CONFIG.ROOM_EXPIRED_GC_INTERVAL,
			callback: this.deleteExpiredRooms.bind(this)
		};
		this.taskSchedulerService.registerTask(expiredRoomsGCTask);

		const validateRoomsStatusGCTask: IScheduledTask = {
			name: 'validateRoomsStatusGC',
			type: 'cron',
			scheduleOrDelay: INTERNAL_CONFIG.ROOM_ACTIVE_VERIFICATION_GC_INTERVAL,
			callback: this.validateRoomsStatusGC.bind(this)
		};
		this.taskSchedulerService.registerTask(validateRoomsStatusGCTask);
	}

	/**
	 * Performs garbage collection for expired rooms.
	 *
	 * This method checks for rooms that have an auto-deletion date in the past and
	 * tries to delete them based on their auto-deletion policy.
	 */
	protected async deleteExpiredRooms(): Promise<void> {
		this.logger.verbose(`Checking expired rooms at ${new Date(Date.now()).toISOString()}`);

		try {
			const BATCH_SIZE = INTERNAL_CONFIG.BATCH_SIZE_ROOMS_EXPIRED_GC;
			let nextPageToken: string | undefined;
			let hasMore = true;
			let totalDeletedCandidates = 0;
			let hasAnyExpiredRoom = false;

			while (hasMore) {
				const expiredRoomsPage = await this.roomRepository.findExpiredRooms(BATCH_SIZE, nextPageToken);

				if (expiredRoomsPage.rooms.length === 0) {
					break;
				}

				hasAnyExpiredRoom = true;
				totalDeletedCandidates += expiredRoomsPage.rooms.length;
				this.logger.verbose(
					`Trying to delete batch of ${expiredRoomsPage.rooms.length} expired Meet rooms: ${expiredRoomsPage.rooms.map((room) => room.roomId).join(', ')}`
				);

				await this.roomService.bulkDeleteMeetRooms(expiredRoomsPage.rooms);

				hasMore = expiredRoomsPage.isTruncated;
				nextPageToken = expiredRoomsPage.nextPageToken;
			}

			if (!hasAnyExpiredRoom) {
				this.logger.verbose(`No expired rooms found.`);
				return;
			}

			this.logger.verbose(`Expired rooms cleanup finished. Total rooms processed: ${totalDeletedCandidates}`);
		} catch (error) {
			this.logger.error('Error deleting expired rooms:', error);
		}
	}

	/**
	 * Reconciles Mongo's room status against LiveKit's, in both directions: rooms marked active in
	 * the database that no longer exist in LiveKit, and rooms marked open, or active for another
	 * meeting, that already have a live meeting there. Each direction is independent and
	 * self-contained, so one failing doesn't skip the other.
	 */
	protected async validateRoomsStatusGC(): Promise<void> {
		await this.reconcileActiveMeetingsGoneFromLiveKit();
		await this.reconcileOpenRoomsGC();
	}

	/**
	 * Checks for inconsistent rooms.
	 *
	 * This method checks for rooms that are marked as active in the database but do not exist in LiveKit.
	 * If such a room is found, it triggers the room finished logic for the meeting the room recorded when
	 * it was read, so a meeting that started since is left alone.
	 */
	protected async reconcileActiveMeetingsGoneFromLiveKit(): Promise<void> {
		this.logger.verbose(`Checking inconsistent rooms at ${new Date(Date.now()).toISOString()}`);

		try {
			const BATCH_SIZE = INTERNAL_CONFIG.BATCH_SIZE_ROOMS_STATUS_VALIDATION_GC;
			let nextPageToken: string | undefined;
			let hasMore = true;
			let hasAnyActiveRoom = false;
			let totalInconsistentRooms = 0;

			while (hasMore) {
				const activeRoomsPage = await this.roomRepository.findActiveRooms(BATCH_SIZE, nextPageToken);

				if (activeRoomsPage.rooms.length === 0) {
					break;
				}

				hasAnyActiveRoom = true;

				const roomIds: string[] = activeRoomsPage.rooms.map((room) => room.roomId);
				const meetingStates = await this.roomRepository.findMeetingStates(roomIds);
				const roomExistenceMap = await this.livekitService.roomsExist(roomIds);

				const roomsToCleanup = roomIds.filter(
					(roomId) =>
						meetingStates.get(roomId)?.status === MeetRoomStatus.ACTIVE_MEETING &&
						!roomExistenceMap.get(roomId)
				);

				totalInconsistentRooms += roomsToCleanup.length;

				if (roomsToCleanup.length > 0) {
					this.logger.warn(
						`Found ${roomsToCleanup.length} rooms active in DB but not in LiveKit in current batch. Cleaning up...`
					);

					await runConcurrently(
						roomsToCleanup,
						async (roomId) => {
							try {
								await this.livekitWebhookService.handleRoomFinished({
									name: roomId,
									sid: meetingStates.get(roomId)?.meetingId
								});
							} catch (error) {
								this.logger.error(`Error cleaning up room '${roomId}':`, error);
								// Continue with other rooms even if one fails
							}
						},
						{ concurrency: INTERNAL_CONFIG.CONCURRENCY_VALIDATE_ROOMS_STATUS, failFast: true }
					);
				}

				hasMore = activeRoomsPage.isTruncated;
				nextPageToken = activeRoomsPage.nextPageToken;
			}

			if (!hasAnyActiveRoom) {
				this.logger.verbose(`No active rooms found. Skipping room consistency check.`);
				return;
			}

			if (totalInconsistentRooms === 0) {
				this.logger.verbose(`All active rooms are consistent with LiveKit. No cleanup needed.`);
				return;
			}

			this.logger.warn(
				`Room consistency check finished. Total inconsistent rooms processed: ${totalInconsistentRooms}`
			);
		} catch (error) {
			this.logger.error('Error checking inconsistent rooms:', error);
		}
	}

	/**
	 * Checks for rooms that already have a live meeting in LiveKit that the database does not record: rooms
	 * marked as open, and rooms active for another meeting. An active room without a recorded meeting is
	 * left alone.
	 */
	protected async reconcileOpenRoomsGC(): Promise<void> {
		this.logger.verbose(`Checking open rooms with a live meeting at ${new Date(Date.now()).toISOString()}`);

		try {
			const liveRooms = await this.livekitService.listRooms();

			if (liveRooms.length === 0) {
				this.logger.verbose('No active LiveKit rooms found. Skipping open-room reconciliation.');
				return;
			}

			const meetingStates = await this.roomRepository.findMeetingStates(liveRooms.map((room) => room.name));
			const roomsToReconcile = liveRooms.filter((room) => {
				const state = meetingStates.get(room.name);

				return (
					state?.meetingId !== room.sid &&
					(state?.status === MeetRoomStatus.OPEN ||
						(state?.status === MeetRoomStatus.ACTIVE_MEETING && !!state.meetingId))
				);
			});

			if (roomsToReconcile.length === 0) {
				this.logger.verbose('All LiveKit-active rooms are already reflected as active in DB.');
				return;
			}

			this.logger.warn(
				`Found ${roomsToReconcile.length} rooms active in LiveKit that DB records as open or active for another meeting. Reconciling...`
			);

			await runConcurrently(
				roomsToReconcile,
				async (room) => {
					try {
						await this.livekitWebhookService.handleRoomStarted(room);
					} catch (error) {
						this.logger.error(`Error reconciling room '${room.name}':`, error);
						// Continue with other rooms even if one fails
					}
				},
				{ concurrency: INTERNAL_CONFIG.CONCURRENCY_VALIDATE_ROOMS_STATUS, failFast: true }
			);

			this.logger.warn(`Open-room reconciliation finished. Total rooms reconciled: ${roomsToReconcile.length}`);
		} catch (error) {
			this.logger.error('Error reconciling open rooms with a live meeting:', error);
		}
	}
}
