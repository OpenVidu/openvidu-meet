import type { MeetDeprecatedPermissionKey, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import {
	MeetChatHistory,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout,
	normalizePermissions
} from '@openvidu-meet/typings';
import { uid as secureUid } from 'uid/secure';
import { MEET_ENV } from '../environment.js';
import type { SchemaMigrationMap, SchemaTransform } from '../models/migration.model.js';
import { generateSchemaMigrationName } from '../models/migration.model.js';
import type { MeetRoomDocument } from '../models/mongoose-schemas/room.schema.js';
import { meetRoomCollectionName } from '../models/mongoose-schemas/room.schema.js';

const roomMigrationV1ToV2Name = generateSchemaMigrationName(meetRoomCollectionName, 1, 2);
const roomMigrationV2ToV3Name = generateSchemaMigrationName(meetRoomCollectionName, 2, 3);
const roomMigrationV3ToV4Name = generateSchemaMigrationName(meetRoomCollectionName, 3, 4);
const roomMigrationV4ToV5Name = generateSchemaMigrationName(meetRoomCollectionName, 4, 5);
const roomMigrationV5ToV6Name = generateSchemaMigrationName(meetRoomCollectionName, 5, 6);
const roomMigrationV6ToV7Name = generateSchemaMigrationName(meetRoomCollectionName, 6, 7);
const roomMigrationV7ToV8Name = generateSchemaMigrationName(meetRoomCollectionName, 7, 8);
const roomMigrationV8ToV9Name = generateSchemaMigrationName(meetRoomCollectionName, 8, 9);
const roomMigrationV9ToV10Name = generateSchemaMigrationName(meetRoomCollectionName, 9, 10);
const roomMigrationV10ToV11Name = generateSchemaMigrationName(meetRoomCollectionName, 10, 11);
const roomMigrationV11ToV12Name = generateSchemaMigrationName(meetRoomCollectionName, 11, 12);
const roomMigrationV12ToV13Name = generateSchemaMigrationName(meetRoomCollectionName, 12, 13);
const roomMigrationV13ToV14Name = generateSchemaMigrationName(meetRoomCollectionName, 13, 14);
const roomMigrationV14ToV15Name = generateSchemaMigrationName(meetRoomCollectionName, 14, 15);

const roomMigrationV1ToV2Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	room.config.captions = { enabled: true };
	room.config.recording.layout = MeetRecordingLayout.GRID;
	room.config.recording.encoding = MeetRecordingEncodingPreset.H264_720P_30;
	return room;
};

// v3 stored the role permissions under the deprecated `can*` keys, so this transform keeps producing that
// historical shape (typed through MeetDeprecatedPermissionKey, which the current MeetRoomMemberPermissions
// no longer declares). The migration runner chains it with v3→v4 in memory, so a v1/v2 document still
// lands in the current shape — only the final shape is written back.
const roomMigrationV2ToV3Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	const v2Room = room as unknown as {
		moderatorUrl?: string;
		speakerUrl?: string;
		config: {
			recording: {
				allowAccessTo?: unknown;
			};
		};
	};

	const v3ModeratorPermissions: Record<MeetDeprecatedPermissionKey, boolean> = {
		canRecord: true,
		canRetrieveRecordings: true,
		canDeleteRecordings: true,
		canJoinMeeting: true,
		canShareAccessLinks: true,
		canMakeModerator: true,
		canKickParticipants: true,
		canEndMeeting: true,
		canPublishVideo: true,
		canPublishAudio: true,
		canShareScreen: true,
		canReadChat: true,
		canWriteChat: true,
		canChangeVirtualBackground: true
	};
	const v3SpeakerPermissions: Record<MeetDeprecatedPermissionKey, boolean> = {
		canRecord: false,
		canRetrieveRecordings: true,
		canDeleteRecordings: false,
		canJoinMeeting: true,
		canShareAccessLinks: false,
		canMakeModerator: false,
		canKickParticipants: false,
		canEndMeeting: false,
		canPublishVideo: true,
		canPublishAudio: true,
		canShareScreen: true,
		canReadChat: true,
		canWriteChat: true,
		canChangeVirtualBackground: true
	};

	room.owner = MEET_ENV.INITIAL_ADMIN_USER;
	room.roles = {
		moderator: { permissions: v3ModeratorPermissions },
		speaker: { permissions: v3SpeakerPermissions }
	} as unknown as MeetRoomDocument['roles'];
	room.access = {
		anonymous: {
			moderator: {
				enabled: true,
				url: v2Room.moderatorUrl!
			},
			speaker: {
				enabled: true,
				url: v2Room.speakerUrl!
			},
			recording: {
				enabled: true,
				url: `/room/${room.roomId}/recordings?secret=${secureUid(10)}`
			}
		},
		user: {
			enabled: false,
			url: `/room/${room.roomId}`
		}
	} as MeetRoomDocument['access'];
	room.rolesUpdatedAt = Date.now();

	delete v2Room.moderatorUrl;
	delete v2Room.speakerUrl;
	delete v2Room.config.recording.allowAccessTo;

	return room;
};

// Brings the stored role permissions to the current key set through normalizePermissions(), which does
// both halves of the job. It renames the deprecated `can*` spellings to the current moduleAbility scheme,
// deriving the mapping from MEET_PERMISSION_ALIASES (splitting canRetrieveRecordings into
// recordingList/recordingPlay/recordingDownload, which each inherit whatever the old flag granted), and it
// fills in the keys added after that rename from the permission each of them inherits
// (MEET_UNALIASED_PERMISSION_KEYS). Both halves are mandatory because the Mongoose schema is keyed on the
// current names and marks every one of them required: an unrenamed key is silently dropped on the next
// write and a missing one fails validation (see B1 in the migration plan).
//
// It is idempotent over already-canonical documents, which is why every new permission adds a step
// running it again instead of extending the previous one: a document already at the previous version
// would otherwise never be completed with the new key.
const normalizeRolePermissionsTransform: SchemaTransform<MeetRoomDocument> = (room) => {
	for (const role of ['moderator', 'speaker'] as const) {
		const roleConfig = room.roles?.[role];

		if (roleConfig?.permissions) {
			roleConfig.permissions = normalizePermissions(roleConfig.permissions, {
				complete: true
			}) as MeetRoomMemberPermissions;
		}
	}

	return room;
};

// v6 adds the raise hand feature: its room config toggle, on like every other feature's, and its
// `participantLowerHand` permission, completed by the same normalization as the previous steps and then
// granted to the moderator role, as a room created from this version on has it.
const roomMigrationV5ToV6Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	room.config.raiseHand = { enabled: true };
	normalizeRolePermissionsTransform(room);
	room.roles.moderator.permissions.participantLowerHand = true;

	return room;
};

// v7 adds the reactions feature: its room config toggle, on like every other feature's, and its
// `participantSendReaction` permission, completed by the same normalization as the previous steps.
const roomMigrationV6ToV7Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	room.config.reactions = { enabled: true };
	return normalizeRolePermissionsTransform(room);
};

// v8 turns live captions off in encrypted rooms, as the room config rules now do for every write: the
// captions assistant only receives encrypted audio there and never produced captions.
const roomMigrationV7ToV8Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	if (room.config.e2ee?.enabled && room.config.captions?.enabled) {
		room.config.captions = { ...room.config.captions, enabled: false };
	}

	return room;
};

// v9 adds the live broadcast feature. It arrives disabled, in the grid layout at 720p, with no
// destinations and therefore no destination URLs, and its permissions complete to `false` through
// the same normalization every new permission gets (see UNALIASED_PERMISSION_DEFAULTS in the
// typings).
const roomMigrationV8ToV9Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	normalizeRolePermissionsTransform(room);
	room.config.broadcast ??= {
		enabled: false,
		destinations: [],
		layout: MeetRecordingLayout.GRID,
		encoding: MeetRecordingEncodingPreset.H264_720P_30
	};
	room.broadcastDestinationUrls ??= {};
	return room;
};

// v10 adds the room lock: unlocked, and the `accessBypassLock` and `waitingParticipantAdmin` permissions,
// completed by the same normalization as the previous steps and then granted to the moderator role, as a
// room created from this version on has them.
const roomMigrationV9ToV10Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	room.access.lock = { enabled: false };
	normalizeRolePermissionsTransform(room);
	room.roles.moderator.permissions.accessBypassLock = true;
	room.roles.moderator.permissions.waitingParticipantAdmin = true;
	return room;
};

// v11 adds saving the chat: existing rooms keep their live-only chat.
const roomMigrationV10ToV11Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	room.config.chat.persist = false;
	return room;
};

// v12 adds what people who join a meeting see of the saved chat: the current meeting's messages.
const roomMigrationV11ToV12Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	room.config.chat.history = MeetChatHistory.CURRENT_MEETING;
	return room;
};

// v13 adds the media server meeting the room last ran (`meetingId`), written when its next meeting
// starts: a room that is active during the upgrade records none and ends by its status.
const roomMigrationV12ToV13Transform: SchemaTransform<MeetRoomDocument> = (room) => room;

// v14 adds the `chatAdmin` permission, completed by the same normalization as the previous steps and then
// granted to the moderator role, as a room created from this version on has it.
const roomMigrationV13ToV14Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	normalizeRolePermissionsTransform(room);
	room.roles.moderator.permissions.chatAdmin = true;
	return room;
};

// v15 adds file sharing: off in the rooms that existed, and its `fileShare` permission, completed by the same
// normalization as the previous steps and then granted to both roles, so that turning the room's files on is enough.
const roomMigrationV14ToV15Transform: SchemaTransform<MeetRoomDocument> = (room) => {
	room.config.file = { enabled: false };
	normalizeRolePermissionsTransform(room);
	room.roles.moderator.permissions.fileShare = true;
	room.roles.speaker.permissions.fileShare = true;
	return room;
};

/**
 * Schema migrations for MeetRoom.
 * Key format: schema_{collection}_v{from}_to_v{to}
 */
export const roomMigrations: SchemaMigrationMap<MeetRoomDocument> = new Map([
	[roomMigrationV1ToV2Name, roomMigrationV1ToV2Transform],
	[roomMigrationV2ToV3Name, roomMigrationV2ToV3Transform],
	[roomMigrationV3ToV4Name, normalizeRolePermissionsTransform],
	[roomMigrationV4ToV5Name, normalizeRolePermissionsTransform],
	[roomMigrationV5ToV6Name, roomMigrationV5ToV6Transform],
	[roomMigrationV6ToV7Name, roomMigrationV6ToV7Transform],
	[roomMigrationV7ToV8Name, roomMigrationV7ToV8Transform],
	[roomMigrationV8ToV9Name, roomMigrationV8ToV9Transform],
	[roomMigrationV9ToV10Name, roomMigrationV9ToV10Transform],
	[roomMigrationV10ToV11Name, roomMigrationV10ToV11Transform],
	[roomMigrationV11ToV12Name, roomMigrationV11ToV12Transform],
	[roomMigrationV12ToV13Name, roomMigrationV12ToV13Transform],
	[roomMigrationV13ToV14Name, roomMigrationV13ToV14Transform],
	[roomMigrationV14ToV15Name, roomMigrationV14ToV15Transform]
]);
