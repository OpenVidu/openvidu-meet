import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { TrackSource } from '@livekit/protocol';
import {
	LeftEventReason,
	MeetAssistantCapabilityName,
	MeetParticipantLeftPayload,
	MeetRoomMember,
	MeetRoomMemberRole,
	MeetRoomMemberTokenMetadata,
	MeetRoomRoles,
	MeetSignalType,
	MeetUserRole,
	MeetWebhookEventType
} from '@openvidu-meet/typings';
import type { Express } from 'express';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { errorInsufficientPermissions, OpenViduMeetError } from '../../../../src/models/error.model.js';
import { AiAssistantStateService } from '../../../../src/services/ai-assistant-state.service.js';
import { FrontendEventService } from '../../../../src/services/frontend-event.service.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { TokenService } from '../../../../src/services/token.service.js';
import { dataTopicsOf, expectMeetError, expectValidationError } from '../../../helpers/assertion-helpers.js';
import {
	disconnectFakeParticipants,
	joinFakeParticipant,
	joinFakeParticipantUntilRemoved,
	updateParticipantMetadata
} from '../../../helpers/livekit-cli-helpers.js';
import {
	createRoom,
	createRoomMember,
	createUser,
	createWebhook,
	deleteAllRooms,
	deleteAllUsers,
	deleteAllWebhooks,
	generateRoomMemberToken,
	generateRoomMemberTokenRequest,
	getFullPath,
	getRoomMember,
	startTestServer,
	updateRoomMember,
	withClockAhead
} from '../../../helpers/request-helpers.js';
import { guestSecretOf, startWebhookServer, stopWebhookServer } from '../../../helpers/test-scenarios.js';
import { ReceivedWebhook, waitForWebhookEvent } from '../../../helpers/wait-helpers.js';

describe('Room Members API Tests', () => {
	let app: Express;
	let roomId: string;
	let roomRoles: MeetRoomRoles;

	beforeAll(async () => {
		app = await startTestServer();

		const room = await createRoom({}, undefined, { xExtraFields: 'roles' });
		roomId = room.roomId;
		roomRoles = room.roles;
	});

	/** The metadata a room member token to join the meeting carries, which the media server holds for its session. */
	const joinTokenMetadata = async (memberId: string, participantName: string): Promise<string> => {
		const { body: member } = await getRoomMember(roomId, memberId);
		const token = await generateRoomMemberToken(roomId, {
			secret: guestSecretOf(member),
			joinMeeting: true,
			participantName
		});
		const { metadata } = container.get(TokenService).getClaimsIgnoringExpiration(token.replace(/^Bearer\s+/i, ''));
		return metadata!;
	};

	/** Joins a member to the meeting as the meeting client does. */
	const joinMemberToMeeting = async (memberId: string, participantName: string): Promise<void> => {
		const metadata = await joinTokenMetadata(memberId, participantName);

		await joinFakeParticipant(roomId, memberId);
		await updateParticipantMetadata(roomId, memberId, JSON.parse(metadata) as MeetRoomMemberTokenMetadata);
	};

	/** Reads an identified guest's own member record with a room member token, which fails with 401 once revoked. */
	const getOwnMemberWithToken = (memberId: string, roomMemberToken: string) =>
		request(app)
			.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/members/${memberId}`))
			.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, roomMemberToken);

	afterAll(async () => {
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await deleteAllUsers();
	});

	describe('Update Room Member Tests', () => {
		it('should successfully update baseRole from SPEAKER to MODERATOR', async () => {
			// Create a member with SPEAKER role
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;

			// Update to MODERATOR
			const response = await updateRoomMember(roomId, memberId, {
				baseRole: MeetRoomMemberRole.MODERATOR
			});
			expect(response.status).toBe(200);

			expect(response.body).toHaveProperty('baseRole', MeetRoomMemberRole.MODERATOR);
			expect(response.body.effectivePermissions).toEqual(roomRoles.moderator.permissions);
			expect(new URL(response.body.accessUrl).pathname).toBe(new URL(createResponse.body.accessUrl).pathname);
			expect(guestSecretOf(response.body)).toBe(guestSecretOf(createResponse.body));
		});

		it('should successfully update baseRole from MODERATOR to SPEAKER', async () => {
			// Create a member with MODERATOR role
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.MODERATOR
			});
			const memberId = createResponse.body.memberId;

			// Update to SPEAKER
			const response = await updateRoomMember(roomId, memberId, {
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			expect(response.status).toBe(200);

			expect(response.body).toHaveProperty('baseRole', MeetRoomMemberRole.SPEAKER);
			expect(response.body.effectivePermissions).toEqual(roomRoles.speaker.permissions);
		});

		it('should exclude effectivePermissions by default and include it when requested via extraFields', async () => {
			// Create a member to update
			const createResponse = await createRoomMember(roomId, {
				name: 'Extra Fields Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;

			// Without extraFields, effectivePermissions must be excluded
			const defaultResponse = await updateRoomMember(
				roomId,
				memberId,
				{ baseRole: MeetRoomMemberRole.MODERATOR },
				'' // do not request any extra field
			);
			expect(defaultResponse.status).toBe(200);
			expect(defaultResponse.body).toHaveProperty('baseRole', MeetRoomMemberRole.MODERATOR);
			expect(defaultResponse.body).not.toHaveProperty('effectivePermissions');
			expect(defaultResponse.body._extraFields).toContain('effectivePermissions');

			// With extraFields=effectivePermissions, it must be included
			const withExtraResponse = await updateRoomMember(
				roomId,
				memberId,
				{ baseRole: MeetRoomMemberRole.SPEAKER },
				'effectivePermissions'
			);
			expect(withExtraResponse.status).toBe(200);
			expect(withExtraResponse.body).toHaveProperty('baseRole', MeetRoomMemberRole.SPEAKER);
			expect(withExtraResponse.body).toHaveProperty('effectivePermissions');
			expect(withExtraResponse.body.effectivePermissions).toEqual(roomRoles.speaker.permissions);
			expect(withExtraResponse.body._extraFields).toContain('effectivePermissions');
		});

		it('should successfully update customPermissions', async () => {
			// Create a member without custom permissions
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;

			// Add custom permissions
			const response = await updateRoomMember(roomId, memberId, {
				customPermissions: {
					recordingControl: true,
					recordingDelete: true,
					participantKick: true
				}
			});
			expect(response.status).toBe(200);

			expect(response.body).toHaveProperty('customPermissions');
			expect(response.body.customPermissions).toHaveProperty('recordingControl', true);
			expect(response.body.customPermissions).toHaveProperty('recordingDelete', true);
			expect(response.body.customPermissions).toHaveProperty('participantKick', true);
			expect(response.body.effectivePermissions).toHaveProperty('recordingControl', true);
			expect(response.body.effectivePermissions).toHaveProperty('recordingDelete', true);
			expect(response.body.effectivePermissions).toHaveProperty('participantKick', true);
		});

		it('should successfully update both baseRole and customPermissions', async () => {
			// Create a member
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;

			// Update both
			const response = await updateRoomMember(roomId, memberId, {
				baseRole: MeetRoomMemberRole.MODERATOR,
				customPermissions: {
					recordingControl: false // Override a permission
				}
			});
			expect(response.status).toBe(200);

			expect(response.body).toHaveProperty('baseRole', MeetRoomMemberRole.MODERATOR);
			expect(response.body.customPermissions).toHaveProperty('recordingControl', false);
			expect(response.body.effectivePermissions).toHaveProperty('recordingControl', false);
		});

		it('should override existing customPermissions with new ones', async () => {
			// Create a member with custom permissions
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: {
					recordingControl: true,
					recordingDelete: true
				}
			});
			const memberId = createResponse.body.memberId;

			// Update with different custom permissions
			const response = await updateRoomMember(roomId, memberId, {
				customPermissions: {
					participantKick: true,
					meetingEnd: true
				}
			});
			expect(response.status).toBe(200);

			expect(response.body.customPermissions).toHaveProperty('participantKick', true);
			expect(response.body.customPermissions).toHaveProperty('meetingEnd', true);
			expect(response.body.customPermissions).not.toHaveProperty('recordingControl');
			expect(response.body.customPermissions).not.toHaveProperty('recordingDelete');
			expect(response.body.effectivePermissions).toHaveProperty('participantKick', true);
			expect(response.body.effectivePermissions).toHaveProperty('meetingEnd', true);
			expect(response.body.effectivePermissions).toHaveProperty('recordingControl', false); // From base role
			expect(response.body.effectivePermissions).toHaveProperty('recordingDelete', false); // From base role
		});

		it('should verify member update is persisted', async () => {
			// Create a member
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;

			// Update member
			const updateResponse = await updateRoomMember(roomId, memberId, {
				baseRole: MeetRoomMemberRole.MODERATOR
			});
			expect(updateResponse.status).toBe(200);

			// Verify persistence
			const getResponse = await getRoomMember(roomId, memberId);
			expect(getResponse.status).toBe(200);
			expect(getResponse.body).toHaveProperty('baseRole', MeetRoomMemberRole.MODERATOR);
			expect(getResponse.body.effectivePermissions).toEqual(roomRoles.moderator.permissions);
		});

		it('should update permissionsUpdatedAt timestamp', async () => {
			// Create a member
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;
			const originalTimestamp = createResponse.body.permissionsUpdatedAt;

			// Update member
			const updateResponse = await withClockAhead(() =>
				updateRoomMember(roomId, memberId, {
					baseRole: MeetRoomMemberRole.MODERATOR
				})
			);
			expect(updateResponse.status).toBe(200);
			expect(updateResponse.body.permissionsUpdatedAt).toBeGreaterThan(originalTimestamp);
		});

		it('should successfully update user room member', async () => {
			// Create a user
			const userId = `user_${Date.now()}`;
			await createUser({
				userId,
				name: 'User',
				password: 'password123',
				role: MeetUserRole.ROOM_MANAGER
			});

			// Add as room member
			const createResponse = await createRoomMember(roomId, {
				userId,
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;

			// Update member
			const response = await updateRoomMember(roomId, memberId, {
				baseRole: MeetRoomMemberRole.MODERATOR
			});
			expect(response.status).toBe(200);
			expect(response.body).toHaveProperty('memberId', userId);
			expect(response.body).toHaveProperty('baseRole', MeetRoomMemberRole.MODERATOR);
		});

		it('should allow empty update body (no changes) and keep the member tokens valid', async () => {
			// Create a member
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;
			const memberToken = await generateRoomMemberToken(roomId, { secret: guestSecretOf(createResponse.body) });

			// Update with empty body
			const response = await updateRoomMember(roomId, memberId, {});
			expect(response.status).toBe(200);
			expect(response.body).toHaveProperty('baseRole', MeetRoomMemberRole.SPEAKER);
			expect(response.body.permissionsUpdatedAt).toBe(createResponse.body.permissionsUpdatedAt);

			expect((await getOwnMemberWithToken(memberId, memberToken)).status).toBe(200);
		});

		it('should keep permissionsUpdatedAt when the overrides match the base role', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId;

			const response = await updateRoomMember(roomId, memberId, {
				customPermissions: { chatWrite: roomRoles.speaker.permissions.chatWrite }
			});
			expect(response.status).toBe(200);
			expect(response.body.customPermissions).toHaveProperty('chatWrite');
			expect(response.body.permissionsUpdatedAt).toBe(createResponse.body.permissionsUpdatedAt);
		});

		it('should fail when member does not exist', async () => {
			const response = await updateRoomMember(roomId, 'nonexistent_member_123', {
				baseRole: MeetRoomMemberRole.MODERATOR
			});
			expect(response.status).toBe(404);
			expect(response.body).toHaveProperty('message');
			expect(response.body.message).toContain('not found');
		});

		it('should fail when room does not exist', async () => {
			const response = await updateRoomMember('nonexistent_room_123', 'some_member_id', {
				baseRole: MeetRoomMemberRole.MODERATOR
			});
			expect(response.status).toBe(404);
			expect(response.body).toHaveProperty('message');
			expect(response.body.message).toContain('does not exist');
		});

		it('should kick participant from meeting when joinMeeting permission is removed', async () => {
			// Create a member
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const member = createResponse.body as MeetRoomMember;
			const memberId = member.memberId;

			// Join fake participant to the room to simulate real join
			const participantIdentity = memberId; // Participant identity is the same as memberId for members
			await joinFakeParticipant(roomId, participantIdentity);

			// Verify participant exists before deletion
			const livekitService = container.get(LiveKitService);
			const participant = await livekitService.getParticipant(roomId, participantIdentity);
			expect(participant).toBeDefined();
			expect(participant.identity).toBe(participantIdentity);

			const received: ReceivedWebhook[] = [];
			await deleteAllWebhooks();
			await createWebhook({
				url: await startWebhookServer((req) =>
					received.push({ headers: req.headers, body: req.body, rawBody: req.rawBody })
				),
				events: [MeetWebhookEventType.PARTICIPANT_LEFT],
				roomId
			});

			try {
				// Update room member to remove meetingJoin permission
				const response = await updateRoomMember(roomId, memberId, {
					customPermissions: {
						meetingJoin: false
					}
				});
				expect(response.status).toBe(200);
				expect(response.body.effectivePermissions.meetingJoin).toBe(false);

				// Check if the participant has been removed from LiveKit
				await expect(livekitService.getParticipant(roomId, participantIdentity)).rejects.toThrow(
					OpenViduMeetError
				);

				const participantLeft = await waitForWebhookEvent(received, MeetWebhookEventType.PARTICIPANT_LEFT, {
					roomId
				});
				expect((participantLeft.body.data as MeetParticipantLeftPayload).participant.leaveReason).toBe(
					LeftEventReason.PARTICIPANT_KICKED
				);
			} finally {
				await deleteAllWebhooks();
				await stopWebhookServer();
			}

			const tokenResponse = await generateRoomMemberTokenRequest(roomId, {
				secret: guestSecretOf(member),
				joinMeeting: true,
				participantName: 'Test Member'
			});
			expectMeetError(tokenResponse, errorInsufficientPermissions());
		});

		it('should send permissions-updated signal when member permissions change and participant is in meeting', async () => {
			// Create a member
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const member = createResponse.body as MeetRoomMember;
			const memberId = member.memberId;

			const participantIdentity = memberId; // Participant identity is the same as memberId for members
			await joinMemberToMeeting(memberId, 'Test Member');

			const frontendEventService = container.get(FrontendEventService);
			const sendSignalSpy = jest.spyOn(frontendEventService as any, 'sendSignal');

			// Update room member permissions
			const response = await updateRoomMember(roomId, memberId, {
				customPermissions: {
					recordingControl: true
				}
			});
			expect(response.status).toBe(200);

			expect(sendSignalSpy).toHaveBeenCalledTimes(1);
			expect(sendSignalSpy).toHaveBeenCalledWith(
				roomId,
				{
					roomId,
					participantIdentity: memberId,
					timestamp: expect.any(Number)
				},
				{
					topic: MeetSignalType.MEET_PARTICIPANT_PERMISSIONS_UPDATED,
					destinationIdentities: [participantIdentity]
				}
			);

			// An update that changes nothing does not tell the participant anything
			sendSignalSpy.mockClear();
			expect((await updateRoomMember(roomId, memberId, {})).status).toBe(200);
			expect(sendSignalSpy).not.toHaveBeenCalled();
			sendSignalSpy.mockRestore();
		});

		it('should answer 200 when the request to renew the token cannot be delivered to the participant', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Unreachable Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId as string;
			await joinMemberToMeeting(memberId, 'Unreachable Member');
			const sendDataSpy = jest
				.spyOn(container.get(LiveKitService), 'sendData')
				.mockRejectedValue(new Error('participant unreachable'));

			const response = await updateRoomMember(roomId, memberId, {
				customPermissions: { recordingControl: true }
			});

			expect(response.status).toBe(200);
			expect(response.body.effectivePermissions.recordingControl).toBe(true);
			expect(sendDataSpy).toHaveBeenCalledTimes(1);
			sendDataSpy.mockRestore();
		});

		it('should apply the new media grant to a member in the meeting without their client renewing its token', async () => {
			const createResponse = await createRoomMember(roomId, {
				name: 'Live Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			const memberId = createResponse.body.memberId as string;
			await joinMemberToMeeting(memberId, 'Live Member');

			const response = await updateRoomMember(roomId, memberId, {
				customPermissions: { mediaPublishAudio: false }
			});
			expect(response.status).toBe(200);

			const participant = await container.get(LiveKitService).getParticipant(roomId, memberId);
			expect(participant.permission?.canPublishSources).not.toContain(TrackSource.MICROPHONE);
			expect(participant.permission?.canPublishSources).toContain(TrackSource.CAMERA);

			// A token refresh or a reconnection rebuilds the grant from this metadata
			const { permissions } = JSON.parse(participant.metadata) as MeetRoomMemberTokenMetadata;
			expect(permissions.mediaPublishAudio).toBe(false);
		});
	});

	describe('The data topics of a member in the meeting', () => {
		const topicsOf = async (memberId: string) =>
			dataTopicsOf(await container.get(LiveKitService).getParticipant(roomId, memberId));

		const joinSpeaker = async (name: string) => {
			const createResponse = await createRoomMember(roomId, {
				name,
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions: { chatRead: true, chatWrite: true }
			});
			const memberId = createResponse.body.memberId as string;
			await joinMemberToMeeting(memberId, name);
			return memberId;
		};

		it('should follow a change of chatRead, chatWrite and waitingParticipantAdmin without the client renewing its token', async () => {
			const memberId = await joinSpeaker('Topics Member');

			await updateRoomMember(roomId, memberId, { customPermissions: { chatRead: false } });
			expect(await topicsOf(memberId)).toEqual({ publish: [], subscribe: ['meet.all.*'] });

			await updateRoomMember(roomId, memberId, {
				customPermissions: { chatRead: true, chatWrite: true, waitingParticipantAdmin: true }
			});
			expect(await topicsOf(memberId)).toEqual({
				publish: ['chat.all.*'],
				subscribe: ['meet.all.*', 'meet.waitingAdmins.*', 'chat.all.*']
			});

			await updateRoomMember(roomId, memberId, {
				customPermissions: { chatRead: true, chatWrite: false, waitingParticipantAdmin: true }
			});
			expect(await topicsOf(memberId)).toEqual({
				publish: [],
				subscribe: ['meet.all.*', 'meet.waitingAdmins.*', 'chat.all.*']
			});
		});

		it('should give the moderators chat topics when the base role becomes moderator and take them back when it returns to speaker', async () => {
			const memberId = await joinSpeaker('Role Member');

			await updateRoomMember(roomId, memberId, { baseRole: MeetRoomMemberRole.MODERATOR });
			expect(await topicsOf(memberId)).toEqual({
				publish: ['chat.all.*', 'chat.moderators.*'],
				subscribe: ['meet.all.*', 'meet.waitingAdmins.*', 'chat.all.*', 'chat.moderators.*']
			});

			await updateRoomMember(roomId, memberId, { baseRole: MeetRoomMemberRole.SPEAKER });
			expect(await topicsOf(memberId)).toEqual({
				publish: ['chat.all.*'],
				subscribe: ['meet.all.*', 'chat.all.*']
			});
		});

		it('should keep the transcription of a member using captions when their permissions change', async () => {
			const memberId = await joinSpeaker('Captions Member');
			const { sid } = await container.get(LiveKitService).getParticipant(roomId, memberId);
			await container
				.get(AiAssistantStateService)
				.addParticipant(roomId, MeetAssistantCapabilityName.LIVE_CAPTIONS, sid);

			await updateRoomMember(roomId, memberId, { customPermissions: { chatWrite: false } });

			expect(await topicsOf(memberId)).toEqual({
				publish: [],
				subscribe: ['meet.all.*', 'chat.all.*', 'lk.transcription']
			});
		});
	});

	describe('A session that connects with a token a member update revoked', () => {
		const createSpeaker = async (name: string): Promise<string> => {
			const response = await createRoomMember(roomId, { name, baseRole: MeetRoomMemberRole.SPEAKER });
			return response.body.memberId as string;
		};

		const updateAfterIssuingToken = (memberId: string) =>
			withClockAhead(() =>
				updateRoomMember(roomId, memberId, { customPermissions: { mediaPublishAudio: false } })
			);

		it('should be removed from the meeting when the token was issued before the update', async () => {
			const memberId = await createSpeaker('Stale Member');
			const heldBefore = await joinTokenMetadata(memberId, 'Stale Member');
			const response = await updateAfterIssuingToken(memberId);
			expect(response.status).toBe(200);

			await joinFakeParticipantUntilRemoved(roomId, memberId, heldBefore);

			expect(await container.get(LiveKitService).participantExists(roomId, memberId)).toBe(false);
		});

		it('should stay in the meeting when the token was issued after the update', async () => {
			const memberId = await createSpeaker('Current Member');
			const response = await updateRoomMember(roomId, memberId, {
				customPermissions: { mediaPublishAudio: false }
			});
			expect(response.status).toBe(200);
			const issuedAfter = await joinTokenMetadata(memberId, 'Current Member');

			await joinFakeParticipant(roomId, memberId, issuedAfter);

			// The media server tells Meet of the sessions in the order they join: once a later stale session is
			// removed, this one has been judged too
			const staleMemberId = await createSpeaker('Stale Member');
			const heldBefore = await joinTokenMetadata(staleMemberId, 'Stale Member');
			await updateAfterIssuingToken(staleMemberId);
			await joinFakeParticipantUntilRemoved(roomId, staleMemberId, heldBefore);

			expect(await container.get(LiveKitService).participantExists(roomId, memberId)).toBe(true);
		});
	});

	describe('Update Room Member Validation Tests', () => {
		let memberId: string;

		beforeAll(async () => {
			// Create a member
			const createResponse = await createRoomMember(roomId, {
				name: 'Test Member',
				baseRole: MeetRoomMemberRole.SPEAKER
			});
			memberId = createResponse.body.memberId;
		});

		it('should fail when baseRole is invalid', async () => {
			const response = await updateRoomMember(roomId, memberId, {
				baseRole: 'invalid' as MeetRoomMemberRole
			});
			expectValidationError(response, 'baseRole', 'Invalid enum value');
		});

		it('should fail when customPermissions has invalid boolean values', async () => {
			const response = await updateRoomMember(roomId, memberId, {
				customPermissions: {
					recordingControl: 'not_a_boolean' as unknown as boolean
				}
			});
			expectValidationError(response, 'customPermissions.recordingControl', 'Expected boolean');
		});
	});
});
