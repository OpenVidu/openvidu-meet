import { once } from 'events';
import { inject, injectable } from 'inversify';
import { Readable } from 'stream';
import type { MeetFile } from '../../models/file.model.js';
import {
	errorFileNotFound,
	errorFileRangeNotSatisfiable,
	errorRecordingNotFound,
	errorRecordingRangeNotSatisfiable
} from '../../models/error.model.js';
import { withKeyPrefix } from '../../utils/storage-key.utils.js';
import { LoggerService } from '../logger.service.js';
import type { PutObjectOptions, StorageKeyBuilder, StorageProvider } from './storage.interface.js';
import { STORAGE_TYPES } from './storage.interface.js';

/** A stored file as a stream, with its size and the range it covers. */
export type StoredMedia = { fileSize: number | undefined; fileStream: Readable; start?: number; end?: number };

/**
 * Service responsible for managing binary files (blobs) in object storage.
 * Handles recording media files stored in S3, ABS, or GCS.
 *
 * This service focuses exclusively on blob operations, delegating metadata
 * management to the appropriate repositories.
 */
@injectable()
export class BlobStorageService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(STORAGE_TYPES.StorageProvider) protected storageProvider: StorageProvider,
		@inject(STORAGE_TYPES.KeyBuilder) protected keyBuilder: StorageKeyBuilder
	) {}

	/**
	 * Performs a health check on the blob storage system.
	 * Verifies both service connectivity and container/bucket existence.
	 */
	async checkHealth(): Promise<void> {
		try {
			this.logger.verbose('Performing blob storage health check');
			const healthStatus = await this.storageProvider.checkHealth();

			if (!healthStatus.accessible) {
				this.logger.error('Blob storage service is not accessible. Terminating process...');
				process.exit(1);
			}

			if (!healthStatus.bucketExists && !healthStatus.containerExists) {
				this.logger.error('Blob storage bucket/container does not exist. Terminating process...');
				process.exit(1);
			}

			this.logger.verbose('Blob storage health check passed successfully');
		} catch (error) {
			this.logger.error('Blob storage health check failed:', error);
			process.exit(1);
		}
	}

	// ==========================================
	// RECORDING MEDIA OPERATIONS
	// ==========================================

	/**
	 * Builds the path the recorder writes a recording's file to, under the same prefix Meet reads it from.
	 *
	 * @param roomId - The room being recorded
	 * @param recordingName - The unique name of the recording file, without extension
	 */
	getRecordingOutputPath(roomId: string, recordingName: string): string {
		const key = this.keyBuilder.buildRecordingOutputKey(roomId, recordingName);
		return withKeyPrefix(this.storageProvider.getKeyPrefix(), key);
	}

	/**
	 * Retrieves recording media file as a stream, once its first bytes have arrived.
	 * Supports partial content requests via HTTP range headers.
	 *
	 * @param recordingId - The unique identifier of the recording
	 * @param size - The size the recording stores, in bytes. Without it, the storage is asked for the size of the file
	 * @param range - Optional range specification for partial content
	 * @returns Stream of the recording file with metadata
	 */
	async getRecordingMedia(
		recordingId: string,
		size: number | undefined,
		range?: { start: number; end: number }
	): Promise<StoredMedia> {
		const storageKey = this.keyBuilder.buildBinaryRecordingKey(recordingId);
		this.logger.debug(`Getting recording media for '${recordingId}' from storage: ${storageKey}`);
		return this.getStoredMedia(storageKey, size, recordingId, range);
	}

	/**
	 * Retrieves a stored file of a recording as a stream, once its first bytes have arrived, with the range
	 * checks of {@link getRecordingMedia}.
	 *
	 * @param storageKey - The key of the file, relative to the key prefix of the storage provider
	 * @param size - The size of the file, in bytes. Without it, the storage is asked for it
	 * @param recordingId - The recording the file belongs to, for errors and logs
	 * @param range - Optional range specification for partial content
	 */
	async getStoredMedia(
		storageKey: string,
		size: number | undefined,
		recordingId: string,
		range?: { start: number; end: number }
	): Promise<StoredMedia> {
		try {
			const fileSize = size || (await this.getRecordingFileSize(storageKey, recordingId));
			return await this.openMedia(storageKey, fileSize, `recording '${recordingId}'`, range, () =>
				errorRecordingRangeNotSatisfiable(recordingId, fileSize)
			);
		} catch (error) {
			this.logger.warn(`Error getting '${storageKey}' of recording '${recordingId}':`, error);
			throw error;
		}
	}

	/**
	 * Stores the content of a file shared in the chat, read from `body` until its end.
	 *
	 * @param options.signal - Aborts the upload, which then rejects and leaves no object behind
	 */
	async putFile(roomId: string, fileId: string, body: Readable, options: PutObjectOptions): Promise<void> {
		const key = this.keyBuilder.buildFileKey(roomId, fileId);
		this.logger.debug(`Storing file '${fileId}' of room '${roomId}': ${key}`);
		await this.storageProvider.putObject(key, body, options);
	}

	/**
	 * Retrieves a file shared in the chat as a stream, once its first bytes have arrived.
	 *
	 * @param file - The file and its size in bytes, which the storage is not asked for
	 * @param range - Optional range specification for partial content
	 */
	async getFileMedia(
		{ roomId, fileId, sizeBytes }: Pick<MeetFile, 'roomId' | 'fileId' | 'sizeBytes'>,
		range?: { start: number; end: number }
	): Promise<StoredMedia> {
		const key = this.keyBuilder.buildFileKey(roomId, fileId);

		try {
			return await this.openMedia(key, sizeBytes, `file '${fileId}'`, range, () =>
				errorFileRangeNotSatisfiable(fileId, sizeBytes)
			);
		} catch (error) {
			this.logger.warn(`Error getting file '${fileId}' of room '${roomId}':`, error);
			throw error;
		}
	}

	/**
	 * Stores the preview of a file shared in the chat, replacing the one it had.
	 */
	async putFilePreview(roomId: string, fileId: string, content: Buffer, contentType: string): Promise<void> {
		const key = this.buildFilePreviewKey(roomId, fileId);
		this.logger.debug(`Storing the preview of file '${fileId}' of room '${roomId}': ${key}`);
		await this.storageProvider.putObject(key, Readable.from(content), {
			contentLength: content.length,
			contentType
		});
	}

	/**
	 * Retrieves the preview of a file shared in the chat as a stream, once its first bytes have arrived, with the
	 * content type it was stored with.
	 *
	 * @throws 404 when the file has no preview
	 */
	async getFilePreviewMedia({
		roomId,
		fileId
	}: Pick<MeetFile, 'roomId' | 'fileId'>): Promise<StoredMedia & { contentType: string | undefined }> {
		const key = this.buildFilePreviewKey(roomId, fileId);
		const headers = await this.storageProvider.findObjectHeaders(key);

		if (!headers?.contentLength) throw errorFileNotFound(fileId);

		try {
			const media = await this.openMedia(
				key,
				headers.contentLength,
				`preview of file '${fileId}'`,
				undefined,
				() => errorFileNotFound(fileId)
			);
			return { ...media, contentType: headers.contentType };
		} catch (error) {
			if (await this.storageProvider.findObjectHeaders(key)) throw error;

			throw errorFileNotFound(fileId);
		}
	}

	/**
	 * Deletes the preview of a file shared in the chat; one that is not there is not an error.
	 */
	async deleteFilePreview({ roomId, fileId }: Pick<MeetFile, 'roomId' | 'fileId'>): Promise<void> {
		await this.storageProvider.deleteObject(this.buildFilePreviewKey(roomId, fileId));
	}

	/**
	 * Deletes the content of files shared in the chat and their previews; one that is not there is not an error.
	 */
	async deleteFiles(files: Pick<MeetFile, 'roomId' | 'fileId'>[]): Promise<void> {
		if (files.length === 0) return;

		await this.storageProvider.deleteObjects(
			files.flatMap(({ roomId, fileId }) => [
				this.keyBuilder.buildFileKey(roomId, fileId),
				this.buildFilePreviewKey(roomId, fileId)
			])
		);
	}

	/**
	 * Deletes the content of every file shared in the chats of a room.
	 */
	async deleteRoomFiles(roomId: string): Promise<void> {
		await this.storageProvider.deleteObjectsWithPrefix(this.keyBuilder.buildRoomFilesPrefix(roomId));
	}

	/**
	 * Deletes a recording media file from blob storage.
	 *
	 * @param recordingId - The unique identifier of the recording to delete
	 */
	async deleteRecordingMedia(recordingId: string): Promise<void> {
		try {
			const storageKey = this.keyBuilder.buildBinaryRecordingKey(recordingId);
			this.logger.debug(`Deleting recording media for '${recordingId}' from storage: ${storageKey}`);

			await this.storageProvider.deleteObject(storageKey);
			this.logger.verbose(`Recording media deleted for '${recordingId}'`);
		} catch (error) {
			this.logger.error(`Error deleting recording media for '${recordingId}':`, error);
			throw error;
		}
	}

	/**
	 * Deletes multiple recording media files from blob storage in batch.
	 *
	 * @param recordingIds - Array of recording identifiers to delete
	 */
	async deleteRecordingMediaBatch(recordingIds: string[]): Promise<void> {
		if (recordingIds.length === 0) {
			this.logger.debug('No recording media to delete');
			return;
		}

		try {
			const storageKeys = recordingIds.map((recordingId) => this.keyBuilder.buildBinaryRecordingKey(recordingId));

			this.logger.debug(`Deleting ${storageKeys.length} recording media files from storage`);
			await this.storageProvider.deleteObjects(storageKeys);
			this.logger.verbose(`Deleted ${storageKeys.length} recording media files`);
		} catch (error) {
			this.logger.error(
				`Error deleting recording media batch for recordings [${recordingIds.join(', ')}]:`,
				error
			);
			throw error;
		}
	}

	// ==========================================
	// PRIVATE HELPER METHODS
	// ==========================================

	/** The preview of a file lives next to its content. */
	private buildFilePreviewKey(roomId: string, fileId: string): string {
		return `${this.keyBuilder.buildFileKey(roomId, fileId)}.preview`;
	}

	/**
	 * Gets the file size of a recording media file.
	 *
	 * @param key - The storage key for the recording
	 * @param recordingId - The recording identifier (for error messages)
	 * @returns The file size in bytes
	 */
	protected async getRecordingFileSize(key: string, recordingId: string): Promise<number> {
		const { contentLength: fileSize } = await this.storageProvider.getObjectHeaders(key);

		if (!fileSize) {
			this.logger.debug(`Recording media not found for recording '${recordingId}'`);
			throw errorRecordingNotFound(recordingId);
		}

		return fileSize;
	}

	/**
	 * Opens the stream of a stored file of known size, once its first bytes have arrived.
	 *
	 * @param what - What the file is, for logs
	 * @param rangeNotSatisfiable - The error of a range that starts beyond the end of the file
	 */
	protected async openMedia(
		storageKey: string,
		fileSize: number,
		what: string,
		range: { start: number; end: number } | undefined,
		rangeNotSatisfiable: () => Error
	): Promise<StoredMedia> {
		const adjustedRange = this.validateAndAdjustRange(range, fileSize, what, rangeNotSatisfiable);
		const fileStream = await this.storageProvider.getObjectAsStream(storageKey, adjustedRange);

		// A provider may only ask for the file when its stream is first read: a file missing from the
		// storage has to fail here, before the response starts.
		await once(fileStream, 'readable');

		return {
			fileSize,
			fileStream,
			start: adjustedRange?.start,
			end: adjustedRange?.end
		};
	}

	/**
	 * Validates and adjusts the requested range against the actual file size.
	 *
	 * @returns The validated and adjusted range, or undefined if no range was requested
	 */
	protected validateAndAdjustRange(
		range: { start: number; end: number } | undefined,
		fileSize: number,
		what: string,
		rangeNotSatisfiable: () => Error
	): { start: number; end: number } | undefined {
		if (!range) return undefined;

		const { start, end: originalEnd } = range;

		// Validate input values
		if (isNaN(start) || isNaN(originalEnd) || start < 0) {
			this.logger.warn(`Invalid range values for ${what}: start=${start}, end=${originalEnd}`);
			return undefined;
		}

		// Check if start is beyond file size
		if (start >= fileSize) {
			this.logger.warn(`Invalid range: start=${start} exceeds fileSize=${fileSize} for ${what}`);
			throw rangeNotSatisfiable();
		}

		// Adjust end to not exceed file bounds
		const adjustedEnd = Math.min(originalEnd, fileSize - 1);

		// Validate final range
		if (start > adjustedEnd) {
			this.logger.warn(`Invalid range after adjustment: start=${start}, end=${adjustedEnd} for ${what}`);
			return undefined;
		}

		this.logger.debug(`Valid range for ${what}: start=${start}, end=${adjustedEnd}, fileSize=${fileSize}`);
		return { start, end: adjustedEnd };
	}
}
