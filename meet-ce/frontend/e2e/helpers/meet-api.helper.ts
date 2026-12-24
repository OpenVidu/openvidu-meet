import {
	MeetChatChannel,
	MeetChatFileEntry,
	MeetChatFilesPage,
	MeetChatMessage,
	MeetDeprecatedPermissionKey,
	MeetPermissionKey,
	MeetBroadcastInfo,
	MeetWaitingParticipantList,
	MeetRecordingInfo,
	MeetRoom,
	MeetRoomAccess,
	MeetRoomAccessConfig,
	MeetRoomConfig,
	MeetRoomConfigOptions,
	MeetRoomMember,
	MeetRoomMemberOptions,
	MeetRoomMemberRole,
	MeetRoomOptions,
	MeetRoomRoles,
	MeetRoomStatus,
	MeetRoomTheme,
	MeetUserDTO,
	MeetUserOptions,
	MeetUserRole
} from '@openvidu-meet/typings';

/**
 * A permission object as the e2e suites send it over the wire: the current keys, the deprecated
 * `can*` spellings, or a mix, everything the API accepts. The suites seed data with the deprecated
 * spellings on purpose, simulating a 3.8.0 integrator, which keeps the old wire covered end-to-end
 * for free. When the deprecated spellings are removed in 3.12.0, the
 * deprecated half of this type goes away and every seeding literal still using a `can*` key must
 * flip to its current spelling (grep for the deprecated keys under e2e/).
 */
export type WirePermissions = Partial<Record<MeetPermissionKey | MeetDeprecatedPermissionKey, boolean>>;

/**
 * {@link MeetRoomMemberOptions} with wire-level permissions (see {@link WirePermissions}).
 * Removed in 3.12.0.
 */
export type WireRoomMemberOptions = Omit<MeetRoomMemberOptions, 'customPermissions'> & {
	customPermissions?: WirePermissions;
};

/**
 * {@link MeetRoomRolesConfig} with wire-level permissions (see {@link WirePermissions}).
 * Removed in 3.12.0.
 */
export type WireRoomRolesConfig = {
	moderator?: { permissions: WirePermissions };
	speaker?: { permissions: WirePermissions };
};

// ---------------------------------------------------------------------------
// Environment / URL helpers
// ---------------------------------------------------------------------------

const buildDefaultApiBaseUrl = (meetBaseUrl: string, internal = false): string => {
	const base = new URL(meetBaseUrl);
	const normalizedPath = base.pathname.replace(/\/$/, '');
	base.pathname = internal ? `${normalizedPath}/internal-api/v1` : `${normalizedPath}/api/v1`;
	return base.toString().replace(/\/$/, '');
};

export const MEET_BASE_URL = process.env['E2E_BASE_URL'] || 'http://localhost:6080/meet';
const API_BASE_URL = process.env['E2E_API_BASE_URL'] || buildDefaultApiBaseUrl(MEET_BASE_URL);
const INTERNAL_API_BASE_URL = process.env['E2E_INTERNAL_API_BASE_URL'] || buildDefaultApiBaseUrl(MEET_BASE_URL, true);
const API_KEY = process.env['E2E_API_KEY'] || 'meet-api-key';

const withApiPath = (path: string): string => {
	return `${API_BASE_URL}${path}`;
};

const withInternalApiPath = (path: string): string => {
	return `${INTERNAL_API_BASE_URL}${path}`;
};

const assertOk = (response: Response, responseText: string, operation: string): void => {
	if (!response.ok) {
		throw new Error(`Meet API request failed (${operation}) with status ${response.status}: ${responseText}`);
	}
};

// ---------------------------------------------------------------------------
// Public API helpers
// ---------------------------------------------------------------------------

/**
 * Creates a room with the given options.
 */
export const createRoom = async (options: MeetRoomOptions = {}): Promise<MeetRoom> => {
	const response = await fetch(withApiPath('/rooms'), {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-api-key': API_KEY
		},
		body: JSON.stringify(options)
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'create room');

	return JSON.parse(responseText) as MeetRoom;
};

/**
 * Creates a room authenticated as a user (via their access token) instead of the API key, which
 * makes that user the room owner.
 */
export const createRoomAsUser = async (accessToken: string, options: MeetRoomOptions = {}): Promise<MeetRoom> => {
	const response = await fetch(withApiPath('/rooms'), {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			authorization: `Bearer ${accessToken}`
		},
		body: JSON.stringify(options)
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'create room as user');

	return JSON.parse(responseText) as MeetRoom;
};

/**
 * Closes a room that has no active meeting.
 */
export const closeRoom = async (roomId: string): Promise<void> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}/status`), {
		method: 'PUT',
		headers: {
			'content-type': 'application/json',
			'x-api-key': API_KEY
		},
		body: JSON.stringify({ status: 'closed' })
	});

	const responseText = await response.text();
	assertOk(response, responseText, `close room ${roomId}`);
};

/**
 * Reads a room's current status, which is what tells a meeting apart from a room nobody has joined:
 * it flips to `active_meeting` when Meet creates the LiveKit room and LiveKit reports it started.
 */
export const getRoomStatus = async (roomId: string): Promise<MeetRoomStatus> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}?fields=status`), {
		method: 'GET',
		headers: {
			'x-api-key': API_KEY
		}
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'get room status');

	return (JSON.parse(responseText) as MeetRoom).status;
};

export const getRoom = async (roomId: string): Promise<MeetRoom> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}`), {
		method: 'GET',
		headers: {
			'x-api-key': API_KEY
		}
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'get room');

	return JSON.parse(responseText) as MeetRoom;
};

/**
 * Reads a room's role permissions. `roles` is an extra field, excluded from the default projection,
 * so it has to be asked for explicitly.
 */
export const getRoomConfig = async (roomId: string): Promise<MeetRoomConfig> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}?extraFields=config`), {
		method: 'GET',
		headers: {
			'x-api-key': API_KEY
		}
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'get room config');

	return (JSON.parse(responseText) as MeetRoom).config;
};

/**
 * Updates a room's config (partial merge), as its owner does.
 */
export const updateRoomConfig = async (roomId: string, config: MeetRoomConfigOptions): Promise<void> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}/config`), {
		method: 'PUT',
		headers: {
			'content-type': 'application/json',
			'x-api-key': API_KEY
		},
		body: JSON.stringify({ config })
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'update room config');
};

/**
 * Reads the chat history of the room's current meeting the way the chat panel does, with the room member
 * token of a participant in it, newest message first.
 */
export const getChatHistory = async (
	roomId: string,
	roomMemberToken: string,
	channel: MeetChatChannel = 'all'
): Promise<MeetChatMessage[]> => {
	const response = await fetch(
		withInternalApiPath(`/meetings/${encodeURIComponent(roomId)}/chat/messages?maxItems=100&channel=${channel}`),
		{
			method: 'GET',
			headers: { 'x-room-member-token': `Bearer ${roomMemberToken}` }
		}
	);

	const responseText = await response.text();
	assertOk(response, responseText, 'get chat history');

	return (JSON.parse(responseText) as { items: MeetChatMessage[] }).items;
};

/** Lists the files of the room's stored messages the way an integrator does, with the API key. */
export const getChatFiles = async (roomId: string): Promise<MeetChatFileEntry[]> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}/chat/files?maxItems=100`), {
		headers: { 'x-api-key': API_KEY }
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'list chat files');

	return (JSON.parse(responseText) as MeetChatFilesPage).items;
};

/** Deletes one file of a stored message the way an integrator does, with the API key. */
export const deleteChatFile = async (roomId: string, fileId: string): Promise<void> => {
	const response = await fetch(
		withApiPath(`/rooms/${encodeURIComponent(roomId)}/chat/files/${encodeURIComponent(fileId)}`),
		{ method: 'DELETE', headers: { 'x-api-key': API_KEY } }
	);

	assertOk(response, await response.text(), 'delete chat file');
};

/** Deletes a stored chat message the way an integrator does, with the API key. */
export const deleteChatMessage = async (roomId: string, messageId: string): Promise<void> => {
	const response = await fetch(
		withApiPath(`/rooms/${encodeURIComponent(roomId)}/chat/messages/${encodeURIComponent(messageId)}`),
		{ method: 'DELETE', headers: { 'x-api-key': API_KEY } }
	);

	assertOk(response, await response.text(), 'delete chat message');
};

/**
 * Sends a system message to the room's meeting the way an integrator does, with the API key.
 */
export const sendChatSystemMessage = async (
	roomId: string,
	text: string,
	channel?: MeetChatChannel
): Promise<MeetChatMessage> => {
	const response = await fetch(withApiPath(`/meetings/${encodeURIComponent(roomId)}/chat/messages`), {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
		body: JSON.stringify({ text, channel })
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'send chat system message');

	return JSON.parse(responseText) as MeetChatMessage;
};

export const getRoomRoles = async (roomId: string): Promise<MeetRoomRoles> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}?extraFields=roles`), {
		method: 'GET',
		headers: {
			'x-api-key': API_KEY
		}
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'get room roles');

	return (JSON.parse(responseText) as MeetRoom).roles;
};

/**
 * Updates a room's role permissions (partial merge). Useful to temporarily change what an anonymous
 * role can do — e.g. removing `canRetrieveRecordings` from the speaker role and restoring it after.
 */
export const updateRoomRoles = async (roomId: string, roles: WireRoomRolesConfig): Promise<void> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}/roles`), {
		method: 'PUT',
		headers: {
			'content-type': 'application/json',
			'x-api-key': API_KEY
		},
		body: JSON.stringify({ roles })
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'update room roles');
};

export const getRoomAccess = async (roomId: string): Promise<MeetRoomAccess> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}?fields=access`), {
		method: 'GET',
		headers: {
			'x-api-key': API_KEY
		}
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'get room access');

	return (JSON.parse(responseText) as MeetRoom).access;
};

/**
 * Updates a room's access settings (partial merge). Refused with `409` while the room has a meeting running.
 */
export const updateRoomAccess = async (roomId: string, access: MeetRoomAccessConfig): Promise<void> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}/access`), {
		method: 'PUT',
		headers: {
			'content-type': 'application/json',
			'x-api-key': API_KEY
		},
		body: JSON.stringify({ access })
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'update room access');
};

/**
 * Waits until the room has no meeting running, so its config can be changed again.
 */
export const waitForNoActiveMeeting = async (roomId: string, timeoutMs = 30_000): Promise<void> => {
	const deadline = Date.now() + timeoutMs;

	while ((await getRoomStatus(roomId)) === MeetRoomStatus.ACTIVE_MEETING) {
		if (Date.now() > deadline) {
			throw new Error(`Room '${roomId}' still has an active meeting after ${timeoutMs} ms`);
		}

		await new Promise((resolve) => setTimeout(resolve, 500));
	}
};

/**
 * Ends the room's meeting for everyone, as a host application would.
 */
export const endMeeting = async (roomId: string): Promise<void> => {
	const response = await fetch(withApiPath(`/meetings/${encodeURIComponent(roomId)}`), {
		method: 'DELETE',
		headers: { 'x-api-key': API_KEY }
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'end meeting');
};

/**
 * Lists the participants connected to the room's meeting, by identity.
 */
export const getMeetingParticipantIdentities = async (roomId: string): Promise<string[]> => {
	const response = await fetch(withApiPath(`/meetings/${encodeURIComponent(roomId)}/participants`), {
		method: 'GET',
		headers: { 'x-api-key': API_KEY }
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'list meeting participants');

	const { participants } = JSON.parse(responseText) as { participants: Array<{ participantIdentity: string }> };
	return participants.map(({ participantIdentity }) => participantIdentity);
};

/**
 * Reads the room's waiting participants.
 */
export const getWaitingParticipants = async (roomId: string): Promise<MeetWaitingParticipantList> => {
	const response = await fetch(withApiPath(`/meetings/${encodeURIComponent(roomId)}/waiting-participants`), {
		method: 'GET',
		headers: { 'x-api-key': API_KEY }
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'list waiting participants');

	return JSON.parse(responseText) as MeetWaitingParticipantList;
};

/**
 * Admits the waiting participant given, or everyone waiting when none is given (all of them or nobody).
 * Answers the raw response, so a test can check a refusal.
 */
export const admitWaitingParticipants = (roomId: string, participantIdentity?: string): Promise<Response> => {
	const collection = `/meetings/${encodeURIComponent(roomId)}/waiting-participants`;
	const path = participantIdentity ? `${collection}/${encodeURIComponent(participantIdentity)}` : collection;
	return fetch(withApiPath(`${path}/admit`), { method: 'POST', headers: { 'x-api-key': API_KEY } });
};

/**
 * Adds a member to the specified room with the given options.
 */
export const createRoomMember = async (roomId: string, options: WireRoomMemberOptions): Promise<MeetRoomMember> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}/members`), {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-api-key': API_KEY
		},
		body: JSON.stringify(options)
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'create room member');

	return JSON.parse(responseText) as MeetRoomMember;
};

/**
 * Updates a member's base role and/or custom permissions.
 */
export const updateRoomMemberPermissions = async (
	roomId: string,
	memberId: string,
	updates: {
		baseRole?: MeetRoomMemberRole;
		customPermissions?: WirePermissions;
	}
): Promise<MeetRoomMember> => {
	const response = await fetch(
		withApiPath(`/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(memberId)}`),
		{
			method: 'PUT',
			headers: {
				'content-type': 'application/json',
				'x-api-key': API_KEY
			},
			body: JSON.stringify(updates)
		}
	);

	const responseText = await response.text();
	assertOk(response, responseText, 'update room member');

	return JSON.parse(responseText) as MeetRoomMember;
};

/**
 * Removes a member from the specified room.
 */
export const deleteRoomMember = async (roomId: string, memberId: string): Promise<void> => {
	const response = await fetch(
		withApiPath(`/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(memberId)}`),
		{ method: 'DELETE', headers: { 'x-api-key': API_KEY } }
	);

	assertOk(response, await response.text(), 'delete room member');
};

/**
 * Gives an identified guest a new access link, as the console does with the access token of an admin
 * or of the room's owner. The previous link stops granting access.
 */
export const regenerateRoomMemberAccessUrl = async (
	accessToken: string,
	roomId: string,
	memberId: string
): Promise<MeetRoomMember> => {
	const response = await fetch(
		withInternalApiPath(`/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(memberId)}/access-url`),
		{ method: 'POST', headers: { authorization: `Bearer ${accessToken}` } }
	);

	const responseText = await response.text();
	assertOk(response, responseText, 'regenerate room member access url');

	return JSON.parse(responseText) as MeetRoomMember;
};

/**
 * Lists the members of the specified room.
 */
export const getRoomMembers = async (roomId: string): Promise<MeetRoomMember[]> => {
	const response = await fetch(withApiPath(`/rooms/${encodeURIComponent(roomId)}/members`), {
		method: 'GET',
		headers: { 'x-api-key': API_KEY }
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'list room members');

	return (JSON.parse(responseText) as { members: MeetRoomMember[] }).members;
};

/**
 * Convenience helper that creates a room, adds one member, and returns the
 * member's fully-qualified access URL.
 */
export const createRoomAndGetAnonymousAccessUrl = async (
	roomOptions: MeetRoomOptions = {},
	accessUrlType: 'moderator' | 'speaker' = 'moderator',
	queryParams?: Record<string, string>
): Promise<{ room: MeetRoom; accessUrl: string }> => {
	const room = await createRoom(roomOptions);
	const accessUrl = new URL(room.access.anonymous[accessUrlType].url);

	for (const [key, value] of Object.entries(queryParams ?? {})) {
		accessUrl.searchParams.set(key, value);
	}

	return { room, accessUrl: accessUrl.toString() };
};

/**
 * Convenience helper that creates a room, adds one member, and returns the
 * member's fully-qualified access URL.
 */
export const createRoomAndGetMemberAccessUrl = async (
	roomOptions: MeetRoomOptions = {},
	memberOptions: MeetRoomMemberOptions = {
		name: `member-${Date.now()}`,
		baseRole: MeetRoomMemberRole.MODERATOR
	},
	queryParams?: Record<string, string>
): Promise<{ room: MeetRoom; member: MeetRoomMember; accessUrl: string }> => {
	const room = await createRoom(roomOptions);
	const member = await createRoomMember(room.roomId, memberOptions);

	const accessUrl = new URL(member.accessUrl);

	for (const [key, value] of Object.entries(queryParams ?? {})) {
		accessUrl.searchParams.set(key, value);
	}

	return { room, member, accessUrl: accessUrl.toString() };
};

/**
 * Deletes the specified rooms.
 */
/** The most rooms one delete request takes. */
const MAX_ROOMS_PER_DELETE = 100;

export const deleteRooms = async (roomIds: string[]): Promise<void> => {
	const ids = roomIds.filter((roomId) => roomId.trim().length > 0);

	for (let first = 0; first < ids.length; first += MAX_ROOMS_PER_DELETE) {
		const batch = ids.slice(first, first + MAX_ROOMS_PER_DELETE);
		const response = await fetch(
			withApiPath(
				`/rooms?roomIds=${batch.map(encodeURIComponent).join(',')}&withMeeting=force&withRecordings=force`
			),
			{
				method: 'DELETE',
				headers: {
					'x-api-key': API_KEY
				}
			}
		);

		const responseText = await response.text();
		assertOk(response, responseText, `delete rooms ${batch.join(',')}`);
	}
};

// ---------------------------------------------------------------------------
// User / authentication helpers
// ---------------------------------------------------------------------------

/**
 * Creates a user with the given options.
 */
export const createUser = async (options: MeetUserOptions): Promise<MeetUserDTO> => {
	const response = await fetch(withApiPath('/users'), {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-api-key': API_KEY
		},
		body: JSON.stringify(options)
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'create user');

	return JSON.parse(responseText) as MeetUserDTO;
};

/**
 * Updates a user's role.
 */
export const updateUserRole = async (userId: string, role: MeetUserRole): Promise<void> => {
	const response = await fetch(withApiPath(`/users/${encodeURIComponent(userId)}/role`), {
		method: 'PUT',
		headers: {
			'content-type': 'application/json',
			'x-api-key': API_KEY
		},
		body: JSON.stringify({ role })
	});

	const responseText = await response.text();
	assertOk(response, responseText, `update role of user ${userId}`);
};

/**
 * Deletes a single user.
 */
export const deleteUser = async (userId: string): Promise<void> => {
	const response = await fetch(withApiPath(`/users/${encodeURIComponent(userId)}`), {
		method: 'DELETE',
		headers: {
			'x-api-key': API_KEY
		}
	});

	const responseText = await response.text();
	assertOk(response, responseText, `delete user ${userId}`);
};

/**
 * Replaces the deployment-wide rooms appearance with a single theme, as an admin does from the console.
 */
export const updateRoomsAppearance = async (accessToken: string, theme: MeetRoomTheme): Promise<void> => {
	const response = await fetch(withInternalApiPath('/config/rooms/appearance'), {
		method: 'PUT',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
		body: JSON.stringify({ appearance: { themes: [theme] } })
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'update rooms appearance');
};

/**
 * Deletes the specified users (best-effort; failures — e.g. the protected admin — are ignored).
 */
export const deleteUsers = async (userIds: string[]): Promise<void> => {
	const ids = userIds.filter((userId) => userId.trim().length > 0);

	if (ids.length === 0) {
		return;
	}

	const response = await fetch(withApiPath(`/users?userIds=${ids.map(encodeURIComponent).join(',')}`), {
		method: 'DELETE',
		headers: {
			'x-api-key': API_KEY
		}
	});

	const responseText = await response.text();
	assertOk(response, responseText, `delete users ${ids.join(',')}`);
};

/**
 * Logs a user in and returns a usable (full) access token. Freshly created users must change their
 * password on first login (the login token is temporary), so this performs the change to
 * {@link newPassword} when required — after which {@link newPassword} is the user's current password.
 */
export const getUserAccessToken = async (userId: string, password: string, newPassword: string): Promise<string> => {
	const login = await loginUser(userId, password);

	if (login.mustChangePassword) {
		return changeUserPassword(login.accessToken, password, newPassword);
	}

	return login.accessToken;
};

/**
 * Logs in via the REST API, returning the issued tokens and whether a password change is required.
 */
const loginUser = async (
	userId: string,
	password: string
): Promise<{ accessToken: string; mustChangePassword?: boolean }> => {
	const response = await fetch(withInternalApiPath('/auth/login'), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ userId, password })
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'login user');

	return JSON.parse(responseText) as { accessToken: string; mustChangePassword?: boolean };
};

/**
 * Changes a user's password via the REST API and returns the fresh (full) access token.
 */
const changeUserPassword = async (
	accessToken: string,
	currentPassword: string,
	newPassword: string
): Promise<string> => {
	const response = await fetch(withInternalApiPath('/users/change-password'), {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			authorization: `Bearer ${accessToken}`
		},
		body: JSON.stringify({ currentPassword, newPassword })
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'change password');

	return (JSON.parse(responseText) as { accessToken: string }).accessToken;
};

// ---------------------------------------------------------------------------
// Recording helpers
// ---------------------------------------------------------------------------

/**
 * Asks the room to record. The API answers as soon as the media server accepts the recording, which
 * is then in the `starting` status.
 */
export const requestRecording = (roomId: string): Promise<Response> =>
	fetch(withApiPath('/recordings'), {
		method: 'POST',
		headers: { 'x-api-key': API_KEY, 'Content-Type': 'application/json' },
		body: JSON.stringify({ roomId })
	});

/** Starts a live broadcast of the room's meeting to each of its saved destinations, as a host application would. */
export const startBroadcasts = async (roomId: string): Promise<MeetBroadcastInfo[]> => {
	const response = await fetch(withApiPath('/broadcasts'), {
		method: 'POST',
		headers: { 'x-api-key': API_KEY, 'Content-Type': 'application/json' },
		body: JSON.stringify({ roomId })
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'start broadcasts');

	return (JSON.parse(responseText) as { broadcasts: MeetBroadcastInfo[] }).broadcasts;
};

/**
 * Ends a recording that is still starting. The API answers 202 and the recording ends `aborted`.
 */
export const stopStartingRecording = async (recordingId: string): Promise<void> => {
	await fetch(withApiPath(`/recordings/${encodeURIComponent(recordingId)}/stop`), {
		method: 'POST',
		headers: { 'x-api-key': API_KEY }
	});
};

/**
 * Lists the recordings of the given room.
 */
export const getRoomRecordings = async (roomId: string): Promise<MeetRecordingInfo[]> => {
	const response = await fetch(withApiPath(`/recordings?roomId=${encodeURIComponent(roomId)}`), {
		method: 'GET',
		headers: { 'x-api-key': API_KEY }
	});

	const responseText = await response.text();
	assertOk(response, responseText, 'get room recordings');

	return (JSON.parse(responseText) as { recordings: MeetRecordingInfo[] }).recordings;
};

/**
 * Returns a shareable URL for the given recording. `privateAccess` selects the private secret
 * (only accessible to logged-in Meet users) or the public secret (accessible to anyone, when the
 * room's anonymous recording access is enabled).
 */
export const getRecordingShareUrl = async (recordingId: string, privateAccess: boolean): Promise<string> => {
	const response = await fetch(
		withApiPath(`/recordings/${encodeURIComponent(recordingId)}/url?privateAccess=${privateAccess}`),
		{
			method: 'GET',
			headers: { 'x-api-key': API_KEY }
		}
	);

	const responseText = await response.text();
	assertOk(response, responseText, 'get recording share url');

	return (JSON.parse(responseText) as { url: string }).url;
};
