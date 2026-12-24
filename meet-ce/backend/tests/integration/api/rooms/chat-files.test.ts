import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatFile, MeetChatFileEntry, MeetChatMessage, MeetRoomConfigOptions } from '@openvidu-meet/typings';
import {
	chatMessageIdOf,
	MEET_FILE_NAME_HEADER,
	MeetChatHistory,
	MeetParticipantType,
	MeetRoomMemberRole,
	MeetUserRole,
	MeetWebhookEventType
} from '@openvidu-meet/typings';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import unzipper from 'unzipper';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import { MeetRoomHelper } from '../../../../src/helpers/room.helper.js';
import { errorFileNotFound, errorFilesZipEmpty, errorRoomNotFound } from '../../../../src/models/error.model.js';
import { MeetChatMessageModel } from '../../../../src/models/mongoose-schemas/chat-message.schema.js';
import type { ChatMessageToSave } from '../../../../src/repositories/chat-message.repository.js';
import { ChatMessageRepository } from '../../../../src/repositories/chat-message.repository.js';
import { FileService } from '../../../../src/services/file.service.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { BlobStorageService } from '../../../../src/services/storage/blob-storage.service.js';
import { expectMeetError } from '../../../helpers/assertion-helpers.js';
import { ChatClient } from '../../../helpers/chat-client.js';
import { ChatSaveReplica } from '../../../helpers/chat-save-replica.js';
import { disconnectFakeParticipants } from '../../../helpers/livekit-cli-helpers.js';
import {
	createRoom,
	createRoomMember,
	createWebhook,
	deleteAllRooms,
	deleteAllUsers,
	deleteAllWebhooks,
	endMeeting,
	generateRoomMemberToken,
	getFullPath,
	listChatFiles,
	startTestServer
} from '../../../helpers/request-helpers.js';
import {
	setupSingleRoom,
	setupTestUsers,
	setupUser,
	startWebhookServer,
	stopWebhookServer
} from '../../../helpers/test-scenarios.js';
import { pollUntil, ReceivedWebhook, waitForWebhookCount } from '../../../helpers/wait-helpers.js';
import type { RoomData } from '../../../interfaces/scenarios.js';

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(500, 'x')]);
/** A PNG header that says 480 x 270, which a preview needs. */
const PNG = Buffer.concat([
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
	Buffer.from('IHDR'),
	Buffer.from([0, 0, 0x01, 0xe0, 0, 0, 0x01, 0x0e]),
	Buffer.alloc(300, 1)
]);
const MARKDOWN = Buffer.from('# Notes\n');
const MEETING_START = 1_500_000_000_000;

const alice = { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER };

const roomsPath = (roomId: string, suffix = '') =>
	getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/chat${suffix}`);
const meetingPath = (roomId: string, suffix = '') =>
	getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/meetings/${roomId}/chat/files${suffix}`);

const binaryParser = (res: request.Response, callback: (error: Error | null, body: Buffer) => void) => {
	const chunks: Buffer[] = [];
	res.on('data', (chunk: Buffer) => chunks.push(chunk));
	res.on('end', () => callback(null, Buffer.concat(chunks)));
};

const zipContentOf = async (buffer: Buffer) => {
	const entries: { name: string; content: Buffer }[] = [];
	const zip = await unzipper.Open.buffer(buffer);

	for (const file of zip.files) {
		entries.push({ name: file.path, content: await file.buffer() });
	}

	return entries;
};

describe('Room chat files API Tests', () => {
	let app: Awaited<ReturnType<typeof startTestServer>>;
	let repository: ChatMessageRepository;
	let blobStorage: BlobStorageService;
	let replica: ChatSaveReplica;
	const clients: ChatClient[] = [];
	const receivedWebhooks: ReceivedWebhook[] = [];

	const apiKey = { [INTERNAL_CONFIG.API_KEY_HEADER]: MEET_ENV.INITIAL_API_KEY };
	const accessTokenOf = (accessToken: string) => ({ [INTERNAL_CONFIG.ACCESS_TOKEN_HEADER]: accessToken });
	const memberTokenOf = (token: string) => ({ [INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER]: token });

	/** The backend of the deployment: another process over the database, Redis and storage this one uses, so a second replica. */
	const otherReplica = () => request(`http://localhost:${MEET_ENV.SERVER_PORT}`);

	const list = (roomId: string, query: object = {}, headers: Record<string, string> = apiKey) =>
		request(app).get(roomsPath(roomId, '/files')).set(headers).query(query);

	const deleteFile = (roomId: string, fileId: string, headers: Record<string, string> = apiKey, via = request(app)) =>
		via.delete(roomsPath(roomId, `/files/${fileId}`)).set(headers);

	const deleteFiles = (roomId: string, fileIds: string[], headers: Record<string, string> = apiKey) =>
		request(app)
			.delete(roomsPath(roomId, '/files'))
			.set(headers)
			.query({ fileIds: fileIds.join(',') });

	const downloadZip = (roomId: string, fileIds: string[], headers: Record<string, string> = apiKey) =>
		request(app)
			.get(roomsPath(roomId, '/files/download'))
			.set(headers)
			.query({ fileIds: fileIds.join(',') })
			.buffer(true)
			.parse(binaryParser);

	const download = (roomId: string, fileId: string, headers: Record<string, string> = apiKey) =>
		request(app)
			.get(roomsPath(roomId, `/files/${fileId}`))
			.set(headers);

	const history = async (roomId: string) => {
		const response = await request(app).get(roomsPath(roomId, '/messages')).set(apiKey).expect(200);
		return response.body.messages as MeetChatMessage[];
	};

	const roomWithChat = (config: MeetRoomConfigOptions = {}) =>
		setupSingleRoom(false, 'TEST_ROOM', { ...config, chat: { enabled: true, persist: true, ...config.chat } });

	/** A room a user of the `room_manager` role owns, and another of that role who is a member of it. */
	const managedRoom = async () => {
		const { roomManager: owner } = await setupTestUsers();
		const member = await setupUser({
			userId: `mbr_${String(Date.now()).slice(-6)}`,
			name: 'Member',
			password: 'member_password',
			role: MeetUserRole.ROOM_MANAGER
		});
		const room = await createRoom({ config: { chat: { enabled: true, persist: true } } }, owner.accessToken);
		const added = await createRoomMember(room.roomId, {
			userId: member.user.userId,
			baseRole: MeetRoomMemberRole.MODERATOR
		});
		expect(added.status).toBe(201);
		const { moderatorSecret } = MeetRoomHelper.extractSecretsFromRoom(room.access);
		return { owner, member, roomData: { room, moderatorSecret } as RoomData };
	};

	/** A participant of the meeting of the room, that saves its chat through this process when the meeting saves it. */
	const join = async (room: RoomData, role: 'speaker' | 'moderator', participantName: string, saves = true) => {
		const token = await generateRoomMemberToken(room.room.roomId, {
			secret: role === 'speaker' ? room.speakerSecret : room.moderatorSecret,
			joinMeeting: true,
			participantName
		});
		const client = await ChatClient.connect(token.replace(/^Bearer\s+/i, ''), saves ? replica : undefined);
		clients.push(client);
		return { token, client, roomId: room.room.roomId };
	};

	/** Uploads the files and sends them in one message, which the server stores. */
	const share = async (
		{ token, client, roomId }: Awaited<ReturnType<typeof join>>,
		files: [name: string, content: Buffer][],
		{ text = '', channel = 'all', preview = false } = {}
	) => {
		const sent: MeetChatFile[] = [];

		for (const [name, content] of files) {
			const response = await request(app)
				.post(meetingPath(roomId))
				.set(memberTokenOf(token))
				.set(MEET_FILE_NAME_HEADER, name)
				.set('Content-Type', 'application/octet-stream')
				.send(content)
				.expect(201);
			sent.push(response.body as MeetChatFile);

			if (preview && name.endsWith('.pdf')) {
				await request(app)
					.put(meetingPath(roomId, `/${response.body.fileId}/preview`))
					.set(memberTokenOf(token))
					.set('Content-Type', 'application/octet-stream')
					.send(PNG)
					.expect(204);
			}
		}

		const fileIds = sent.map(({ fileId }) => fileId);
		const messageId = client.newMessageId();
		await request(app)
			.post(meetingPath(roomId, '/send'))
			.set(memberTokenOf(token))
			.send({ messageId, channel, fileIds })
			.expect(200);
		await client.sendUntilConfirmed(text, { messageId, attributes: { fileIds, channel } });
		return { messageId, files: sent };
	};

	/** Stores a message of the room that lists files with no content behind them, for what only reads the messages. */
	const save = async (roomId: string, names: string[], message: Partial<ChatMessageToSave> = {}) => {
		const stored = await repository.save({
			roomId,
			meetingId: 'RM_1',
			messageId: chatMessageIdOf(alice.participantIdentity, randomUUID()),
			channel: 'all',
			meetingStartDate: MEETING_START,
			text: '',
			sender: alice,
			files: names.map((name) => ({ fileId: randomUUID(), name, mimeType: mimeTypeOf(name), size: 10 })),
			...message
		});
		return stored!;
	};

	const mimeTypeOf = (name: string) =>
		({ png: 'image/png', mp4: 'video/mp4', zip: 'application/zip' })[name.split('.').pop()!] ?? 'application/pdf';

	const namesOf = (body: { items: MeetChatFileEntry[] }) => body.items.map(({ file }) => file.name);

	const objectExists = async (roomId: string, fileId: string, preview = false) => {
		const fileKey = blobStorage['keyBuilder'].buildFileKey(roomId, fileId);
		return blobStorage['storageProvider']
			.getObjectHeaders(preview ? `${fileKey}.preview` : fileKey)
			.then(({ contentLength }) => !!contentLength)
			.catch(() => false);
	};

	const isWebhookOf =
		(event: MeetWebhookEventType, messageId: string) =>
		({ body }: ReceivedWebhook) =>
			body.event === event && (body.data as MeetChatMessage).messageId === messageId;

	const webhooksOf = (event: MeetWebhookEventType, messageId: string) =>
		receivedWebhooks.filter(isWebhookOf(event, messageId));

	const waitForWebhooks = (event: MeetWebhookEventType, messageId: string, count = 1) =>
		waitForWebhookCount(receivedWebhooks, isWebhookOf(event, messageId), count);

	const spyOnFileSignals = () => {
		const sendData = jest.spyOn(container.get(LiveKitService), 'sendData');
		return () =>
			sendData.mock.calls
				.filter(([, , options]) => options?.topic?.endsWith('systemFileDelete'))
				.map(([, payload, options]) => ({ topic: options!.topic, payload }));
	};

	beforeAll(async () => {
		app = await startTestServer();
		repository = container.get(ChatMessageRepository);
		blobStorage = container.get(BlobStorageService);
		replica = await new ChatSaveReplica().start();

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
		await Promise.all(clients.splice(0).map((client) => client.disconnect()));
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await MeetChatMessageModel.deleteMany({ roomId: /^TEST_ROOM|^room-/i });
	});

	afterAll(async () => {
		await replica.stop();
		await deleteAllUsers();
		await deleteAllWebhooks();
		await stopWebhookServer();
	});

	describe('Listing the files of a room', () => {
		it('serves the files of every meeting, newest message first, whatever the history of the participants', async () => {
			const { room } = await roomWithChat({
				chat: { enabled: true, persist: true, history: MeetChatHistory.CURRENT_MEETING }
			});
			const first = await save(room.roomId, ['old.pdf'], { meetingId: 'RM_first', sendDate: 1_600_000_000_000 });
			const second = await save(room.roomId, ['plan.pdf'], { meetingId: 'RM_second' });

			const response = await list(room.roomId);

			expect(response.status).toBe(200);
			expect(namesOf(response.body)).toEqual(['plan.pdf', 'old.pdf']);
			expect(response.body.items[0]).toMatchObject({ meetingId: 'RM_second', messageId: second.messageId });
			expect(response.body.items[1]).toEqual({
				file: first.files![0],
				messageId: first.messageId,
				meetingId: 'RM_first',
				channel: 'all',
				sendDate: 1_600_000_000_000,
				sender: { ...alice, formerMember: true }
			});
			expect(response.body.pagination).toEqual({ isTruncated: false, maxItems: 10 });
		});

		it('serves both chats, the files of a message in its order, and no deleted message or file', async () => {
			const { room } = await roomWithChat();
			const deleted = await save(room.roomId, ['gone.pdf']);
			await repository.markDeleted(
				{
					roomId: room.roomId,
					sender: alice.participantIdentity,
					messageId: deleted.messageId,
					channel: 'all'
				},
				alice
			);
			await save(room.roomId, ['notes.md'], { channel: 'moderators' });
			const several = await save(room.roomId, ['slides.pdf', 'removed.pdf', 'panel.png']);
			await repository.markFileDeleted(room.roomId, several.files![1].fileId);

			const { body } = await list(room.roomId).expect(200);

			expect(namesOf(body)).toEqual(['slides.pdf', 'panel.png', 'notes.md']);
			expect((body.items as MeetChatFileEntry[]).map(({ channel }) => channel)).toEqual([
				'all',
				'all',
				'moderators'
			]);
			expect(body.items[0].messageId).toBe(body.items[1].messageId);
			expect(body.items[0].sender.participantIdentity).toBe('alice');
		});

		it.each<[string, MeetRoomConfigOptions]>([
			['does not save its chat', { chat: { enabled: true, persist: false } }],
			['is end-to-end encrypted', { e2ee: { enabled: true } }]
		])('serves no file of a room that %s', async (_, config) => {
			const { room } = await roomWithChat(config);
			await save(room.roomId, ['plan.pdf']);

			const response = await list(room.roomId);

			expect(response.status).toBe(200);
			expect(response.body.items).toEqual([]);
		});

		it('serves the owner of the room, and answers 403 to a member who does not own it and 401 to a room member token', async () => {
			const { roomData, owner, member } = await managedRoom();
			const { roomId } = roomData.room;
			await save(roomId, ['plan.pdf']);
			const { token } = await join(roomData, 'moderator', 'Mona');

			const served = await list(roomId, {}, accessTokenOf(owner.accessToken));

			expect(served.status).toBe(200);
			expect(namesOf(served.body)).toEqual(['plan.pdf']);
			await list(roomId, {}, accessTokenOf(member.accessToken)).expect(403);
			await list(roomId, {}, memberTokenOf(token)).expect(401);
		});

		it('answers 404 for a room that does not exist', async () => {
			expectMeetError(await list('room-unknown'), errorRoomNotFound('room-unknown'));
		});
	});

	describe('Filters and pages of the file list', () => {
		it('keeps the files whose name, type and chat match', async () => {
			const { room } = await roomWithChat();
			await save(room.roomId, ['Hoja-de-ruta.pdf', 'boceto.png', 'ruta-norte.md', 'demo.mp4', 'all.zip']);
			await save(room.roomId, ['minutes.pdf'], { channel: 'moderators' });
			const filtered = async (query: object) => namesOf((await list(room.roomId, query).expect(200)).body);

			expect(await filtered({ name: 'ruta', nameMatchMode: 'partial', nameCaseInsensitive: true })).toEqual([
				'Hoja-de-ruta.pdf',
				'ruta-norte.md'
			]);
			expect(await filtered({ type: 'images' })).toEqual(['boceto.png']);
			expect(await filtered({ channel: 'moderators' })).toEqual(['minutes.pdf']);
		});

		it('serves 25 files in pages of 10, 10 and 5, each once', async () => {
			const { room } = await roomWithChat();

			for (let index = 0; index < 25; index++) {
				await save(room.roomId, [`file-${index}.pdf`]);
			}

			const pages: string[][] = [];
			let nextPageToken: string | undefined;

			do {
				const { body } = await list(room.roomId, { nextPageToken }).expect(200);
				pages.push(namesOf(body));
				nextPageToken = body.pagination.nextPageToken;
			} while (nextPageToken);

			expect(pages.map((page) => page.length)).toEqual([10, 10, 5]);
			expect(new Set(pages.flat()).size).toBe(25);
		});

		it('splits the files of a message between two pages', async () => {
			const { room } = await roomWithChat();
			await save(room.roomId, ['a.pdf', 'b.pdf', 'c.pdf']);

			const first = await list(room.roomId, { maxItems: 2 }).expect(200);
			const second = await list(room.roomId, {
				maxItems: 2,
				nextPageToken: first.body.pagination.nextPageToken
			}).expect(200);

			expect(namesOf(first.body)).toEqual(['a.pdf', 'b.pdf']);
			expect(namesOf(second.body)).toEqual(['c.pdf']);
		});

		it.each([
			[422, { type: 'archives' }],
			[422, { maxItems: 101 }],
			[422, { maxItems: 0 }],
			[422, { channel: 'speakers' }],
			[422, { name: '(', nameMatchMode: 'regex' }],
			[400, { nextPageToken: 'not-a-token' }]
		])('answers %i to %j', async (status, query) => {
			const { room } = await roomWithChat();

			await list(room.roomId, query).expect(status);
		});
	});

	describe('Deleting a file', () => {
		it('empties that entry alone and stops serving it, after the meeting ended', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { messageId, files } = await share(
				moderator,
				[
					['plan.pdf', PDF],
					['notes.md', MARKDOWN]
				],
				{ text: 'for today', preview: true }
			);
			const [plan, notes] = files;
			await endMeeting(roomId, moderator.token);
			expect(await objectExists(roomId, plan.fileId, true)).toBe(true);

			const response = await deleteFile(roomId, plan.fileId);

			const deletedEntry = {
				fileId: plan.fileId,
				name: '',
				mimeType: '',
				size: 0,
				deleteDate: expect.any(Number)
			};
			expect(response.status).toBe(200);
			expect(response.body).toMatchObject({ messageId, text: 'for today' });
			expect(response.body.files).toEqual([deletedEntry, notes]);
			expect(response.body).not.toHaveProperty('editDate');
			expect((await history(roomId))[0].files).toEqual([deletedEntry, notes]);
			await download(roomId, plan.fileId).expect(404);
			await download(roomId, notes.fileId).expect(200);
			await pollUntil(
				async () =>
					!(await objectExists(roomId, plan.fileId)) && !(await objectExists(roomId, plan.fileId, true)),
				{ errorMessage: 'The content of the deleted file is still in the storage' }
			);
			await waitForWebhooks(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, messageId);
			const [webhook] = webhooksOf(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, messageId);
			expect(webhook.body.data).toEqual(response.body);
		});

		it('leaves a message without text whose only file it deletes, and no list or participant shows the file', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const reader = await join(room, 'speaker', 'Carol');
			const { messageId, files } = await share(moderator, [['plan.pdf', PDF]]);

			await deleteFile(roomId, files[0].fileId).expect(200);

			const [message] = await history(roomId);
			expect(message).toMatchObject({ messageId, text: '', files: [{ deleteDate: expect.any(Number) }] });
			expect(message).not.toHaveProperty('deleteDate');
			expect((await listChatFiles(roomId, reader.token)).body.items).toEqual([]);
			await download(roomId, files[0].fileId, memberTokenOf(reader.token)).expect(404);
		});

		it('answers a file already deleted with its message as it is, and sends no second webhook', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { messageId, files } = await share(moderator, [['plan.pdf', PDF]]);
			const sentinel = await share(moderator, [['other.pdf', PDF]]);
			const first = await deleteFile(roomId, files[0].fileId).expect(200);
			await waitForWebhooks(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, messageId);

			const second = await deleteFile(roomId, files[0].fileId).expect(200);

			expect(second.body).toEqual(first.body);
			await deleteFile(roomId, sentinel.files[0].fileId).expect(200);
			await waitForWebhooks(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, sentinel.messageId);
			expect(webhooksOf(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, messageId)).toHaveLength(1);
		});

		it('lets the owner of the room delete', async () => {
			const { roomData, owner } = await managedRoom();
			const { roomId } = roomData.room;
			const moderator = await join(roomData, 'moderator', 'Mona');
			const { files } = await share(moderator, [['plan.pdf', PDF]]);

			await deleteFile(roomId, files[0].fileId, accessTokenOf(owner.accessToken)).expect(200);

			await download(roomId, files[0].fileId).expect(404);
		});

		it('deletes the content once the storage is back, having stopped serving the file', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { files } = await share(moderator, [['plan.pdf', PDF]]);
			const storageDown = jest.spyOn(blobStorage, 'deleteFiles').mockRejectedValue(new Error('storage down'));

			await deleteFile(roomId, files[0].fileId).expect(200);

			await download(roomId, files[0].fileId).expect(404);
			expect(await objectExists(roomId, files[0].fileId)).toBe(true);
			storageDown.mockRestore();
			await container.get(FileService).cleanUp();
			expect(await objectExists(roomId, files[0].fileId)).toBe(false);
		});

		it('answers 200 to two replicas that delete a file at once, with one webhook', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { messageId, files } = await share(moderator, [['plan.pdf', PDF]]);
			const sentinel = await share(moderator, [['other.pdf', PDF]]);

			const [here, there] = await Promise.all([
				deleteFile(roomId, files[0].fileId),
				deleteFile(roomId, files[0].fileId, apiKey, otherReplica())
			]);

			expect([here.status, there.status]).toEqual([200, 200]);
			await waitForWebhooks(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, messageId);
			await deleteFile(roomId, sentinel.files[0].fileId).expect(200);
			await waitForWebhooks(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, sentinel.messageId);
			expect(webhooksOf(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, messageId)).toHaveLength(1);
		});

		it('tells the readers of the chat of the file, from the replica they are not connected to', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const open = await share(moderator, [['plan.pdf', PDF]]);
			const restricted = await share(moderator, [['notes.md', MARKDOWN]], { channel: 'moderators' });
			const signals = spyOnFileSignals();

			// The participant saves through the replica of the test, which takes no part in the request
			await deleteFile(roomId, open.files[0].fileId).expect(200);
			await deleteFile(roomId, restricted.files[0].fileId).expect(200);

			const payloadOf = ({ messageId, files }: typeof open, channel: string) => ({
				roomId,
				messageId,
				channel,
				fileId: files[0].fileId,
				deleteDate: expect.any(Number),
				sender: expect.objectContaining({ participantIdentity: moderator.client.identity })
			});
			expect(signals()).toEqual([
				{ topic: 'chat.all.systemFileDelete', payload: payloadOf(open, 'all') },
				{ topic: 'chat.moderators.systemFileDelete', payload: payloadOf(restricted, 'moderators') }
			]);
		});

		it('leaves no file on the message deleted after one of its files', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { messageId, files } = await share(moderator, [['plan.pdf', PDF]]);
			await deleteFile(roomId, files[0].fileId).expect(200);

			await request(app)
				.delete(roomsPath(roomId, `/messages/${encodeURIComponent(messageId)}`))
				.set(apiKey)
				.expect(200);

			await waitForWebhooks(MeetWebhookEventType.CHAT_MESSAGE_DELETED, messageId);
			const [webhook] = webhooksOf(MeetWebhookEventType.CHAT_MESSAGE_DELETED, messageId);
			expect(webhook.body.data).not.toHaveProperty('files');
		});

		it('stores the deletion of a file once, and none in a deleted message', async () => {
			const { room } = await roomWithChat();
			const { roomId } = room;
			const message = await save(roomId, ['plan.pdf', 'notes.md']);
			const [plan, notes] = message.files!;
			const ref = { roomId, sender: alice.participantIdentity, messageId: message.messageId };

			await expect(repository.markFileDeleted(roomId, plan.fileId)).resolves.toBeDefined();
			await expect(repository.markFileDeleted(roomId, plan.fileId)).resolves.toBeUndefined();
			await repository.markDeleted({ ...ref, channel: 'all' }, alice);

			await expect(repository.markFileDeleted(roomId, notes.fileId)).resolves.toBeUndefined();
			await deleteFile(roomId, notes.fileId).expect(404);
		});

		it('answers 404 for a file no stored message of the room carries', async () => {
			const room = await roomWithChat();
			const other = await roomWithChat();
			const moderator = await join(room, 'moderator', 'Mona');
			const { files } = await share(moderator, [['plan.pdf', PDF]]);
			const unsent = await request(app)
				.post(meetingPath(room.room.roomId))
				.set(memberTokenOf(moderator.token))
				.set(MEET_FILE_NAME_HEADER, 'draft.pdf')
				.set('Content-Type', 'application/octet-stream')
				.send(PDF)
				.expect(201);

			expectMeetError(await deleteFile(room.room.roomId, 'missing'), errorFileNotFound('missing'));
			await deleteFile(other.room.roomId, files[0].fileId).expect(404);
			await deleteFile(room.room.roomId, unsent.body.fileId).expect(404);
			await deleteFile('room-unknown', files[0].fileId).expect(404);
			await download(room.room.roomId, files[0].fileId).expect(200);
		});

		it('answers 404 in a room that does not save its chat, whose participants still download the file', async () => {
			const room = await roomWithChat({ chat: { enabled: true, persist: false } });
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona', false);
			const uploadedFile = await request(app)
				.post(meetingPath(roomId))
				.set(memberTokenOf(moderator.token))
				.set(MEET_FILE_NAME_HEADER, 'plan.pdf')
				.set('Content-Type', 'application/octet-stream')
				.send(PDF)
				.expect(201);
			const { fileId } = uploadedFile.body as MeetChatFile;
			await request(app)
				.post(meetingPath(roomId, '/send'))
				.set(memberTokenOf(moderator.token))
				.send({ messageId: moderator.client.newMessageId(), channel: 'all', fileIds: [fileId] })
				.expect(200);

			await deleteFile(roomId, fileId).expect(404);

			await download(roomId, fileId, memberTokenOf(moderator.token)).expect(200);
		});

		it('answers 403 to a user who does not manage the room and 401 to a room member token', async () => {
			const { roomData, member } = await managedRoom();
			const { roomId } = roomData.room;
			const moderator = await join(roomData, 'moderator', 'Mona');
			const { files } = await share(moderator, [['plan.pdf', PDF]]);
			const [{ fileId }] = files;

			await deleteFile(roomId, fileId, accessTokenOf(member.accessToken)).expect(403);
			await deleteFile(roomId, fileId, memberTokenOf(moderator.token)).expect(401);

			await download(roomId, fileId).expect(200);
		});

		it('answers 500 while the deletion cannot be stored, and stores it when it is asked again', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { files } = await share(moderator, [['plan.pdf', PDF]]);
			const databaseDown = jest
				.spyOn(repository, 'markFileDeleted')
				.mockRejectedValueOnce(new Error('database down'));

			await deleteFile(roomId, files[0].fileId).expect(500);

			expect((await history(roomId))[0].files).toEqual(files);
			const retry = await deleteFile(roomId, files[0].fileId).expect(200);
			expect(retry.body.files).toMatchObject([{ deleteDate: expect.any(Number) }]);
			expect(databaseDown).toHaveBeenCalledTimes(2);
		});
	});

	describe('Deleting several files', () => {
		it('deletes each one, listing once an id given twice, with a webhook for each', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const two = await share(moderator, [
				['slides.pdf', PDF],
				['panel.png', PNG]
			]);
			const one = await share(moderator, [['notes.md', MARKDOWN]]);
			const [slides, panel, notes] = [...two.files, ...one.files].map(({ fileId }) => fileId);

			const response = await deleteFiles(roomId, [slides, panel, notes, slides]);

			expect(response.status).toBe(200);
			expect([...response.body.deleted].sort()).toEqual([slides, panel, notes].sort());
			expect(response.body.failed).toEqual([]);

			for (const fileId of [slides, panel, notes]) {
				await download(roomId, fileId).expect(404);
			}

			await waitForWebhooks(MeetWebhookEventType.CHAT_MESSAGE_UPDATED, two.messageId, 2);
			const stored = (await history(roomId)).find(({ messageId }) => messageId === two.messageId)!;
			expect(stored.files!.map(({ deleteDate }) => deleteDate)).toEqual([expect.any(Number), expect.any(Number)]);
		});

		it('answers 400 naming the ones it could not delete, and keeps the deletions it made', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { files } = await share(moderator, [['plan.pdf', PDF]]);
			const [{ fileId }] = files;

			const response = await deleteFiles(roomId, [fileId, 'missing']);

			expect(response.status).toBe(400);
			expect(response.body.deleted).toEqual([fileId]);
			expect(response.body.failed).toEqual([{ fileId: 'missing', error: errorFileNotFound('missing').message }]);
			await download(roomId, fileId).expect(404);
		});
	});

	describe('Downloading several files as a ZIP', () => {
		const zipped = async (roomId: string, fileIds: string[]) => {
			const response = await downloadZip(roomId, fileIds);
			expect(response.status).toBe(200);
			expect(response.headers['content-type']).toBe('application/zip');
			expect(response.headers['content-disposition']).toContain('attachment; filename="files.zip"');
			return zipContentOf(response.body);
		};

		it('holds each file under its name, two of the same name under different ones', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const otherPdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 'y')]);
			const { files } = await share(moderator, [
				['plan.pdf', PDF],
				['panel.png', PNG],
				['notes.md', MARKDOWN],
				['plan.pdf', otherPdf]
			]);

			const entries = await zipped(
				roomId,
				files.map(({ fileId }) => fileId)
			);

			expect(entries).toEqual([
				{ name: 'plan.pdf', content: PDF },
				{ name: 'panel.png', content: PNG },
				{ name: 'notes.md', content: MARKDOWN },
				{ name: 'plan (1).pdf', content: otherPdf }
			]);
		});

		it('leaves out a deleted file and one whose content the storage fails to give', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { files } = await share(moderator, [
				['plan.pdf', PDF],
				['notes.md', MARKDOWN],
				['panel.png', PNG]
			]);
			const [plan, notes, panel] = files.map(({ fileId }) => fileId);
			await deleteFile(roomId, notes).expect(200);
			const getFileMedia = blobStorage.getFileMedia.bind(blobStorage);
			jest.spyOn(blobStorage, 'getFileMedia').mockImplementation((file, range) =>
				file.fileId === panel ? Promise.reject(new Error('storage down')) : getFileMedia(file, range)
			);

			const entries = await zipped(roomId, [plan, notes, panel]);

			expect(entries).toEqual([{ name: 'plan.pdf', content: PDF }]);
		});

		it('answers 400 when it has no file to hold', async () => {
			const room = await roomWithChat();

			const response = await downloadZip(room.room.roomId, ['missing']);

			expect(response.status).toBe(errorFilesZipEmpty().statusCode);
			expect(JSON.parse(String(response.body)).message).toBe(errorFilesZipEmpty().message);
		});
	});

	describe('Requests the bulk file operations refuse', () => {
		it('answers 422 to more than 100 ids and to none, deleting nothing', async () => {
			const room = await roomWithChat();
			const { roomId } = room.room;
			const moderator = await join(room, 'moderator', 'Mona');
			const { files } = await share(moderator, [['plan.pdf', PDF]]);
			const [{ fileId }] = files;
			const tooMany = [fileId, ...Array.from({ length: 100 }, () => randomUUID())];

			await deleteFiles(roomId, tooMany).expect(422);
			expect((await downloadZip(roomId, tooMany)).status).toBe(422);
			await request(app).delete(roomsPath(roomId, '/files')).set(apiKey).expect(422);
			await request(app).get(roomsPath(roomId, '/files/download')).set(apiKey).expect(422);

			await download(roomId, fileId).expect(200);
		});

		it('answers 403 to a user who does not manage the room, 401 to a room member token and 404 for an unknown room', async () => {
			const { roomData, member } = await managedRoom();
			const { roomId } = roomData.room;
			const moderator = await join(roomData, 'moderator', 'Mona');
			const { files } = await share(moderator, [['plan.pdf', PDF]]);
			const fileIds = [files[0].fileId];

			await deleteFiles(roomId, fileIds, accessTokenOf(member.accessToken)).expect(403);
			expect((await downloadZip(roomId, fileIds, accessTokenOf(member.accessToken))).status).toBe(403);
			await deleteFiles(roomId, fileIds, memberTokenOf(moderator.token)).expect(401);
			expect((await downloadZip(roomId, fileIds, memberTokenOf(moderator.token))).status).toBe(401);
			await deleteFiles('room-unknown', fileIds).expect(404);
			expect((await downloadZip('room-unknown', fileIds)).status).toBe(404);

			await download(roomId, fileIds[0]).expect(200);
		});
	});
});
