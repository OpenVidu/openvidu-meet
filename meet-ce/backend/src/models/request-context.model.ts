import type {
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings,
	MeetRoomField,
	MeetRoomMemberTokenMetadata,
	MeetUser,
	ProjectedMeetRoom
} from '@openvidu-meet/typings';

/**
 * The fields of the room a request reads once, when it validates a room member token or generates one, for every
 * later step of the request.
 */
export const REQUEST_ROOM_FIELDS = [
	'roomId',
	'roomName',
	'status',
	'owner',
	'roles',
	'rolesUpdatedAt',
	'config',
	'access'
] as const satisfies readonly MeetRoomField[];

/**
 * The room a request read once, the one its room member token was validated against or the one it generates a room
 * member token for.
 */
export type RequestRoomSnapshot = ProjectedMeetRoom<typeof REQUEST_ROOM_FIELDS>;

/**
 * Context information stored per HTTP request.
 */
export interface RequestContext {
	/** Correlation id assigned once per HTTP request, emitted on every log line for traceability. */
	requestId?: string;
	/** Scheme and host the request was addressed to (e.g. `https://meet.example.com`), the base of every URL handed back to the caller. */
	origin?: string;
	user?: MeetUser;
	roomMember?: MeetRoomMemberTokenMetadata & { participantIdentity?: string };
	room?: RequestRoomSnapshot;
}

/**
 * Options for room deletion operations.
 */
export interface MeetRoomDeletionOptions {
	/** Policy for handling rooms with active meetings */
	withMeeting?: MeetRoomDeletionPolicyWithMeeting;
	/** Policy for handling rooms with recordings */
	withRecordings?: MeetRoomDeletionPolicyWithRecordings;
	/** Array of base fields to include in the response (for HTTP field filtering) */
	fields?: MeetRoomField[];
}
