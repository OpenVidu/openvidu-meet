import { beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { getCaptionsConfig, getFullPath, startTestServer } from '../../../helpers/request-helpers.js';

describe('Captions Config API Tests', () => {
	beforeAll(async () => {
		await startTestServer();
	});

	describe('Get captions config', () => {
		it('should serve the captions config unauthenticated, disabled unless MEET_CAPTIONS_ENABLED says otherwise', async () => {
			const response = await getCaptionsConfig();
			expect(response.status).toBe(200);
			expect(response.body).toEqual({ enabled: false });
		});

		it('should let a caller on another origin revalidate it with its ETag', async () => {
			const path = getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config/captions`);
			const origin = 'https://host.example.com';
			const first = await request(await startTestServer())
				.get(path)
				.set('Origin', origin);

			expect(first.headers['access-control-expose-headers']).toContain('ETag');

			const again = await request(await startTestServer())
				.get(path)
				.set('Origin', origin)
				.set('If-None-Match', first.headers['etag']);

			expect(again.status).toBe(304);
		});
	});
});
