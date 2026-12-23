import { inject, injectable } from 'inversify';
import type { Readable } from 'stream';
import { LoggerService } from '../../../logger.service.js';
import type { PutObjectOptions, StorageProvider } from '../../storage.interface.js';
import { S3Service } from './s3.service.js';

/**
 * Basic S3 storage provider that implements only primitive storage operations.
 */
@injectable()
export class S3StorageProvider implements StorageProvider {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(S3Service) protected s3Service: S3Service
	) {}

	getKeyPrefix(): string {
		return this.s3Service.getKeyPrefix();
	}

	/**
	 * Writes an object to S3 from a stream.
	 */
	async putObject(key: string, body: Readable, options: PutObjectOptions): Promise<void> {
		try {
			this.logger.debug(`Putting object to S3: ${key}`);
			await this.s3Service.putObject(key, body, options);
		} catch (error) {
			this.logger.debug(`Error putting object to S3 ${key}`, error);
			throw error;
		}
	}

	/**
	 * Deletes a single object from S3.
	 */
	async deleteObject(key: string): Promise<void> {
		try {
			this.logger.debug(`Deleting object from S3: ${key}`);
			await this.s3Service.deleteObjects([key]);
		} catch (error) {
			this.logger.debug(`Error deleting object from S3 ${key}`, error);
			throw error;
		}
	}

	/**
	 * Deletes multiple objects from S3.
	 */
	async deleteObjects(keys: string[]): Promise<void> {
		try {
			this.logger.debug(`Deleting ${keys.length} objects from S3`);
			await this.s3Service.deleteObjects(keys);
		} catch (error) {
			this.logger.debug('Error deleting objects from S3', error);
			throw error;
		}
	}

	/**
	 * Deletes every object under a prefix from S3.
	 */
	async deleteObjectsWithPrefix(prefix: string): Promise<void> {
		try {
			this.logger.debug(`Deleting objects with prefix from S3: ${prefix}`);
			await this.s3Service.deleteObjectsWithPrefix(prefix);
		} catch (error) {
			this.logger.debug(`Error deleting objects with prefix from S3 ${prefix}`, error);
			throw error;
		}
	}

	/**
	 * Retrieves metadata headers for an object in S3.
	 */
	async getObjectHeaders(key: string): Promise<{ contentLength?: number; contentType?: string }> {
		try {
			this.logger.debug(`Getting object headers from S3: ${key}`);
			const data = await this.s3Service.getObjectHeaders(key);
			return {
				contentLength: data.ContentLength,
				contentType: data.ContentType
			};
		} catch (error) {
			this.logger.debug(`Error fetching object headers from S3 ${key}`, error);
			throw error;
		}
	}

	/**
	 * Retrieves metadata headers for an object, undefined when it does not exist.
	 */
	async findObjectHeaders(key: string): Promise<{ contentLength?: number; contentType?: string } | undefined> {
		try {
			this.logger.debug(`Looking for object headers in S3: ${key}`);
			const data = await this.s3Service.findObjectHeaders(key);
			return data && { contentLength: data.ContentLength, contentType: data.ContentType };
		} catch (error) {
			this.logger.debug(`Error fetching object headers from S3 ${key}`, error);
			throw error;
		}
	}

	/**
	 * Retrieves an object from S3 as a readable stream.
	 */
	async getObjectAsStream(key: string, range?: { start: number; end: number }): Promise<Readable> {
		try {
			this.logger.debug(`Getting object stream from S3: ${key}`);
			return await this.s3Service.getObjectAsStream(key, range);
		} catch (error) {
			this.logger.debug(`Error fetching object stream from S3 ${key}`, error);
			throw error;
		}
	}

	/**
	 * Performs a health check on the S3 storage provider.
	 */
	async checkHealth(): Promise<{ accessible: boolean; bucketExists?: boolean; containerExists?: boolean }> {
		try {
			this.logger.debug('Performing S3 storage health check');
			const healthResult = await this.s3Service.checkHealth();
			return {
				accessible: healthResult.accessible,
				bucketExists: healthResult.bucketExists
			};
		} catch (error) {
			this.logger.debug('S3 storage health check failed', error);
			return {
				accessible: false,
				bucketExists: false
			};
		}
	}
}
