import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetRoomMember, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import {
	MEET_CHAT_SAVER_IDENTITY,
	MEET_PERMISSION_KEYS,
	MeetChatSaveMessageType,
	MeetChatSaveTransport,
	MeetParticipantType,
	MeetRoomMemberRole,
	MeetRoomMemberUIBadge,
	MeetUserRole,
	MeetWebhookEventType,
	MeetWebSocketCloseCode
} from '@openvidu-meet/typings';
import { ParticipantInfo_Kind } from '@livekit/protocol';
import { Express } from 'express';
import type { ClaimGrants } from 'livekit-server-sdk';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { jwtDecode } from 'jwt-decode';
import ms from 'ms';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG, setInternalConfig } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { MeetRoomHelper } from '../../../../src/helpers/room.helper.js';
import { errorBroadcastRoomHasNoParticipants, errorRoomHasNoParticipants } from '../../../../src/models/error.model.js';
import { MeetChatMessageModel } from '../../../../src/models/mongoose-schemas/chat-message.schema.js';
import { ChatMessageRepository } from '../../../../src/repositories/chat-message.repository.js';
import { ChatMessageStoreService } from '../../../../src/services/chat-message-store.service.js';
import { ChatSaveLimiter } from '../../../../src/services/chat-save-limiter.js';
import { ChatSaverService } from '../../../../src/services/chat-saver.service.js';
import { FrontendEventService } from '../../../../src/services/frontend-event.service.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { LoggerService } from '../../../../src/services/logger.service.js';
import { MeetingPresenceService } from '../../../../src/services/meeting-presence.service.js';
import { ParticipantTokenRevocationService } from '../../../../src/services/participant-token-revocation.service.js';
import { WebhookDispatcherService } from '../../../../src/services/webhook-dispatcher.service.js';
import { expectMeetError } from '../../../helpers/assertion-helpers.js';
import { ChatSaveReplica, signatureOnlyTokens, TestChatSaveLimiter } from '../../../helpers/chat-save-replica.js';
import { ChatClient, RESEND_INTERVAL_MS, SavingConnection } from '../../../helpers/chat-client.js';
import { disconnectFakeParticipants } from '../../../helpers/livekit-cli-helpers.js';
import type { WebSocketReplica } from '../../../helpers/websocket-replica.js';
import {
	createRoomMember,
	createWebhook,
	deleteAllRooms,
	deleteAllWebhooks,
	deleteUser,
	endMeeting,
	generateRoomMemberToken,
	getFullPath,
	getMeeting,
	getRoomConfig,
	kickParticipant,
	listChatMessages,
	sendChatSystemMessage,
	startBroadcasts,
	startRecording,
	startTestServer,
	updateRoomMember,
	updateUserRole
} from '../../../helpers/request-helpers.js';
import {
	guestSecretOf,
	setupSingleRoom,
	setupUser,
	startWebhookServer,
	stopWebhookServer
} from '../../../helpers/test-scenarios.js';
import {
	pollUntil,
	ReceivedWebhook,
	waitForMeetingToEnd,
	waitForMeetingToStart,
	waitForWebhookCount,
	waitForWebhookEvent
} from '../../../helpers/wait-helpers.js';
import type { RoomData } from '../../../interfaces/scenarios.js';

const MEETING_START = 1_700_000_000_000;
const LIVEKIT_ROOM_PREFIX = 'chat-saver-';

const permissions = Object.fromEntries(
	MEET_PERMISSION_KEYS.map((key) => [key, true])
) as unknown as MeetRoomMemberPermissions;

const withoutBearer = (token: string) => token.replace(/^Bearer\s+/i, '');

describe('Chat saver Tests', () => {
	let app: Express;
	let livekitService: LiveKitService;
	let chatMessageRepository: ChatMessageRepository;
	const clients: ChatClient[] = [];
	const replicas: { saver: ChatSaverService; roomIds: Set<string> }[] = [];
	const saveReplicas: ChatSaveReplica[] = [];

	const startSaveReplica = async (options?: ConstructorParameters<typeof ChatSaveReplica>[0]) => {
		const replica = await new ChatSaveReplica(options).start();
		saveReplicas.push(replica);
		return replica;
	};

	const stored = (roomId: string) => MeetChatMessageModel.find({ roomId }).sort({ sendDate: 1, _id: 1 }).lean();
	const saverOf = (roomId: string) => livekitService.findParticipant(roomId, MEET_CHAT_SAVER_IDENTITY);

	const connectClient = async (jwt: string, savingReplica?: WebSocketReplica) => {
		const client = await ChatClient.connect(jwt, savingReplica);
		clients.push(client);
		return client;
	};

	const waitForSaver = (roomId: string, differentFrom?: string) =>
		pollUntil(
			async () => {
				const saver = await saverOf(roomId);
				return !!saver && saver.sid !== differentFrom;
			},
			{ errorMessage: `The chat saver did not join room '${roomId}'` }
		);

	const defaultConfig = {
		MEETING_DEPARTURE_TIMEOUT: INTERNAL_CONFIG.MEETING_DEPARTURE_TIMEOUT,
		CHAT_SAVER_ROOM_CLOSE_WAIT: INTERNAL_CONFIG.CHAT_SAVER_ROOM_CLOSE_WAIT,
		CHAT_SAVER_ROOM_CLOSE_POLL_INTERVAL: INTERNAL_CONFIG.CHAT_SAVER_ROOM_CLOSE_POLL_INTERVAL,
		CHAT_SAVE_RECHECK_INTERVAL: INTERNAL_CONFIG.CHAT_SAVE_RECHECK_INTERVAL,
		WEBSOCKET_CREDENTIAL_TIMEOUT: INTERNAL_CONFIG.WEBSOCKET_CREDENTIAL_TIMEOUT
	};

	/** Opens a saving connection with the token and sends a message the moment it opens, as a modified client would. */
	const refused = async (replica: WebSocketReplica, jwt: string) => {
		const connection = new SavingConnection(replica, jwt, () => {});
		connection.saveOnOpen(randomUUID(), 'sneaked in');
		return { code: await connection.closed, messages: connection.messages };
	};

	const FORBIDDEN_WITHOUT_MESSAGES = { code: MeetWebSocketCloseCode.FORBIDDEN, messages: [] };

	/** Runs the replica's ping cycles, at which it checks the connections it holds, until the connection closes. */
	const checkUntilClosed = (replica: WebSocketReplica, connection: SavingConnection) =>
		pollUntil(
			async () => {
				replica.runLivenessCycle();
				return !connection.isOpen;
			},
			{ errorMessage: 'The saving connection was not closed' }
		);

	const waitForNoSaver = (roomId: string) =>
		pollUntil(async () => !(await saverOf(roomId)), { errorMessage: 'The chat saver did not leave' });

	beforeAll(async () => {
		app = await startTestServer();
		livekitService = container.get(LiveKitService);
		chatMessageRepository = container.get(ChatMessageRepository);
	});

	afterEach(async () => {
		await Promise.all(clients.splice(0).map((client) => client.disconnect().catch(() => {})));
		await Promise.all(saveReplicas.splice(0).map((replica) => replica.stop()));
		await Promise.all(
			replicas.splice(0).flatMap(({ saver, roomIds }) => [...roomIds].map((roomId) => saver.leave(roomId)))
		);
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await MeetChatMessageModel.deleteMany({ roomId: /^TEST_ROOM|^chat-/ });

		for (const room of await livekitService.listRooms()) {
			if (room.name.startsWith(LIVEKIT_ROOM_PREFIX)) await livekitService.deleteRoom(room.name);
		}
	});

	afterAll(async () => {
		await disconnectFakeParticipants();
		await deleteAllRooms();
	});

	const TRANSPORTS = [MeetChatSaveTransport.PARTICIPANT, MeetChatSaveTransport.WEBSOCKET];

	/**
	 * A meeting of a Meet room, joined through a join token, whose webhooks reach the deployment of the stack.
	 * With `participant` that deployment, not this process, is the replica that joins its saver; with `websocket`
	 * this process plays the replica that holds the saving connections.
	 */
	const useMeetRoom = (transport: MeetChatSaveTransport) => {
		const receivedWebhooks: ReceivedWebhook[] = [];
		let replica: ChatSaveReplica | undefined;
		let transportVariable: ReturnType<typeof jest.replaceProperty>;

		const webhooksOf = (roomId: string, event: MeetWebhookEventType) =>
			receivedWebhooks.filter(
				({ body }) => body.event === event && (body.data as { roomId?: string }).roomId === roomId
			);

		const savingRoom = (config = {}) =>
			setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: true }, ...config });

		const joinMeeting = async (
			room: RoomData,
			participantName: string,
			{ secret = room.speakerSecret, saving = true } = {}
		) => {
			const token = await generateRoomMemberToken(room.room.roomId, {
				secret,
				joinMeeting: true,
				participantName
			});
			const saves =
				saving &&
				transport === MeetChatSaveTransport.WEBSOCKET &&
				(await getRoomConfig(room.room.roomId)).body.chat.persist;
			return { token, client: await connectClient(withoutBearer(token), saves ? replica : undefined) };
		};

		const savingReady = (roomId: string) =>
			transport === MeetChatSaveTransport.PARTICIPANT ? waitForSaver(roomId) : Promise.resolve();

		const participantsOf = async (room: RoomData) =>
			(
				await request(app)
					.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/meetings/${room.room.roomId}/participants`))
					.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, room.moderatorToken)
			).body.participants as { participantIdentity: string }[];

		beforeAll(async () => {
			const webhookUrl = await startWebhookServer((req) => {
				receivedWebhooks.push({ headers: req.headers, body: req.body, rawBody: req.rawBody });
			});
			await deleteAllWebhooks();
			await createWebhook({ url: webhookUrl });

			if (transport === MeetChatSaveTransport.WEBSOCKET) {
				replica = await new ChatSaveReplica().start();
			}
		});

		afterAll(async () => {
			await deleteAllWebhooks();
			await stopWebhookServer();
			await replica?.stop();
		});

		beforeEach(() => {
			receivedWebhooks.length = 0;
			transportVariable = jest.replaceProperty(MEET_ENV, 'CHAT_SAVE_TRANSPORT', transport);
		});

		afterEach(() => {
			transportVariable.restore();
			setInternalConfig(defaultConfig);
		});

		return {
			receivedWebhooks,
			webhooksOf,
			savingRoom,
			joinMeeting,
			savingReady,
			participantsOf,
			savingReplica: () => replica!
		};
	};

	describe.each(TRANSPORTS)('in a meeting of a Meet room that saves through %s', (transport) => {
		const { receivedWebhooks, webhooksOf, savingRoom, joinMeeting, savingReady } = useMeetRoom(transport);

		it('stores a message with its sender, confirms it and serves it in the history', async () => {
			const room = await savingRoom();
			const { roomId } = room.room;
			const { token, client } = await joinMeeting(room, 'Sender');
			await savingReady(roomId);

			const messageId = await client.sendUntilConfirmed('hello');

			const [message] = await stored(roomId);
			expect(message).toMatchObject({
				roomId,
				meetingId: (await livekitService.getRoom(roomId)).sid,
				messageId,
				channel: 'all',
				text: 'hello',
				participant: { identity: client.identity, name: 'Sender', type: MeetParticipantType.ANONYMOUS }
			});
			expect(message.sendDate).toBeGreaterThan(Date.now() - 60_000);
			const history = await listChatMessages(roomId, token);
			expect(history.body.items).toMatchObject([{ messageId, text: 'hello' }]);
		});

		describe('chatMessageReceived webhook', () => {
			const chatWebhooksOf = (roomId: string) => webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED);

			it('is sent once for a message a participant sent, carrying it as stored', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Sender');
				await savingReady(roomId);

				const messageId = await client.sendUntilConfirmed('hello');

				const webhook = await waitForWebhookEvent(
					receivedWebhooks,
					MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					{
						roomId
					}
				);
				const [message] = await stored(roomId);
				expect(webhook.body.data).toEqual({
					roomId,
					meetingId: (await livekitService.getRoom(roomId)).sid,
					meetingStartDate: expect.any(Number),
					messageId,
					channel: 'all',
					sendDate: message.sendDate,
					text: 'hello',
					participant: { identity: client.identity, name: 'Sender', type: MeetParticipantType.ANONYMOUS }
				});
				expect(chatWebhooksOf(roomId)).toHaveLength(1);
			});

			it('is sent for a system message that is saved', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				await joinMeeting(room, 'Reader');
				await savingReady(roomId);

				const response = await sendChatSystemMessage(roomId, { text: 'The session ends in 5 minutes' });

				expect(response.status).toBe(201);
				const webhook = await waitForWebhookEvent(
					receivedWebhooks,
					MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					{
						roomId
					}
				);
				expect(webhook.body.data).toEqual(response.body);
				expect(webhook.body.data).toMatchObject({ participant: { type: 'system' } });
				expect(chatWebhooksOf(roomId)).toHaveLength(1);
			});

			it('is sent once for a message its sender sends again', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Sender');
				await savingReady(roomId);

				const messageId = await client.sendUntilConfirmed('hello');
				await client.send('hello', { messageId });
				await client.sendUntilConfirmed('and goodbye');

				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) => body.event === MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					2
				);
				expect(chatWebhooksOf(roomId).map(({ body }) => (body.data as { text: string }).text)).toEqual([
					'hello',
					'and goodbye'
				]);
			});

			it('is not sent for the messages of a room that does not save its chat', async () => {
				const unsaved = await savingRoom({ chat: { enabled: true, persist: false } });
				const { client } = await joinMeeting(unsaved, 'Sender');
				await waitForMeetingToStart(unsaved.room.roomId);
				const saved = await savingRoom();
				await joinMeeting(saved, 'Reader');
				await savingReady(saved.room.roomId);

				await client.send('hello');
				const system = await sendChatSystemMessage(unsaved.room.roomId, { text: 'notice' });
				await sendChatSystemMessage(saved.room.roomId, { text: 'sentinel' });

				expect(system.status).toBe(201);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED, {
					roomId: saved.room.roomId
				});
				expect(chatWebhooksOf(unsaved.room.roomId)).toEqual([]);
			});
		});

		it('joins no saver to a room that does not save its chat', async () => {
			const room = await savingRoom({ chat: { enabled: true, persist: false } });
			const { roomId } = room.room;
			const { client } = await joinMeeting(room, 'Sender');
			await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.PARTICIPANT_JOINED, { roomId });
			await waitForMeetingToStart(roomId);
			const savingMeanwhile = await savingRoom();
			const { client: savedSender } = await joinMeeting(savingMeanwhile, 'Saved sender');
			await savingReady(savingMeanwhile.room.roomId);
			await savedSender.sendUntilConfirmed('stored');

			await client.send('hello');

			expect(await saverOf(roomId)).toBeUndefined();
			expect(await stored(roomId)).toEqual([]);
		});
	});

	describe('in a meeting of a Meet room that saves through websocket', () => {
		const { receivedWebhooks, webhooksOf, savingRoom, joinMeeting, savingReplica } = useMeetRoom(
			MeetChatSaveTransport.WEBSOCKET
		);
		const chatWebhooksOf = (roomId: string) => webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED);

		const addGuest = async (roomId: string, customPermissions = {}) => {
			const response = await createRoomMember(roomId, {
				name: 'Guest',
				baseRole: MeetRoomMemberRole.SPEAKER,
				customPermissions
			});
			expect(response.status).toBe(201);
			return response.body as MeetRoomMember;
		};

		const withChatWrite = (chatWrite: boolean) => ({ customPermissions: { chatWrite } });

		const expectNothingSaved = async (roomId: string) => {
			expect(await stored(roomId)).toEqual([]);
			expect(chatWebhooksOf(roomId)).toEqual([]);
		};

		it('stores what alice sends, delivers it to bob through the media server and joins nobody else', async () => {
			const room = await savingRoom();
			const { roomId } = room.room;
			const { client: alice } = await joinMeeting(room, 'Alice');
			const { client: bob } = await joinMeeting(room, 'Bob');

			await alice.sendUntilConfirmed('hello', { to: [bob.identity] });

			await pollUntil(async () => bob.received.length > 0, { errorMessage: 'Bob did not receive the message' });
			expect(bob.received).toEqual([{ identity: alice.identity, text: 'hello' }]);
			expect((await stored(roomId)).map(({ text, participant }) => [text, participant.identity])).toEqual([
				['hello', alice.identity]
			]);
			expect((await livekitService.listRoomParticipants(roomId)).map(({ identity }) => identity).sort()).toEqual(
				[alice.identity, bob.identity].sort()
			);
		});

		it('stores what a participant sends with the media server unreachable over WebRTC', async () => {
			const room = await savingRoom();
			const { roomId } = room.room;
			const { token, client } = await joinMeeting(room, 'Sender');
			const unreachable = jest.replaceProperty(MEET_ENV, 'LIVEKIT_URL_PRIVATE', 'ws://127.0.0.1:1');

			try {
				await client.sendUntilConfirmed('hello');
			} finally {
				unreachable.restore();
			}

			expect((await listChatMessages(roomId, token)).body.items).toMatchObject([{ text: 'hello' }]);
		});

		it('stores what a participant sends when the replica it reaches has another value of the variable, and joins nobody', async () => {
			const room = await savingRoom();
			const { roomId } = room.room;
			const { client } = await joinMeeting(room, 'Sender', { saving: false });
			const otherReplicaValue = jest.replaceProperty(
				MEET_ENV,
				'CHAT_SAVE_TRANSPORT',
				MeetChatSaveTransport.PARTICIPANT
			);

			try {
				await client.openSaving(savingReplica());
				await client.sendUntilConfirmed('hello');
			} finally {
				otherReplicaValue.restore();
			}

			await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.PARTICIPANT_JOINED, { roomId });
			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['hello']);
			expect(await saverOf(roomId)).toBeUndefined();
		});

		describe('Who may open a saving connection', () => {
			it('closes as forbidden a participant without chatWrite, and stores nothing', async () => {
				const room = await savingRoom();
				const guest = await addGuest(room.room.roomId, { chatWrite: false });
				const { client } = await joinMeeting(room, 'Guest', { secret: guestSecretOf(guest), saving: false });

				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);

				await expectNothingSaved(room.room.roomId);
			});

			it('closes as forbidden the token of someone who is not in the meeting, with a meeting in progress or without', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const absent = withoutBearer(
					await generateRoomMemberToken(roomId, {
						secret: room.speakerSecret,
						joinMeeting: true,
						participantName: 'Absent'
					})
				);
				expect(await refused(savingReplica(), absent)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);

				await joinMeeting(room, 'Present', { saving: false });

				expect(await refused(savingReplica(), absent)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
				await expectNothingSaved(roomId);
			});

			it('closes to be tried again a connection it cannot check because the media server does not answer', async () => {
				const room = await savingRoom();
				const { client } = await joinMeeting(room, 'Ana', { saving: false });
				const mediaServer = jest
					.spyOn(livekitService, 'findParticipant')
					.mockRejectedValue(new Error('The media server does not answer'));

				try {
					expect((await refused(savingReplica(), client.jwt)).code).toBe(
						MeetWebSocketCloseCode.TRY_AGAIN_LATER
					);
				} finally {
					mediaServer.mockRestore();
				}

				await client.openSaving(savingReplica());
				expect(client.saving!.isOpen).toBe(true);
			});
		});

		describe('Credentials of a realtime connection', () => {
			it('closes as forbidden, without a message, a token that expired, was revoked or was issued before its permissions changed', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client: ana } = await joinMeeting(room, 'Ana', { saving: false });
				const guest = await addGuest(roomId);
				const { client: guestClient } = await joinMeeting(room, 'Guest', {
					secret: guestSecretOf(guest),
					saving: false
				});
				const claims = jwtDecode<ClaimGrants>(ana.jwt);
				const expired = new AccessToken(MEET_ENV.LIVEKIT_API_KEY, MEET_ENV.LIVEKIT_API_SECRET, {
					identity: ana.identity,
					name: claims.name,
					metadata: claims.metadata,
					ttl: '-1m'
				});
				expired.addGrant({ roomJoin: true, room: roomId, canPublishData: true, canSubscribe: true });
				const replica = savingReplica();

				expect(await refused(replica, await expired.toJwt())).toEqual(FORBIDDEN_WITHOUT_MESSAGES);

				await container.get(ParticipantTokenRevocationService).revokeIssuedTokens(roomId, ana.identity);
				expect(await refused(replica, ana.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);

				await updateRoomMember(roomId, guest.memberId, withChatWrite(false));
				expect(await refused(replica, guestClient.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
				await expectNothingSaved(roomId);
			});
		});

		describe('A saving connection ends with the right to write', () => {
			it('closes the connection when chatWrite is revoked through another replica, and refuses the token it held', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const guest = await addGuest(roomId);
				const { client } = await joinMeeting(room, 'Guest', { secret: guestSecretOf(guest) });
				await client.sendUntilConfirmed('before');

				const update = await updateRoomMember(roomId, guest.memberId, withChatWrite(false));

				expect(update.status).toBe(200);
				expect(await client.saving!.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED, { roomId });
				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['before']);
				expect(chatWebhooksOf(roomId)).toHaveLength(1);
			});

			it('closes the connection of a kicked participant, and refuses the token it held', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Ana');

				const kick = await kickParticipant(roomId, client.identity, room.moderatorToken);

				expect(kick.status).toBe(200);
				expect(await client.saving!.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
			});

			it('closes the connection a modified client keeps after it left the meeting, and refuses the same token', async () => {
				const room = await savingRoom();
				const { client } = await joinMeeting(room, 'Ana');
				await joinMeeting(room, 'Bob', { saving: false });

				await client.leaveMeeting();

				expect(await client.saving!.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
			});

			it('closes the connection when the meeting ends, and refuses the token also once the next meeting started without its participant', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Ana');

				await endMeeting(roomId, room.moderatorToken);

				expect(await client.saving!.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
				await joinMeeting(room, 'Next', { saving: false });
				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
			});

			it('Connection to the meeting lost and back: accepts a saving connection of the same participant and stores what they send', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const guest = await addGuest(roomId);
				const secret = guestSecretOf(guest);
				const { client } = await joinMeeting(room, 'Guest', { secret });
				await joinMeeting(room, 'Bob', { saving: false });
				await client.leaveMeeting();
				expect(await client.saving!.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);

				const { token, client: back } = await joinMeeting(room, 'Guest', { secret });
				await back.sendUntilConfirmed('back');

				expect(back.identity).toBe(client.identity);
				expect(back.saving!.messages[0]).toMatchObject({ type: MeetChatSaveMessageType.READY });
				expect((await listChatMessages(roomId, token)).body.items).toMatchObject([{ text: 'back' }]);
			});

			it('stores what a participant sends once their chatWrite is granted again, with the token they renew', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const guest = await addGuest(roomId, { chatWrite: false });
				const { token, client } = await joinMeeting(room, 'Guest', {
					secret: guestSecretOf(guest),
					saving: false
				});
				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);

				await updateRoomMember(roomId, guest.memberId, withChatWrite(true));
				const renewed = await generateRoomMemberToken(
					roomId,
					{ secret: guestSecretOf(guest), joinMeeting: true, participantName: 'Guest' },
					undefined,
					token
				);
				await client.openSaving(savingReplica(), withoutBearer(renewed));
				await client.sendUntilConfirmed('back');

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['back']);
			});

			it('closes the connection of a user whose role changes', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { user, accessToken } = await setupUser({
					userId: `chat_${randomUUID().slice(0, 8)}`,
					name: 'Chat user',
					password: 'chat_user_pass',
					role: MeetUserRole.ROOM_MEMBER
				});

				try {
					expect(
						(await createRoomMember(roomId, { userId: user.userId, baseRole: MeetRoomMemberRole.SPEAKER }))
							.status
					).toBe(201);
					const token = await generateRoomMemberToken(
						roomId,
						{ joinMeeting: true, participantName: 'Chat user' },
						accessToken
					);
					const client = await connectClient(withoutBearer(token), savingReplica());
					await pollUntil(
						async () =>
							(await container.get(MeetingPresenceService).getUserMeetings(user.userId)).length > 0,
						{ errorMessage: 'The presence of the user was not registered' }
					);

					expect((await updateUserRole(user.userId, MeetUserRole.ROOM_MANAGER)).status).toBe(200);

					expect(await client.saving!.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
					expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
				} finally {
					await deleteUser(user.userId);
				}
			});

			it('closes the connection within the interval when the replica holding it lost the notice', async () => {
				setInternalConfig({ CHAT_SAVE_RECHECK_INTERVAL: '1ms' });
				const room = await savingRoom();
				const { roomId } = room.room;
				const guest = await addGuest(roomId);
				const { client } = await joinMeeting(room, 'Guest', { secret: guestSecretOf(guest), saving: false });
				const holding = await startSaveReplica();
				const connection = await client.openSaving(holding);
				holding.loseSubscription();

				await updateRoomMember(roomId, guest.memberId, withChatWrite(false));
				expect(connection.isOpen).toBe(true);
				await checkUntilClosed(holding, connection);

				expect(await connection.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
			});
		});

		describe('A saving connection that cannot be checked stays open', () => {
			it('keeps storing what its participant sends and is closed at the first check that can be made', async () => {
				setInternalConfig({ CHAT_SAVE_RECHECK_INTERVAL: '1ms', WEBSOCKET_CREDENTIAL_TIMEOUT: '300ms' });
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Ana');
				await joinMeeting(room, 'Bob', { saving: false });
				const holding = savingReplica();
				const connection = client.saving!;
				const timedOut = jest.spyOn(container.get(LoggerService), 'warn');
				const redis = jest
					.spyOn(container.get(ParticipantTokenRevocationService), 'isRevoked')
					.mockReturnValue(new Promise<boolean>(() => {}));

				try {
					await pollUntil(
						async () => {
							holding.runLivenessCycle();
							return timedOut.mock.calls.some(([message]) => String(message).includes('in time'));
						},
						{ errorMessage: 'No check of the connection timed out' }
					);
					await client.sendUntilConfirmed('hello');
					expect(connection.isOpen).toBe(true);

					await client.leaveMeeting();
					await pollUntil(async () => !(await livekitService.participantExists(roomId, client.identity)), {
						errorMessage: 'The participant did not leave'
					});
					expect(connection.isOpen).toBe(true);
				} finally {
					redis.mockRestore();
					timedOut.mockRestore();
				}

				await checkUntilClosed(holding, connection);
				expect(await connection.closed).toBe(MeetWebSocketCloseCode.FORBIDDEN);
				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['hello']);
			});
		});

		describe('A stored copy is not compared with the delivered message', () => {
			it('stores under its sender a message nobody received, with one webhook', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client: mallory } = await joinMeeting(room, 'Mallory');
				const { client: alice } = await joinMeeting(room, 'Alice');

				await mallory.sendUntilConfirmed('only stored', { to: [] });

				const webhook = await waitForWebhookEvent(
					receivedWebhooks,
					MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					{ roomId }
				);
				expect((await stored(roomId)).map(({ text, participant }) => [text, participant.identity])).toEqual([
					['only stored', mallory.identity]
				]);
				expect(webhook.body.data).toMatchObject({ text: 'only stored', participant: { name: 'Mallory' } });
				expect(chatWebhooksOf(roomId)).toHaveLength(1);
				expect(alice.received).toEqual([]);
			});
		});
	});

	describe('in a meeting of a Meet room that saves through participant', () => {
		const { receivedWebhooks, webhooksOf, savingRoom, joinMeeting, participantsOf } = useMeetRoom(
			MeetChatSaveTransport.PARTICIPANT
		);

		it('Variable changed while a meeting goes on: stores through the saver it started with, and the next meeting saves through websocket', async () => {
			const room = await savingRoom();
			const { roomId } = room.room;
			const { client } = await joinMeeting(room, 'Ana');
			await waitForSaver(roomId);
			const restarted = jest.replaceProperty(MEET_ENV, 'CHAT_SAVE_TRANSPORT', MeetChatSaveTransport.WEBSOCKET);

			try {
				await client.sendUntilConfirmed('hello');
				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['hello']);

				await endMeeting(roomId, room.moderatorToken);
				const token = await generateRoomMemberToken(roomId, {
					secret: room.speakerSecret,
					joinMeeting: true,
					participantName: 'Next'
				});
				const next = await connectClient(withoutBearer(token), await startSaveReplica());
				await next.sendUntilConfirmed('again');
			} finally {
				restarted.restore();
			}

			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['hello', 'again']);
		});

		it('Marked as an internal service', async () => {
			const room = await savingRoom();
			const { roomId } = room.room;
			await joinMeeting(room, 'Sender');
			await waitForSaver(roomId);

			const saver = await saverOf(roomId);
			expect(saver?.kind).toBe(ParticipantInfo_Kind.AGENT);
			expect(saver?.permission?.hidden).toBe(true);
			expect(saver?.attributes).toEqual({ 'openvidu.internal': 'meet' });
		});

		describe('Saving is invisible in the meeting', () => {
			it('is not listed, counted, announced or kept going once everyone left', async () => {
				const room = await savingRoom({ maxParticipants: 2 });
				const { roomId } = room.room;
				const { client: ana } = await joinMeeting(room, 'Ana');
				await waitForSaver(roomId);

				// The saver holds no place: a second participant is admitted to a room limited to two
				const { client: bob } = await joinMeeting(room, 'Bob');
				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) => body.event === MeetWebhookEventType.PARTICIPANT_JOINED,
					2
				);

				const { body: meeting } = await getMeeting(roomId, room.moderatorToken);
				expect(meeting.participantCount).toBe(2);
				expect((await participantsOf(room)).map((p) => p.participantIdentity).sort()).toEqual(
					[ana.identity, bob.identity].sort()
				);

				// Its own departure and return reach no webhook, and the LiveKit room keeps what Meet gave it
				const firstSaver = (await saverOf(roomId))!;
				await livekitService.deleteParticipant(roomId, MEET_CHAT_SAVER_IDENTITY);
				await waitForSaver(roomId, firstSaver.sid);
				const livekitRoom = await livekitService.getRoom(roomId);
				expect(MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet(livekitRoom.metadata)).toBe(true);
				expect(MeetRoomHelper.extractRoomOptionsFromMetadata(livekitRoom.metadata)?.config?.chat?.persist).toBe(
					true
				);
				expect(livekitRoom.maxParticipants).toBe(2);
				expect(livekitRoom.emptyTimeout).toBe(ms(INTERNAL_CONFIG.MEETING_EMPTY_TIMEOUT) / 1000);
				expect(livekitRoom.departureTimeout).toBe(ms(INTERNAL_CONFIG.MEETING_DEPARTURE_TIMEOUT) / 1000);

				// The meeting ends when the last participant leaves, as in a room that does not save
				await Promise.all([ana.disconnect(), bob.disconnect()]);
				await waitForMeetingToEnd(roomId);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_ENDED, { roomId });
				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) => body.event === MeetWebhookEventType.PARTICIPANT_LEFT,
					2
				);

				expect(webhooksOf(roomId, MeetWebhookEventType.MEETING_STARTED)).toHaveLength(1);
				expect(webhooksOf(roomId, MeetWebhookEventType.MEETING_ENDED)).toHaveLength(1);
				const identities = (event: MeetWebhookEventType) =>
					webhooksOf(roomId, event).map(
						({ body }) =>
							(body.data as { participant: { participantIdentity: string } }).participant
								.participantIdentity
					);
				expect(identities(MeetWebhookEventType.PARTICIPANT_JOINED).sort()).toEqual(
					[ana.identity, bob.identity].sort()
				);
				expect(identities(MeetWebhookEventType.PARTICIPANT_LEFT).sort()).toEqual(
					[ana.identity, bob.identity].sort()
				);
			});

			it('does not count as someone connected when a recording or a broadcast starts', async () => {
				setInternalConfig({ MEETING_DEPARTURE_TIMEOUT: '1m' });
				const room = await savingRoom({
					broadcast: {
						enabled: true,
						destinations: [{ name: 'Sink', url: 'rtmp://rtmp-sink.invalid/live/key' }]
					}
				});
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Ana');
				await waitForSaver(roomId);
				await client.disconnect();
				await pollUntil(async () => !(await livekitService.roomHasParticipants(roomId)), {
					errorMessage: 'The participant did not leave'
				});

				expect(await saverOf(roomId)).toBeDefined();
				expectMeetError(await startRecording(roomId), errorRoomHasNoParticipants(roomId));
				expectMeetError(await startBroadcasts(roomId), errorBroadcastRoomHasNoParticipants(roomId));
			});
		});

		describe('the LiveKit room a chat saver created', () => {
			const savedRoomMetadata = MeetRoomHelper.CHAT_SAVER_ROOM_METADATA;

			const livekitRoomOfSaver = async (roomId: string, emptyTimeout: number) => {
				const admin = new RoomServiceClient(
					MEET_ENV.LIVEKIT_URL_PRIVATE.replace(/^ws/, 'http'),
					MEET_ENV.LIVEKIT_API_KEY,
					MEET_ENV.LIVEKIT_API_SECRET
				);
				await admin.createRoom({ name: roomId, metadata: savedRoomMetadata, emptyTimeout });
			};

			it('is no meeting: no meetingStarted or meetingEnded, and a join token request gets a room with the metadata of Meet', async () => {
				setInternalConfig({ CHAT_SAVER_ROOM_CLOSE_WAIT: '1s', CHAT_SAVER_ROOM_CLOSE_POLL_INTERVAL: '100ms' });
				const room = await savingRoom();
				const { roomId } = room.room;
				// LiveKit keeps this room, as it keeps the one a saver's join creates for a second
				await livekitRoomOfSaver(roomId, 60);
				expect(MeetRoomHelper.isChatSaverRoomMetadata((await livekitService.getRoom(roomId)).metadata)).toBe(
					true
				);

				const { client } = await joinMeeting(room, 'Ana');

				const livekitRoom = await livekitService.getRoom(roomId);
				expect(MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet(livekitRoom.metadata)).toBe(true);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_STARTED, { roomId });
				await waitForSaver(roomId);
				await client.disconnect();
				await waitForMeetingToEnd(roomId);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_ENDED, { roomId });

				expect(webhooksOf(roomId, MeetWebhookEventType.MEETING_STARTED)).toHaveLength(1);
				expect(webhooksOf(roomId, MeetWebhookEventType.MEETING_ENDED)).toHaveLength(1);
			});

			it('is waited for while LiveKit closes it by itself', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				await livekitRoomOfSaver(roomId, 1);

				await joinMeeting(room, 'Ana');

				expect(
					MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet((await livekitService.getRoom(roomId)).metadata)
				).toBe(true);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.MEETING_STARTED, { roomId });
				expect(webhooksOf(roomId, MeetWebhookEventType.MEETING_ENDED)).toHaveLength(0);
			});
		});
	});

	/**
	 * Meetings made straight in LiveKit, under names of no Meet room: the deployment of the stack ignores their
	 * webhooks, so the replicas below, which this process plays, are the only ones that act on them. With
	 * `websocket` the replicas hold saving connections and check a token by its signature only, since no room of
	 * Meet stands behind it.
	 */
	const newSaverReplica = (save?: ChatMessageRepository['save'], limiter = new ChatSaveLimiter()) => {
		const repository = save ? { save } : chatMessageRepository;
		const saver = new ChatSaverService(
			container.get(LoggerService),
			livekitService,
			container.get(FrontendEventService),
			new ChatMessageStoreService(
				container.get(LoggerService),
				repository as ChatMessageRepository,
				container.get(WebhookDispatcherService)
			),
			limiter
		);
		const replica = { saver, roomIds: new Set<string>() };
		replicas.push(replica);
		return {
			ensureSaver: async (roomId: string) => {
				replica.roomIds.add(roomId);
				await saver.ensureSaver(roomId);
			},
			saver
		};
	};

	const holds = (replica: ChatSaverService, roomId: string) =>
		(replica as unknown as { connections: Map<string, unknown> }).connections.has(roomId);

	const useRawMeeting = (transport: MeetChatSaveTransport) => {
		const websocket = transport === MeetChatSaveTransport.WEBSOCKET;
		let holding: ChatSaveReplica | undefined;
		let saverReplica: ReturnType<typeof newSaverReplica> | undefined;

		beforeEach(() => {
			holding = undefined;
			saverReplica = undefined;
		});

		/** With `participant` the replica joins its saver once somebody is in the meeting: see `joinAs`. */
		const startSaving = async (roomId: string, save?: ChatMessageRepository['save'], limiter?: ChatSaveLimiter) => {
			if (websocket) {
				holding = await startSaveReplica({ save, tokenService: signatureOnlyTokens(), limiter });
			} else {
				saverReplica = newSaverReplica(save, limiter);
			}
		};

		const startMeeting = async (
			chat = { enabled: true, persist: true },
			{ e2ee = false, saveTransport = transport } = {}
		) => {
			const roomId = `${LIVEKIT_ROOM_PREFIX}${randomUUID().slice(0, 8)}`;
			const metadata = JSON.stringify({
				createdBy: MEET_ENV.NAME_ID,
				startDate: MEETING_START,
				...(saveTransport === MeetChatSaveTransport.WEBSOCKET && { chatSaveTransport: saveTransport }),
				roomOptions: { config: { chat, e2ee: { enabled: e2ee } } }
			});
			await livekitService.createRoom({ name: roomId, metadata, emptyTimeout: 300, departureTimeout: 300 });
			return roomId;
		};

		const joinAs = async (roomId: string, identity: string, name = identity, memberFields = {}) => {
			const token = new AccessToken(MEET_ENV.LIVEKIT_API_KEY, MEET_ENV.LIVEKIT_API_SECRET, {
				identity,
				name,
				metadata: JSON.stringify({
					iat: Date.now(),
					roomId,
					permissions,
					badge: MeetRoomMemberUIBadge.OTHER,
					...memberFields
				})
			});
			token.addGrant({
				roomJoin: true,
				room: roomId,
				canPublish: false,
				canPublishData: true,
				canSubscribe: true
			});
			const client = await connectClient(await token.toJwt(), holding);
			await saverReplica?.ensureSaver(roomId);
			return client;
		};

		const sendAndWait = (client: ChatClient, text: string, options = {}) =>
			client.sendUntilConfirmed(text, options);

		return { startSaving, startMeeting, joinAs, sendAndWait };
	};

	describe.each(TRANSPORTS)('in a meeting the test runs the replicas of, saving through %s', (transport) => {
		const { startSaving, startMeeting, joinAs, sendAndWait } = useRawMeeting(transport);

		it('stores a text and a sender name starting with $ as sent, and a resend once, with the send date it first had', async () => {
			const roomId = await startMeeting();
			await startSaving(roomId);
			const sender = await joinAs(roomId, 'ana', '$$ROOT');

			const messageId = await sendAndWait(sender, '$5 off');
			const [first] = await stored(roomId);
			await sendAndWait(sender, '$5 off', { messageId });

			const messages = await stored(roomId);
			expect(messages).toHaveLength(1);
			expect(messages[0]).toMatchObject({
				text: '$5 off',
				participant: { identity: 'ana', name: '$$ROOT' },
				meetingId: (await livekitService.getRoom(roomId)).sid,
				meetingStartDate: MEETING_START
			});
			expect(messages[0].sendDate).toBe(first.sendDate);
		});

		it('stores the same message id of two senders apart, each under its own sender', async () => {
			const roomId = await startMeeting();
			await startSaving(roomId);
			const ana = await joinAs(roomId, 'ana', 'Ana', { userId: 'ana-id' });
			const bob = await joinAs(roomId, 'bob', 'Bob', { memberId: 'bob-id' });
			const messageId = randomUUID();

			await sendAndWait(ana, 'from ana', { messageId });
			await sendAndWait(bob, 'from bob', { messageId });

			expect((await stored(roomId)).map(({ participant }) => participant)).toEqual([
				{ identity: 'ana', name: 'Ana', type: MeetParticipantType.USER },
				{ identity: 'bob', name: 'Bob', type: MeetParticipantType.IDENTIFIED_GUEST }
			]);
		});

		it('stores a message under the sender LiveKit reports, whoever the client claims to be', async () => {
			const roomId = await startMeeting();
			await startSaving(roomId);
			await joinAs(roomId, 'alice', 'Alice');
			const mallory = await joinAs(roomId, 'mallory', 'Mallory');

			await sendAndWait(mallory, 'I am alice', {
				attributes: { sender: 'alice', identity: 'alice', 'lk.sender_identity': 'alice' }
			});

			expect((await stored(roomId)).map(({ participant }) => participant.identity)).toEqual(['mallory']);
		});

		it('confirms a message over 500 characters and a blank one without storing them, and stores the next', async () => {
			const roomId = await startMeeting();
			await startSaving(roomId);
			const sender = await joinAs(roomId, 'ana');

			await sendAndWait(sender, 'x'.repeat(501));
			await sendAndWait(sender, '\n');
			await sendAndWait(sender, 'hello');

			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['hello']);
		});

		it('drops a message without a message id and one whose id is not a UUID, unconfirmed', async () => {
			const roomId = await startMeeting();
			await startSaving(roomId);
			const sender = await joinAs(roomId, 'ana');

			await sendAndWait(sender, 'first');

			await sender.send('not a uuid', { messageId: 'message-1' });
			await sendAndWait(sender, 'last');

			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['first', 'last']);
			expect(sender.confirmed).not.toContain('message-1');
		});

		it('stores the message a failed write left unconfirmed once its sender sends it again', async () => {
			const roomId = await startMeeting();
			let storageDown = true;
			const attempts: string[] = [];
			await startSaving(roomId, async (message) => {
				attempts.push(message.messageId);

				if (storageDown) throw new Error('MongoDB is down');

				await chatMessageRepository.save(message);
			});
			const sender = await joinAs(roomId, 'ana');

			const messageId = randomUUID();
			await pollUntil(
				async () => {
					await sender.send('still here', { messageId });
					await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
					return attempts.includes(messageId);
				},
				{ errorMessage: 'The saver did not try to store it' }
			);
			expect(sender.confirmed).toEqual([]);

			storageDown = false;
			await sendAndWait(sender, 'still here', { messageId });

			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['still here']);
		});

		describe('saving limit', () => {
			const BURST = INTERNAL_CONFIG.CHAT_SAVE_BURST;
			const texts = (prefix: string, count: number) =>
				Array.from({ length: count }, (_, index) => `${prefix} ${index}`);
			const reaching = (...identities: string[]) =>
				transport === MeetChatSaveTransport.PARTICIPANT
					? [MEET_CHAT_SAVER_IDENTITY, ...identities]
					: identities;
			let chatWebhook: jest.SpiedFunction<WebhookDispatcherService['sendChatMessageReceivedWebhooks']>;

			beforeEach(() => {
				chatWebhook = jest.spyOn(container.get(WebhookDispatcherService), 'sendChatMessageReceivedWebhooks');
			});

			afterEach(() => {
				chatWebhook.mockRestore();
			});

			const startFlooded = async () => {
				const limiter = new TestChatSaveLimiter();
				const roomId = await startMeeting();
				await startSaving(roomId, undefined, limiter);
				const mallory = await joinAs(roomId, 'mallory', 'Mallory');
				const alice = await joinAs(roomId, 'alice', 'Alice');
				return { limiter, roomId, mallory, alice };
			};

			const askedToSave = (limiter: TestChatSaveLimiter, count: number) =>
				pollUntil(async () => limiter.asked >= count, {
					errorMessage: `The server was not asked to save ${count} messages`
				});

			const webhooksOfRoom = (roomId: string) =>
				chatWebhook.mock.calls.flatMap(([messages]) => messages).filter(({ roomId: id }) => id === roomId);

			/** Sends the message and waits until the server stored it or refused it, which a limited sender sees as no confirmation. */
			const sendUntilDecided = async (
				client: ChatClient,
				limiter: TestChatSaveLimiter,
				text: string,
				to: string[],
				messageId = randomUUID()
			) => {
				const refusedBefore = limiter.refused;
				await client.send(text, { messageId, to });
				await pollUntil(async () => client.confirmed.includes(messageId) || limiter.refused > refusedBefore, {
					errorMessage: `'${text}' was neither stored nor refused`
				});
				return client.confirmed.includes(messageId);
			};

			it('stores at most 20 of 100 messages asked at once, with a webhook for those only, and stores what another sender sends', async () => {
				const { limiter, roomId, mallory, alice } = await startFlooded();

				for (const text of texts('flood', 100)) await mallory.send(text, { to: reaching('alice') });
				await askedToSave(limiter, 100);
				await sendAndWait(alice, 'hello');
				await pollUntil(async () => mallory.confirmed.length > 0, { errorMessage: 'Nothing was stored' });
				await pollUntil(async () => webhooksOfRoom(roomId).length === (await stored(roomId)).length, {
					errorMessage: 'The webhooks sent are not those of the messages stored'
				});

				const messages = await stored(roomId);
				const ofMallory = messages.filter(({ participant }) => participant.identity === 'mallory');
				expect(ofMallory.length).toBeGreaterThan(0);
				expect(ofMallory.length).toBeLessThanOrEqual(BURST);
				expect(messages.filter(({ participant }) => participant.identity === 'alice')).toHaveLength(1);
				expect(mallory.confirmed.length).toBeLessThanOrEqual(BURST);
				expect(webhooksOfRoom(roomId)).toHaveLength(messages.length);
			});

			it('keeps the sender in the meeting with chatWrite, and shows every message to the others', async () => {
				const { limiter, roomId, mallory, alice } = await startFlooded();

				for (const text of texts('flood', 100)) await mallory.send(text, { to: reaching('alice') });
				await askedToSave(limiter, 100);

				await pollUntil(async () => alice.received.length >= 100, {
					errorMessage: 'The others did not see every message'
				});
				const participant = await livekitService.findParticipant(roomId, 'mallory');
				expect(JSON.parse(participant!.metadata).permissions.chatWrite).toBe(true);
				expect(limiter.refused).toBe(100 - BURST);
			});

			it('refills with time: a burst spent, 2 seconds later 20 more store 10', async () => {
				const { limiter, roomId, mallory } = await startFlooded();

				for (const text of texts('first', BURST)) {
					expect(await sendUntilDecided(mallory, limiter, text, reaching())).toBe(true);
				}

				limiter.time += 2000;
				const decisions = [];

				for (const text of texts('second', BURST)) {
					decisions.push(await sendUntilDecided(mallory, limiter, text, reaching()));
				}

				expect(decisions.filter(Boolean)).toHaveLength(10);
				expect(await stored(roomId)).toHaveLength(BURST + 10);
				expect(limiter.refused).toBe(BURST - 10);
			});

			it('counts a message sent again, and stores the next one once its sender sends it again within the limit', async () => {
				const { limiter, roomId, mallory } = await startFlooded();
				const messageId = randomUUID();
				const anotherId = randomUUID();

				for (let sent = 0; sent < 100; sent++) {
					await mallory.send('same', { messageId, to: reaching() });
				}

				await askedToSave(limiter, 100);
				await mallory.send('another', { messageId: anotherId, to: reaching() });
				await askedToSave(limiter, 101);
				await mallory.waitUntilConfirmed(messageId);

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['same']);
				expect(mallory.confirmed).not.toContain(anotherId);

				limiter.time += 1000;
				await sendAndWait(mallory, 'another', { messageId: anotherId });

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['same', 'another']);
			});

			it('stores 30 messages sent one after another, each once and in order, the ones over the limit once they are sent again', async () => {
				const { limiter, roomId, mallory, alice } = await startFlooded();
				const sent = texts('message', 30);

				for (const text of sent) {
					const messageId = randomUUID();

					while (!(await sendUntilDecided(mallory, limiter, text, reaching('alice'), messageId))) {
						limiter.time += 1000;
					}
				}

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(sent);
				expect(webhooksOfRoom(roomId)).toHaveLength(30);
				expect(new Set(alice.received.map(({ text }) => text))).toEqual(new Set(sent));
			});
		});

		describe('grouped writes', () => {
			it('stores once, with one webhook each, 50 messages of 10 senders sent at once, keeping each sender in order', async () => {
				const chatWebhook = jest.spyOn(
					container.get(WebhookDispatcherService),
					'sendChatMessageReceivedWebhooks'
				);
				const storing = jest.spyOn(ChatMessageStoreService.prototype, 'store');
				const saveMany = jest.spyOn(chatMessageRepository, 'saveMany');
				const write = chatMessageRepository.save.bind(chatMessageRepository);
				const save = jest.spyOn(chatMessageRepository, 'save');

				try {
					const roomId = await startMeeting();
					await startSaving(roomId);
					const senders = [];

					for (let index = 0; index < 10; index++) {
						senders.push(await joinAs(roomId, `sender-${index}`));
					}

					await Promise.all(senders.map((sender) => sendAndWait(sender, 'message 0')));

					let releaseFirstWrite!: () => void;
					const firstWriteHeld = new Promise<void>((resolve) => (releaseFirstWrite = resolve));
					save.mockImplementationOnce(async (message) => {
						await firstWriteHeld;
						return write(message);
					});
					storing.mockClear();

					const secondIds = await Promise.all(senders.map((sender) => sender.send('message 1')));
					await pollUntil(async () => storing.mock.calls.length === 10, {
						errorMessage: 'The ten messages did not reach the store'
					});
					releaseFirstWrite();
					await Promise.all(senders.map((sender, index) => sender.waitUntilConfirmed(secondIds[index])));

					await Promise.all(
						senders.map(async (sender) => {
							for (let sent = 2; sent < 5; sent++) await sendAndWait(sender, `message ${sent}`);
						})
					);

					const messages = await stored(roomId);
					const webhooks = chatWebhook.mock.calls
						.flatMap(([messages]) => messages)
						.filter(({ roomId: id }) => id === roomId);
					expect(saveMany).toHaveBeenCalled();
					expect(messages).toHaveLength(50);
					expect(webhooks.map(({ messageId }) => messageId).sort()).toEqual(
						messages.map(({ messageId }) => messageId).sort()
					);

					for (let index = 0; index < 10; index++) {
						expect(
							messages
								.filter(({ participant }) => participant.identity === `sender-${index}`)
								.map(({ text }) => text)
						).toEqual([0, 1, 2, 3, 4].map((sent) => `message ${sent}`));
					}
				} finally {
					chatWebhook.mockRestore();
					storing.mockRestore();
					saveMany.mockRestore();
					save.mockRestore();
				}
			});
		});
	});

	describe('in a meeting the test runs the replicas of, saving through websocket', () => {
		const { startMeeting, startSaving, joinAs } = useRawMeeting(MeetChatSaveTransport.WEBSOCKET);
		const newReplica = () => startSaveReplica({ tokenService: signatureOnlyTokens() });

		it.each([
			['does not save its chat', [{ enabled: true, persist: false }, {}]],
			['is encrypted', [{ enabled: true, persist: true }, { e2ee: true }]],
			[
				'saves through participant',
				[{ enabled: true, persist: true }, { saveTransport: MeetChatSaveTransport.PARTICIPANT }]
			]
		] as const)(
			'closes as forbidden a participant of a meeting that %s, and stores nothing',
			async (_name, [chat, options]) => {
				const roomId = await startMeeting(chat, options);
				const replica = await newReplica();
				const sender = await joinAs(roomId, 'ana');

				expect(await refused(replica, sender.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);

				expect(await stored(roomId)).toEqual([]);
			}
		);

		it('ignores a message that arrives while the previous one is being stored, and stores it once its sender sends it again', async () => {
			const roomId = await startMeeting();
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			const attempts: string[] = [];
			await startSaving(roomId, async (message) => {
				attempts.push(message.text);

				if (message.text === 'first') await held;

				await chatMessageRepository.save(message);
			});
			const sender = await joinAs(roomId, 'ana');

			const first = await sender.send('first');
			const second = await sender.send('second');
			await pollUntil(async () => attempts.includes('first'), {
				errorMessage: 'The first message was not stored'
			});
			release();
			await sender.waitUntilConfirmed(first);

			expect(attempts).toEqual(['first']);
			expect(sender.confirmed).not.toContain(second);
			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['first']);
			await sender.sendUntilConfirmed('second', { messageId: second });
			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['first', 'second']);
		});

		describe('Saving with several replicas', () => {
			it('stores in order, once each, what two participants send through connections on different replicas', async () => {
				const roomId = await startMeeting();
				const [a, b] = [await newReplica(), await newReplica()];
				const alice = await joinAs(roomId, 'alice');
				const bob = await joinAs(roomId, 'bob');
				await alice.openSaving(a);
				await bob.openSaving(b);

				await alice.sendUntilConfirmed('one');
				await bob.sendUntilConfirmed('two');

				expect((await stored(roomId)).map(({ text, participant }) => [text, participant.identity])).toEqual([
					['one', 'alice'],
					['two', 'bob']
				]);
			});

			it('counts the messages of one participant on each replica by itself, so that each stores at most 20', async () => {
				const roomId = await startMeeting();
				const limiters = [new TestChatSaveLimiter(), new TestChatSaveLimiter()];
				const replicas = await Promise.all(
					limiters.map((limiter) => startSaveReplica({ tokenService: signatureOnlyTokens(), limiter }))
				);
				const mallory = await joinAs(roomId, 'mallory');
				const confirmations = [0, 0];
				const connections = replicas.map(
					(replica, index) => new SavingConnection(replica, mallory.jwt, () => confirmations[index]++)
				);
				await Promise.all(connections.map(({ ready }) => ready));

				for (let sent = 1; sent <= INTERNAL_CONFIG.CHAT_SAVE_BURST; sent++) {
					connections.forEach((connection) => connection.save(randomUUID(), `message ${sent}`));
					await pollUntil(async () => confirmations.every((confirmed) => confirmed === sent), {
						errorMessage: `Message ${sent} was not stored on both replicas`
					});
				}

				connections.forEach((connection) => {
					for (let sent = 0; sent < 10; sent++) connection.save(randomUUID(), `over ${sent}`);
				});
				await pollUntil(async () => limiters.every(({ asked }) => asked === 30), {
					errorMessage: 'Each replica was not asked 30 messages'
				});

				expect(limiters.map(({ refused }) => refused)).toEqual([10, 10]);
				expect(await stored(roomId)).toHaveLength(2 * INTERNAL_CONFIG.CHAT_SAVE_BURST);
			});

			it('is reopened through another replica when the one holding the connection stops, which stores what its sender sends again once', async () => {
				const roomId = await startMeeting();
				const [a, b] = [await newReplica(), await newReplica()];
				const sender = await joinAs(roomId, 'ana');
				await sender.openSaving(a);
				await a.stop();

				const messageId = await sender.send('are you there');
				await sender.openSaving(b);
				await sender.sendUntilConfirmed('are you there', { messageId });

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['are you there']);
			});

			it('stores what a participant sends again to the server that restarted, once', async () => {
				const roomId = await startMeeting();
				const before = await newReplica();
				const sender = await joinAs(roomId, 'ana');
				await sender.openSaving(before);
				await before.stop();
				const restarted = await newReplica();

				const messageId = await sender.send('back');
				await sender.openSaving(restarted);
				await sender.sendUntilConfirmed('back', { messageId });

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['back']);
			});

			it('orders messages by the time of the database, whichever clock the replica that stored them has', async () => {
				const roomId = await startMeeting();
				const [a, b] = [await newReplica(), await newReplica()];
				const sender = await joinAs(roomId, 'ana');
				await sender.openSaving(a);
				await sender.sendUntilConfirmed('one');

				const now = Date.now();
				const clock = jest.spyOn(Date, 'now').mockImplementation(() => now - 60_000);
				try {
					await sender.openSaving(b);
					await sender.sendUntilConfirmed('two');
				} finally {
					clock.mockRestore();
				}

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['one', 'two']);
			});
		});
	});

	describe('in a meeting the test runs the replicas of, saving through participant', () => {
		const { startMeeting, startSaving, joinAs, sendAndWait } = useRawMeeting(MeetChatSaveTransport.PARTICIPANT);

		it('ends a stream over 2,000 bytes with an error: it is neither stored nor confirmed', async () => {
			const roomId = await startMeeting();
			await startSaving(roomId);
			const sender = await joinAs(roomId, 'ana');

			await sendAndWait(sender, 'first');

			const oversized = await sender.send('x'.repeat(2_500));
			await sendAndWait(sender, 'last');

			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['first', 'last']);
			expect(sender.confirmed).not.toContain(oversized);
		});

		it('does not join a meeting whose metadata says it does not save its chat', async () => {
			const roomId = await startMeeting({ enabled: true, persist: false });
			const replica = newSaverReplica();
			await joinAs(roomId, 'ana');

			await replica.ensureSaver(roomId);

			expect(await saverOf(roomId)).toBeUndefined();
			expect(holds(replica.saver, roomId)).toBe(false);
		});

		it('leaves, storing nothing and deleting nothing, a room that is not a meeting of Meet', async () => {
			const roomId = `${LIVEKIT_ROOM_PREFIX}${randomUUID().slice(0, 8)}`;
			await livekitService.createRoom({
				name: roomId,
				metadata: MeetRoomHelper.CHAT_SAVER_ROOM_METADATA,
				emptyTimeout: 300
			});
			const replica = newSaverReplica();

			await (replica.saver as unknown as { join: (roomId: string) => Promise<void> }).join(roomId);

			expect(holds(replica.saver, roomId)).toBe(false);
			await waitForNoSaver(roomId);
			expect((await livekitService.getRoom(roomId)).metadata).toBe(MeetRoomHelper.CHAT_SAVER_ROOM_METADATA);
		});

		it('releases the connection of a meeting LiveKit closed, which the binding would keep listening', async () => {
			const roomId = await startMeeting();
			const replica = newSaverReplica();
			await joinAs(roomId, 'ana');
			await replica.ensureSaver(roomId);
			const { room } = (
				replica.saver as unknown as { connections: Map<string, { room: { onFfiEvent: () => void } }> }
			).connections.get(roomId)!;
			const isListening = () =>
				(
					globalThis as unknown as { _ffiClientInstance: { listeners(event: string): unknown[] } }
				)._ffiClientInstance
					.listeners('ffi_event')
					.includes(room.onFfiEvent);
			expect(isListening()).toBe(true);

			await livekitService.deleteRoom(roomId);

			await pollUntil(async () => !holds(replica.saver, roomId), {
				errorMessage: 'The chat saver kept the connection of a closed room'
			});
			expect(isListening()).toBe(false);
		});

		it('answers whether a participant is connected with an update its client does not see', async () => {
			const roomId = await startMeeting();
			const ana = await joinAs(roomId, 'ana');

			expect(await livekitService.isParticipantConnected(roomId, 'ana')).toBe(true);
			expect(await livekitService.isParticipantConnected(roomId, 'nobody')).toBe(false);
			expect(await livekitService.roomHasConnectedParticipant(roomId)).toBe(true);
			await livekitService.updateParticipant(roomId, 'ana', { attributes: { marker: '1' } });
			await pollUntil(async () => ana.participantChanges.length > 0, {
				errorMessage: 'The client was not told of the marker'
			});

			expect(ana.participantChanges).toEqual(['participantAttributesChanged']);
		});

		it('joins no saver into a room of Meet nobody is in', async () => {
			const roomId = await startMeeting();
			const replica = newSaverReplica();

			await replica.ensureSaver(roomId);

			expect(await saverOf(roomId)).toBeUndefined();
			expect(holds(replica.saver, roomId)).toBe(false);
			expect(await livekitService.roomHasConnectedParticipant(roomId)).toBe(false);
		});

		describe('Saving with several replicas', () => {
			it('stores a message once when the events of the meeting reach both replicas', async () => {
				const roomId = await startMeeting();
				const a = newSaverReplica();
				const b = newSaverReplica();
				const sender = await joinAs(roomId, 'ana');
				await a.ensureSaver(roomId);
				await b.ensureSaver(roomId);

				await sendAndWait(sender, 'hello');

				expect(holds(a.saver, roomId)).toBe(true);
				expect(holds(b.saver, roomId)).toBe(false);
				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['hello']);
			});

			it('is taken over by another replica when the one saving stops, which stores what its sender sends again', async () => {
				const roomId = await startMeeting();
				const a = newSaverReplica();
				const b = newSaverReplica();
				const sender = await joinAs(roomId, 'ana');
				await a.ensureSaver(roomId);

				// A stops handling the meeting; LiveKit then tells of the departure of its saver, which it does
				// after 21 seconds for a process that died
				(a.saver as unknown as { connections: Map<string, unknown> }).connections.clear();
				await livekitService.deleteParticipant(roomId, MEET_CHAT_SAVER_IDENTITY);
				const messageId = await sender.send('are you there');
				await b.ensureSaver(roomId);
				await sendAndWait(sender, 'are you there', { messageId });

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['are you there']);
			});

			it('orders messages by the time of the database, whichever clock the replica that stored them has', async () => {
				const roomId = await startMeeting();
				const a = newSaverReplica();
				const b = newSaverReplica();
				const sender = await joinAs(roomId, 'ana');
				await a.ensureSaver(roomId);
				await sendAndWait(sender, 'one');

				await a.saver.leave(roomId);
				await waitForNoSaver(roomId);
				const now = Date.now();
				const clock = jest.spyOn(Date, 'now').mockImplementation(() => now - 60_000);
				try {
					await b.ensureSaver(roomId);
					await sendAndWait(sender, 'two');
				} finally {
					clock.mockRestore();
				}

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['one', 'two']);
			});

			it('keeps one saver when both replicas get the events of a meeting whose saver was removed, and stores a message once', async () => {
				const roomId = await startMeeting();
				const a = newSaverReplica();
				const b = newSaverReplica();
				const sender = await joinAs(roomId, 'ana');
				await a.ensureSaver(roomId);
				await livekitService.deleteParticipant(roomId, MEET_CHAT_SAVER_IDENTITY);

				await Promise.all([a.ensureSaver(roomId), b.ensureSaver(roomId)]);
				await pollUntil(async () => holds(a.saver, roomId) !== holds(b.saver, roomId), {
					errorMessage: 'Not exactly one replica kept its saver'
				});
				await sendAndWait(sender, 'back');

				const listed = await livekitService.listRoomParticipants(roomId);
				expect(listed.filter((participant) => participant.identity === MEET_CHAT_SAVER_IDENTITY)).toHaveLength(
					1
				);
				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['back']);
			});

			it('rejoins after a restart that left the saver of the dead process listed, and stores what its sender sends again', async () => {
				const roomId = await startMeeting();
				const before = newSaverReplica();
				const sender = await joinAs(roomId, 'ana');
				await before.ensureSaver(roomId);
				// The process dies: its connection is gone without leaving, the media server still lists the saver
				(before.saver as unknown as { connections: Map<string, unknown> }).connections.clear();
				const restarted = newSaverReplica();

				await restarted.ensureSaver(roomId);
				expect(holds(restarted.saver, roomId)).toBe(false);

				const messageId = await sender.send('back');
				await livekitService.deleteParticipant(roomId, MEET_CHAT_SAVER_IDENTITY);
				await restarted.ensureSaver(roomId);
				await sendAndWait(sender, 'back', { messageId });

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['back']);
			});
		});
	});
});
