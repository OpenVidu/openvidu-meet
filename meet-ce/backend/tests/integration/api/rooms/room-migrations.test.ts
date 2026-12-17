import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
	MeetingEndAction,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout,
	MeetRoomStatus
} from '@openvidu-meet/typings';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { roomMigrations } from '../../../../src/migrations/room-migrations.js';
import { generateSchemaMigrationName } from '../../../../src/models/migration.model.js';
import {
	meetRoomCollectionName,
	MeetRoomDocument,
	MeetRoomModel
} from '../../../../src/models/mongoose-schemas/room.schema.js';
import { MigrationService } from '../../../../src/services/migration.service.js';
import { getRoomConfig, startTestServer, updateRoomConfig } from '../../../helpers/request-helpers.js';

// Legacy document builders used by integration tests.
// When ROOM_SCHEMA_VERSION increases, add one builder per legacy version that
// must still be migrated to the current one.

const buildLegacyRoomBase = (roomId: string) => ({
	roomId,
	roomName: 'Room',
	creationDate: Date.now(),
	status: MeetRoomStatus.OPEN,
	meetingEndAction: MeetingEndAction.NONE
});

const buildLegacyRoomV1 = (roomId: string) => ({
	schemaVersion: 1,
	...buildLegacyRoomBase(roomId),
	config: {
		chat: { enabled: true },
		recording: {
			enabled: true,
			allowAccessTo: 'admin_moderator_speaker'
		},
		virtualBackground: { enabled: true },
		e2ee: { enabled: false }
	},
	moderatorUrl: `/room/${roomId}?secret=123456`,
	speakerUrl: `/room/${roomId}?secret=abcdef`
});

const buildLegacyRoomV2 = (roomId: string) => ({
	schemaVersion: 2,
	...buildLegacyRoomBase(roomId),
	config: {
		chat: { enabled: true },
		recording: {
			enabled: true,
			layout: MeetRecordingLayout.GRID,
			encoding: MeetRecordingEncodingPreset.H264_720P_30,
			allowAccessTo: 'admin_moderator_speaker'
		},
		virtualBackground: { enabled: true },
		e2ee: { enabled: false },
		captions: { enabled: true },
		raiseHand: { enabled: true },
		reactions: { enabled: true }
	},
	moderatorUrl: `/room/${roomId}?secret=123456`,
	speakerUrl: `/room/${roomId}?secret=abcdef`
});

// v3 stored role permissions under the deprecated `can*` keys; v3→v4 renames them to the canonical
// moduleAbility scheme (and splits canRetrieveRecordings into list/play/download).
const buildLegacyRoomV3 = (roomId: string) => ({
	schemaVersion: 3,
	...buildLegacyRoomBase(roomId),
	owner: MEET_ENV.INITIAL_ADMIN_USER,
	config: {
		chat: { enabled: true },
		recording: {
			enabled: true,
			layout: MeetRecordingLayout.GRID,
			encoding: MeetRecordingEncodingPreset.H264_720P_30
		},
		virtualBackground: { enabled: true },
		e2ee: { enabled: false },
		captions: { enabled: true },
		raiseHand: { enabled: true },
		reactions: { enabled: true }
	},
	roles: {
		moderator: {
			permissions: {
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
			}
		},
		speaker: {
			permissions: {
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
			}
		}
	},
	access: {
		anonymous: {
			moderator: { enabled: true, url: `/room/${roomId}?secret=123456` },
			speaker: { enabled: true, url: `/room/${roomId}?secret=abcdef` },
			recording: { enabled: true, url: `/room/${roomId}/recordings?secret=fedcba` }
		},
		user: { enabled: false, url: `/room/${roomId}` }
	},
	rolesUpdatedAt: Date.now()
});

// Current-keyed permission sets every old room must end up with after the chain reaches the current
// version (they descend from the v2→v3 defaults, renamed and completed by v3→v4, which also fills in
// the permissions added after the rename — `meetingRead`, completed from the value of `meetingJoin`).
const expectedCurrentModeratorPermissions = {
	recordingControl: true,
	recordingList: true,
	recordingPlay: true,
	recordingDownload: true,
	recordingDelete: true,
	broadcastControl: false,
	broadcastEdit: false,
	meetingJoin: true,
	meetingRead: true,
	roomShareAccessLinks: true,
	participantPromote: true,
	participantKick: true,
	participantMute: false,
	participantLowerHand: true,
	participantSendReaction: true,
	accessBypassLock: true,
	waitingParticipantAdmin: true,
	meetingEnd: true,
	mediaPublishVideo: true,
	mediaPublishAudio: true,
	mediaShareScreen: true,
	chatRead: true,
	chatWrite: true,
	chatAdmin: true,
	fileShare: true,
	mediaChangeVirtualBackground: true
};

const expectedCurrentSpeakerPermissions = {
	recordingControl: false,
	recordingList: true,
	recordingPlay: true,
	recordingDownload: true,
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

/**
 * Single assertion function for migrated room documents in integration tests.
 * This ensures all fields are validated consistently across test cases, and serves
 * as a single source of truth for the expected final state of any migrated room
 * document (regardless of the original version).
 * Keep this aligned with the CURRENT room schema (not intermediate versions).
 */
const expectMigratedRoomToCurrentVersion = (migratedRoom: Record<string, unknown>, roomId: string) => {
	expect(migratedRoom).toMatchObject({
		schemaVersion: INTERNAL_CONFIG.ROOM_SCHEMA_VERSION,
		roomId,
		roomName: 'Room',
		owner: MEET_ENV.INITIAL_ADMIN_USER,
		creationDate: expect.any(Number),
		config: {
			chat: { enabled: true, persist: false, history: 'current_meeting' },
			file: { enabled: false },
			recording: {
				enabled: true,
				layout: MeetRecordingLayout.GRID,
				encoding: MeetRecordingEncodingPreset.H264_720P_30
			},
			broadcast: {
				enabled: false,
				destinations: [],
				layout: MeetRecordingLayout.GRID,
				encoding: MeetRecordingEncodingPreset.H264_720P_30
			},
			virtualBackground: { enabled: true },
			e2ee: { enabled: false },
			captions: {
				enabled: true
			},
			raiseHand: { enabled: true },
			reactions: { enabled: true }
		},
		roles: {
			moderator: {
				permissions: expectedCurrentModeratorPermissions
			},
			speaker: {
				permissions: expectedCurrentSpeakerPermissions
			}
		},
		access: {
			anonymous: {
				moderator: {
					enabled: true,
					url: `/room/${roomId}?secret=123456`
				},
				speaker: {
					enabled: true,
					url: `/room/${roomId}?secret=abcdef`
				},
				recording: {
					enabled: true,
					url: expect.stringContaining(`/room/${roomId}/recordings`)
				}
			},
			user: {
				enabled: false,
				url: `/room/${roomId}`
			}
		},
		rolesUpdatedAt: expect.any(Number),
		status: MeetRoomStatus.OPEN,
		meetingEndAction: MeetingEndAction.NONE
	});

	expect(migratedRoom).not.toHaveProperty('moderatorUrl');
	expect(migratedRoom).not.toHaveProperty('speakerUrl');
	expect(migratedRoom).not.toHaveProperty('config.recording.allowAccessTo');
	// The rename must leave no deprecated `can*` key behind in either role.
	expect(migratedRoom).not.toHaveProperty('roles.moderator.permissions.canRecord');
	expect(migratedRoom).not.toHaveProperty('roles.moderator.permissions.canRetrieveRecordings');
	expect(migratedRoom).not.toHaveProperty('roles.speaker.permissions.canRecord');
	expect(migratedRoom).not.toHaveProperty('roles.speaker.permissions.canRetrieveRecordings');
};

const withoutPermissionsStartingWith = (permissions: Record<string, boolean>, ...prefixes: string[]) =>
	Object.fromEntries(
		Object.entries(permissions).filter(([key]) => !prefixes.some((prefix) => key.startsWith(prefix)))
	);

// v7 is what 3.9.0 stores: the current shape without the live broadcast and waiting room permissions and
// without the live broadcast config.

const buildLegacyRoomV7 = (roomId: string) => ({
	schemaVersion: 7,
	...buildLegacyRoomBase(roomId),
	owner: MEET_ENV.INITIAL_ADMIN_USER,
	config: {
		chat: { enabled: true },
		recording: {
			enabled: true,
			layout: MeetRecordingLayout.GRID,
			encoding: MeetRecordingEncodingPreset.H264_720P_30
		},
		virtualBackground: { enabled: true },
		e2ee: { enabled: false },
		captions: { enabled: true },
		raiseHand: { enabled: true },
		reactions: { enabled: true }
	},
	roles: {
		moderator: {
			permissions: withoutPermissionsStartingWith(
				expectedCurrentModeratorPermissions,
				'broadcast',
				'accessBypassLock',
				'waitingParticipantAdmin',
				'chatAdmin',
				'fileShare'
			)
		},
		speaker: {
			permissions: withoutPermissionsStartingWith(
				expectedCurrentSpeakerPermissions,
				'broadcast',
				'accessBypassLock',
				'waitingParticipantAdmin',
				'chatAdmin',
				'fileShare'
			)
		}
	},
	access: {
		anonymous: {
			moderator: { enabled: true, url: `/room/${roomId}?secret=123456` },
			speaker: { enabled: true, url: `/room/${roomId}?secret=abcdef` },
			recording: { enabled: true, url: `/room/${roomId}/recordings?secret=ghijkl` }
		},
		user: { enabled: false, url: `/room/${roomId}` }
	},
	rolesUpdatedAt: Date.now()
});

// v9 is what the live broadcast builds store: the current shape without the waiting room config and
// permissions.
const buildLegacyRoomV9 = (roomId: string) => {
	const roomV7 = buildLegacyRoomV7(roomId);

	return {
		...roomV7,
		schemaVersion: 9,
		config: {
			...roomV7.config,
			broadcast: {
				enabled: false,
				destinations: [],
				layout: MeetRecordingLayout.GRID,
				encoding: MeetRecordingEncodingPreset.H264_720P_30
			}
		},
		broadcastDestinationUrls: {},
		roles: {
			moderator: {
				permissions: withoutPermissionsStartingWith(
					expectedCurrentModeratorPermissions,
					'accessBypassLock',
					'waitingParticipantAdmin',
					'chatAdmin',
					'fileShare'
				)
			},
			speaker: {
				permissions: withoutPermissionsStartingWith(
					expectedCurrentSpeakerPermissions,
					'accessBypassLock',
					'waitingParticipantAdmin',
					'chatAdmin',
					'fileShare'
				)
			}
		}
	};
};

// v10 is what the room lock builds store: the current shape without the chat saving setting.
const buildLegacyRoomV10 = (roomId: string) => {
	const roomV9 = buildLegacyRoomV9(roomId);

	return {
		...roomV9,
		schemaVersion: 10,
		roles: {
			moderator: {
				permissions: withoutPermissionsStartingWith(
					expectedCurrentModeratorPermissions,
					'chatAdmin',
					'fileShare'
				)
			},
			speaker: {
				permissions: withoutPermissionsStartingWith(expectedCurrentSpeakerPermissions, 'chatAdmin', 'fileShare')
			}
		},
		access: { ...roomV9.access, lock: { enabled: false } }
	};
};

// v11 is what the chat saving builds store: v10 with saving, without the history setting.
const buildLegacyRoomV11 = (roomId: string) => {
	const roomV10 = buildLegacyRoomV10(roomId);

	return {
		...roomV10,
		schemaVersion: 11,
		config: { ...roomV10.config, chat: { enabled: true, persist: false } }
	};
};

// v12 is what the builds before the meeting identity store: v11 with the chat history setting.
const buildLegacyRoomV12 = (roomId: string) => {
	const roomV11 = buildLegacyRoomV11(roomId);

	return {
		...roomV11,
		schemaVersion: 12,
		config: { ...roomV11.config, chat: { enabled: true, persist: false, history: 'current_meeting' } }
	};
};

// v13 is what the builds before the chat administration store: v12 with the meeting identity, without `chatAdmin`.
const buildLegacyRoomV13 = (roomId: string) => ({ ...buildLegacyRoomV12(roomId), schemaVersion: 13 });

// v14 is what the builds before file sharing store: v13 with the chat administration permission, without `fileShare`
// and without the file config.
const buildLegacyRoomV14 = (roomId: string) => {
	const roomV13 = buildLegacyRoomV13(roomId);

	return {
		...roomV13,
		schemaVersion: 14,
		roles: {
			moderator: {
				permissions: withoutPermissionsStartingWith(expectedCurrentModeratorPermissions, 'fileShare')
			},
			speaker: { permissions: withoutPermissionsStartingWith(expectedCurrentSpeakerPermissions, 'fileShare') }
		}
	};
};

describe('Room Schema Migrations', () => {
	/**
	 * Unit tests validate each transform independently.
	 * Add one test per room transform function.
	 */
	describe('Room Migration Transforms', () => {
		it('should transform room schema from v1 to v2', () => {
			const migrationName = generateSchemaMigrationName(meetRoomCollectionName, 1, 2);
			const transform = roomMigrations.get(migrationName);
			expect(transform).toBeDefined();

			const roomV1 = {
				schemaVersion: 1,
				roomId: 'room-v1',
				roomName: 'Room V1',
				creationDate: Date.now(),
				config: {
					chat: { enabled: true },
					recording: {
						enabled: true,
						allowAccessTo: 'admin_moderator_speaker'
					},
					virtualBackground: { enabled: true },
					e2ee: { enabled: false }
				},
				moderatorUrl: '/room/room-v1?secret=123456',
				speakerUrl: '/room/room-v1?secret=abcdef',
				status: MeetRoomStatus.OPEN,
				meetingEndAction: MeetingEndAction.NONE
			} as unknown as MeetRoomDocument;

			const migratedRoom = transform!(roomV1);
			expect(migratedRoom).toMatchObject({
				roomId: 'room-v1',
				roomName: 'Room V1',
				creationDate: expect.any(Number),
				config: {
					chat: { enabled: true },
					recording: {
						enabled: true,
						allowAccessTo: 'admin_moderator_speaker',
						layout: MeetRecordingLayout.GRID,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
					},
					virtualBackground: { enabled: true },
					e2ee: { enabled: false },
					captions: { enabled: true }
				},
				moderatorUrl: '/room/room-v1?secret=123456',
				speakerUrl: '/room/room-v1?secret=abcdef',
				status: MeetRoomStatus.OPEN,
				meetingEndAction: MeetingEndAction.NONE
			});
		});

		it('should transform room schema from v2 to v3', () => {
			const migrationName = generateSchemaMigrationName(meetRoomCollectionName, 2, 3);
			const transform = roomMigrations.get(migrationName);
			expect(transform).toBeDefined();

			const roomV2 = {
				schemaVersion: 2,
				roomId: 'room-v2',
				roomName: 'Room V2',
				creationDate: Date.now(),
				config: {
					chat: { enabled: true },
					recording: {
						enabled: true,
						layout: MeetRecordingLayout.GRID,
						encoding: MeetRecordingEncodingPreset.H264_720P_30,
						allowAccessTo: 'admin_moderator_speaker'
					},
					virtualBackground: { enabled: true },
					e2ee: { enabled: false },
					captions: { enabled: true },
					raiseHand: { enabled: true },
					reactions: { enabled: true }
				},
				moderatorUrl: '/room/room-v2?secret=123456',
				speakerUrl: '/room/room-v2?secret=abcdef',
				status: MeetRoomStatus.OPEN,
				meetingEndAction: MeetingEndAction.NONE
			} as unknown as MeetRoomDocument;

			const migratedRoom = transform!(roomV2);
			expect(migratedRoom).toMatchObject({
				roomId: 'room-v2',
				roomName: 'Room V2',
				owner: MEET_ENV.INITIAL_ADMIN_USER,
				creationDate: expect.any(Number),
				config: {
					chat: { enabled: true },
					recording: {
						enabled: true,
						layout: MeetRecordingLayout.GRID,
						encoding: MeetRecordingEncodingPreset.H264_720P_30
					},
					virtualBackground: { enabled: true },
					e2ee: { enabled: false },
					captions: { enabled: true },
					raiseHand: { enabled: true },
					reactions: { enabled: true }
				},
				roles: {
					moderator: {
						permissions: {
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
						}
					},
					speaker: {
						permissions: {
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
						}
					}
				},
				access: {
					anonymous: {
						moderator: {
							enabled: true,
							url: '/room/room-v2?secret=123456'
						},
						speaker: {
							enabled: true,
							url: '/room/room-v2?secret=abcdef'
						},
						recording: {
							enabled: true,
							url: expect.stringContaining('/room/room-v2/recordings')
						}
					},
					user: {
						enabled: false,
						url: '/room/room-v2'
					}
				},
				rolesUpdatedAt: expect.any(Number),
				status: MeetRoomStatus.OPEN,
				meetingEndAction: MeetingEndAction.NONE
			});
			expect(migratedRoom).not.toHaveProperty('moderatorUrl');
			expect(migratedRoom).not.toHaveProperty('speakerUrl');
			expect(migratedRoom).not.toHaveProperty('config.recording.allowAccessTo');
		});

		it('should transform room schema from v3 to v4 renaming permission keys to the current scheme', () => {
			const migrationName = generateSchemaMigrationName(meetRoomCollectionName, 3, 4);
			const transform = roomMigrations.get(migrationName);
			expect(transform).toBeDefined();

			const roomV3 = buildLegacyRoomV3('room-v3') as unknown as MeetRoomDocument;
			const migratedRoom = transform!(roomV3);

			expect(migratedRoom.roles.moderator.permissions).toEqual({
				...expectedCurrentModeratorPermissions,
				participantLowerHand: false,
				accessBypassLock: false,
				waitingParticipantAdmin: false,
				chatAdmin: false,
				fileShare: false
			});
			expect(migratedRoom.roles.speaker.permissions).toEqual({
				...expectedCurrentSpeakerPermissions,
				fileShare: false
			});
		});

		it('should transform room schema from v9 to v10 adding the lock, off, and granting its permissions to the moderator role', () => {
			const migrationName = generateSchemaMigrationName(meetRoomCollectionName, 9, 10);
			const transform = roomMigrations.get(migrationName);
			expect(transform).toBeDefined();

			const migratedRoom = transform!(buildLegacyRoomV9('room-v9') as unknown as MeetRoomDocument);

			expect(migratedRoom.access.lock).toEqual({ enabled: false });
			expect(migratedRoom.roles.moderator.permissions).toEqual({
				...expectedCurrentModeratorPermissions,
				chatAdmin: false,
				fileShare: false
			});
			expect(migratedRoom.roles.speaker.permissions).toEqual({
				...expectedCurrentSpeakerPermissions,
				fileShare: false
			});
		});

		it('should transform room schema from v13 to v14 granting chatAdmin to the moderator role and denying it to the speaker role', () => {
			const transform = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 13, 14));
			expect(transform).toBeDefined();

			const roomV13 = buildLegacyRoomV13('room-v13');
			roomV13.roles.speaker.permissions.participantKick = true;
			const migratedRoom = transform!(roomV13 as unknown as MeetRoomDocument);

			expect(migratedRoom.roles.moderator.permissions).toEqual({
				...expectedCurrentModeratorPermissions,
				fileShare: false
			});
			expect(migratedRoom.roles.speaker.permissions).toEqual({
				...expectedCurrentSpeakerPermissions,
				participantKick: true,
				fileShare: false
			});
		});

		it('should transform room schema from v14 to v15 turning files off and granting fileShare to both roles', () => {
			const transform = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 14, 15));
			expect(transform).toBeDefined();

			const roomV14 = buildLegacyRoomV14('room-v14');
			roomV14.roles.speaker.permissions.chatWrite = false;
			const migratedRoom = transform!(roomV14 as unknown as MeetRoomDocument);

			expect(migratedRoom.config.file).toEqual({ enabled: false });
			expect(migratedRoom.roles.moderator.permissions).toEqual(expectedCurrentModeratorPermissions);
			expect(migratedRoom.roles.speaker.permissions).toEqual({
				...expectedCurrentSpeakerPermissions,
				chatWrite: false
			});
		});
	});

	describe('Room Migration Transforms (chat saving)', () => {
		it('should set chat saving off on a room that existed before the upgrade, from v10 to v11', () => {
			const transform = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 10, 11))!;

			const migratedRoom = transform(buildLegacyRoomV10('room-v10') as unknown as MeetRoomDocument);

			expect(migratedRoom.config.chat).toEqual({ enabled: true, persist: false });
		});

		it('should show the current meeting to those who join a room that exists, from v11 to v12', () => {
			const transform = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 11, 12))!;

			const migratedRoom = transform(buildLegacyRoomV11('room-v11') as unknown as MeetRoomDocument);

			expect(migratedRoom.config.chat).toEqual({ enabled: true, persist: false, history: 'current_meeting' });
		});
	});

	describe('Room Migration Transforms (live captions)', () => {
		const transform = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 7, 8))!;
		const roomV7 = (e2eeEnabled: boolean) =>
			({
				schemaVersion: 7,
				roomId: 'room-v7',
				config: { e2ee: { enabled: e2eeEnabled }, captions: { enabled: true } }
			}) as unknown as MeetRoomDocument;

		it('should turn live captions off in a room with encryption on, from v7 to v8', () => {
			expect(transform(roomV7(true)).config.captions).toEqual({ enabled: false });
		});

		it('should leave live captions on in a room without encryption, from v7 to v8', () => {
			expect(transform(roomV7(false)).config.captions).toEqual({ enabled: true });
		});
	});

	describe('Room Migration Integration', () => {
		let migrationService: MigrationService;
		const testRoomIds: string[] = [];

		beforeAll(async () => {
			await startTestServer();
			migrationService = container.get(MigrationService);
		});

		afterAll(async () => {
			await MeetRoomModel.collection.deleteMany({ roomId: { $in: testRoomIds } });
		});

		// Integration tests validate that any legacy version reaches the CURRENT version.
		// Keep one case per supported legacy version in this matrix.
		it.each([
			{ fromVersion: 1, buildDocument: buildLegacyRoomV1 },
			{ fromVersion: 2, buildDocument: buildLegacyRoomV2 },
			{ fromVersion: 3, buildDocument: buildLegacyRoomV3 },
			{ fromVersion: 7, buildDocument: buildLegacyRoomV7 },
			{ fromVersion: 9, buildDocument: buildLegacyRoomV9 },
			{ fromVersion: 10, buildDocument: buildLegacyRoomV10 },
			{ fromVersion: 11, buildDocument: buildLegacyRoomV11 },
			{ fromVersion: 12, buildDocument: buildLegacyRoomV12 },
			{ fromVersion: 13, buildDocument: buildLegacyRoomV13 },
			{ fromVersion: 14, buildDocument: buildLegacyRoomV14 }
		])(
			'should migrate a legacy room document from v$fromVersion to the current version',
			async ({ buildDocument }) => {
				const roomId = `legacy-room-${Date.now()}`;
				testRoomIds.push(roomId);

				await MeetRoomModel.collection.insertOne(buildDocument(roomId));
				await migrationService.runMigrations();

				const migratedRoom = await MeetRoomModel.collection.findOne({ roomId });
				expect(migratedRoom).toBeTruthy();
				expectMigratedRoomToCurrentVersion(migratedRoom as Record<string, unknown>, roomId);
			}
		);

		it('should show the current meeting once saving is turned on in a room that existed before the setting', async () => {
			const roomId = `legacy-room-history-${Date.now()}`;
			testRoomIds.push(roomId);
			await MeetRoomModel.collection.insertOne(buildLegacyRoomV11(roomId));
			await migrationService.runMigrations();

			const update = await updateRoomConfig(roomId, { chat: { enabled: true, persist: true } });

			expect(update.status).toBe(200);
			expect((await getRoomConfig(roomId)).body.chat).toEqual({
				enabled: true,
				persist: true,
				history: 'current_meeting'
			});
		});

		it('should migrate every legacy room when there are more of them than one batch holds', async () => {
			const roomIds = Array.from({ length: 120 }, (_, index) => `legacy-batch-room-${Date.now()}-${index}`);
			testRoomIds.push(...roomIds);

			await MeetRoomModel.collection.insertMany(roomIds.map(buildLegacyRoomV7));
			await migrationService.runMigrations();

			const migrated = await MeetRoomModel.collection.find({ roomId: { $in: roomIds } }).toArray();
			expect(migrated).toHaveLength(120);
			expect(migrated.every((room) => room.schemaVersion === INTERNAL_CONFIG.ROOM_SCHEMA_VERSION)).toBe(true);
		});

		it('should refuse to start on rooms written by a newer version of Meet', async () => {
			const roomId = `future-room-${Date.now()}`;
			testRoomIds.push(roomId);
			await MeetRoomModel.collection.insertOne({
				...buildLegacyRoomV7(roomId),
				schemaVersion: INTERNAL_CONFIG.ROOM_SCHEMA_VERSION + 1
			});

			try {
				await expect(migrationService.runMigrations()).rejects.toThrow(
					`Collection ${meetRoomCollectionName} has schemaVersion ${INTERNAL_CONFIG.ROOM_SCHEMA_VERSION + 1}, ` +
						`which is higher than expected ${INTERNAL_CONFIG.ROOM_SCHEMA_VERSION}`
				);
			} finally {
				await MeetRoomModel.collection.deleteOne({ roomId });
			}
		});

		it('should refuse to start when a legacy room cannot be migrated, leaving it as it was', async () => {
			const roomId = `broken-room-${Date.now()}`;
			testRoomIds.push(roomId);
			const { config: _config, ...brokenRoom } = buildLegacyRoomV7(roomId);
			await MeetRoomModel.collection.insertOne(brokenRoom);

			try {
				await expect(migrationService.runMigrations()).rejects.toThrow('did not complete successfully');
				expect((await MeetRoomModel.collection.findOne({ roomId }))?.schemaVersion).toBe(7);
			} finally {
				await MeetRoomModel.collection.deleteOne({ roomId });
			}

			await expect(migrationService.runMigrations()).resolves.toBeUndefined();
		});
	});
});
