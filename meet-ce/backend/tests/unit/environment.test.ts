import { afterEach, describe, expect, it, jest } from '@jest/globals';

const envBefore = { ...process.env };

/** Loads environment.ts afresh, with a configuration file that does not exist so that no `.env.test` is read. */
const loadEnvironment = async (variables: Record<string, string | undefined>) => {
	process.env.MEET_CONFIG_DIR = '/nonexistent/openvidu-meet.env';

	for (const [name, value] of Object.entries(variables)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}

	let loaded!: typeof import('../../src/environment.js');
	await jest.isolateModulesAsync(async () => {
		loaded = await import('../../src/environment.js');
	});
	return loaded.MEET_ENV;
};

describe('MEET_ENV', () => {
	afterEach(() => {
		process.env = { ...envBefore };
	});

	it('disables the live captions when MEET_CAPTIONS_ENABLED is not set', async () => {
		expect((await loadEnvironment({ MEET_CAPTIONS_ENABLED: undefined })).CAPTIONS_ENABLED).toBe('false');
	});

	it('enables the live captions when MEET_CAPTIONS_ENABLED says so', async () => {
		expect((await loadEnvironment({ MEET_CAPTIONS_ENABLED: 'true' })).CAPTIONS_ENABLED).toBe('true');
	});
});
