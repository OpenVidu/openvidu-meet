import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { MeetRoomMemberRole, MeetRoomMemberType } from '@openvidu-meet/typings';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { roomMemberMigrations } from '../../../../src/migrations/room-member-migrations.js';
import { generateSchemaMigrationName } from '../../../../src/models/migration.model.js';
import {
	meetRoomMemberCollectionName,
	MeetRoomMemberDocument,
	MeetRoomMemberModel
} from '../../../../src/models/mongoose-schemas/room-member.schema.js';
import { MigrationService } from '../../../../src/services/migration.service.js';
import { startTestServer } from '../../../helpers/request-helpers.js';

// v1 stored permissions under the deprecated `can*` keys; v1→v2 renames them to the canonical
// moduleAbility scheme (splitting canRetrieveRecordings into list/play/download). Without the
// rename, the current-keyed Mongoose schema would drop every stored key and the required
// effectivePermissions would come back empty (silent permission loss).
const buildLegacyRoomMemberV1 = (roomId: string, memberId: string) => ({
	schemaVersion: 1,
	memberId,
	roomId,
	type: MeetRoomMemberType.IDENTIFIED_GUEST,
	name: 'Legacy Member',
	membershipDate: Date.now(),
	accessUrl: `/room/${roomId}?secret=${memberId}`,
	baseRole: MeetRoomMemberRole.SPEAKER,
	customPermissions: {
		canRecord: true,
		canRetrieveRecordings: false
	},
	effectivePermissions: {
		canRecord: true,
		canRetrieveRecordings: false,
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
	},
	permissionsUpdatedAt: Date.now()
});

// `meetingRead` is not a rename of anything: it was added after the deprecated spellings froze, so
// no `can*` key names it and the transforms complete it from `meetingJoin`.
const expectedCurrentEffectivePermissions = {
	recordingControl: true,
	recordingList: false,
	recordingPlay: false,
	recordingDownload: false,
	recordingDelete: false,
	broadcastControl: false,
	broadcastEdit: false,
	meetingJoin: true,
	meetingRead: true,
	roomShareAccessLinks: false,
	participantPromote: false,
	participantKick: false,
	participantMute: false,
	participantLowerHand: false,
	participantSendReaction: true,
	accessBypassLock: false,
	waitingParticipantAdmin: false,
	meetingEnd: false,
	mediaPublishVideo: true,
	mediaPublishAudio: true,
	mediaShareScreen: true,
	chatRead: true,
	chatWrite: true,
	chatAdmin: false,
	fileShare: true,
	mediaChangeVirtualBackground: true
};

// v6 is what the live broadcast builds store: the current shape without the locked room permissions.
const buildLegacyRoomMemberV6 = (roomId: string, memberId: string, baseRole: MeetRoomMemberRole) => {
	const {
		accessBypassLock: _bypass,
		waitingParticipantAdmin: _admin,
		chatAdmin: _chatAdmin,
		fileShare: _fileShare,
		...effectivePermissions
	} = expectedCurrentEffectivePermissions;

	return {
		schemaVersion: 6,
		memberId,
		roomId,
		type: MeetRoomMemberType.IDENTIFIED_GUEST,
		name: 'Legacy Member',
		membershipDate: Date.now(),
		accessUrl: `/room/${roomId}?secret=${memberId}`,
		baseRole,
		customPermissions: { chatWrite: false },
		effectivePermissions,
		permissionsUpdatedAt: Date.now()
	};
};

// v7 is what the builds before the chat administration store: the current shape without `chatAdmin`.
const buildLegacyRoomMemberV7 = (roomId: string, memberId: string, baseRole: MeetRoomMemberRole) => {
	const {
		chatAdmin: _chatAdmin,
		fileShare: _fileShare,
		...effectivePermissions
	} = expectedCurrentEffectivePermissions;

	return {
		...buildLegacyRoomMemberV6(roomId, memberId, baseRole),
		schemaVersion: 7,
		effectivePermissions: { ...effectivePermissions, accessBypassLock: false, waitingParticipantAdmin: false }
	};
};

// v8 is what the builds before file sharing store: the current shape without `fileShare`.
const buildLegacyRoomMemberV8 = (roomId: string, memberId: string, baseRole: MeetRoomMemberRole) => {
	const { fileShare: _fileShare, ...effectivePermissions } = expectedCurrentEffectivePermissions;

	return {
		...buildLegacyRoomMemberV7(roomId, memberId, baseRole),
		schemaVersion: 8,
		effectivePermissions
	};
};

// The partial custom overlay stays partial: the legacy flags rename (and the retrieval flag expands
// to its whole group), but no key the member never overrode is invented.
const expectedCurrentCustomPermissions = {
	recordingControl: true,
	recordingList: false,
	recordingPlay: false,
	recordingDownload: false
};

describe('Room Member Schema Migrations', () => {
	describe('Room Member Migration Transforms', () => {
		it('should transform room member schema from v1 to v2 renaming permission keys to the current scheme', () => {
			const migrationName = generateSchemaMigrationName(meetRoomMemberCollectionName, 1, 2);
			const transform = roomMemberMigrations.get(migrationName);
			expect(transform).toBeDefined();

			const memberV1 = buildLegacyRoomMemberV1('room-v1', 'member-v1') as unknown as MeetRoomMemberDocument;
			const migratedMember = transform!(memberV1);

			expect(migratedMember.effectivePermissions).toEqual({
				...expectedCurrentEffectivePermissions,
				fileShare: false
			});
			expect(migratedMember.customPermissions).toEqual(expectedCurrentCustomPermissions);
		});

		it('should transform room member schema from v6 to v7 granting the locked room permissions to a moderator only', () => {
			const migrationName = generateSchemaMigrationName(meetRoomMemberCollectionName, 6, 7);
			const transform = roomMemberMigrations.get(migrationName);
			expect(transform).toBeDefined();

			const moderator = transform!(
				buildLegacyRoomMemberV6(
					'room-v6',
					'moderator-v6',
					MeetRoomMemberRole.MODERATOR
				) as unknown as MeetRoomMemberDocument
			);
			expect(moderator.effectivePermissions).toMatchObject({
				accessBypassLock: true,
				waitingParticipantAdmin: true
			});
			expect(moderator.customPermissions).toEqual({ chatWrite: false });

			const speaker = transform!(
				buildLegacyRoomMemberV6(
					'room-v6',
					'speaker-v6',
					MeetRoomMemberRole.SPEAKER
				) as unknown as MeetRoomMemberDocument
			);
			expect(speaker.effectivePermissions).toMatchObject({
				accessBypassLock: false,
				waitingParticipantAdmin: false
			});
		});

		it('should transform room member schema from v7 to v8 granting chatAdmin to a moderator only', () => {
			const migrationName = generateSchemaMigrationName(meetRoomMemberCollectionName, 7, 8);
			const transform = roomMemberMigrations.get(migrationName);
			expect(transform).toBeDefined();

			const moderator = transform!(
				buildLegacyRoomMemberV7(
					'room-v7',
					'moderator-v7',
					MeetRoomMemberRole.MODERATOR
				) as unknown as MeetRoomMemberDocument
			);
			expect(moderator.effectivePermissions.chatAdmin).toBe(true);
			expect(moderator.customPermissions).toEqual({ chatWrite: false });

			const speaker = transform!(
				buildLegacyRoomMemberV7(
					'room-v7',
					'speaker-v7',
					MeetRoomMemberRole.SPEAKER
				) as unknown as MeetRoomMemberDocument
			);
			expect(speaker.effectivePermissions.chatAdmin).toBe(false);
		});

		it('should transform room member schema from v8 to v9 granting fileShare to every member', () => {
			const transform = roomMemberMigrations.get(generateSchemaMigrationName(meetRoomMemberCollectionName, 8, 9));
			expect(transform).toBeDefined();

			for (const baseRole of [MeetRoomMemberRole.MODERATOR, MeetRoomMemberRole.SPEAKER]) {
				const migrated = transform!(
					buildLegacyRoomMemberV8('room-v8', `${baseRole}-v8`, baseRole) as unknown as MeetRoomMemberDocument
				);

				expect(migrated.effectivePermissions.fileShare).toBe(true);
				expect(migrated.customPermissions).toEqual({ chatWrite: false });
			}
		});

		it('should leave an absent customPermissions untouched', () => {
			const migrationName = generateSchemaMigrationName(meetRoomMemberCollectionName, 1, 2);
			const transform = roomMemberMigrations.get(migrationName);

			const memberV1 = buildLegacyRoomMemberV1('room-v1', 'member-v1') as unknown as MeetRoomMemberDocument;
			delete (memberV1 as Partial<MeetRoomMemberDocument>).customPermissions;

			const migratedMember = transform!(memberV1);
			expect(migratedMember.customPermissions).toBeUndefined();
			expect(migratedMember.effectivePermissions).toEqual({
				...expectedCurrentEffectivePermissions,
				fileShare: false
			});
		});
	});

	describe('Room Member Migration Integration', () => {
		let migrationService: MigrationService;
		const testRoomIds: string[] = [];

		beforeAll(async () => {
			await startTestServer();
			migrationService = container.get(MigrationService);
		});

		afterAll(async () => {
			await MeetRoomMemberModel.collection.deleteMany({ roomId: { $in: testRoomIds } });
		});

		it('should migrate a legacy room member document from v1 to the current version', async () => {
			const roomId = `legacy-member-room-${Date.now()}`;
			const memberId = `legacy-member-${Date.now()}`;
			testRoomIds.push(roomId);

			await MeetRoomMemberModel.collection.insertOne(buildLegacyRoomMemberV1(roomId, memberId));
			await migrationService.runMigrations();

			const migratedMember = await MeetRoomMemberModel.collection.findOne({ roomId, memberId });
			expect(migratedMember).toBeTruthy();
			expect(migratedMember).toMatchObject({
				schemaVersion: INTERNAL_CONFIG.ROOM_MEMBER_SCHEMA_VERSION,
				memberId,
				roomId,
				baseRole: MeetRoomMemberRole.SPEAKER,
				effectivePermissions: expectedCurrentEffectivePermissions,
				customPermissions: expectedCurrentCustomPermissions
			});
			expect(migratedMember).not.toHaveProperty('effectivePermissions.canRecord');
			expect(migratedMember).not.toHaveProperty('effectivePermissions.canRetrieveRecordings');
			expect(migratedMember).not.toHaveProperty('customPermissions.canRecord');
		});

		it('should migrate a legacy room member document from v6 to the current version, granting the waiting room permissions by role', async () => {
			const roomId = `legacy-member-room-v6-${Date.now()}`;
			const moderatorId = `legacy-moderator-${Date.now()}`;
			const speakerId = `legacy-speaker-${Date.now()}`;
			testRoomIds.push(roomId);

			await MeetRoomMemberModel.collection.insertMany([
				buildLegacyRoomMemberV6(roomId, moderatorId, MeetRoomMemberRole.MODERATOR),
				buildLegacyRoomMemberV6(roomId, speakerId, MeetRoomMemberRole.SPEAKER)
			]);
			await migrationService.runMigrations();

			const moderator = await MeetRoomMemberModel.collection.findOne({ roomId, memberId: moderatorId });
			const speaker = await MeetRoomMemberModel.collection.findOne({ roomId, memberId: speakerId });
			expect(moderator).toMatchObject({
				schemaVersion: INTERNAL_CONFIG.ROOM_MEMBER_SCHEMA_VERSION,
				effectivePermissions: {
					...expectedCurrentEffectivePermissions,
					accessBypassLock: true,
					waitingParticipantAdmin: true,
					chatAdmin: true
				},
				customPermissions: { chatWrite: false }
			});
			expect(speaker).toMatchObject({
				schemaVersion: INTERNAL_CONFIG.ROOM_MEMBER_SCHEMA_VERSION,
				effectivePermissions: expectedCurrentEffectivePermissions,
				customPermissions: { chatWrite: false }
			});
		});

		it('should migrate a legacy room member document from v7 to the current version, granting chatAdmin by role', async () => {
			const roomId = `legacy-member-room-v7-${Date.now()}`;
			const moderatorId = `legacy-moderator-v7-${Date.now()}`;
			const speakerId = `legacy-speaker-v7-${Date.now()}`;
			testRoomIds.push(roomId);

			await MeetRoomMemberModel.collection.insertMany([
				buildLegacyRoomMemberV7(roomId, moderatorId, MeetRoomMemberRole.MODERATOR),
				buildLegacyRoomMemberV7(roomId, speakerId, MeetRoomMemberRole.SPEAKER)
			]);
			await migrationService.runMigrations();

			const moderator = await MeetRoomMemberModel.collection.findOne({ roomId, memberId: moderatorId });
			const speaker = await MeetRoomMemberModel.collection.findOne({ roomId, memberId: speakerId });
			expect(moderator).toMatchObject({
				schemaVersion: INTERNAL_CONFIG.ROOM_MEMBER_SCHEMA_VERSION,
				effectivePermissions: { ...expectedCurrentEffectivePermissions, chatAdmin: true },
				customPermissions: { chatWrite: false }
			});
			expect(speaker).toMatchObject({
				schemaVersion: INTERNAL_CONFIG.ROOM_MEMBER_SCHEMA_VERSION,
				effectivePermissions: expectedCurrentEffectivePermissions,
				customPermissions: { chatWrite: false }
			});
		});

		it('should migrate a legacy room member document from v8 to the current version, granting fileShare', async () => {
			const roomId = `legacy-member-room-v8-${Date.now()}`;
			const memberId = `legacy-speaker-v8-${Date.now()}`;
			testRoomIds.push(roomId);

			await MeetRoomMemberModel.collection.insertOne(
				buildLegacyRoomMemberV8(roomId, memberId, MeetRoomMemberRole.SPEAKER)
			);
			await migrationService.runMigrations();

			expect(await MeetRoomMemberModel.collection.findOne({ roomId, memberId })).toMatchObject({
				schemaVersion: INTERNAL_CONFIG.ROOM_MEMBER_SCHEMA_VERSION,
				effectivePermissions: expectedCurrentEffectivePermissions,
				customPermissions: { chatWrite: false }
			});
		});
	});
});
