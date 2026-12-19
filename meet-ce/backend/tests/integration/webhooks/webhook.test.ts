import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
	LeftEventReason,
	MEET_BROADCAST_REDACTED_STREAM_KEY,
	MEET_PERMISSION_KEYS,
	MeetEventOrigin,
	MeetParticipantType,
	MeetWaitingParticipantStatus,
	MeetWaitingTicketResponse,
	MeetWaitingParticipantStatusChangedPayload,
	MeetParticipantJoinedPayload,
	MeetWaitingParticipantKnockedPayload,
	MeetParticipantLeftPayload,
	MeetParticipantModerationAction,
	MeetChatHistory,
	MeetParticipantRoleChangedPayload,
	MeetRecordingEncodingPreset,
	MeetRecordingInfo,
	MeetRecordingLayout,
	MeetRecordingStatus,
	MeetRoom,
	MeetRoomConfig,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomMemberPermissions,
	MeetRoomMemberRole,
	MeetRoomMemberUIBadge,
	MeetWebhookEventType
} from '@openvidu-meet/typings';
import { Request, Response } from 'express';
import crypto from 'crypto';
import http from 'http';
import type { ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import { EgressInfo, EgressStatus, WebhookEvent } from 'livekit-server-sdk';
import { container } from '../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import { lkWebhookHandler } from '../../../src/controllers/livekit-webhook.controller.js';
import { MeetLock } from '../../../src/helpers/redis.helper.js';
import { RecordingRepository } from '../../../src/repositories/recording.repository.js';
import { LivekitWebhookService } from '../../../src/services/livekit-webhook.service.js';
import { LiveKitService } from '../../../src/services/livekit.service.js';
import { MutexService } from '../../../src/services/mutex.service.js';
import { RecordingService } from '../../../src/services/recording.service.js';
import {
	disconnectFakeParticipants,
	joinFakeParticipant,
	updateParticipantMetadata
} from '../../helpers/livekit-cli-helpers.js';
import {
	admitWaitingParticipant,
	askToJoin,
	createRoom,
	createWebhook,
	deleteAllRecordings,
	deleteAllRooms,
	deleteAllWebhooks,
	deleteRoom,
	getApiKeys,
	endMeeting,
	leaveWaiting,
	rejectWaitingParticipant,
	restoreDefaultGlobalConfig,
	startTestServer,
	updateParticipant
} from '../../helpers/request-helpers.js';
import {
	setupSingleRoom,
	setupSingleRoomWithRecording,
	startWebhookServer,
	stopWebhookServer
} from '../../helpers/test-scenarios.js';
import {
	pollUntil,
	ReceivedWebhook,
	waitForRecordingToStop,
	waitForRoomToDelete,
	waitForWebhookCount,
	waitForWebhookEvent
} from '../../helpers/wait-helpers.js';

describe('Webhook Integration Tests', () => {
	let receivedWebhooks: ReceivedWebhook[] = [];
	// The deployment's first API key, which is the secret the dispatcher signs with.
	let apiKey: string;
	let webhookUrl: string;

	const defaultRoomConfig: MeetRoomConfig = {
		recording: {
			enabled: true,
			layout: MeetRecordingLayout.GRID,
			encoding: MeetRecordingEncodingPreset.H264_720P_30
		},
		chat: { enabled: true, persist: true, history: MeetChatHistory.CURRENT_MEETING },
		virtualBackground: { enabled: true },
		e2ee: { enabled: false },
		broadcast: {
			enabled: false,
			destinations: [],
			layout: MeetRecordingLayout.GRID,
			encoding: MeetRecordingEncodingPreset.H264_720P_30
		},
		captions: { enabled: true },
		raiseHand: { enabled: true },
		file: { enabled: true },
		reactions: { enabled: true },
		initialAudioActive: true,
		initialVideoActive: true
	};

	beforeAll(async () => {
		await startTestServer();

		// Start test server for webhooks
		apiKey = (await getApiKeys()).body[0].key;

		webhookUrl = await startWebhookServer((req) => {
			receivedWebhooks.push({
				headers: req.headers,
				body: req.body,
				rawBody: req.rawBody
			});
		});
	});

	beforeEach(async () => {
		receivedWebhooks = [];
		// Register the receiver as the only webhook of the deployment
		await deleteAllWebhooks();
		await createWebhook({ url: webhookUrl });
	});

	afterAll(async () => {
		await stopWebhookServer();
		await restoreDefaultGlobalConfig();

		await disconnectFakeParticipants();
		await deleteAllRooms();
		await deleteAllRecordings();
		await deleteAllWebhooks();
	});

	// Recomputed over the received bytes, never over a re-serialization of the parsed body: that is
	// the whole point of the signature, and the only way this suite notices if the wire format drifts.
	const expectValidSignature = (webhook: ReceivedWebhook) => {
		const timestamp = webhook.headers['x-timestamp'];
		expect(timestamp).toBeDefined();

		const expected = crypto.createHmac('sha256', apiKey).update(`${timestamp}.${webhook.rawBody}`).digest('hex');
		expect(webhook.headers['x-signature']).toBe(expected);
	};

	describe('Webhook sending', () => {
		it('should not send webhooks when the registered webhook is disabled', async () => {
			await deleteAllWebhooks();
			await createWebhook({ url: webhookUrl, enabled: false });

			const { room, moderatorToken } = await setupSingleRoom(true);

			// Delivery is asynchronous, so an empty list right here only means "not yet". Re-enable
			// the webhook and end the meeting: `meeting_ended` is strictly later than the
			// `meeting_started` under test, so once it lands on the same receiver, a delivery of
			// `meeting_started` would already have landed too.
			await deleteAllWebhooks();
			await createWebhook({ url: webhookUrl });
			await endMeeting(room.roomId, moderatorToken);
			await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_ENDED, {
				roomId: room.roomId
			});

			// Only the two events of the disabled window are denied: ending the meeting emits its
			// own participant_left alongside meeting_ended.
			const deniedEvents = [MeetWebhookEventType.MEETING_STARTED, MeetWebhookEventType.PARTICIPANT_JOINED];
			expect(receivedWebhooks.filter((webhook) => deniedEvents.includes(webhook.body.event))).toEqual([]);
			expect(
				receivedWebhooks.filter((webhook) => webhook.body.event === MeetWebhookEventType.MEETING_ENDED)
			).toHaveLength(1);
		});

		it('should send meeting_started webhook when room is created', async () => {
			const context = await setupSingleRoom(true, 'TEST_ROOM', defaultRoomConfig);
			const roomData = context.room;

			// Wait for 'meetingStarted' webhook to be delivered
			const meetingStartedWebhook = await waitForWebhookEvent(
				receivedWebhooks,
				MeetWebhookEventType.MEETING_STARTED
			);
			expect(meetingStartedWebhook.body.data.roomId).toBe(roomData.roomId);
			expect(meetingStartedWebhook.body.creationDate).toBeLessThanOrEqual(Date.now());
			expect(meetingStartedWebhook.body.creationDate).toBeGreaterThanOrEqual(Date.now() - 3000);

			const room: MeetRoom = meetingStartedWebhook.body.data as MeetRoom;
			expect(room.roomId).toBe(roomData.roomId);
			expect(room.config).toEqual(defaultRoomConfig);

			// The role permissions of the payload carry BOTH key sets, like REST responses. Removed in
			// 3.12.0 with the deprecated spellings.
			const moderatorPermissions = room.roles.moderator.permissions as unknown as Record<string, boolean>;
			expect(moderatorPermissions.recordingControl).toBe(true);
			expect(moderatorPermissions.canRecord).toBe(true);
			expect(moderatorPermissions.canRetrieveRecordings).toBe(true);

			expectValidSignature(meetingStartedWebhook);
		});

		it('should send the room destinations of meeting webhooks without their stream key', async () => {
			const url = 'rtmp://rtmp-sink.invalid:1935/live/abcd-1234';
			const { room, moderatorToken } = await setupSingleRoom(true, 'TEST_ROOM', {
				broadcast: { enabled: true, destinations: [{ name: 'Stream', url }] }
			});

			const started = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_STARTED, {
				roomId: room.roomId
			});
			await endMeeting(room.roomId, moderatorToken);
			const ended = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_ENDED, {
				roomId: room.roomId
			});

			for (const webhook of [started, ended]) {
				expect((webhook.body.data as MeetRoom).config.broadcast.destinations).toMatchObject([
					{ url: `rtmp://rtmp-sink.invalid:1935/live/${MEET_BROADCAST_REDACTED_STREAM_KEY}` }
				]);
				expect(webhook.rawBody).not.toContain('abcd-1234');
			}
		});

		// An all-ASCII payload cannot tell a receiver that hashes the bytes as received from one that
		// hashes a re-serialization of the parsed body: both produce the same string. Only a payload
		// carrying non-ASCII text does, and room names, participant names and metadata are free text.
		it('should sign the bytes as sent when the payload carries non-ASCII text', async () => {
			const roomName = 'Sala de reunión 🎥';
			const { room } = await setupSingleRoom(true, roomName);

			const meetingStartedWebhook = await waitForWebhookEvent(
				receivedWebhooks,
				MeetWebhookEventType.MEETING_STARTED,
				{ roomId: room.roomId }
			);

			expect((meetingStartedWebhook.body.data as MeetRoom).roomName).toBe(roomName);
			expect(meetingStartedWebhook.rawBody).toContain(roomName);
			expectValidSignature(meetingStartedWebhook);

			// The same document as the escaping JSON encoders emit by default (Python's `json.dumps`,
			// PHP's `json_encode`): different bytes, so it can never reproduce the digest. This is the
			// mistake the published recipes made, and what makes them reject genuine deliveries.
			const asciiEscaped = meetingStartedWebhook.rawBody.replace(
				/[^\x00-\x7f]/g,
				(char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
			);
			const escapedDigest = crypto
				.createHmac('sha256', apiKey)
				.update(`${meetingStartedWebhook.headers['x-timestamp']}.${asciiEscaped}`)
				.digest('hex');
			expect(meetingStartedWebhook.headers['x-signature']).not.toBe(escapedDigest);
		});

		it('should send meeting_ended webhook when meeting is closed', async () => {
			const context = await setupSingleRoom(true, 'TEST_ROOM', defaultRoomConfig);
			const roomData = context.room;
			const moderatorToken = context.moderatorToken;

			// Close the room
			await endMeeting(roomData.roomId, moderatorToken);

			// Wait for 'meetingEnded' webhook to be delivered
			const meetingEndedWebhook = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_ENDED);
			expect(meetingEndedWebhook.body.creationDate).toBeLessThanOrEqual(Date.now());
			expect(meetingEndedWebhook.body.creationDate).toBeGreaterThanOrEqual(Date.now() - 3000);

			const room: MeetRoom = meetingEndedWebhook.body.data as MeetRoom;
			expect(room.roomId).toBe(roomData.roomId);
			expect(room.config).toEqual(defaultRoomConfig);

			// Same dual-key-set payload as meeting_started (removed in 3.12.0).
			const speakerPermissions = room.roles.speaker.permissions as unknown as Record<string, boolean>;
			expect(typeof speakerPermissions.chatWrite).toBe('boolean');
			expect(speakerPermissions.canWriteChat).toBe(speakerPermissions.chatWrite);

			expectValidSignature(meetingEndedWebhook);
		});

		it('should send meeting_ended when room is forcefully deleted', async () => {
			const context = await setupSingleRoom(true, 'TEST_ROOM', defaultRoomConfig);
			const roomData = context.room;
			// Forcefully delete the room
			await deleteRoom(roomData.roomId, { withMeeting: MeetRoomDeletionPolicyWithMeeting.FORCE });
			await waitForRoomToDelete(roomData.roomId); // Wait for the room deletion to be persisted
			// Wait for 'meetingEnded' webhook to be delivered
			const meetingEndedWebhook = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_ENDED);
			expect(meetingEndedWebhook.body.data.roomId).toBe(roomData.roomId);
			expect(meetingEndedWebhook.body.creationDate).toBeLessThanOrEqual(Date.now());
			expect(meetingEndedWebhook.body.creationDate).toBeGreaterThanOrEqual(Date.now() - 3000);

			const room: MeetRoom = meetingEndedWebhook.body.data as MeetRoom;
			expect(room.roomId).toBe(roomData.roomId);
			expect(room.config).toEqual(defaultRoomConfig);

			expectValidSignature(meetingEndedWebhook);
		});

		it('should send participantJoined webhook when a participant joins the meeting', async () => {
			const context = await setupSingleRoom(true);
			const roomData = context.room;

			const participantJoinedWebhook = await waitForWebhookEvent(
				receivedWebhooks,
				MeetWebhookEventType.PARTICIPANT_JOINED,
				{ roomId: roomData.roomId }
			);
			expect(participantJoinedWebhook.body.creationDate).toBeLessThanOrEqual(Date.now());
			expect(participantJoinedWebhook.body.creationDate).toBeGreaterThanOrEqual(Date.now() - 3000);

			const payload = participantJoinedWebhook.body.data as MeetParticipantJoinedPayload;
			expect(payload.roomId).toBe(roomData.roomId);
			expect(payload.roomName).toBe(roomData.roomName);
			expect(payload.participant.participantIdentity).toBe('TEST_PARTICIPANT');
			// The fake CLI participant joins without any Meet room-member token metadata, so it falls
			// back to the speaker role and carries no type.
			expect(payload.participant.role).toBe(MeetRoomMemberRole.SPEAKER);
			expect(payload.participant).not.toHaveProperty('type');
			expect(payload.participant.joinDate).toBeLessThanOrEqual(Date.now());

			expectValidSignature(participantJoinedWebhook);
		});

		it('should send participantLeft webhook when a participant leaves the meeting', async () => {
			const context = await setupSingleRoom(true);
			const roomData = context.room;

			// A second participant, kicked deliberately: TEST_PARTICIPANT stays connected so the
			// meeting keeps running and doesn't also fire a competing meetingEnded webhook.
			const leavingIdentity = 'TEST_PARTICIPANT_LEAVING';
			await joinFakeParticipant(roomData.roomId, leavingIdentity);

			const startDate = Date.now();
			const livekitService = container.get(LiveKitService);
			await livekitService.deleteParticipant(roomData.roomId, leavingIdentity);

			const participantLeftWebhook = await waitForWebhookEvent(
				receivedWebhooks,
				MeetWebhookEventType.PARTICIPANT_LEFT,
				{ roomId: roomData.roomId }
			);
			expect(participantLeftWebhook.body.creationDate).toBeGreaterThanOrEqual(startDate);

			const payload = participantLeftWebhook.body.data as MeetParticipantLeftPayload;
			expect(payload.roomId).toBe(roomData.roomId);
			expect(payload.roomName).toBe(roomData.roomName);
			expect(payload.participant.participantIdentity).toBe(leavingIdentity);
			expect(payload.participant.leaveReason).toBe(LeftEventReason.PARTICIPANT_KICKED);
			expect(payload.participant.leaveDate).toBeGreaterThanOrEqual(startDate);
			expect(payload.participant.durationSeconds).toBeGreaterThanOrEqual(0);

			expectValidSignature(participantLeftWebhook);
		});

		it('should send participantLeft webhooks with the meeting_ended reason when the meeting is ended through the API', async () => {
			const { room, moderatorToken } = await setupSingleRoom(true);

			await endMeeting(room.roomId, moderatorToken);

			const participantLeftWebhook = await waitForWebhookEvent(
				receivedWebhooks,
				MeetWebhookEventType.PARTICIPANT_LEFT,
				{ roomId: room.roomId }
			);
			const payload = participantLeftWebhook.body.data as MeetParticipantLeftPayload;
			expect(payload.participant.participantIdentity).toBe('TEST_PARTICIPANT');
			expect(payload.participant.leaveReason).toBe(LeftEventReason.MEETING_ENDED);
		});

		it('should echo the app-provided correlation fields in the participantLeft webhook', async () => {
			const context = await setupSingleRoom(true);
			const roomData = context.room;

			const leavingIdentity = 'TEST_PARTICIPANT_CORRELATED';
			await joinFakeParticipant(roomData.roomId, leavingIdentity);

			// The CLI participant joins without Meet metadata; stamp it as a real join would have,
			// including the app-provided correlation fields, before disconnecting it.
			await updateParticipantMetadata(roomData.roomId, leavingIdentity, {
				iat: Date.now(),
				roomId: roomData.roomId,
				permissions: Object.fromEntries(
					MEET_PERMISSION_KEYS.map((key) => [key, true])
				) as unknown as MeetRoomMemberPermissions,
				badge: MeetRoomMemberUIBadge.OTHER,
				externalId: 'crm-user_42',
				metadata: '{"department": "cardiology"}'
			});

			const livekitService = container.get(LiveKitService);
			await livekitService.deleteParticipant(roomData.roomId, leavingIdentity);

			const participantLeftWebhook = await waitForWebhookEvent(
				receivedWebhooks,
				MeetWebhookEventType.PARTICIPANT_LEFT,
				{ roomId: roomData.roomId }
			);

			const payload = participantLeftWebhook.body.data as MeetParticipantLeftPayload;
			expect(payload.participant.participantIdentity).toBe(leavingIdentity);
			expect(payload.participant.externalId).toBe('crm-user_42');
			expect(payload.participant.metadata).toBe('{"department": "cardiology"}');
			expect(payload.participant.role).toBe(MeetRoomMemberRole.SPEAKER);

			expectValidSignature(participantLeftWebhook);
		});

		it('should send participantRoleChanged webhooks when a participant is promoted and demoted', async () => {
			const context = await setupSingleRoom(true);
			const roomData = context.room;
			const participantIdentity = 'TEST_PARTICIPANT';

			// The CLI participant joins without Meet metadata; stamp it as a speaker joining through Meet.
			await updateParticipantMetadata(roomData.roomId, participantIdentity, {
				iat: Date.now(),
				roomId: roomData.roomId,
				permissions: roomData.roles.speaker.permissions,
				badge: MeetRoomMemberUIBadge.OTHER,
				externalId: 'crm-user_42'
			});

			const isRoleChange = (webhook: ReceivedWebhook) =>
				webhook.body.event === MeetWebhookEventType.PARTICIPANT_ROLE_CHANGED;
			const roleChangedPayloads = async (count: number) => {
				await waitForWebhookCount(receivedWebhooks, isRoleChange, count);
				const webhooks = receivedWebhooks.filter(isRoleChange);
				webhooks.forEach(expectValidSignature);
				return webhooks.map((webhook) => webhook.body.data as MeetParticipantRoleChangedPayload);
			};

			await updateParticipant(
				roomData.roomId,
				participantIdentity,
				MeetParticipantModerationAction.UPGRADE,
				context.moderatorToken
			);
			const [promotion] = await roleChangedPayloads(1);
			expect(promotion.roomId).toBe(roomData.roomId);
			expect(promotion.roomName).toBe(roomData.roomName);
			expect(promotion.participant.participantIdentity).toBe(participantIdentity);
			expect(promotion.participant.role).toBe(MeetRoomMemberRole.MODERATOR);
			expect(promotion.participant.type).toBe(MeetParticipantType.ANONYMOUS);
			expect(promotion.participant.externalId).toBe('crm-user_42');
			expect(promotion.participant.audioActive).toEqual(expect.any(Boolean));
			expect(promotion.participant.handRaised).toBe(false);

			await updateParticipant(
				roomData.roomId,
				participantIdentity,
				MeetParticipantModerationAction.DOWNGRADE,
				context.moderatorToken
			);
			const [, demotion] = await roleChangedPayloads(2);
			expect(demotion.participant.participantIdentity).toBe(participantIdentity);
			expect(demotion.participant.role).toBe(MeetRoomMemberRole.SPEAKER);
			expect(demotion.participant.type).toBe(MeetParticipantType.ANONYMOUS);
		});

		it('should answer a promotion without waiting for a receiver that does not answer', async () => {
			const unanswered: ServerResponse[] = [];
			const silentReceiver = http.createServer((req, res) => {
				req.resume();
				unanswered.push(res);
			});
			await new Promise<void>((resolve) => silentReceiver.listen(0, resolve));

			try {
				await deleteAllWebhooks();
				await createWebhook({ url: `http://localhost:${(silentReceiver.address() as AddressInfo).port}/hook` });
				const { room, moderatorToken } = await setupSingleRoom(true);
				await updateParticipantMetadata(room.roomId, 'TEST_PARTICIPANT', {
					iat: Date.now(),
					roomId: room.roomId,
					permissions: room.roles.speaker.permissions,
					badge: MeetRoomMemberUIBadge.OTHER
				});

				const startedAt = Date.now();
				const response = await updateParticipant(
					room.roomId,
					'TEST_PARTICIPANT',
					MeetParticipantModerationAction.UPGRADE,
					moderatorToken
				);

				expect(response.status).toBe(200);
				expect(Date.now() - startedAt).toBeLessThan(INTERNAL_CONFIG.WEBHOOK_REQUEST_TIMEOUT);
				await pollUntil(async () => unanswered.length > 0, { errorMessage: 'the receiver was never called' });
			} finally {
				unanswered.forEach((res) => res.end());
				silentReceiver.closeAllConnections();
				await new Promise<void>((resolve) => silentReceiver.close(() => resolve()));
			}
		});

		it('should send waitingParticipantKnocked once per wait and waitingParticipantStatusChanged for every later change', async () => {
			const { room, speakerSecret } = await setupSingleRoom(false, 'LOCKED_ROOM', undefined, {
				lock: { enabled: true }
			});
			const { roomId } = room;
			const knock = async (name: string) =>
				(await askToJoin(roomId, speakerSecret, name)).body as MeetWaitingTicketResponse;
			const ana = await knock('Ana');
			const bob = await knock('Bob');
			const carla = await knock('Carla');

			await admitWaitingParticipant(roomId, ana.participant.participantIdentity);
			await rejectWaitingParticipant(roomId, bob.participant.participantIdentity);
			await leaveWaiting(roomId, carla.waitingTicket);

			const ofRoom = (event: MeetWebhookEventType) => (webhook: ReceivedWebhook) =>
				webhook.body.event === event && (webhook.body.data as { roomId: string }).roomId === roomId;
			await waitForWebhookCount(
				receivedWebhooks,
				ofRoom(MeetWebhookEventType.WAITING_PARTICIPANT_STATUS_CHANGED),
				3
			);
			const knocked = receivedWebhooks.filter(ofRoom(MeetWebhookEventType.WAITING_PARTICIPANT_KNOCKED));
			const changes = receivedWebhooks.filter(ofRoom(MeetWebhookEventType.WAITING_PARTICIPANT_STATUS_CHANGED));
			[...knocked, ...changes].forEach(expectValidSignature);

			expect(
				knocked.map(
					({ body }) => (body.data as MeetWaitingParticipantKnockedPayload).participant.participantName
				)
			).toEqual(['Ana', 'Bob', 'Carla']);
			expect(knocked[0]!.body.data).toEqual({
				roomId,
				roomName: room.roomName,
				participant: {
					participantIdentity: ana.participant.participantIdentity,
					participantName: 'Ana',
					type: MeetParticipantType.ANONYMOUS,
					role: MeetRoomMemberRole.SPEAKER,
					knockDate: expect.any(Number)
				}
			});
			expect(
				changes.map(({ body }) => {
					const { participant, status, origin } = body.data as MeetWaitingParticipantStatusChangedPayload;
					return [participant.participantName, status, origin];
				})
			).toEqual([
				['Ana', MeetWaitingParticipantStatus.ADMITTED, MeetEventOrigin.MODERATOR],
				['Bob', MeetWaitingParticipantStatus.REJECTED, MeetEventOrigin.MODERATOR],
				['Carla', MeetWaitingParticipantStatus.LEFT, MeetEventOrigin.PARTICIPANT]
			]);
		});

		it('should send the waiting participant webhooks of its room only to a webhook scoped to a room', async () => {
			const scoped = await setupSingleRoom(false, 'LOCKED_ROOM', undefined, { lock: { enabled: true } });
			const other = await setupSingleRoom(false, 'LOCKED_ROOM', undefined, { lock: { enabled: true } });
			await deleteAllWebhooks();
			await createWebhook({ url: webhookUrl, roomId: scoped.room.roomId });

			await askToJoin(other.room.roomId, other.speakerSecret, 'Bob');
			await askToJoin(scoped.room.roomId, scoped.speakerSecret, 'Ana');
			await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.WAITING_PARTICIPANT_KNOCKED, {
				roomId: scoped.room.roomId
			});

			expect(
				receivedWebhooks.filter(
					(webhook) => (webhook.body.data as { roomId?: string }).roomId === other.room.roomId
				)
			).toEqual([]);
		});

		it('should send recordingStarted, recordingUpdated and recordingEnded webhooks when recording is started and stopped', async () => {
			const startDate = Date.now();
			const context = await setupSingleRoomWithRecording(true, '2s');
			const roomData = context.room;
			const recordingId = context.recordingId;

			await waitForRecordingToStop(recordingId!); // Wait for the recording to stop and webhook to be processed

			// Wait for all 4 recording webhooks to be delivered (STARTED, ACTIVE, ENDING, COMPLETE)
			await waitForWebhookCount(receivedWebhooks, (w) => w.body.event.startsWith('recording'), 4, {
				errorMessage: 'Expected 4 recording webhooks (started, active, ending, complete)'
			});

			const recordingWebhooks = receivedWebhooks.filter((w) => w.body.event.startsWith('recording'));
			// STARTED, ACTIVE, ENDING, COMPLETE
			expect(recordingWebhooks.length).toBe(4);

			// Check recording_started webhook
			const recordingStartedWebhook = receivedWebhooks.find(
				(w) => w.body.event === MeetWebhookEventType.RECORDING_STARTED
			)!;

			let data = recordingStartedWebhook.body.data as MeetRecordingInfo;
			expect(data.roomId).toBe(roomData.roomId);
			expect(data.recordingId).toBe(recordingId);
			expect(recordingStartedWebhook.body.creationDate).toBeLessThan(Date.now());
			expect(recordingStartedWebhook.body.creationDate).toBeGreaterThan(startDate);

			expectValidSignature(recordingStartedWebhook);
			expect(recordingStartedWebhook.body.event).toBe(MeetWebhookEventType.RECORDING_STARTED);
			expect(data.status).toBe(MeetRecordingStatus.STARTING);
			expect(data.layout).toBeDefined();

			if (data.layout) {
				expect(Object.values(MeetRecordingLayout)).toContain(data.layout);
			}

			// Validate encoding is present and coherent with default value
			expect(data.encoding).toBeDefined();
			expect(data.encoding).toBe(MeetRecordingEncodingPreset.H264_720P_30);
			// Check recording_updated webhook
			const recordingUpdatedWebhook = receivedWebhooks.find(
				(w) => w.body.event === MeetWebhookEventType.RECORDING_UPDATED
			)!;
			data = recordingUpdatedWebhook.body.data as MeetRecordingInfo;
			expect(data.roomId).toBe(roomData.roomId);
			expect(data.recordingId).toBe(recordingId);
			expect(recordingUpdatedWebhook.body.creationDate).toBeLessThan(Date.now());
			expect(recordingUpdatedWebhook.body.creationDate).toBeGreaterThan(startDate);
			expectValidSignature(recordingUpdatedWebhook);
			expect(recordingUpdatedWebhook.body.event).toBe(MeetWebhookEventType.RECORDING_UPDATED);
			expect(data.status).toBe(MeetRecordingStatus.ACTIVE);
			expect(data.layout).toBeDefined();

			if (data.layout) {
				expect(Object.values(MeetRecordingLayout)).toContain(data.layout);
			}

			// Validate encoding is present and coherent with default value
			expect(data.encoding).toBeDefined();
			expect(data.encoding).toBe('H264_720P_30');

			// Check recording_ended webhook
			const recordingEndedWebhook = receivedWebhooks.find(
				(w) => w.body.event === MeetWebhookEventType.RECORDING_ENDED
			)!;
			data = recordingEndedWebhook.body.data as MeetRecordingInfo;
			expect(data.roomId).toBe(roomData.roomId);
			expect(data.recordingId).toBe(recordingId);
			expect(recordingEndedWebhook.body.creationDate).toBeLessThan(Date.now());
			expect(recordingEndedWebhook.body.creationDate).toBeGreaterThan(startDate);
			expectValidSignature(recordingEndedWebhook);
			expect(recordingEndedWebhook.body.event).toBe(MeetWebhookEventType.RECORDING_ENDED);
			expect(data.status).not.toBe(MeetRecordingStatus.ENDING);
			expect(data.status).toBe(MeetRecordingStatus.COMPLETE);
			expect(data.layout).toBeDefined();

			if (data.layout) {
				expect(Object.values(MeetRecordingLayout)).toContain(data.layout);
			}

			// Validate encoding is present and coherent with default value
			expect(data.encoding).toBeDefined();
			expect(data.encoding).toBe('H264_720P_30');
		});
	});

	describe('Recording that outlives its meeting', () => {
		afterEach(() => {
			jest.restoreAllMocks();
		});

		it('ends the recording without waiting on the LiveKit room that no longer exists', async () => {
			const { roomId, roomName } = await createRoom({ roomName: 'webhook-recording-after-meeting' });
			const egressId = 'EG_after_meeting';
			const recording: MeetRecordingInfo = {
				recordingId: `${roomId}--${egressId}--1234567890`,
				roomId,
				roomName,
				status: MeetRecordingStatus.ACTIVE,
				layout: MeetRecordingLayout.GRID,
				encoding: MeetRecordingEncodingPreset.H264_720P_30,
				startDate: Date.now() - 60_000,
				filename: `${roomId}--1234567890.mp4`
			};
			await container.get(RecordingRepository).create(recording);
			jest.spyOn(container.get(RecordingService), 'toRecordingInfo').mockResolvedValueOnce({
				...recording,
				status: MeetRecordingStatus.COMPLETE,
				endDate: Date.now()
			});
			const sendDataSpy = jest.spyOn(container.get(LiveKitService), 'sendData');

			const startedAt = Date.now();
			await container.get(LivekitWebhookService).handleEgressEnded({
				egressId,
				roomName: roomId,
				status: EgressStatus.EGRESS_COMPLETE,
				fileResults: [{ filename: recording.filename }],
				streamResults: []
			} as unknown as EgressInfo);

			expect(Date.now() - startedAt).toBeLessThan(2000);
			expect(sendDataSpy).not.toHaveBeenCalled();
			expect((await container.get(RecordingRepository).findByRecordingId(recording.recordingId))?.status).toBe(
				MeetRecordingStatus.COMPLETE
			);
			await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.RECORDING_ENDED, { roomId });
		});
	});

	describe('Webhook locking mechanism', () => {
		type WebhookReceiverLike = {
			receive: (body: string, auth?: string) => Promise<WebhookEvent>;
		};

		const createWebhookEvent = (id: string, roomName: string): WebhookEvent =>
			({
				id,
				event: 'room_started',
				room: {
					name: roomName,
					metadata: '{"openviduMeet": true}'
				}
			}) as unknown as WebhookEvent;

		const createMockRequest = (event: WebhookEvent): Request =>
			({
				body: JSON.stringify(event),
				get: (header: string) => (header === 'Authorization' ? 'Bearer test' : undefined)
			}) as unknown as Request;

		const createMockResponse = (): Response => {
			const response = {
				status: jest.fn().mockReturnThis(),
				send: jest.fn().mockReturnThis()
			};

			return response as unknown as Response;
		};

		const getWebhookReceiver = (livekitWebhookService: LivekitWebhookService): WebhookReceiverLike =>
			(livekitWebhookService as unknown as { webhookReceiver: WebhookReceiverLike }).webhookReceiver;

		afterEach(async () => {
			jest.restoreAllMocks();
		});

		it('should process the same webhook event only once when multiple requests are received concurrently', async () => {
			const livekitWebhookService = container.get(LivekitWebhookService);
			const mutexService = container.get(MutexService);
			const webhookEvent = createWebhookEvent('same-event-id', 'same-room');
			const lockKey = MeetLock.getWebhookLock(webhookEvent);

			const webhookReceiver = getWebhookReceiver(livekitWebhookService);

			jest.spyOn(webhookReceiver, 'receive').mockResolvedValue(webhookEvent);
			jest.spyOn(livekitWebhookService, 'webhookEventBelongsToOpenViduMeet').mockResolvedValue(true);

			// The handler holds the lock until the seven requests that lost it have been answered
			let releaseHandler!: () => void;
			const handlerHeld = new Promise<void>((resolve) => {
				releaseHandler = resolve;
			});
			let answeredRequests = 0;

			const handleRoomStartedMock = jest
				.spyOn(livekitWebhookService, 'handleRoomStarted')
				.mockImplementation(() => handlerHeld);

			// Simulate 8 concurrent requests with the same webhook event
			const concurrentRequests = Array.from({ length: 8 }, () =>
				lkWebhookHandler(createMockRequest(webhookEvent), createMockResponse()).then(() => {
					answeredRequests++;

					if (answeredRequests === 7) releaseHandler();
				})
			);

			await Promise.all(concurrentRequests);

			expect(handleRoomStartedMock).toHaveBeenCalledTimes(1);
			expect(await mutexService.lockExists(lockKey)).toBe(false);
		});

		it('should not block different webhook events from being processed concurrently', async () => {
			const livekitWebhookService = container.get(LivekitWebhookService);
			const mutexService = container.get(MutexService);
			const webhookEventA = createWebhookEvent('event-a', 'room-a');
			const webhookEventB = createWebhookEvent('event-b', 'room-b');
			const lockKeyA = MeetLock.getWebhookLock(webhookEventA);
			const lockKeyB = MeetLock.getWebhookLock(webhookEventB);

			const webhookReceiver = getWebhookReceiver(livekitWebhookService);

			jest.spyOn(webhookReceiver, 'receive').mockImplementation(
				async (body: string) => JSON.parse(body) as WebhookEvent
			);
			jest.spyOn(livekitWebhookService, 'webhookEventBelongsToOpenViduMeet').mockResolvedValue(true);

			const runningHandlers: string[] = [];
			let releaseHandlers!: () => void;
			const handlersHeld = new Promise<void>((resolve) => {
				releaseHandlers = resolve;
			});

			const handleRoomStartedMock = jest
				.spyOn(livekitWebhookService, 'handleRoomStarted')
				.mockImplementation(async (room) => {
					runningHandlers.push(room.name);
					await handlersHeld;
				});

			const handled = Promise.all([
				lkWebhookHandler(createMockRequest(webhookEventA), createMockResponse()),
				lkWebhookHandler(createMockRequest(webhookEventB), createMockResponse())
			]);

			try {
				// Both handlers run at the same time: neither has finished when the other one starts
				await pollUntil(async () => runningHandlers.length === 2, {
					errorMessage: 'The two webhook events were not processed concurrently'
				});
			} finally {
				releaseHandlers();
			}

			await handled;

			expect(handleRoomStartedMock).toHaveBeenCalledTimes(2);
			expect(await mutexService.lockExists(lockKeyA)).toBe(false);
			expect(await mutexService.lockExists(lockKeyB)).toBe(false);
		});

		it('should release locks properly after processing webhook events', async () => {
			const livekitWebhookService = container.get(LivekitWebhookService);
			const mutexService = container.get(MutexService);
			const webhookEvent = createWebhookEvent('releasable-event-id', 'release-room');
			const lockKey = MeetLock.getWebhookLock(webhookEvent);
			const registryKey = MeetLock.getRegistryLock(lockKey);

			const webhookReceiver = getWebhookReceiver(livekitWebhookService);

			jest.spyOn(webhookReceiver, 'receive').mockResolvedValue(webhookEvent);
			jest.spyOn(livekitWebhookService, 'webhookEventBelongsToOpenViduMeet').mockResolvedValue(true);
			const handleRoomStartedMock = jest.spyOn(livekitWebhookService, 'handleRoomStarted').mockResolvedValue();

			await lkWebhookHandler(createMockRequest(webhookEvent), createMockResponse());
			expect(await mutexService.lockExists(lockKey)).toBe(false);
			expect(await mutexService.lockRegistryExists(registryKey)).toBe(false);

			await lkWebhookHandler(createMockRequest(webhookEvent), createMockResponse());
			expect(handleRoomStartedMock).toHaveBeenCalledTimes(2);
			expect(await mutexService.lockExists(lockKey)).toBe(false);
			expect(await mutexService.lockRegistryExists(registryKey)).toBe(false);
		});

		it('should keep the lock past its TTL while the callback runs and free it once it finishes', async () => {
			const mutexService = container.get(MutexService);
			const webhookEvent = createWebhookEvent('ttl-hold-event-id', 'ttl-hold-room');
			const lockKey = MeetLock.getWebhookLock(webhookEvent);

			const extend = jest.spyOn(mutexService as unknown as { extend: () => Promise<void> }, 'extend');

			await mutexService.withLock(lockKey, 200, async () => {
				// The third extension happens after the lock's TTL: only an extended lock is still held
				await pollUntil(async () => extend.mock.calls.length >= 3, {
					errorMessage: 'The lock was not extended while its callback ran'
				});
				expect(await mutexService.lockExists(lockKey)).toBe(true);
			});

			expect(await mutexService.lockExists(lockKey)).toBe(false);
		});

		it('should free the lock of a holder that died once its TTL expires', async () => {
			const mutexService = container.get(MutexService);
			const webhookEvent = createWebhookEvent('ttl-expire-event-id', 'ttl-expire-room');
			const lockKey = MeetLock.getWebhookLock(webhookEvent);

			// A lock taken and never extended or released, as a process that crashed leaves it
			await (mutexService as unknown as { acquire(key: string, ttl: number): Promise<unknown> }).acquire(
				lockKey,
				200
			);
			expect(await mutexService.lockExists(lockKey)).toBe(true);

			await pollUntil(async () => !(await mutexService.lockExists(lockKey)), {
				errorMessage: 'The lock of a dead holder did not expire'
			});
		});
	});

	// Regression guard for the webhook memory/fd leak: the handler MUST always send an
	// HTTP response. If any branch returns without responding, the LiveKit server keeps
	// the connection open forever (it has no delivery timeout), which pins the
	// request/response/socket graph in memory and leaks a file descriptor per webhook.
	// The bug: the "event does not belong to OpenVidu Meet" branch returned without a
	// response, so plain LiveKit-API usage (rooms not created through Meet) leaked.
	describe('Webhook handler always responds (no hung connections)', () => {
		const createWebhookEvent = (id: string, roomName: string, belongsToMeet: boolean): WebhookEvent =>
			({
				id,
				event: 'room_started',
				room: {
					name: roomName,
					metadata: belongsToMeet ? '{"openviduMeet": true}' : '{}'
				}
			}) as unknown as WebhookEvent;

		const createMockRequest = (event: WebhookEvent): Request =>
			({
				body: JSON.stringify(event),
				get: (header: string) => (header === 'Authorization' ? 'Bearer test' : undefined)
			}) as unknown as Request;

		const createMockResponse = () => ({
			status: jest.fn().mockReturnThis(),
			send: jest.fn().mockReturnThis()
		});

		const getWebhookReceiver = (service: LivekitWebhookService) =>
			(
				service as unknown as {
					webhookReceiver: { receive: (body: string, auth?: string) => Promise<WebhookEvent> };
				}
			).webhookReceiver;

		const expectResponseSent = (res: ReturnType<typeof createMockResponse>) => {
			// A 200 must be sent so the underlying HTTP connection can be released.
			expect(res.status).toHaveBeenCalledWith(200);
			expect(res.send).toHaveBeenCalled();
		};

		afterEach(() => {
			jest.restoreAllMocks();
		});

		it('responds 200 when the event does NOT belong to OpenVidu Meet (leak regression)', async () => {
			const service = container.get(LivekitWebhookService);
			const event = createWebhookEvent('external-event', 'external-room', false);

			jest.spyOn(getWebhookReceiver(service), 'receive').mockResolvedValue(event);
			jest.spyOn(service, 'webhookEventBelongsToOpenViduMeet').mockResolvedValue(false);
			const handleRoomStartedSpy = jest.spyOn(service, 'handleRoomStarted');

			const res = createMockResponse();
			await lkWebhookHandler(createMockRequest(event), res as unknown as Response);

			expectResponseSent(res);
			// Events for rooms Meet does not own must be skipped, but still acknowledged.
			expect(handleRoomStartedSpy).not.toHaveBeenCalled();
		});

		it('responds 200 to an event Meet does not handle without checking its room or taking its lock', async () => {
			const service = container.get(LivekitWebhookService);
			const event = { id: 'track-event', event: 'track_published', room: { name: 'meet-room' } } as WebhookEvent;

			jest.spyOn(getWebhookReceiver(service), 'receive').mockResolvedValue(event);
			const belongsSpy = jest.spyOn(service, 'webhookEventBelongsToOpenViduMeet');
			const withLockSpy = jest.spyOn(container.get(MutexService), 'withLock');

			const res = createMockResponse();
			await lkWebhookHandler(createMockRequest(event), res as unknown as Response);

			expectResponseSent(res);
			expect(belongsSpy).not.toHaveBeenCalled();
			expect(withLockSpy).not.toHaveBeenCalled();
		});

		it.each([
			['egress_started', 'handleEgressStarted', 'egressInfo'],
			['egress_updated', 'handleEgressUpdated', 'egressInfo'],
			['egress_ended', 'handleEgressEnded', 'egressInfo'],
			['participant_joined', 'handleParticipantJoined', 'room'],
			['participant_left', 'handleParticipantLeft', 'room'],
			['room_started', 'handleRoomStarted', 'room'],
			['room_finished', 'handleRoomFinished', 'room']
		] as const)('hands %s to %s with the event %s', async (eventName, handlerName, field) => {
			const service = container.get(LivekitWebhookService);
			const payload = { name: 'meet-room', roomName: 'meet-room' };
			const event = { id: `${eventName}-event`, event: eventName, [field]: payload } as unknown as WebhookEvent;

			jest.spyOn(getWebhookReceiver(service), 'receive').mockResolvedValue(event);
			jest.spyOn(service, 'webhookEventBelongsToOpenViduMeet').mockResolvedValue(true);
			const handlerSpy = jest.spyOn(service, handlerName).mockResolvedValue();

			await lkWebhookHandler(createMockRequest(event), createMockResponse() as unknown as Response);

			expect(handlerSpy).toHaveBeenCalledTimes(1);
			expect(handlerSpy.mock.calls[0][0]).toBe(payload);
		});

		it('responds 200 when the event belongs to OpenVidu Meet and is processed', async () => {
			const service = container.get(LivekitWebhookService);
			const event = createWebhookEvent('meet-event', 'meet-room', true);

			jest.spyOn(getWebhookReceiver(service), 'receive').mockResolvedValue(event);
			jest.spyOn(service, 'webhookEventBelongsToOpenViduMeet').mockResolvedValue(true);
			jest.spyOn(service, 'handleRoomStarted').mockResolvedValue();

			const res = createMockResponse();
			await lkWebhookHandler(createMockRequest(event), res as unknown as Response);

			expectResponseSent(res);
		});

		it('responds 200 when webhook signature verification fails', async () => {
			const service = container.get(LivekitWebhookService);

			jest.spyOn(getWebhookReceiver(service), 'receive').mockRejectedValue(new Error('invalid signature'));

			const res = createMockResponse();
			await lkWebhookHandler(
				createMockRequest({ id: 'bad-signature' } as unknown as WebhookEvent),
				res as unknown as Response
			);

			expectResponseSent(res);
		});

		it('responds 200 even when event processing throws', async () => {
			const service = container.get(LivekitWebhookService);
			const event = createWebhookEvent('failing-event', 'failing-room', true);

			jest.spyOn(getWebhookReceiver(service), 'receive').mockResolvedValue(event);
			jest.spyOn(service, 'webhookEventBelongsToOpenViduMeet').mockResolvedValue(true);
			jest.spyOn(service, 'handleRoomStarted').mockRejectedValue(new Error('processing boom'));

			const res = createMockResponse();
			await lkWebhookHandler(createMockRequest(event), res as unknown as Response);

			expectResponseSent(res);
		});
	});
});
