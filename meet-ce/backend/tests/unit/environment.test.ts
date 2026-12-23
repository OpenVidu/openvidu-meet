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

	describe('file limits', () => {
		it('allows 50 MB and the default extensions when the variables are not set', async () => {
			const env = await loadEnvironment({ MEET_FILE_MAX_SIZE_MB: undefined, MEET_FILE_ALLOWED_TYPES: undefined });

			expect(env.FILE_MAX_SIZE_MB).toBe(50);
			expect(env.FILE_ALLOWED_TYPES).toEqual(
				'pdf,md,txt,csv,docx,xlsx,pptx,odt,ods,odp,zip,png,jpg,jpeg,gif,webp,mp4,webm,mov,mp3,m4a,ogg,wav'.split(
					','
				)
			);
		});

		it('takes the size in MB the deployment sets', async () => {
			expect((await loadEnvironment({ MEET_FILE_MAX_SIZE_MB: '10' })).FILE_MAX_SIZE_MB).toBe(10);
		});

		it('takes the extensions in lower case, whatever their case and spacing', async () => {
			expect((await loadEnvironment({ MEET_FILE_ALLOWED_TYPES: 'PDF, Png,pdf' })).FILE_ALLOWED_TYPES).toEqual([
				'pdf',
				'png'
			]);
		});

		it.each(['50MB', '0', '-1', '1.5', ''])('refuses to start with MEET_FILE_MAX_SIZE_MB=%j', async (value) => {
			await expect(loadEnvironment({ MEET_FILE_MAX_SIZE_MB: value })).rejects.toThrow(
				'MEET_FILE_MAX_SIZE_MB must be a whole number above 0'
			);
		});

		it.each(['', ' ', 'pdf,', '.pdf', 'p df,png', 'application/pdf'])(
			'refuses to start with MEET_FILE_ALLOWED_TYPES=%j',
			async (value) => {
				await expect(loadEnvironment({ MEET_FILE_ALLOWED_TYPES: value })).rejects.toThrow(
					'MEET_FILE_ALLOWED_TYPES must list at least one extension'
				);
			}
		);
	});
});
