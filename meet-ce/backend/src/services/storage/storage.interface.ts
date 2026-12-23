import type { Readable } from 'stream';

export const STORAGE_TYPES = {
	StorageProvider: Symbol.for('StorageProvider'),
	KeyBuilder: Symbol.for('KeyBuilder')
};

/** How an object is written: its exact size, its type and the signal that cuts the write short. */
export interface PutObjectOptions {
	/** Size of the content in bytes; the write fails when the stream holds another number of bytes */
	contentLength: number;
	/** MIME type the storage serves the object with */
	contentType: string;
	/** Aborts the write, which then leaves no object, and rejects with the signal's reason */
	signal?: AbortSignal;
}

/**
 * Basic storage interface that defines primitive storage operations.
 * This interface follows the Single Responsibility Principle by focusing
 * only on basic CRUD operations for object storage.
 *
 * This allows easy integration of different storage backends (S3, PostgreSQL,
 * FileSystem, etc.) without mixing domain-specific business logic.
 */
export interface StorageProvider {
	/**
	 * The prefix every object of Meet lives under inside the bucket or container, where recordings are
	 * written by the recorder and read, listed and deleted by Meet.
	 */
	getKeyPrefix(): string;

	/**
	 * Writes an object from a stream without holding its content in memory. An object that is not completely
	 * written does not exist.
	 *
	 * @param key - The storage key/path of the object to write, relative to {@link getKeyPrefix} like every other key
	 * @param body - The content, read as the write goes on
	 * @param options - The size and type of the content, and the signal that aborts the write
	 * @returns A promise that resolves once the whole content is stored
	 */
	putObject(key: string, body: Readable, options: PutObjectOptions): Promise<void>;

	/**
	 * Deletes a single object from storage.
	 *
	 * @param key - The storage key/path of the object to delete
	 * @returns A promise that resolves when the object is successfully deleted
	 */
	deleteObject(key: string): Promise<void>;

	/**
	 * Deletes multiple objects from storage.
	 *
	 * @param keys - Array of storage keys/paths of the objects to delete
	 * @returns A promise that resolves when all objects are successfully deleted
	 */
	deleteObjects(keys: string[]): Promise<void>;

	/**
	 * Deletes every object whose key starts with a prefix. Having no object under it is not an error.
	 *
	 * @param prefix - The key prefix, relative to {@link getKeyPrefix} like every other key
	 * @returns A promise that resolves when all the objects under the prefix are deleted
	 */
	deleteObjectsWithPrefix(prefix: string): Promise<void>;

	/**
	 * Retrieves metadata headers for an object without downloading the content.
	 *
	 * @param key - The storage key/path of the object
	 * @returns A promise that resolves to object metadata
	 */
	getObjectHeaders(key: string): Promise<{
		contentLength?: number;
		contentType?: string;
	}>;

	/**
	 * Like {@link getObjectHeaders}, but an object that does not exist is not an error.
	 *
	 * @param key - The storage key/path of the object
	 * @returns A promise that resolves to object metadata, or to undefined when the object does not exist
	 */
	findObjectHeaders(key: string): Promise<{ contentLength?: number; contentType?: string } | undefined>;

	/**
	 * Retrieves an object as a readable stream.
	 * Useful for large files or when you need streaming access.
	 *
	 * @param key - The storage key/path of the object
	 * @param range - Optional byte range for partial content retrieval
	 * @returns A promise that resolves to a readable stream of the object content
	 */
	getObjectAsStream(key: string, range?: { start: number; end: number }): Promise<Readable>;

	/**
	 * Performs a health check on the storage provider.
	 * Verifies both service connectivity and container/bucket existence.
	 *
	 * @returns A promise that resolves to an object indicating accessibility and container/bucket existence
	 */
	checkHealth(): Promise<{ accessible: boolean; bucketExists?: boolean; containerExists?: boolean }>;
}

/**
 * Interface for building storage keys used throughout the application.
 * Provides methods to generate standardized keys for different types of data storage operations.
 */
export interface StorageKeyBuilder {
	/**
	 * Builds the key for a specific recording.
	 *
	 * @param recordingId - The unique identifier of the recording
	 */
	buildBinaryRecordingKey(recordingId: string): string;

	/**
	 * Builds the key a recording's output file is written to, without the extension the recorder adds.
	 *
	 * @param roomId - The room being recorded
	 * @param recordingName - The unique name of the recording file
	 */
	buildRecordingOutputKey(roomId: string, recordingName: string): string;

	/**
	 * Builds the key of the content of a file shared in the chat of a room.
	 *
	 * @param roomId - The room the file was shared in
	 * @param fileId - The unique identifier of the file
	 */
	buildFileKey(roomId: string, fileId: string): string;

	/**
	 * Builds the prefix every file shared in a room lives under.
	 *
	 * @param roomId - The room
	 */
	buildRoomFilesPrefix(roomId: string): string;
}
