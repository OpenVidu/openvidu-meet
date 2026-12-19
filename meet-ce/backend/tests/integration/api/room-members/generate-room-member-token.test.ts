import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { TrackSource } from '@livekit/protocol';
import {
	MeetParticipantModerationAction,
	MeetRoomMember,
	MeetRoomMemberPermissions,
	MeetRoomMemberRole,
	MeetRoomMemberTokenMetadata,
	MeetRoomMemberUIBadge,
	MeetRoomRoles,
	MeetRoomStatus,
	MeetUserRole,
	normalizePermissions
} from '@openvidu-meet/typings';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { TokenService } from '../../../../src/services/token.service.js';
import {
	errorAnonymousAccessDisabled,
	errorInsufficientPermissions,
	errorInvalidRoomSecret,
	errorInvalidToken,
	errorParticipantNotFound,
	errorRoomClosed,
	errorRoomMemberNotFound,
	errorRoomNotFound
} from '../../../../src/models/error.model.js';
import { MeetRoomMemberModel } from '../../../../src/models/mongoose-schemas/room-member.schema.js';
import {
	dataTopicsOf,
	expectMeetError,
	expectValidationError,
	expectValidRoomMemberTokenResponse
} from '../../../helpers/assertion-helpers.js';
import {
	disconnectFakeParticipants,
	joinFakeParticipant,
	updateParticipantMetadata
} from '../../../helpers/livekit-cli-helpers.js';
import {
	createRoom,
	createRoomMember,
	deleteAllRooms,
	deleteAllUsers,
	deleteRoomMember,
	endMeeting,
	generateRoomMemberToken,
	generateRoomMemberTokenRequest,
	getFullPath,
	startTestServer,
	updateParticipant,
	updateRoomAccessConfig,
	updateRoomMember,
	updateRoomRoles,
	updateRoomStatus,
	updateUserRole
} from '../../../helpers/request-helpers.js';
import {
	guestSecretOf,
	setupSingleRoom,
	setupTestUsers,
	setupTestUsersForRoom,
	setupUser
} from '../../../helpers/test-scenarios.js';
import { waitForParticipantMediaState } from '../../../helpers/wait-helpers.js';
import { RoomData, RoomTestUsers, TestUsers } from '../../../interfaces/scenarios.js';

// Token metadata carries the current permission keys from this phase on (the API accepts the
// deprecated spellings on input, but never emits them inside tokens).
const allPermissions: MeetRoomMemberPermissions = {
	recordingControl: true,
	recordingList: true,
	recordingPlay: true,
	recordingDownload: true,
	recordingDelete: true,
	broadcastControl: true,
	broadcastEdit: true,
	meetingJoin: true,
	meetingRead: true,
	roomShareAccessLinks: true,
	participantPromote: true,
	participantKick: true,
	participantMute: true,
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

const recordingReadOnlyPermissions: MeetRoomMemberPermissions = {
	recordingControl: false,
	recordingList: true,
	recordingPlay: true,
	recordingDownload: true,
	recordingDelete: false,
	broadcastControl: false,
	broadcastEdit: false,
	meetingJoin: false,
	meetingRead: false,
	roomShareAccessLinks: false,
	participantPromote: false,
	participantKick: false,
	participantMute: false,
	participantLowerHand: false,
	participantSendReaction: false,
	accessBypassLock: false,
	waitingParticipantAdmin: false,
	meetingEnd: false,
	mediaPublishVideo: false,
	mediaPublishAudio: false,
	mediaShareScreen: false,
	chatRead: false,
	chatWrite: false,
	chatAdmin: false,
	fileShare: false,
	mediaChangeVirtualBackground: false
};

const noPermissions: MeetRoomMemberPermissions = {
	recordingControl: false,
	recordingList: false,
	recordingPlay: false,
	recordingDownload: false,
	recordingDelete: false,
	broadcastControl: false,
	broadcastEdit: false,
	meetingJoin: false,
	meetingRead: false,
	roomShareAccessLinks: false,
	participantPromote: false,
	participantKick: false,
	participantMute: false,
	participantLowerHand: false,
	participantSendReaction: false,
	accessBypassLock: false,
	waitingParticipantAdmin: false,
	meetingEnd: false,
	mediaPublishVideo: false,
	mediaPublishAudio: false,
	mediaShareScreen: false,
	chatRead: false,
	chatWrite: false,
	chatAdmin: false,
	fileShare: false,
	mediaChangeVirtualBackground: false
};

const mergePermissions = (
	first: MeetRoomMemberPermissions,
	second: MeetRoomMemberPermissions
): MeetRoomMemberPermissions => {
	const merged = { ...noPermissions };

	for (const key of Object.keys(merged) as Array<keyof MeetRoomMemberPermissions>) {
		merged[key] = first[key] || second[key];
	}

	return merged;
};

describe('Room Members API Tests', () => {
	let roomData: RoomData;
	let roomId: string;
	let roomRoles: MeetRoomRoles;

	let roomUsers: RoomTestUsers;
	let testUsers: TestUsers;

	let tokenService: TokenService;
	let livekitService: LiveKitService;

	const getRawToken = (token: string) => token.replace(/^Bearer\s+/i, '');

	beforeAll(async () => {
		await startTestServer();
		tokenService = container.get(TokenService);
		livekitService = container.get(LiveKitService);

		roomData = await setupSingleRoom();
		roomId = roomData.room.roomId;
		roomRoles = roomData.room.roles;

		roomData = await setupTestUsersForRoom(roomData);
		roomUsers = roomData.users!;
		testUsers = await setupTestUsers();
	});

	afterEach(async () => {
		// End the meeting for further tests
		// Note: We need to generate a new moderator token since some tests modify the room roles or anonymous config,
		// which invalidate the previous moderator token.
		roomData.moderatorToken = await generateRoomMemberToken(roomId, {
			secret: roomData.moderatorSecret
		});
		await endMeeting(roomId, roomData.moderatorToken);
	});

	afterAll(async () => {
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await deleteAllUsers();
	});

	describe('Generate Room Member Token Tests', () => {
		it('should generate anonymous moderator token when anonymous.moderator.enabled is true', async () => {
			// Enable anonymous moderator access
			await updateRoomAccessConfig(roomId, {
				anonymous: {
					moderator: { enabled: true }
				}
			});

			const response = await generateRoomMemberTokenRequest(roomId, { secret: roomData.moderatorSecret });
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: roomRoles.moderator.permissions
			});
		});

		it('should fail to generate anonymous moderator token when anonymous.moderator.enabled is false', async () => {
			// Disable anonymous moderator access
			await updateRoomAccessConfig(roomId, {
				anonymous: {
					moderator: { enabled: false }
				}
			});

			const response = await generateRoomMemberTokenRequest(roomId, { secret: roomData.moderatorSecret });
			expectMeetError(response, errorAnonymousAccessDisabled(roomId, MeetRoomMemberRole.MODERATOR));

			// Enable anonymous moderator access for further tests
			await updateRoomAccessConfig(roomId, {
				anonymous: {
					moderator: { enabled: true }
				}
			});
		});

		it('should generate anonymous speaker token when anonymous.speaker.enabled is true', async () => {
			// Enable anonymous speaker access
			await updateRoomAccessConfig(roomId, {
				anonymous: {
					speaker: { enabled: true }
				}
			});

			const response = await generateRoomMemberTokenRequest(roomId, { secret: roomData.speakerSecret });
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions: roomRoles.speaker.permissions
			});
		});

		it('should fail to generate anonymous speaker token when anonymous.speaker.enabled is false', async () => {
			// Disable anonymous speaker access
			await updateRoomAccessConfig(roomId, {
				anonymous: {
					speaker: { enabled: false }
				}
			});

			const response = await generateRoomMemberTokenRequest(roomId, { secret: roomData.speakerSecret });
			expectMeetError(response, errorAnonymousAccessDisabled(roomId, MeetRoomMemberRole.SPEAKER));

			// Enable anonymous speaker access again: the same secret works with the speaker permissions
			await updateRoomAccessConfig(roomId, {
				anonymous: {
					speaker: { enabled: true }
				}
			});

			const reenabledResponse = await generateRoomMemberTokenRequest(roomId, { secret: roomData.speakerSecret });
			expectValidRoomMemberTokenResponse(reenabledResponse, {
				roomId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions: roomRoles.speaker.permissions
			});
		});

		it('should generate read-only recording token when anonymous.recording.enabled is true', async () => {
			expect(roomData.recordingSecret).toBeDefined();
			const recordingSecret = roomData.recordingSecret!;

			await updateRoomAccessConfig(roomId, {
				anonymous: {
					recording: { enabled: true }
				}
			});

			const response = await generateRoomMemberTokenRequest(roomId, { secret: recordingSecret });
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions: recordingReadOnlyPermissions
			});
		});

		it('should fail to generate recording token when anonymous.recording.enabled is false', async () => {
			expect(roomData.recordingSecret).toBeDefined();
			const recordingSecret = roomData.recordingSecret!;

			await updateRoomAccessConfig(roomId, {
				anonymous: {
					recording: { enabled: false }
				}
			});

			const response = await generateRoomMemberTokenRequest(roomId, { secret: recordingSecret });
			expectMeetError(response, errorAnonymousAccessDisabled(roomId, 'recording'));

			await updateRoomAccessConfig(roomId, {
				anonymous: {
					recording: { enabled: true }
				}
			});
		});

		it('should fail to generate recording token for joining meeting', async () => {
			expect(roomData.recordingSecret).toBeDefined();
			const recordingSecret = roomData.recordingSecret!;

			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: recordingSecret,
				joinMeeting: true,
				participantName: 'Recording Viewer'
			});

			expectMeetError(response, errorInsufficientPermissions());
		});

		it('should fail to generate token when secret is invalid', async () => {
			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: 'invalid-secret'
			});
			expectMeetError(response, errorInvalidRoomSecret(roomId));
		});

		it('should generate token for ADMIN user', async () => {
			// Generate token without specifying secret (should use ADMIN privileges)
			const response = await generateRoomMemberTokenRequest(roomId, {}, testUsers.admin.accessToken);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				userId: testUsers.admin.user.userId,
				badge: MeetRoomMemberUIBadge.ADMIN,
				permissions: allPermissions // ADMIN users should have all permissions
			});
		});

		it('should generate token for room owner', async () => {
			// Create room with the user as owner
			const roomWithOwner = await createRoom({}, testUsers.roomManager.accessToken);

			// Generate token for the room owner
			const response = await generateRoomMemberTokenRequest(
				roomWithOwner.roomId,
				{},
				testUsers.roomManager.accessToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId: roomWithOwner.roomId,
				userId: testUsers.roomManager.user.userId,
				badge: MeetRoomMemberUIBadge.OWNER,
				permissions: allPermissions // Room owner should have all permissions
			});
		});

		it('should generate token holding every permission for the room owner when the moderator role denies one', async () => {
			const roomWithOwner = await createRoom(
				{ roles: { moderator: { permissions: { recordingControl: false } } } },
				testUsers.roomManager.accessToken
			);

			const response = await generateRoomMemberTokenRequest(
				roomWithOwner.roomId,
				{},
				testUsers.roomManager.accessToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId: roomWithOwner.roomId,
				userId: testUsers.roomManager.user.userId,
				badge: MeetRoomMemberUIBadge.OWNER,
				permissions: allPermissions
			});
		});

		it('should generate token for user room member', async () => {
			// Generate token without specifying secret
			const response = await generateRoomMemberTokenRequest(roomId, {}, roomUsers.roomManagerMember.accessToken);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				userId: roomUsers.roomManagerMember.user.userId,
				memberId: roomUsers.roomManagerMember.user.userId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: roomRoles.moderator.permissions
			});
		});

		it('should generate token for user non-member when user access is enabled', async () => {
			// Enable user access for the room
			await updateRoomAccessConfig(roomId, {
				user: {
					enabled: true
				}
			});

			const response = await generateRoomMemberTokenRequest(roomId, {}, testUsers.roomMember.accessToken);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				userId: testUsers.roomMember.user.userId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions: roomRoles.speaker.permissions
			});
			expect(response.body.memberId).toBeUndefined();

			// Disable user access after test
			await updateRoomAccessConfig(roomId, {
				user: {
					enabled: false
				}
			});
		});

		it('should generate token for identified guest room member', async () => {
			// Create identified guest room member
			const createResponse = await createRoomMember(roomId, {
				name: 'Identified Guest',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;
			const secret = guestSecretOf(createResponse.body);

			const response = await generateRoomMemberTokenRequest(roomId, {
				secret
			});
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				memberId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions: roomRoles.speaker.permissions
			});
		});

		describe('identified guest links', () => {
			const createGuest = async (targetRoomId = roomId) => {
				const createResponse = await createRoomMember(targetRoomId, {
					name: 'Linked Guest',
					baseRole: MeetRoomMemberRole.MODERATOR
				});
				const member = createResponse.body as MeetRoomMember;
				return { memberId: member.memberId, secret: guestSecretOf(member) };
			};

			it('should give each guest a secret made of its memberId, a hyphen and a random part', async () => {
				const first = await createGuest();
				const second = await createGuest();

				expect(first.secret).toMatch(new RegExp(`^${first.memberId}-[0-9a-f]{10}$`));
				expect(second.secret).toMatch(new RegExp(`^${second.memberId}-[0-9a-f]{10}$`));
				expect(first.secret.slice(first.memberId.length)).not.toBe(second.secret.slice(second.memberId.length));
			});

			it('should refuse the memberId of a guest as secret', async () => {
				const { memberId } = await createGuest();

				const response = await generateRoomMemberTokenRequest(roomId, { secret: memberId });
				expectMeetError(response, errorRoomMemberNotFound(roomId, memberId));
			});

			it('should refuse a wrong random part with the same response as an unknown guest', async () => {
				const { memberId } = await createGuest();

				const wrongPart = await generateRoomMemberTokenRequest(roomId, { secret: `${memberId}-0123456789` });
				const unknownGuest = await generateRoomMemberTokenRequest(roomId, {
					secret: 'guest-0000000000-0123456789'
				});
				expectMeetError(wrongPart, errorRoomMemberNotFound(roomId, memberId));
				expectMeetError(unknownGuest, errorRoomMemberNotFound(roomId, 'guest-0000000000'));
			});

			it('should keep accepting the memberId of a guest whose stored link carries it', async () => {
				const { memberId } = await createGuest();
				await MeetRoomMemberModel.updateOne(
					{ roomId, memberId },
					{ accessUrl: `/room/${roomId}?secret=${memberId}` }
				);

				const response = await generateRoomMemberTokenRequest(roomId, { secret: memberId });
				expectValidRoomMemberTokenResponse(response, {
					roomId,
					memberId,
					badge: MeetRoomMemberUIBadge.MODERATOR,
					permissions: roomRoles.moderator.permissions
				});
			});

			it('should refuse the secret of a guest of another room', async () => {
				const otherRoom = await createRoom();
				const { memberId, secret } = await createGuest(otherRoom.roomId);

				const response = await generateRoomMemberTokenRequest(roomId, { secret });
				expectMeetError(response, errorRoomMemberNotFound(roomId, memberId));
			});

			it('should refuse the secret of a removed guest', async () => {
				const { memberId, secret } = await createGuest();
				expect((await deleteRoomMember(roomId, memberId)).status).toBe(200);

				const response = await generateRoomMemberTokenRequest(roomId, { secret });
				expectMeetError(response, errorRoomMemberNotFound(roomId, memberId));
			});
		});

		it('should generate token with custom permissions for room member', async () => {
			// Create room member with custom permissions
			const createResponse = await createRoomMember(roomId, {
				name: 'Custom Member',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					recordingControl: true,
					recordingDelete: true,
					broadcastControl: true,
					broadcastEdit: true,
					participantKick: true
				}
			});
			const memberId = createResponse.body.memberId;
			const secret = guestSecretOf(createResponse.body);
			const permissions = createResponse.body.effectivePermissions;

			const response = await generateRoomMemberTokenRequest(roomId, {
				secret
			});
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				memberId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions
			});
		});

		it('should grant LiveKit canPublishData when chatWrite is enabled', async () => {
			// Chat is the only thing participants publish over the data channel, so chatWrite is
			// enforced server-side through the LiveKit canPublishData grant, not just the frontend UI.
			const createResponse = await createRoomMember(roomId, {
				name: 'Chat Writer',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatRead: true, chatWrite: true }
			});
			const secret = guestSecretOf(createResponse.body);

			const token = await generateRoomMemberToken(roomId, {
				secret,
				joinMeeting: true,
				participantName: 'Chat Writer'
			});
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(token));
			expect(claims.video?.canPublishData).toBe(true);
		});

		it('should deny LiveKit canPublishData when chatWrite is disabled', async () => {
			// The read-only member can still receive chat (subscribe), but the SFU rejects any data it
			// tries to publish — closing the client-side bypass of publishing chat directly.
			const createResponse = await createRoomMember(roomId, {
				name: 'Chat Reader',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatRead: true, chatWrite: false }
			});
			const secret = guestSecretOf(createResponse.body);

			const token = await generateRoomMemberToken(roomId, {
				secret,
				joinMeeting: true,
				participantName: 'Chat Reader'
			});
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(token));
			expect(claims.video?.canPublishData).toBe(false);
		});

		it('should deny LiveKit canPublishData when chatWrite is enabled but chatRead is not', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Blind Writer',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatRead: false, chatWrite: true }
			});
			const secret = guestSecretOf(createResponse.body);

			const token = await generateRoomMemberToken(roomId, {
				secret,
				joinMeeting: true,
				participantName: 'Blind Writer'
			});
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(token));
			expect(claims.video?.canPublishData).toBe(false);
		});

		it('should deny LiveKit canPublishData to a moderator of a room with chat disabled', async () => {
			const roomWithoutChat = await setupSingleRoom(false, 'NO_CHAT_ROOM', { chat: { enabled: false } });

			const token = await generateRoomMemberToken(roomWithoutChat.room.roomId, {
				secret: roomWithoutChat.moderatorSecret,
				joinMeeting: true,
				participantName: 'Moderator'
			});
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(token));
			expect(claims.video?.canPublishData).toBe(false);
		});

		it('should carry the data topics of a speaker who writes the chat, with no transcription', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Chat Writer',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatRead: true, chatWrite: true }
			});

			const token = await generateRoomMemberToken(roomId, {
				secret: guestSecretOf(createResponse.body),
				joinMeeting: true,
				participantName: 'Chat Writer'
			});

			expect(dataTopicsOf(tokenService.getClaimsIgnoringExpiration(getRawToken(token)))).toEqual({
				publish: ['chat.all.*'],
				subscribe: ['meet.all.*', 'chat.all.*']
			});
		});

		it('should carry the waiting notices topic of a moderator, and the two chats they write', async () => {
			const token = await generateRoomMemberToken(roomId, {
				secret: roomData.moderatorSecret,
				joinMeeting: true,
				participantName: 'Moderator'
			});

			expect(dataTopicsOf(tokenService.getClaimsIgnoringExpiration(getRawToken(token)))).toEqual({
				publish: ['chat.all.*', 'chat.moderators.*'],
				subscribe: ['meet.all.*', 'meet.waitingAdmins.*', 'chat.all.*', 'chat.moderators.*']
			});
		});

		it('should carry only the signals of the server for a moderator of a room with chat disabled', async () => {
			const roomWithoutChat = await setupSingleRoom(false, 'NO_CHAT_ROOM', { chat: { enabled: false } });

			const token = await generateRoomMemberToken(roomWithoutChat.room.roomId, {
				secret: roomWithoutChat.moderatorSecret,
				joinMeeting: true,
				participantName: 'Moderator'
			});

			expect(dataTopicsOf(tokenService.getClaimsIgnoringExpiration(getRawToken(token)))).toEqual({
				publish: [],
				subscribe: ['meet.all.*', 'meet.waitingAdmins.*']
			});
		});

		it('should fail to generate token when room does not exist', async () => {
			const response = await generateRoomMemberTokenRequest('non-existent-room-id', {
				secret: roomData.moderatorSecret
			});
			expectMeetError(response, errorRoomNotFound('non-existent-room-id'));
		});

		it('should answer that the room does not exist to an identified guest secret of a room that does not exist', async () => {
			const response = await generateRoomMemberTokenRequest('non-existent-room-id', {
				secret: 'guest-abc-0123456789'
			});
			expectMeetError(response, errorRoomNotFound('non-existent-room-id'));
		});

		it('should give a signed-in user without access to the room only what the recording link grants', async () => {
			const noUserAccessRoom = await setupSingleRoom(false, 'NO_USER_ACCESS', undefined, {
				user: { enabled: false },
				anonymous: { recording: { enabled: true } }
			});
			const userData = await setupUser({
				userId: `usr_${Date.now()}`,
				name: 'Outsider',
				password: 'password123',
				role: MeetUserRole.ROOM_MEMBER
			});

			const response = await generateRoomMemberTokenRequest(
				noUserAccessRoom.room.roomId,
				{ secret: noUserAccessRoom.recordingSecret! },
				userData.accessToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId: noUserAccessRoom.room.roomId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions: recordingReadOnlyPermissions
			});
		});

		it('should combine permissions when using ADMIN access token and recording secret', async () => {
			expect(roomData.recordingSecret).toBeDefined();
			const response = await generateRoomMemberTokenRequest(
				roomId,
				{ secret: roomData.recordingSecret! },
				testUsers.admin.accessToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				userId: testUsers.admin.user.userId,
				badge: MeetRoomMemberUIBadge.ADMIN,
				permissions: allPermissions
			});
		});

		it('should combine permissions when using ADMIN access token and identified guest secret', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Identified Guest',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					participantKick: true,
					recordingDelete: true
				}
			});
			const guestMemberId = createResponse.body.memberId as string;

			const response = await generateRoomMemberTokenRequest(
				roomId,
				{ secret: guestSecretOf(createResponse.body) },
				testUsers.admin.accessToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				memberId: guestMemberId,
				userId: testUsers.admin.user.userId,
				badge: MeetRoomMemberUIBadge.ADMIN,
				permissions: allPermissions
			});
		});

		it('should combine permissions when using room member access token and recording secret', async () => {
			const userData = await setupUser({
				userId: `usr_${Date.now()}`,
				name: 'Test User',
				password: 'password123',
				role: MeetUserRole.ROOM_MANAGER
			});

			const createResponse = await createRoomMember(roomId, {
				userId: userData.user.userId,
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					recordingList: false,
					recordingPlay: false,
					recordingDownload: false,
					recordingDelete: true,
					broadcastControl: true,
					broadcastEdit: true,
					meetingJoin: false,
					mediaPublishVideo: false,
					mediaPublishAudio: false,
					mediaShareScreen: false,
					chatRead: false,
					chatWrite: false,
					chatAdmin: false,
					fileShare: false,
					mediaChangeVirtualBackground: false
				}
			});
			const memberPermissions = createResponse.body.effectivePermissions as MeetRoomMemberPermissions;
			const expectedPermissions = mergePermissions(memberPermissions, recordingReadOnlyPermissions);

			expect(roomData.recordingSecret).toBeDefined();
			const response = await generateRoomMemberTokenRequest(
				roomId,
				{ secret: roomData.recordingSecret! },
				userData.accessToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				userId: userData.user.userId,
				memberId: userData.user.userId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions: expectedPermissions
			});
		});

		it('should combine permissions when using room member access token and identified guest secret', async () => {
			const userData = await setupUser({
				userId: `usr_${Date.now()}`,
				name: 'Test User',
				password: 'password123',
				role: MeetUserRole.ROOM_MANAGER
			});

			const createRoomManagerMemberResponse = await createRoomMember(roomId, {
				userId: userData.user.userId,
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					recordingControl: true,
					recordingDelete: true,
					broadcastControl: true,
					broadcastEdit: true,
					roomShareAccessLinks: true,
					participantPromote: true,
					participantKick: true,
					participantMute: true,
					participantLowerHand: true,
					accessBypassLock: true,
					waitingParticipantAdmin: true,
					chatAdmin: true,
					meetingEnd: true
				}
			});
			const roomManagerMemberPermissions = createRoomManagerMemberResponse.body
				.effectivePermissions as MeetRoomMemberPermissions;

			const createGuestResponse = await createRoomMember(roomId, {
				name: 'Guest Merge Source',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					recordingControl: true,
					mediaPublishAudio: false
				}
			});
			const guestMemberId = createGuestResponse.body.memberId as string;
			const guestPermissions = createGuestResponse.body.effectivePermissions as MeetRoomMemberPermissions;
			const expectedPermissions = mergePermissions(roomManagerMemberPermissions, guestPermissions);

			const response = await generateRoomMemberTokenRequest(
				roomId,
				{ secret: guestSecretOf(createGuestResponse.body) },
				userData.accessToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				memberId: guestMemberId,
				userId: userData.user.userId,
				// Should get moderator badge because they will have all permissions of a moderator
				// due to the custom permissions set when creating the user member
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: expectedPermissions
			});
		});

		it('should generate normal token when not specifying joinMeeting', async () => {
			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: roomData.moderatorSecret
			});
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: roomRoles.moderator.permissions,
				joinMeeting: false
			});
		});

		it('should generate token for joining meeting when specifying joinMeeting true and participantName', async () => {
			const participantName = 'Alice Smith';
			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: roomData.moderatorSecret,
				joinMeeting: true,
				participantName
			});
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: roomRoles.moderator.permissions,
				joinMeeting: true,
				participantName,
				participantIdentityPrefix: 'alice_smith'
			});
		});

		it('keeps the identity made from a long name within what LiveKit accepts', async () => {
			const { room, moderatorSecret } = await setupSingleRoom();
			const participantName = 'a'.repeat(300);
			const response = await generateRoomMemberTokenRequest(room.roomId, {
				secret: moderatorSecret,
				joinMeeting: true,
				participantName
			});

			expectValidRoomMemberTokenResponse(response, {
				roomId: room.roomId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: room.roles.moderator.permissions,
				joinMeeting: true,
				participantName,
				participantIdentityPrefix: `${'a'.repeat(100)}-`
			});
		});

		it('should generate token when specifying joinMeeting true and participant already exists in the room', async () => {
			// A room of its own: the shared one may still be clearing the names of the meeting the previous test ended
			const { room, moderatorSecret } = await setupSingleRoom();
			const participantName = 'Alice Smith Unique';
			const expectedToken = {
				roomId: room.roomId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: room.roles.moderator.permissions,
				joinMeeting: true,
				// The identity is chosen before the name is reserved, so it derives from the name asked for
				participantIdentityPrefix: 'alice_smith_unique'
			};

			let response = await generateRoomMemberTokenRequest(room.roomId, {
				secret: moderatorSecret,
				joinMeeting: true,
				participantName
			});
			expectValidRoomMemberTokenResponse(response, { ...expectedToken, participantName });

			response = await generateRoomMemberTokenRequest(room.roomId, {
				secret: moderatorSecret,
				joinMeeting: true,
				participantName
			});
			expectValidRoomMemberTokenResponse(response, { ...expectedToken, participantName: participantName + '_1' });
		});

		it('should give every participant a token when 40 of them join with the same name at the same time', async () => {
			const { room, speakerSecret } = await setupSingleRoom();

			const responses = await Promise.all(
				Array.from({ length: 40 }, () =>
					generateRoomMemberTokenRequest(room.roomId, {
						secret: speakerSecret,
						joinMeeting: true,
						participantName: 'Guest'
					})
				)
			);

			expect(responses.map((response) => response.status).filter((status) => status !== 200)).toEqual([]);
			const names = responses.map(
				(response) => tokenService.getClaimsIgnoringExpiration(response.body.token).name
			);
			expect(new Set(names)).toEqual(
				new Set(['Guest', ...Array.from({ length: 39 }, (_, i) => `Guest_${i + 1}`)])
			);
		});

		it('should fail to generate token when anonymous user tries to join meeting without meetingJoin permission', async () => {
			// Disable meetingJoin permission for anonymous speakers
			await updateRoomRoles(roomId, {
				speaker: {
					permissions: {
						meetingJoin: false
					}
				}
			});

			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: roomData.speakerSecret,
				joinMeeting: true,
				participantName: 'Anonymous User'
			});
			expectMeetError(response, errorInsufficientPermissions());

			// Restore default config
			await updateRoomRoles(roomId, {
				speaker: {
					permissions: {
						meetingJoin: true
					}
				}
			});
		});

		it('should fail to generate token when room member does not have meetingJoin permission', async () => {
			// Create room member without meetingJoin permission
			const createResponse = await createRoomMember(roomId, {
				name: 'No Join Member',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					meetingJoin: false
				}
			});
			const member = createResponse.body as MeetRoomMember;

			// Try to generate token to join meeting
			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: guestSecretOf(member),
				joinMeeting: true,
				participantName: member.name
			});
			expectMeetError(response, errorInsufficientPermissions());
		});

		it('should fail to generate token for joining meeting when room is closed', async () => {
			// Close the room
			await updateRoomStatus(roomId, MeetRoomStatus.CLOSED);

			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: roomData.moderatorSecret,
				joinMeeting: true,
				participantName: 'Alice Smith'
			});
			expectMeetError(response, errorRoomClosed(roomId));

			// Reopen the room for further tests
			await updateRoomStatus(roomId, MeetRoomStatus.OPEN);
		});

		it('should handle special characters in participant name', async () => {
			const participantName = "José María O'Brien-García";
			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: roomData.moderatorSecret,
				joinMeeting: true,
				participantName
			});
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: roomRoles.moderator.permissions,
				joinMeeting: true,
				participantName,
				participantIdentityPrefix: 'jose_maria_obrien_garcia'
			});
		});

		it('should use default participant identity prefix when participant name has no valid characters', async () => {
			const participantName = '!!!@@@###';
			const response = await generateRoomMemberTokenRequest(roomId, {
				secret: roomData.moderatorSecret,
				joinMeeting: true,
				participantName
			});
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: roomRoles.moderator.permissions,
				joinMeeting: true,
				participantName,
				participantIdentityPrefix: 'participant'
			});
		});

		it('should join an identified guest under their member name whatever participantName says', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Named Guest',
				baseRole: MeetRoomMemberRole.SPEAKER
			});

			const token = await generateRoomMemberToken(roomId, {
				secret: guestSecretOf(createResponse.body),
				joinMeeting: true,
				participantName: 'Bob'
			});
			expect(tokenService.getClaimsIgnoringExpiration(getRawToken(token)).name).toBe('Named Guest');
		});

		it('should join a signed-in user under their account name through an anonymous link', async () => {
			const token = await generateRoomMemberToken(
				roomId,
				{ secret: roomData.speakerSecret, joinMeeting: true, participantName: 'Dave' },
				testUsers.roomMember.accessToken
			);
			expect(tokenService.getClaimsIgnoringExpiration(getRawToken(token)).name).toBe(
				testUsers.roomMember.user.name
			);
		});

		it('should join an identified guest of an encrypted room under the participantName given', async () => {
			const encryptedRoom = await setupSingleRoom(false, 'E2EE_ROOM', { e2ee: { enabled: true } });
			const createResponse = await createRoomMember(encryptedRoom.room.roomId, {
				name: 'Encrypted Guest',
				baseRole: MeetRoomMemberRole.SPEAKER
			});

			const token = await generateRoomMemberToken(encryptedRoom.room.roomId, {
				secret: guestSecretOf(createResponse.body),
				joinMeeting: true,
				participantName: 'encrypted-name'
			});
			expect(tokenService.getClaimsIgnoringExpiration(getRawToken(token)).name).toBe('encrypted-name');
		});

		it('should name a participant who joins as the reserved word meeting with the suffix a taken name gets', async () => {
			const { room, speakerSecret } = await setupSingleRoom();
			const joinAs = async (participantName: string) =>
				tokenService.getClaimsIgnoringExpiration(
					getRawToken(
						await generateRoomMemberToken(room.roomId, {
							secret: speakerSecret,
							joinMeeting: true,
							participantName
						})
					)
				).name;

			expect(await joinAs('Meeting')).toBe('Meeting_1');
			expect(await joinAs('meeting')).toBe('meeting_2');
		});

		it('should join a member stored as meeting before the word was reserved as meeting_1', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Legacy Guest',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			await MeetRoomMemberModel.updateOne(
				{ roomId, memberId: createResponse.body.memberId },
				{ name: 'meeting' }
			);

			const token = await generateRoomMemberToken(roomId, {
				secret: guestSecretOf(createResponse.body),
				joinMeeting: true
			});
			expect(tokenService.getClaimsIgnoringExpiration(getRawToken(token)).name).toBe('meeting_1');
		});

		it('should let a participant of an encrypted room join as meeting, since its names are opaque', async () => {
			const { room, speakerSecret } = await setupSingleRoom(false, 'E2EE_ROOM', { e2ee: { enabled: true } });
			const token = await generateRoomMemberToken(room.roomId, {
				secret: speakerSecret,
				joinMeeting: true,
				participantName: 'meeting'
			});

			expect(tokenService.getClaimsIgnoringExpiration(getRawToken(token)).name).toBe('meeting');
		});
	});

	describe('Regenerate Room Member Token Tests', () => {
		it('should regenerate token to join meeting for an existing participant', async () => {
			// Generate initial token for a speaker to join the meeting
			const initialToken = await generateRoomMemberToken(roomId, {
				secret: roomData.speakerSecret,
				joinMeeting: true,
				participantName: `Test Participant`
			});

			// Extract participant identity and metadata from the initial token
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(initialToken));
			const participantIdentity = claims.sub;
			expect(participantIdentity).toBeDefined();
			const metadata = JSON.parse(claims.metadata || '{}') as MeetRoomMemberTokenMetadata;

			// Simulate participant joining the meeting
			await joinFakeParticipant(roomId, participantIdentity!);
			await updateParticipantMetadata(roomId, participantIdentity!, metadata);

			// Regenerate token for the same participant
			const response = await generateRoomMemberTokenRequest(
				roomId,
				{
					secret: roomData.speakerSecret,
					joinMeeting: true
				},
				undefined,
				initialToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.OTHER,
				permissions: roomRoles.speaker.permissions,
				joinMeeting: true,
				participantName: 'Test Participant'
			});
		});

		it('should apply the LiveKit canPublishData grant live when chatWrite or chatRead changes mid-meeting', async () => {
			// Identified guest speaker joins the meeting with chat-write enabled
			const createResponse = await createRoomMember(roomId, {
				name: 'Live Chat Writer',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatRead: true, chatWrite: true }
			});
			const memberId = createResponse.body.memberId as string;
			const secret = guestSecretOf(createResponse.body);

			const initialToken = await generateRoomMemberToken(roomId, {
				secret,
				joinMeeting: true,
				participantName: 'Live Chat Writer'
			});
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(initialToken));
			const participantIdentity = claims.sub;
			expect(participantIdentity).toBeDefined();
			const metadata = JSON.parse(claims.metadata || '{}') as MeetRoomMemberTokenMetadata;

			await joinFakeParticipant(roomId, participantIdentity!);
			await updateParticipantMetadata(roomId, participantIdentity!, metadata);

			// Revoke chat-write while in the meeting. The client reacts to the permissions-updated signal
			// by regenerating its token, and that refresh is what pushes the new grant to the SFU.
			let updateResponse = await updateRoomMember(roomId, memberId, {
				customPermissions: { chatRead: true, chatWrite: false }
			});
			expect(updateResponse.status).toBe(200);

			let refreshResponse = await generateRoomMemberTokenRequest(
				roomId,
				{ secret, joinMeeting: true },
				undefined,
				initialToken
			);
			expect(refreshResponse.status).toBe(200);

			// The SFU now enforces the revoked data-publish grant live, without the participant reconnecting
			let participant = await livekitService.getParticipant(roomId, participantIdentity!);
			expect(participant.permission?.canPublishData).toBe(false);

			// Re-granting chat-write restores the grant the same way — proving it tracks the permission
			// through our refresh flow in both directions (not a fixed join-time value).
			updateResponse = await updateRoomMember(roomId, memberId, {
				customPermissions: { chatRead: true, chatWrite: true }
			});
			expect(updateResponse.status).toBe(200);

			refreshResponse = await generateRoomMemberTokenRequest(
				roomId,
				{ secret, joinMeeting: true },
				undefined,
				initialToken
			);
			expect(refreshResponse.status).toBe(200);

			participant = await livekitService.getParticipant(roomId, participantIdentity!);
			expect(participant.permission?.canPublishData).toBe(true);

			updateResponse = await updateRoomMember(roomId, memberId, {
				customPermissions: { chatRead: false, chatWrite: true }
			});
			expect(updateResponse.status).toBe(200);

			refreshResponse = await generateRoomMemberTokenRequest(
				roomId,
				{ secret, joinMeeting: true },
				undefined,
				initialToken
			);
			expect(refreshResponse.status).toBe(200);

			participant = await livekitService.getParticipant(roomId, participantIdentity!);
			expect(participant.permission?.canPublishData).toBe(false);
		});

		it('should revoke the LiveKit camera grant live when mediaPublishVideo is removed mid-meeting', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Live Camera Publisher',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { mediaPublishVideo: true }
			});
			const memberId = createResponse.body.memberId as string;
			const secret = guestSecretOf(createResponse.body);

			const initialToken = await generateRoomMemberToken(roomId, {
				secret,
				joinMeeting: true,
				participantName: 'Live Camera Publisher'
			});
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(initialToken));
			const participantIdentity = claims.sub!;
			const metadata = JSON.parse(claims.metadata || '{}') as MeetRoomMemberTokenMetadata;

			await joinFakeParticipant(roomId, participantIdentity);
			await updateParticipantMetadata(roomId, participantIdentity, metadata);
			await waitForParticipantMediaState(roomId, participantIdentity, { videoActive: true });

			let updateResponse = await updateRoomMember(roomId, memberId, {
				customPermissions: { mediaPublishVideo: false }
			});
			expect(updateResponse.status).toBe(200);

			let refreshResponse = await generateRoomMemberTokenRequest(
				roomId,
				{ secret, joinMeeting: true },
				undefined,
				initialToken
			);
			expect(refreshResponse.status).toBe(200);

			// The SFU drops the camera the participant was already publishing, without a reconnection
			await waitForParticipantMediaState(roomId, participantIdentity, { videoActive: false });
			let participant = await livekitService.getParticipant(roomId, participantIdentity);
			expect(participant.permission?.canPublish).toBe(true);
			expect(participant.permission?.canPublishSources).not.toContain(TrackSource.CAMERA);
			expect(participant.permission?.canPublishSources).toContain(TrackSource.MICROPHONE);

			updateResponse = await updateRoomMember(roomId, memberId, {
				customPermissions: { mediaPublishVideo: true }
			});
			expect(updateResponse.status).toBe(200);

			refreshResponse = await generateRoomMemberTokenRequest(
				roomId,
				{ secret, joinMeeting: true },
				undefined,
				initialToken
			);
			expect(refreshResponse.status).toBe(200);

			participant = await livekitService.getParticipant(roomId, participantIdentity);
			expect(participant.permission?.canPublishSources).toContain(TrackSource.CAMERA);
		});

		it('should fail to regenerate token when participant does not exist in the meeting', async () => {
			// Generate initial token for a user to join the meeting
			const initialToken = await generateRoomMemberToken(roomId, {
				secret: roomData.moderatorSecret,
				joinMeeting: true,
				participantName: 'Non-Existent Participant'
			});

			// Attempt to regenerate token before the participant has joined the meeting
			const response = await generateRoomMemberTokenRequest(
				roomId,
				{
					secret: roomData.moderatorSecret,
					joinMeeting: true
				},
				undefined,
				initialToken
			);
			expectMeetError(
				response,
				errorParticipantNotFound(
					tokenService.getClaimsIgnoringExpiration(getRawToken(initialToken)).sub!,
					roomId
				)
			);
		});

		it('should regenerate token with moderator permissions after promotion although source remains speaker', async () => {
			// Generate initial token for a speaker to join the meeting
			const initialToken = await generateRoomMemberToken(roomId, {
				secret: roomData.speakerSecret,
				joinMeeting: true,
				participantName: 'Promoted Participant'
			});

			// Extract participant identity and metadata from the initial token
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(initialToken));
			const participantIdentity = claims.sub;
			expect(participantIdentity).toBeDefined();
			const metadata = JSON.parse(claims.metadata || '{}') as MeetRoomMemberTokenMetadata;

			// Simulate participant joining the meeting
			await joinFakeParticipant(roomId, participantIdentity!);
			await updateParticipantMetadata(roomId, participantIdentity!, metadata);

			// Promote participant to moderator
			await updateParticipant(
				roomId,
				participantIdentity!,
				MeetParticipantModerationAction.UPGRADE,
				roomData.moderatorToken
			);

			// Regenerate token for the same participant
			const response = await generateRoomMemberTokenRequest(
				roomId,
				{
					secret: roomData.speakerSecret,
					joinMeeting: true
				},
				undefined,
				initialToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				badge: MeetRoomMemberUIBadge.MODERATOR,
				permissions: roomRoles.moderator.permissions,
				isPromotedModerator: true,
				joinMeeting: true,
				participantName: 'Promoted Participant'
			});

			// Verify participant's metadata info still reflects the promotion to moderator
			const participant = await livekitService.getParticipant(roomData.room.roomId, participantIdentity!);
			expect(participant).toBeDefined();
			expect(participant).toHaveProperty('metadata');

			const participantMetadata = JSON.parse(participant.metadata || '{}');
			expect(participantMetadata).toHaveProperty('roomId', roomId);
			expect(participantMetadata).toHaveProperty('badge', MeetRoomMemberUIBadge.MODERATOR);
			// Participant metadata carries only the current keys; roomRoles came off the wire, which
			// also carries the deprecated aliases.
			expect(participantMetadata).toHaveProperty(
				'permissions',
				normalizePermissions(roomRoles.moderator.permissions)
			);
			expect(participantMetadata).toHaveProperty('isPromotedModerator', true);
			expect(participantMetadata).toHaveProperty(
				'originalPermissions',
				normalizePermissions(roomRoles.speaker.permissions)
			);
		});

		it('should regenerate token with admin permissions ignoring moderator promotion', async () => {
			// Create a new user and make them a speaker member of the room
			const userData = await setupUser({
				userId: `usr_${Date.now()}`,
				name: 'Test User',
				password: 'password123',
				role: MeetUserRole.ROOM_MANAGER
			});
			await createRoomMember(roomId, {
				userId: userData.user.userId,
				baseRole: MeetRoomMemberRole.SPEAKER
			});

			const initialToken = await generateRoomMemberToken(
				roomId,
				{
					joinMeeting: true
				},
				userData.accessToken
			);

			const initialClaims = tokenService.getClaimsIgnoringExpiration(getRawToken(initialToken));
			const participantIdentity = initialClaims.sub;
			expect(participantIdentity).toBeDefined();
			const initialMetadata = JSON.parse(initialClaims.metadata || '{}') as MeetRoomMemberTokenMetadata;

			// Simulate participant joining the meeting
			await joinFakeParticipant(roomId, participantIdentity!);
			await updateParticipantMetadata(roomId, participantIdentity!, initialMetadata);

			// Promote participant to moderator
			await updateParticipant(
				roomId,
				participantIdentity!,
				MeetParticipantModerationAction.UPGRADE,
				roomData.moderatorToken
			);

			// Update user role to ADMIN
			await updateUserRole(userData.user.userId, MeetUserRole.ADMIN);

			// Regenerate token for the same participant
			const response = await generateRoomMemberTokenRequest(
				roomId,
				{
					secret: roomData.moderatorSecret,
					joinMeeting: true
				},
				userData.accessToken,
				initialToken
			);
			expectValidRoomMemberTokenResponse(response, {
				roomId,
				userId: userData.user.userId,
				badge: MeetRoomMemberUIBadge.ADMIN,
				permissions: allPermissions,
				joinMeeting: true,
				participantName: 'Test User'
			});

			// Verify participant's metadata info reflects the admin role with all permissions, ignoring the previous promotion to moderator
			const participant = await livekitService.getParticipant(roomData.room.roomId, participantIdentity!);
			expect(participant).toBeDefined();
			expect(participant).toHaveProperty('metadata');

			const participantMetadata = JSON.parse(participant.metadata || '{}');
			expect(participantMetadata).toHaveProperty('roomId', roomId);
			expect(participantMetadata).toHaveProperty('badge', MeetRoomMemberUIBadge.ADMIN);
			expect(participantMetadata).toHaveProperty('permissions', normalizePermissions(allPermissions));
			expect(participantMetadata).not.toHaveProperty('isPromotedModerator');
			expect(participantMetadata).not.toHaveProperty('originalPermissions');
		});
	});

	describe('Renewing a session that connected with a token issued before a room change', () => {
		it('should answer 401 and leave the session as it was', async () => {
			const initialToken = await generateRoomMemberToken(roomId, {
				secret: roomData.speakerSecret,
				joinMeeting: true,
				participantName: 'Outdated Speaker'
			});
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(initialToken));
			const participantIdentity = claims.sub!;
			const metadata = JSON.parse(claims.metadata || '{}') as MeetRoomMemberTokenMetadata;

			// The roles change between meetings: the one the token created is ended first
			const moderatorToken = await generateRoomMemberToken(roomId, { secret: roomData.moderatorSecret });
			await endMeeting(roomId, moderatorToken);
			const updateResponse = await updateRoomRoles(roomId, { speaker: { permissions: { meetingJoin: true } } });
			expect(updateResponse.status).toBe(200);

			await joinFakeParticipant(roomId, participantIdentity);
			await updateParticipantMetadata(roomId, participantIdentity, metadata);

			const response = await generateRoomMemberTokenRequest(
				roomId,
				{ secret: roomData.speakerSecret, joinMeeting: true },
				undefined,
				initialToken
			);
			expectMeetError(response, errorInvalidToken());

			const participant = await livekitService.getParticipant(roomId, participantIdentity);
			expect(JSON.parse(participant.metadata || '{}')).toMatchObject({ iat: metadata.iat });
		});
	});

	describe('Participant Identity Correlation Field Tests', () => {
		const participantExternalId = 'crm-user_42';
		const participantMetadata = '{"department": "cardiology"}';

		const metadataOf = (token: string): MeetRoomMemberTokenMetadata => {
			const claims = tokenService.getClaimsIgnoringExpiration(getRawToken(token));
			return JSON.parse(claims.metadata || '{}') as MeetRoomMemberTokenMetadata;
		};

		it('should embed externalId and metadata in the token metadata when joining a meeting', async () => {
			const token = await generateRoomMemberToken(roomId, {
				secret: roomData.speakerSecret,
				joinMeeting: true,
				participantName: 'Correlated Participant',
				participantExternalId,
				participantMetadata
			});

			const metadata = metadataOf(token);
			expect(metadata.externalId).toBe(participantExternalId);
			expect(metadata.metadata).toBe(participantMetadata);
		});

		it('should carry the correlation fields on non-join tokens too', async () => {
			const token = await generateRoomMemberToken(roomId, {
				secret: roomData.speakerSecret,
				participantExternalId,
				participantMetadata
			});

			const metadata = metadataOf(token);
			expect(metadata.externalId).toBe(participantExternalId);
			expect(metadata.metadata).toBe(participantMetadata);
		});

		it('should omit the correlation fields when the application does not provide them', async () => {
			const token = await generateRoomMemberToken(roomId, {
				secret: roomData.speakerSecret,
				joinMeeting: true,
				participantName: 'Plain Participant'
			});

			const metadata = metadataOf(token);
			expect(metadata).not.toHaveProperty('externalId');
			expect(metadata).not.toHaveProperty('metadata');
		});

		it('should preserve the correlation fields across a regeneration that does not re-provide them', async () => {
			const initialToken = await generateRoomMemberToken(roomId, {
				secret: roomData.speakerSecret,
				joinMeeting: true,
				participantName: 'Sticky Correlation',
				participantExternalId,
				participantMetadata
			});

			const initialClaims = tokenService.getClaimsIgnoringExpiration(getRawToken(initialToken));
			const participantIdentity = initialClaims.sub;
			expect(participantIdentity).toBeDefined();
			const initialMetadata = JSON.parse(initialClaims.metadata || '{}') as MeetRoomMemberTokenMetadata;

			// The regeneration path requires the participant to actually be in the meeting
			await joinFakeParticipant(roomId, participantIdentity!);
			await updateParticipantMetadata(roomId, participantIdentity!, initialMetadata);

			const response = await generateRoomMemberTokenRequest(
				roomId,
				{ secret: roomData.speakerSecret, joinMeeting: true },
				undefined,
				initialToken
			);
			expect(response.status).toBe(200);

			const metadata = metadataOf(response.body.token as string);
			expect(metadata.externalId).toBe(participantExternalId);
			expect(metadata.metadata).toBe(participantMetadata);
		});
	});

	describe('Generate Room Member Token Validation Tests', () => {
		it('should fail when waitingTicket comes without joinMeeting true', async () => {
			const response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				secret: roomData.speakerSecret,
				waitingTicket: 'q8d1u3Zr0m6ZxVwK9tHc2A'
			});
			expectValidationError(response, 'waitingTicket', 'waitingTicket is only accepted with joinMeeting true');
		});

		it('should expose the RateLimit, Content-Disposition, ETag and range headers to a caller on another origin', async () => {
			const response = await request(await startTestServer())
				.post(
					getFullPath(
						`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/rooms/${roomData.room.roomId}/members/token`
					)
				)
				.set('Origin', 'https://host.example.com')
				.send({ secret: roomData.speakerSecret });

			expect(response.headers['access-control-expose-headers']).toBe(
				'RateLimit,Content-Disposition,ETag,Content-Range,Accept-Ranges,Content-Length'
			);
		});

		it('should fail when joinMeeting is not a boolean', async () => {
			const response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				joinMeeting: 'not-a-boolean' as unknown as boolean
			});
			expectValidationError(response, 'joinMeeting', 'Expected boolean');
		});

		it('should fail when participantName is not provided when joinMeeting is true and user is anonymous', async () => {
			const response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				secret: roomData.moderatorSecret,
				joinMeeting: true
			});
			expect(response.status).toBe(400);
			expect(response.body.message).toContain(
				'participantName is required when joining a meeting and it cannot be inferred from member/user context'
			);
		});

		it('should fail when participantExternalId has characters outside the documented alphabet', async () => {
			const response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				secret: roomData.moderatorSecret,
				participantExternalId: 'user 42!'
			});
			expectValidationError(
				response,
				'participantExternalId',
				'participantExternalId must contain only letters, digits, underscores and hyphens'
			);
		});

		it('should fail when participantExternalId is empty or too long', async () => {
			let response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				secret: roomData.moderatorSecret,
				participantExternalId: ''
			});
			expectValidationError(response, 'participantExternalId', 'participantExternalId cannot be empty');

			response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				secret: roomData.moderatorSecret,
				participantExternalId: 'a'.repeat(65)
			});
			expectValidationError(
				response,
				'participantExternalId',
				'participantExternalId cannot exceed 64 characters'
			);
		});

		it('should fail when participantName exceeds 1024 characters', async () => {
			const response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				secret: roomData.moderatorSecret,
				joinMeeting: true,
				participantName: 'x'.repeat(1025)
			});
			expectValidationError(response, 'participantName', 'participantName cannot exceed 1024 characters');
		});

		it('should fail when participantMetadata exceeds 2048 bytes', async () => {
			const response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				secret: roomData.moderatorSecret,
				participantMetadata: 'x'.repeat(2049)
			});
			expectValidationError(response, 'participantMetadata', 'participantMetadata cannot exceed 2048 bytes');
		});

		it('should fail when a multibyte participantMetadata is within 2048 characters but over 2048 UTF-8 bytes', async () => {
			const response = await generateRoomMemberTokenRequest(roomData.room.roomId, {
				secret: roomData.moderatorSecret,
				participantMetadata: '€'.repeat(2048)
			});
			expectValidationError(response, 'participantMetadata', 'participantMetadata cannot exceed 2048 bytes');
		});
	});
});
