import { describe, expect, it } from '@jest/globals';
import type { Request, Response } from 'express';
import request from 'supertest';
import { INTERNAL_CONFIG } from '../../src/config/internal-config.js';
import { createApp, registerDependencies } from '../../src/server.js';
import { getBasePath } from '../../src/utils/html-dynamic-base-path.utils.js';

const basePath = getBasePath().replace(/\/$/, '');
const extraPath = `${INTERNAL_CONFIG.API_BASE_PATH_V1}/extras`;

registerDependencies();

describe('createApp', () => {
	it('answers 404 on an unknown API path when nothing extends the API', async () => {
		const response = await request(createApp()).get(`${basePath}${extraPath}`);

		expect(response.status).toBe(404);
		expect(response.body).toEqual({ error: 'Path Not Found', message: 'API path not implemented' });
	});

	it('answers a route added through extendApi instead of the API 404', async () => {
		const app = createApp({
			extendApi: (appRouter) => {
				appRouter.get(extraPath, (_req: Request, res: Response) => res.status(200).json({ extended: true }));
			}
		});

		const response = await request(app).get(`${basePath}${extraPath}`);

		expect(response.status).toBe(200);
		expect(response.body).toEqual({ extended: true });
	});

	it('keeps the routes of the API answering before the ones added through extendApi', async () => {
		const app = createApp({
			extendApi: (appRouter) => {
				appRouter.get('/health', (_req: Request, res: Response) => res.status(500).send('extended'));
			}
		});

		const response = await request(app).get(`${basePath}/health`);

		expect(response.status).toBe(200);
		expect(response.text).toBe('OK');
	});
});
