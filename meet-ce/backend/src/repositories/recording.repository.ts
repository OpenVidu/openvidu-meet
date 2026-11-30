import type { MeetRecordingField, MeetRecordingInfo } from '@openvidu-meet/typings';
import { MeetRecordingStatus, SortOrder, TextMatchMode } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { QueryFilter } from 'mongoose';
import { uid as secureUid } from 'uid/secure';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { DocumentNotFoundError } from '../models/database.model.js';
import { internalError } from '../models/error.model.js';
import type {
	MeetRecordingAccess,
	MeetRecordingDocument,
	MeetRecordingDocumentOnlyField
} from '../models/mongoose-schemas/recording.schema.js';
import {
	MEET_RECORDING_DOCUMENT_ONLY_FIELDS,
	MeetRecordingModel
} from '../models/mongoose-schemas/recording.schema.js';
import { LoggerService } from '../services/logger.service.js';
import type {
	MeetRecordingPage,
	ProjectedRecording,
	RecordingAccessScope,
	RecordingQuery,
	RecordingQueryWithFields,
	RecordingQueryWithProjection
} from '../types/recording-projection.types.js';
import { buildStringMatchFilter } from '../utils/string-match-filter.utils.js';
import { BaseRepository } from './base.repository.js';
import { RoomMemberRepository } from './room-member.repository.js';
import { RoomRepository } from './room.repository.js';

const IN_PROGRESS_STATUSES = [MeetRecordingStatus.STARTING, MeetRecordingStatus.ACTIVE, MeetRecordingStatus.ENDING];

/**
 * Repository for managing recording entities in MongoDB.
 * Provides CRUD operations and specialized queries for recording data.
 */
@injectable()
export class RecordingRepository extends BaseRepository<MeetRecordingInfo, MeetRecordingDocument> {
	constructor(
		@inject(LoggerService) logger: LoggerService,
		@inject(RoomRepository) protected roomRepository: RoomRepository,
		@inject(RoomMemberRepository) protected roomMemberRepository: RoomMemberRepository
	) {
		super(logger, MeetRecordingModel);
	}

	protected toDomain(dbObject: MeetRecordingDocument): MeetRecordingInfo {
		const { schemaVersion, roomOwner, roomUserAccess, accessSecrets, ...recording } = dbObject;
		void schemaVersion;
		void roomOwner;
		void roomUserAccess;
		void accessSecrets;
		return recording;
	}

	protected override getDocumentOnlyFields(): readonly MeetRecordingDocumentOnlyField[] {
		return MEET_RECORDING_DOCUMENT_ONLY_FIELDS;
	}

	protected override getAtomicUpdatePaths(): readonly string[] {
		// Recording encoding must be treated as an atomic update path because
		// it can be either a string or an object, and we want to ensure it is fully replaced rather than partially updated.
		return ['encoding'];
	}

	/**
	 * Creates a new recording with generated access secrets.
	 *
	 * @param recording - The recording information to create (excluding access secrets)
	 * @returns The created recording (without access secrets)
	 */
	async create(recording: MeetRecordingInfo): Promise<MeetRecordingInfo> {
		const room = await this.roomRepository.findByRoomId(recording.roomId, ['owner', 'access', 'roles']);

		if (!room) {
			throw internalError(
				`Cannot create recording '${recording.recordingId}' for non-existent room '${recording.roomId}'`
			);
		}

		const document: MeetRecordingDocument = {
			...recording,
			roomOwner: room.owner,
			roomUserAccess:
				room.access.user.enabled && room.roles.speaker.permissions.recordingList,
			accessSecrets: {
				public: secureUid(10),
				private: secureUid(10),
				publicPlay: secureUid(10),
				privatePlay: secureUid(10)
			},
			schemaVersion: INTERNAL_CONFIG.RECORDING_SCHEMA_VERSION
		};
		return this.createDocument(document);
	}

	/**
	 * Updates specific fields of a recording without replacing the entire document.
	 *
	 * @param recordingId - The recording identifier
	 * @param fieldsToUpdate - Partial recording data with fields to update
	 * @returns The updated recording (without access secrets)
	 * @throws Error if recording not found
	 */
	updatePartial(recordingId: string, fieldsToUpdate: Partial<MeetRecordingInfo>): Promise<MeetRecordingInfo> {
		return this.updatePartialOne({ recordingId }, fieldsToUpdate);
	}

	/**
	 * Stores a recording's new state only while the stored one is still in progress: a recording that
	 * has ended never changes again, and of several callers ending it, on any replica, exactly one
	 * succeeds.
	 *
	 * @param recording - The recording's new state
	 * @returns The stored recording, or `null` when it had already ended or does not exist
	 */
	async replaceInProgress(recording: MeetRecordingInfo): Promise<MeetRecordingInfo | null> {
		try {
			return await this.replaceOne(
				{ recordingId: recording.recordingId, status: { $in: IN_PROGRESS_STATUSES } },
				recording
			);
		} catch (error) {
			if (error instanceof DocumentNotFoundError) return null;

			throw error;
		}
	}

	/**
	 * Updates access-scope metadata fields for all recordings in a room.
	 *
	 * @param roomId - The ID of the room whose recordings should be updated
	 * @param updates - Partial access-scope metadata to apply
	 */
	async updateAccessScopeMetadataByRoomId(
		roomId: string,
		updates: { roomOwner?: string; roomUserAccess?: boolean }
	): Promise<void> {
		const $set: { roomOwner?: string; roomUserAccess?: boolean } = {};

		if (updates.roomOwner !== undefined) {
			$set.roomOwner = updates.roomOwner;
		}

		if (updates.roomUserAccess !== undefined) {
			$set.roomUserAccess = updates.roomUserAccess;
		}

		if (Object.keys($set).length === 0) {
			return;
		}

		const result = await this.model.updateMany({ roomId }, { $set }).exec();
		this.logger.debug(
			`Updated recording access-scope metadata for room '${roomId}': matched=${result.matchedCount}, modified=${result.modifiedCount}`
		);
	}

	/**
	 * Finds a recording by its recordingId.
	 *
	 * @param recordingId - The ID of the recording to find
	 * @param fields - Array of field names to include in the result
	 * @returns The recording (without access secrets), or null if not found
	 */
	findByRecordingId(recordingId: string): Promise<MeetRecordingInfo | null>;

	findByRecordingId<const TFields extends readonly MeetRecordingField[]>(
		recordingId: string,
		fields: TFields
	): Promise<ProjectedRecording<TFields> | null>;

	findByRecordingId(
		recordingId: string,
		fields?: readonly MeetRecordingField[]
	): Promise<MeetRecordingInfo | Partial<MeetRecordingInfo> | null>;

	findByRecordingId(
		recordingId: string,
		fields?: readonly MeetRecordingField[]
	): Promise<MeetRecordingInfo | Partial<MeetRecordingInfo> | null> {
		return this.findOne({ recordingId }, fields as string[]);
	}

	/**
	 * Finds the recordings with the given recordingIds in one read.
	 *
	 * @param recordingIds - The IDs of the recordings to find
	 * @param fields - Array of field names to include in the result
	 * @returns The recordings found (without access secrets), in no particular order
	 */
	findByRecordingIds<const TFields extends readonly MeetRecordingField[]>(
		recordingIds: readonly string[],
		fields: TFields
	): Promise<ProjectedRecording<TFields>[]>;

	findByRecordingIds(
		recordingIds: readonly string[],
		fields: readonly MeetRecordingField[]
	): Promise<Partial<MeetRecordingInfo>[]> {
		return this.findAll({ recordingId: { $in: [...recordingIds] } }, fields as string[]);
	}

	/**
	 * Finds recordings with filtering, pagination, and sorting.
	 * Default sort is by startDate descending (newest first).
	 *
	 * Uses compound sorting (sortField + _id) to ensure consistent pagination
	 * even when the sort field has duplicate values.
	 *
	 * @param options - Query options
	 * @param options.roomId - Optional room ID for exact match filtering
	 * @param options.roomName - Optional room name for filtering
	 * @param options.roomNameMatchMode - Optional room name match mode (default: exact)
	 * @param options.roomNameCaseInsensitive - Optional room name case-insensitive flag (default: false)
	 * @param options.roomOwner - Optional room owner ID for access control filtering
	 * @param options.roomMember - Optional room member ID for access control filtering (requires 'recordingList' permission)
	 * @param options.roomUserAccess - Optional flag to include recordings from rooms with user access enabled
	 * @param options.status - Optional recording status, or list of statuses, to filter by
	 * @param options.fields - Array of field names to include in the result
	 * @param options.maxItems - Maximum number of results to return (default: 10)
	 * @param options.nextPageToken - Token for pagination (encoded cursor with last sortField value and _id)
	 * @param options.sortField - Field to sort by (default: 'startDate')
	 * @param options.sortOrder - Sort order: 'asc' or 'desc' (default: 'desc')
	 * @returns Object containing recordings array, pagination info, and optional next page token
	 */
	async find(options?: RecordingQuery): Promise<MeetRecordingPage<MeetRecordingInfo>>;

	async find<const TFields extends readonly MeetRecordingField[]>(
		options: RecordingQueryWithProjection<TFields>
	): Promise<MeetRecordingPage<ProjectedRecording<TFields>>>;

	async find(
		options: RecordingQueryWithFields
	): Promise<MeetRecordingPage<MeetRecordingInfo | Partial<MeetRecordingInfo>>>;

	async find(
		options: RecordingQueryWithFields = {}
	): Promise<MeetRecordingPage<MeetRecordingInfo | Partial<MeetRecordingInfo>>> {
		const {
			roomId,
			roomName,
			roomNameMatchMode = TextMatchMode.EXACT,
			roomNameCaseInsensitive = false,
			roomOwner,
			roomMember,
			roomUserAccess,
			status,
			fields,
			maxItems = 10,
			nextPageToken,
			sortField = 'startDate',
			sortOrder = SortOrder.DESC
		} = options;

		const filter = await this.buildAccessScopeFilter({ roomOwner, roomMember, roomUserAccess });

		if (roomId) {
			// roomId takes precedence. If both roomId and roomName are provided, roomName is ignored.
			filter.roomId = roomId;
		} else if (roomName) {
			// Only roomName defined: apply selected match mode
			filter.roomName = buildStringMatchFilter(roomName, roomNameMatchMode, roomNameCaseInsensitive);
		}

		if (status) {
			filter.status = { $in: [status].flat() };
		}

		// Use base repository's pagination method
		const result = await this.findMany(
			filter,
			{
				maxItems,
				nextPageToken,
				sortField,
				sortOrder
			},
			fields as string[]
		);

		return {
			recordings: result.items,
			isTruncated: result.isTruncated,
			nextPageToken: result.nextPageToken
		};
	}

	/**
	 * Finds all recordings for a specific roomId.
	 *
	 * @param roomId - The ID of the room
	 * @returns Array of recordings for the specified room
	 */
	findAllByRoomId(roomId: string): Promise<MeetRecordingInfo[]> {
		return this.findAll({ roomId });
	}

	/**
	 * Finds the recordings of a room that are in one of the given statuses.
	 *
	 * @param roomId - The ID of the room
	 * @param statuses - The statuses to look for
	 * @returns The matching recordings, in no particular order
	 */
	findAllByRoomIdAndStatus(roomId: string, statuses: MeetRecordingStatus[]): Promise<MeetRecordingInfo[]> {
		return this.findAll({ roomId, status: { $in: statuses } });
	}

	/**
	 * Finds the access secrets of a specific recording, with the status, filename and size a media request needs.
	 * This is the only method that returns the access secrets.
	 *
	 * @param recordingId - The ID of the recording
	 * @returns The recording's four secrets, status, filename and size, or null if not found
	 */
	async findAccessByRecordingId(recordingId: string): Promise<MeetRecordingAccess | null> {
		return this.model
			.findOne({ recordingId })
			.select({ _id: 0, accessSecrets: 1, status: 1, filename: 1, size: 1, layout: 1 })
			.lean()
			.exec();
	}

	/**
	 * Finds in-progress recordings (status 'STARTING', 'ACTIVE' or 'ENDING') with pagination, so
	 * they can be processed in batches without loading all of them into memory at once.
	 *
	 * @param batchSize - Number of recordings to fetch per batch (default: 100)
	 * @param nextPageToken - Optional pagination token from previous call
	 * @returns Object containing current batch of recordings, pagination flag, and optional next page token
	 */
	async findInProgressRecordings(batchSize = 100, pageToken?: string): Promise<MeetRecordingPage<MeetRecordingInfo>> {
		const filter: QueryFilter<MeetRecordingDocument> = { status: { $in: IN_PROGRESS_STATUSES } };

		const { items, isTruncated, nextPageToken } = await this.findMany(filter, {
			maxItems: batchSize,
			nextPageToken: pageToken,
			sortField: 'startDate',
			sortOrder: SortOrder.DESC
		});

		return {
			recordings: items,
			isTruncated,
			nextPageToken
		};
	}

	/**
	 * Deletes a recording by its recordingId.
	 *
	 * @param recordingId - The ID of the recording to delete
	 * @throws Error if the recording was not found or could not be deleted
	 */
	deleteByRecordingId(recordingId: string): Promise<void> {
		return this.deleteOne({ recordingId });
	}

	/**
	 * Deletes multiple recordings by their recordingIds.
	 *
	 * @param recordingIds - Array of recording IDs to delete
	 * @throws Error if any recording was not found or could not be deleted
	 */
	deleteByRecordingIds(recordingIds: string[]): Promise<void> {
		return this.deleteMany({ recordingId: { $in: recordingIds } });
	}

	/**
	 * Counts the recordings of the access scope by status.
	 */
	async countByStatusInScope(scope: RecordingAccessScope): Promise<Partial<Record<MeetRecordingStatus, number>>> {
		return this.countGroupedBy('status', await this.buildAccessScopeFilter(scope));
	}

	/**
	 * Builds the filter of the recordings in the access scope: the ones of the rooms owned by `roomOwner`, joined by
	 * `roomMember` with the `recordingList` permission or open to user access, whichever the scope sets. Without any
	 * of them, the filter matches every recording.
	 */
	private async buildAccessScopeFilter({
		roomOwner,
		roomMember,
		roomUserAccess
	}: RecordingAccessScope): Promise<QueryFilter<MeetRecordingDocument>> {
		const accessScopeOrFilters: QueryFilter<MeetRecordingDocument>[] = [];

		if (roomOwner) {
			accessScopeOrFilters.push({ roomOwner });
		}

		if (roomMember) {
			const memberRoomIds = await this.roomMemberRepository.getRoomIdsByMemberId(roomMember, 'recordingList');
			accessScopeOrFilters.push({ roomId: { $in: memberRoomIds } });
		}

		if (roomUserAccess) {
			accessScopeOrFilters.push({ roomUserAccess: true });
		}

		return accessScopeOrFilters.length > 1 ? { $or: accessScopeOrFilters } : (accessScopeOrFilters[0] ?? {});
	}
}
