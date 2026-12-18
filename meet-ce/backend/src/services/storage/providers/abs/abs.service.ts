import { ManagedIdentityCredential } from '@azure/identity';
import type { ContainerClient, ContainerListBlobFlatSegmentResponse } from '@azure/storage-blob';
import { BlobServiceClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import { inject, injectable } from 'inversify';
import type { Readable } from 'stream';
import { INTERNAL_CONFIG } from '../../../../config/internal-config.js';
import { MEET_ENV } from '../../../../environment.js';
import { errorAzureNotAvailable, internalError } from '../../../../models/error.model.js';
import { runConcurrently } from '../../../../utils/concurrency.utils.js';
import { withKeyPrefix } from '../../../../utils/storage-key.utils.js';
import { LoggerService } from '../../../logger.service.js';
import type { PutObjectOptions } from '../../storage.interface.js';

/** Type guard: narrows an unknown error to one exposing a matching `code` property. */
const hasErrorCode = (error: unknown, code: string): boolean =>
	typeof error === 'object' && error !== null && 'code' in error && error.code === code;

const hasStatusCode = (error: unknown, statusCode: number): boolean =>
	typeof error === 'object' && error !== null && 'statusCode' in error && error.statusCode === statusCode;

/** Size of each block an upload stages, which is also what one upload holds in memory per concurrent block */
const UPLOAD_BLOCK_BYTES = 4 * 1024 * 1024;
const UPLOAD_MAX_CONCURRENCY = 2;

interface ObjectProperties {
	ContentType?: string;
	ContentLength?: number;
	LastModified?: Date;
	Etag?: string;
	Metadata?: Record<string, string>;
}

@injectable()
export class ABSService {
	private containerClient: ContainerClient;

	constructor(@inject(LoggerService) protected logger: LoggerService) {
		if (!MEET_ENV.AZURE_ACCOUNT_NAME || !MEET_ENV.AZURE_CONTAINER_NAME) {
			throw new Error('Azure Blob Storage configuration is incomplete');
		}

		const credential = MEET_ENV.AZURE_ACCOUNT_KEY
			? new StorageSharedKeyCredential(MEET_ENV.AZURE_ACCOUNT_NAME, MEET_ENV.AZURE_ACCOUNT_KEY)
			: new ManagedIdentityCredential();
		const serviceUrl = `https://${MEET_ENV.AZURE_ACCOUNT_NAME}.blob.core.windows.net`;
		this.containerClient = new BlobServiceClient(serviceUrl, credential).getContainerClient(
			MEET_ENV.AZURE_CONTAINER_NAME
		);

		this.logger.debug('Azure Client initialized');
	}

	/**
	 * Writes a blob from a stream, in blocks that become the blob only once all of them are staged, so a write that
	 * is aborted or fails leaves no blob.
	 *
	 * @param blobName - The name of the blob, relative to the key prefix of the service.
	 * @param body - The content of the blob.
	 * @param options - The type of the content, and the signal that aborts the write.
	 */
	async putObject(blobName: string, body: Readable, { contentType, signal }: PutObjectOptions): Promise<void> {
		const fullKey = this.getFullKey(blobName);

		try {
			this.logger.verbose(`Azure putObject: writing blob '${fullKey}'`);
			await this.containerClient
				.getBlockBlobClient(fullKey)
				.uploadStream(body, UPLOAD_BLOCK_BYTES, UPLOAD_MAX_CONCURRENCY, {
					abortSignal: signal,
					blobHTTPHeaders: { blobContentType: contentType }
				});
		} catch (error) {
			if (!signal?.aborted) {
				this.logger.error(`Error writing blob '${fullKey}'`, error);
			}

			throw error;
		}
	}

	/**
	 * Deletes multiple objects from the ABS container.
	 *
	 * @param keys - An array of blob names to be deleted.
	 * @returns A promise that resolves when all blobs are deleted.
	 */
	async deleteObjects(keys: string[]): Promise<void> {
		const concurrency = INTERNAL_CONFIG.CONCURRENCY_BULK_DELETE_STORAGE;

		try {
			this.logger.verbose(`Azure deleteObjects: attempting to delete ${keys.length} blobs`);
			await runConcurrently(
				keys,
				async (key) => {
					await this.deleteObject(this.getFullKey(key));
				},
				{ concurrency, failFast: true }
			);
			this.logger.verbose(`Successfully deleted ${keys.length} objects`);
		} catch (error) {
			this.logger.error('Error deleting objects', error);
			throw internalError('deleting objects from ABS');
		}
	}

	/**
	 * Deletes every blob under a prefix, page by page. Blobs that are already gone are skipped.
	 *
	 * @param prefix - The blob name prefix, relative to the key prefix of the service.
	 */
	async deleteObjectsWithPrefix(prefix: string): Promise<void> {
		const fullPrefix = this.getFullKey(prefix);
		const concurrency = INTERNAL_CONFIG.CONCURRENCY_BULK_DELETE_STORAGE;

		try {
			this.logger.verbose(
				`Azure deleteObjectsWithPrefix: attempting to delete blobs with prefix '${fullPrefix}'`
			);

			for await (const page of this.containerClient.listBlobsFlat({ prefix: fullPrefix }).byPage()) {
				await runConcurrently(
					page.segment.blobItems,
					async ({ name }) => {
						await this.containerClient.getBlobClient(name).deleteIfExists();
					},
					{ concurrency, failFast: true }
				);
			}
		} catch (error) {
			this.logger.error(`Error deleting blobs with prefix '${fullPrefix}'`, error);
			throw internalError('deleting objects with a prefix from ABS');
		}
	}

	/**
	 * Deletes a blob object from the ABS container. A blob that is already gone is skipped.
	 *
	 * @param blobName - The name of the object to delete.
	 */
	protected async deleteObject(blobName: string): Promise<void> {
		try {
			await this.containerClient.getBlobClient(blobName).deleteIfExists();
		} catch (error) {
			this.logger.error(`Error deleting blob '${blobName}'`, error);
			throw error;
		}
	}

	/**
	 * Reads the first page from a paged blob-listing iterator, preserving the strongly-typed
	 * segment shape (the raw `IteratorResult.value` is typed as `any`, which we avoid here).
	 *
	 * @returns The first page segment, or `undefined` if the iterator produced no page.
	 */
	protected async getFirstPage(
		iterator: AsyncIterableIterator<ContainerListBlobFlatSegmentResponse>
	): Promise<ContainerListBlobFlatSegmentResponse | undefined> {
		const result = await iterator.next();
		return result.done ? undefined : result.value;
	}

	async getObjectAsStream(blobName: string, range?: { start: number; end: number }): Promise<Readable> {
		try {
			const fullKey = this.getFullKey(blobName);
			const blobClient = this.containerClient.getBlobClient(fullKey);

			const offset = range ? range.start : 0;
			const count = range ? (range.start === 0 && range.end === 0 ? 1 : range.end - range.start + 1) : undefined;

			const downloadResp = await blobClient.download(offset, count);

			if (!downloadResp.readableStreamBody) {
				throw new Error('No readable stream body found in the download response');
			}

			this.logger.verbose(`ABS getObjectAsStream: successfully retrieved object '${fullKey}' as stream`);
			return downloadResp.readableStreamBody as Readable;
		} catch (error) {
			this.logger.error(`Error retrieving stream for object '${blobName}'`, error);

			if (hasErrorCode(error, 'ECONNREFUSED')) {
				throw errorAzureNotAvailable(error);
			}

			throw internalError('getting object as stream from ABS');
		}
	}

	/**
	 * Gets the properties (headers/metadata) of a blob object.
	 *
	 * @param blobName - The name of the blob.
	 * @returns The properties of the blob.
	 */
	async getObjectHeaders(blobName: string): Promise<ObjectProperties> {
		const properties = await this.findObjectHeaders(blobName);

		if (!properties) {
			this.logger.error(`Blob '${blobName}' does not exist`);
			throw internalError('getting object headers from ABS');
		}

		return properties;
	}

	/**
	 * Gets the properties of a blob object.
	 *
	 * @param blobName - The name of the blob.
	 * @returns The properties of the blob, or undefined when it does not exist.
	 */
	async findObjectHeaders(blobName: string): Promise<ObjectProperties | undefined> {
		try {
			const fullKey = this.getFullKey(blobName);
			this.logger.verbose(`ABS getObjectHeaders: requesting headers for object '${fullKey}'`);
			const properties = await this.containerClient.getBlobClient(fullKey).getProperties();
			// Return only headers/metadata relevant info
			return {
				ContentType: properties.contentType,
				ContentLength: properties.contentLength,
				LastModified: properties.lastModified,
				Etag: properties.etag,
				Metadata: properties.metadata
			};
		} catch (error) {
			if (hasStatusCode(error, 404)) return undefined;

			this.logger.error(`Error retrieving headers for object '${blobName}'`, error);
			throw internalError('getting object headers from ABS');
		}
	}

	getKeyPrefix(): string {
		return MEET_ENV.AZURE_SUBCONTAINER_NAME;
	}

	protected getFullKey(name: string): string {
		return withKeyPrefix(this.getKeyPrefix(), name);
	}

	/**
	 * Health check for Azure Blob Storage service and container accessibility.
	 * Lists a blob instead of reading the container properties, which roles without access to blob data
	 * (Reader, Contributor) can read too.
	 */
	async checkHealth(): Promise<{ accessible: boolean; containerExists: boolean }> {
		try {
			await this.getFirstPage(this.containerClient.listBlobsFlat().byPage({ maxPageSize: 1 }));
			this.logger.verbose(
				`ABS health check: service accessible and container '${MEET_ENV.AZURE_CONTAINER_NAME}' exists`
			);
			return { accessible: true, containerExists: true };
		} catch (error) {
			if (hasStatusCode(error, 404)) {
				this.logger.error(`ABS container '${MEET_ENV.AZURE_CONTAINER_NAME}' does not exist`);
				return { accessible: true, containerExists: false };
			}

			this.logger.error('ABS health check failed', error);
			return { accessible: false, containerExists: false };
		}
	}
}
