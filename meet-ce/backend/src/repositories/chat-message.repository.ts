import type {
	MeetChatChannel,
	MeetChatFileEntry,
	MeetChatFileFilters,
	MeetChatFileType,
	MeetChatMessage,
	MeetChatMessageMention,
	MeetChatMessageReaction,
	MeetChatMessageSender,
	MeetReaction,
	SortAndPagination
} from '@openvidu-meet/typings';
import { MEET_CHAT_CHANNELS, MEET_CHAT_FILE_TYPE_MIME_TYPES, SortOrder } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { mongo, PipelineStage, QueryFilter } from 'mongoose';
import { Types } from 'mongoose';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type { PaginatedResult } from '../models/database.model.js';
import { errorInvalidPaginationToken } from '../models/error.model.js';
import type {
	MeetChatMessageDocument,
	MeetChatMessageDocumentOnlyField,
	MeetChatMessageReactionEntry
} from '../models/mongoose-schemas/chat-message.schema.js';
import {
	MEET_CHAT_MESSAGE_DOCUMENT_ONLY_FIELDS,
	MeetChatMessageModel
} from '../models/mongoose-schemas/chat-message.schema.js';
import { LoggerService } from '../services/logger.service.js';
import { decodePaginationCursor, encodePaginationCursor } from '../utils/pagination-cursor.utils.js';
import type { StringMatchCondition } from '../utils/string-match-filter.utils.js';
import { buildStringMatchFilter } from '../utils/string-match-filter.utils.js';
import { BaseRepository } from './base.repository.js';

const DUPLICATE_KEY_ERROR_CODE = 11000;

/**
 * A chat message as the server receives it, without reactions. Its `sendDate` is the one its sender's browser
 * stamped, or the time MongoDB stores it at when it has none.
 */
export type ChatMessageToSave = Omit<MeetChatMessage, 'sendDate' | 'reactions'> & { sendDate?: number };

/** The message a change names: its sender and its id, in a chat of a room. */
export interface ChatMessageKey {
	roomId: string;
	sender: string;
	messageId: string;
	channel: MeetChatChannel;
}

/** A message as its `messageId` names it, in the chat named or in either: a system message has no `sender`. */
export type ChatMessageRef = Pick<ChatMessageKey, 'roomId' | 'messageId'> &
	Partial<Pick<ChatMessageKey, 'sender' | 'channel'>>;

const messageFilter = ({
	roomId,
	sender,
	messageId,
	channel
}: ChatMessageRef): QueryFilter<MeetChatMessageDocument> => ({
	roomId,
	messageId,
	...(channel && { channel }),
	...(sender === undefined
		? { 'sender.participantIdentity': { $exists: false }, 'sender.type': 'system' }
		: { 'sender.participantIdentity': sender })
});

/** The message that carries a file, among those of a room that carry any. */
const carrierFilter = (roomId: string, fileId: string): QueryFilter<MeetChatMessageDocument> => ({
	roomId,
	'files.fileId': fileId,
	'files.0': { $exists: true }
});

/**
 * The messages whose files a list holds: those of a room, of one chat when it has a `channel` (both without it) and of
 * one meeting when it has a `meetingId`.
 */
export interface ChatFilesWindow {
	roomId: string;
	channel?: MeetChatChannel;
	meetingId?: string;
}

/**
 * The index of the messages that carry files that serves a window. The query names it, since the planner finds the
 * same plan in the indexes that hold every message and may take one of them.
 */
export const chatFilesIndex = ({ meetingId }: ChatFilesWindow) =>
	meetingId
		? { roomId: 1, meetingId: 1, channel: 1, storedDate: -1, _id: -1 }
		: { roomId: 1, channel: 1, storedDate: -1, _id: -1 };

/** The position of a file in the list: the stored date and `_id` of its message and its index in that message. */
export interface ChatFilePosition {
	storedDate: number;
	id: string;
	fileIndex: number;
}

/**
 * The aggregation of one file per element of `files` that is not deleted, newest message first, from the file after
 * `after`.
 */
export function chatFilesPipeline(
	{ roomId, channel, meetingId }: ChatFilesWindow,
	{
		type,
		name,
		limit,
		after
	}: { type?: MeetChatFileType; name?: StringMatchCondition; limit: number; after?: ChatFilePosition }
): PipelineStage[] {
	const afterId = after && new Types.ObjectId(after.id);

	return [
		{
			$match: {
				roomId,
				channel: channel ?? { $in: [...MEET_CHAT_CHANNELS] },
				...(meetingId && { meetingId }),
				'files.0': { $exists: true },
				...(after && { storedDate: { $lte: after.storedDate } })
			}
		},
		{ $sort: { storedDate: -1, _id: -1 } },
		{ $unwind: { path: '$files', includeArrayIndex: 'fileIndex' } },
		{
			$match: {
				'files.deleteDate': { $exists: false },
				...(name !== undefined && { 'files.name': name }),
				...(type && { 'files.mimeType': { $in: MEET_CHAT_FILE_TYPE_MIME_TYPES[type] } }),
				...(after && {
					$or: [
						{ storedDate: { $lt: after.storedDate } },
						{ storedDate: after.storedDate, _id: { $lt: afterId } },
						{ storedDate: after.storedDate, _id: afterId, fileIndex: { $gt: after.fileIndex } }
					]
				})
			}
		},
		{ $limit: limit },
		{
			$project: {
				storedDate: 1,
				fileIndex: 1,
				file: '$files',
				messageId: 1,
				meetingId: 1,
				channel: 1,
				sender: 1,
				sendDate: 1
			}
		}
	];
}

function decodeFilePosition(token: string): ChatFilePosition {
	const { fieldValue, id, itemIndex } = decodePaginationCursor(token);

	if (typeof fieldValue !== 'number' || itemIndex === undefined) {
		throw errorInvalidPaginationToken();
	}

	return { storedDate: fieldValue, id, fileIndex: itemIndex };
}

interface ChatFileRow extends MeetChatFileEntry {
	_id: Types.ObjectId;
	storedDate: number;
	fileIndex: number;
}

const NOW_MILLIS = { $toLong: '$$NOW' };

/**
 * The expression of a date a client stamped: not earlier than `lowerBound` (an expression), not later than MongoDB's
 * time, and MongoDB's time when the client stamped none.
 */
function boundedDate(date: number | undefined, lowerBound: unknown): unknown {
	return date === undefined ? NOW_MILLIS : { $min: [{ $max: [{ $literal: date }, lowerBound] }, NOW_MILLIS] };
}

/**
 * Groups the stored reactions of a message by reaction, in the order each reaction first appears.
 */
function groupReactions(entries: MeetChatMessageReactionEntry[] = []): MeetChatMessageReaction[] {
	const reactions = new Map<MeetReaction, MeetChatMessageReaction>();

	for (const { reaction, participantIdentity, participantName } of entries) {
		const participants = reactions.get(reaction)?.participants ?? [];
		participants.push({ participantIdentity, ...(participantName && { participantName }) });
		reactions.set(reaction, { reaction, participants });
	}

	return [...reactions.values()];
}

/**
 * Repository for managing saved chat messages in MongoDB.
 */
@injectable()
export class ChatMessageRepository extends BaseRepository<MeetChatMessage, MeetChatMessageDocument> {
	constructor(@inject(LoggerService) logger: LoggerService) {
		super(logger, MeetChatMessageModel);
	}

	protected toDomain(dbObject: MeetChatMessageDocument): MeetChatMessage {
		const { schemaVersion, storedDate, reactionEntries, ...message } = dbObject;
		void schemaVersion;
		void storedDate;
		const reactions = groupReactions(reactionEntries);
		return reactions.length > 0 ? { ...message, reactions } : message;
	}

	protected override getDocumentOnlyFields(): readonly MeetChatMessageDocumentOnlyField[] {
		return MEET_CHAT_MESSAGE_DOCUMENT_ONLY_FIELDS;
	}

	/**
	 * Stores a message, once per sender and message id, with its bounded `sendDate` (`boundedDate`, between the
	 * meeting's start and MongoDB's time) and MongoDB's time as its `storedDate`: a message already stored is left as
	 * it was, dates included, and counts as stored.
	 *
	 * @returns The message as stored when this call stored it, undefined when it was already stored
	 * @throws Any failure other than the message already being stored
	 */
	async save(message: ChatMessageToSave): Promise<MeetChatMessage | undefined> {
		const { filter, update } = this.toUpsert(message);

		try {
			const stored = await this.model
				.findOneAndUpdate(filter, update, {
					upsert: true,
					updatePipeline: true,
					returnDocument: 'after',
					lean: true,
					projection: { _id: 0, __v: 0 }
				})
				.exec();

			return stored ? this.toDomain(stored) : undefined;
		} catch (error) {
			if ((error as { code?: unknown }).code !== DUPLICATE_KEY_ERROR_CODE) {
				this.logger.error(
					`Error saving chat message '${message.messageId}' of room '${message.roomId}':`,
					error
				);
				throw error;
			}

			this.logger.debug(`Chat message '${message.messageId}' of room '${message.roomId}' was already saved`);
		}
	}

	/**
	 * Stores several messages with the same upserts as `save`, in one unordered bulk write, and reads back the ones
	 * this call inserted.
	 *
	 * @returns The messages as stored when this call stored them, and the positions in `messages` of the ones
	 * that could not be stored; one already stored counts as stored
	 * @throws When the bulk write fails as a whole (the driver wraps a lost connection in a bulk write error that
	 * carries a result and no write errors) or the read after it fails
	 */
	async saveMany(
		messages: ChatMessageToSave[]
	): Promise<{ inserted: MeetChatMessage[]; failedIndexes: Set<number> }> {
		let upsertedIds: Record<number, unknown>;
		const failedIndexes = new Set<number>();

		try {
			({ upsertedIds } = await this.model.bulkWrite(
				messages.map((message) => ({ updateOne: { ...this.toUpsert(message), upsert: true } })),
				{ ordered: false }
			));
		} catch (error) {
			const { writeErrors, result } = error as Partial<mongo.MongoBulkWriteError>;
			const failures = [writeErrors ?? []].flat();

			if (!result || failures.length === 0) {
				this.logger.error(`Error saving ${messages.length} chat messages:`, error);
				throw error;
			}

			upsertedIds = result.upsertedIds;

			for (const writeError of failures) {
				if (writeError.code === DUPLICATE_KEY_ERROR_CODE) continue;

				this.logger.error(`Error saving chat message '${messages[writeError.index].messageId}':`, writeError);
				failedIndexes.add(writeError.index);
			}
		}

		const ids = Object.values(upsertedIds);
		const documents =
			ids.length === 0
				? []
				: await this.model
						.find({ _id: { $in: ids } }, { _id: 0, __v: 0 })
						.read('primary')
						.lean<MeetChatMessageDocument[]>()
						.exec();

		return { inserted: documents.map((document) => this.toDomain(document)), failedIndexes };
	}

	/**
	 * The filter and the update pipeline that store a message once. The values are wrapped in `$literal`,
	 * since a pipeline reads a string that starts with `$` (a text such as `$5 off`, a display name) as a field path.
	 */
	private toUpsert(message: ChatMessageToSave) {
		const { sendDate, ...fields } = message;
		const { roomId, sender, messageId, meetingStartDate } = fields;
		const values = { ...fields, schemaVersion: INTERNAL_CONFIG.CHAT_MESSAGE_SCHEMA_VERSION };
		const literals = Object.fromEntries(
			Object.entries(values).map(([field, value]) => [field, { $literal: value }])
		);

		return {
			filter: {
				roomId,
				'sender.participantIdentity': sender.participantIdentity,
				messageId,
				sendDate: { $exists: false }
			},
			update: [
				{
					$set: {
						...literals,
						sendDate: boundedDate(sendDate, { $literal: meetingStartDate }),
						storedDate: NOW_MILLIS
					}
				}
			]
		};
	}

	/**
	 * Adds, or removes, one reaction of a participant on a stored message in one atomic update whose filter a change
	 * that would change nothing does not match.
	 *
	 * @returns The message after the change, undefined when it does not exist or the change changed nothing
	 * @throws Any failure to write
	 */
	async updateReaction(
		key: ChatMessageKey,
		{ reaction, participantIdentity, participantName }: MeetChatMessageReactionEntry,
		remove: boolean
	): Promise<MeetChatMessage | undefined> {
		const entry = { reaction, participantIdentity };
		const reacted = { $elemMatch: entry };
		const stored = await this.model
			.findOneAndUpdate(
				{
					...messageFilter(key),
					deleteDate: { $exists: false },
					reactionEntries: remove ? reacted : { $not: reacted }
				},
				remove
					? { $pull: { reactionEntries: entry } }
					: { $push: { reactionEntries: { ...entry, ...(participantName && { participantName }) } } },
				{ returnDocument: 'after', lean: true, projection: { _id: 0, __v: 0 } }
			)
			.exec();

		return stored ? this.toDomain(stored) : undefined;
	}

	/**
	 * Replaces the text and the mentions of a stored message (the whole list, `mentions` unset when it is empty) and
	 * records its bounded `editDate` (`boundedDate`, between the message's `sendDate` and MongoDB's time), in one
	 * atomic update whose filter an edit that would change nothing does not match.
	 *
	 * @returns The message after the edit, undefined when it does not exist or already has that text and mentions
	 * @throws Any failure to write
	 */
	async updateContent(
		key: ChatMessageKey,
		text: string,
		mentions: MeetChatMessageMention[],
		editDate?: number
	): Promise<MeetChatMessage | undefined> {
		const hasMentions = mentions.length > 0;
		const stored = await this.model
			.findOneAndUpdate(
				{
					...messageFilter(key),
					deleteDate: { $exists: false },
					$or: [{ text: { $ne: text } }, { mentions: hasMentions ? { $ne: mentions } : { $exists: true } }]
				},
				[
					{ $set: { text: { $literal: text }, editDate: boundedDate(editDate, '$sendDate') } },
					hasMentions ? { $set: { mentions: { $literal: mentions } } } : { $unset: 'mentions' }
				],
				{ updatePipeline: true, returnDocument: 'after', lean: true, projection: { _id: 0, __v: 0 } }
			)
			.exec();

		return stored ? this.toDomain(stored) : undefined;
	}

	/**
	 * Empties a stored message, drops its reactions, edit mark, reply and mentions and records its bounded `deleteDate`
	 * (`boundedDate`, between the message's `sendDate` and MongoDB's time) and who deleted it, in one atomic update
	 * whose filter an already deleted message does not match.
	 *
	 * @returns The message after the deletion, undefined when it does not exist or was already deleted
	 * @throws Any failure to write
	 */
	async markDeleted(
		ref: ChatMessageRef,
		deletedBy: MeetChatMessageSender,
		deleteDate?: number
	): Promise<MeetChatMessage | undefined> {
		const stored = await this.model
			.findOneAndUpdate(
				{ ...messageFilter(ref), deleteDate: { $exists: false } },
				[
					{
						$set: {
							text: '',
							deleteDate: boundedDate(deleteDate, '$sendDate'),
							deletedBy: { $literal: deletedBy }
						}
					},
					{ $unset: ['reactionEntries', 'editDate', 'replyTo', 'mentions', 'files'] }
				],
				{ updatePipeline: true, returnDocument: 'after', lean: true, projection: { _id: 0, __v: 0 } }
			)
			.exec();

		return stored ? this.toDomain(stored) : undefined;
	}

	/**
	 * @returns The stored message of the room that carries the file, deleted on its own or not, undefined when none
	 * does, read from the primary
	 */
	async findMessageByFile(roomId: string, fileId: string): Promise<MeetChatMessage | undefined> {
		const stored = await this.model
			.findOne(carrierFilter(roomId, fileId), { _id: 0, __v: 0 })
			.read('primary')
			.lean<MeetChatMessageDocument>()
			.exec();

		return stored ? this.toDomain(stored) : undefined;
	}

	/**
	 * Marks one file of a stored message deleted, emptying its name, type and size, in one atomic update that neither
	 * a file already deleted nor a deleted message matches.
	 *
	 * @returns The message after the change, undefined when no file was marked
	 * @throws Any failure to write
	 */
	async markFileDeleted(roomId: string, fileId: string): Promise<MeetChatMessage | undefined> {
		const stored = await this.model
			.findOneAndUpdate(
				{
					...carrierFilter(roomId, fileId),
					deleteDate: { $exists: false },
					files: { $elemMatch: { fileId, deleteDate: { $exists: false } } }
				},
				{
					$set: {
						'files.$[file].deleteDate': Date.now(),
						'files.$[file].name': '',
						'files.$[file].mimeType': '',
						'files.$[file].size': 0
					}
				},
				{
					arrayFilters: [{ 'file.fileId': fileId }],
					returnDocument: 'after',
					lean: true,
					projection: { _id: 0, __v: 0 }
				}
			)
			.exec();

		return stored ? this.toDomain(stored) : undefined;
	}

	/**
	 * @returns The ids of the files the stored message of the sender lists, none when it is not stored, read from the
	 * primary
	 */
	async fileIdsOfMessage(roomId: string, sender: string, messageId: string): Promise<string[]> {
		const message = await this.model
			.findOne({ roomId, 'sender.participantIdentity': sender, messageId }, { _id: 0, 'files.fileId': 1 })
			.read('primary')
			.lean<{ files?: { fileId: string }[] }>()
			.exec();

		return message?.files?.map(({ fileId }) => fileId) ?? [];
	}

	/**
	 * @returns Whether the message is stored, read from the primary
	 */
	async messageExists(key: ChatMessageKey): Promise<boolean> {
		const found = await this.model.exists(messageFilter(key)).read('primary').exec();

		return found !== null;
	}

	/**
	 * @returns The stored message, undefined when it is not stored, read from the primary
	 */
	async findMessage(ref: ChatMessageRef): Promise<MeetChatMessage | undefined> {
		const stored = await this.model
			.findOne(messageFilter(ref), { _id: 0, __v: 0 })
			.read('primary')
			.lean<MeetChatMessageDocument>()
			.exec();

		return stored ? this.toDomain(stored) : undefined;
	}

	/**
	 * Returns a page of the messages of a room, newest first.
	 *
	 * @param window - The room, the meeting when the page is of one (all of them without it) and the chat (both
	 * without it)
	 * @param options - The page size and the token of the page to continue from
	 * @throws A 400 error when the page token is not one this API issued
	 */
	findPage(
		{ roomId, meetingId, channel }: Omit<ChatFilesWindow, 'channel'> & { channel?: MeetChatChannel },
		options: Pick<SortAndPagination, 'maxItems' | 'nextPageToken'>
	): Promise<PaginatedResult<MeetChatMessage>> {
		return this.findMany(
			{ roomId, ...(meetingId && { meetingId }), channel: channel ?? { $in: [...MEET_CHAT_CHANNELS] } },
			{ ...options, sortField: 'storedDate', sortOrder: SortOrder.DESC }
		);
	}

	/**
	 * Returns a page of the files of the stored messages, one entry per file, newest message first and the files of a
	 * message in the order it lists them. A deleted message and a deleted file have no entry.
	 *
	 * @param window - The room, the chat and the meeting when the list is that of one
	 * @param options - The filters, the page size and the token of the page to continue from
	 * @throws A 400 error when the page token is not one this method issued
	 */
	async findFiles(
		window: ChatFilesWindow,
		{
			type,
			name,
			nameMatchMode,
			nameCaseInsensitive,
			maxItems,
			nextPageToken
		}: Omit<MeetChatFileFilters, 'channel' | 'maxItems'> & { maxItems: number }
	): Promise<PaginatedResult<MeetChatFileEntry>> {
		const rows = await this.model
			.aggregate<ChatFileRow>(
				chatFilesPipeline(window, {
					type,
					name: name ? buildStringMatchFilter(name, nameMatchMode, nameCaseInsensitive) : undefined,
					limit: maxItems + 1,
					after: nextPageToken ? decodeFilePosition(nextPageToken) : undefined
				})
			)
			.hint(chatFilesIndex(window))
			.exec();
		const isTruncated = rows.length > maxItems;
		const page = rows.slice(0, maxItems);
		const last = page[page.length - 1];

		return {
			items: page.map(({ file, messageId, meetingId, channel, sendDate, sender }) => ({
				file,
				messageId,
				meetingId,
				channel,
				sendDate,
				sender
			})),
			isTruncated,
			nextPageToken: isTruncated ? encodePaginationCursor(last, 'storedDate', last.fileIndex) : undefined
		};
	}

	/**
	 * Removes all the messages of a room.
	 * Does not fail if the room has none.
	 *
	 * @param roomId - The ID of the room
	 */
	deleteAllByRoomId(roomId: string): Promise<void> {
		return this.deleteMany({ roomId }, false);
	}
}
