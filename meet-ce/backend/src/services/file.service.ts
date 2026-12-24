import type {
	MeetChatChannel,
	MeetChatFile,
	MeetChatFilesSendRequest,
	MeetRoomMemberPermissions
} from '@openvidu-meet/typings';
import {
	chatAccessOf,
	encryptedFileSize,
	FILE_HEAD_BYTES,
	fileExtensionOf,
	headMatchesExtension,
	isChatMessageIdOf,
	MEET_CHAT_MAX_FILES,
	MeetChatHistory,
	mimeTypeOfExtension,
	normalizeFileName
} from '@openvidu-meet/typings';
import type { MeetRoomMemberUIBadge } from '@openvidu-meet/typings';
import { randomUUID } from 'crypto';
import { inject, injectable } from 'inversify';
import ms from 'ms';
import { extname } from 'path';
import { Readable } from 'stream';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MEET_ENV } from '../environment.js';
import {
	imageHeaderOf,
	isPreviewable,
	PREVIEW_MAX_BYTES,
	PREVIEW_MAX_SIDE_PIXELS
} from '../helpers/file-type.helper.js';
import { MeetLock } from '../helpers/redis.helper.js';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import type { MeetFile, MeetFileOwner } from '../models/file.model.js';
import { toChatFile } from '../models/file.model.js';
import {
	errorChatReaderNotInMeeting,
	errorFileContentMismatch,
	errorFileDeletionNotAllowed,
	errorFileEmpty,
	errorFileLengthRequired,
	errorFileNotFound,
	errorFilePreviewInvalid,
	errorFilePreviewNotAccepted,
	errorFilesNotSendable,
	errorFilesNotShared,
	errorFileTooLarge,
	errorFileTypeNotAllowed,
	errorFileUnavailable,
	errorInsufficientPermissions,
	errorTooManyUnsentFiles,
	OpenViduMeetError
} from '../models/error.model.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import type { MeetFileMessage } from '../repositories/file.repository.js';
import { FileRepository } from '../repositories/file.repository.js';
import { RoomRepository } from '../repositories/room.repository.js';
import { runConcurrently } from '../utils/concurrency.utils.js';
import { parseRangeHeader } from '../utils/http-range.utils.js';
import type { ZipEntry } from '../utils/zip.utils.js';
import { ChatAccessService } from './chat-access.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { MutexService } from './mutex.service.js';
import type { StoredMedia } from './storage/blob-storage.service.js';
import { BlobStorageService } from './storage/blob-storage.service.js';

const BYTES_PER_MB = 1024 * 1024;

/** The type Meet records for the file of an encrypted meeting, whose real type only the participants know. */
const ENCRYPTED_FILE_MIME_TYPE = 'application/octet-stream';

const isPreviewSide = (pixels: number): boolean => pixels > 0 && pixels <= PREVIEW_MAX_SIDE_PIXELS;

/** An upload as the server receives it: the raw body is the content of the file. */
export interface FileUpload {
	roomId: string;
	participantIdentity: string;
	/** The percent-encoded name the client sent. */
	encodedName: string | undefined;
	contentLength: number | undefined;
	body: Readable;
	/** Aborted when the client cuts the request. */
	signal: AbortSignal;
}

/** A preview as the server receives it: the raw body is the image. */
export interface PreviewUpload {
	roomId: string;
	participantIdentity: string;
	fileId: string;
	contentLength: number | undefined;
	body: Readable;
}

/** The meeting a participant is in. */
interface FileMeeting {
	meetingId: string;
	metadata: string | undefined;
	participantName: string;
}

/**
 * The files participants share in the chat: their upload, sending, download and deletion, and the clean-up of
 * what a meeting, a message or a room no longer needs. A file's record is written before its content and deleted
 * after it, and a file being deleted is no longer served, so a replica that stops half way leaves nothing a
 * participant can reach and the periodic clean-up finishes the job.
 */
@injectable()
export class FileService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(FileRepository) protected fileRepository: FileRepository,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(RoomRepository) protected roomRepository: RoomRepository,
		@inject(BlobStorageService) protected blobStorage: BlobStorageService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(ChatAccessService) protected chatAccess: ChatAccessService,
		@inject(MutexService) protected mutexService: MutexService
	) {}

	/**
	 * Stores the content of a file the participant uploaded and answers the file as it is stored. The file stays
	 * unsent until the participant sends it in a message. In an encrypted meeting the content is ciphertext: the server
	 * checks only the size (the limit plus what encryption adds) and records the `fileId` as name and
	 * `application/octet-stream` as type.
	 *
	 * @throws 403 when the participant is not in the meeting or the meeting shares no files, 411 without a content
	 * length, 413 over the limit, 415 for an empty file, a type not allowed or a content that is not what its
	 * extension says, 409 beyond {@link MEET_CHAT_MAX_FILES} unsent files and 503 when the storage or the media
	 * server is unavailable or the participant's unsent files cannot be counted in time
	 */
	async upload({
		roomId,
		participantIdentity,
		encodedName,
		contentLength,
		body,
		signal
	}: FileUpload): Promise<MeetChatFile> {
		const meeting = await this.findMeeting(roomId, participantIdentity);

		if (!MeetRoomHelper.metadataSharesFiles(meeting.metadata)) throw errorFilesNotShared(roomId);

		const encrypted = MeetRoomHelper.metadataIsEncrypted(meeting.metadata);
		const fileId = randomUUID();
		const name = encrypted ? fileId : normalizeFileName(encodedName ?? '');
		const extension = fileExtensionOf(name);
		const maxSizeBytes = MEET_ENV.FILE_MAX_SIZE_MB * BYTES_PER_MB;

		if (contentLength === undefined) throw errorFileLengthRequired();

		if (contentLength > (encrypted ? encryptedFileSize(maxSizeBytes) : maxSizeBytes)) {
			throw errorFileTooLarge(maxSizeBytes);
		}

		if (!encrypted && !MEET_ENV.FILE_ALLOWED_TYPES.includes(extension)) throw errorFileTypeNotAllowed(name);

		if (contentLength === 0) throw errorFileEmpty(name);

		const owner = { roomId, meetingId: meeting.meetingId, participantIdentity };
		const file: MeetFile = {
			fileId,
			roomId,
			meetingId: meeting.meetingId,
			sender: { participantIdentity, participantName: meeting.participantName },
			name,
			mimeType: encrypted ? ENCRYPTED_FILE_MIME_TYPE : mimeTypeOfExtension(extension),
			size: contentLength,
			kept: false
		};

		await this.createWithinUnsentLimit(owner, file);

		try {
			let content = body;

			if (!encrypted) {
				const start = await this.takeHead(body, Math.min(FILE_HEAD_BYTES, contentLength));

				if (!headMatchesExtension(extension, start.head)) throw errorFileContentMismatch(name);

				content = start.content;
			}

			await this.available(() =>
				this.blobStorage.putFile(roomId, file.fileId, content, {
					contentLength,
					contentType: file.mimeType,
					signal
				})
			);

			signal.throwIfAborted();

			if (!(await this.fileRepository.markUploaded(file.fileId, Date.now()))) {
				throw errorFileNotFound(file.fileId);
			}
		} catch (error) {
			await this.discardFailedUpload(file);
			throw error;
		}

		return toChatFile(file);
	}

	/**
	 * Stores the preview of a file the participant uploaded and has not sent, replacing the one it had. The type it
	 * is stored with is the one its own header shows, never the one the client sent. In an encrypted meeting the
	 * preview is ciphertext, accepted for any file up to {@link PREVIEW_MAX_BYTES} plus what encryption adds and stored
	 * as `application/octet-stream`. A file that is gone, being
	 * deleted or sent while the preview is stored loses it again, so no preview outlives the record of its file.
	 *
	 * @throws 403 when the participant is not in the meeting, the meeting shares no files or the file is not theirs,
	 * 404 when the file does not exist or is being deleted, 409 when it is not uploaded or was sent, 411 without a
	 * content length, 413 over {@link PREVIEW_MAX_BYTES}, 415 for a file that is neither an image nor a PDF and for a
	 * body that is not a PNG, JPEG or WebP image of at most {@link PREVIEW_MAX_SIDE_PIXELS} pixels a side, and 503
	 * when the storage, the database or the media server is unavailable
	 */
	async uploadPreview({ roomId, participantIdentity, fileId, contentLength, body }: PreviewUpload): Promise<void> {
		const meeting = await this.findMeeting(roomId, participantIdentity);

		if (!MeetRoomHelper.metadataSharesFiles(meeting.metadata)) throw errorFilesNotShared(roomId);

		if (contentLength === undefined) throw errorFileLengthRequired();

		const encrypted = MeetRoomHelper.metadataIsEncrypted(meeting.metadata);

		if (contentLength > (encrypted ? encryptedFileSize(PREVIEW_MAX_BYTES) : PREVIEW_MAX_BYTES)) {
			throw errorFileTooLarge(PREVIEW_MAX_BYTES);
		}

		const owner = { roomId, meetingId: meeting.meetingId, participantIdentity };
		await this.requireFileForPreview(owner, fileId, encrypted);

		const chunks: Buffer[] = [];

		for await (const chunk of body) chunks.push(chunk as Buffer);

		const content = Buffer.concat(chunks);
		let mimeType = ENCRYPTED_FILE_MIME_TYPE;

		if (!encrypted) {
			const image = imageHeaderOf(content);

			if (!image || !isPreviewSide(image.width) || !isPreviewSide(image.height)) {
				throw errorFilePreviewInvalid();
			}

			mimeType = image.mimeType;
		}

		await this.available(() => this.blobStorage.putFilePreview(roomId, fileId, content, mimeType));

		try {
			await this.requireFileForPreview(owner, fileId, encrypted);
		} catch (error) {
			await this.removePreview({ roomId, fileId });
			throw error;
		}
	}

	/**
	 * Gives uploaded files to the message that will carry them, in the order asked.
	 *
	 * @returns The files as the server knows them
	 * @throws 403 when the participant is not in the meeting, the meeting shares no files or the participant does
	 * not write in the chat, 409 when a file is not the participant's, of this meeting, uploaded and unsent (or sent in
	 * this same message) and 503 when the media server or the database is unavailable
	 */
	async send(
		roomId: string,
		participantIdentity: string,
		{ messageId, channel, fileIds }: MeetChatFilesSendRequest
	): Promise<MeetChatFile[]> {
		const ids = [...new Set(fileIds)];

		if (
			ids.length === 0 ||
			ids.length > MEET_CHAT_MAX_FILES ||
			!isChatMessageIdOf(messageId, participantIdentity)
		) {
			throw errorFilesNotSendable();
		}

		const meeting = await this.findMeeting(roomId, participantIdentity);

		if (!MeetRoomHelper.metadataSharesFiles(meeting.metadata)) throw errorFilesNotShared(roomId);

		await this.requireWrite(roomId, participantIdentity, channel, errorInsufficientPermissions);

		const files = await this.available(() =>
			this.fileRepository.assignToMessage(
				{ roomId, meetingId: meeting.meetingId, participantIdentity },
				ids,
				messageId,
				channel
			)
		);

		if (!files) throw errorFilesNotSendable();

		return files.map(toChatFile);
	}

	/**
	 * Deletes the files the participant uploaded in the meeting and has not sent.
	 */
	async discardUnsent(roomId: string, participantIdentity: string): Promise<void> {
		const owner = await this.findOwner(roomId, participantIdentity);
		await this.available(async () => this.removeFiles(await this.fileRepository.markDeletingUnsent(owner)));
	}

	/**
	 * Deletes a file the participant uploaded in the meeting, unless a stored message keeps it. One that is not there
	 * is deleted already. A file that was sent (one whose delivery failed after its `send`) is deleted only by a
	 * participant who still writes in its chat.
	 *
	 * @throws 403 when the participant is not in the meeting or the file was sent and they may no longer write in its chat
	 */
	async discardFile(
		roomId: string,
		participantIdentity: string,
		fileId: string,
		permissions: MeetRoomMemberPermissions | undefined
	): Promise<void> {
		const { meetingId } = await this.findMeeting(roomId, participantIdentity);
		const file = await this.available(() => this.fileRepository.findByFileId(fileId));

		if (
			file?.roomId !== roomId ||
			file.meetingId !== meetingId ||
			file.sender.participantIdentity !== participantIdentity
		) {
			return;
		}

		if (file.messageId) {
			if (!permissions?.chatRead || !permissions.chatWrite) throw errorInsufficientPermissions();

			await this.requireWrite(roomId, participantIdentity, file.channel!, errorInsufficientPermissions);
		}

		await this.available(async () => this.removeFiles(await this.fileRepository.markDeletingUnkept(file)));
	}

	/**
	 * Deletes the files of a message of a room that does not save its chat, which whoever writes in its chat may do
	 * when they sent it or hold `chatAdmin`.
	 *
	 * @throws 403 when the participant is not in the meeting, the room saves its chat (its files go with the stored
	 * message) or the participant may not delete one of the files
	 */
	async deleteOfMessage(roomId: string, participantIdentity: string, messageId: string): Promise<void> {
		const meeting = await this.findMeeting(roomId, participantIdentity);

		if (MeetRoomHelper.metadataSavesChat(meeting.metadata)) throw errorFileDeletionNotAllowed();

		const message = { roomId, meetingId: meeting.meetingId, messageId };
		const files = await this.available(() => this.fileRepository.findSentOfMessage(message));

		for (const { channel, sender } of files) {
			await this.requireWrite(roomId, participantIdentity, channel!, errorFileDeletionNotAllowed, {
				chatAdmin: sender.participantIdentity !== participantIdentity
			});
		}

		await this.available(async () => this.removeFiles(await this.fileRepository.markDeletingOfMessage(message)));
	}

	/**
	 * Marks the files of a stored message that is being deleted as no longer served. Their content is deleted by
	 * {@link removeFiles}, once the message is marked.
	 */
	markDeletingOfStoredMessage(message: MeetFileMessage): Promise<MeetFile[]> {
		return this.fileRepository.markDeletingOfMessage(message);
	}

	/**
	 * Marks a file of a stored message that is being deleted on its own as no longer served, like
	 * {@link markDeletingOfStoredMessage}.
	 */
	markDeletingOfStoredFile(roomId: string, fileId: string): Promise<MeetFile[]> {
		return this.fileRepository.markDeletingByFileId(roomId, fileId);
	}

	/**
	 * Deletes the content of files marked as being deleted and then their records. When the content cannot be
	 * deleted the records stay, no longer served, for the clean-up.
	 */
	async removeFiles(files: MeetFile[]): Promise<void> {
		try {
			await this.blobStorage.deleteFiles(files);
			await this.fileRepository.deleteByFileIds(files.map(({ fileId }) => fileId));
		} catch (error) {
			this.logger.warn('Error deleting the content of files, the clean-up deletes it later:', error);
		}
	}

	/**
	 * Deletes every file of a room that was deleted, or later when the storage fails.
	 */
	async deleteOfRoom(roomId: string): Promise<void> {
		try {
			const files = await this.fileRepository.markDeletingOfRoom(roomId);
			await this.blobStorage.deleteRoomFiles(roomId);
			await this.fileRepository.deleteByFileIds(files.map(({ fileId }) => fileId));
		} catch (error) {
			this.logger.warn(`Error deleting the files of room '${roomId}', the clean-up deletes them later:`, error);
		}
	}

	/**
	 * Opens a sent file for the participant who asks for it, after checking that they are in the meeting and read the
	 * chat it was sent to.
	 *
	 * @param rangeHeader - The `Range` header of the request
	 * @throws 403 when the participant is not in the meeting or does not read the chat of the file, 404 when the file
	 * does not exist, is not sent, is being deleted or is of an earlier meeting the room does not serve, 416 for a
	 * range outside the file and 503 when the storage or the media server is unavailable
	 */
	async download(
		roomId: string,
		participantIdentity: string,
		fileId: string,
		reader: { badge?: MeetRoomMemberUIBadge; permissions?: MeetRoomMemberPermissions },
		rangeHeader?: string
	): Promise<{ file: MeetFile; media: StoredMedia }> {
		const file = await this.findServedFile(roomId, participantIdentity, fileId, reader);
		return this.openFile(file, rangeHeader);
	}

	/**
	 * Opens a sent file for the API key, which reaches any sent file of the room, of any meeting and either chat,
	 * whatever the room's history says, as long as it is kept, a stored message lists it or it belongs to the meeting
	 * in progress and that meeting is not encrypted. A file found listed by a stored message is marked kept.
	 *
	 * @param rangeHeader - The `Range` header of the request
	 * @throws 403 when the file is of an encrypted meeting in progress, 404 when the file does not exist, is not
	 * sent, is being deleted or belongs to a meeting that is over and kept nothing, 416 for a range outside the file
	 * and 503 when the storage, the database or the media server is unavailable
	 */
	async downloadWithApiKey(
		roomId: string,
		fileId: string,
		rangeHeader?: string
	): Promise<{ file: MeetFile; media: StoredMedia }> {
		return this.openFile(await this.findFileForApiKey(roomId, fileId), rangeHeader);
	}

	/**
	 * The files among `fileIds` that {@link downloadWithApiKey} serves, in the order given.
	 *
	 * @throws 503 when the media server or the database cannot say
	 */
	async findDownloadableWithApiKey(roomId: string, fileIds: string[]): Promise<MeetFile[]> {
		const files = await runConcurrently(
			fileIds,
			async (fileId) => {
				try {
					return await this.findFileForApiKey(roomId, fileId);
				} catch (error) {
					if (error instanceof OpenViduMeetError && error.statusCode < 500) return undefined;

					throw error;
				}
			},
			{ concurrency: INTERNAL_CONFIG.CONCURRENCY_BULK_DELETE_STORAGE, failFast: true }
		);

		return files.filter((file): file is MeetFile => !!file);
	}

	/**
	 * The ZIP entries of the files, each under its name, with a number before the extension when another has it.
	 */
	zipEntriesOf(files: MeetFile[]): ZipEntry[] {
		const taken = new Set<string>();

		return files.map((file) => {
			const extension = extname(file.name);
			const stem = file.name.slice(0, file.name.length - extension.length);
			let name = file.name;

			for (let number = 1; taken.has(name); number++) name = `${stem} (${number})${extension}`;

			taken.add(name);
			return { name, open: async () => (await this.blobStorage.getFileMedia(file)).fileStream };
		});
	}

	/**
	 * Opens the preview of a sent file for the participant who asks for it, under the rules of {@link download}.
	 *
	 * @throws The errors of {@link download}, and 404 when the file has no preview
	 */
	async downloadPreview(
		roomId: string,
		participantIdentity: string,
		fileId: string,
		reader: { badge?: MeetRoomMemberUIBadge; permissions?: MeetRoomMemberPermissions }
	): Promise<StoredMedia & { contentType: string | undefined }> {
		const file = await this.findServedFile(roomId, participantIdentity, fileId, reader);
		return this.available(() => this.blobStorage.getFilePreviewMedia(file));
	}

	/**
	 * Settles the files of a meeting that ended: the ones no stored message keeps are deleted, except the sent
	 * ones of a room that saves its chat, whose message may still be on its way to the database; the periodic
	 * clean-up decides about them.
	 */
	async settleMeeting(roomId: string, meetingId: string): Promise<void> {
		try {
			const room = await this.roomRepository.findByRoomId(roomId, ['config']);

			if (!room) return await this.deleteOfRoom(roomId);

			const onlyUnsent = MeetRoomHelper.savesChat(room.config);
			await this.removeFiles(await this.fileRepository.markDeletingOfMeeting(roomId, meetingId, onlyUnsent));
		} catch (error) {
			this.logger.warn(`Error deleting the files of the meeting '${meetingId}' of room '${roomId}':`, error);
		}
	}

	/**
	 * The periodic clean-up: deletes what is being deleted, the files of rooms that no longer exist and the files
	 * that do not outlive their meeting once it is over, unless a stored message lists them, which then keeps them. A
	 * file whose meeting LiveKit cannot say is over is left for the next run.
	 */
	async cleanUp(): Promise<void> {
		await this.cleanUpUnkept();
		await this.cleanUpRooms();
	}

	protected async cleanUpUnkept(): Promise<void> {
		let after: string | undefined;

		do {
			const page = await this.fileRepository.findUnkeptPage(after, INTERNAL_CONFIG.BATCH_SIZE_FILES_GC);
			const liveMeetings = new Map<string, Promise<string | undefined | null>>();

			const meetingOf = (roomId: string) => {
				if (!liveMeetings.has(roomId)) liveMeetings.set(roomId, this.findLiveMeetingId(roomId));

				return liveMeetings.get(roomId)!;
			};

			await runConcurrently(
				page.files,
				async (file) => {
					try {
						await this.settle(file, meetingOf);
					} catch (error) {
						this.logger.warn(`Error cleaning up file '${file.fileId}':`, error);
					}
				},
				{ concurrency: INTERNAL_CONFIG.CONCURRENCY_BULK_DELETE_STORAGE }
			);

			after = page.next;
		} while (after);
	}

	protected async cleanUpRooms(): Promise<void> {
		let after: string | undefined;

		for (;;) {
			const roomIds = await this.fileRepository.findRoomIdsPage(after, INTERNAL_CONFIG.BATCH_SIZE_FILES_GC);

			for (const roomId of roomIds) {
				if (!(await this.roomRepository.findByRoomId(roomId, ['roomId']))) {
					await this.deleteOfRoom(roomId);
				}
			}

			if (roomIds.length < INTERNAL_CONFIG.BATCH_SIZE_FILES_GC) return;

			after = roomIds.at(-1);
		}
	}

	/**
	 * Settles one file that does not outlive its meeting.
	 *
	 * @param meetingOf - The id of the meeting that runs in a room, undefined when none does and null when LiveKit
	 * cannot say
	 */
	protected async settle(
		file: MeetFile,
		meetingOf: (roomId: string) => Promise<string | undefined | null>
	): Promise<void> {
		if (!file.deleting) {
			const liveMeetingId = await meetingOf(file.roomId);

			if (liveMeetingId === null || liveMeetingId === file.meetingId) return;

			if (await this.isListedInStoredMessage(file)) {
				await this.fileRepository.markKept([file.fileId]);
				return;
			}

			if ((await this.fileRepository.markDeletingUnkept(file)).length === 0) return;
		}

		await this.blobStorage.deleteFiles([file]);
		await this.fileRepository.deleteByFileIds([file.fileId]);
	}

	protected async isListedInStoredMessage({ roomId, sender, messageId, fileId }: MeetFile): Promise<boolean> {
		return (
			messageId !== undefined &&
			(await this.chatMessageRepository.fileIdsOfMessage(roomId, sender.participantIdentity, messageId)).includes(
				fileId
			)
		);
	}

	protected async findLiveMeetingId(roomId: string): Promise<string | undefined | null> {
		try {
			return (await this.livekitService.findRoom(roomId))?.sid;
		} catch (error) {
			this.logger.warn(`Could not ask LiveKit whether room '${roomId}' runs a meeting`, error);
			return null;
		}
	}

	/**
	 * The sent file the API key reaches.
	 *
	 * @throws The errors of {@link findSentFile} and {@link requireKeptOrOfOpenMeeting}
	 */
	protected async findFileForApiKey(roomId: string, fileId: string): Promise<MeetFile> {
		const file = await this.findSentFile(roomId, fileId);

		if (!file.kept) await this.requireKeptOrOfOpenMeeting(file);

		return file;
	}

	protected async openFile(file: MeetFile, rangeHeader?: string): Promise<{ file: MeetFile; media: StoredMedia }> {
		const range = rangeHeader ? parseRangeHeader(rangeHeader) : undefined;
		const media = await this.available(() => this.blobStorage.getFileMedia(file, range));

		return { file, media };
	}

	/**
	 * Settles whether the API key reaches a sent file that is not marked kept: when a stored message lists it (which
	 * keeps it) or it belongs to the meeting in progress. LiveKit is asked only for a file no message lists.
	 *
	 * @throws 403 when the meeting in progress is encrypted and 404 when the file belongs to another meeting
	 */
	protected async requireKeptOrOfOpenMeeting(file: MeetFile): Promise<void> {
		if (await this.available(() => this.isListedInStoredMessage(file))) {
			await this.available(() => this.fileRepository.markKept([file.fileId]));
			return;
		}

		const meeting = await this.available(() => this.livekitService.findRoomOrUnavailable(file.roomId));

		if (meeting?.sid !== file.meetingId) throw errorFileNotFound(file.fileId);

		if (MeetRoomHelper.metadataIsEncrypted(meeting.metadata)) throw errorInsufficientPermissions();
	}

	/**
	 * @throws 404 when the file does not exist, is of another room, is not sent or is being deleted
	 */
	protected async findSentFile(roomId: string, fileId: string): Promise<MeetFile> {
		const file = await this.available(() => this.fileRepository.findByFileId(fileId));

		if (!file || file.roomId !== roomId || !file.messageId || file.deleting) throw errorFileNotFound(fileId);

		return file;
	}

	/**
	 * The sent file a participant who is in the meeting may read.
	 *
	 * @throws 403 when the participant is not in the meeting or does not read the chat of the file, 404 when the file
	 * does not exist, is not sent, is being deleted or is of an earlier meeting the room does not serve
	 */
	protected async findServedFile(
		roomId: string,
		participantIdentity: string,
		fileId: string,
		reader: { badge?: MeetRoomMemberUIBadge; permissions?: MeetRoomMemberPermissions }
	): Promise<MeetFile> {
		const meeting = await this.findMeeting(roomId, participantIdentity);
		const file = await this.findSentFile(roomId, fileId);

		if (!chatAccessOf(file.channel!, reader).read) throw errorInsufficientPermissions();

		const isOfEarlierMeeting = file.meetingId !== meeting.meetingId;

		if (
			isOfEarlierMeeting &&
			!(
				file.kept &&
				MeetRoomHelper.metadataSavesChat(meeting.metadata) &&
				MeetRoomHelper.metadataChatHistory(meeting.metadata) === MeetChatHistory.ALL_MEETINGS
			)
		) {
			throw errorFileNotFound(fileId);
		}

		return file;
	}

	/**
	 * Checks that the file is one of the participant that may take a preview: an uploaded image or PDF not sent yet.
	 *
	 * @throws 403 when it is another participant's, 404 when it does not exist or is being deleted, 409 when it is not
	 * uploaded or was sent and 415 when it is neither an image nor a PDF
	 */
	protected async requireFileForPreview(owner: MeetFileOwner, fileId: string, encrypted: boolean): Promise<void> {
		const file = await this.available(() => this.fileRepository.findByFileId(fileId));

		if (file?.roomId !== owner.roomId || file.deleting) throw errorFileNotFound(fileId);

		if (file.meetingId !== owner.meetingId || file.sender.participantIdentity !== owner.participantIdentity) {
			throw errorInsufficientPermissions();
		}

		if (file.messageId || !file.uploadDate) throw errorFilePreviewNotAccepted(fileId);

		if (!encrypted && !isPreviewable(file.mimeType)) throw errorFilePreviewInvalid();
	}

	protected async removePreview(file: Pick<MeetFile, 'roomId' | 'fileId'>): Promise<void> {
		try {
			await this.blobStorage.deleteFilePreview(file);
		} catch (error) {
			this.logger.warn(`Error deleting the preview of file '${file.fileId}':`, error);
		}
	}

	/**
	 * Deletes what a failed upload left. Its content goes even when its record is gone already (the room was deleted
	 * or the meeting ended meanwhile), as no clean-up would find it.
	 */
	protected async discardFailedUpload(file: MeetFile): Promise<void> {
		try {
			await this.fileRepository.markDeletingUnkept(file);
		} catch (error) {
			this.logger.warn(`Error discarding file '${file.fileId}' of a failed upload:`, error);
		}

		await this.removeFiles([file]);
	}

	/**
	 * @throws The refusal when the participant does not write in the chat (and hold `chatAdmin`, if asked) and 503
	 * when the media server cannot say
	 */
	protected async requireWrite(
		roomId: string,
		participantIdentity: string,
		channel: MeetChatChannel,
		refusal: () => OpenViduMeetError,
		options?: { chatAdmin: boolean }
	): Promise<void> {
		const verdict = await this.chatAccess.canWrite(roomId, participantIdentity, channel, options);

		if (verdict === 'unconfirmed') throw errorFileUnavailable('the media server did not answer');

		if (verdict === 'refused') throw refusal();
	}

	/**
	 * Records the file unless the participant holds {@link MEET_CHAT_MAX_FILES} unsent ones. The count and the record
	 * run under the participant's lock, so uploads arriving at once, through any replica, never pass the limit.
	 *
	 * @throws 409 at the limit and 503 when the lock is not taken within about 2 seconds
	 */
	protected async createWithinUnsentLimit(owner: MeetFileOwner, file: MeetFile): Promise<void> {
		const created = await this.mutexService.withRetryLock(
			MeetLock.getChatFilesLock(owner.roomId, owner.participantIdentity),
			ms(INTERNAL_CONFIG.CHAT_FILES_LOCK_TTL),
			() =>
				this.available(async () => {
					if ((await this.fileRepository.countUnsent(owner)) >= MEET_CHAT_MAX_FILES) {
						throw errorTooManyUnsentFiles(MEET_CHAT_MAX_FILES);
					}

					await this.fileRepository.create(file);
					return true;
				}),
			INTERNAL_CONFIG.CHAT_FILES_LOCK_ATTEMPTS,
			INTERNAL_CONFIG.CHAT_FILES_LOCK_RETRY_DELAY
		);

		if (!created) throw errorFileUnavailable('the unsent files of the participant could not be counted');
	}

	/**
	 * Reads the start of the upload to check it against the extension.
	 *
	 * @returns The head and the whole content again, the head included. A cut upload rejects.
	 */
	protected async takeHead(body: Readable, size: number): Promise<{ head: Buffer; content: Readable }> {
		const chunks = body[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
		const read: Buffer[] = [];
		let length = 0;

		while (length < size) {
			const next = await chunks.next();

			if (next.done) break;

			read.push(next.value);
			length += next.value.length;
		}

		const start = Buffer.concat(read);
		const content = Readable.from(
			(async function* () {
				yield start;

				for (let next = await chunks.next(); !next.done; next = await chunks.next()) yield next.value;
			})(),
			{ objectMode: false }
		);

		return { head: start.subarray(0, size), content };
	}

	protected async findOwner(roomId: string, participantIdentity: string): Promise<MeetFileOwner> {
		const { meetingId } = await this.findMeeting(roomId, participantIdentity);
		return { roomId, meetingId, participantIdentity };
	}

	/**
	 * The meeting the participant is in.
	 *
	 * @throws 403 when they are in none and 503 when the media server cannot say
	 */
	protected findMeeting(roomId: string, participantIdentity: string): Promise<FileMeeting> {
		return this.available(async () => {
			const room = await this.livekitService.findRoomOrUnavailable(roomId);
			const participant = room && (await this.livekitService.findParticipant(roomId, participantIdentity));

			if (!room || !participant) throw errorChatReaderNotInMeeting(participantIdentity, roomId);

			return {
				meetingId: room.sid,
				metadata: room.metadata,
				participantName: participant.name || participantIdentity
			};
		});
	}

	/**
	 * Runs a step that depends on the storage, the media server or the database, answering 503 when it fails for any
	 * reason other than the request being refused.
	 */
	protected async available<T>(step: () => Promise<T>): Promise<T> {
		try {
			return await step();
		} catch (error) {
			if (error instanceof OpenViduMeetError && error.statusCode < 500) throw error;

			this.logger.error('A step of a file operation failed:', error);
			throw errorFileUnavailable(error instanceof OpenViduMeetError ? error.message : error);
		}
	}
}
