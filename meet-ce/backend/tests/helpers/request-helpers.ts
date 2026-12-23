import { afterAll, expect, jest } from '@jest/globals';
import {
	MeetAppearanceConfig,
	MeetAssistantCapabilityName,
	MeetParticipantHandOptions,
	MeetParticipantModerationAction,
	MeetBroadcastStartOptions,
	MeetParticipantMuteOptions,
	MeetParticipantReactionOptions,
	MeetPermissionsInput,
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingInfo,
	MeetRecordingStatus,
	MeetRoom,
	MeetRoomAccessConfig,
	MeetRoomConfigOptions,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings,
	MeetRoomExtraField,
	MeetRoomField,
	MeetRoomMemberOptions,
	MeetRoomMemberTokenOptions,
	MeetRoomOptions,
	MeetRoomRolesConfig,
	MeetRoomStatus,
	MeetUserOptions,
	MeetWebhook,
	MeetWebhookOptions,
	SecurityConfig
} from '@openvidu-meet/typings';
import { Express } from 'express';
import ms, { StringValue } from 'ms';
import request, { Response } from 'supertest';
import { container, initializeEagerServices } from '../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../src/config/internal-config.js';
import { MEET_ENV } from '../../src/environment.js';
import { GlobalConfigRepository } from '../../src/repositories/global-config.repository.js';
import { RoomRepository } from '../../src/repositories/room.repository.js';
import { createApp, registerDependencies, type MeetServerExtensions } from '../../src/server.js';
import { ApiKeyService } from '../../src/services/api-key.service.js';
import { GlobalConfigService } from '../../src/services/global-config.service.js';
import { MeetingDurationLimitService } from '../../src/services/meeting-duration-limit.service.js';
import { RecordingService } from '../../src/services/recording.service.js';
import { RedisService } from '../../src/services/redis.service.js';
import { RoomScheduledTasksService } from '../../src/services/room-scheduled-tasks.service.js';
import { TaskSchedulerService } from '../../src/services/task-scheduler.service.js';
import { MongoDBService } from '../../src/services/storage/mongodb.service.js';
import { getBasePath } from '../../src/utils/html-dynamic-base-path.utils.js';
import {
	waitForAllRecordingsToStop,
	waitForAllRoomsToDelete,
	waitForMeetingToEnd,
	waitForRecordingStatus,
	waitForRecordingToStop
} from './wait-helpers.js';

/**
 * Constructs the full API path by prepending the base path.
 * Handles trailing/leading slashes to avoid double slashes.
 */
export const getFullPath = (apiPath: string): string => {
	const basePath = getBasePath();

	// Remove trailing slash from base path if apiPath starts with /
	if (basePath.endsWith('/') && apiPath.startsWith('/')) {
		return basePath.slice(0, -1) + apiPath;
	}

	return basePath + apiPath;
};

let app: Express;

export const sleep = (time: StringValue) => {
	return new Promise((resolve) => setTimeout(resolve, ms(time)));
};

/**
 * Runs `action` with the clock one second ahead. A token carries the millisecond it was issued at and a change
 * invalidates the tokens issued strictly before its own timestamp, so a change made through this helper
 * is later than every token issued before the call.
 */
export const withClockAhead = async <T>(action: () => Promise<T>): Promise<T> => {
	const realNow = Date.now;
	const spy = jest.spyOn(Date, 'now').mockImplementation(() => realNow() + 1000);

	try {
		return await action();
	} finally {
		spy.mockRestore();
	}
};

/** What a test server runs besides CE's defaults: an edition's services and API routes. */
export interface TestServerOptions extends MeetServerExtensions {
	registerServices?: () => void;
}

export const startTestServer = async ({
	registerServices = registerDependencies,
	extendApi
}: TestServerOptions = {}): Promise<Express> => {
	if (app) {
		return app;
	}

	registerServices();
	app = createApp({ extendApi });

	// Every cron task runs once as soon as it is scheduled, without anyone waiting for it. A test that stages
	// rooms or recordings right after the server starts would race with that pass, so the server is not handed
	// over until it has finished.
	const taskScheduler = container.get(TaskSchedulerService);
	const runCronTask = taskScheduler['runCronTask'].bind(taskScheduler);
	const bootPasses: Promise<void>[] = [];
	taskScheduler['runCronTask'] = (...args) => {
		const pass = runCronTask(...args);
		bootPasses.push(pass);
		return pass;
	};
	await initializeEagerServices();
	await Promise.all(bootPasses);
	taskScheduler['runCronTask'] = runCronTask;
	return app;
};

// Every test file runs in the same process and starts its own server. Without this, each one leaves
// its Mongo pool and its Redis client behind and the run starves on the last files.
afterAll(async () => {
	if (!app) {
		return;
	}

	container.get(RedisService).cleanup();
	await container.get(MongoDBService).disconnect();
});

// API KEY HELPERS

export const generateApiKey = async (): Promise<string> => {
	checkAppIsRunning();

	const { accessToken } = await loginRootAdmin();
	const response = await request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/api-keys`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken)
		.send();
	expect(response.status).toBe(201);
	expect(response.body).toHaveProperty('key');
	return response.body.key;
};

export const getApiKeys = async () => {
	checkAppIsRunning();

	const { accessToken } = await loginRootAdmin();
	const response = await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/api-keys`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken)
		.send();
	return response;
};

export const deleteApiKeys = async () => {
	checkAppIsRunning();

	const { accessToken } = await loginRootAdmin();
	const response = await request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/api-keys`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken)
		.send();
	return response;
};

export const restoreDefaultApiKeys = async () => {
	const apiKeyService = container.get(ApiKeyService);

	// Check if there are existing API keys and delete them
	const existingKeys = await apiKeyService.getApiKeys();

	if (existingKeys.length > 0) {
		await apiKeyService.deleteApiKeys();
	}

	await apiKeyService.initializeApiKey();
};

// GLOBAL CONFIG HELPERS

export const getRoomsAppearanceConfig = async () => {
	checkAppIsRunning();

	const response = await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config/rooms/appearance`))
		.send();
	return response;
};

export const updateRoomsAppearanceConfig = async (config: { appearance: MeetAppearanceConfig }) => {
	checkAppIsRunning();

	const { accessToken } = await loginRootAdmin();
	const response = await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config/rooms/appearance`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken)
		.send(config);
	return response;
};

export const createWebhook = async (options: MeetWebhookOptions) => {
	checkAppIsRunning();

	const response = await request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/webhooks`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send(options);
	return response;
};

export const getWebhooks = async () => {
	checkAppIsRunning();

	const response = await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/webhooks`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send();
	return response;
};

export const deleteAllWebhooks = async () => {
	checkAppIsRunning();

	const response = await getWebhooks();
	const { webhooks } = response.body as { webhooks: MeetWebhook[] };

	await Promise.all(
		webhooks.map((webhook) =>
			request(app)
				.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/webhooks/${webhook.webhookId}`))
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send()
		)
	);
};

export const getSecurityConfig = async (accessToken?: string) => {
	checkAppIsRunning();

	const token = accessToken ?? (await loginRootAdmin()).accessToken;
	const response = await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config/security`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, token)
		.send();
	return response;
};

export const getSecurityConfigAnonymously = async () => {
	checkAppIsRunning();

	const response = await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config/security`))
		.send();
	return response;
};

export const updateSecurityConfig = async (config: SecurityConfig) => {
	checkAppIsRunning();

	const { accessToken } = await loginRootAdmin();
	const response = await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config/security`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken)
		.send(config);
	return response;
};

export const getCaptionsConfig = async () => {
	checkAppIsRunning();

	const response = await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/config/captions`))
		.send();
	return response;
};

export const restoreDefaultGlobalConfig = async () => {
	const configService = container.get(GlobalConfigService);
	const defaultGlobalConfig = configService['getDefaultConfig']();
	const configRepository = container.get(GlobalConfigRepository);
	await configRepository.replace(defaultGlobalConfig);
};

// AUTH HELPERS

export const loginReq = async (body: { userId: string; password: string }) => {
	checkAppIsRunning();

	return await request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/auth/login`))
		.send(body);
};

/**
 * Logs in a user and returns the access and refresh (if available) tokens in the format "Bearer <token>"
 */
export const loginUser = async (
	userId: string,
	password: string
): Promise<{ accessToken: string; refreshToken?: string }> => {
	const response = await loginReq({ userId, password });
	expect(response.status).toBe(200);
	expect(response.body).toHaveProperty('accessToken');
	const accessToken = `Bearer ${response.body.accessToken}`;
	const refreshToken = response.body.refreshToken ? `Bearer ${response.body.refreshToken}` : undefined;
	return { accessToken, refreshToken };
};

/**
 * Logs in the root admin user and returns the access an refresh tokens in the format "Bearer <token>"
 */
export const loginRootAdmin = async (): Promise<{ accessToken: string; refreshToken: string }> => {
	const { accessToken, refreshToken } = await loginUser(MEET_ENV.INITIAL_ADMIN_USER, MEET_ENV.INITIAL_ADMIN_PASSWORD);
	return { accessToken, refreshToken: refreshToken! };
};

export const refreshTokenReq = async (refreshToken: string) => {
	checkAppIsRunning();

	return await request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/auth/refresh`))
		.set(INTERNAL_CONFIG.REFRESH_TOKEN_HEADER, refreshToken);
};

// USER HELPERS

export const createUser = async (options: MeetUserOptions) => {
	checkAppIsRunning();

	return await request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/users`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send(options);
};

export const getUsers = async (query: Record<string, unknown> = {}) => {
	checkAppIsRunning();

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/users`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.query(query);
};

export const getUser = async (userId: string) => {
	checkAppIsRunning();

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/users/${userId}`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send();
};

export const getMe = async (accessToken: string) => {
	checkAppIsRunning();

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/users/me`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken)
		.send();
};

export const changePasswordReq = async (
	body: { currentPassword: string; newPassword: string },
	accessToken: string
) => {
	checkAppIsRunning();

	return await request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/users/change-password`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken)
		.send(body);
};

/**
 * Changes the password for the authenticated user and
 * returns the new access and refresh tokens in the format "Bearer <token>".
 */
export const changePassword = async (
	currentPassword: string,
	newPassword: string,
	accessToken: string
): Promise<{ accessToken: string; refreshToken: string }> => {
	const response = await changePasswordReq({ currentPassword, newPassword }, accessToken);
	expect(response.status).toBe(200);

	return {
		accessToken: `Bearer ${response.body.accessToken}`,
		refreshToken: `Bearer ${response.body.refreshToken}`
	};
};

export const resetUserPassword = async (userId: string, newPassword: string, accessToken?: string) => {
	checkAppIsRunning();

	const { accessToken: rootAdminAccessToken } = await loginRootAdmin();
	return await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/users/${userId}/password`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken ?? rootAdminAccessToken)
		.send({ newPassword });
};

export const updateUserRole = async (userId: string, role: string, accessToken?: string) => {
	checkAppIsRunning();

	const { accessToken: rootAdminAccessToken } = await loginRootAdmin();
	return await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/users/${userId}/role`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken ?? rootAdminAccessToken)
		.send({ role });
};

export const deleteUser = async (userId: string, accessToken?: string) => {
	checkAppIsRunning();

	const { accessToken: rootAdminAccessToken } = await loginRootAdmin();
	return await request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/users/${userId}`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken ?? rootAdminAccessToken)
		.send();
};

export const bulkDeleteUsers = async (userIds: string[], accessToken?: string) => {
	checkAppIsRunning();

	const { accessToken: rootAdminAccessToken } = await loginRootAdmin();
	return await request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/users`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken ?? rootAdminAccessToken)
		.query({ userIds: userIds.join(',') });
};

export const deleteAllUsers = async () => {
	checkAppIsRunning();

	let nextPageToken: string | undefined;

	do {
		const response = await getUsers({ fields: 'userId', maxItems: 100, nextPageToken });
		expect(response.status).toBe(200);

		nextPageToken = response.body.pagination?.nextPageToken ?? undefined;
		const userIds = response.body.users
			.map((user: { userId: string }) => user.userId)
			.filter((userId: string) => userId !== MEET_ENV.INITIAL_ADMIN_USER);

		if (userIds.length === 0) {
			break;
		}

		await bulkDeleteUsers(userIds);
	} while (nextPageToken);
};

// ROOM HELPERS

/**
 * Creates a room with the specified options and optional headers for response customization.
 *
 * @param options - Room creation options (roomName, config, etc.)
 * @param accessToken - Optional access token for authentication (uses API key if not provided)
 * @param headers - Optional headers object supporting:
 *                  - xFields: Comma-separated list of fields to include (e.g., 'roomId,roomName')
 *                  - xExtraFields: Comma-separated list of extra fields to include (e.g., 'config')
 * @returns A Promise that resolves to the created MeetRoom
 * @example
 * ```
 * // Create room with default collapsed config
 * const room = await createRoom({ roomName: 'Test' });
 *
 * // Create room with specific fields only
 * const room = await createRoom({ roomName: 'Test' }, undefined, { xFields: 'roomId,roomName' });
 *
 * // Create room with extra fields included
 * const room = await createRoom({ roomName: 'Test' }, undefined, { xExtraFields: 'config' });
 * ```
 */
// Permission objects on the wire carry the current keys PLUS the deprecated `can*` spellings, so a
// wire object never compares 1:1 against token metadata or stored documents (both current-keys
// only): compare through wirePermissions()/pickPermissionKeys() from assertion-helpers, or assert
// individual keys. The dual wire itself is covered by permission-naming.test.ts.
export const createRoom = async (
	options: MeetRoomOptions = {},
	accessToken?: string,
	headers?: { xFields?: string; xExtraFields?: string }
): Promise<MeetRoom> => {
	checkAppIsRunning();

	const req = request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms`))
		.send(options)
		.expect(201);

	if (accessToken) {
		req.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken);
	} else {
		req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
	}

	// Add optional headers for response customization
	if (headers?.xFields) {
		req.set('x-fields', headers.xFields);
	}

	if (headers?.xExtraFields) {
		req.set('x-extrafields', headers.xExtraFields);
	}

	const response = await req;
	return response.body;
};

export const getRooms = async (
	query: Record<string, unknown> = {},
	headers?: { xFields?: string; xExtraFields?: string },
	accessToken?: string
) => {
	checkAppIsRunning();

	const req = request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms`))
		.query(query);

	if (accessToken) {
		req.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken);
	} else {
		req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
	}

	if (headers?.xFields) {
		req.set('x-fields', headers.xFields);
	}

	if (headers?.xExtraFields) {
		req.set('x-extrafields', headers.xExtraFields);
	}

	return await req;
};

/**
 * Retrieves information about a specific room from the API.
 *
 * @param roomId - The unique identifier of the room to retrieve
 * @param fields - Optional fields to filter in the response
 * @param extraFields - Optional extraFields parameter to include additional data (e.g., 'config')
 * @param roomMemberToken - Optional room member token for authentication
 * @returns A Promise that resolves to the room data
 * @throws Error if the app instance is not defined
 */
export const getRoom = async (
	roomId: string,
	fields?: string,
	extraFields?: string,
	roomMemberToken?: string,
	headers?: { xFields?: string; xExtraFields?: string }
) => {
	checkAppIsRunning();

	const queryParams: Record<string, string> = {};

	if (fields) queryParams.fields = fields;

	if (extraFields) queryParams.extraFields = extraFields;

	const req = request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}`))
		.query(queryParams);

	if (roomMemberToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
	} else {
		req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
	}

	if (headers?.xFields) {
		req.set('x-fields', headers.xFields);
	}

	if (headers?.xExtraFields) {
		req.set('x-extrafields', headers.xExtraFields);
	}

	return await req;
};

export const getRoomConfig = async (roomId: string): Promise<Response> => {
	checkAppIsRunning();

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/config`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send();
};

export const updateRoomConfig = async (roomId: string, config: MeetRoomConfigOptions) => {
	checkAppIsRunning();

	return await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/config`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send({ config });
};

export const updateRoomStatus = async (
	roomId: string,
	status: MeetRoomStatus,
	headers?: { xFields?: string; xExtraFields?: string }
) => {
	checkAppIsRunning();

	const req = request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/status`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);

	if (headers?.xFields) {
		req.set('x-fields', headers.xFields);
	}

	if (headers?.xExtraFields) {
		req.set('x-extrafields', headers.xExtraFields);
	}

	return await req.send({ status });
};

// Wire-level roles type: each role's permissions may use the current or the deprecated (`can*`)
// spellings. Removed in 3.12.0.
export type RoomRolesWireConfig =
	| MeetRoomRolesConfig
	| {
			moderator?: { permissions: MeetPermissionsInput };
			speaker?: { permissions: MeetPermissionsInput };
	  };

export const updateRoomRoles = async (roomId: string, rolesConfig: RoomRolesWireConfig) => {
	checkAppIsRunning();

	return await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/roles`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send({ roles: rolesConfig });
};

export const updateRoomAccessConfig = async (roomId: string, accessConfig: MeetRoomAccessConfig) => {
	checkAppIsRunning();

	return await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/access`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send({ access: accessConfig });
};

export const deleteRoom = async (
	roomId: string,
	query: Record<string, unknown> = {},
	headers?: { xFields?: string; xExtraFields?: string }
) => {
	checkAppIsRunning();

	const req = request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.query(query);

	if (headers?.xFields) {
		req.set('x-fields', headers.xFields);
	}

	if (headers?.xExtraFields) {
		req.set('x-extrafields', headers.xExtraFields);
	}

	return await req;
};

export const bulkDeleteRooms = async (
	roomIds: string[],
	withMeeting?: string,
	withRecordings?: string,
	fields?: MeetRoomField[],
	extraFields?: MeetRoomExtraField[],
	headers?: { xFields?: string; xExtraFields?: string }
) => {
	checkAppIsRunning();

	const query: Record<string, string | boolean | undefined> = {
		roomIds: roomIds.join(','),
		withMeeting,
		withRecordings
	};

	if (fields) {
		query.fields = fields.join(',');
	}

	if (extraFields) {
		query.extraFields = extraFields.join(',');
	}

	const req = request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.query(query);

	if (headers?.xFields) {
		req.set('x-fields', headers.xFields);
	}

	if (headers?.xExtraFields) {
		req.set('x-extrafields', headers.xExtraFields);
	}

	return await req;
};

export const deleteAllRooms = async () => {
	checkAppIsRunning();

	let nextPageToken: string | undefined;
	const roomIdsToDelete: string[] = [];

	do {
		const response = await getRooms({ fields: 'roomId', maxItems: 100, nextPageToken });
		expect(response.status).toBe(200);

		nextPageToken = response.body.pagination?.nextPageToken ?? undefined;
		const roomIds = response.body.rooms.map((room: { roomId: string }) => room.roomId);

		if (roomIds.length === 0) {
			break;
		}

		roomIdsToDelete.push(...roomIds);

		await bulkDeleteRooms(
			roomIds,
			MeetRoomDeletionPolicyWithMeeting.FORCE,
			MeetRoomDeletionPolicyWithRecordings.FORCE
		);
	} while (nextPageToken);

	await waitForAllRoomsToDelete(roomIdsToDelete);
};

/**
 * Runs the expired rooms garbage collector.
 *
 * This function retrieves the RoomScheduledTasksService from the dependency injection container
 * and calls its deleteExpiredRooms method to clean up expired rooms.
 * It then waits for 1 second before completing.
 */
export const runExpiredRoomsGC = async () => {
	checkAppIsRunning();

	// Capture expired rooms without active meetings — these are synchronously deleted by the GC,
	// which in turn causes LiveKit to emit room_finished webhooks that the backend must process.
	const roomRepository = container.get(RoomRepository);
	const { rooms: expiredRooms } = await roomRepository.findExpiredRooms();
	const expiredRoomIdsToWait = expiredRooms
		.filter((r) => r.status !== MeetRoomStatus.ACTIVE_MEETING)
		.map((r) => r.roomId);

	const roomTaskScheduler = container.get(RoomScheduledTasksService);
	await roomTaskScheduler['deleteExpiredRooms']();

	// Wait until the deleted rooms are confirmed gone (404) or no longer active in the Meet API.
	await waitForAllRoomsToDelete(expiredRoomIdsToWait);
};

/**
 * Runs the inconsistent rooms garbage collector.
 *
 * This function retrieves the RoomScheduledTasksService from the dependency injection container
 * and calls its validateRoomsStatusGC method to clean up inconsistent rooms.
 */
export const executeRoomStatusValidationGC = async () => {
	checkAppIsRunning();

	const roomTaskScheduler = container.get(RoomScheduledTasksService);
	await roomTaskScheduler['validateRoomsStatusGC']();
};

export const executeDurationLimitTimersGC = async () => {
	checkAppIsRunning();

	const meetingDurationLimitService = container.get(MeetingDurationLimitService);
	await meetingDurationLimitService['reconcileDurationLimitTimersGC']();
};

// ROOM MEMBER HELPERS

export const createRoomMember = async (
	roomId: string,
	memberOptions: MeetRoomMemberOptions,
	// 'effectivePermissions' is an extra field (excluded by default); request it by default so tests can assert on it
	extraFields = 'effectivePermissions'
) => {
	checkAppIsRunning();

	const req = request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/members`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);

	if (extraFields) {
		req.set('x-extrafields', extraFields);
	}

	return await req.send(memberOptions);
};

export const getRoomMembers = async (roomId: string, query: Record<string, unknown> = {}) => {
	checkAppIsRunning();

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/members`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.query(query);
};

export const getRoomMember = async (
	roomId: string,
	memberId: string,
	// 'effectivePermissions' is an extra field (excluded by default); request it by default so tests can assert on it
	extraFields = 'effectivePermissions'
) => {
	checkAppIsRunning();

	const queryParams: Record<string, string> = {};

	if (extraFields) {
		queryParams.extraFields = extraFields;
	}

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/members/${memberId}`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.query(queryParams);
};

export const updateRoomMember = async (
	roomId: string,
	memberId: string,
	updates: Record<string, unknown>,
	// 'effectivePermissions' is an extra field (excluded by default); request it by default so tests can assert on it
	extraFields = 'effectivePermissions'
) => {
	checkAppIsRunning();

	const req = request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/members/${memberId}`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);

	if (extraFields) {
		req.set('x-extrafields', extraFields);
	}

	return await req.send(updates);
};

export const deleteRoomMember = async (roomId: string, memberId: string) => {
	checkAppIsRunning();

	return await request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/members/${memberId}`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send();
};

export const bulkDeleteRoomMembers = async (roomId: string, memberIds: string[]) => {
	checkAppIsRunning();

	return await request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/members`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.query({ memberIds: memberIds.join(',') });
};

export const generateRoomMemberTokenRequest = async (
	roomId: string,
	tokenOptions: MeetRoomMemberTokenOptions,
	accessToken?: string,
	previousToken?: string
) => {
	checkAppIsRunning();

	const req = request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/rooms/${roomId}/members/token`))
		.send(tokenOptions);

	if (accessToken) {
		req.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken);
	}

	if (previousToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, previousToken);
	}

	return await req;
};

/**
 * Generates a room member token for a room and returns the JWT token in the format "Bearer <token>"
 */
export const generateRoomMemberToken = async (
	roomId: string,
	tokenOptions: MeetRoomMemberTokenOptions,
	accessToken?: string,
	previousToken?: string
): Promise<string> => {
	const response = await generateRoomMemberTokenRequest(roomId, tokenOptions, accessToken, previousToken);
	expect(response.status).toBe(200);

	expect(response.body).toHaveProperty('token');
	return `Bearer ${response.body.token}`;
};

export const regenerateRoomMemberAccessUrl = async (roomId: string, memberId: string, accessToken: string) => {
	checkAppIsRunning();

	return await request(app)
		.post(
			getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/rooms/${roomId}/members/${memberId}/access-url`)
		)
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken);
};

export const refreshRoomMemberTokenRequest = async (roomId: string, previousToken: string) => {
	checkAppIsRunning();

	return await request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/rooms/${roomId}/members/token/refresh`))
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, previousToken)
		.send({});
};

// MEETING HELPERS

export const createAssistant = (
	token: string,
	body = { capabilities: [{ name: MeetAssistantCapabilityName.LIVE_CAPTIONS }] }
): Promise<Response> =>
	request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/ai/assistants`))
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token)
		.send(body);

/** DELETE /ai/assistants/:id with a room member token */
export const cancelAssistant = (assistantId: string, token: string): Promise<Response> =>
	request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/ai/assistants/${assistantId}`))
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token);

export const updateParticipant = async (
	roomId: string,
	participantIdentity: string,
	action: MeetParticipantModerationAction,
	roomMemberToken: string
) => {
	checkAppIsRunning();

	const response = await request(app)
		.put(
			getFullPath(
				`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/participants/${participantIdentity}/role`
			)
		)
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		.send({ action });
	return response;
};

export const muteParticipantMedia = async (
	roomId: string,
	participantIdentity: string,
	media: MeetParticipantMuteOptions,
	roomMemberToken: string
) => {
	checkAppIsRunning();

	const response = await request(app)
		.put(
			getFullPath(
				`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/participants/${participantIdentity}/media`
			)
		)
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		.send(media);
	return response;
};

export const muteAllParticipantsMedia = async (
	roomId: string,
	media: MeetParticipantMuteOptions,
	roomMemberToken: string
) => {
	checkAppIsRunning();

	const response = await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/participants/media`))
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		.send(media);
	return response;
};

export const updateParticipantHand = async (
	roomId: string,
	participantIdentity: string,
	hand: MeetParticipantHandOptions,
	roomMemberToken: string
) => {
	checkAppIsRunning();

	const response = await request(app)
		.put(
			getFullPath(
				`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/participants/${participantIdentity}/hand`
			)
		)
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		.send(hand);
	return response;
};

export const lowerAllHands = async (roomId: string, hand: MeetParticipantHandOptions, roomMemberToken: string) => {
	checkAppIsRunning();

	const response = await request(app)
		.put(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/participants/hand`))
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		.send(hand);
	return response;
};

export const sendParticipantReaction = async (
	roomId: string,
	reaction: MeetParticipantReactionOptions,
	roomMemberToken?: string
) => {
	checkAppIsRunning();

	const req = request(app).post(
		getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/meetings/${roomId}/reactions`)
	);

	if (roomMemberToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
	}

	return await req.send(reaction);
};

/** Sends a chat system message to the meeting of a room, with the API key unless told to use another credential. */
export const sendChatSystemMessage = async (
	roomId: string,
	body: unknown,
	credential: 'apiKey' | 'none' | { roomMemberToken: string } = 'apiKey'
) => {
	checkAppIsRunning();

	const req = request(app).post(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/chat/messages`));

	if (credential === 'apiKey') {
		req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
	} else if (credential !== 'none') {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, credential.roomMemberToken);
	}

	return await req.send(body as object);
};

/** Reads a page of the chat messages saved in the meeting of a room with the given room member token. */
export const listChatMessages = async (
	roomId: string,
	roomMemberToken?: string,
	query: Record<string, unknown> = {}
) => {
	checkAppIsRunning();

	const req = request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/meetings/${roomId}/chat/messages`))
		.query(query);

	if (roomMemberToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
	}

	return await req;
};

/** Reads a page of the files of the chat messages saved in the meeting of a room with the given room member token. */
export const listChatFiles = async (roomId: string, roomMemberToken?: string, query: Record<string, unknown> = {}) => {
	checkAppIsRunning();

	const req = request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/meetings/${roomId}/chat/files`))
		.query(query);

	if (roomMemberToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
	}

	return await req;
};

/** Reads the meeting of a room with the given room member token, or with the API key without one. */
export const getMeeting = async (
	roomId: string,
	roomMemberToken?: string,
	extraFields?: { query?: string; header?: string }
) => {
	checkAppIsRunning();

	const req = request(app).get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}`));

	if (roomMemberToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
	} else {
		req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
	}

	if (extraFields?.query) {
		req.query({ extraFields: extraFields.query });
	}

	if (extraFields?.header) {
		req.set('x-extrafields', extraFields.header);
	}

	return await req;
};

export const getMeetingParticipant = async (roomId: string, participantIdentity: string, roomMemberToken: string) => {
	checkAppIsRunning();

	const response = await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/participants/${participantIdentity}`))
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
	return response;
};

export const kickParticipant = async (roomId: string, participantIdentity: string, roomMemberToken: string) => {
	checkAppIsRunning();

	const response = await request(app)
		.delete(
			getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/participants/${participantIdentity}`)
		)
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		.send();
	return response;
};

export const endMeeting = async (roomId: string, roomMemberToken: string) => {
	checkAppIsRunning();

	const response = await request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}`))
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		.send();

	await waitForMeetingToEnd(roomId);
	return response;
};

// RECORDING HELPERS

export const startRecording = async (
	roomId: string,
	config?: {
		layout?: string;
		encoding?: MeetRecordingEncodingPreset | MeetRecordingEncodingOptions;
	},
	options?: {
		headers?: { xFields?: string };
		roomMemberToken?: string;
	}
) => {
	checkAppIsRunning();

	const body: {
		roomId: string;
		config?: {
			layout?: string;
			encoding?: MeetRecordingEncodingPreset | MeetRecordingEncodingOptions;
		};
	} = { roomId };

	if (config) {
		body.config = config;
	}

	const req = request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings`))
		.send(body);

	if (options?.roomMemberToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, options.roomMemberToken);
	} else {
		req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
	}

	if (options?.headers?.xFields) {
		req.set('x-fields', options.headers.xFields);
	}

	return await req;
};

/**
 * Starts a recording and, when accepted, waits until Meet reports it active: the API answers as
 * soon as LiveKit accepts the egress, the recording turns active (with its start date) once the
 * deployment processes the egress webhook, and a stop only produces a file once it is active.
 */
export const startRecordingAndWaitUntilActive = async (
	...args: Parameters<typeof startRecording>
): Promise<Response> => {
	const response = await startRecording(...args);

	if (response.status === 201) {
		await waitForRecordingStatus(response.body.recordingId, MeetRecordingStatus.ACTIVE);
	}

	return response;
};

export const stopRecording = async (
	recordingId: string,
	options?: {
		headers?: { xFields?: string };
	}
) => {
	checkAppIsRunning();

	const req = request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingId}/stop`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send();

	if (options?.headers?.xFields) {
		req.set('x-fields', options.headers.xFields);
	}

	const response = await req;
	await waitForRecordingToStop(recordingId);

	return response;
};

export const getAllRecordings = async (query: Record<string, unknown> = {}, headers?: { xFields?: string }) => {
	checkAppIsRunning();

	const req = request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.query(query);

	if (headers?.xFields) {
		req.set('x-fields', headers.xFields);
	}

	return await req;
};

export const getAllRecordingsFromRoom = async (roomMemberToken: string) => {
	checkAppIsRunning();

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings`))
		.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
};

export const downloadRecordings = async (
	recordingIds: string[],
	asBuffer = true,
	roomMemberToken?: string,
	accessToken?: string
): Promise<Response> => {
	checkAppIsRunning();

	const req = request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/download`))
		.query({ recordingIds: recordingIds.join(',') });

	if (roomMemberToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
	} else if (accessToken) {
		req.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken);
	} else {
		req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
	}

	if (asBuffer) {
		return await req.buffer().parse((res, cb) => {
			const data: Buffer[] = [];
			res.on('data', (chunk) => data.push(chunk));
			res.on('end', () => cb(null, Buffer.concat(data)));
		});
	}

	return await req;
};

export const getRecording = async (
	recordingId: string,
	options?: {
		fields?: string;
		headers?: { xFields?: string };
	}
) => {
	checkAppIsRunning();

	const queryParams: Record<string, string> = {};

	if (options?.fields) queryParams.fields = options.fields;

	const req = request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingId}`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.query(queryParams);

	if (options?.headers?.xFields) {
		req.set('x-fields', options.headers.xFields);
	}

	return await req;
};

export const getRecordingMedia = async (recordingId: string, range?: string) => {
	checkAppIsRunning();

	const req = request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingId}/media`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);

	if (range) {
		req.set('range', range);
	}

	return await req;
};

export const downloadRecordingMedia = async (recordingId: string, origin: string) => {
	checkAppIsRunning();

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingId}/download`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.set('Origin', origin);
};

export const getRecordingUrl = async (recordingId: string, privateAccess = false) => {
	checkAppIsRunning();

	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingId}/url`))
		.query({ privateAccess })
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
};

/**
 * Retrieves the access secret for a specific recording by parsing the recording URL.
 *
 * @param recordingId - The unique identifier of the recording
 * @param privateAccess - Whether to request a private access URL
 * @returns A Promise that resolves to the access secret string
 */
export const getRecordingAccessSecret = async (recordingId: string, privateAccess = false): Promise<string> => {
	const response = await getRecordingUrl(recordingId, privateAccess);
	expect(response.status).toBe(200);
	const recordingUrl = response.body.url;
	expect(recordingUrl).toBeDefined();

	// Parse the URL to extract the secret from the query parameters
	const parsedUrl = new URL(recordingUrl);
	const secret = parsedUrl.searchParams.get('recordingSecret');
	return secret!;
};

export const deleteRecording = async (recordingId: string) => {
	checkAppIsRunning();

	return await request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingId}`))
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
};

export const bulkDeleteRecordings = async (
	recordingIds: string[],
	roomMemberToken?: string,
	accessToken?: string
): Promise<Response> => {
	checkAppIsRunning();

	const req = request(app)
		.delete(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings`))
		.query({ recordingIds: recordingIds.join(',') });

	if (roomMemberToken) {
		req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);
	} else if (accessToken) {
		req.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken);
	} else {
		req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);
	}

	return await req;
};

export const stopAllRecordings = async () => {
	checkAppIsRunning();

	const response = await getAllRecordings();

	const recordingIds: string[] = response.body.recordings
		.filter((rec: MeetRecordingInfo) =>
			[MeetRecordingStatus.STARTING, MeetRecordingStatus.ACTIVE].includes(rec.status)
		)
		.map((recording: { recordingId: string }) => recording.recordingId);

	if (recordingIds.length === 0) {
		return;
	}

	console.log(`Stopping ${recordingIds.length} recordings...`, recordingIds);
	const tasks = recordingIds.map((recordingId: string) =>
		request(app)
			.post(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingId}/stop`))
			.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
			.send()
	);
	const results = await Promise.all(tasks);

	// Check responses
	results.forEach((response) => {
		expect(response.status).toBe(202);
	});
	await waitForAllRecordingsToStop(recordingIds);
};

export const deleteAllRecordings = async () => {
	checkAppIsRunning();

	let nextPageToken: string | undefined;

	do {
		const response = await getAllRecordings({
			fields: 'recordingId',
			maxItems: 100,
			nextPageToken
		});
		expect(response.status).toBe(200);

		nextPageToken = response.body.pagination?.nextPageToken ?? undefined;
		const recordingIds = response.body.recordings.map(
			(recording: { recordingId: string }) => recording.recordingId
		);

		if (recordingIds.length === 0) {
			break;
		}

		await bulkDeleteRecordings(recordingIds);
	} while (nextPageToken);
};

export const runReleaseActiveRecordingLock = async (roomId: string) => {
	checkAppIsRunning();

	const recordingService = container.get(RecordingService);
	await recordingService.releaseRecordingLockIfNoEgress(roomId);
};

// ANALYTICS HELPERS

export const getAnalytics = async () => {
	checkAppIsRunning();

	const { accessToken } = await loginRootAdmin();
	const response = await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/analytics`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, accessToken)
		.send();

	return response;
};

// LIST SUMMARY HELPERS

export const getListSummary = async (resource: 'rooms' | 'recordings' | 'users', accessToken?: string) => {
	checkAppIsRunning();

	const token = accessToken ?? (await loginRootAdmin()).accessToken;
	return await request(app)
		.get(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/${resource}/summary`))
		.set(INTERNAL_CONFIG.ACCESS_TOKEN_HEADER, token)
		.send();
};

// PRIVATE METHODS

const checkAppIsRunning = () => {
	if (!app) {
		throw new Error('App instance is not defined');
	}
};

// BROADCAST HELPERS

const broadcastsPath = () => getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/broadcasts`);

/**
 * Sends a broadcast request as the given room member, or with the API key when no token is given.
 */
const asBroadcastCaller = (req: request.Test, roomMemberToken?: string) =>
	roomMemberToken
		? req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		: req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);

export const startBroadcasts = async (
	roomId: string,
	options: MeetBroadcastStartOptions = {},
	roomMemberToken?: string
): Promise<Response> => {
	checkAppIsRunning();
	return await asBroadcastCaller(request(app).post(broadcastsPath()), roomMemberToken).send({ roomId, ...options });
};

export const stopBroadcast = async (broadcastId: string, roomMemberToken?: string): Promise<Response> => {
	checkAppIsRunning();
	return await asBroadcastCaller(request(app).delete(`${broadcastsPath()}/${broadcastId}`), roomMemberToken);
};

export const bulkStopBroadcasts = async (broadcastIds: string[], roomMemberToken?: string): Promise<Response> => {
	checkAppIsRunning();
	return await asBroadcastCaller(
		request(app)
			.delete(broadcastsPath())
			.query({ broadcastIds: broadcastIds.join(',') }),
		roomMemberToken
	);
};

export const getBroadcasts = async (roomId: string, roomMemberToken?: string): Promise<Response> => {
	checkAppIsRunning();
	return await asBroadcastCaller(request(app).get(broadcastsPath()).query({ roomId }), roomMemberToken);
};

export const getBroadcast = async (broadcastId: string, roomMemberToken?: string): Promise<Response> => {
	checkAppIsRunning();
	return await asBroadcastCaller(request(app).get(`${broadcastsPath()}/${broadcastId}`), roomMemberToken);
};

// WAITING PARTICIPANT HELPERS

const waitingParticipantsPath = (roomId: string, path = '') =>
	getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${roomId}/waiting-participants${path}`);

/** Calls a waiting participant operation with the given room member token, or with the API key without one. */
const asAdmitter = (req: request.Test, roomMemberToken?: string) =>
	roomMemberToken
		? req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken)
		: req.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);

export const getWaitingParticipants = async (roomId: string, roomMemberToken?: string): Promise<Response> => {
	checkAppIsRunning();
	return await asAdmitter(request(app).get(waitingParticipantsPath(roomId)), roomMemberToken);
};

export const getWaitingParticipant = async (
	roomId: string,
	participantIdentity: string,
	roomMemberToken?: string
): Promise<Response> => {
	checkAppIsRunning();
	return await asAdmitter(
		request(app).get(waitingParticipantsPath(roomId, `/${participantIdentity}`)),
		roomMemberToken
	);
};

export const admitWaitingParticipant = async (
	roomId: string,
	participantIdentity: string,
	roomMemberToken?: string
): Promise<Response> => {
	checkAppIsRunning();
	return await asAdmitter(
		request(app).post(waitingParticipantsPath(roomId, `/${participantIdentity}/admit`)),
		roomMemberToken
	);
};

export const admitAllWaitingParticipants = async (roomId: string, roomMemberToken?: string): Promise<Response> => {
	checkAppIsRunning();
	return await asAdmitter(request(app).post(waitingParticipantsPath(roomId, '/admit')), roomMemberToken);
};

export const rejectWaitingParticipant = async (
	roomId: string,
	participantIdentity: string,
	roomMemberToken?: string
): Promise<Response> => {
	checkAppIsRunning();
	return await asAdmitter(
		request(app).delete(waitingParticipantsPath(roomId, `/${participantIdentity}`)),
		roomMemberToken
	);
};

export const bulkRejectWaitingParticipants = async (
	roomId: string,
	participantIdentities: string[],
	roomMemberToken?: string
): Promise<Response> => {
	checkAppIsRunning();
	return await asAdmitter(
		request(app)
			.delete(waitingParticipantsPath(roomId))
			.query({ participantIdentities: participantIdentities.join(',') }),
		roomMemberToken
	);
};

export const leaveWaiting = async (roomId: string, waitingTicket: string, reason?: string): Promise<Response> => {
	checkAppIsRunning();
	return await request(app)
		.post(getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/meetings/${roomId}/waiting-participants/leave`))
		.query({ waitingTicket, ...(reason && { reason }) })
		.send();
};

/** Asks to join a room's meeting with one of its links, by the first request or with the ticket of a wait. */
export const askToJoin = async (
	roomId: string,
	secret: string,
	participantName = 'Waiter',
	waitingTicket?: string
): Promise<Response> =>
	generateRoomMemberTokenRequest(roomId, { secret, joinMeeting: true, participantName, waitingTicket });
