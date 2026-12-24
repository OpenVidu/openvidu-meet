import type { MeetChatChannel } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { QueryFilter } from 'mongoose';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type { MeetFile, MeetFileOwner } from '../models/file.model.js';
import type { MeetFileDocument, MeetFileDocumentOnlyField } from '../models/mongoose-schemas/file.schema.js';
import { MEET_FILE_DOCUMENT_ONLY_FIELDS, MeetFileModel } from '../models/mongoose-schemas/file.schema.js';
import { LoggerService } from '../services/logger.service.js';
import { BaseRepository } from './base.repository.js';

/** The message the files of a sender were sent in. */
export interface MeetFileMessage {
	roomId: string;
	meetingId?: string;
	messageId: string;
	channel?: MeetChatChannel;
	sender?: string;
}

const ownerFilter = ({ roomId, meetingId, participantIdentity }: MeetFileOwner): QueryFilter<MeetFileDocument> => ({
	roomId,
	meetingId,
	'sender.participantIdentity': participantIdentity
});

const messageFilter = ({ sender, ...message }: MeetFileMessage): QueryFilter<MeetFileDocument> => ({
	...message,
	...(sender && { 'sender.participantIdentity': sender })
});

/**
 * Repository for the files shared in the chat. A file's record is written before its content and deleted after it,
 * and `deleting` marks the records whose content is on its way out.
 */
@injectable()
export class FileRepository extends BaseRepository<MeetFile, MeetFileDocument> {
	constructor(@inject(LoggerService) logger: LoggerService) {
		super(logger, MeetFileModel);
	}

	protected toDomain(dbObject: MeetFileDocument): MeetFile {
		const { schemaVersion, ...file } = dbObject;
		void schemaVersion;
		return file;
	}

	protected override getDocumentOnlyFields(): readonly MeetFileDocumentOnlyField[] {
		return MEET_FILE_DOCUMENT_ONLY_FIELDS;
	}

	create(file: MeetFile): Promise<MeetFile> {
		return this.createDocument({ ...file, schemaVersion: INTERNAL_CONFIG.FILE_SCHEMA_VERSION });
	}

	findByFileId(fileId: string): Promise<MeetFile | null> {
		return this.findOne({ fileId });
	}

	/**
	 * The files of the message that are sent and not being deleted.
	 */
	findSentOfMessage(message: MeetFileMessage): Promise<MeetFile[]> {
		return this.findAll({ ...messageFilter(message), deleting: { $ne: true } });
	}

	/**
	 * How many files the participant uploaded in the meeting and has not sent, those still uploading included.
	 */
	countUnsent(owner: MeetFileOwner): Promise<number> {
		return this.count({ ...ownerFilter(owner), messageId: { $exists: false }, deleting: { $ne: true } });
	}

	/**
	 * Records the end of the upload.
	 *
	 * @returns Whether the record still exists and is not being deleted
	 */
	async markUploaded(fileId: string, uploadDate: number): Promise<boolean> {
		const { matchedCount } = await this.model
			.updateOne({ fileId, deleting: { $ne: true } }, { $set: { uploadDate } })
			.exec();
		return matchedCount > 0;
	}

	/**
	 * Gives the files to the message, in the order of `fileIds`, when every one is uploaded, the sender's, of its
	 * meeting, not being deleted and either unsent or sent already in this very message. Each unsent file is given
	 * by its own conditional update, so a call knows which ones it gave. When some update gives nothing, the call
	 * still succeeds if every file holds this message by now (an identical call, running at once, gave them); when
	 * one does not, the ones this call gave are released and the ones another call gave stay.
	 *
	 * @returns The files as the message holds them, undefined when some cannot be sent
	 */
	async assignToMessage(
		owner: MeetFileOwner,
		fileIds: string[],
		messageId: string,
		channel: MeetChatChannel
	): Promise<MeetFile[] | undefined> {
		const records = await this.model
			.find({
				...ownerFilter(owner),
				fileId: { $in: fileIds },
				deleting: { $ne: true },
				uploadDate: { $exists: true },
				$or: [{ messageId: { $exists: false } }, { messageId, channel }]
			})
			.lean()
			.exec();

		if (records.length !== fileIds.length) return undefined;

		const unsentIds = records.filter((record) => record.messageId === undefined).map(({ fileId }) => fileId);
		const results = await Promise.all(
			unsentIds.map((fileId) =>
				this.model
					.updateOne(
						{ ...ownerFilter(owner), fileId, deleting: { $ne: true }, messageId: { $exists: false } },
						{ $set: { messageId, channel } }
					)
					.exec()
			)
		);
		const given = unsentIds.filter((_, index) => results[index].modifiedCount === 1);

		if (given.length !== unsentIds.length) {
			const held = await this.model
				.countDocuments({
					...ownerFilter(owner),
					fileId: { $in: fileIds },
					messageId,
					channel,
					deleting: { $ne: true }
				})
				.exec();

			if (held !== fileIds.length) {
				await this.model
					.updateMany(
						{ fileId: { $in: given }, messageId, channel, kept: false },
						{ $unset: { messageId: 1, channel: 1 } }
					)
					.exec();
				return undefined;
			}
		}

		const byId = new Map(records.map((record) => [record.fileId, record]));
		return fileIds.map((fileId) => this.toDomain({ ...byId.get(fileId)!, messageId, channel }));
	}

	/**
	 * Writes `kept` on the files that are not being deleted.
	 */
	async markKept(fileIds: string[]): Promise<void> {
		await this.model
			.updateMany({ fileId: { $in: fileIds }, deleting: { $ne: true } }, { $set: { kept: true } })
			.exec();
	}

	/**
	 * Marks as being deleted the unsent files the participant uploaded in the meeting.
	 */
	markDeletingUnsent(owner: MeetFileOwner): Promise<MeetFile[]> {
		return this.markDeleting({ ...ownerFilter(owner), messageId: { $exists: false } });
	}

	markDeletingOfMessage(message: MeetFileMessage): Promise<MeetFile[]> {
		return this.markDeleting(messageFilter(message));
	}

	markDeletingByFileId(roomId: string, fileId: string): Promise<MeetFile[]> {
		return this.markDeleting({ roomId, fileId });
	}

	/**
	 * Marks as being deleted the files of the meeting that no stored message keeps, or only the unsent ones.
	 */
	markDeletingOfMeeting(roomId: string, meetingId: string, onlyUnsent: boolean): Promise<MeetFile[]> {
		return this.markDeleting({
			roomId,
			meetingId,
			kept: false,
			...(onlyUnsent && { messageId: { $exists: false } })
		});
	}

	markDeletingOfRoom(roomId: string): Promise<MeetFile[]> {
		return this.markDeleting({ roomId });
	}

	/**
	 * Marks as being deleted a file that was read as not kept, unless a message was stored or sent with it since.
	 */
	markDeletingUnkept({ fileId, messageId }: Pick<MeetFile, 'fileId' | 'messageId'>): Promise<MeetFile[]> {
		return this.markDeleting({ fileId, kept: false, messageId: messageId ?? { $exists: false } });
	}

	async deleteByFileIds(fileIds: string[]): Promise<void> {
		await this.deleteMany({ fileId: { $in: fileIds } }, false);
	}

	/**
	 * A page of the files that do not outlive their meeting (those being deleted among them), in the order of their
	 * creation.
	 *
	 * @param after - The cursor the previous page returned
	 * @returns The files and the cursor of the next page, undefined on the last
	 */
	async findUnkeptPage(after: string | undefined, limit: number): Promise<{ files: MeetFile[]; next?: string }> {
		const documents = await this.model
			.find({ kept: false, ...(after && { _id: { $gt: after } }) })
			.sort({ _id: 1 })
			.limit(limit)
			.lean()
			.exec();
		const files = documents.map((document) => this.toDomain(document));
		return { files, next: documents.length === limit ? String(documents[limit - 1]._id) : undefined };
	}

	/**
	 * A page of the ids of the rooms that have files, in order.
	 */
	async findRoomIdsPage(after: string | undefined, limit: number): Promise<string[]> {
		const groups = await this.model
			.aggregate<{ _id: string }>([
				{ $match: after ? { roomId: { $gt: after } } : {} },
				{ $group: { _id: '$roomId' } },
				{ $sort: { _id: 1 } },
				{ $limit: limit }
			])
			.exec();
		return groups.map(({ _id }) => _id);
	}

	/**
	 * Marks as being deleted the files that match the filter at the moment of the update, and answers those that are,
	 * which include the ones already being deleted. A file written to in between (sent, kept) is not marked.
	 */
	private async markDeleting(filter: QueryFilter<MeetFileDocument>): Promise<MeetFile[]> {
		await this.model.updateMany(filter, { $set: { deleting: true, kept: false } }).exec();
		return this.findAll({ ...filter, deleting: true });
	}
}
