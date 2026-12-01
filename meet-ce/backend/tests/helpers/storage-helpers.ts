import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { StorageSharedKeyCredential, BlobServiceClient } from '@azure/storage-blob';
import { Storage } from '@google-cloud/storage';
import { MEET_ENV } from '../../src/environment.js';
import { runConcurrently } from '../../src/utils/concurrency.utils.js';

const WRITE_CONCURRENCY = 50;

/**
 * Writes objects straight into the bucket or container of the configured storage provider, which the
 * application only reads from, all with the same body. The keys are full keys, with the provider's key
 * prefix included.
 */
export const putStorageObjects = async (fullKeys: string[], body: string | Buffer = 'x'): Promise<void> => {
	let put: (key: string) => Promise<unknown>;

	switch (MEET_ENV.BLOB_STORAGE_MODE) {
		case 'abs': {
			const container = new BlobServiceClient(
				`https://${MEET_ENV.AZURE_ACCOUNT_NAME}.blob.core.windows.net`,
				new StorageSharedKeyCredential(MEET_ENV.AZURE_ACCOUNT_NAME, MEET_ENV.AZURE_ACCOUNT_KEY)
			).getContainerClient(MEET_ENV.AZURE_CONTAINER_NAME);
			put = (key) => container.getBlockBlobClient(key).upload(body, Buffer.byteLength(body));
			break;
		}

		case 'gcs': {
			const bucket = new Storage().bucket(MEET_ENV.S3_BUCKET);
			put = (key) => bucket.file(key).save(body);
			break;
		}

		default: {
			const s3 = new S3Client({
				region: MEET_ENV.AWS_REGION,
				endpoint: MEET_ENV.S3_SERVICE_ENDPOINT,
				forcePathStyle: MEET_ENV.S3_WITH_PATH_STYLE_ACCESS === 'true',
				credentials: { accessKeyId: MEET_ENV.S3_ACCESS_KEY, secretAccessKey: MEET_ENV.S3_SECRET_KEY }
			});
			put = (key) => s3.send(new PutObjectCommand({ Bucket: MEET_ENV.S3_BUCKET, Key: key, Body: body }));
		}
	}

	await runConcurrently(fullKeys, put, { concurrency: WRITE_CONCURRENCY, failFast: true });
};
