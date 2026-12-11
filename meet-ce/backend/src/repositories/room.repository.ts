import type {
	MeetExpiringRoom,
	MeetRoom,
	MeetRoomAccess,
	MeetRoomConfig,
	MeetRoomField,
	ProjectedMeetRoom
} from '@openvidu-meet/typings';
import { MeetingEndAction, MeetRoomStatus, SortOrder, TextMatchMode } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { QueryFilter } from 'mongoose';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type { BroadcastDestinationUrls } from '../models/broadcast.model.js';
import type { MeetRoomDocument, MeetRoomDocumentOnlyField } from '../models/mongoose-schemas/room.schema.js';
import { MEET_ROOM_DOCUMENT_ONLY_FIELDS, MeetRoomModel } from '../models/mongoose-schemas/room.schema.js';
import { LoggerService } from '../services/logger.service.js';
import type {
	MeetRoomPage,
	RoomAccessScope,
	RoomQuery,
	RoomQueryWithFields,
	RoomQueryWithProjection
} from '../types/room-projection.types.js';
import { buildStringMatchFilter } from '../utils/string-match-filter.utils.js';
import { addBaseUrlToPath, extractPathFromUrl } from '../utils/url.utils.js';
import { BaseRepository } from './base.repository.js';
import { RoomMemberRepository } from './room-member.repository.js';

/** The status of a room and the media server meeting it last ran, if any. */
export interface RoomMeetingState {
	status: MeetRoomStatus;
	meetingId?: string;
}

/**
 * Repository for managing MeetRoom entities in MongoDB.
 * Provides CRUD operations and specialized queries for room data.
 */
@injectable()
export class RoomRepository extends BaseRepository<MeetRoom, MeetRoomDocument> {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(RoomMemberRepository) protected roomMemberRepository: RoomMemberRepository
	) {
		super(logger, MeetRoomModel);
	}

	/**
	 * Transforms a persisted MeetRoom document into a domain MeetRoom object.
	 * Enriches access URLs with the base URL.
	 *
	 * @param dbObject - The MongoDB document representing a room
	 * @returns Room with complete URLs
	 */
	protected toDomain(dbObject: MeetRoomDocument): MeetRoom {
		const { schemaVersion, broadcastDestinationUrls, meetingId, ...room } = dbObject;
		void schemaVersion;
		void broadcastDestinationUrls;
		void meetingId;
		return this.enrichRoomWithBaseUrls(room);
	}

	protected override getDocumentOnlyFields(): readonly MeetRoomDocumentOnlyField[] {
		return MEET_ROOM_DOCUMENT_ONLY_FIELDS;
	}

	protected override getAtomicUpdatePaths(): readonly string[] {
		// An encoding is either a preset string or an options object, so it is replaced whole: the
		// fields of an object cannot be written into a string. The broadcast destination URLs are
		// keyed by destination id, so a removed destination must take its URL with it instead of
		// leaving it merged in.
		return ['config.recording.encoding', 'config.broadcast.encoding', 'broadcastDestinationUrls'];
	}

	/**
	 * Creates a new room.
	 * URLs are stored in the database without the base URL.
	 *
	 * @param room - The room data to create
	 * @param broadcastDestinationUrls - The real URL of each of the room's broadcast destinations
	 * @returns The created room with enriched URLs
	 */
	create(room: MeetRoom, broadcastDestinationUrls: BroadcastDestinationUrls = {}): Promise<MeetRoom> {
		const normalizedRoom = this.normalizeRoomForStorage(room) as MeetRoom;
		const document: MeetRoomDocument = {
			...normalizedRoom,
			broadcastDestinationUrls,
			schemaVersion: INTERNAL_CONFIG.ROOM_SCHEMA_VERSION
		};
		return this.createDocument(document);
	}

	/**
	 * Replaces the config of a room without an active meeting together with the real URL of each of its
	 * broadcast destinations, which live outside the domain shape (see {@link findBroadcastDestinationUrls}),
	 * atomically.
	 *
	 * @param roomId - The unique room identifier
	 * @param config - The complete config to store
	 * @param broadcastDestinationUrls - The real URL of each destination in `config.broadcast`
	 * @returns The updated room with enriched URLs, or `null` if the room has an active meeting or does not exist
	 */
	updateIdleRoomConfig(
		roomId: string,
		config: MeetRoomConfig,
		broadcastDestinationUrls: BroadcastDestinationUrls
	): Promise<MeetRoom | null> {
		return this.updatePartialOne(
			{ roomId, status: { $ne: MeetRoomStatus.ACTIVE_MEETING } },
			{ config, broadcastDestinationUrls },
			{ throwIfNotFound: false }
		);
	}

	/**
	 * Replaces the access settings of a room without an active meeting and sets `rolesUpdatedAt`, so the
	 * room member tokens issued before stop working.
	 *
	 * @returns The updated room with enriched URLs, or `null` if the room has an active meeting or does not exist
	 */
	updateIdleRoomAccess(roomId: string, access: MeetRoomAccess): Promise<MeetRoom | null> {
		return this.updatePartialOne(
			{ roomId, status: { $ne: MeetRoomStatus.ACTIVE_MEETING } },
			this.normalizeRoomForStorage({ access, rolesUpdatedAt: Date.now() }),
			{ throwIfNotFound: false }
		);
	}

	/**
	 * The real URL, stream key included, of each broadcast destination of a room, by destination
	 * id. The room's domain object only carries the redacted URLs, so this is the one read that
	 * yields the secrets, for the server's own use.
	 *
	 * @param roomId - The unique room identifier
	 * @returns The URLs by destination id, empty when the room has no destinations or does not exist
	 */
	async findBroadcastDestinationUrls(roomId: string): Promise<BroadcastDestinationUrls> {
		const document = (await this.model.findOne({ roomId }, 'broadcastDestinationUrls').lean().exec()) as Pick<
			MeetRoomDocument,
			'broadcastDestinationUrls'
		> | null;
		return document?.broadcastDestinationUrls ?? {};
	}

	/**
	 * Updates specific fields of a room without replacing the entire document.
	 *
	 * @param roomId - The unique room identifier
	 * @param fieldsToUpdate - Partial room data with fields to update
	 * @returns The updated room with enriched URLs
	 * @throws Error if room not found
	 */
	updatePartial(roomId: string, fieldsToUpdate: Partial<MeetRoom>): Promise<MeetRoom> {
		const normalizedFieldsToUpdate = this.normalizeRoomForStorage(fieldsToUpdate);
		return this.updatePartialOne({ roomId }, normalizedFieldsToUpdate);
	}

	/**
	 * Best-effort variant of {@link updatePartial}: returns `null` instead of throwing when the room
	 * no longer exists (e.g. it was concurrently deleted). Use for updates where a missing room is
	 * benign, such as reassigning ownership while the room is being deleted.
	 *
	 * @param roomId - The unique room identifier
	 * @param fieldsToUpdate - Partial room data with fields to update
	 * @returns The updated room with enriched URLs, or `null` if the room no longer exists
	 */
	updatePartialIfExists(roomId: string, fieldsToUpdate: Partial<MeetRoom>): Promise<MeetRoom | null> {
		const normalizedFieldsToUpdate = this.normalizeRoomForStorage(fieldsToUpdate);
		return this.updatePartialOne({ roomId }, normalizedFieldsToUpdate, { throwIfNotFound: false });
	}

	/**
	 * Transitions a room from `open` to `active_meeting` for a media server meeting, atomically, and
	 * records that meeting. A `room_started` webhook can arrive late or out of order (a LiveKit retry,
	 * or a reconciliation pass racing a `room_finished` for the same room), so the write is
	 * conditioned on the room being `open` and not having last run that meeting: a stale event then
	 * changes nothing instead of resurrecting a meeting that already ended.
	 *
	 * @param roomId - The unique room identifier
	 * @param meetingId - The media server meeting (LiveKit room `sid`) that starts
	 * @returns The updated room with enriched URLs, or `null` if the room was not `open` or last ran
	 * that meeting
	 */
	activateMeeting(roomId: string, meetingId: string): Promise<MeetRoom | null> {
		return this.updatePartialOne(
			{ roomId, status: MeetRoomStatus.OPEN, meetingId: { $ne: meetingId } },
			{ status: MeetRoomStatus.ACTIVE_MEETING, meetingId },
			{ throwIfNotFound: false }
		);
	}

	/**
	 * Reads the status and the meeting a room last ran, which the domain room does not carry.
	 *
	 * @returns The state, or `null` if the room does not exist
	 */
	async findMeetingState(roomId: string): Promise<RoomMeetingState | null> {
		return (await this.findMeetingStates([roomId])).get(roomId) ?? null;
	}

	/**
	 * Reads the status and the meeting each of the given rooms last ran, in one read.
	 *
	 * @returns The state of each room that exists, by room id
	 */
	async findMeetingStates(roomIds: string[]): Promise<Map<string, RoomMeetingState>> {
		if (roomIds.length === 0) {
			return new Map();
		}

		const documents = (await this.model
			.find({ roomId: { $in: roomIds } }, 'roomId status meetingId')
			.lean()
			.exec()) as Pick<MeetRoomDocument, 'roomId' | 'status' | 'meetingId'>[];
		return new Map(documents.map(({ roomId, status, meetingId }) => [roomId, { status, meetingId }]));
	}

	/**
	 * Sets the status of a room without an active meeting, clearing any pending meeting end action,
	 * atomically.
	 *
	 * @param roomId - The unique room identifier
	 * @param status - The status to set
	 * @returns The updated room, or `null` if the room has an active meeting
	 */
	updateIdleRoomStatus(roomId: string, status: MeetRoomStatus): Promise<MeetRoom | null> {
		return this.updatePartialOne(
			{ roomId, status: { $ne: MeetRoomStatus.ACTIVE_MEETING } },
			{ status, meetingEndAction: MeetingEndAction.NONE },
			{ throwIfNotFound: false }
		);
	}

	/**
	 * Sets what happens to a room when its active meeting ends, atomically. A scheduled deletion is
	 * kept unless `replaceDeletion` is set, as a later deletion request does.
	 *
	 * @param roomId - The unique room identifier
	 * @param meetingEndAction - The action to apply when the meeting ends
	 * @returns The updated room, or `null` if the room has no active meeting or its deletion is kept
	 */
	scheduleMeetingEndAction(
		roomId: string,
		meetingEndAction: MeetingEndAction,
		{ replaceDeletion = false } = {}
	): Promise<MeetRoom | null> {
		return this.updatePartialOne(
			{
				roomId,
				status: MeetRoomStatus.ACTIVE_MEETING,
				...(replaceDeletion ? {} : { meetingEndAction: { $ne: MeetingEndAction.DELETE } })
			},
			{ meetingEndAction },
			{ throwIfNotFound: false }
		);
	}

	/**
	 * Ends the meeting of a room that is still `active_meeting` by applying its pending
	 * `meetingEndAction` (delete the room, close it or reopen it), atomically. The same end can be
	 * reported by the `room_finished` webhook on any replica and by the reconciliation GC: only one
	 * caller gets the room back. Each write is conditioned on the action it applies, so an action
	 * changed meanwhile is read again instead of being overwritten. The room keeps the id of the
	 * meeting after its end.
	 *
	 * @param roomId - The unique room identifier
	 * @param meetingId - The meeting that ends: a room recording another meeting is left alone, and
	 * one recording none (active when the room schema reached v13) ends as any meeting does. Without
	 * it the end is claimed by status alone.
	 * @returns The room as the end left it (as it was before, when deleted), or `null` if the room
	 * was not `active_meeting` for that meeting
	 */
	async finishMeeting(roomId: string, meetingId?: string): Promise<MeetRoom | null> {
		const meetingFilter: QueryFilter<MeetRoomDocument> = meetingId ? { meetingId: { $in: [meetingId, null] } } : {};
		const room = await this.findOne({ roomId, status: MeetRoomStatus.ACTIVE_MEETING, ...meetingFilter });

		if (!room) return null;

		return (await this.applyMeetingEndAction(room, meetingFilter)) ?? this.finishMeeting(roomId, meetingId);
	}

	private async applyMeetingEndAction(
		room: MeetRoom,
		meetingFilter: QueryFilter<MeetRoomDocument>
	): Promise<MeetRoom | null> {
		const { roomId, meetingEndAction } = room;
		const filter = { roomId, status: MeetRoomStatus.ACTIVE_MEETING, meetingEndAction, ...meetingFilter };

		switch (meetingEndAction) {
			case MeetingEndAction.DELETE: {
				const { deletedCount } = await this.model.deleteOne(filter).exec();
				return deletedCount === 1 ? room : null;
			}

			case MeetingEndAction.CLOSE:
				return this.updatePartialOne(
					filter,
					{ status: MeetRoomStatus.CLOSED, meetingEndAction: MeetingEndAction.NONE },
					{ throwIfNotFound: false }
				);
			default:
				return this.updatePartialOne(filter, { status: MeetRoomStatus.OPEN }, { throwIfNotFound: false });
		}
	}

	/**
	 * Finds a room by its roomId.
	 * Returns the room with enriched URLs (including base URL).
	 *
	 * @param roomId - The unique room identifier
	 * @param fields - Array of field names to include in the result
	 * @returns The room or null if not found
	 */
	findByRoomId(roomId: string): Promise<MeetRoom | null>;

	findByRoomId<const TFields extends readonly MeetRoomField[]>(
		roomId: string,
		fields: TFields
	): Promise<ProjectedMeetRoom<TFields> | null>;

	findByRoomId(roomId: string, fields?: readonly MeetRoomField[]): Promise<MeetRoom | Partial<MeetRoom> | null>;

	findByRoomId(roomId: string, fields?: readonly MeetRoomField[]): Promise<MeetRoom | Partial<MeetRoom> | null> {
		return this.findOne({ roomId }, fields as string[]);
	}

	/**
	 * Finds the rooms with the given identifiers in one read.
	 *
	 * @param roomIds - The unique room identifiers
	 * @param fields - Array of field names to include in the result
	 * @returns The rooms found, in no particular order
	 */
	findByRoomIds<const TFields extends readonly MeetRoomField[]>(
		roomIds: readonly string[],
		fields: TFields
	): Promise<ProjectedMeetRoom<TFields>[]>;

	findByRoomIds(roomIds: readonly string[], fields: readonly MeetRoomField[]): Promise<Partial<MeetRoom>[]> {
		return this.findAll({ roomId: { $in: [...roomIds] } }, fields as string[]);
	}

	/**
	 * Finds rooms owned by a specific user.
	 * Returns rooms with enriched URLs (including base URL).
	 *
	 * @param owner - The userId of the room owner
	 * @param fields - Array of field names to include in the result
	 * @returns Array of rooms owned by the user
	 */
	findByOwner(owner: string): Promise<MeetRoom[]>;

	findByOwner<const TFields extends readonly MeetRoomField[]>(
		owner: string,
		fields: TFields
	): Promise<ProjectedMeetRoom<TFields>[]>;

	findByOwner(owner: string, fields?: readonly MeetRoomField[]): Promise<MeetRoom[] | Partial<MeetRoom>[]> {
		return this.findAll({ owner }, fields as string[]);
	}

	/**
	 * Finds rooms with optional filtering, pagination, and sorting.
	 * Returns rooms with enriched URLs (including base URL).
	 *
	 * Uses compound sorting (sortField + _id) to ensure consistent pagination
	 * even when the sort field has duplicate values.
	 *
	 * @param options - Query options
	 * @param options.roomName - Optional room name to filter by
	 * @param options.roomNameMatchMode - Match mode for room name filtering (default: 'exact')
	 * @param options.roomNameCaseInsensitive - Whether room name matching should ignore case (default: false)
	 * @param options.status - Optional room status to filter by
	 * @param options.owner - Optional owner userId to filter by
	 * @param options.member - Optional member userId to filter rooms where user is a member
	 * @param options.userAccess - If true, includes rooms with user access enabled
	 * @param options.fields - Array of field names to include in the result
	 * @param options.maxItems - Maximum number of results to return (default: 100)
	 * @param options.nextPageToken - Token for pagination (encoded cursor with last sortField value and _id)
	 * @param options.sortField - Field to sort by (default: 'creationDate')
	 * @param options.sortOrder - Sort order: 'asc' or 'desc' (default: 'desc')
	 * @returns Object containing rooms array, pagination info, and optional next page token
	 */
	async find(options?: RoomQuery): Promise<MeetRoomPage<MeetRoom>>;

	async find<const TFields extends readonly MeetRoomField[]>(
		options: RoomQueryWithProjection<TFields>
	): Promise<MeetRoomPage<ProjectedMeetRoom<TFields>>>;

	async find(options: RoomQueryWithFields): Promise<MeetRoomPage<MeetRoom | Partial<MeetRoom>>>;

	async find(options: RoomQueryWithFields = {}): Promise<MeetRoomPage<MeetRoom | Partial<MeetRoom>>> {
		const {
			roomName,
			roomNameMatchMode = TextMatchMode.EXACT,
			roomNameCaseInsensitive = false,
			status,
			owner,
			member,
			userAccess,
			fields,
			maxItems = 100,
			nextPageToken,
			sortField = 'creationDate',
			sortOrder = SortOrder.DESC
		} = options;

		const filter = await this.buildAccessScopeFilter({ owner, member, userAccess });

		if (roomName) {
			filter.roomName = buildStringMatchFilter(roomName, roomNameMatchMode, roomNameCaseInsensitive);
		}

		if (status) {
			filter.status = status;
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
			rooms: result.items,
			isTruncated: result.isTruncated,
			nextPageToken: result.nextPageToken
		};
	}

	/**
	 * Finds expired rooms (autoDeletionDate < now) in paginated batches.
	 *
	 * @param batchSize - Number of rooms to retrieve per page
	 * @param pageToken - Optional cursor token from a previous call
	 * @returns A paginated page of expired rooms
	 */
	async findExpiredRooms(batchSize = 100, pageToken?: string): Promise<MeetRoomPage<MeetRoom>> {
		const now = Date.now();

		const { items, isTruncated, nextPageToken } = await this.findMany(
			{
				autoDeletionDate: { $exists: true, $lt: now }
			},
			{
				maxItems: batchSize,
				nextPageToken: pageToken,
				sortField: 'autoDeletionDate',
				sortOrder: SortOrder.ASC
			}
		);

		return {
			rooms: items,
			isTruncated,
			nextPageToken
		};
	}

	/**
	 * Finds active rooms in paginated batches, projecting only roomId.
	 *
	 * @param batchSize - Number of rooms to retrieve per page
	 * @param pageToken - Optional cursor token from a previous call
	 * @returns A paginated page of active room identifiers
	 */
	async findActiveRooms(batchSize = 100, pageToken?: string): Promise<MeetRoomPage<Pick<MeetRoom, 'roomId'>>> {
		const { items, isTruncated, nextPageToken } = await this.findMany(
			{
				status: MeetRoomStatus.ACTIVE_MEETING
			},
			{
				maxItems: batchSize,
				nextPageToken: pageToken,
				sortField: 'creationDate',
				sortOrder: SortOrder.DESC
			},
			['roomId']
		);

		return {
			rooms: items,
			isTruncated,
			nextPageToken
		};
	}

	/**
	 * Finds the rooms whose meeting is subject to a duration limit: active meeting and a
	 * configured `maxDurationMinutes`. Projects the config alongside the roomId so the caller can
	 * evaluate the limit without a second read.
	 *
	 * @param batchSize - Number of rooms to retrieve per page
	 * @param pageToken - Optional cursor token from a previous call
	 * @returns A paginated page of duration-limited active rooms
	 */
	async findActiveRoomsWithMaxDuration(
		batchSize = 100,
		pageToken?: string
	): Promise<MeetRoomPage<Pick<MeetRoom, 'roomId' | 'config'>>> {
		const { items, isTruncated, nextPageToken } = await this.findMany(
			{
				status: MeetRoomStatus.ACTIVE_MEETING,
				// `$ne: null` and not `$exists`: it rules out both the absent key and the stored
				// `null`, the two spellings of "no limit"
				'config.maxDurationMinutes': { $ne: null }
			},
			{
				maxItems: batchSize,
				nextPageToken: pageToken,
				sortField: 'creationDate',
				sortOrder: SortOrder.DESC
			},
			['roomId', 'config']
		);

		return {
			rooms: items,
			isTruncated,
			nextPageToken
		};
	}

	/**
	 * Deletes a room that has no active meeting, atomically.
	 *
	 * @param roomId - The unique room identifier
	 * @returns Whether the room was deleted: `false` if it has an active meeting or does not exist
	 */
	async deleteIdleRoom(roomId: string): Promise<boolean> {
		const { deletedCount } = await this.model
			.deleteOne({ roomId, status: { $ne: MeetRoomStatus.ACTIVE_MEETING } })
			.exec();
		return deletedCount === 1;
	}

	/**
	 * Counts the rooms of the access scope by status.
	 */
	async countByStatusInScope(scope: RoomAccessScope): Promise<Partial<Record<MeetRoomStatus, number>>> {
		return this.countGroupedBy('status', await this.buildAccessScopeFilter(scope));
	}

	/**
	 * Counts the rooms of the access scope whose auto-deletion date falls in [from, until).
	 */
	async countExpiringRooms(from: number, until: number, scope: RoomAccessScope): Promise<number> {
		return this.count({
			...(await this.buildAccessScopeFilter(scope)),
			autoDeletionDate: { $gte: from, $lt: until }
		});
	}

	/**
	 * Finds the room of the access scope with the earliest auto-deletion date in [from, until).
	 */
	async findNextExpiringRoom(from: number, until: number, scope: RoomAccessScope): Promise<MeetExpiringRoom | null> {
		const { items } = await this.findMany(
			{ ...(await this.buildAccessScopeFilter(scope)), autoDeletionDate: { $gte: from, $lt: until } },
			{ maxItems: 1, sortField: 'autoDeletionDate', sortOrder: SortOrder.ASC },
			['roomId', 'roomName', 'autoDeletionDate']
		);
		const [room] = items;

		return room?.autoDeletionDate === undefined
			? null
			: { roomId: room.roomId, roomName: room.roomName, autoDeletionDate: room.autoDeletionDate };
	}

	// ==========================================
	// PRIVATE HELPER METHODS
	// ==========================================

	/**
	 * Builds the filter of the rooms in the access scope: the ones owned by `owner`, joined by `member` or open to
	 * user access, whichever the scope sets. Without any of them, the filter matches every room.
	 */
	private async buildAccessScopeFilter({
		owner,
		member,
		userAccess
	}: RoomAccessScope): Promise<QueryFilter<MeetRoomDocument>> {
		const accessScopeOrFilters: QueryFilter<MeetRoomDocument>[] = [];

		if (owner) {
			accessScopeOrFilters.push({ owner });
		}

		if (member) {
			const memberRoomIds = await this.roomMemberRepository.getRoomIdsByMemberId(member);
			accessScopeOrFilters.push({ roomId: { $in: memberRoomIds } });
		}

		if (userAccess) {
			accessScopeOrFilters.push({ 'access.user.enabled': true });
		}

		return accessScopeOrFilters.length > 1 ? { $or: accessScopeOrFilters } : (accessScopeOrFilters[0] ?? {});
	}

	/**
	 * Normalizes room data for storage by removing the base URL from access URLs.
	 * This ensures only the path is stored in the database.
	 * NOTE: Only normalizes fields that are present in the partial payload.
	 *
	 * @param room - The partial room data to normalize
	 * @returns Normalized partial room data
	 */
	private normalizeRoomForStorage(room: Partial<MeetRoom>): Partial<MeetRoom> {
		const userUrl = room.access?.user.url;
		const moderatorUrl = room.access?.anonymous.moderator.url;
		const speakerUrl = room.access?.anonymous.speaker.url;
		const recordingUrl = room.access?.anonymous.recording.url;

		if (userUrl) {
			room.access!.user.url = extractPathFromUrl(userUrl);
		}

		if (moderatorUrl) {
			room.access!.anonymous.moderator.url = extractPathFromUrl(moderatorUrl);
		}

		if (speakerUrl) {
			room.access!.anonymous.speaker.url = extractPathFromUrl(speakerUrl);
		}

		if (recordingUrl) {
			room.access!.anonymous.recording.url = extractPathFromUrl(recordingUrl);
		}

		return room;
	}

	/**
	 * Enriches room data by adding the base URL to access URLs.
	 * Only enriches URLs that are present in the document.
	 *
	 * @param document - The MongoDB document
	 * @returns Room data with complete URLs
	 */
	private enrichRoomWithBaseUrls(room: MeetRoom): MeetRoom {
		const userUrl = room.access?.user.url;
		const moderatorUrl = room.access?.anonymous.moderator.url;
		const speakerUrl = room.access?.anonymous.speaker.url;
		const recordingUrl = room.access?.anonymous.recording.url;

		if (userUrl) {
			room.access.user.url = addBaseUrlToPath(userUrl);
		}

		if (moderatorUrl) {
			room.access.anonymous.moderator.url = addBaseUrlToPath(moderatorUrl);
		}

		if (speakerUrl) {
			room.access.anonymous.speaker.url = addBaseUrlToPath(speakerUrl);
		}

		if (recordingUrl) {
			room.access.anonymous.recording.url = addBaseUrlToPath(recordingUrl);
		}

		return room;
	}
}
