import 'zod/compile';
import chalk from 'chalk';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import type { Express, Request, Response, Router } from 'express';
import express from 'express';
import ms from 'ms';
import { container, initializeEagerServices, registerDependencies } from './config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from './config/internal-config.js';
import { getInfo } from './controllers/system-info.controller.js';
import { checkModuleEnabled, logEnvVars, MEET_ENV } from './environment.js';
import { apiKeyValidator, withAuth } from './middlewares/auth.middleware.js';
import { setBaseUrlFromRequest } from './middlewares/base-url.middleware.js';
import { globalErrorHandler } from './middlewares/error-handler.middleware.js';
import { serveFrontendFiles } from './middlewares/frontend-static.middleware.js';
import { webSocketHandshakeGuard, staticAssetLimiter } from './middlewares/rate-limit.middleware.js';
import { initRequestContext } from './middlewares/request-context.middleware.js';
import { serveWebcomponentBundle } from './middlewares/webcomponent-bundle.middleware.js';
import { aiAssistantRouter } from './routes/ai-assistant.routes.js';
import { analyticsRouter } from './routes/analytics.routes.js';
import { apiKeyRouter } from './routes/api-key.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { broadcastRouter } from './routes/broadcast.routes.js';
import { configRouter } from './routes/global-config.routes.js';
import { livekitWebhookRouter } from './routes/livekit.routes.js';
import { internalMeetingRouter, meetingRouter } from './routes/meeting.routes.js';
import { internalRecordingRouter, recordingRouter } from './routes/recording.routes.js';
import { internalRoomRouter, roomRouter } from './routes/room.routes.js';
import { internalUserRouter, userRouter } from './routes/user.routes.js';
import { webhookRouter } from './routes/webhook.routes.js';
import { ChatSaverService } from './services/chat-saver.service.js';
import { LoggerService } from './services/logger.service.js';
import { WebSocketService } from './services/websocket.service.js';
import { getBasePath, getHtmlWithBasePath, getOpenApiHtmlWithBasePath } from './utils/html-dynamic-base-path.utils.js';
import {
	frontendDirectoryPath,
	frontendHtmlPath,
	internalApiHtmlFilePath,
	publicApiHtmlFilePath,
	webcomponentEsmBundlePath,
	webcomponentLoaderPath
} from './utils/path.utils.js';
import { WEBCOMPONENT_BUNDLE_ALLOW_ORIGIN } from './utils/webcomponent-bundle.utils.js';

/** What an edition that extends this backend can add to the app it starts. */
interface MeetServerExtensions {
	/** Adds the API routes of the edition to the router that holds CE's, after them and before the catch-all routes. */
	extendApi?: (appRouter: Router) => void;
}

const createApp = ({ extendApi }: MeetServerExtensions = {}) => {
	const app: Express = express();
	const basePath = getBasePath();

	// Compress responses. Also shrinks API JSON, the served HTML and the SPA's static chunks.
	// Already-compressed payloads (e.g. recording zip downloads, application/zip) are skipped automatically.
	app.use(compression());

	// Enable CORS support
	if (MEET_ENV.SERVER_CORS_ORIGIN) {
		app.use(
			cors({
				origin: MEET_ENV.SERVER_CORS_ORIGIN,
				credentials: true,
				exposedHeaders: ['RateLimit', 'Content-Disposition']
			})
		);
	}

	// Configure trust proxy based on deployment topology
	// This is important for rate limiting and getting the real client IP
	// Can be: true, false, a number (hops), or a custom function/string
	const trustProxyValue = MEET_ENV.SERVER_TRUST_PROXY;
	const parsedTrustProxy = /^\d+$/.test(trustProxyValue)
		? parseInt(trustProxyValue, 10)
		: trustProxyValue === 'true'
			? true
			: trustProxyValue === 'false'
				? false
				: trustProxyValue;
	app.set('trust proxy', parsedTrustProxy);

	app.use(express.json({ limit: INTERNAL_CONFIG.REQUEST_BODY_LIMIT }));
	app.use(cookieParser());

	// CRITICAL: Initialize request context FIRST
	// This middleware creates an isolated AsyncLocalStorage context for each request
	// Must be registered before any middleware that uses RequestSessionService
	app.use(initRequestContext);

	// Middleware to set base URL for each request
	// Only if BASE_URL is not set
	if (!MEET_ENV.BASE_URL) {
		app.use(setBaseUrlFromRequest);
	}

	// Create a router for all app routes (to be mounted under base path)
	const appRouter: Router = express.Router();

	// Public API routes
	// Public, unauthenticated docs page: cheap single HTML response, so a generous per-IP ceiling
	// protects against trivial flooding without affecting legitimate use.
	appRouter.use(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/docs`, staticAssetLimiter, (_req: Request, res: Response) =>
		res.type('html').send(getOpenApiHtmlWithBasePath(publicApiHtmlFilePath, INTERNAL_CONFIG.API_BASE_PATH_V1))
	);
	appRouter.use(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/users`, userRouter);
	appRouter.use(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms`, roomRouter);
	appRouter.use(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings`, meetingRouter);
	appRouter.use(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings`, recordingRouter);
	appRouter.use(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/broadcasts`, broadcastRouter);
	appRouter.use(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/webhooks`, webhookRouter);

	// Internal API routes
	if (process.env.NODE_ENV === 'development') {
		// Serve internal API docs only in development mode
		appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/docs`, (_req: Request, res: Response) =>
			res
				.type('html')
				.send(getOpenApiHtmlWithBasePath(internalApiHtmlFilePath, INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1))
		);
	}

	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/auth`, authRouter);
	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/api-keys`, apiKeyRouter);
	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/users`, internalUserRouter);
	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/rooms`, internalRoomRouter);
	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/meetings`, internalMeetingRouter);
	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/recordings`, internalRecordingRouter);
	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config`, configRouter);
	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/analytics`, analyticsRouter);
	appRouter.use(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/ai`, aiAssistantRouter);

	appRouter.use('/health', (_req: Request, res: Response) => res.status(200).send('OK'));
	appRouter.get('/info', withAuth(apiKeyValidator), getInfo);

	extendApi?.(appRouter);

	appRouter.get('/v1/openvidu-meet.js', staticAssetLimiter, serveWebcomponentBundle(webcomponentLoaderPath));
	appRouter.get(
		'/v1/openvidu-meet.esm.js',
		staticAssetLimiter,
		serveWebcomponentBundle(webcomponentEsmBundlePath, WEBCOMPONENT_BUNDLE_ALLOW_ORIGIN)
	);
	appRouter.use(serveFrontendFiles(frontendDirectoryPath));
	// Serve OpenVidu Meet index.html file for all non-API routes (with dynamic base path injection)
	appRouter.get(/^(?!.*\/(api|internal-api)\/).*$/, (_req: Request, res: Response) => {
		res.type('html').send(getHtmlWithBasePath(frontendHtmlPath));
	});
	// Catch all other routes and return 404
	appRouter.use((_req: Request, res: Response) =>
		res.status(404).json({ error: 'Path Not Found', message: 'API path not implemented' })
	);

	// LiveKit Webhook route - mounted directly on app (not under base path)
	// This allows webhooks to always be received at /livekit/webhook regardless of base path configuration
	app.use('/livekit/webhook', livekitWebhookRouter);

	// Mount all routes under the configured base path
	app.use(basePath, appRouter);

	// Global catch-all error handler. MUST be registered last, after every route, so any
	// error not handled by a controller's handleError() is still logged through Winston
	// instead of falling through to Express's silent default handler.
	app.use(globalErrorHandler);

	return app;
};

const startServer = (app: Express) => {
	const basePath = getBasePath();
	const basePathDisplay = basePath === '/' ? '' : basePath.slice(0, -1);

	const server = app.listen(MEET_ENV.SERVER_PORT, () => {
		console.log(' ');
		console.log('---------------------------------------------------------');
		console.log(' ');
		console.log(`OpenVidu Meet ${MEET_ENV.EDITION} is listening on port`, chalk.cyanBright(MEET_ENV.SERVER_PORT));

		if (basePath !== '/') {
			console.log('Base Path:', chalk.cyanBright(basePath));
		}

		console.log(
			'REST API Docs: ',
			chalk.cyanBright(
				`http://localhost:${MEET_ENV.SERVER_PORT}${basePathDisplay}${INTERNAL_CONFIG.API_BASE_PATH_V1}/docs`
			)
		);
		logEnvVars();
	});

	server.on('error', (error: Error) => {
		console.error('Server failed to start:', error);
		process.exit(1);
	});

	void container.get(WebSocketService).attach(server, webSocketHandshakeGuard(app));
};

/**
 * Registers process-level handlers for otherwise-uncaught failures.
 *
 * Without these, an unhandled rejection or a thrown error outside any request context
 * (schedulers, webhook listeners, event handlers) is either swallowed or crashes the
 * process with no Winston trace. We log them with their stack for post-mortem analysis;
 * an uncaught exception leaves the process in an undefined state, so we exit afterwards
 * and let the orchestrator restart it.
 */
const registerProcessErrorHandlers = () => {
	const logger = container.get(LoggerService);

	process.on('unhandledRejection', (reason) => {
		logger.error('Unhandled promise rejection', reason);
	});

	process.on('uncaughtException', (error) => {
		logger.error('Uncaught exception, shutting down', error);
		process.exit(1);
	});
};

/**
 * On SIGTERM or SIGINT the replica leaves the meetings whose chat it saves before exiting, so that LiveKit
 * reports each departure at once and another replica takes them over.
 */
const registerShutdownHandlers = () => {
	const shutdown = async () => {
		const timeout = new Promise((resolve) => setTimeout(resolve, ms(INTERNAL_CONFIG.CHAT_SAVER_SHUTDOWN_TIMEOUT)));
		await Promise.race([container.get(ChatSaverService).leaveAll(), timeout]);
		process.exit(0);
	};

	process.once('SIGTERM', () => void shutdown());
	process.once('SIGINT', () => void shutdown());
};

/**
 * Determines if the current module is the main entry point of the application.
 * @returns {boolean} True if this module is the main entry point, false otherwise.
 */
const isMainModule = (): boolean => {
	const importMetaUrl = import.meta.url;
	let processArgv1 = process.argv[1];

	if (process.platform === 'win32') {
		processArgv1 = processArgv1.replace(/\\/g, '/');
		processArgv1 = `file:///${processArgv1}`;
	} else {
		processArgv1 = `file://${processArgv1}`;
	}

	return importMetaUrl === processArgv1;
};

/**
 * Starts the server. An edition that extends this backend passes the function that registers its own
 * services, which calls `registerDependencies()` before rebinding or adding to the container, and the
 * extensions it makes to the app.
 */
const startMeetServer = async (
	registerServices: () => void = registerDependencies,
	extensions: MeetServerExtensions = {}
) => {
	checkModuleEnabled();
	registerServices();
	registerProcessErrorHandlers();
	registerShutdownHandlers();
	const app = createApp(extensions);
	await initializeEagerServices();
	startServer(app);
};

if (isMainModule()) {
	await startMeetServer();
}

export { createApp, registerDependencies, startMeetServer };
export type { MeetServerExtensions };
