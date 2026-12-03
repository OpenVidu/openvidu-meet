#!/usr/bin/env node
import { readFileSync } from 'node:fs';

// Prints `<suite>=true|false` for each CI suite, `storage=true|false` for the storage services (their
// recordings tests then run on every storage provider) and `chat-websocket-e2e=true|false` for the saved chat
// (its e2e spec then also runs on a server that saves through the WebSocket transport), from the changed files
// read on stdin (one per line).
//   --all             every suite, without reading stdin
//   --only a,b        no suite outside this list
//   --without-backend the e2e suites ignore changes that only touch the backend
// Patterns follow GitHub's `paths` filters: evaluated in order, `!` excludes, a later pattern re-includes.

const DOMAINS = 'meet-ce/frontend/projects/shared-meet-components/src/lib/domains';
// Only the SPA routes reach the console, so the web component bundle never contains it.
const CONSOLE_DOMAIN = `!${DOMAINS}/console/**`;

const SUITES = {
	'backend-unit': [
		'meet-ce/backend/**',
		// Suites this job does not run, and the helpers only they use.
		'!meet-ce/backend/tests/integration/**',
		'!meet-ce/backend/tests/helpers/**',
		'!meet-ce/backend/tests/interfaces/**',
		'meet-ce/typings/**',
		'pnpm-lock.yaml',
		'meet.sh',
		'scripts/verify.mjs',
		'!**/*.md',
		'!meet-ce/backend/nodemon*.json'
	],
	'frontend-unit': [
		'meet-ce/frontend/**',
		'!meet-ce/frontend/webcomponent/**',
		'!meet-ce/frontend/e2e/**',
		'meet-ce/typings/**',
		'meet.sh',
		'scripts/verify.mjs',
		'!**/*.md'
	],
	'wc-unit': [
		'meet-ce/frontend/webcomponent/**',
		'!meet-ce/frontend/webcomponent/tests/e2e/**',
		'meet-ce/frontend/projects/shared-meet-components/**',
		CONSOLE_DOMAIN,
		'!meet-ce/frontend/projects/**/*.spec.ts',
		'meet-ce/typings/**',
		'meet.sh',
		'scripts/verify.mjs',
		'!**/*.md'
	],
	'backend-integration': [
		'meet-ce/backend/src/**',
		'meet-ce/backend/package.json',
		'meet-ce/backend/tests/integration/**',
		'meet-ce/backend/tests/helpers/**',
		'meet-ce/backend/tests/interfaces/**',
		'meet-ce/typings/**',
		'!meet-ce/typings/src/embedded/**',
		'pnpm-lock.yaml',
		'!**/*.md'
	],
	'frontend-e2e': [
		'meet-ce/frontend/**',
		'!meet-ce/frontend/webcomponent/**',
		'!meet-ce/frontend/projects/**/*.spec.ts',
		'!meet-ce/frontend/e2e/console/**',
		'meet-ce/typings/**',
		'meet.sh',
		'!**/*.md'
	],
	// The console renders no meeting and is never embedded.
	'console-e2e': [
		'meet-ce/frontend/**',
		'!meet-ce/frontend/webcomponent/**',
		'!meet-ce/frontend/projects/**/*.spec.ts',
		`!${DOMAINS}/meeting/**`,
		`!${DOMAINS}/embedded/**`,
		'!meet-ce/frontend/e2e/**',
		'meet-ce/frontend/e2e/console/**',
		'meet-ce/frontend/e2e/helpers/**',
		'meet-ce/typings/**',
		'!meet-ce/typings/src/embedded/**',
		'meet.sh',
		'!**/*.md'
	],
	'wc-e2e': [
		'meet-ce/frontend/webcomponent/**',
		'!meet-ce/frontend/webcomponent/tests/unit/**',
		'meet-ce/frontend/projects/shared-meet-components/**',
		CONSOLE_DOMAIN,
		'!meet-ce/frontend/projects/**/*.spec.ts',
		'meet-ce/typings/**',
		'testapp/**',
		'meet.sh',
		'!**/*.md'
	]
};

// The e2e suites run against the built server, so a change to it selects them too.
const E2E_SERVER = [
	'meet-ce/backend/**',
	// Nothing under tests/ is shipped in the server these suites run against.
	'!meet-ce/backend/tests/**',
	'!meet-ce/backend/nodemon*.json',
	'!**/*.md'
];
const E2E_SUITES = ['frontend-e2e', 'console-e2e', 'wc-e2e'];

const CI_FILES = ['.github/workflows/ci.yaml', 'scripts/ci/changed-suites.mjs'];

const STORAGE = ['meet-ce/backend/src/services/storage/**'];

// What saving the chat through the WebSocket transport rests on: the chat and the WebSocket channel, the stamp of
// the transport in the room metadata, the room member token of the connection and what ends it.
const CHAT_WEBSOCKET = [
	'meet-ce/backend/src/**/*chat*',
	'meet-ce/backend/src/**/*websocket*',
	'meet-ce/backend/src/environment.ts',
	'meet-ce/backend/src/helpers/room.helper.ts',
	'meet-ce/backend/src/services/frontend-event.service.ts',
	'meet-ce/backend/src/services/livekit-webhook.service.ts',
	'meet-ce/backend/src/services/participant-token-revocation.service.ts',
	'meet-ce/backend/src/services/token.service.ts',
	`${DOMAINS}/meeting/**/*chat*`,
	`${DOMAINS}/meeting/**/*websocket*`,
	`${DOMAINS}/meeting/utils/room-metadata.utils.ts`,
	`${DOMAINS}/room-members/services/room-member-context.service.ts`,
	'!meet-ce/frontend/projects/**/*.spec.ts',
	'meet-ce/typings/src/chat.ts',
	'meet-ce/typings/src/websocket.ts',
	'meet-ce/frontend/e2e/chat.test.ts',
	'meet-ce/frontend/e2e/helpers/chat.helper.ts'
];

const toRegExp = (glob) =>
	new RegExp(
		'^' +
			glob
				.split(/(\*\*\/|\*\*|\*|\?)/)
				.map((part) => {
					switch (part) {
						case '**/':
							return '(?:.*/)?';
						case '**':
							return '.*';
						case '*':
							return '[^/]*';
						case '?':
							return '[^/]';
						default:
							return part.replace(/[.+^${}()|[\]\\]/g, '\\$&');
					}
				})
				.join('') +
			'$'
	);

const matches = (file, patterns) =>
	patterns.reduce((matched, pattern) => {
		const excluded = pattern.startsWith('!');
		const hit = toRegExp(excluded ? pattern.slice(1) : pattern).test(file);
		return hit ? !excluded : matched;
	}, false);

const args = process.argv.slice(2);
const all = args.includes('--all');
const withBackend = !args.includes('--without-backend');
const onlyIndex = args.indexOf('--only');
const only = onlyIndex >= 0 ? args[onlyIndex + 1].split(',').map((suite) => suite.trim()) : Object.keys(SUITES);
const unknown = only.filter((suite) => !(suite in SUITES));

if (unknown.length > 0) {
	console.error(`Unknown suites: ${unknown.join(', ')}. Known: ${Object.keys(SUITES).join(', ')}`);
	process.exit(1);
}

const files = all
	? []
	: readFileSync(0, 'utf8')
			.split('\n')
			.map((line) => line.trim())
			.filter(Boolean);

const selected = Object.fromEntries(
	Object.entries(SUITES).map(([suite, patterns]) => {
		const backendSelects = withBackend && E2E_SUITES.includes(suite);
		const affected =
			all ||
			files.some(
				(file) => matches(file, [...patterns, ...CI_FILES]) || (backendSelects && matches(file, E2E_SERVER))
			);
		return [suite, affected && only.includes(suite)];
	})
);

for (const [suite, affected] of Object.entries(selected)) console.log(`${suite}=${affected}`);

console.log(`storage=${all || files.some((file) => matches(file, STORAGE))}`);
console.log(
	`chat-websocket-e2e=${selected['frontend-e2e'] && (all || files.some((file) => matches(file, [...CHAT_WEBSOCKET, ...CI_FILES])))}`
);
