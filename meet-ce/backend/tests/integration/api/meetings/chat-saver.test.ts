import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage, MeetRoomMember, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import {
	chatMessageIdOf,
	MEET_PERMISSION_KEYS,
	MeetChatHistory,
	MeetChatSaveMessageType,
	MeetParticipantModerationAction,
	MeetParticipantType,
	MeetReaction,
	MeetRoomMemberRole,
	MeetRoomMemberUIBadge,
	MeetUserRole,
	MeetWebhookEventType,
	MeetWebSocketCloseCode
} from '@openvidu-meet/typings';
import { Express } from 'express';
import type { ClaimGrants } from 'livekit-server-sdk';
import { AccessToken } from 'livekit-server-sdk';
import { jwtDecode } from 'jwt-decode';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG, setInternalConfig } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { errorBroadcastRoomHasNoParticipants, errorRoomHasNoParticipants } from '../../../../src/models/error.model.js';
import { MeetChatMessageModel } from '../../../../src/models/mongoose-schemas/chat-message.schema.js';
import { MeetFileModel } from '../../../../src/models/mongoose-schemas/file.schema.js';
import { ChatMessageRepository } from '../../../../src/repositories/chat-message.repository.js';
import { ChatMessageStoreService } from '../../../../src/services/chat-message-store.service.js';
import { ChatSaveLimiter } from '../../../../src/services/chat-save-limiter.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { LoggerService } from '../../../../src/services/logger.service.js';
import { BlobStorageService } from '../../../../src/services/storage/blob-storage.service.js';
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
	updateParticipant,
	updateRoomMember,
	updateRoomRoles,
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
	const saveReplicas: ChatSaveReplica[] = [];

	const startSaveReplica = async (options?: ConstructorParameters<typeof ChatSaveReplica>[0]) => {
		const replica = await new ChatSaveReplica(options).start();
		saveReplicas.push(replica);
		return replica;
	};

	const stored = (roomId: string) => MeetChatMessageModel.find({ roomId }).sort({ storedDate: 1, _id: 1 }).lean();

	const connectClient = async (jwt: string, savingReplica?: WebSocketReplica) => {
		const client = await ChatClient.connect(jwt, savingReplica);
		clients.push(client);
		return client;
	};

	const defaultConfig = {
		MEETING_DEPARTURE_TIMEOUT: INTERNAL_CONFIG.MEETING_DEPARTURE_TIMEOUT,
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

	beforeAll(async () => {
		app = await startTestServer();
		livekitService = container.get(LiveKitService);
		chatMessageRepository = container.get(ChatMessageRepository);
	});

	afterEach(async () => {
		await Promise.all(clients.splice(0).map((client) => client.disconnect().catch(() => {})));
		await Promise.all(saveReplicas.splice(0).map((replica) => replica.stop()));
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

	/**
	 * A meeting of a Meet room, joined through a join token, whose webhooks reach the deployment of the stack and
	 * whose participants save their chat through the saving connections of a replica this process plays.
	 */
	const useMeetRoom = () => {
		const receivedWebhooks: ReceivedWebhook[] = [];
		let replica: ChatSaveReplica | undefined;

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
			const saves = saving && (await getRoomConfig(room.room.roomId)).body.chat.persist;
			return { token, client: await connectClient(withoutBearer(token), saves ? replica : undefined) };
		};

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
			replica = await new ChatSaveReplica().start();
		});

		afterAll(async () => {
			await deleteAllWebhooks();
			await stopWebhookServer();
			await replica?.stop();
		});

		beforeEach(() => {
			receivedWebhooks.length = 0;
		});

		afterEach(() => {
			setInternalConfig(defaultConfig);
		});

		return {
			receivedWebhooks,
			webhooksOf,
			savingRoom,
			joinMeeting,
			participantsOf,
			savingReplica: () => replica!
		};
	};

	describe('in a meeting of a Meet room that saves its chat', () => {
		const { receivedWebhooks, webhooksOf, savingRoom, joinMeeting, savingReplica, participantsOf } = useMeetRoom();
		const chatWebhooksOf = (roomId: string) => webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED);

		it('stores a message with its sender, confirms it and serves it in the history', async () => {
			const room = await savingRoom();
			const { roomId } = room.room;
			const { token, client } = await joinMeeting(room, 'Sender');

			const messageId = await client.sendUntilConfirmed('hello');

			const [message] = await stored(roomId);
			expect(message).toMatchObject({
				roomId,
				meetingId: (await livekitService.getRoom(roomId)).sid,
				messageId,
				channel: 'all',
				text: 'hello',
				participant: {
					participantIdentity: client.identity,
					participantName: 'Sender',
					type: MeetParticipantType.ANONYMOUS
				}
			});
			expect(message.sendDate).toBeGreaterThan(Date.now() - 60_000);
			const history = await listChatMessages(roomId, token);
			expect(history.body.items).toMatchObject([{ messageId, text: 'hello' }]);
		});

		describe('files', () => {
			const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(500, 'x')]);
			const PREVIEW_PNG = Buffer.concat([
				Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
				Buffer.from('IHDR'),
				Buffer.from([0, 0, 1, 0xe0, 0, 0, 1, 0x0e]),
				Buffer.alloc(100)
			]);
			const filesPath = (roomId: string, suffix = '') =>
				getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/rooms/${roomId}/files${suffix}`);

			/** Uploads a file as the participant and gives it to the message, as the chat does before it sends it. */
			const attach = async (
				roomId: string,
				token: string,
				messageId: string,
				name: string,
				withPreview = false
			) => {
				const uploaded = await request(app)
					.post(filesPath(roomId))
					.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token)
					.set('X-File-Name', encodeURIComponent(name))
					.set('Content-Type', 'application/octet-stream')
					.send(PDF)
					.expect(201);

				if (withPreview) {
					await request(app)
						.put(filesPath(roomId, `/${uploaded.body.fileId}/preview`))
						.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token)
						.set('Content-Type', 'application/octet-stream')
						.send(PREVIEW_PNG)
						.expect(204);
				}

				await request(app)
					.post(filesPath(roomId, '/send'))
					.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token)
					.send({ messageId, channel: 'all', fileIds: [uploaded.body.fileId] })
					.expect(200);
				return uploaded.body as { fileId: string; name: string; mimeType: string; sizeBytes: number };
			};

			it('stores the files of a message as the server recorded them, whatever the client says of them, and keeps them', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { token, client } = await joinMeeting(room, 'Sender');
				const messageId = client.newMessageId();
				const file = await attach(roomId, token, messageId, 'plan.pdf');

				await client.sendUntilConfirmed('see the plan', {
					messageId,
					attributes: {
						fileIds: [file.fileId],
						files: [
							{
								fileId: file.fileId,
								name: 'evil.exe',
								mimeType: 'application/x-msdownload',
								sizeBytes: 1
							}
						]
					}
				});

				const [message] = await stored(roomId);
				expect(message.files).toEqual([file]);
				const webhook = await waitForWebhookEvent(
					receivedWebhooks,
					MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					{
						roomId
					}
				);
				expect((webhook.body.data as MeetChatMessage).files).toEqual([file]);
				expect(await MeetFileModel.findOne({ fileId: file.fileId }).lean()).toMatchObject({ kept: true });
				const history = await listChatMessages(roomId, token);
				expect(history.body.items[0].files).toEqual([file]);
			});

			it('stores a message that carries only files, with an empty text', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { token, client } = await joinMeeting(room, 'Sender');
				const messageId = client.newMessageId();
				const file = await attach(roomId, token, messageId, 'plan.pdf');

				await client.sendUntilConfirmed('', { messageId, attributes: { fileIds: [file.fileId] } });

				expect(await stored(roomId)).toMatchObject([{ messageId, text: '', files: [file] }]);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED, { roomId });
			});

			it('stores nothing for a message that carries no text and none of the files it names', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Sender');

				await client.sendUntilConfirmed('', { attributes: { fileIds: ['not-a-file'] } });

				expect(await stored(roomId)).toEqual([]);
			});

			it('stores a text that is only whitespace, sent with files, as an empty text, in the history and in the webhook', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { token, client } = await joinMeeting(room, 'Sender');
				const messageId = client.newMessageId();
				const file = await attach(roomId, token, messageId, 'plan.pdf');

				await client.sendUntilConfirmed('   ', { messageId, attributes: { fileIds: [file.fileId] } });

				expect(await stored(roomId)).toMatchObject([{ messageId, text: '', files: [file] }]);
				const history = await listChatMessages(roomId, token);
				expect(history.body.items[0]).toMatchObject({ messageId, text: '', files: [file] });
				const webhook = await waitForWebhookEvent(
					receivedWebhooks,
					MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					{ roomId }
				);
				expect(webhook.body.data).toMatchObject({ messageId, text: '', files: [file] });
			});

			it('stores no message and no files when the deletion of a message with only files arrives before the message', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { token, client } = await joinMeeting(room, 'Sender');
				const messageId = client.newMessageId();
				const file = await attach(roomId, token, messageId, 'plan.pdf');

				const changeId = client.delete(client.identity, messageId);
				await pollUntil(async () => client.saving!.missing.includes(changeId), {
					errorMessage: 'The server did not answer that the message is not stored'
				});
				await client.sendUntilConfirmed('', { messageId, attributes: { fileIds: [file.fileId] } });

				expect(await stored(roomId)).toEqual([]);
				await pollUntil(async () => (await MeetFileModel.countDocuments({ fileId: file.fileId })) === 0, {
					errorMessage: 'The files of the deleted message were not deleted'
				});
			});

			it('deletes the files of a stored message with the message, and answers 404 to their download', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { token, client } = await joinMeeting(room, 'Sender');
				const messageId = client.newMessageId();
				const file = await attach(roomId, token, messageId, 'plan.pdf');
				await client.sendUntilConfirmed('see the plan', { messageId, attributes: { fileIds: [file.fileId] } });

				await client.deleteUntilConfirmed(client.identity, messageId);

				await pollUntil(async () => (await MeetFileModel.countDocuments({ fileId: file.fileId })) === 0, {
					errorMessage: 'The files of the deleted message were not deleted'
				});
				const [message] = await stored(roomId);
				expect(message.files).toBeUndefined();
				await request(app)
					.get(getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/files/${file.fileId}`))
					.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token)
					.expect(404);
			});

			it('deletes the preview of a file with its stored message', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { token, client } = await joinMeeting(room, 'Sender');
				const messageId = client.newMessageId();
				const file = await attach(roomId, token, messageId, 'plan.pdf', true);
				const previewUrl = filesPath(roomId, `/${file.fileId}/preview`);
				await client.sendUntilConfirmed('see the plan', { messageId, attributes: { fileIds: [file.fileId] } });
				await request(app).get(previewUrl).set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token).expect(200);

				await client.deleteUntilConfirmed(client.identity, messageId);

				await pollUntil(async () => (await MeetFileModel.countDocuments({ fileId: file.fileId })) === 0, {
					errorMessage: 'The files of the deleted message were not deleted'
				});
				await request(app).get(previewUrl).set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token).expect(404);
				const blobStorage = container.get(BlobStorageService);
				const previewKey = `${blobStorage['keyBuilder'].buildFileKey(roomId, file.fileId)}.preview`;
				expect(await blobStorage['storageProvider'].findObjectHeaders(previewKey)).toBeUndefined();
			});

			it('sends the chatMessageDeleted webhook of a message whose files were deleted, without its files', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { token, client } = await joinMeeting(room, 'Sender');
				const messageId = client.newMessageId();
				const file = await attach(roomId, token, messageId, 'plan.pdf');
				await client.sendUntilConfirmed('see the plan', { messageId, attributes: { fileIds: [file.fileId] } });

				await client.deleteUntilConfirmed(client.identity, messageId);

				const webhook = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_DELETED, {
					roomId
				});
				expect((webhook.body.data as MeetChatMessage).files).toBeUndefined();
			});
		});

		describe('chatMessageReceived webhook', () => {
			it('is sent once for a message a participant sent and nobody received, carrying it as stored with its sender', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Sender');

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
					participant: {
						participantIdentity: client.identity,
						participantName: 'Sender',
						type: MeetParticipantType.ANONYMOUS
					}
				});
				expect(chatWebhooksOf(roomId)).toHaveLength(1);
			});

			it('is sent for a system message that is saved', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				await joinMeeting(room, 'Reader');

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
				expect((webhook.body.data as MeetChatMessage).participant).toEqual({ type: 'system' });
				expect(chatWebhooksOf(roomId)).toHaveLength(1);
			});

			it('is sent once for a message its sender sends again', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Sender');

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

		const startConversation = async (config = {}) => {
			const room = await savingRoom(config);
			const { roomId } = room.room;
			const alice = await joinMeeting(room, 'Alice');
			const bob = await joinMeeting(room, 'Bob');
			const messageId = await alice.client.sendUntilConfirmed('ready?');
			return { room, roomId, alice, bob, messageId };
		};

		const historyOf = async (roomId: string, token: string) =>
			(await listChatMessages(roomId, token)).body.items as MeetChatMessage[];

		describe('dates', () => {
			/** Sends `hello`, dated by `stamp` from the time once the meeting started, and waits for its webhook. */
			const sentMessage = async (stamp: (now: number) => unknown = (now) => now) => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const alice = await joinMeeting(room, 'Alice');
				const sendDate = stamp(Date.now());
				const messageId = await alice.client.sendUntilConfirmed('hello', { attributes: { sendDate } });
				const webhook = await waitForWebhookEvent(
					receivedWebhooks,
					MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					{
						roomId
					}
				);
				return { room, roomId, alice, messageId, sendDate, sent: webhook.body.data as MeetChatMessage };
			};

			it('serves the send date its sender stamped, the same in the webhook and in the history of whoever joins later', async () => {
				const { room, roomId, sent, sendDate } = await sentMessage();
				const carol = await joinMeeting(room, 'Carol');

				expect(sent.sendDate).toBe(sendDate);
				expect((await historyOf(roomId, carol.token))[0].sendDate).toBe(sendDate);
			});

			it('serves the edit date its author stamped in the webhook, not earlier than the send date of the message', async () => {
				const { room, roomId, alice, messageId, sendDate } = await sentMessage();
				const editDate = Date.now() + 1;

				await alice.client.editUntilConfirmed(messageId, 'see you at 6', { editDate });

				const webhook = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_UPDATED, {
					roomId
				});
				const carol = await joinMeeting(room, 'Carol');
				expect((webhook.body.data as MeetChatMessage).editDate).toBe(editDate);
				expect((await historyOf(roomId, carol.token))[0].editDate).toBe(editDate);
				expect(editDate).toBeGreaterThanOrEqual(sendDate as number);
			});

			it('keeps the edit date of an author whose clock is behind the send date of the message at that send date', async () => {
				const { roomId, alice, messageId, sent } = await sentMessage();

				await alice.client.editUntilConfirmed(messageId, 'see you at 6', {
					editDate: sent.sendDate - 3_600_000
				});

				const webhook = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_UPDATED, {
					roomId
				});
				expect((webhook.body.data as MeetChatMessage).editDate).toBe(sent.sendDate);
			});

			it("serves the deletion date its author stamped in the webhook, and no later than the server's time when the clock is ahead", async () => {
				const { roomId, alice, messageId } = await sentMessage();

				await alice.client.deleteUntilConfirmed(alice.client.identity, messageId, {
					deleteDate: Date.now() + 600_000
				});

				const webhook = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_DELETED, {
					roomId
				});
				const { deleteDate, sendDate } = webhook.body.data as MeetChatMessage;
				expect(deleteDate).toBeGreaterThanOrEqual(sendDate);
				expect(deleteDate).toBeLessThanOrEqual(Date.now());
			});

			it('stores the time of the server when the sender clock is ahead, whichever surface reads it', async () => {
				const before = Date.now();
				const { room, roomId, sent } = await sentMessage((now) => now + 600_000);
				const carol = await joinMeeting(room, 'Carol');

				expect(sent.sendDate).toBeGreaterThanOrEqual(before);
				expect(sent.sendDate).toBeLessThanOrEqual(Date.now());
				expect((await historyOf(roomId, carol.token))[0].sendDate).toBe(sent.sendDate);
			});

			it("stores the meeting's start when the sender clock reads an hour less, whichever surface reads it", async () => {
				const { room, roomId, sent } = await sentMessage((now) => now - 3_600_000);
				const carol = await joinMeeting(room, 'Carol');

				expect(sent.sendDate).toBe(sent.meetingStartDate);
				expect((await historyOf(roomId, carol.token))[0].sendDate).toBe(sent.meetingStartDate);
			});

			it.each([
				['a string', 'yesterday'],
				['a fraction', 1.5],
				['no date', undefined]
			])('stores the time of the server when the client sends %s as the date', async (_, sendDate) => {
				const before = Date.now();
				const { sent } = await sentMessage(() => sendDate);

				expect(sent.sendDate).toBeGreaterThanOrEqual(before);
				expect(sent.sendDate).toBeLessThanOrEqual(Date.now());
			});

			it('lists the messages in the order the server stored them when the clock of the second sender is behind', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const bob = await joinMeeting(room, 'Bob');
				const alice = await joinMeeting(room, 'Alice');
				await bob.client.sendUntilConfirmed('first', { attributes: { sendDate: Date.now() } });
				await alice.client.sendUntilConfirmed('second', { attributes: { sendDate: Date.now() - 300_000 } });
				const carol = await joinMeeting(room, 'Carol');

				const history = await historyOf(roomId, carol.token);
				expect(history.map(({ text }) => text)).toEqual(['second', 'first']);
				expect(history[0].sendDate).toBeLessThan(history[1].sendDate);
			});

			it('dates a system message with the time of the server when it sends it', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				await joinMeeting(room, 'Reader');

				const before = Date.now();
				const response = await sendChatSystemMessage(roomId, { text: 'notice' });

				const webhook = await waitForWebhookEvent(
					receivedWebhooks,
					MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					{
						roomId
					}
				);
				expect(response.body.sendDate).toBeGreaterThanOrEqual(before);
				expect(response.body.sendDate).toBeLessThanOrEqual(Date.now());
				expect((webhook.body.data as MeetChatMessage).sendDate).toBe(response.body.sendDate);
			});
		});

		describe('reactions', () => {
			const reactionWebhooksOf = (roomId: string) =>
				webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED);

			it('stores the reaction as its participant, once per kind, and serves it in the history of whoever joins later', async () => {
				const { room, roomId, alice, bob, messageId } = await startConversation();

				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP);
				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP);
				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.RED_HEART);
				const carol = await joinMeeting(room, 'Carol');

				const [message] = await historyOf(roomId, carol.token);
				const bobAsStored = { participantIdentity: bob.client.identity, participantName: 'Bob' };
				expect(message.reactions).toEqual([
					{ reaction: 'thumbs_up', participants: [bobAsStored] },
					{ reaction: 'red_heart', participants: [bobAsStored] }
				]);
			});

			it('serves a message without the field once its reactions were removed', async () => {
				const { room, roomId, alice, bob, messageId } = await startConversation();

				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP);
				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP, {
					remove: true
				});
				const carol = await joinMeeting(room, 'Carol');

				const [message] = await historyOf(roomId, carol.token);
				expect(message).not.toHaveProperty('reactions');
			});

			it('stores a reaction to a message of an earlier meeting on that message, and serves it with history all_meetings', async () => {
				const room = await savingRoom({
					chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS }
				});
				const { roomId } = room.room;
				const bob = await joinMeeting(room, 'Bob');
				const earlier = randomUUID();
				await chatMessageRepository.save({
					roomId,
					meetingId: 'RM_earlier',
					meetingStartDate: 1,
					messageId: earlier,
					channel: 'all',
					text: 'hello',
					participant: {
						participantIdentity: 'dave',
						participantName: 'Dave',
						type: MeetParticipantType.USER
					}
				});

				await bob.client.reactUntilConfirmed('dave', earlier, MeetReaction.RED_HEART);

				const [message] = await historyOf(roomId, bob.token);
				expect(message).toMatchObject({
					meetingId: 'RM_earlier',
					reactions: [
						{
							reaction: 'red_heart',
							participants: [{ participantIdentity: bob.client.identity, participantName: 'Bob' }]
						}
					]
				});
				const webhook = await waitForWebhookEvent(
					receivedWebhooks,
					MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED,
					{ roomId }
				);
				expect(webhook.body.data).toMatchObject({ meetingId: 'RM_earlier', messageId: earlier });
			});

			it('stores a reaction under the participant whose token opened the connection, whoever the client claims to be', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();

				bob.client.saving!.react({
					changeId: randomUUID(),
					messageId,
					sender: alice.client.identity,
					reaction: MeetReaction.THUMBS_UP,
					remove: false,
					participant: { identity: alice.client.identity, participantIdentity: alice.client.identity },
					identity: alice.client.identity,
					participantIdentity: alice.client.identity
				} as never);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED, {
					roomId
				});

				const [message] = await stored(roomId);
				expect(message.reactionEntries).toEqual([
					{ reaction: 'thumbs_up', participantIdentity: bob.client.identity, participantName: 'Bob' }
				]);
			});

			it.each(['system', ''])(
				'stores no reaction on a system message, whichever sender (%p) a modified client names, and sends no webhook',
				async (sender) => {
					const { roomId, bob } = await startConversation();
					const system = await sendChatSystemMessage(roomId, { text: 'The session ends in 5 minutes' });
					expect(system.status).toBe(201);

					const changeId = bob.client.react(sender, system.body.messageId, MeetReaction.THUMBS_UP);
					await pollUntil(async () => bob.client.saving!.missing.includes(changeId), {
						errorMessage: 'The server did not answer that the message is not stored'
					});

					expect(bob.client.confirmed).not.toContain(changeId);
					expect((await stored(roomId)).flatMap(({ reactionEntries }) => reactionEntries ?? [])).toEqual([]);
					expect(reactionWebhooksOf(roomId)).toEqual([]);
				}
			);

			it('sends one webhook with the whole state of the reactions for each change stored, and none for a change sent again', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				const sender = alice.client.identity;
				const reactor = { participantIdentity: bob.client.identity, participantName: 'Bob' };
				const meetingId = (await livekitService.getRoom(roomId)).sid;
				const changeId = await bob.client.reactUntilConfirmed(sender, messageId, MeetReaction.RED_HEART);
				await bob.client.reactUntilConfirmed(sender, messageId, MeetReaction.RED_HEART, { changeId });
				await bob.client.reactUntilConfirmed(sender, messageId, MeetReaction.RED_HEART);
				await alice.client.reactUntilConfirmed(sender, messageId, MeetReaction.THUMBS_UP);
				await bob.client.reactUntilConfirmed(sender, messageId, MeetReaction.RED_HEART, { remove: true });
				await bob.client.reactUntilConfirmed(sender, messageId, MeetReaction.RED_HEART, { remove: true });

				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) => body.event === MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED,
					3
				);

				const alicesReaction = { participantIdentity: sender, participantName: 'Alice' };
				expect(reactionWebhooksOf(roomId).map(({ body }) => body.data)).toEqual([
					{
						roomId,
						meetingId,
						messageId,
						channel: 'all',
						reactions: [{ reaction: 'red_heart', participants: [reactor] }]
					},
					{
						roomId,
						meetingId,
						messageId,
						channel: 'all',
						reactions: [
							{ reaction: 'red_heart', participants: [reactor] },
							{ reaction: 'thumbs_up', participants: [alicesReaction] }
						]
					},
					{
						roomId,
						meetingId,
						messageId,
						channel: 'all',
						reactions: [{ reaction: 'thumbs_up', participants: [alicesReaction] }]
					}
				]);
			});

			it('sends no webhook for a room that does not save its chat, whose participants have no saving connection to react on', async () => {
				const unsaved = await savingRoom({ chat: { enabled: true, persist: false } });
				const { client } = await joinMeeting(unsaved, 'Bob');
				await waitForMeetingToStart(unsaved.room.roomId);
				const saved = await startConversation();

				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
				await saved.bob.client.reactUntilConfirmed(
					saved.alice.client.identity,
					saved.messageId,
					MeetReaction.THUMBS_UP
				);

				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED, {
					roomId: saved.roomId
				});
				expect(reactionWebhooksOf(unsaved.room.roomId)).toEqual([]);
			});
		});

		describe('edits', () => {
			const updatedWebhooksOf = (roomId: string) => webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_UPDATED);

			/** Edits as its author, once the server stored it and sent its webhook: whatever was refused before is settled. */
			const editAndWaitForWebhook = async (
				roomId: string,
				{ client }: Awaited<ReturnType<typeof joinMeeting>>,
				messageId: string,
				text: string
			) => {
				await client.editUntilConfirmed(messageId, text);
				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) =>
						body.event === MeetWebhookEventType.CHAT_MESSAGE_UPDATED &&
						(body.data as MeetChatMessage).roomId === roomId &&
						(body.data as MeetChatMessage).text === text,
					1
				);
			};

			it('serves the edited text, with the time of the edit, to whoever joins later', async () => {
				const { room, roomId, alice, messageId } = await startConversation();

				await alice.client.editUntilConfirmed(messageId, 'see you at 6');
				const carol = await joinMeeting(room, 'Carol');

				const [message] = await historyOf(roomId, carol.token);
				expect(message).toMatchObject({ messageId, text: 'see you at 6' });
				expect(message.editDate).toBeGreaterThanOrEqual(message.sendDate);
			});

			it('keeps the send date and the reactions of the message it edits', async () => {
				const { room, roomId, alice, bob, messageId } = await startConversation();
				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP);
				const [before] = await stored(roomId);

				await alice.client.editUntilConfirmed(messageId, 'see you at 6');
				const carol = await joinMeeting(room, 'Carol');

				const [message] = await historyOf(roomId, carol.token);
				expect(message.sendDate).toBe(before.sendDate);
				expect(message.reactions).toEqual([
					{
						reaction: 'thumbs_up',
						participants: [{ participantIdentity: bob.client.identity, participantName: 'Bob' }]
					}
				]);
			});

			it('stores a text starting with $ as sent', async () => {
				const { roomId, alice, messageId } = await startConversation();

				await alice.client.editUntilConfirmed(messageId, '$5 off');

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['$5 off']);
			});

			it('stores an edit of a message of an earlier meeting on that message, and sends its webhook with that meeting', async () => {
				const room = await savingRoom({
					chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS }
				});
				const { roomId } = room.room;
				const bob = await joinMeeting(room, 'Bob');
				const earlier = randomUUID();
				await chatMessageRepository.save({
					roomId,
					meetingId: 'RM_earlier',
					meetingStartDate: 1,
					messageId: earlier,
					channel: 'all',
					text: 'figures soon',
					participant: {
						participantIdentity: bob.client.identity,
						participantName: 'Bob',
						type: MeetParticipantType.ANONYMOUS
					}
				});

				await bob.client.editUntilConfirmed(earlier, 'figures on Monday');

				const [message] = await historyOf(roomId, bob.token);
				expect(message).toMatchObject({ meetingId: 'RM_earlier', text: 'figures on Monday' });
				const webhook = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_UPDATED, {
					roomId
				});
				expect(webhook.body.data).toMatchObject({ meetingId: 'RM_earlier', messageId: earlier });
			});

			it("stores no edit of another sender's message, whoever a modified client claims to be, and sends no webhook", async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				const changeId = randomUUID();

				bob.client.saving!.edit({
					changeId,
					messageId,
					text: 'see you at 6',
					sender: alice.client.identity,
					participant: { participantIdentity: alice.client.identity },
					participantIdentity: alice.client.identity
				} as never);
				await pollUntil(async () => bob.client.saving!.missing.includes(changeId), {
					errorMessage: 'The server did not answer that the message is not stored'
				});

				expect(bob.client.confirmed).not.toContain(changeId);
				const [message] = await stored(roomId);
				expect(message.text).toBe('ready?');
				expect(message).not.toHaveProperty('editDate');
				await editAndWaitForWebhook(roomId, alice, messageId, 'see you at 7');
				expect(updatedWebhooksOf(roomId)).toHaveLength(1);
			});

			it('stores no edit of a system message, and sends no webhook', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				const system = await sendChatSystemMessage(roomId, { text: 'The session ends in 5 minutes' });
				expect(system.status).toBe(201);

				const changeId = bob.client.edit(system.body.messageId, 'nothing ends');
				await pollUntil(async () => bob.client.saving!.missing.includes(changeId), {
					errorMessage: 'The server did not answer that the message is not stored'
				});

				const systemMessage = (await stored(roomId)).find(({ messageId: id }) => id === system.body.messageId);
				expect(systemMessage?.text).toBe('The session ends in 5 minutes');
				expect(systemMessage).not.toHaveProperty('editDate');
				await editAndWaitForWebhook(roomId, alice, messageId, 'see you at 7');
				expect(updatedWebhooksOf(roomId)).toHaveLength(1);
			});

			it.each([
				['over 500 characters', 'x'.repeat(501)],
				['blank', ' \n ']
			])('confirms an edit %s without storing it, and sends no webhook', async (_, text) => {
				const { roomId, alice, messageId } = await startConversation();

				await alice.client.editUntilConfirmed(messageId, text);

				const [message] = await stored(roomId);
				expect(message.text).toBe('ready?');
				expect(message).not.toHaveProperty('editDate');
				await editAndWaitForWebhook(roomId, alice, messageId, 'see you at 7');
				expect(updatedWebhooksOf(roomId)).toHaveLength(1);
			});

			it('sends one webhook with the message as stored, its reactions included', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP);

				await editAndWaitForWebhook(roomId, alice, messageId, 'see you at 6');

				const [message] = await stored(roomId);
				expect(updatedWebhooksOf(roomId).map(({ body }) => body.data)).toEqual([
					{
						roomId,
						meetingId: (await livekitService.getRoom(roomId)).sid,
						meetingStartDate: expect.any(Number),
						messageId,
						channel: 'all',
						sendDate: message.sendDate,
						editDate: message.editDate,
						text: 'see you at 6',
						participant: {
							participantIdentity: alice.client.identity,
							participantName: 'Alice',
							type: MeetParticipantType.ANONYMOUS
						},
						reactions: [
							{
								reaction: 'thumbs_up',
								participants: [{ participantIdentity: bob.client.identity, participantName: 'Bob' }]
							}
						]
					}
				]);
			});

			it('sends no second webhook for an edit sent again, nor for one that leaves the text as it is', async () => {
				const { roomId, alice, messageId } = await startConversation();

				const changeId = await alice.client.editUntilConfirmed(messageId, 'see you at 6');
				await alice.client.editUntilConfirmed(messageId, 'see you at 6', { changeId });
				await alice.client.editUntilConfirmed(messageId, 'see you at 6');
				await editAndWaitForWebhook(roomId, alice, messageId, 'see you at 7');

				expect(updatedWebhooksOf(roomId).map(({ body }) => (body.data as MeetChatMessage).text)).toEqual([
					'see you at 6',
					'see you at 7'
				]);
			});

			it('refuses the saving connection an edit would need in a room that does not save its chat, so no edit sends a webhook there', async () => {
				const unsaved = await savingRoom({ chat: { enabled: true, persist: false } });
				const { client } = await joinMeeting(unsaved, 'Bob');
				await waitForMeetingToStart(unsaved.room.roomId);

				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
			});
		});

		describe('mentions', () => {
			const meeting = { type: 'meeting' } as const;
			const mentionOf = (client: ChatClient, participantName: string) =>
				({ type: 'participant', participantIdentity: client.identity, participantName }) as const;

			const sendMentioning = (
				{ client }: Awaited<ReturnType<typeof joinMeeting>>,
				text: string,
				mentions: unknown
			) => client.sendUntilConfirmed(text, { attributes: { mentions } });

			const mentionsOfWebhook = (roomId: string, event: MeetWebhookEventType) =>
				webhooksOf(roomId, event).map(({ body }) => (body.data as MeetChatMessage).mentions);

			it('sends the mentions of a message in its webhook and serves them in the history of whoever joins later', async () => {
				const { room, roomId, alice, bob } = await startConversation();
				const mentions = [mentionOf(bob.client, 'Bob'), meeting];

				const messageId = await sendMentioning(alice, '@Bob @meeting hurry', mentions);
				const carol = await joinMeeting(room, 'Carol');

				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) => (body.data as MeetChatMessage).messageId === messageId,
					1
				);
				expect(webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED).at(-1)!.body.data).toMatchObject({
					text: '@Bob @meeting hurry',
					mentions
				});
				const history = await historyOf(roomId, carol.token);
				expect(history.find((message) => message.messageId === messageId)?.mentions).toEqual(mentions);
				expect(history.find((message) => message.text === 'ready?')).not.toHaveProperty('mentions');
			});

			it('stores the well-formed mentions only, and none for a list over 50 entries', async () => {
				const { roomId, alice, bob } = await startConversation();
				const valid = mentionOf(bob.client, 'Bob');

				const first = await sendMentioning(alice, 'one', [{ type: 'participant' }, valid, valid, 'meeting']);
				const second = await sendMentioning(
					alice,
					'two',
					Array.from({ length: 51 }, () => meeting)
				);

				const documents = await stored(roomId);
				expect(documents.find(({ messageId }) => messageId === first)?.mentions).toEqual([valid]);
				expect(documents.find(({ messageId }) => messageId === second)).not.toHaveProperty('mentions');
			});

			it('stores a message of 500 characters with 8 KB of mentions, and none for a larger list', async () => {
				const { roomId, alice } = await startConversation();
				const mention = (index: number) => ({
					type: 'participant' as const,
					participantIdentity: `${index}`.padEnd(256, 'i'),
					participantName: `${index}`.padEnd(64, 'ñ')
				});
				const mentions = [];

				while (Buffer.byteLength(JSON.stringify([...mentions, mention(mentions.length)])) <= 8192) {
					mentions.push(mention(mentions.length));
				}

				const fits = await sendMentioning(alice, 'é'.repeat(500), mentions);
				const tooLarge = await sendMentioning(alice, 'é'.repeat(500), [...mentions, mention(mentions.length)]);

				const documents = await stored(roomId);
				expect(documents.find(({ messageId }) => messageId === fits)?.mentions).toEqual(mentions);
				expect(documents.find(({ messageId }) => messageId === tooLarge)).not.toHaveProperty('mentions');
			});

			describe('edits', () => {
				const startMentioning = async () => {
					const conversation = await startConversation();
					const { alice, bob } = conversation;
					const luis = mentionOf(bob.client, 'Bob');
					const messageId = await sendMentioning(alice, '@Bob look', [luis]);
					return { ...conversation, luis, messageId };
				};

				it('replaces the mentions, in the webhook and in the history of whoever joins later', async () => {
					const { room, roomId, alice, messageId } = await startMentioning();
					const carol = await joinMeeting(room, 'Carol');
					const carolMention = mentionOf(carol.client, 'Carol');

					await alice.client.editUntilConfirmed(messageId, '@Carol look', { mentions: [carolMention] });

					await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_UPDATED, { roomId });
					expect(mentionsOfWebhook(roomId, MeetWebhookEventType.CHAT_MESSAGE_UPDATED)).toEqual([
						[carolMention]
					]);
					const dave = await joinMeeting(room, 'Dave');
					const message = (await historyOf(roomId, dave.token)).find((item) => item.messageId === messageId);
					expect(message?.mentions).toEqual([carolMention]);
				});

				it('stores an edit that only changes the mentions, marks the message edited, and sends no second webhook for it sent again', async () => {
					const { roomId, alice, luis, messageId } = await startMentioning();
					const everyone = [luis, meeting];

					const changeId = await alice.client.editUntilConfirmed(messageId, '@Bob look', {
						mentions: everyone
					});
					await alice.client.editUntilConfirmed(messageId, '@Bob look', { changeId, mentions: everyone });
					await alice.client.editUntilConfirmed(messageId, '@Bob look', { mentions: everyone });
					await alice.client.editUntilConfirmed(messageId, '@Bob look now');

					await waitForWebhookCount(
						receivedWebhooks,
						({ body }) => body.event === MeetWebhookEventType.CHAT_MESSAGE_UPDATED,
						2
					);
					expect(mentionsOfWebhook(roomId, MeetWebhookEventType.CHAT_MESSAGE_UPDATED)).toEqual([
						everyone,
						undefined
					]);
					const message = (await stored(roomId)).find((item) => item.messageId === messageId)!;
					expect(message).toMatchObject({ text: '@Bob look now' });
					expect(message).not.toHaveProperty('mentions');
					expect(message.editDate).toBeGreaterThanOrEqual(message.sendDate);
				});

				it('removes the mentions with an empty list, the text staying as it is', async () => {
					const { roomId, alice, messageId } = await startMentioning();

					await alice.client.editUntilConfirmed(messageId, '@Bob look', { mentions: [] });

					const message = (await stored(roomId)).find((item) => item.messageId === messageId)!;
					expect(message.text).toBe('@Bob look');
					expect(message).not.toHaveProperty('mentions');
					expect(message.editDate).toBeDefined();
				});
			});

			describe('deletions', () => {
				it('drops the mentions of the message and sends the webhook without them', async () => {
					const { room, roomId, alice, bob } = await startConversation();
					const messageId = await sendMentioning(alice, '@Bob look', [mentionOf(bob.client, 'Bob')]);

					await alice.client.deleteUntilConfirmed(alice.client.identity, messageId);
					const carol = await joinMeeting(room, 'Carol');

					await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_DELETED, { roomId });
					expect(mentionsOfWebhook(roomId, MeetWebhookEventType.CHAT_MESSAGE_DELETED)).toEqual([undefined]);
					const deleted = (await historyOf(roomId, carol.token)).find((item) => item.messageId === messageId);
					expect(deleted).toMatchObject({ text: '' });
					expect(deleted).not.toHaveProperty('mentions');
					const document = (await stored(roomId)).find((item) => item.messageId === messageId);
					expect(document).not.toHaveProperty('mentions');
				});
			});
		});

		describe('deletions', () => {
			const deletedWebhooksOf = (roomId: string) => webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_DELETED);
			const joinModerator = (room: RoomData, name = 'Mia') =>
				joinMeeting(room, name, { secret: room.moderatorSecret });

			/** Deletes as its author, once the server stored it and sent its webhook: whatever was refused before is settled. */
			const deleteAndWaitForWebhook = async (
				roomId: string,
				{ client }: Awaited<ReturnType<typeof joinMeeting>>,
				messageId: string
			) => {
				await client.deleteUntilConfirmed(client.identity, messageId);
				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) =>
						body.event === MeetWebhookEventType.CHAT_MESSAGE_DELETED &&
						(body.data as MeetChatMessage).roomId === roomId &&
						(body.data as MeetChatMessage).messageId === messageId,
					1
				);
			};

			it('serves the message deleted, without its text, reactions and edit mark, to whoever joins later', async () => {
				const { room, roomId, alice, bob, messageId } = await startConversation();
				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP);
				await alice.client.editUntilConfirmed(messageId, 'see you at 6');

				await alice.client.deleteUntilConfirmed(alice.client.identity, messageId);
				const carol = await joinMeeting(room, 'Carol');

				const [message] = await historyOf(roomId, carol.token);
				const alicePart = {
					participantIdentity: alice.client.identity,
					participantName: 'Alice',
					type: MeetParticipantType.ANONYMOUS
				};
				expect(message).toMatchObject({ messageId, text: '', participant: alicePart, deletedBy: alicePart });
				expect(message.deleteDate).toBeGreaterThanOrEqual(message.sendDate);
				expect(message).not.toHaveProperty('reactions');
				expect(message).not.toHaveProperty('editDate');
				const [document] = await stored(roomId);
				expect(document).not.toHaveProperty('reactionEntries');
			});

			it("stores the deletion of a message of someone who left, an earlier meeting's included, as the moderator, and serves it deleted", async () => {
				const room = await savingRoom({
					chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS }
				});
				const { roomId } = room.room;
				const moderator = await joinModerator(room);
				const earlier = randomUUID();
				await chatMessageRepository.save({
					roomId,
					meetingId: 'RM_earlier',
					meetingStartDate: 1,
					messageId: earlier,
					channel: 'all',
					text: 'spam',
					participant: {
						participantIdentity: 'mallory-left',
						participantName: 'Mallory',
						type: MeetParticipantType.ANONYMOUS
					}
				});

				await moderator.client.deleteUntilConfirmed('mallory-left', earlier);
				const carol = await joinMeeting(room, 'Carol');

				const [message] = await historyOf(roomId, carol.token);
				expect(message).toMatchObject({
					messageId: earlier,
					meetingId: 'RM_earlier',
					text: '',
					participant: { participantIdentity: 'mallory-left', participantName: 'Mallory' },
					deletedBy: {
						participantIdentity: moderator.client.identity,
						participantName: 'Mia',
						type: MeetParticipantType.ANONYMOUS
					}
				});
				const webhook = await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_DELETED, {
					roomId
				});
				expect(webhook.body.data).toMatchObject({ meetingId: 'RM_earlier', messageId: earlier });
			});

			it('stores no deletion of another sender message by a participant without chatAdmin, and sends no webhook', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();

				await bob.client.deleteUntilConfirmed(alice.client.identity, messageId);

				const [message] = await stored(roomId);
				expect(message.text).toBe('ready?');
				expect(message).not.toHaveProperty('deleteDate');
				await deleteAndWaitForWebhook(roomId, alice, messageId);
				expect(deletedWebhooksOf(roomId)).toHaveLength(1);
				expect(deletedWebhooksOf(roomId)[0].body.data).toMatchObject({
					deletedBy: { participantIdentity: alice.client.identity }
				});
			});

			it('stores no deletion of a system message, and sends no webhook', async () => {
				const { room, roomId, alice, messageId } = await startConversation();
				const moderator = await joinModerator(room);
				const system = await sendChatSystemMessage(roomId, { text: 'The session ends in 5 minutes' });
				expect(system.status).toBe(201);

				const changeId = moderator.client.delete('', system.body.messageId);
				await pollUntil(async () => moderator.client.saving!.missing.includes(changeId), {
					errorMessage: 'The server did not answer that the message is not stored'
				});

				const systemMessage = (await stored(roomId)).find(({ messageId: id }) => id === system.body.messageId);
				expect(systemMessage?.text).toBe('The session ends in 5 minutes');
				expect(systemMessage).not.toHaveProperty('deleteDate');
				await deleteAndWaitForWebhook(roomId, alice, messageId);
				expect(deletedWebhooksOf(roomId)).toHaveLength(1);
			});

			it('stores no edit and no reaction on a deleted message, and sends no webhook for them', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				await alice.client.deleteUntilConfirmed(alice.client.identity, messageId);

				await alice.client.editUntilConfirmed(messageId, 'see you at 6');
				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP);

				const [message] = await stored(roomId);
				expect(message.text).toBe('');
				expect(message).not.toHaveProperty('editDate');
				expect(message).not.toHaveProperty('reactionEntries');
				const other = await alice.client.sendUntilConfirmed('another');
				await alice.client.editUntilConfirmed(other, 'another one');
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_UPDATED, { roomId });
				expect(
					webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_UPDATED).map(
						({ body }) => (body.data as MeetChatMessage).messageId
					)
				).toEqual([other]);
				expect(webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED)).toEqual([]);
			});

			it('sends one webhook with the message emptied and who deleted it, and none for the reactions and the edit it drops', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				await bob.client.reactUntilConfirmed(alice.client.identity, messageId, MeetReaction.THUMBS_UP);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED, {
					roomId
				});

				await deleteAndWaitForWebhook(roomId, alice, messageId);

				const [message] = await stored(roomId);
				expect(deletedWebhooksOf(roomId).map(({ body }) => body.data)).toEqual([
					{
						roomId,
						meetingId: (await livekitService.getRoom(roomId)).sid,
						meetingStartDate: expect.any(Number),
						messageId,
						channel: 'all',
						sendDate: message.sendDate,
						deleteDate: message.deleteDate,
						text: '',
						participant: {
							participantIdentity: alice.client.identity,
							participantName: 'Alice',
							type: MeetParticipantType.ANONYMOUS
						},
						deletedBy: {
							participantIdentity: alice.client.identity,
							participantName: 'Alice',
							type: MeetParticipantType.ANONYMOUS
						}
					}
				]);
				expect(webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED)).toHaveLength(1);
				expect(webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_UPDATED)).toEqual([]);
			});

			it('sends no second webhook for a deletion sent again, nor for one of a message already deleted', async () => {
				const { room, roomId, alice, messageId } = await startConversation();
				const moderator = await joinModerator(room);
				const other = await alice.client.sendUntilConfirmed('another');

				const changeId = await alice.client.deleteUntilConfirmed(alice.client.identity, messageId);
				await alice.client.deleteUntilConfirmed(alice.client.identity, messageId, { changeId });
				await alice.client.deleteUntilConfirmed(alice.client.identity, messageId);
				await moderator.client.deleteUntilConfirmed(alice.client.identity, messageId);
				await deleteAndWaitForWebhook(roomId, alice, other);

				expect(deletedWebhooksOf(roomId).map(({ body }) => (body.data as MeetChatMessage).messageId)).toEqual([
					messageId,
					other
				]);
			});

			it('stores, as the winner, one deletion of what an author edits and a moderator deletes at once through connections on different replicas', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const [a, b] = [await startSaveReplica(), await startSaveReplica()];
				const alice = await joinMeeting(room, 'Alice', { saving: false });
				const moderator = await joinModerator(room);
				await alice.client.openSaving(a);
				await moderator.client.openSaving(b);
				const rounds = 5;

				for (let round = 0; round < rounds; round++) {
					const messageId = await alice.client.sendUntilConfirmed(`before ${round}`);

					await Promise.all([
						alice.client.editUntilConfirmed(messageId, `after ${round}`),
						moderator.client.deleteUntilConfirmed(alice.client.identity, messageId)
					]);
				}

				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) =>
						body.event === MeetWebhookEventType.CHAT_MESSAGE_DELETED &&
						(body.data as MeetChatMessage).roomId === roomId,
					rounds
				);
				const messages = await stored(roomId);
				expect(messages).toHaveLength(rounds);
				for (const message of messages) {
					expect(message.text).toBe('');
					expect(message.deleteDate).toBeDefined();
				}
				const deletedIds = deletedWebhooksOf(roomId).map(
					({ body }) => (body.data as MeetChatMessage).messageId
				);
				expect(new Set(deletedIds).size).toBe(rounds);
				const updatedIds = webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_UPDATED).map(
					({ body }) => (body.data as MeetChatMessage).messageId
				);
				expect(new Set(updatedIds).size).toBe(updatedIds.length);
			});

			it('refuses the saving connection a deletion would need in a room that does not save its chat, so no deletion sends a webhook there', async () => {
				const unsaved = await savingRoom({ chat: { enabled: true, persist: false } });
				const { client } = await joinMeeting(unsaved, 'Bob');
				await waitForMeetingToStart(unsaved.room.roomId);

				expect(await refused(savingReplica(), client.jwt)).toEqual(FORBIDDEN_WITHOUT_MESSAGES);
				expect(deletedWebhooksOf(unsaved.room.roomId)).toEqual([]);
			});
		});

		describe('replies', () => {
			const webhookOfMessage = async (roomId: string, messageId: string, event: MeetWebhookEventType) => {
				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) =>
						body.event === event &&
						(body.data as MeetChatMessage).roomId === roomId &&
						(body.data as MeetChatMessage).messageId === messageId,
					1
				);
				return webhooksOf(roomId, event).find(
					({ body }) => (body.data as MeetChatMessage).messageId === messageId
				)!.body.data as MeetChatMessage;
			};

			it('sends one chatMessageReceived webhook whose replyTo names the original, and holds no copy of its text', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				const replyTo = { messageId, participantIdentity: alice.client.identity };

				const replyId = await bob.client.sendUntilConfirmed('yes, at ten', { attributes: { replyTo } });

				const data = await webhookOfMessage(roomId, replyId, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED);
				expect(data).toEqual({
					roomId,
					meetingId: (await livekitService.getRoom(roomId)).sid,
					meetingStartDate: expect.any(Number),
					messageId: replyId,
					channel: 'all',
					sendDate: expect.any(Number),
					text: 'yes, at ten',
					participant: {
						participantIdentity: bob.client.identity,
						participantName: 'Bob',
						type: MeetParticipantType.ANONYMOUS
					},
					replyTo
				});
				expect(JSON.stringify(data)).not.toContain('ready?');
				expect(
					chatWebhooksOf(roomId).filter(({ body }) => (body.data as MeetChatMessage).messageId === replyId)
				).toHaveLength(1);
			});

			it('serves the reply with its replyTo, next to its original, to whoever joins later', async () => {
				const { room, roomId, alice, bob, messageId } = await startConversation();
				const replyTo = { messageId, participantIdentity: alice.client.identity };
				const replyId = await bob.client.sendUntilConfirmed('yes, at ten', { attributes: { replyTo } });

				const carol = await joinMeeting(room, 'Carol');

				const history = await historyOf(roomId, carol.token);
				expect(history.find((message) => message.messageId === replyId)).toMatchObject({
					text: 'yes, at ten',
					replyTo
				});
				expect(history.find((message) => message.messageId === messageId)).not.toHaveProperty('replyTo');
			});

			it('stores the reply of a message that was never stored, and serves it for the quote to read it as not available', async () => {
				const { room, roomId, bob } = await startConversation();
				const replyTo = {
					messageId: chatMessageIdOf('alice-left', randomUUID()),
					participantIdentity: 'alice-left'
				};
				const replyId = await bob.client.sendUntilConfirmed('yes, at ten', { attributes: { replyTo } });

				const carol = await joinMeeting(room, 'Carol');

				const history = await historyOf(roomId, carol.token);
				expect(history.map(({ messageId }) => messageId)).not.toContain(replyTo.messageId);
				expect(history.find((message) => message.messageId === replyId)).toMatchObject({ replyTo });
			});

			it.each([
				[
					'an id of another identity',
					{ messageId: chatMessageIdOf('carol', randomUUID()), participantIdentity: 'alice' }
				],
				['no identity', { messageId: 'original-1' }],
				['a reply that is not an object', 'original-1']
			])(
				'stores a message whose replyTo holds %s without it, and sends its webhook without it',
				async (_, replyTo) => {
					const { roomId, bob } = await startConversation();

					const messageId = await bob.client.sendUntilConfirmed('yes, at ten', { attributes: { replyTo } });

					const data = await webhookOfMessage(roomId, messageId, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED);
					expect(data).toMatchObject({ text: 'yes, at ten' });
					expect(data).not.toHaveProperty('replyTo');
					const document = (await stored(roomId)).find((message) => message.messageId === messageId);
					expect(document).not.toHaveProperty('replyTo');
				}
			);

			it('drops the replyTo of a reply that is deleted, from the webhook, the history and the stored message', async () => {
				const { room, roomId, alice, bob, messageId } = await startConversation();
				const replyTo = { messageId, participantIdentity: alice.client.identity };
				const replyId = await bob.client.sendUntilConfirmed('yes, at ten', { attributes: { replyTo } });
				await webhookOfMessage(roomId, replyId, MeetWebhookEventType.CHAT_MESSAGE_RECEIVED);

				await bob.client.deleteUntilConfirmed(bob.client.identity, replyId);

				const data = await webhookOfMessage(roomId, replyId, MeetWebhookEventType.CHAT_MESSAGE_DELETED);
				expect(data).toMatchObject({ messageId: replyId, text: '' });
				expect(data).not.toHaveProperty('replyTo');
				const document = (await stored(roomId)).find((message) => message.messageId === replyId);
				expect(document).not.toHaveProperty('replyTo');
				const carol = await joinMeeting(room, 'Carol');
				const line = (await historyOf(roomId, carol.token)).find((message) => message.messageId === replyId);
				expect(line).toMatchObject({ text: '', deletedBy: { participantIdentity: bob.client.identity } });
				expect(line).not.toHaveProperty('replyTo');
			});
		});

		describe('moderators chat', () => {
			const MODERATORS = 'moderators';
			const asModerators = { attributes: { channel: MODERATORS } };
			const received = (roomId: string) => chatWebhooksOf(roomId).map(({ body }) => body.data as MeetChatMessage);

			const startModerators = async () => {
				const room = await savingRoom();
				await updateRoomRoles(room.room.roomId, { speaker: { permissions: { chatAdmin: true } } });
				const mia = await joinMeeting(room, 'Mia', { secret: room.moderatorSecret });
				const marcos = await joinMeeting(room, 'Marcos', { secret: room.moderatorSecret });
				const lucia = await joinMeeting(room, 'Lucia');
				const messageId = await mia.client.sendUntilConfirmed('shall we admit them?', asModerators);
				return { room, roomId: room.room.roomId, mia, marcos, lucia, messageId };
			};

			/** Waits for the webhook of a message the server stored after what was refused, so that a refusal that sent one would show. */
			const settled = async (sender: ChatClient, text = 'settled') => {
				await sender.sendUntilConfirmed(text, asModerators);
				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) =>
						body.event === MeetWebhookEventType.CHAT_MESSAGE_RECEIVED &&
						(body.data as MeetChatMessage).text === text,
					1
				);
			};

			it('stores the message of a moderator in the moderators chat and sends its webhook with that channel', async () => {
				const { roomId, messageId } = await startModerators();

				const [message] = await stored(roomId);
				expect(message).toMatchObject({ messageId, channel: MODERATORS, text: 'shall we admit them?' });
				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) => body.event === MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					1
				);
				expect(received(roomId)).toMatchObject([{ messageId, channel: MODERATORS }]);
			});

			it('stores nothing and sends no webhook for what a speaker sends to the moderators chat with a modified client', async () => {
				const { roomId, mia, lucia } = await startModerators();

				const sneaked = await lucia.client.sendUntilConfirmed('sneaked in', asModerators);
				await settled(mia.client);

				expect(lucia.client.confirmed).toContain(sneaked);
				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['shall we admit them?', 'settled']);
				expect(received(roomId).map(({ text }) => text)).toEqual(['shall we admit them?', 'settled']);
			});

			it('confirms without storing a message that names a chat that does not exist, and stores it in none', async () => {
				const { roomId, mia } = await startModerators();

				const unknown = await mia.client.sendUntilConfirmed('to nobody', {
					attributes: { channel: 'speakers' }
				});
				await settled(mia.client);

				expect(mia.client.confirmed).toContain(unknown);
				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['shall we admit them?', 'settled']);
			});

			it('keeps a moderators message as it was when a speaker holding chatAdmin reacts to it and deletes it', async () => {
				const { roomId, mia, lucia, messageId } = await startModerators();
				const sender = mia.client.identity;

				await lucia.client.reactUntilConfirmed(sender, messageId, MeetReaction.THUMBS_UP, {
					channel: MODERATORS
				});
				await lucia.client.deleteUntilConfirmed(sender, messageId, { channel: MODERATORS });
				await settled(mia.client);

				const [message] = await stored(roomId);
				expect(message.text).toBe('shall we admit them?');
				expect(message).not.toHaveProperty('deleteDate');
				expect(message).not.toHaveProperty('reactionEntries');
				expect(webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_DELETED)).toEqual([]);
				expect(webhooksOf(roomId, MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED)).toEqual([]);
			});

			it('answers that a moderators message is missing to a change that names the chat with everyone', async () => {
				const { roomId, mia, marcos, messageId } = await startModerators();
				const sender = mia.client.identity;

				const missing = async (client: ChatClient, change: () => string) => {
					const changeId = change();
					await pollUntil(async () => client.saving!.missing.includes(changeId), {
						errorMessage: 'The server did not answer that the message is not in that chat'
					});
				};

				await missing(marcos.client, () => marcos.client.react(sender, messageId, MeetReaction.THUMBS_UP));
				await missing(mia.client, () => mia.client.edit(messageId, 'edited'));
				await missing(mia.client, () => mia.client.delete(sender, messageId));
				const [message] = await stored(roomId);
				expect(message.text).toBe('shall we admit them?');
			});

			it('stores the first message a speaker sends to the moderators chat after being promoted, and sends its webhook', async () => {
				const { roomId, mia, lucia } = await startModerators();
				await lucia.client.sendUntilConfirmed('hello everyone');

				const promotion = await updateParticipant(
					roomId,
					lucia.client.identity,
					MeetParticipantModerationAction.UPGRADE,
					mia.token
				);
				expect(promotion.status).toBe(200);
				const thanks = await lucia.client.sendUntilConfirmed('thanks', asModerators);

				const message = (await stored(roomId)).find(({ messageId }) => messageId === thanks);
				expect(message).toMatchObject({ channel: MODERATORS, text: 'thanks' });
				await waitForWebhookCount(
					receivedWebhooks,
					({ body }) => (body.data as MeetChatMessage).messageId === thanks,
					1
				);
			});

			it('stores nothing a demoted moderator sends, though the replica holding their connection did not handle the demotion', async () => {
				const { room, roomId, mia } = await startModerators();
				const holder = await startSaveReplica({ tokenService: signatureOnlyTokens() });
				const token = await generateRoomMemberToken(roomId, {
					secret: room.speakerSecret,
					joinMeeting: true,
					participantName: 'Pablo'
				});
				const pablo = await connectClient(withoutBearer(token), holder);
				const promote = (action: MeetParticipantModerationAction) =>
					updateParticipant(roomId, pablo.identity, action, mia.token);
				expect((await promote(MeetParticipantModerationAction.UPGRADE)).status).toBe(200);
				await pablo.sendUntilConfirmed('first', asModerators);
				expect((await promote(MeetParticipantModerationAction.DOWNGRADE)).status).toBe(200);

				const late = await pablo.sendUntilConfirmed('too late', asModerators);
				await settled(mia.client);

				expect(pablo.confirmed).toContain(late);
				expect((await stored(roomId)).map(({ text }) => text)).toEqual([
					'shall we admit them?',
					'first',
					'settled'
				]);
				expect(received(roomId).map(({ text }) => text)).toEqual(['shall we admit them?', 'first', 'settled']);
			});

			it('sends the four chat webhooks of the moderators chat, once each, with that channel', async () => {
				const { roomId, mia, marcos, messageId } = await startModerators();
				const sender = mia.client.identity;

				await marcos.client.reactUntilConfirmed(sender, messageId, MeetReaction.THUMBS_UP, {
					channel: MODERATORS
				});
				await mia.client.editUntilConfirmed(messageId, 'at eleven', { channel: MODERATORS });
				await mia.client.deleteUntilConfirmed(sender, messageId, { channel: MODERATORS });

				for (const event of [
					MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
					MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED,
					MeetWebhookEventType.CHAT_MESSAGE_UPDATED,
					MeetWebhookEventType.CHAT_MESSAGE_DELETED
				]) {
					await waitForWebhookCount(receivedWebhooks, ({ body }) => body.event === event, 1);
					const sent = webhooksOf(roomId, event);
					expect(sent).toHaveLength(1);
					expect(sent[0].body.data).toMatchObject({ messageId, channel: MODERATORS });
				}
			});
		});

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

		describe('One saving connection per participant on a replica', () => {
			it('closes the first connection with 1008 when a second opens with the same token, and stores through the second', async () => {
				const room = await savingRoom();
				const { client } = await joinMeeting(room, 'Sender');
				const first = client.saving!;

				const second = new SavingConnection(savingReplica(), client.jwt, (messageId) =>
					client.confirmed.push(messageId)
				);
				await second.ready;
				client.saving = second;

				expect(await first.closed).toBe(MeetWebSocketCloseCode.REPLACED);
				expect(second.messages.map(({ type }) => type)).toContain(MeetChatSaveMessageType.READY);
				const messageId = await client.sendUntilConfirmed('hello again');
				expect(await stored(room.room.roomId)).toMatchObject([{ messageId, text: 'hello again' }]);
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

		describe('Saving is invisible in the meeting', () => {
			it('Nothing joins the meeting to save it: LiveKit lists the participant who sent a message, and only them', async () => {
				const room = await savingRoom();
				const { roomId } = room.room;
				const { client } = await joinMeeting(room, 'Alice');

				await client.sendUntilConfirmed('hello');

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['hello']);
				expect((await livekitService.listRoomParticipants(roomId)).map(({ identity }) => identity)).toEqual([
					client.identity
				]);
			});

			it('is not listed, counted or announced, holds no place and leaves the meeting to end as it would', async () => {
				const room = await savingRoom({ maxParticipants: 2 });
				const { roomId } = room.room;
				const { client: ana } = await joinMeeting(room, 'Ana');
				await ana.sendUntilConfirmed('hello');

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
				await client.sendUntilConfirmed('hello');
				await client.disconnect();
				await pollUntil(async () => !(await livekitService.roomHasParticipants(roomId)), {
					errorMessage: 'The participant did not leave'
				});

				expectMeetError(await startRecording(roomId), errorRoomHasNoParticipants(roomId));
				expectMeetError(await startBroadcasts(roomId), errorBroadcastRoomHasNoParticipants(roomId));
			});
		});
	});

	/**
	 * Meetings made straight in LiveKit, under names of no Meet room: the deployment of the stack ignores their
	 * webhooks, so the replicas below, which this process plays, are the only ones that act on them. They hold
	 * saving connections and check a token by its signature only, since no room of Meet stands behind it.
	 */
	const useRawMeeting = () => {
		let holding: ChatSaveReplica | undefined;

		beforeEach(() => {
			holding = undefined;
		});

		const startSaving = async (roomId: string, save?: ChatMessageRepository['save'], limiter?: ChatSaveLimiter) => {
			holding = await startSaveReplica({ save, tokenService: signatureOnlyTokens(), limiter });
		};

		const startMeeting = async (chat = { enabled: true, persist: true }, { e2ee = false } = {}) => {
			const roomId = `${LIVEKIT_ROOM_PREFIX}${randomUUID().slice(0, 8)}`;
			const metadata = JSON.stringify({
				createdBy: MEET_ENV.NAME_ID,
				startDate: MEETING_START,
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
			return connectClient(await token.toJwt(), holding);
		};

		const sendAndWait = (client: ChatClient, text: string, options = {}) =>
			client.sendUntilConfirmed(text, options);

		return { startSaving, startMeeting, joinAs, sendAndWait };
	};

	describe('in a meeting the test runs the replicas of', () => {
		const { startSaving, startMeeting, joinAs, sendAndWait } = useRawMeeting();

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
				participant: { participantIdentity: 'ana', participantName: '$$ROOT' },
				meetingId: (await livekitService.getRoom(roomId)).sid,
				meetingStartDate: MEETING_START
			});
			expect(messages[0].sendDate).toBe(first.sendDate);
		});

		it('stores no message with the id of another participant, and sends the webhook of the original only', async () => {
			const roomId = await startMeeting();
			let storageDown = true;
			const attempts: string[] = [];
			await startSaving(roomId, async (message) => {
				attempts.push(message.text);

				if (storageDown) throw new Error('MongoDB is down');

				return chatMessageRepository.save(message);
			});
			const chatWebhook = jest.spyOn(container.get(WebhookDispatcherService), 'sendChatMessageReceivedWebhooks');
			const alice = await joinAs(roomId, 'alice', 'Alice');
			const mallory = await joinAs(roomId, 'mallory', 'Mallory');
			const messageId = alice.newMessageId();

			await pollUntil(
				async () => {
					await alice.send('hello', { messageId });
					await mallory.send('fake', { messageId });
					await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
					return attempts.includes('hello');
				},
				{ errorMessage: 'The server did not try to store it' }
			);

			storageDown = false;
			await mallory.send('fake', { messageId });
			await sendAndWait(alice, 'hello', { messageId });
			await sendAndWait(mallory, 'sentinel');

			expect(attempts).not.toContain('fake');
			expect(mallory.confirmed).not.toContain(messageId);
			const messages = await stored(roomId);
			expect(messages.map(({ text, participant }) => [text, participant.participantIdentity])).toEqual([
				['hello', 'alice'],
				['sentinel', 'mallory']
			]);
			expect(
				chatWebhook.mock.calls.flatMap(([sent]) => sent).filter(({ roomId: id }) => id === roomId)
			).toMatchObject([{ messageId, text: 'hello' }, { text: 'sentinel' }]);
		});

		it('stores a message under the participant whose token opened the saving connection, whoever the client claims to be', async () => {
			const roomId = await startMeeting();
			await startSaving(roomId);
			await joinAs(roomId, 'alice', 'Alice');
			const mallory = await joinAs(roomId, 'mallory', 'Mallory');

			await sendAndWait(mallory, 'I am alice', {
				attributes: { sender: 'alice', identity: 'alice', 'lk.sender_identity': 'alice' }
			});

			expect((await stored(roomId)).map(({ participant }) => participant.participantIdentity)).toEqual([
				'mallory'
			]);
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

		it('drops a message whose id is not its sender id, unconfirmed', async () => {
			const roomId = await startMeeting();
			await startSaving(roomId);
			const sender = await joinAs(roomId, 'ana');
			const uuidAlone = randomUUID();

			await sendAndWait(sender, 'first');

			await sender.send('not an id', { messageId: 'message-1' });
			await sender.send('no sender', { messageId: uuidAlone });
			await sendAndWait(sender, 'last');

			expect((await stored(roomId)).map(({ text }) => text)).toEqual(['first', 'last']);
			expect(sender.confirmed).not.toContain('message-1');
			expect(sender.confirmed).not.toContain(uuidAlone);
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

			const messageId = sender.newMessageId();
			await pollUntil(
				async () => {
					await sender.send('still here', { messageId });
					await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
					return attempts.includes(messageId);
				},
				{ errorMessage: 'The server did not try to store it' }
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
				messageId = client.newMessageId()
			) => {
				const refusedBefore = limiter.refused;
				await client.send(text, { messageId });
				await pollUntil(async () => client.confirmed.includes(messageId) || limiter.refused > refusedBefore, {
					errorMessage: `'${text}' was neither stored nor refused`
				});
				return client.confirmed.includes(messageId);
			};

			it('stores at most 20 of 100 messages asked at once, with a webhook for those only, and stores what another sender sends', async () => {
				const { limiter, roomId, mallory, alice } = await startFlooded();

				for (const text of texts('flood', 100)) await mallory.send(text);
				await askedToSave(limiter, 100);
				await sendAndWait(alice, 'hello');
				await pollUntil(async () => mallory.confirmed.length > 0, { errorMessage: 'Nothing was stored' });
				await pollUntil(async () => webhooksOfRoom(roomId).length === (await stored(roomId)).length, {
					errorMessage: 'The webhooks sent are not those of the messages stored'
				});

				const messages = await stored(roomId);
				const ofMallory = messages.filter(({ participant }) => participant.participantIdentity === 'mallory');
				expect(ofMallory.length).toBeGreaterThan(0);
				expect(ofMallory.length).toBeLessThanOrEqual(BURST);
				expect(messages.filter(({ participant }) => participant.participantIdentity === 'alice')).toHaveLength(
					1
				);
				expect(mallory.confirmed.length).toBeLessThanOrEqual(BURST);
				expect(webhooksOfRoom(roomId)).toHaveLength(messages.length);
			});

			it('keeps the sender in the meeting with chatWrite', async () => {
				const { limiter, roomId, mallory } = await startFlooded();

				for (const text of texts('flood', 100)) await mallory.send(text);
				await askedToSave(limiter, 100);

				const participant = await livekitService.findParticipant(roomId, 'mallory');
				expect(JSON.parse(participant!.metadata).permissions.chatWrite).toBe(true);
				expect(limiter.refused).toBe(100 - BURST);
			});

			it('refills with time: a burst spent, 2 seconds later 20 more store 10', async () => {
				const { limiter, roomId, mallory } = await startFlooded();

				for (const text of texts('first', BURST)) {
					expect(await sendUntilDecided(mallory, limiter, text)).toBe(true);
				}

				limiter.time += 2000;
				const decisions = [];

				for (const text of texts('second', BURST)) {
					decisions.push(await sendUntilDecided(mallory, limiter, text));
				}

				expect(decisions.filter(Boolean)).toHaveLength(10);
				expect(await stored(roomId)).toHaveLength(BURST + 10);
				expect(limiter.refused).toBe(BURST - 10);
			});

			it('counts a message sent again, and stores the next one once its sender sends it again within the limit', async () => {
				const { limiter, roomId, mallory } = await startFlooded();
				const messageId = mallory.newMessageId();
				const anotherId = mallory.newMessageId();

				for (let sent = 0; sent < 100; sent++) {
					await mallory.send('same', { messageId });
				}

				await askedToSave(limiter, 100);
				await mallory.send('another', { messageId: anotherId });
				await askedToSave(limiter, 101);
				await mallory.waitUntilConfirmed(messageId);

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['same']);
				expect(mallory.confirmed).not.toContain(anotherId);

				limiter.time += 1000;
				await sendAndWait(mallory, 'another', { messageId: anotherId });

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(['same', 'another']);
			});

			it('stores 30 messages sent one after another, each once and in order, the ones over the limit once they are sent again', async () => {
				const { limiter, roomId, mallory } = await startFlooded();
				const sent = texts('message', 30);

				for (const text of sent) {
					const messageId = mallory.newMessageId();

					while (!(await sendUntilDecided(mallory, limiter, text, messageId))) {
						limiter.time += 1000;
					}
				}

				expect((await stored(roomId)).map(({ text }) => text)).toEqual(sent);
				expect(webhooksOfRoom(roomId)).toHaveLength(30);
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
								.filter(({ participant }) => participant.participantIdentity === `sender-${index}`)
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

		const newReplica = () => startSaveReplica({ tokenService: signatureOnlyTokens() });

		it.each([
			['does not save its chat', [{ enabled: true, persist: false }, {}]],
			['is encrypted', [{ enabled: true, persist: true }, { e2ee: true }]]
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

		const THUMBS_UP = MeetReaction.THUMBS_UP;

		const startConversation = async (limiter?: ChatSaveLimiter) => {
			const roomId = await startMeeting();
			await startSaving(roomId, undefined, limiter);
			const alice = await joinAs(roomId, 'alice', 'Alice');
			const bob = await joinAs(roomId, 'bob', 'Bob');
			const messageId = await sendAndWait(alice, 'ready?');
			return { roomId, alice, bob, messageId };
		};

		const answeredMissing = (client: ChatClient, changeId: string) =>
			pollUntil(async () => client.saving!.missing.includes(changeId), {
				errorMessage: 'The server did not answer that the message is not stored'
			});

		describe('reactions', () => {
			const entriesOf = async (roomId: string, messageId: string) =>
				(await stored(roomId)).find((message) => message.messageId === messageId)?.reactionEntries;

			it('stores what two participants react at once through connections on different replicas, all of it', async () => {
				const roomId = await startMeeting();
				const [a, b] = [await newReplica(), await newReplica()];
				const alice = await joinAs(roomId, 'alice');
				const bob = await joinAs(roomId, 'bob');
				await alice.openSaving(a);
				await bob.openSaving(b);
				const messageId = await alice.sendUntilConfirmed('ready?');
				const kinds = Object.values(MeetReaction);

				await Promise.all(
					[alice, bob].map(async (reactor) => {
						for (const reaction of kinds) await reactor.reactUntilConfirmed('alice', messageId, reaction);
					})
				);

				const entries = (await entriesOf(roomId, messageId))!;
				expect(entries).toHaveLength(2 * kinds.length);
				expect(
					new Set(entries.map(({ reaction, participantIdentity }) => `${reaction}/${participantIdentity}`))
						.size
				).toBe(2 * kinds.length);
			});

			it('keeps the change unconfirmed while storage is down, and stores it once its client sends it again', async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				const update = jest
					.spyOn(chatMessageRepository, 'updateReaction')
					.mockRejectedValue(new Error('MongoDB is down'));
				const changeId = randomUUID();

				try {
					await pollUntil(
						async () => {
							bob.react('alice', messageId, THUMBS_UP, { changeId });
							await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
							return update.mock.calls.length > 0;
						},
						{ errorMessage: 'The server did not try to store it' }
					);
					expect(bob.confirmed).not.toContain(changeId);
				} finally {
					update.mockRestore();
				}

				await bob.reactUntilConfirmed('alice', messageId, THUMBS_UP, { changeId });

				expect(await entriesOf(roomId, messageId)).toEqual([
					{ reaction: 'thumbs_up', participantIdentity: 'bob', participantName: 'Bob' }
				]);
				expect(alice.confirmed).toContain(messageId);
			});

			describe('to a message not stored yet', () => {
				it('is neither stored nor confirmed, and is stored once the message is, when its client sends it again', async () => {
					const roomId = await startMeeting();
					await startSaving(roomId);
					const alice = await joinAs(roomId, 'alice', 'Alice');
					const bob = await joinAs(roomId, 'bob', 'Bob');
					const messageId = alice.newMessageId();

					const changeId = bob.react('alice', messageId, THUMBS_UP);
					await answeredMissing(bob, changeId);
					expect(bob.confirmed).not.toContain(changeId);
					expect(await stored(roomId)).toEqual([]);

					await alice.sendUntilConfirmed('pending', { messageId });
					await bob.reactUntilConfirmed('alice', messageId, THUMBS_UP, { changeId });

					expect(await entriesOf(roomId, messageId)).toEqual([
						{ reaction: 'thumbs_up', participantIdentity: 'bob', participantName: 'Bob' }
					]);
				});

				it('does not hold back the messages of its sender', async () => {
					const roomId = await startMeeting();
					await startSaving(roomId);
					const bob = await joinAs(roomId, 'bob', 'Bob');

					const changeId = bob.react('alice', randomUUID(), THUMBS_UP);
					await answeredMissing(bob, changeId);
					await sendAndWait(bob, 'hello');

					expect((await stored(roomId)).map(({ text }) => text)).toEqual(['hello']);
				});

				it('stores nothing, however many times it is sent, when the message is never stored', async () => {
					const roomId = await startMeeting();
					await startSaving(roomId);
					const bob = await joinAs(roomId, 'bob', 'Bob');
					const messageId = randomUUID();
					const changeId = randomUUID();

					for (let attempt = 0; attempt < 3; attempt++) {
						bob.react('alice', messageId, THUMBS_UP, { changeId });
						await pollUntil(async () => bob.saving!.missing.length > attempt, {
							errorMessage: 'The server did not answer that the message is not stored'
						});
					}
					await bob.disconnect();

					expect(bob.saving!.missing).toEqual([changeId, changeId, changeId]);
					expect(await stored(roomId)).toEqual([]);
				});
			});

			it('stores no reaction asked over the limit, which spends the same tokens as a message, until it is sent again within it', async () => {
				const limiter = new TestChatSaveLimiter();
				const { roomId, messageId } = await startConversation(limiter);
				const mallory = await joinAs(roomId, 'mallory', 'Mallory');
				const asked = limiter.asked;

				for (let sent = 0; sent < 100; sent++) await mallory.send(`flood ${sent}`);
				await pollUntil(async () => limiter.asked >= asked + 100, {
					errorMessage: 'The server was not asked to save the flood'
				});
				const changeId = mallory.react('alice', messageId, THUMBS_UP);
				await pollUntil(async () => limiter.asked >= asked + 101, {
					errorMessage: 'The server was not asked to save the reaction'
				});

				expect(mallory.confirmed).not.toContain(changeId);
				expect(await entriesOf(roomId, messageId)).toBeUndefined();

				limiter.time += 1000;
				await mallory.reactUntilConfirmed('alice', messageId, THUMBS_UP, { changeId });

				expect(await entriesOf(roomId, messageId)).toEqual([
					{ reaction: 'thumbs_up', participantIdentity: 'mallory', participantName: 'Mallory' }
				]);
			});
		});

		describe('edits', () => {
			const textsOf = async (roomId: string) => (await stored(roomId)).map(({ text }) => text);

			it('stores the edits of a participant in order once the server can store again, the first one sent again', async () => {
				const { roomId, alice, messageId } = await startConversation();
				const update = jest
					.spyOn(chatMessageRepository, 'updateContent')
					.mockRejectedValue(new Error('MongoDB is down'));
				const first = randomUUID();

				try {
					await pollUntil(
						async () => {
							alice.edit(messageId, 'two', { changeId: first });
							await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
							return update.mock.calls.length > 0;
						},
						{ errorMessage: 'The server did not try to store it' }
					);
					expect(alice.confirmed).not.toContain(first);
				} finally {
					update.mockRestore();
				}

				await alice.editUntilConfirmed(messageId, 'two', { changeId: first });
				await alice.editUntilConfirmed(messageId, 'three');

				expect(await textsOf(roomId)).toEqual(['three']);
			});

			it('answers an edit of a message that is not stored yet that it is missing, and stores it once the message is stored and the edit is sent again', async () => {
				const roomId = await startMeeting();
				const storage = { down: true };
				const attempts: string[] = [];
				await startSaving(roomId, async (message) => {
					attempts.push(message.messageId);

					if (storage.down) throw new Error('MongoDB is down');

					await chatMessageRepository.save(message);
				});
				const alice = await joinAs(roomId, 'alice', 'Alice');
				const messageId = alice.newMessageId();

				await pollUntil(
					async () => {
						await alice.send('see you at 5', { messageId });
						await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
						return attempts.includes(messageId);
					},
					{ errorMessage: 'The server did not try to store it' }
				);
				const changeId = alice.edit(messageId, 'see you at 6');
				await answeredMissing(alice, changeId);
				expect(alice.confirmed).not.toContain(changeId);
				expect(await stored(roomId)).toEqual([]);

				storage.down = false;
				await sendAndWait(alice, 'see you at 5', { messageId });
				await alice.editUntilConfirmed(messageId, 'see you at 6', { changeId });

				expect(await textsOf(roomId)).toEqual(['see you at 6']);
				expect((await stored(roomId))[0].editDate).toBeDefined();
			});

			it('stores no edit asked over the limit, which spends the same tokens as a message, until it is sent again within it', async () => {
				const limiter = new TestChatSaveLimiter();
				const { roomId } = await startConversation(limiter);
				const mallory = await joinAs(roomId, 'mallory', 'Mallory');
				const own = await sendAndWait(mallory, 'mine');
				const asked = limiter.asked;

				for (let sent = 0; sent < 100; sent++) await mallory.send(`flood ${sent}`);
				await pollUntil(async () => limiter.asked >= asked + 100, {
					errorMessage: 'The server was not asked to save the flood'
				});
				const changeId = mallory.edit(own, 'edited');
				await pollUntil(async () => limiter.asked >= asked + 101, {
					errorMessage: 'The server was not asked to save the edit'
				});

				expect(mallory.confirmed).not.toContain(changeId);
				expect(await textsOf(roomId)).toContain('mine');

				limiter.time += 1000;
				await mallory.editUntilConfirmed(own, 'edited', { changeId });

				expect(await textsOf(roomId)).not.toContain('mine');
				expect(await textsOf(roomId)).toContain('edited');
			});

			it('stores what a participant edits while another reacts to the same messages, through connections on different replicas, all of it', async () => {
				const roomId = await startMeeting();
				const [a, b] = [await newReplica(), await newReplica()];
				const alice = await joinAs(roomId, 'alice', 'Alice');
				const bob = await joinAs(roomId, 'bob', 'Bob');
				await alice.openSaving(a);
				await bob.openSaving(b);

				for (let round = 0; round < 10; round++) {
					const messageId = await alice.sendUntilConfirmed(`before ${round}`);

					await Promise.all([
						alice.editUntilConfirmed(messageId, `after ${round}`),
						bob.reactUntilConfirmed('alice', messageId, THUMBS_UP)
					]);
				}

				const messages = await stored(roomId);
				expect(messages.map(({ text }) => text)).toEqual(Array.from({ length: 10 }, (_, i) => `after ${i}`));
				for (const message of messages) {
					expect(message.editDate).toBeDefined();
					expect(message.reactionEntries).toEqual([
						{ reaction: 'thumbs_up', participantIdentity: 'bob', participantName: 'Bob' }
					]);
				}
			});
		});

		describe('deletions', () => {
			const deletedOf = async (roomId: string) =>
				(await stored(roomId)).filter(({ deleteDate }) => deleteDate !== undefined).map(({ text }) => text);

			it("stores a deletion of another participant's message while the media server lists the participant holding chatAdmin, and none once it lists them without", async () => {
				const { roomId, alice, bob, messageId } = await startConversation();
				const second = await sendAndWait(alice, 'second');
				await bob.deleteUntilConfirmed('alice', messageId);
				expect((await stored(roomId)).map(({ deleteDate }) => deleteDate !== undefined)).toEqual([true, false]);

				const participant = (await livekitService.findParticipant(roomId, 'bob'))!;
				const { permissions: granted, ...metadata } = JSON.parse(participant.metadata);
				await livekitService.updateParticipant(roomId, 'bob', {
					metadata: JSON.stringify({ ...metadata, permissions: { ...granted, chatAdmin: false } })
				});
				await bob.deleteUntilConfirmed('alice', second);

				expect((await stored(roomId)).map(({ deleteDate }) => deleteDate !== undefined)).toEqual([true, false]);
			});

			it.each([
				['its author', 'alice'],
				['a moderator', 'bob']
			])(
				'answers a deletion by %s of a message not stored yet that it is missing, and stores it once the message is stored and the deletion is sent again',
				async (_, deleter) => {
					const roomId = await startMeeting();
					const storage = { down: true };
					const attempts: string[] = [];
					await startSaving(roomId, async (message) => {
						attempts.push(message.messageId);

						if (storage.down) throw new Error('MongoDB is down');

						await chatMessageRepository.save(message);
					});
					const alice = await joinAs(roomId, 'alice', 'Alice');
					const bob = await joinAs(roomId, 'bob', 'Bob');
					const client = deleter === 'alice' ? alice : bob;
					const messageId = alice.newMessageId();

					await pollUntil(
						async () => {
							await alice.send('spam', { messageId });
							await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
							return attempts.includes(messageId);
						},
						{ errorMessage: 'The server did not try to store it' }
					);
					const changeId = client.delete('alice', messageId);
					await answeredMissing(client, changeId);
					expect(client.confirmed).not.toContain(changeId);
					expect(await stored(roomId)).toEqual([]);

					storage.down = false;
					await sendAndWait(alice, 'spam', { messageId });
					await client.deleteUntilConfirmed('alice', messageId, { changeId });

					expect(await deletedOf(roomId)).toEqual(['']);
				}
			);

			it('stores no deletion asked over the limit, which spends the same tokens as a message, until it is sent again within it', async () => {
				const limiter = new TestChatSaveLimiter();
				const { roomId } = await startConversation(limiter);
				const mallory = await joinAs(roomId, 'mallory', 'Mallory');
				const own = await sendAndWait(mallory, 'mine');
				const asked = limiter.asked;

				for (let sent = 0; sent < 100; sent++) await mallory.send(`flood ${sent}`);
				await pollUntil(async () => limiter.asked >= asked + 100, {
					errorMessage: 'The server was not asked to save the flood'
				});
				const changeId = mallory.delete('mallory', own);
				await pollUntil(async () => limiter.asked >= asked + 101, {
					errorMessage: 'The server was not asked to save the deletion'
				});

				expect(mallory.confirmed).not.toContain(changeId);
				expect(await deletedOf(roomId)).toEqual([]);

				limiter.time += 1000;
				await mallory.deleteUntilConfirmed('mallory', own, { changeId });

				expect(await deletedOf(roomId)).toEqual(['']);
			});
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

				expect(
					(await stored(roomId)).map(({ text, participant }) => [text, participant.participantIdentity])
				).toEqual([
					['one', 'alice'],
					['two', 'bob']
				]);
			});

			it('stores the date each sender stamped, whichever replica stores the message', async () => {
				const roomId = await startMeeting();
				const [a, b] = [await newReplica(), await newReplica()];
				const alice = await joinAs(roomId, 'alice');
				const bob = await joinAs(roomId, 'bob');
				await alice.openSaving(a);
				await bob.openSaving(b);
				const now = Date.now();
				await alice.sendUntilConfirmed('one', { attributes: { sendDate: now - 5000 } });
				await bob.sendUntilConfirmed('two', { attributes: { sendDate: now - 4000 } });

				expect((await stored(roomId)).map(({ text, sendDate }) => [text, sendDate])).toEqual([
					['one', now - 5000],
					['two', now - 4000]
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
					connections.forEach((connection) => connection.save(mallory.newMessageId(), `message ${sent}`));
					await pollUntil(async () => confirmations.every((confirmed) => confirmed === sent), {
						errorMessage: `Message ${sent} was not stored on both replicas`
					});
				}

				connections.forEach((connection) => {
					for (let sent = 0; sent < 10; sent++) connection.save(mallory.newMessageId(), `over ${sent}`);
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
});
