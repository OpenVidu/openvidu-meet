import type {
	MeetChatChannel,
	MeetChatMessage,
	MeetChatMessageMention,
	MeetChatMessageParticipant,
	MeetChatMessageReaction,
	MeetReaction,
	SortAndPagination
} from '@openvidu-meet/typings';
import { SortOrder } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { mongo } from 'mongoose';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type { PaginatedResult } from '../models/database.model.js';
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
		const { roomId, participant, messageId, meetingStartDate } = fields;
		const values = { ...fields, schemaVersion: INTERNAL_CONFIG.CHAT_MESSAGE_SCHEMA_VERSION };
		const literals = Object.fromEntries(
			Object.entries(values).map(([field, value]) => [field, { $literal: value }])
		);

		return {
			filter: {
				roomId,
				'participant.participantIdentity': participant.participantIdentity,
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
		{ roomId, sender, messageId, channel }: ChatMessageKey,
		{ reaction, participantIdentity, participantName }: MeetChatMessageReactionEntry,
		remove: boolean
	): Promise<MeetChatMessage | undefined> {
		const entry = { reaction, participantIdentity };
		const reacted = { $elemMatch: entry };
		const stored = await this.model
			.findOneAndUpdate(
				{
					roomId,
					'participant.participantIdentity': sender,
					messageId,
					channel,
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
		{ roomId, sender, messageId, channel }: ChatMessageKey,
		text: string,
		mentions: MeetChatMessageMention[],
		editDate?: number
	): Promise<MeetChatMessage | undefined> {
		const hasMentions = mentions.length > 0;
		const stored = await this.model
			.findOneAndUpdate(
				{
					roomId,
					'participant.participantIdentity': sender,
					messageId,
					channel,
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
		{ roomId, sender, messageId, channel }: ChatMessageKey,
		deletedBy: MeetChatMessageParticipant,
		deleteDate?: number
	): Promise<MeetChatMessage | undefined> {
		const stored = await this.model
			.findOneAndUpdate(
				{
					roomId,
					'participant.participantIdentity': sender,
					messageId,
					channel,
					deleteDate: { $exists: false }
				},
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
	 * @returns Whether the stored message of the sender lists the file, read from the primary
	 */
	async messageHasFile(roomId: string, sender: string, messageId: string, fileId: string): Promise<boolean> {
		const found = await this.model
			.exists({ roomId, 'participant.participantIdentity': sender, messageId, 'files.fileId': fileId })
			.read('primary')
			.exec();

		return found !== null;
	}

	/**
	 * @returns Whether the message is stored, read from the primary
	 */
	async messageExists({ roomId, sender, messageId, channel }: ChatMessageKey): Promise<boolean> {
		const found = await this.model
			.exists({ roomId, 'participant.participantIdentity': sender, messageId, channel })
			.read('primary')
			.exec();

		return found !== null;
	}

	/**
	 * Returns a page of the messages of one chat of one meeting, newest first.
	 *
	 * @param roomId - The room the meeting belongs to
	 * @param meetingId - The LiveKit sid of the meeting
	 * @param channel - The chat
	 * @param options - The page size and the token of the page to continue from
	 */
	findByMeeting(
		roomId: string,
		meetingId: string,
		channel: MeetChatChannel,
		options: Pick<SortAndPagination, 'maxItems' | 'nextPageToken'>
	): Promise<PaginatedResult<MeetChatMessage>> {
		return this.findMany(
			{ roomId, meetingId, channel },
			{ ...options, sortField: 'storedDate', sortOrder: SortOrder.DESC }
		);
	}

	/**
	 * Returns a page of the messages of one chat across all the meetings of a room, newest first.
	 *
	 * @param roomId - The ID of the room
	 * @param channel - The chat
	 * @param options - The page size and the token of the page to continue from
	 */
	findByRoom(
		roomId: string,
		channel: MeetChatChannel,
		options: Pick<SortAndPagination, 'maxItems' | 'nextPageToken'>
	): Promise<PaginatedResult<MeetChatMessage>> {
		return this.findMany({ roomId, channel }, { ...options, sortField: 'storedDate', sortOrder: SortOrder.DESC });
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
