import type { MeetChatMessage, SortAndPagination } from '@openvidu-meet/typings';
import { SortOrder } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { mongo } from 'mongoose';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type { PaginatedResult } from '../models/database.model.js';
import type {
	MeetChatMessageDocument,
	MeetChatMessageDocumentOnlyField
} from '../models/mongoose-schemas/chat-message.schema.js';
import {
	MEET_CHAT_MESSAGE_DOCUMENT_ONLY_FIELDS,
	MeetChatMessageModel
} from '../models/mongoose-schemas/chat-message.schema.js';
import { LoggerService } from '../services/logger.service.js';
import { BaseRepository } from './base.repository.js';

const DUPLICATE_KEY_ERROR_CODE = 11000;

/**
 * A chat message as the server receives it. Its `sendDate` is the time MongoDB stores it at.
 */
export type ChatMessageToSave = Omit<MeetChatMessage, 'sendDate'>;

/**
 * Repository for managing saved chat messages in MongoDB.
 */
@injectable()
export class ChatMessageRepository extends BaseRepository<MeetChatMessage, MeetChatMessageDocument> {
	constructor(@inject(LoggerService) logger: LoggerService) {
		super(logger, MeetChatMessageModel);
	}

	protected toDomain(dbObject: MeetChatMessageDocument): MeetChatMessage {
		const { schemaVersion, ...message } = dbObject;
		void schemaVersion;
		return message;
	}

	protected override getDocumentOnlyFields(): readonly MeetChatMessageDocumentOnlyField[] {
		return MEET_CHAT_MESSAGE_DOCUMENT_ONLY_FIELDS;
	}

	/**
	 * Stores a message with MongoDB's time as its `sendDate`, once per sender and message id: a message
	 * already stored is left as it was, `sendDate` included, and counts as stored.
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
		const { roomId, participant, messageId } = message;
		const values = { ...message, schemaVersion: INTERNAL_CONFIG.CHAT_MESSAGE_SCHEMA_VERSION };
		const literals = Object.fromEntries(
			Object.entries(values).map(([field, value]) => [field, { $literal: value }])
		);

		return {
			filter: { roomId, 'participant.identity': participant.identity, messageId, sendDate: { $exists: false } },
			update: [{ $set: { ...literals, sendDate: { $toLong: '$$NOW' } } }]
		};
	}

	/**
	 * Returns a page of the messages of one meeting, newest first.
	 *
	 * @param roomId - The room the meeting belongs to
	 * @param meetingId - The LiveKit sid of the meeting
	 * @param options - The page size and the token of the page to continue from
	 */
	findByMeeting(
		roomId: string,
		meetingId: string,
		options: Pick<SortAndPagination, 'maxItems' | 'nextPageToken'>
	): Promise<PaginatedResult<MeetChatMessage>> {
		return this.findMany({ roomId, meetingId }, { ...options, sortField: 'sendDate', sortOrder: SortOrder.DESC });
	}

	/**
	 * Returns a page of the messages of all the meetings of a room, newest first.
	 *
	 * @param roomId - The ID of the room
	 * @param options - The page size and the token of the page to continue from
	 */
	findByRoom(
		roomId: string,
		options: Pick<SortAndPagination, 'maxItems' | 'nextPageToken'>
	): Promise<PaginatedResult<MeetChatMessage>> {
		return this.findMany({ roomId }, { ...options, sortField: 'sendDate', sortOrder: SortOrder.DESC });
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
