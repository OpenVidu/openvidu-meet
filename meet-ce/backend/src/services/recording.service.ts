import type {
	MeetRecordingConfig,
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingField,
	MeetRecordingInfo,
	MeetRecordingLayout,
	MeetRoomConfig,
	MeetRoomField,
	MeetRoomMemberPermissions,
	ProjectedMeetRoom
} from '@openvidu-meet/typings';
import { MeetRecordingStatus } from '@openvidu-meet/typings';
import type { Archiver } from 'archiver';
import { ZipArchive } from 'archiver';
import { once } from 'events';
import { inject, injectable } from 'inversify';
import type { EgressInfo, ParticipantInfo, Room } from 'livekit-server-sdk';
import {
	EgressStatus,
	EncodedFileType,
	FileOutput,
	Output,
	StartEgressRequest,
	TemplateSource
} from 'livekit-server-sdk';
import ms from 'ms';
import type { Readable, Writable } from 'stream';
import { uid } from 'uid';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { EncodingConverter } from '../helpers/encoding-converter.helper.js';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
import { RecordingHelper } from '../helpers/recording.helper.js';
import { MeetLock } from '../helpers/redis.helper.js';
import {
	errorAnonymousAccessDisabled,
	errorInsufficientPermissions,
	errorInvalidRecordingSecret,
	errorRecordingAlreadyStarted,
	errorRecordingAlreadyStopped,
	errorRecordingAutoStartDisabled,
	errorRecordingNotFound,
	errorRecordingNotStopped,
	errorRecordingNotStreamable,
	errorRecordingStopInProgress,
	errorRoomHasNoParticipants,
	errorRoomNotFound,
	OpenViduMeetError
} from '../models/error.model.js';
import type { MeetRecordingAccess } from '../models/mongoose-schemas/recording.schema.js';
import type { RedisLock } from '../models/redis-lock.model.js';
import { RecordingRepository } from '../repositories/recording.repository.js';
import { RoomRepository } from '../repositories/room.repository.js';
import type {
	MeetRecordingPage,
	ProjectedRecording,
	RecordingQuery,
	RecordingQueryWithFields,
	RecordingQueryWithProjection
} from '../types/recording-projection.types.js';
import { runConcurrently } from '../utils/concurrency.utils.js';
import { parseRangeHeader } from '../utils/http-range.utils.js';
import { getBaseUrl } from '../utils/url.utils.js';
import { ChatSystemMessageService } from './chat-system-message.service.js';
import { FrontendEventService } from './frontend-event.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { MutexService } from './mutex.service.js';
import { RecordingAutoStartStateService } from './recording-auto-start-state.service.js';
import { RequestSessionService } from './request-session.service.js';
import { RoomAccessService } from './room-access.service.js';
import { BlobStorageService } from './storage/blob-storage.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

export const BULK_RECORDING_FIELDS = [
	'recordingId',
	'roomId',
	'status',
	'filename',
	'size',
	'layout'
] as const satisfies readonly MeetRecordingField[];

export type BulkRecording = ProjectedRecording<typeof BULK_RECORDING_FIELDS>;

export type BulkRecordingFailure = { recordingId: string; error: string };

/** What serving a recording's media needs to know about it. */
export type RecordingMedia = Pick<MeetRecordingInfo, 'status' | 'filename' | 'size' | 'layout'>;

export type RecordingStream = {
	fileSize: number | undefined;
	fileStream: Readable;
	start?: number;
	end?: number;
	contentType: string;
	attachmentName: string;
};

/** What a recording needs to name the entries it contributes to a ZIP. */
export type ZipRecording = Pick<BulkRecording, 'recordingId' | 'status' | 'filename' | 'size' | 'layout'>;

/** An entry of a ZIP: its name and how to open its content. */
export type ZipEntry = { name: string; open: () => Promise<Readable> };

/** The entries of a ZIP, produced one at a time, possibly after reading something to know them. */
export type ZipEntries = Iterable<ZipEntry> | AsyncIterable<ZipEntry>;

@injectable()
export class RecordingService {
	constructor(
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(MutexService) protected mutexService: MutexService,
		@inject(RecordingRepository) protected recordingRepository: RecordingRepository,
		@inject(RequestSessionService) protected requestSessionService: RequestSessionService,
		@inject(BlobStorageService) protected blobStorageService: BlobStorageService,
		@inject(FrontendEventService) protected frontendEventService: FrontendEventService,
		@inject(RecordingAutoStartStateService) protected recAutoStartStateService: RecordingAutoStartStateService,
		@inject(WebhookDispatcherService) protected webhookDispatcherService: WebhookDispatcherService,
		@inject(LoggerService) protected logger: LoggerService,
		@inject(RoomRepository) protected roomRepository: RoomRepository,
		@inject(RoomAccessService) protected roomAccessService: RoomAccessService,
		@inject(ChatSystemMessageService) protected chatSystemMessageService: ChatSystemMessageService
	) {}

	/**
	 * Converts an egress into the recording it reports, carrying the current name of its room.
	 *
	 * @throws The `404` room not found error when the room of the egress does not exist
	 */
	async toRecordingInfo(egressInfo: EgressInfo): Promise<MeetRecordingInfo> {
		const { roomName } = await this.getRoom(egressInfo.roomName, ['roomName']);
		return RecordingHelper.toRecordingInfo(egressInfo, roomName);
	}

	/**
	 * Starts a recording in the room. The request completes as soon as LiveKit accepts the egress:
	 * the recording is `starting` until the first track is published and LiveKit reports it active,
	 * which can take as long as the participants take to publish. `autoStartMeetingId` marks the
	 * request as a recording auto-start on behalf of that meeting (the LiveKit room sid): the
	 * deliberate-stop latch is re-checked once the `recording_active` lock is held. A stop writes the
	 * latch before its `egress_ended` releases the lock, so a stop that completed after the caller's
	 * own latch check is always visible here and cannot be overridden.
	 */
	async startRecording(
		roomId: string,
		configOverride?: {
			layout?: MeetRecordingLayout;
			encoding?: MeetRecordingEncodingPreset | MeetRecordingEncodingOptions;
		},
		autoStartMeetingId?: string
	): Promise<MeetRecordingInfo> {
		const acquiredLock = await this.acquireRoomRecordingActiveLock(roomId);

		if (!acquiredLock) throw errorRecordingAlreadyStarted(roomId);

		let egressRequested = false;

		try {
			if (autoStartMeetingId && (await this.recAutoStartStateService.isDisabled(roomId, autoStartMeetingId))) {
				throw errorRecordingAutoStartDisabled(roomId);
			}

			const roomRecordingConfig = await this.validateRoomForStartRecording(roomId);
			const request = this.generateEgressRequest(roomId, roomRecordingConfig, configOverride);
			egressRequested = true;
			const egressInfo = await this.livekitService.startEgress(request);
			const recordingInfo = await this.toRecordingInfo(egressInfo);

			this.logger.info(`Recording '${recordingInfo.recordingId}' started for room '${roomId}'`);
			return recordingInfo;
		} catch (error) {
			this.logger.debug(`Error starting recording in room '${roomId}'`, error);
			// Only the egress request can have left a recording behind: nothing before it creates one
			await (egressRequested
				? this.releaseRecordingLockIfNoEgress(roomId)
				: this.releaseRecordingActiveLock(roomId));
			throw error;
		}
	}

	/**
	 * Starts the room's recording when its config declares `autoStart` and the meeting's live state
	 * meets the configured threshold. Triggered by a join or by a promotion to moderator.
	 *
	 * @param config - The room's config when the caller already read it in this event
	 */
	async startAutoRecordingIfNeeded(
		{ name: roomId, sid: meetingId }: Room,
		candidate: ParticipantInfo,
		config?: MeetRoomConfig
	): Promise<void> {
		try {
			const { recording, e2ee } = config ?? (await this.getRoom(roomId, ['config'])).config;

			if (!recording.enabled || !recording.autoStart || e2ee.enabled) return;

			// A deliberate stop during this meeting disarms the auto-start until the meeting ends
			const recWasStoppedManually = await this.recAutoStartStateService.isDisabled(roomId, meetingId);

			if (recWasStoppedManually) {
				this.logger.verbose(
					`Skipping recording auto-start in room '${roomId}': disabled by a deliberate stop during this meeting`
				);
				return;
			}

			if (await this.mutexService.lockExists(MeetLock.getRecordingActiveLock(roomId))) return;

			const autoStartConfig = RecordingHelper.getAutoStartConfig(recording.autoStart);
			const participants = await this.livekitService.listRoomParticipants(roomId);
			const thresholdReached = this.recAutoStartStateService.hasReachedAutoStartThreshold(
				roomId,
				autoStartConfig,
				candidate,
				participants.filter((participant) => MeetParticipantHelper.isStandardParticipant(participant))
			);

			if (!thresholdReached) return;

			const recordingInfo = await this.startRecording(roomId, undefined, meetingId);
			this.logger.info(`Recording '${recordingInfo.recordingId}' auto-started in room '${roomId}'`);
		} catch (error) {
			// 404: the room was deleted between the webhook firing and this check running.
			// 409: the recording is already active (started by another join in the meantime),
			// or a deliberate stop disarmed the auto-start while this candidate was evaluated.
			if (error instanceof OpenViduMeetError && [404, 409].includes(error.statusCode)) {
				this.logger.verbose(`Skipping recording auto-start in room '${roomId}': ${error.message}`);
				return;
			}

			this.logger.error(`Error auto-starting recording in room '${roomId}':`, error);
		}
	}

	/**
	 * Reactivates the room's recording auto-start. Called when a meeting ends (`room_finished`), so
	 * the next meeting in the same room auto-starts its recording again. `meetingId` (the finishing
	 * meeting's sid) scopes the reactivation to that meeting's own flag — see
	 * {@link RecordingAutoStartStateService#activateAutoStart}. Never throws: the `room_finished`
	 * handler must not be aborted by flag bookkeeping.
	 */
	async reactivateAutoRecording(roomId: string, meetingId?: string): Promise<void> {
		await this.recAutoStartStateService.activateAutoStart(roomId, meetingId);
	}

	/**
	 * Stops a recording, whether it is already recording or still waiting for its first track. A
	 * stop is a deliberate decision, so it also disables the room's recording auto-start for the rest
	 * of the meeting.
	 *
	 * Serialized per room while it runs, so a second stop is rejected with a 409 instead of racing
	 * this one in LiveKit.
	 */
	async stopRecording(recordingId: string): Promise<MeetRecordingInfo> {
		const { roomId, egressId } = RecordingHelper.extractInfoFromRecordingId(recordingId);
		const lockKey = MeetLock.getRecordingStopLock(roomId);

		const recordingInfo = await this.mutexService.withLock(
			lockKey,
			ms(INTERNAL_CONFIG.RECORDING_STOP_LOCK_TTL),
			async () => {
				try {
					const [egress] = await this.livekitService.getEgress(roomId, egressId);
					const isStoppable =
						egress && [EgressStatus.EGRESS_ACTIVE, EgressStatus.EGRESS_STARTING].includes(egress.status);

					if (!isStoppable || (await this.hasRecordingEnded(egress))) {
						throw errorRecordingAlreadyStopped(recordingId);
					}

					// Written BEFORE stopping the egress: the flag is guaranteed to be visible on
					// every replica before the egress_ended webhook releases the recording-active lock.
					await this.recAutoStartStateService.markDisabled(roomId, egress.roomId);

					const egressInfo = await this.livekitService.stopEgressIfRunning(egressId);

					if (!egressInfo) {
						throw errorRecordingAlreadyStopped(recordingId);
					}

					this.logger.info(`Recording stopped successfully for room '${roomId}'`);
					return await this.toRecordingInfo(egressInfo);
				} catch (error) {
					this.logger.debug(`Error stopping recording '${recordingId}'`, error);
					throw error;
				}
			}
		);

		if (!recordingInfo) throw errorRecordingStopInProgress(recordingId);

		return recordingInfo;
	}

	/**
	 * Synchronizes room-derived access metadata on existing recordings for a room.
	 */
	updateRoomRecordingsAccessScopeMetadata(
		roomId: string,
		updates: { roomOwner?: string; roomUserAccess?: boolean }
	): Promise<void> {
		return this.recordingRepository.updateAccessScopeMetadataByRoomId(roomId, updates);
	}

	/**
	 * Retrieves a list of recordings based on the provided filtering, pagination, and sorting options.
	 *
	 * If the request is made with a room member token, only recordings for the associated room are returned.
	 * If the request is made by an authenticated user, access is determined by the user's role and permissions:
	 * - ADMIN: Can see all recordings
	 * - ROOM_MANAGER: Can see recordings from rooms they own OR where they are members with recordingList permission
	 * - ROOM_MEMBER: Can see recordings from rooms where they are members with recordingList permission
	 *
	 * @param filters - Filtering, pagination and sorting options
	 * @returns A promise that resolves to an object containing:
	 * - `recordings`: An array of `MeetRecordingInfo` objects representing the recordings.
	 * - `isTruncated`: A boolean indicating whether there are more items to retrieve.
	 * - `nextPageToken`: (Optional) A token to retrieve the next page of results, if available.
	 * @throws Will throw an error if there is an issue retrieving the recordings.
	 */
	async getAllRecordings(filters?: RecordingQuery): Promise<MeetRecordingPage<MeetRecordingInfo>>;

	async getAllRecordings<const TFields extends readonly MeetRecordingField[]>(
		filters: RecordingQueryWithProjection<TFields>
	): Promise<MeetRecordingPage<ProjectedRecording<TFields>>>;

	async getAllRecordings(
		filters: RecordingQueryWithFields
	): Promise<MeetRecordingPage<MeetRecordingInfo | Partial<MeetRecordingInfo>>>;

	async getAllRecordings(
		filters: RecordingQueryWithFields = {}
	): Promise<MeetRecordingPage<MeetRecordingInfo | ProjectedRecording<readonly MeetRecordingField[]>>> {
		try {
			const response = await this.recordingRepository.find(filters);
			this.logger.verbose(`Retrieved ${response.recordings.length} recordings`);
			return response;
		} catch (error) {
			this.logger.debug(`Error getting recordings`, error);
			throw error;
		}
	}

	/**
	 * Validates if the authenticated user has permission to access a specific recording.
	 * First checks if the recording exists, then validates user permissions.
	 *
	 * @param recordingId The recording identifier to validate.
	 * @param permission The permission to check.
	 * @returns The recording info if accessible.
	 * @throws Error if recording not found or insufficient permissions.
	 */
	async validateRecordingAccess(
		recordingId: string,
		permission: keyof MeetRoomMemberPermissions
	): Promise<MeetRecordingInfo>;

	async validateRecordingAccess<const TFields extends readonly MeetRecordingField[]>(
		recordingId: string,
		permission: keyof MeetRoomMemberPermissions,
		fields: TFields
	): Promise<ProjectedRecording<TFields>>;

	async validateRecordingAccess(
		recordingId: string,
		permission: keyof MeetRoomMemberPermissions,
		fields?: readonly MeetRecordingField[]
	): Promise<MeetRecordingInfo | Partial<MeetRecordingInfo>> {
		const requestedFields = fields
			? (Array.from(new Set(['roomId', ...fields])) as readonly MeetRecordingField[])
			: undefined;

		// First, check if the recording exists
		const recordingInfo = await this.recordingRepository.findByRecordingId(recordingId, requestedFields);

		if (!recordingInfo) {
			throw errorRecordingNotFound(recordingId);
		}

		// Extract roomId from the recording info
		const { roomId } = recordingInfo;

		if (!roomId) {
			throw errorRecordingNotFound(recordingId);
		}

		// Check room member permissions for the room associated with the recording
		const permissions = await this.roomAccessService.getAuthenticatedRoomMemberPermissions(roomId);

		if (!permissions[permission]) {
			this.logger.warn(`Insufficient permissions to access recording '${recordingId}'`);
			throw errorInsufficientPermissions();
		}

		return recordingInfo;
	}

	/**
	 * {@link validateRecordingAccess} for each of the given recordings, reading the recordings, and the rooms and
	 * memberships behind them, at once.
	 *
	 * @param recordingIds The recording identifiers to validate.
	 * @param permission The permission to check.
	 * @returns The accessible recordings, in the order of the identifiers, and for each of the others why it is not.
	 */
	async validateRecordingsAccess(
		recordingIds: readonly string[],
		permission: keyof MeetRoomMemberPermissions
	): Promise<{ accessible: BulkRecording[]; failed: BulkRecordingFailure[] }> {
		const stored = await this.recordingRepository.findByRecordingIds(recordingIds, BULK_RECORDING_FIELDS);
		const recordingsById = new Map(stored.map((recording) => [recording.recordingId, recording]));
		const roomIds = [...new Set(stored.map(({ roomId }) => roomId).filter(Boolean))];
		const permissionsByRoom = await this.roomAccessService.getAuthenticatedRoomMemberPermissionsInRooms(roomIds);

		const accessible: BulkRecording[] = [];
		const failed: BulkRecordingFailure[] = [];

		for (const recordingId of recordingIds) {
			const recording = recordingsById.get(recordingId);
			const roomPermissions = recording && permissionsByRoom.get(recording.roomId);
			let refusal: OpenViduMeetError | undefined;

			if (!recording?.roomId) {
				refusal = errorRecordingNotFound(recordingId);
			} else if (!roomPermissions) {
				refusal = errorRoomNotFound(recording.roomId);
			} else if (!roomPermissions[permission]) {
				this.logger.warn(`Insufficient permissions to access recording '${recordingId}'`);
				refusal = errorInsufficientPermissions();
			}

			if (refusal) {
				failed.push({ recordingId, error: refusal.message });
			} else {
				accessible.push(recording!);
			}
		}

		return { accessible, failed };
	}

	/**
	 * Deletes multiple recordings in bulk from MongoDB and blob storage.
	 * For each provided recording, the metadata and recording file are deleted (only if the status is stopped).
	 *
	 * @param recordings The recordings, already read, to delete.
	 * @returns An object containing:
	 * - `deleted`: An array of successfully deleted recording IDs.
	 * - `failed`: An array of objects containing recording IDs and error messages for those that could not be deleted.
	 */
	async bulkDeleteRecordings(
		recordings: readonly Pick<BulkRecording, 'recordingId' | 'status'>[]
	): Promise<{ deleted: string[]; failed: BulkRecordingFailure[] }> {
		const deleted: string[] = [];
		const failed: BulkRecordingFailure[] = [];

		for (const { recordingId, status } of recordings) {
			if (RecordingHelper.canBeDeleted(status)) {
				deleted.push(recordingId);
			} else {
				const { message } = errorRecordingNotStopped(recordingId);
				this.logger.debug(`Recording '${recordingId}' cannot be deleted: ${message}`);
				failed.push({ recordingId, error: message });
			}
		}

		if (deleted.length === 0) {
			this.logger.debug(`No eligible recordings found for deletion`);
			return { deleted, failed };
		}

		// Delete recordings metadata from MongoDB and media files from blob storage
		try {
			await Promise.all([
				this.recordingRepository.deleteByRecordingIds(deleted),
				this.blobStorageService.deleteRecordingMediaBatch(deleted)
			]);
			this.logger.info(`Successfully deleted ${deleted.length} recordings`);
		} catch (error) {
			this.logger.error(`Error performing bulk deletion`, error);
			throw error;
		}

		return { deleted, failed };
	}

	/**
	 * Writes a ZIP of the given entries into `output`, opening each entry only once the previous one is
	 * written, so a ZIP holds at most one storage stream whatever its size. Aborting `signal` destroys
	 * the stream being read and opens no other one. An entry that cannot be opened is left out of the ZIP.
	 */
	async writeRecordingsZip(entries: ZipEntries, output: Writable, signal: AbortSignal): Promise<void> {
		const archive = new ZipArchive({ zlib: { level: 0 } });
		// Every archive error also rejects the entry or the finalize being awaited, which reports it.
		archive.on('error', () => {});
		archive.pipe(output);

		try {
			for await (const entry of entries) {
				signal.throwIfAborted();
				const stream = await this.openZipEntry(entry);

				if (stream) {
					await this.appendToZip(archive, { name: entry.name, stream }, signal);
				}
			}

			await archive.finalize();
		} catch (error) {
			archive.unpipe(output);
			archive.abort();
			throw error;
		}
	}

	/**
	 * The entries a recording contributes to a ZIP, each opened only when it is its turn to be written.
	 * A recording that is not complete contributes none.
	 */
	*zipEntriesOf({ recordingId, status, filename, size }: ZipRecording): ZipEntries {
		if (status !== MeetRecordingStatus.COMPLETE) {
			this.logger.warn(`Recording '${recordingId}' is not complete, leaving it out of the ZIP`);
			return;
		}

		yield {
			name: filename || `${recordingId}.mp4`,
			open: async () => (await this.blobStorageService.getRecordingMedia(recordingId, size)).fileStream
		};
	}

	/** The entries of every given recording, one recording after the other. */
	async *zipEntriesOfRecordings(recordings: readonly ZipRecording[]): AsyncIterable<ZipEntry> {
		for (const recording of recordings) {
			yield* this.zipEntriesOf(recording);
		}
	}

	protected async openZipEntry({ name, open }: ZipEntry): Promise<Readable | undefined> {
		try {
			return await open();
		} catch (error) {
			this.logger.warn(`Error adding '${name}' to ZIP`, error);
			return undefined;
		}
	}

	protected async appendToZip(
		archive: Archiver,
		{ name, stream }: { name: string; stream: Readable },
		signal: AbortSignal
	): Promise<void> {
		try {
			archive.append(stream, { name });
			await once(archive, 'entry', { signal });
		} finally {
			stream.destroy();
		}
	}

	/**
	 * Deletes all recordings for a specific room.
	 * If there are active recordings, it will stop them first and then delete all recordings.
	 * This method will retry deletion for any recordings that fail to delete initially.
	 *
	 * @param roomId - The unique identifier of the room whose recordings should be deleted.
	 */
	async deleteAllRoomRecordings(roomId: string): Promise<void> {
		const concurrency = INTERNAL_CONFIG.CONCURRENCY_BULK_DELETE_ROOM_RECORDINGS;

		try {
			this.logger.info(`Starting deletion of all recordings for room '${roomId}'`);

			// Check for active recordings first
			const activeRecordings = await this.getInProgressEgresses(roomId);

			if (activeRecordings.length > 0) {
				this.logger.verbose(
					`Found ${activeRecordings.length} active recording(s) for room '${roomId}', stopping them first`
				);

				await runConcurrently(
					activeRecordings,
					async (egressInfo) => {
						const recordingId = RecordingHelper.extractRecordingIdFromEgress(egressInfo);

						try {
							this.logger.verbose(`Stopping active recording '${recordingId}'`);
							await this.livekitService.stopEgressIfRunning(egressInfo.egressId);
							// Wait a bit for recording to fully stop
							await new Promise((resolve) => setTimeout(resolve, 1000));

							// A recording whose end has not been reported by now is aborted, and reported so
							const recording = await this.getRecording(recordingId);

							if (await this.finishRecording({ ...recording, status: MeetRecordingStatus.ABORTED })) {
								this.logger.warn(`Recording '${recordingId}' did not complete successfully`);
							}

							this.logger.verbose(`Successfully stopped recording '${recordingId}'`);
						} catch (error) {
							this.logger.warn(`Failed to stop recording '${recordingId}'`, error);
							// Continue with deletion anyway
						}
					},
					{ concurrency, failFast: true }
				);
			}

			// Get all recording IDs for the room
			const allRecordingIds = await this.getAllRecordingIdsForRoom(roomId);

			if (allRecordingIds.length === 0) {
				this.logger.verbose(`No recordings found for room '${roomId}'`);
				return;
			}

			this.logger.verbose(
				`Found ${allRecordingIds.length} recordings for room '${roomId}', proceeding with deletion`
			);

			// Delete recordings metadata from MongoDB and media files from blob storage
			await Promise.all([
				this.recordingRepository.deleteByRecordingIds(allRecordingIds),
				this.blobStorageService.deleteRecordingMediaBatch(allRecordingIds)
			]);
			this.logger.info(`Successfully deleted all recordings for room '${roomId}'`);
		} catch (error) {
			this.logger.error(`Error deleting all recordings for room '${roomId}'`, error);
			throw error;
		}
	}

	/**
	 * Helper method to get all recording IDs for a specific room.
	 * Handles pagination to ensure all recordings are retrieved.
	 *
	 * @param roomId - The room ID to get recordings for
	 * @returns Array of all recording IDs for the room
	 */
	protected async getAllRecordingIdsForRoom(roomId: string): Promise<string[]> {
		const recordings = await this.recordingRepository.findAllByRoomId(roomId);
		const recordingIds = recordings.map((recording) => recording.recordingId);
		return recordingIds;
	}

	/**
	 * Retrieves the recording information for a given recording ID.
	 * @param recordingId - The unique identifier of the recording.
	 * @param fields - Array of {@link MeetRecordingField} to include in the response
	 * @returns A promise that resolves to a MeetRecordingInfo object.
	 */
	async getRecording(recordingId: string): Promise<MeetRecordingInfo>;

	async getRecording<const TFields extends readonly MeetRecordingField[]>(
		recordingId: string,
		fields: TFields
	): Promise<ProjectedRecording<TFields>>;

	async getRecording(
		recordingId: string,
		fields?: readonly MeetRecordingField[]
	): Promise<MeetRecordingInfo | Partial<MeetRecordingInfo>>;

	async getRecording(
		recordingId: string,
		fields?: readonly MeetRecordingField[]
	): Promise<MeetRecordingInfo | Partial<MeetRecordingInfo>> {
		const recordingInfo = await this.recordingRepository.findByRecordingId(recordingId, fields);

		if (!recordingInfo) {
			throw errorRecordingNotFound(recordingId);
		}

		return recordingInfo;
	}

	/**
	 * Retrieves the access secrets of a specific recording, with its status, filename and size.
	 *
	 * @param recordingId - The unique identifier of the recording
	 * @throws Will throw an error if the recording is not found
	 */
	protected async getRecordingAccess(recordingId: string): Promise<MeetRecordingAccess> {
		const recordingAccess = await this.recordingRepository.findAccessByRecordingId(recordingId);

		if (!recordingAccess) {
			throw errorRecordingNotFound(recordingId);
		}

		return recordingAccess;
	}

	/**
	 * Tells what a recording secret grants: the scope of the link (public or private), whether it
	 * downloads the recording or only plays it, and the status and filename of the recording it read.
	 *
	 * @throws Will throw an error if the recording is not found or the secret is not one of its secrets
	 */
	async getRecordingSecretGrant(
		recordingId: string,
		recordingSecret: string
	): Promise<{
		scope: 'public' | 'private';
		download: boolean;
		recording: RecordingMedia;
	}> {
		const { accessSecrets, ...recording } = await this.getRecordingAccess(recordingId);

		switch (recordingSecret) {
			case accessSecrets.public:
				return { scope: 'public', download: true, recording };
			case accessSecrets.publicPlay:
				return { scope: 'public', download: false, recording };
			case accessSecrets.private:
				return { scope: 'private', download: true, recording };
			case accessSecrets.privatePlay:
				return { scope: 'private', download: false, recording };
			default:
				throw errorInvalidRecordingSecret(recordingId);
		}
	}

	/**
	 * Generates a recording access URL.
	 *
	 * Public URLs are only generated when anonymous recording access is enabled in the room config.
	 * Private URLs are always allowed and require authenticated access when used.
	 * The link downloads the recording only when the caller holds `recordingDownload`; otherwise it only plays it.
	 */
	async generateRecordingUrl(recordingId: string, privateAccess: boolean): Promise<string> {
		const { roomId } = RecordingHelper.extractInfoFromRecordingId(recordingId);
		const { accessSecrets } = await this.getRecordingAccess(recordingId);
		const { recordingDownload } = await this.roomAccessService.getAuthenticatedRoomMemberPermissions(roomId);

		if (!privateAccess) {
			const { access } = await this.getRoom(roomId, ['access']);

			if (!access.anonymous.recording.enabled) {
				throw errorAnonymousAccessDisabled(roomId, 'recording');
			}
		}

		const scope = privateAccess ? 'private' : 'public';
		const secret = accessSecrets[recordingDownload ? scope : (`${scope}Play` as const)];
		return `${getBaseUrl()}/recording/${recordingId}?recordingSecret=${secret}`;
	}

	/**
	 * Deletes a recording and its associated metadata from MongoDB and blob storage.
	 *
	 * @param recordingId - The unique identifier of the recording to delete.
	 * @returns The recording information that was deleted.
	 */
	async deleteRecording(recordingId: string): Promise<void> {
		try {
			// Ensure recording exists and fetch only status for deletability validation
			const recordingInfo = await this.getRecording(recordingId, ['status']);

			if (!recordingInfo) {
				throw errorRecordingNotFound(recordingId);
			}

			// Validate the recording status
			if (!RecordingHelper.canBeDeleted(recordingInfo.status)) throw errorRecordingNotStopped(recordingId);

			// Delete recording metadata from MongoDB and media file from blob storage
			await Promise.all([
				this.recordingRepository.deleteByRecordingId(recordingId),
				this.blobStorageService.deleteRecordingMedia(recordingId)
			]);

			this.logger.info(`Successfully deleted recording '${recordingId}'`);
		} catch (error) {
			this.logger.debug(`Error deleting recording '${recordingId}'`, error);
			throw error;
		}
	}

	async getRecordingAsStream(
		recordingId: string,
		{ status, size, filename }: RecordingMedia,
		rangeHeader?: string
	): Promise<RecordingStream> {
		// Ensure the recording is streamable
		if (status !== MeetRecordingStatus.COMPLETE) {
			throw errorRecordingNotStreamable(recordingId);
		}

		const range = rangeHeader ? parseRangeHeader(rangeHeader) : undefined;

		if (range) {
			this.logger.debug(
				`Streaming partial content for recording '${recordingId}' from ${range.start} to ${range.end}.`
			);
		} else {
			this.logger.debug(`Streaming full content for recording '${recordingId}'.`);
		}

		const media = await this.blobStorageService.getRecordingMedia(recordingId, size, range);
		return { ...media, contentType: 'video/mp4', attachmentName: filename || `${recordingId}.mp4` };
	}

	/**
	 * The answer to a download of a recording: the stream and the name the browser saves it under.
	 * An edition overrides it to answer a download differently from playing the recording.
	 */
	async getRecordingDownload(
		recordingId: string,
		recording: RecordingMedia,
		rangeHeader?: string
	): Promise<RecordingStream> {
		return this.getRecordingAsStream(recordingId, recording, rangeHeader);
	}

	/**
	 * Gives a recording its final status and reports its end: the `recordingEnded` webhook and the
	 * in-meeting signal, sent once the room's recording hold is released so a start requested on
	 * hearing the end is accepted. Only the first caller to end a recording releases the hold and
	 * reports the end, so an end reaching several paths or replicas is reported once and a repeated
	 * one never frees the hold of a start requested in between. A complete recording is also announced
	 * in the chat of its meeting. The end of a recording Meet never stored releases the hold and
	 * reports nothing.
	 *
	 * @param recording - The recording with its final status
	 * @returns Whether this call ended the recording
	 */
	async finishRecording(recording: MeetRecordingInfo): Promise<boolean> {
		const finished = await this.recordingRepository.replaceInProgress(recording);

		if (!finished && (await this.recordingRepository.findByRecordingId(recording.recordingId, ['status']))) {
			this.logger.debug(`Recording '${recording.recordingId}' had already ended, not reporting it again`);
			return false;
		}

		await this.releaseRecordingLockIfNoEgress(recording.roomId);

		if (!finished) return false;

		this.webhookDispatcherService.sendRecordingEndedWebhook(finished);
		await this.frontendEventService.sendRecordingUpdatedSignal(finished.roomId, finished);

		if (finished.status === MeetRecordingStatus.COMPLETE) {
			await this.chatSystemMessageService
				.announceRecording(finished)
				.catch((error) =>
					this.logger.warn(`Could not announce recording '${finished.recordingId}' in the chat: ${error}`)
				);
		}

		return true;
	}

	/**
	 * Helper method to check if a room has recordings
	 *
	 * @param roomId - The ID of the room to check
	 * @returns A promise that resolves to true if the room has recordings, false otherwise
	 */
	async hasRoomRecordings(roomId: string): Promise<boolean> {
		// Intentionally NOT wrapped in try/catch: a failure here must propagate, never be
		// swallowed as "no recordings". This result gates room deletion (withRecordings=FAIL),
		// so treating an infrastructure error as "no recordings" would silently bypass that
		// guard and destroy a room that still has recordings. Letting it throw aborts the
		// deletion; deleteMeetRoom and handleError already log it with context.
		const { recordings } = await this.recordingRepository.find({
			roomId,
			maxItems: 1,
			fields: ['recordingId']
		});
		return recordings.length > 0;
	}

	/**
	 * Validates that a room exists and has participants before starting a recording.
	 *
	 * @param roomId
	 * @returns The MeetRecordingConfig object if validation passes.
	 * @throws Will throw an error if the room does not exist or has no participants.
	 */
	protected async validateRoomForStartRecording(roomId: string): Promise<MeetRecordingConfig> {
		const { config } = await this.getRoom(roomId, ['config']);

		const hasParticipants = await this.livekitService.roomHasParticipants(roomId);

		if (!hasParticipants) throw errorRoomHasNoParticipants(roomId);

		return config.recording;
	}

	/**
	 * Reads the fields of a room the recording rules need.
	 *
	 * @throws The `404` room not found error when the room does not exist
	 */
	protected async getRoom<const TFields extends readonly MeetRoomField[]>(
		roomId: string,
		fields: TFields
	): Promise<ProjectedMeetRoom<TFields>> {
		const room = await this.roomRepository.findByRoomId(roomId, fields);

		if (!room) {
			throw errorRoomNotFound(roomId);
		}

		return room;
	}

	/**
	 * Acquires a Redis-based lock to indicate that a recording is active for a specific room.
	 *
	 * This lock will be used to prevent multiple recording start requests from being processed
	 * simultaneously for the same room.
	 *
	 * The active recording lock will be released when the recording ends (handleEgressEnded) or when the room is finished (handleMeetingFinished).
	 *
	 * @param roomId - The name of the room to acquire the lock for.
	 */
	protected async acquireRoomRecordingActiveLock(roomId: string): Promise<RedisLock | null> {
		const lockName = MeetLock.getRecordingActiveLock(roomId);

		try {
			// recording_active is a long-lived lock released by a different request (or replica)
			// than the one that took it, which is exactly the cross-instance case the registry
			// variant is documented to still be for.
			// eslint-disable-next-line @typescript-eslint/no-deprecated
			const lock = await this.mutexService.acquireWithRegistry(
				lockName,
				ms(INTERNAL_CONFIG.RECORDING_ACTIVE_LOCK_TTL)
			);
			return lock;
		} catch (error) {
			this.logger.warn(`Error acquiring lock '${lockName}'`, error);
			return null;
		}
	}

	/**
	 * Releases the active recording lock for a specified room, but only if the lock is held and
	 * there are no in-progress recording egress operations.
	 *
	 * Every meeting end asks for this release, recorded or not, so a room that never took the lock
	 * returns before reaching LiveKit or the lock registry.
	 *
	 * The egress check covers any in-progress state (STARTING, ACTIVE or ENDING), not just ACTIVE:
	 * a duplicate/stale `egress_ended` for a previous egress arriving while a new one is still
	 * STARTING must not release the lock a concurrent request could then re-acquire, starting a
	 * second recording.
	 *
	 * Never throws: a lock it cannot release is left to the orphaned-locks clean-up.
	 */
	async releaseRecordingLockIfNoEgress(roomId: string): Promise<void> {
		if (!roomId) return;

		const lockName = MeetLock.getRecordingActiveLock(roomId);

		try {
			if (!(await this.mutexService.lockRegistryExists(lockName))) {
				this.logger.verbose(`No recording active lock held for room '${roomId}'`);
				return;
			}

			const egress = await this.getInProgressEgresses(roomId);

			if (egress.length > 0) {
				this.logger.verbose(
					`In-progress recording egress found for room '${roomId}': ${egress.map((e) => e.egressId).join(', ')}`
				);
				this.logger.debug(`Cannot release recording lock for room '${roomId}'. Recording is still active.`);
				return;
			}
		} catch (error) {
			this.logger.warn(`Failed to release recording lock for room '${roomId}'`, error);
			return;
		}

		await this.releaseRecordingActiveLock(roomId);
	}

	protected async releaseRecordingActiveLock(roomId: string): Promise<void> {
		try {
			// Releases the long-lived recording_active lock acquired by another request or
			// replica, so it must go through the Redis registry rather than a local Lock.
			// eslint-disable-next-line @typescript-eslint/no-deprecated
			await this.mutexService.releaseWithRegistry(MeetLock.getRecordingActiveLock(roomId));
			this.logger.verbose(`Recording active lock released for room '${roomId}'`);
		} catch (error) {
			this.logger.warn(`Error releasing recording lock for room '${roomId}'`, error);
		}
	}

	/**
	 * The recording egresses of a room that are still in progress. LiveKit keeps listing as in
	 * progress an egress whose egress service died, so one whose recording Meet has already ended is
	 * left out. One whose recording Meet has not saved yet is still starting.
	 */
	async getInProgressEgresses(roomId: string): Promise<EgressInfo[]> {
		const egresses = await this.livekitService.getInProgressRecordingsEgress(roomId);
		const ended = await Promise.all(egresses.map((egress) => this.hasRecordingEnded(egress)));
		return egresses.filter((_, index) => !ended[index]);
	}

	protected async hasRecordingEnded(egress: EgressInfo): Promise<boolean> {
		const recordingId = RecordingHelper.extractRecordingIdFromEgress(egress);
		const recording = await this.recordingRepository.findByRecordingId(recordingId, ['status']);
		return !!recording && !RecordingHelper.isInProgress(recording.status);
	}

	/**
	 * Generates the egress request that records the room into a new file through the egress layout
	 * template. If configOverride is provided, its values will take precedence over room configuration.
	 *
	 * @param roomId  The room to record
	 * @param roomRecordingConfig  The recording configuration defined for the room
	 * @param configOverride  Optional configuration override from the request
	 */
	protected generateEgressRequest(
		roomId: string,
		roomRecordingConfig: MeetRecordingConfig,
		configOverride?: {
			layout?: MeetRecordingLayout;
			encoding?: MeetRecordingEncodingPreset | MeetRecordingEncodingOptions;
		}
	): StartEgressRequest {
		const layout = configOverride?.layout ?? roomRecordingConfig.layout;
		const encoding = configOverride?.encoding ?? roomRecordingConfig.encoding;

		return new StartEgressRequest({
			roomName: roomId,
			source: { case: 'template', value: new TemplateSource({ layout }) },
			encoding: EncodingConverter.toLivekit(encoding),
			outputs: [new Output({ config: { case: 'file', value: this.generateFileOutputFromRequest(roomId) } })]
		});
	}

	/**
	 * Generates a file output object based on the provided room name and file name.
	 * @param recordingId - The recording id.
	 * @param fileName - The name of the file (default is 'recording').
	 * @returns The generated file output object.
	 */
	protected generateFileOutputFromRequest(roomId: string): FileOutput {
		// Added unique identifier to the file path for avoiding overwriting
		const recordingName = `${roomId}--${uid(10)}`;

		const filepath = this.blobStorageService.getRecordingOutputPath(roomId, recordingName);

		return new FileOutput({
			fileType: EncodedFileType.DEFAULT_FILETYPE,
			filepath,
			disableManifest: true
		});
	}
}
