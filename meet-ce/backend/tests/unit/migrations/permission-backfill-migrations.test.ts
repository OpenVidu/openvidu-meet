import { describe, expect, it } from '@jest/globals';
import type { MeetDeprecatedPermissionKey } from '@openvidu-meet/typings';
import { MEET_PERMISSION_ALIASES, MEET_PERMISSION_KEYS, MEET_UNALIASED_PERMISSION_KEYS } from '@openvidu-meet/typings';
import { generateSchemaMigrationName } from '../../../src/models/migration.model.js';
import type { MeetRoomMemberDocument } from '../../../src/models/mongoose-schemas/room-member.schema.js';
import { meetRoomMemberCollectionName } from '../../../src/models/mongoose-schemas/room-member.schema.js';
import type { MeetRoomDocument } from '../../../src/models/mongoose-schemas/room.schema.js';
import { meetRoomCollectionName } from '../../../src/models/mongoose-schemas/room.schema.js';
import { roomMemberMigrations } from '../../../src/migrations/room-member-migrations.js';
import { roomMigrations } from '../../../src/migrations/room-migrations.js';

/**
 * These migrations rename the stored `can*` permission keys and, in the same step, fill in the keys
 * added after that rename (MEET_UNALIASED_PERMISSION_KEYS) from the permission each of them inherits.
 * The rename half is asserted against realistic legacy documents in the migration integration suites;
 * what is covered here is the backfill half, which must complete every stored permission set — the
 * sub-schema marks each current key required, so a missing one reads as denied and fails validation on
 * the next write — without turning a denied capability into a granted one.
 *
 * Every new permission adds a step of its own instead of extending the previous one: a document already
 * at the previous version is up to date as far as the runner is concerned, so it would never be
 * completed with the new key.
 */

const roomV3ToV4 = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 3, 4))!;
const roomV4ToV5 = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 4, 5))!;
const roomV5ToV6 = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 5, 6))!;
const roomV6ToV7 = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 6, 7))!;
const roomV8ToV9 = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 8, 9))!;
const roomV9ToV10 = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 9, 10))!;
const roomV13ToV14 = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 13, 14))!;
const roomV14ToV15 = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 14, 15))!;
const roomMemberV1ToV2 = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 1, 2))!;
const roomMemberV2ToV3 = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 2, 3))!;
const roomMemberV3ToV4 = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 3, 4))!;
const roomMemberV4ToV5 = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 4, 5))!;
const roomMemberV5ToV6 = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 5, 6))!;
const roomMemberV6ToV7 = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 6, 7))!;
const roomMemberV7ToV8 = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 7, 8))!;
const roomMemberV8ToV9 = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 8, 9))!;

// A permission set as stored right before keys were added: every current key but those, granted.
const currentPermissionsWithout = (...missingKeys: string[]) => {
	const permissions = Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true]));

	for (const key of missingKeys) {
		delete permissions[key];
	}

	return permissions;
};

// A permission set as it was stored before the rename: every deprecated key, granted unless overridden.
const legacyPermissions = (overrides: Partial<Record<MeetDeprecatedPermissionKey, boolean>> = {}) => {
	const permissions = {} as Record<MeetDeprecatedPermissionKey, boolean>;

	for (const key of Object.keys(MEET_PERMISSION_ALIASES) as MeetDeprecatedPermissionKey[]) {
		permissions[key] = true;
	}

	return { ...permissions, ...overrides };
};

const roomDocument = (moderator: Record<string, boolean>, speaker: Record<string, boolean>): MeetRoomDocument =>
	({
		roomId: 'room-123',
		roles: {
			moderator: { permissions: moderator },
			speaker: { permissions: speaker }
		}
	}) as unknown as MeetRoomDocument;

describe('Room migration v3 → v4', () => {
	it('should complete the role permissions with the keys added after the rename', () => {
		const migrated = roomV3ToV4(roomDocument(legacyPermissions(), legacyPermissions({ canJoinMeeting: false })));

		expect(Object.keys(migrated.roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.roles.moderator.permissions.meetingRead).toBe(true);
		// The speaker could not join, so it does not gain the ability to observe either.
		expect(migrated.roles.speaker.permissions.meetingJoin).toBe(false);
		expect(migrated.roles.speaker.permissions.meetingRead).toBe(false);
	});

	it('should leave no unaliased key undefined, whichever ones exist', () => {
		const migrated = roomV3ToV4(roomDocument(legacyPermissions(), legacyPermissions()));

		for (const key of MEET_UNALIASED_PERMISSION_KEYS) {
			expect(typeof migrated.roles.moderator.permissions[key]).toBe('boolean');
			expect(typeof migrated.roles.speaker.permissions[key]).toBe('boolean');
		}
	});
});

describe('Room migration v4 → v5', () => {
	it('should complete a document already keyed with the current names', () => {
		const v4Permissions = (kick: boolean) => {
			const permissions = Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true]));
			delete permissions.participantMute;
			return { ...permissions, participantKick: kick };
		};

		const migrated = roomV4ToV5(roomDocument(v4Permissions(true), v4Permissions(false)));

		expect(Object.keys(migrated.roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		// Nobody is granted remote moderation by a migration, whatever else the role could already do:
		// an existing room gains the capability when someone edits its roles, not when it is migrated.
		expect(migrated.roles.moderator.permissions.participantMute).toBe(false);
		expect(migrated.roles.speaker.permissions.participantMute).toBe(false);
	});
});

describe('Room migration v5 → v6', () => {
	it('should add the raise hand config and complete the roles with participantLowerHand', () => {
		const document = {
			...roomDocument(
				currentPermissionsWithout('participantLowerHand'),
				currentPermissionsWithout('participantLowerHand')
			),
			config: { captions: { enabled: true } }
		} as unknown as MeetRoomDocument;

		const migrated = roomV5ToV6(document);

		expect(migrated.config).toEqual({ captions: { enabled: true }, raiseHand: { enabled: true } });
		expect(Object.keys(migrated.roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		// An existing room ends up like one created from this version on: only the moderator role has it.
		expect(migrated.roles.moderator.permissions.participantLowerHand).toBe(true);
		expect(migrated.roles.speaker.permissions.participantLowerHand).toBe(false);
	});
});

describe('Room migration v6 → v7', () => {
	it('should add the reactions config and complete the roles with participantSendReaction', () => {
		const document = {
			...roomDocument(
				currentPermissionsWithout('participantSendReaction'),
				currentPermissionsWithout('participantSendReaction')
			),
			config: { raiseHand: { enabled: true } }
		} as unknown as MeetRoomDocument;

		const migrated = roomV6ToV7(document);

		expect(migrated.config).toEqual({ raiseHand: { enabled: true }, reactions: { enabled: true } });
		expect(Object.keys(migrated.roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		// Reacting is taking part, not moderating: every existing role keeps being able to.
		expect(migrated.roles.moderator.permissions.participantSendReaction).toBe(true);
		expect(migrated.roles.speaker.permissions.participantSendReaction).toBe(true);
	});
});

describe('Room migration v8 → v9', () => {
	const v8Permissions = () => {
		const permissions: Record<string, boolean> = Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true]));
		delete permissions.broadcastControl;
		delete permissions.broadcastEdit;
		// A key of the development builds of live broadcast, gone before release, that no room keeps.
		permissions.broadcastEditDestinations = true;
		return permissions;
	};

	it('should complete the role permissions with the broadcast keys, denied', () => {
		const migrated = roomV8ToV9({
			...roomDocument(v8Permissions(), v8Permissions()),
			config: { recording: { enabled: true } }
		} as unknown as MeetRoomDocument);

		expect(Object.keys(migrated.roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		// Nobody is granted live broadcast by a migration, whatever else the role could already do:
		// an existing room gains the capability when someone edits its roles, not when it is migrated.
		expect(migrated.roles.moderator.permissions.broadcastControl).toBe(false);
		expect(migrated.roles.speaker.permissions.broadcastEdit).toBe(false);
	});

	it('should give the room a disabled broadcast config in the grid layout with no destinations, and no destination URLs', () => {
		const migrated = roomV8ToV9({
			...roomDocument(v8Permissions(), v8Permissions()),
			config: { recording: { enabled: true } }
		} as unknown as MeetRoomDocument);

		expect(migrated.config.broadcast).toEqual({
			enabled: false,
			destinations: [],
			layout: 'grid',
			encoding: 'H264_720P_30'
		});
		expect(migrated.broadcastDestinationUrls).toEqual({});
		expect(migrated.config.recording).toEqual({ enabled: true });
	});
});

describe('Room migration v9 → v10', () => {
	const v9Permissions = () => currentPermissionsWithout('accessBypassLock', 'waitingParticipantAdmin');

	it('should add the room lock, off, and keep the rest of the access settings and the config', () => {
		const migrated = roomV9ToV10({
			...roomDocument(v9Permissions(), v9Permissions()),
			config: { reactions: { enabled: true } },
			access: { user: { enabled: false } }
		} as unknown as MeetRoomDocument);

		expect(migrated.access).toEqual({ user: { enabled: false }, lock: { enabled: false } });
		expect(migrated.config).toEqual({ reactions: { enabled: true } });
	});

	it('should complete the roles with the locked room permissions and grant them to the moderator role only', () => {
		const migrated = roomV9ToV10({
			...roomDocument(v9Permissions(), v9Permissions()),
			config: {},
			access: {}
		} as unknown as MeetRoomDocument);

		expect(Object.keys(migrated.roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.roles.moderator.permissions.accessBypassLock).toBe(true);
		expect(migrated.roles.moderator.permissions.waitingParticipantAdmin).toBe(true);
		expect(migrated.roles.speaker.permissions.accessBypassLock).toBe(false);
		expect(migrated.roles.speaker.permissions.waitingParticipantAdmin).toBe(false);
	});
});

describe('Room migration v13 → v14', () => {
	const v13Permissions = (overrides: Record<string, boolean> = {}) => ({
		...currentPermissionsWithout('chatAdmin'),
		...overrides
	});

	it('should complete the roles with chatAdmin, granted to the moderator role and denied to the speaker role', () => {
		const migrated = roomV13ToV14(roomDocument(v13Permissions(), v13Permissions({ participantKick: false })));

		expect(Object.keys(migrated.roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.roles.moderator.permissions.chatAdmin).toBe(true);
		expect(migrated.roles.speaker.permissions.chatAdmin).toBe(false);
	});

	it('should keep what a manager changed in the roles', () => {
		const migrated = roomV13ToV14(
			roomDocument(v13Permissions({ recordingDelete: false }), v13Permissions({ participantKick: true }))
		);

		expect(migrated.roles.moderator.permissions.recordingDelete).toBe(false);
		expect(migrated.roles.speaker.permissions.participantKick).toBe(true);
	});
});

describe('Room member migration v5 → v6', () => {
	it('should complete effectivePermissions with the broadcast keys, denied', () => {
		const permissions = Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true]));
		delete permissions.broadcastControl;
		delete permissions.broadcastEdit;
		const document = {
			memberId: 'member-123',
			effectivePermissions: permissions
		} as unknown as MeetRoomMemberDocument;

		const migrated = roomMemberV5ToV6(document);

		expect(Object.keys(migrated.effectivePermissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.effectivePermissions.broadcastControl).toBe(false);
		expect(migrated.effectivePermissions.broadcastEdit).toBe(false);
	});
});

describe('Room member migration v1 → v2', () => {
	it('should complete effectivePermissions, which the schema requires in full', () => {
		const document = {
			memberId: 'member-123',
			effectivePermissions: legacyPermissions()
		} as unknown as MeetRoomMemberDocument;

		const migrated = roomMemberV1ToV2(document);

		expect(Object.keys(migrated.effectivePermissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.effectivePermissions.meetingRead).toBe(true);
	});

	it('should only extend an overlay where it already overrides the permission being inherited', () => {
		const untouched = {
			memberId: 'member-123',
			customPermissions: { canWriteChat: false },
			effectivePermissions: legacyPermissions()
		} as unknown as MeetRoomMemberDocument;

		// Nothing to inherit from: the member keeps deferring to its role for the new permission.
		expect(roomMemberV1ToV2(untouched).customPermissions).toStrictEqual({ chatWrite: false });

		const overriding = {
			memberId: 'member-456',
			customPermissions: { canJoinMeeting: false },
			effectivePermissions: legacyPermissions()
		} as unknown as MeetRoomMemberDocument;

		expect(roomMemberV1ToV2(overriding).customPermissions).toEqual({ meetingJoin: false, meetingRead: false });
	});
});

describe('Room member migration v3 → v4', () => {
	const roomMember = (baseRole: string) =>
		({
			memberId: 'member-123',
			baseRole,
			customPermissions: { participantMute: true },
			effectivePermissions: currentPermissionsWithout('participantLowerHand')
		}) as unknown as MeetRoomMemberDocument;

	it('should complete effectivePermissions with participantLowerHand and leave the overlay alone', () => {
		const migrated = roomMemberV3ToV4(roomMember('speaker'));

		expect(Object.keys(migrated.effectivePermissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.effectivePermissions.participantLowerHand).toBe(false);
		expect(migrated.customPermissions).toStrictEqual({ participantMute: true });
	});

	it('should grant participantLowerHand to a member with the moderator role, as the migrated role does', () => {
		const migrated = roomMemberV3ToV4(roomMember('moderator'));

		expect(migrated.effectivePermissions.participantLowerHand).toBe(true);
		expect(migrated.customPermissions).toStrictEqual({ participantMute: true });
	});
});

describe('Room member migration v4 → v5', () => {
	it('should complete effectivePermissions with participantSendReaction and leave the overlay alone', () => {
		const migrated = roomMemberV4ToV5({
			memberId: 'member-123',
			customPermissions: { chatWrite: false },
			effectivePermissions: currentPermissionsWithout('participantSendReaction')
		} as unknown as MeetRoomMemberDocument);

		expect(Object.keys(migrated.effectivePermissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.effectivePermissions.participantSendReaction).toBe(true);
		expect(migrated.customPermissions).toStrictEqual({ chatWrite: false });
	});
});

describe('Room member migration v6 → v7', () => {
	const roomMember = (baseRole: string) =>
		({
			memberId: 'member-123',
			baseRole,
			customPermissions: { chatWrite: false },
			effectivePermissions: currentPermissionsWithout('accessBypassLock', 'waitingParticipantAdmin')
		}) as unknown as MeetRoomMemberDocument;

	it('should complete effectivePermissions with the locked room permissions, denied to a speaker, and leave the overlay alone', () => {
		const migrated = roomMemberV6ToV7(roomMember('speaker'));

		expect(Object.keys(migrated.effectivePermissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.effectivePermissions.accessBypassLock).toBe(false);
		expect(migrated.effectivePermissions.waitingParticipantAdmin).toBe(false);
		expect(migrated.customPermissions).toStrictEqual({ chatWrite: false });
	});

	it('should grant both to a member with the moderator role, as the migrated role does', () => {
		const migrated = roomMemberV6ToV7(roomMember('moderator'));

		expect(migrated.effectivePermissions.accessBypassLock).toBe(true);
		expect(migrated.effectivePermissions.waitingParticipantAdmin).toBe(true);
		expect(migrated.customPermissions).toStrictEqual({ chatWrite: false });
	});
});

describe('Room member migration v7 → v8', () => {
	const roomMember = (baseRole: string) =>
		({
			memberId: 'member-123',
			baseRole,
			customPermissions: { chatWrite: false },
			effectivePermissions: currentPermissionsWithout('chatAdmin')
		}) as unknown as MeetRoomMemberDocument;

	it('should complete effectivePermissions with chatAdmin, denied to a speaker, and leave the overlay alone', () => {
		const migrated = roomMemberV7ToV8(roomMember('speaker'));

		expect(Object.keys(migrated.effectivePermissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.effectivePermissions.chatAdmin).toBe(false);
		expect(migrated.customPermissions).toStrictEqual({ chatWrite: false });
	});

	it('should grant it to a member with the moderator role, as the migrated role does', () => {
		const migrated = roomMemberV7ToV8(roomMember('moderator'));

		expect(migrated.effectivePermissions.chatAdmin).toBe(true);
		expect(migrated.customPermissions).toStrictEqual({ chatWrite: false });
	});
});

describe('Room migration v14 → v15', () => {
	const v14Permissions = (overrides: Record<string, boolean> = {}) => ({
		...currentPermissionsWithout('fileShare'),
		...overrides
	});

	it('should turn files off in the room and grant fileShare to both roles, whatever else they deny', () => {
		const migrated = roomV14ToV15({
			...roomDocument(v14Permissions(), v14Permissions({ chatWrite: false, participantKick: false })),
			config: { chat: { enabled: true } }
		} as unknown as MeetRoomDocument);

		expect(migrated.config.file).toEqual({ enabled: false });
		expect(Object.keys(migrated.roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.roles.moderator.permissions.fileShare).toBe(true);
		expect(migrated.roles.speaker.permissions.fileShare).toBe(true);
		expect(migrated.roles.speaker.permissions.chatWrite).toBe(false);
	});
});

describe('Room member migration v8 → v9', () => {
	const roomMember = (baseRole: string) =>
		({
			memberId: 'member-123',
			baseRole,
			customPermissions: { chatWrite: false },
			effectivePermissions: currentPermissionsWithout('fileShare')
		}) as unknown as MeetRoomMemberDocument;

	it.each(['moderator', 'speaker'])('should grant fileShare to a %s and leave the overlay alone', (baseRole) => {
		const migrated = roomMemberV8ToV9(roomMember(baseRole));

		expect(Object.keys(migrated.effectivePermissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(migrated.effectivePermissions.fileShare).toBe(true);
		expect(migrated.customPermissions).toStrictEqual({ chatWrite: false });
	});
});

describe('Room member migration v2 → v3', () => {
	it('should leave an overlay that already decides the read permission as it is', () => {
		const migrated = roomMemberV2ToV3({
			memberId: 'member-123',
			customPermissions: { meetingJoin: true, meetingRead: false },
			effectivePermissions: Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true]))
		} as unknown as MeetRoomMemberDocument);

		expect(migrated.customPermissions).toStrictEqual({ meetingJoin: true, meetingRead: false });
	});

	it('should complete effectivePermissions already keyed with the current names', () => {
		const effectivePermissions = Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true]));
		delete effectivePermissions.participantMute;

		const migrated = roomMemberV2ToV3({
			memberId: 'member-123',
			effectivePermissions
		} as unknown as MeetRoomMemberDocument);

		expect(Object.keys(migrated.effectivePermissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		// Its default, not participantKick's value: the two permissions are unrelated.
		expect(migrated.effectivePermissions.participantMute).toBe(false);
	});
});
