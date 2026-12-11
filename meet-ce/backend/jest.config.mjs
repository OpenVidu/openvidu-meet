/**
 * Backend Jest config. Tests are transpiled with @swc/jest (transpile-only, no
 * type-checking) instead of ts-jest — the only change from the previous setup,
 * for a much faster transpile.
 *
 * The module system is unchanged: ESM output + `--experimental-vm-modules`
 * (passed by the test scripts). This is required because ESM-only runtime deps
 * (chalk@5) load natively and the cloud SDKs (@aws-sdk/@smithy, ...) use dynamic
 * `import()` internally, which Jest can only service under that flag. Keeping
 * ESM also means `import.meta.url` (path.utils.ts, server.ts) stays native.
 *
 * Injection is fully explicit (`@inject(...)`), so swc does NOT emit decorator
 * metadata (there is no `reflect-metadata` at runtime).
 */

/** @type {import('@swc/core').Options} */
const swcConfig = {
	jsc: {
		parser: { syntax: 'typescript', tsx: true, decorators: true },
		transform: { legacyDecorator: true, decoratorMetadata: false },
		target: 'es2022',
		keepClassNames: true
	},
	module: { type: 'es6' }
};

/** @type {import('jest').Config} */
const baseConfig = {
	testMatch: ['**/?(*.)+(spec|test).[tj]s?(x)'],
	moduleFileExtensions: ['js', 'ts', 'json', 'node'],
	testEnvironment: 'node',
	rootDir: import.meta.dirname,
	setupFiles: ['zod/compile'],
	extensionsToTreatAsEsm: ['.ts'],
	moduleNameMapper: {
		'^@openvidu-meet/typings$': '<rootDir>/../typings/src/index.ts',
		'^(\\.{1,2}/.*)\\.js$': '$1' // Allow importing js files and resolving to ts files
	},
	transform: {
		'^.+\\.tsx?$': ['@swc/jest', swcConfig]
	}
};

/**
 * Unit tests keep the production values of the environment. Integration tests load `.env.test` before
 * anything else, so the bounds `INTERNAL_CONFIG` reads from it are the ones the backend they run against uses,
 * whichever module a test file imports first.
 *
 * @type {import('jest').Config}
 */
const jestConfig = {
	testTimeout: 60000,
	projects: [
		{ ...baseConfig, displayName: 'unit', testMatch: ['<rootDir>/tests/unit/**/?(*.)+(spec|test).[tj]s?(x)'] },
		{
			...baseConfig,
			displayName: 'integration',
			testMatch: ['<rootDir>/tests/integration/**/?(*.)+(spec|test).[tj]s?(x)'],
			setupFiles: ['<rootDir>/tests/helpers/load-test-env.ts', ...baseConfig.setupFiles]
		}
	]
};

export default jestConfig;
