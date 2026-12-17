import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { MeetRoomMemberTokenMetadata } from '@openvidu-meet/typings';
import { MeetRoomDeletionPolicyWithMeeting, MeetRoomMemberRole, MeetRoomMemberUIBadge } from '@openvidu-meet/typings';
import type { Express } from 'express';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { TokenService } from '../../../../src/services/token.service.js';
import { expectValidationError } from '../../../helpers/assertion-helpers.js';
import { disconnectFakeParticipants } from '../../../helpers/livekit-cli-helpers.js';
import {
	bulkDeleteRooms,
	createRoom,
	deleteAllRooms,
	deleteRoom,
	getFullPath,
	startTestServer
} from '../../../helpers/request-helpers.js';
import { setupSingleRoom } from '../../../helpers/test-scenarios.js';

let app: Express;

const DEPRECATED_KEYS = [
	'canRecord',
	'canRetrieveRecordings',
	'canDeleteRecordings',
	'canJoinMeeting',
	'canShareAccessLinks',
	'canMakeModerator',
	'canKickParticipants',
	'canEndMeeting',
	'canPublishVideo',
	'canPublishAudio',
	'canShareScreen',
	'canReadChat',
	'canWriteChat',
	'canChangeVirtualBackground'
];

const CURRENT_KEYS = [
	'recordingControl',
	'recordingList',
	'recordingPlay',
	'recordingDownload',
	'recordingDelete',
	'meetingJoin',
	'roomShareAccessLinks',
	'participantPromote',
	'participantKick',
	'meetingEnd',
	'mediaPublishVideo',
	'mediaPublishAudio',
	'mediaShareScreen',
	'chatRead',
	'chatWrite',
	'mediaChangeVirtualBackground'
];

const roomsPath = () => getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms`);

const rawGetRoom = (roomId: string) =>
	request(app)
		.get(`${roomsPath()}/${roomId}`)
		.query({ extraFields: 'roles' })
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY);

const putSpeakerPermissions = (roomId: string, permissions: Record<string, boolean>) =>
	request(app)
		.put(`${roomsPath()}/${roomId}/roles`)
		.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
		.send({ roles: { speaker: { permissions } } });

/**
 * Contract of the permission-name surface: requests accept any mix of the deprecated and the
 * current keys (contradictions are a 422) and responses carry BOTH key sets. This whole suite is
 * removed in 3.12.0 together with the deprecated keys.
 */
describe('Permission naming', () => {
	let roomId: string;

	beforeAll(async () => {
		app = await startTestServer();
		const room = await createRoom({ roomName: 'naming-room' });
		roomId = room.roomId;
	});

	afterAll(async () => {
		await disconnectFakeParticipants();
		await deleteAllRooms();
	});

	describe('Dual acceptance on input', () => {
		it('should accept a deprecated-keyed roles update and store it under the current keys', async () => {
			const response = await putSpeakerPermissions(roomId, { canRecord: true });
			expect(response.status).toBe(200);

			const roomResponse = await rawGetRoom(roomId);
			expect(roomResponse.body.roles.speaker.permissions.recordingControl).toBe(true);
		});

		it('should expand the deprecated retrieval flag to its whole replacement group', async () => {
			const response = await putSpeakerPermissions(roomId, { canRetrieveRecordings: false });
			expect(response.status).toBe(200);

			const permissions = (await rawGetRoom(roomId)).body.roles.speaker.permissions;
			expect(permissions.recordingList).toBe(false);
			expect(permissions.recordingPlay).toBe(false);
			expect(permissions.recordingDownload).toBe(false);
		});

		it('should grant every replacement key when the whole deprecated set is granted', async () => {
			// Start from a full denial written in current keys, so the grant below has to move every
			// replacement key rather than agree with whatever the role already held.
			const denial = await putSpeakerPermissions(roomId, Object.fromEntries(CURRENT_KEYS.map((k) => [k, false])));
			expect(denial.status).toBe(200);

			const response = await putSpeakerPermissions(
				roomId,
				Object.fromEntries(DEPRECATED_KEYS.map((key) => [key, true]))
			);
			expect(response.status).toBe(200);

			const permissions = (await rawGetRoom(roomId)).body.roles.speaker.permissions;

			for (const key of CURRENT_KEYS) {
				expect(permissions[key]).toBe(true);
			}
		});

		it('should accept a consistent mix of deprecated and current spellings', async () => {
			const response = await putSpeakerPermissions(roomId, { canRecord: true, recordingControl: true });
			expect(response.status).toBe(200);
		});

		it('should reject a contradicting deprecated/current pair with 422 citing both keys', async () => {
			const response = await putSpeakerPermissions(roomId, { canRecord: false, recordingControl: true });
			expect(response.status).toBe(422);

			const details = JSON.stringify(response.body.details ?? response.body);
			expect(details).toContain('canRecord');
			expect(details).toContain('recordingControl');
		});

		it('should reject a partially contradicted split group with 422', async () => {
			const response = await putSpeakerPermissions(roomId, {
				canRetrieveRecordings: true,
				recordingDownload: false
			});
			expectValidationError(response, 'roles.speaker.permissions.canRetrieveRecordings', 'Conflicting values');
		});
	});

	describe('Both key sets on output', () => {
		beforeAll(async () => {
			// Deterministic state: full grant except downloads.
			const response = await putSpeakerPermissions(roomId, {
				recordingList: true,
				recordingPlay: true,
				recordingDownload: false
			});
			expect(response.status).toBe(200);
		});

		it('should serve both key sets', async () => {
			const response = await rawGetRoom(roomId);
			expect(response.status).toBe(200);

			const permissions = response.body.roles.speaker.permissions;

			for (const key of CURRENT_KEYS) {
				expect(typeof permissions[key]).toBe('boolean');
			}

			// The split group collapses with AND into its deprecated flag.
			expect(permissions.recordingList).toBe(true);
			expect(permissions.recordingPlay).toBe(true);
			expect(permissions.recordingDownload).toBe(false);
			expect(permissions.canRetrieveRecordings).toBe(false);

			for (const key of DEPRECATED_KEYS) {
				expect(typeof permissions[key]).toBe('boolean');
			}
		});

		it('should serve the permissions born after the rename under their current names only, chatAdmin and fileShare included', async () => {
			const response = await rawGetRoom(roomId);

			for (const role of ['moderator', 'speaker'] as const) {
				const permissions = response.body.roles[role].permissions;

				for (const key of ['meetingRead', 'participantLowerHand', 'chatAdmin', 'fileShare']) {
					expect(typeof permissions[key]).toBe('boolean');
				}

				expect(
					Object.keys(permissions)
						.filter((key) => key.startsWith('can'))
						.sort()
				).toEqual([...DEPRECATED_KEYS].sort());
			}

			expect(response.body.roles.moderator.permissions.chatAdmin).toBe(true);
			expect(response.body.roles.speaker.permissions.chatAdmin).toBe(false);
			expect(response.body.roles.moderator.permissions.fileShare).toBe(true);
			expect(response.body.roles.speaker.permissions.fileShare).toBe(true);
		});

		it('should serialize member permissions with both key sets too', async () => {
			const createResponse = await request(app)
				.post(`${roomsPath()}/${roomId}/members`)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.set('x-extrafields', 'effectivePermissions')
				.send({
					name: 'Naming Member',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { canRecord: true }
				});
			expect(createResponse.status).toBe(201);
			// The partial custom overlay carries both spellings of the single key it overrides.
			expect(createResponse.body.customPermissions).toEqual({ recordingControl: true, canRecord: true });
			expect(createResponse.body.effectivePermissions.recordingControl).toBe(true);
			expect(createResponse.body.effectivePermissions.canRecord).toBe(true);
		});

		it('should omit the deprecated flag of a split group when the group is incomplete', async () => {
			const createResponse = await request(app)
				.post(`${roomsPath()}/${roomId}/members`)
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.send({
					name: 'Partial Group Member',
					baseRole: MeetRoomMemberRole.SPEAKER,
					customPermissions: { recordingPlay: true }
				});
			expect(createResponse.status).toBe(201);
			// play alone cannot be expressed as canRetrieveRecordings, so the deprecated flag is
			// absent instead of misleading an old client with a collapsed value.
			expect(createResponse.body.customPermissions).toEqual({ recordingPlay: true });
		});

		it('should serve both key sets in the room a deletion returns', async () => {
			const { room } = await setupSingleRoom(true);
			const response = await deleteRoom(
				room.roomId,
				{ withMeeting: MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS },
				{ xExtraFields: 'roles' }
			);
			expect(response.status).toBe(202);
			expect(response.body.room.roles.speaker.permissions).toMatchObject({ chatWrite: true, canWriteChat: true });
		});

		it('should serve both key sets in the rooms a bulk deletion returns', async () => {
			const { room } = await setupSingleRoom(true);
			const response = await bulkDeleteRooms(
				[room.roomId],
				MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS,
				undefined,
				undefined,
				undefined,
				{ xExtraFields: 'roles' }
			);
			expect(response.status).toBe(200);
			expect(response.body.deleted[0].room.roles.speaker.permissions).toMatchObject({
				chatWrite: true,
				canWriteChat: true
			});
		});
	});

	// Tokens are our own artifacts, not API requests: one minted before the rename carries the
	// deprecated permission keys inside its metadata and must keep validating; rejecting it would
	// kick every meeting in progress.
	describe('Tokens minted with the deprecated permission keys', () => {
		const mintDeprecatedKeyedToken = async (): Promise<string> => {
			const tokenService = container.get(TokenService);
			// The 14 deprecated keys, exactly as a pre-rename deployment embedded them.
			const deprecatedPermissions = Object.fromEntries(DEPRECATED_KEYS.map((key) => [key, true]));
			const metadata = {
				iat: Date.now(),
				roomId,
				permissions: deprecatedPermissions,
				badge: MeetRoomMemberUIBadge.OTHER
			} as unknown as MeetRoomMemberTokenMetadata;

			return tokenService.generateRoomMemberToken({ tokenMetadata: metadata });
		};

		const getRoomWithMemberToken = (token: string) =>
			request(app)
				.get(`${roomsPath()}/${roomId}`)
				.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, `Bearer ${token}`);

		it('should accept a deprecated-keyed token', async () => {
			const token = await mintDeprecatedKeyedToken();
			const response = await getRoomWithMemberToken(token);
			expect(response.status).toBe(200);
			expect(response.body.roomId).toBe(roomId);
		});
	});
});
