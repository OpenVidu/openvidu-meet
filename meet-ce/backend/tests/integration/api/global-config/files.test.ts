import { afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { getFullPath, startTestServer } from '../../../helpers/request-helpers.js';

describe('File Limits API Tests', () => {
	const defaultSize = MEET_ENV.FILE_MAX_SIZE_MB;
	const defaultTypes = MEET_ENV.FILE_ALLOWED_TYPES;

	const getFileLimits = async () =>
		request(await startTestServer()).get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config/files`));

	beforeAll(async () => {
		await startTestServer();
	});

	afterEach(() => {
		MEET_ENV.FILE_MAX_SIZE_MB = defaultSize;
		MEET_ENV.FILE_ALLOWED_TYPES = defaultTypes;
	});

	it('should serve the file limits of the deployment unauthenticated', async () => {
		MEET_ENV.FILE_MAX_SIZE_MB = 7;
		MEET_ENV.FILE_ALLOWED_TYPES = ['pdf', 'dwg'];

		const response = await getFileLimits();

		expect(response.status).toBe(200);
		expect(response.body).toEqual({ maxSizeBytes: 7 * 1024 * 1024, allowedTypes: ['pdf', 'dwg'] });
	});
});
