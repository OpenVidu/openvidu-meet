import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage, MeetRoomConfigOptions } from '@openvidu-meet/typings';
import {
	chatMessageIdOf,
	MeetChatHistory,
	MeetParticipantType,
	MeetReaction,
	MeetWebhookEventType
} from '@openvidu-meet/typings';
import type { Express } from 'express';
import { jwtDecode } from 'jwt-decode';
import type { ClaimGrants } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { errorRoomNotFound } from '../../../../src/models/error.model.js';
import { MeetChatMessageModel } from '../../../../src/models/mongoose-schemas/chat-message.schema.js';
import type { ChatMessageToSave } from '../../../../src/repositories/chat-message.repository.js';
import { ChatMessageRepository } from '../../../../src/repositories/chat-message.repository.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { expectMeetError } from '../../../helpers/assertion-helpers.js';
import { ChatClient } from '../../../helpers/chat-client.js';
import { ChatSaveReplica } from '../../../helpers/chat-save-replica.js';
import { disconnectFakeParticipants, joinFakeParticipant } from '../../../helpers/livekit-cli-helpers.js';
import {
	createWebhook,
	deleteAllRooms,
	deleteAllWebhooks,
	generateRoomMemberToken,
	getFullPath,
	listChatMessages,
	loginRootAdmin,
	startTestServer
} from '../../../helpers/request-helpers.js';
import { setupSingleRoom, startWebhookServer, stopWebhookServer } from '../../../helpers/test-scenarios.js';
import {
	ReceivedWebhook,
	waitForMeetingToStart,
	waitForWebhookCount,
	waitForWebhookEvent
} from '../../../helpers/wait-helpers.js';
import type { RoomData } from '../../../interfaces/scenarios.js';

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(500, 'x')]);
const SYSTEM_DELETE_TOPIC = 'chat.all.systemDelete';

const alice = { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER };
const moderator = { participantIdentity: 'mia', participantName: 'Mia', type: MeetParticipantType.USER };

describe('Room chat messages API Tests', () => {
	let app: Express;
	let repository: ChatMessageRepository;
	let livekitService: LiveKitService;
	const receivedWebhooks: ReceivedWebhook[] = [];

	const apiKey = { [INTERNAL_CONFIG.API_KEY_HEADER]: MEET_ENV.INITIAL_API_KEY };

	const messagesPath = (roomId: string) =>
		getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/chat/messages`);

	const getHistory = (roomId: string, query: object = {}, headers: Record<string, string> = apiKey) =>
		request(app).get(messagesPath(roomId)).set(headers).query(query);

	const deleteMessage = (roomId: string, messageId: string, headers: Record<string, string> = apiKey) =>
		request(app)
			.delete(`${messagesPath(roomId)}/${encodeURIComponent(messageId)}`)
			.set(headers);

	const roomWithChat = (config: Partial<NonNullable<MeetRoomConfigOptions['chat']>> = {}) =>
		setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: true, ...config } });

	const save = async (roomId: string, message: Partial<ChatMessageToSave> = {}) => {
		const stored = await repository.save({
			roomId,
			meetingId: 'RM_1',
			messageId: chatMessageIdOf(alice.participantIdentity, randomUUID()),
			channel: 'all',
			meetingStartDate: Date.now(),
			text: 'spam',
			sender: alice,
			...message
		});
		return stored!;
	};

	const textsOf = (messages: MeetChatMessage[]) => messages.map(({ text }) => text);

	/** Joins the meeting of the room through a join token, so the token acts as that participant. */
	const joinMeeting = async (room: RoomData, participantName: string) => {
		const { roomId } = room.room;
		const token = await generateRoomMemberToken(roomId, {
			secret: room.speakerSecret,
			joinMeeting: true,
			participantName
		});
		const { sub, metadata } = jwtDecode<ClaimGrants>(token.replace(/^Bearer\s+/i, ''));
		await joinFakeParticipant(roomId, sub!, metadata);
		await waitForMeetingToStart(roomId);
		return { token, identity: sub!, meetingId: (await livekitService.getRoom(roomId)).sid };
	};

	const deletedWebhooksOf = (messageId: string) =>
		receivedWebhooks.filter(
			({ body }) =>
				body.event === MeetWebhookEventType.CHAT_MESSAGE_DELETED &&
				(body.data as MeetChatMessage).messageId === messageId
		);

	const spyOnSignals = () => {
		const sendData = jest.spyOn(livekitService, 'sendData');
		return () => sendData.mock.calls.filter(([, , options]) => options?.topic === SYSTEM_DELETE_TOPIC);
	};

	beforeAll(async () => {
		app = await startTestServer();
		repository = container.get(ChatMessageRepository);
		livekitService = container.get(LiveKitService);

		const webhookUrl = await startWebhookServer((req) => {
			receivedWebhooks.push({ headers: req.headers, body: req.body, rawBody: req.rawBody });
		});
		await deleteAllWebhooks();
		await createWebhook({ url: webhookUrl });
	});

	beforeEach(() => {
		receivedWebhooks.length = 0;
	});

	afterEach(async () => {
		jest.restoreAllMocks();
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await MeetChatMessageModel.deleteMany({ roomId: /^TEST_ROOM/i });
	});

	afterAll(async () => {
		await deleteAllWebhooks();
		await stopWebhookServer();
	});

	describe('Chat history through the REST API', () => {
		it('should answer the messages of both chats and every meeting, newest first, in pages of 10, whatever the history of the participants', async () => {
			const { room } = await roomWithChat({ history: MeetChatHistory.NONE });

			for (let index = 1; index <= 15; index++) {
				await save(room.roomId, {
					meetingId: index <= 7 ? 'RM_1' : 'RM_2',
					channel: index % 5 === 0 ? 'moderators' : 'all',
					text: `message ${index}`
				});
			}

			const first = await getHistory(room.roomId);
			const second = await getHistory(room.roomId, { nextPageToken: first.body.pagination.nextPageToken });

			const newestFirst = Array.from({ length: 15 }, (_, index) => `message ${15 - index}`);
			expect(first.status).toBe(200);
			expect(textsOf(first.body.messages)).toEqual(newestFirst.slice(0, 10));
			expect(first.body.pagination).toMatchObject({ isTruncated: true, maxItems: 10 });
			expect(second.status).toBe(200);
			expect(textsOf(second.body.messages)).toEqual(newestFirst.slice(10));
			expect(second.body.pagination).toEqual({ isTruncated: false, maxItems: 10 });
		});

		it('should answer only the messages of one chat of one meeting', async () => {
			const { room } = await roomWithChat();

			for (const meetingId of ['RM_1', 'RM_2']) {
				await save(room.roomId, { meetingId, text: `all ${meetingId}` });
				await save(room.roomId, { meetingId, channel: 'moderators', text: `moderators ${meetingId}` });
			}

			const response = await getHistory(room.roomId, { channel: 'moderators', meetingId: 'RM_1' });

			expect(response.status).toBe(200);
			expect(textsOf(response.body.messages)).toEqual(['moderators RM_1']);
		});

		it('should list a deleted message in its place, emptied, with who deleted it', async () => {
			const { room } = await roomWithChat();
			await save(room.roomId, { text: 'before' });
			const { messageId } = await save(room.roomId, {
				files: [{ fileId: randomUUID(), name: 'plan.pdf', mimeType: 'application/pdf', size: PDF.length }]
			});
			await save(room.roomId, { text: 'after' });
			const ref = { roomId: room.roomId, sender: alice.participantIdentity, messageId, channel: 'all' as const };
			await repository.updateReaction(ref, { reaction: MeetReaction.THUMBS_UP, ...moderator }, false);
			await repository.markDeleted(ref, moderator);

			const response = await getHistory(room.roomId);

			expect(textsOf(response.body.messages)).toEqual(['after', '', 'before']);
			const deleted = response.body.messages[1];
			expect(deleted).toMatchObject({ messageId, deleteDate: expect.any(Number), deletedBy: moderator });
			expect(deleted).not.toHaveProperty('reactions');
			expect(deleted).not.toHaveProperty('files');
		});

		it.each([
			['its config turns persist off', { chat: { enabled: true, persist: false } }],
			['it is end-to-end encrypted', { chat: { enabled: true, persist: true }, e2ee: { enabled: true } }]
		])('should answer no message for a room that does not save its chat because %s', async (_, config) => {
			const { room } = await setupSingleRoom(false, 'TEST_ROOM', config);
			await save(room.roomId);

			const response = await getHistory(room.roomId);

			expect(response.status).toBe(200);
			expect(response.body).toEqual({ messages: [], pagination: { isTruncated: false, maxItems: 10 } });
		});

		it('should answer 404 for a room that does not exist', async () => {
			const response = await getHistory('unknown-room');

			expectMeetError(response, errorRoomNotFound('unknown-room'));
		});

		it('should answer 401 to a room member token, an access token and no credential', async () => {
			const { room, speakerToken } = await roomWithChat();
			const { accessToken } = await loginRootAdmin();

			for (const headers of <Record<string, string>[]>[
				{ [INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER]: speakerToken },
				{ [INTERNAL_CONFIG.ACCESS_TOKEN_HEADER]: accessToken },
				{}
			]) {
				expect((await getHistory(room.roomId, {}, headers)).status).toBe(401);
			}
		});

		it.each([{ maxItems: 0 }, { channel: 'speakers' }])('should answer 422 to %p', async (query) => {
			const { room } = await roomWithChat();

			const response = await getHistory(room.roomId, query);

			expect(response.status).toBe(422);
		});

		it('should answer 400 to a page token it did not give', async () => {
			const { room } = await roomWithChat();

			const response = await getHistory(room.roomId, { nextPageToken: 'not-a-token' });

			expect(response.status).toBe(400);
		});
	});

	describe('Deleting a message through the REST API', () => {
		it('should delete a message during the meeting, send one webhook and tell the readers at once', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const { meetingId } = await joinMeeting(room, 'Reader');
			const { messageId, sendDate } = await save(roomId, { meetingId });
			const signals = spyOnSignals();

			const response = await deleteMessage(roomId, messageId);

			expect(response.status).toBe(200);
			expect(response.body).toMatchObject({ messageId, meetingId, sendDate, text: '', sender: alice });
			expect(response.body.deletedBy).toEqual({ type: 'system' });
			expect(Math.abs(response.body.deleteDate - Date.now())).toBeLessThan(60_000);
			await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_DELETED, { roomId });
			expect(deletedWebhooksOf(messageId).map(({ body }) => body.data)).toEqual([response.body]);
			expect(signals().map(([, payload]) => payload)).toEqual([response.body]);
		});

		it('should delete a message of an ended meeting, which the history of a later meeting shows deleted', async () => {
			const room = await roomWithChat({ history: MeetChatHistory.ALL_MEETINGS });
			const { roomId } = room.room;
			const { messageId } = await save(roomId, { meetingId: 'RM_ended' });

			const response = await deleteMessage(roomId, messageId);
			const reader = await joinMeeting(room, 'Reader');
			const history = await listChatMessages(roomId, reader.token);

			expect(response.status).toBe(200);
			expect(history.body.items).toMatchObject([{ messageId, text: '', deletedBy: { type: 'system' } }]);
		});

		it('should delete a system message, whose messageId names no sender', async () => {
			const { room } = await roomWithChat();
			const { messageId } = await save(room.roomId, { messageId: randomUUID(), sender: { type: 'system' } });

			const response = await deleteMessage(room.roomId, messageId);

			expect(response.status).toBe(200);
			expect(response.body).toMatchObject({ messageId, text: '', deletedBy: { type: 'system' } });
		});

		it('should answer a message already deleted as it is, without a second webhook', async () => {
			const { room } = await roomWithChat();
			const { messageId } = await save(room.roomId);
			const other = await save(room.roomId);
			const first = await deleteMessage(room.roomId, messageId);

			const second = await deleteMessage(room.roomId, messageId);
			await deleteMessage(room.roomId, other.messageId);

			expect(second.status).toBe(200);
			expect(second.body).toEqual(first.body);
			await waitForWebhookCount(receivedWebhooks, () => deletedWebhooksOf(other.messageId).length > 0, 1);
			expect(deletedWebhooksOf(messageId)).toHaveLength(1);
		});

		it.each([
			['a room that does not save its chat', false],
			['a room that stores no message with that messageId', true]
		])('should answer 404 and tell nobody for %s', async (_, persist) => {
			const room = await roomWithChat({ persist });
			const { identity } = await joinMeeting(room, 'Reader');
			const signals = spyOnSignals();

			const response = await deleteMessage(room.room.roomId, chatMessageIdOf(identity, randomUUID()));

			expect(response.status).toBe(404);
			expect(signals()).toEqual([]);
		});

		it('should answer 404 for a room that does not exist', async () => {
			const response = await deleteMessage('unknown-room', randomUUID());

			expectMeetError(response, errorRoomNotFound('unknown-room'));
		});

		it.each(['hello', 'alice:hello', `:${randomUUID()}`])(
			'should answer 422 to the messageId %p, which no message has',
			async (messageId) => {
				const { room } = await roomWithChat();

				const response = await deleteMessage(room.roomId, messageId);

				expect(response.status).toBe(422);
			}
		);

		it('should answer 500 and leave the message shown when it cannot be stored as deleted', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const { meetingId } = await joinMeeting(room, 'Reader');
			const { messageId } = await save(roomId, { meetingId });
			const signals = spyOnSignals();
			jest.spyOn(repository, 'markDeleted').mockRejectedValue(new Error('MongoDB is down'));

			const response = await deleteMessage(roomId, messageId);

			expect(response.status).toBe(500);
			expect(signals()).toEqual([]);
			expect((await getHistory(roomId)).body.messages).toMatchObject([{ messageId, text: 'spam' }]);
		});

		it('should answer 401 to a room member token holding chatAdmin and no credential, and delete nothing', async () => {
			const { room, moderatorToken } = await roomWithChat();
			const { messageId } = await save(room.roomId);

			for (const headers of <Record<string, string>[]>[
				{ [INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER]: moderatorToken },
				{}
			]) {
				expect((await deleteMessage(room.roomId, messageId, headers)).status).toBe(401);
			}

			expect((await getHistory(room.roomId)).body.messages).toMatchObject([{ messageId, text: 'spam' }]);
		});

		it('should delete the files of the message, which are no longer served', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const { token, identity, meetingId } = await joinMeeting(room, 'Sender');
			const filesPath = getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/meetings/${roomId}/chat/files`);
			const uploaded = await request(app)
				.post(filesPath)
				.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token)
				.set('X-File-Name', 'plan.pdf')
				.set('Content-Type', 'application/octet-stream')
				.send(PDF)
				.expect(201);
			const messageId = chatMessageIdOf(identity, randomUUID());
			await request(app)
				.post(`${filesPath}/send`)
				.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token)
				.send({ messageId, channel: 'all', fileIds: [uploaded.body.fileId] })
				.expect(200);
			const sender = { participantIdentity: identity, participantName: 'Sender', type: MeetParticipantType.USER };
			await save(roomId, { messageId, meetingId, sender, text: '', files: [uploaded.body] });
			const download = () =>
				request(app)
					.get(
						getFullPath(
							`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/chat/files/${uploaded.body.fileId}`
						)
					)
					.set(apiKey);
			await download().expect(200);

			const response = await deleteMessage(roomId, messageId);

			expect(response.status).toBe(200);
			expect(response.body).not.toHaveProperty('files');
			await download().expect(404);
		});

		it('should delete a message of participants connected through another replica, telling them once', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const firstReplica = await new ChatSaveReplica().start();
			const token = await generateRoomMemberToken(roomId, {
				secret: room.speakerSecret,
				joinMeeting: true,
				participantName: 'Mallory'
			});
			const mallory = await ChatClient.connect(token.replace(/^Bearer\s+/i, ''), firstReplica);

			try {
				const messageId = await mallory.sendUntilConfirmed('spam');
				const signals = spyOnSignals();

				// The request reaches this process, which holds none of the connections of the meeting
				const response = await deleteMessage(roomId, messageId);

				expect(response.status).toBe(200);
				await waitForWebhookEvent(receivedWebhooks, MeetWebhookEventType.CHAT_MESSAGE_DELETED, { roomId });
				expect(deletedWebhooksOf(messageId)).toHaveLength(1);
				expect(signals().map(([, payload]) => payload)).toEqual([response.body]);
			} finally {
				await mallory.disconnect();
				await firstReplica.stop();
			}
		});
	});
});
