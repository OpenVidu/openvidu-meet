import { afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { getCaptionsConfig, getFullPath, startTestServer } from '../../../helpers/request-helpers.js';

describe('Captions Config API Tests', () => {
	beforeAll(async () => {
		await startTestServer();
	});

	describe('Get captions config', () => {
		const captionsDefaultValue = MEET_ENV.CAPTIONS_ENABLED;

		afterEach(() => {
			MEET_ENV.CAPTIONS_ENABLED = captionsDefaultValue;
		});

		it('should serve the captions config of the deployment unauthenticated', async () => {
			MEET_ENV.CAPTIONS_ENABLED = 'false';
			const disabled = await getCaptionsConfig();
			expect(disabled.status).toBe(200);
			expect(disabled.body).toEqual({ enabled: false });

			MEET_ENV.CAPTIONS_ENABLED = 'true';
			const enabled = await getCaptionsConfig();
			expect(enabled.body).toEqual({ enabled: true });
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
