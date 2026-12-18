import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PassThrough, Readable } from 'stream';
import { MEET_ENV } from '../../../src/environment.js';
import { ABSService } from '../../../src/services/storage/providers/abs/abs.service.js';
import { ABSStorageProvider } from '../../../src/services/storage/providers/abs/abs-storage.provider.js';
import { GCSService } from '../../../src/services/storage/providers/gcp/gcs.service.js';
import { GCSStorageProvider } from '../../../src/services/storage/providers/gcp/gcs-storage.provider.js';
import { S3Service } from '../../../src/services/storage/providers/s3/s3.service.js';
import type { StorageProvider } from '../../../src/services/storage/storage.interface.js';
import { S3KeyBuilder } from '../../../src/services/storage/providers/s3/s3-storage-key.builder.js';
import { S3StorageProvider } from '../../../src/services/storage/providers/s3/s3-storage.provider.js';

const noopLogger = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {}, verbose: () => {} };

/** A stream that delivers some bytes and then fails, as a request cut halfway does. */
const cutStream = () => {
	const stream = new PassThrough();
	stream.on('error', () => {});
	stream.write(Buffer.alloc(1024));
	setImmediate(() => stream.destroy(new Error('aborted')));
	return stream;
};

describe('S3KeyBuilder', () => {
	it('keeps the content of a file under its room and never uses the name', () => {
		const keyBuilder = new S3KeyBuilder();

		expect(keyBuilder.buildFileKey('room-1', 'file-1')).toBe('files/room-1/file-1');
		expect(keyBuilder.buildRoomFilesPrefix('room-1')).toBe('files/room-1/');
	});
});

describe('S3 putObject', () => {
	const s3ServiceOver = (send: jest.Mock<(...args: unknown[]) => Promise<unknown>>, sse = {}) => {
		const service = Object.create(S3Service.prototype) as Record<string, unknown>;
		service.s3 = { send };
		service.logger = noopLogger;
		service.sseConfig = { type: '', kmsKeyId: '', kmsEncryptionContext: '', ...sse };
		return service as unknown as S3Service;
	};

	it('sends the stream with its size and type under the prefix of the service', async () => {
		const send = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({});
		const body = Readable.from([Buffer.alloc(3)]);

		await new S3StorageProvider(noopLogger as never, s3ServiceOver(send)).putObject('files/room-1/file-1', body, {
			contentLength: 3,
			contentType: 'application/pdf'
		});

		const [command] = send.mock.calls[0] as [{ input: Record<string, unknown> }];
		expect(command.input).toMatchObject({
			Bucket: MEET_ENV.S3_BUCKET,
			Key: `${MEET_ENV.S3_SUBBUCKET}/files/room-1/file-1`,
			Body: body,
			ContentLength: 3,
			ContentType: 'application/pdf'
		});
		expect(command.input.ServerSideEncryption).toBeUndefined();
	});

	it('adds the server-side encryption the configuration asks for', async () => {
		const send = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({});
		const service = s3ServiceOver(send, { type: 'SSE-KMS', kmsKeyId: 'key-1', kmsEncryptionContext: '{"a":"b"}' });

		await service.putObject('files/room-1/file-1', Readable.from([]), {
			contentLength: 0,
			contentType: 'text/plain'
		});

		const [command] = send.mock.calls[0] as [{ input: Record<string, unknown> }];
		expect(command.input).toMatchObject({
			ServerSideEncryption: 'aws:kms',
			SSEKMSKeyId: 'key-1'
		});
		expect(command.input.SSEKMSEncryptionContext).toBeDefined();
	});

	it('cuts the write through its signal and leaves the stream alone', async () => {
		const abort = new AbortController();
		const send = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockImplementation((_command, options) => {
			const { abortSignal } = options as { abortSignal: AbortSignal };
			return new Promise((_resolve, reject) =>
				abortSignal.addEventListener('abort', () => reject(abortSignal.reason as Error))
			);
		});
		const body = new PassThrough();
		const write = s3ServiceOver(send).putObject('files/room-1/file-1', body, {
			contentLength: 10,
			contentType: 'text/plain',
			signal: abort.signal
		});

		abort.abort(new Error('client went away'));

		await expect(write).rejects.toThrow('client went away');
		expect(body.destroyed).toBe(false);
	});

	it('rejects a bulk deletion whose answer lists objects it could not delete', async () => {
		const send = jest
			.fn<(...args: unknown[]) => Promise<unknown>>()
			.mockResolvedValue({ Errors: [{ Key: 'files/room-1/file-1', Message: 'Access Denied' }] });

		await expect(
			new S3StorageProvider(noopLogger as never, s3ServiceOver(send)).deleteObjects(['files/room-1/file-1'])
		).rejects.toThrow();
	});

	it('accepts a bulk deletion whose answer lists no errors', async () => {
		const send = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({ Deleted: [{}] });

		await expect(
			new S3StorageProvider(noopLogger as never, s3ServiceOver(send)).deleteObjects(['files/room-1/file-1'])
		).resolves.toBeUndefined();
	});
});

describe('ABS putObject', () => {
	it('stages the stream as a blob of its type and rejects when it is cut', async () => {
		const uploadStream = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({});
		const getBlockBlobClient = jest.fn((_fullKey: string) => ({ uploadStream }));
		const service = Object.create(ABSService.prototype) as Record<string, unknown>;
		service.containerClient = { getBlockBlobClient };
		service.logger = noopLogger;
		const provider = new ABSStorageProvider(noopLogger as never, service as unknown as ABSService);
		const body = Readable.from([Buffer.alloc(3)]);
		const abort = new AbortController();

		await provider.putObject('files/room-1/file-1', body, {
			contentLength: 3,
			contentType: 'image/png',
			signal: abort.signal
		});

		expect(getBlockBlobClient).toHaveBeenCalledWith(`${MEET_ENV.AZURE_SUBCONTAINER_NAME}/files/room-1/file-1`);
		const [uploaded, , , uploadOptions] = uploadStream.mock.calls[0] as unknown[];
		expect(uploaded).toBe(body);
		expect(uploadOptions).toMatchObject({
			abortSignal: abort.signal,
			blobHTTPHeaders: { blobContentType: 'image/png' }
		});

		uploadStream.mockRejectedValueOnce(new Error('aborted'));
		await expect(
			provider.putObject('files/room-1/file-1', cutStream(), { contentLength: 2048, contentType: 'image/png' })
		).rejects.toThrow('aborted');
	});
});

describe('GCS putObject', () => {
	const gcsServiceOver = (createWriteStream: jest.Mock<(...args: unknown[]) => PassThrough>) => {
		const service = Object.create(GCSService.prototype) as Record<string, unknown>;
		service.bucket = { file: () => ({ createWriteStream }) };
		service.logger = noopLogger;
		return new GCSStorageProvider(noopLogger as never, service as unknown as GCSService);
	};

	it('pipes the stream into a single-request upload of its type', async () => {
		const written: Buffer[] = [];
		const destination = new PassThrough();
		destination.on('data', (chunk: Buffer) => written.push(chunk));
		const createWriteStream = jest.fn<(...args: unknown[]) => PassThrough>().mockReturnValue(destination);

		await gcsServiceOver(createWriteStream).putObject('files/room-1/file-1', Readable.from([Buffer.from('abc')]), {
			contentLength: 3,
			contentType: 'text/plain'
		});

		expect(createWriteStream).toHaveBeenCalledWith({ resumable: false, contentType: 'text/plain' });
		expect(Buffer.concat(written).toString()).toBe('abc');
	});

	it('rejects, and ends the upload, when the stream is cut or the signal aborts', async () => {
		const destination = new PassThrough();
		const createWriteStream = jest.fn<(...args: unknown[]) => PassThrough>().mockReturnValue(destination);
		const provider = gcsServiceOver(createWriteStream);

		await expect(
			provider.putObject('files/room-1/file-1', cutStream(), { contentLength: 2048, contentType: 'text/plain' })
		).rejects.toThrow('aborted');
		expect(destination.destroyed).toBe(true);

		const abort = new AbortController();
		const second = new PassThrough();
		createWriteStream.mockReturnValue(second);
		const write = provider.putObject('files/room-1/file-2', new PassThrough(), {
			contentLength: 10,
			contentType: 'text/plain',
			signal: abort.signal
		});
		abort.abort();

		await expect(write).rejects.toThrow();
		expect(second.destroyed).toBe(true);
	});
});

describe('looking for the headers of an object', () => {
	const errorLogger = { ...noopLogger, error: jest.fn() };

	const s3Provider = (send: () => Promise<unknown>) => {
		const service = Object.create(S3Service.prototype) as Record<string, unknown>;
		service.s3 = { send };
		service.logger = errorLogger;
		return new S3StorageProvider(errorLogger as never, service as unknown as S3Service);
	};
	const absProvider = (getProperties: () => Promise<unknown>) => {
		const service = Object.create(ABSService.prototype) as Record<string, unknown>;
		service.containerClient = { getBlobClient: () => ({ getProperties }) };
		service.logger = errorLogger;
		return new ABSStorageProvider(errorLogger as never, service as unknown as ABSService);
	};
	const gcsProvider = (getMetadata: () => Promise<unknown>) => {
		const service = Object.create(GCSService.prototype) as Record<string, unknown>;
		service.bucket = { file: () => ({ getMetadata }) };
		service.logger = errorLogger;
		return new GCSStorageProvider(errorLogger as never, service as unknown as GCSService);
	};

	const providers: [
		string,
		(failure?: unknown) => StorageProvider,
		unknown,
		{ contentLength: number; contentType: string }
	][] = [
		[
			'S3',
			(failure) =>
				s3Provider(() =>
					failure ? Promise.reject(failure) : Promise.resolve({ ContentLength: 7, ContentType: 'image/png' })
				),
			Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } }),
			{ contentLength: 7, contentType: 'image/png' }
		],
		[
			'Azure',
			(failure) =>
				absProvider(() =>
					failure ? Promise.reject(failure) : Promise.resolve({ contentLength: 7, contentType: 'image/png' })
				),
			Object.assign(new Error('BlobNotFound'), { statusCode: 404, code: 'BlobNotFound' }),
			{ contentLength: 7, contentType: 'image/png' }
		],
		[
			'GCS',
			(failure) =>
				gcsProvider(() =>
					failure ? Promise.reject(failure) : Promise.resolve([{ size: '7', contentType: 'image/png' }])
				),
			Object.assign(new Error('No such object'), { code: 404 }),
			{ contentLength: 7, contentType: 'image/png' }
		]
	];

	beforeEach(() => {
		errorLogger.error.mockClear();
	});

	it.each(providers)('%s gives the headers of an object that exists', async (_name, provider, _missing, headers) => {
		await expect(provider().findObjectHeaders('files/room-1/file-1.preview')).resolves.toEqual(headers);
	});

	it.each(providers)(
		'%s reports a missing object as not found, without an error',
		async (_name, provider, missing) => {
			await expect(provider(missing).findObjectHeaders('files/room-1/file-1.preview')).resolves.toBeUndefined();

			expect(errorLogger.error).not.toHaveBeenCalled();
		}
	);

	it.each(providers)('%s fails and logs when the storage fails for another reason', async (_name, provider) => {
		await expect(
			provider(
				Object.assign(new Error('boom'), { statusCode: 500, code: 500, name: 'InternalError' })
			).findObjectHeaders('files/room-1/file-1.preview')
		).rejects.toMatchObject({ statusCode: 500 });

		expect(errorLogger.error).toHaveBeenCalled();
	});

	it.each(providers)(
		'%s still fails for a missing object when its headers are required',
		async (_name, provider, missing) => {
			await expect(provider(missing).getObjectHeaders('recordings/room-1/room-1--abc.mp4')).rejects.toMatchObject(
				{
					statusCode: 500
				}
			);
		}
	);
});
