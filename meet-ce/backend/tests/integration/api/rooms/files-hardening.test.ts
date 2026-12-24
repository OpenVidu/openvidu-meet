import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import type { MeetChatChannel, MeetChatFile } from '@openvidu-meet/typings';
import { MeetParticipantModerationAction, MEET_FILE_NAME_HEADER } from '@openvidu-meet/typings';
import { Express } from 'express';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MeetChatMessageModel } from '../../../../src/models/mongoose-schemas/chat-message.schema.js';
import { MeetFileModel } from '../../../../src/models/mongoose-schemas/file.schema.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { ChatClient } from '../../../helpers/chat-client.js';
import { disconnectFakeParticipants } from '../../../helpers/livekit-cli-helpers.js';
import {
	deleteAllRooms,
	generateRoomMemberToken,
	getFullPath,
	refreshRoomMemberTokenRequest,
	startTestServer,
	updateParticipant
} from '../../../helpers/request-helpers.js';
import { setupSingleRoom } from '../../../helpers/test-scenarios.js';
import type { RoomData } from '../../../interfaces/scenarios.js';

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2000, 'x')]);

const filesPath = (roomId: string, suffix = '') =>
	getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/meetings/${roomId}/chat/files${suffix}`);
const downloadPath = (roomId: string, fileId: string) =>
	getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/chat/files/${fileId}`);

const binaryParser = (res: request.Response, callback: (error: Error | null, body: Buffer) => void) => {
	const chunks: Buffer[] = [];
	res.on('data', (chunk: Buffer) => chunks.push(chunk));
	res.on('end', () => callback(null, Buffer.concat(chunks)));
};

describe('Chat files hardening Tests', () => {
	let app: Express;
	const clients: ChatClient[] = [];

	const withToken = (req: request.Test, token: string) => req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token);

	const upload = (roomId: string, token: string, name: string) =>
		withToken(request(app).post(filesPath(roomId)), token)
			.set(MEET_FILE_NAME_HEADER, encodeURIComponent(name))
			.set('Content-Type', 'application/octet-stream')
			.send(PDF);

	const sendFiles = (roomId: string, token: string, messageId: string, fileIds: string[], channel = 'all') =>
		withToken(request(app).post(filesPath(roomId, '/send')), token).send({ messageId, channel, fileIds });

	const download = (roomId: string, token: string, fileId: string) =>
		withToken(request(app).get(downloadPath(roomId, fileId)), token);

	const join = async (room: RoomData, role: 'speaker' | 'moderator', participantName: string) => {
		const token = await generateRoomMemberToken(room.room.roomId, {
			secret: role === 'speaker' ? room.speakerSecret : room.moderatorSecret,
			joinMeeting: true,
			participantName
		});
		const client = await ChatClient.connect(token.replace(/^Bearer\s+/i, ''));
		clients.push(client);
		return { token, client };
	};

	/** A file a moderator uploaded and sent to the chat given. */
	const sentFile = async (room: RoomData, name = 'plan.pdf', channel: MeetChatChannel = 'all') => {
		const sender = await join(room, 'moderator', 'Mod');
		const response = await upload(room.room.roomId, sender.token, name);
		expect(response.status).toBe(201);
		const file = response.body as MeetChatFile;
		await sendFiles(room.room.roomId, sender.token, sender.client.newMessageId(), [file.fileId], channel).expect(
			200
		);
		return { ...sender, file };
	};

	const plainRoom = () => setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: false } });

	beforeAll(async () => {
		app = await startTestServer();
	});

	afterEach(async () => {
		await Promise.all(clients.splice(0).map((client) => client.disconnect().catch(() => {})));
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await MeetFileModel.deleteMany({ roomId: /^TEST_ROOM|^room/ });
		await MeetChatMessageModel.deleteMany({ roomId: /^TEST_ROOM|^room/ });
		const livekit = container.get(LiveKitService);

		for (const room of await livekit.listRooms()) {
			if (room.name.startsWith('TEST_ROOM')) await livekit.deleteRoom(room.name);
		}
	});

	afterAll(async () => {
		await disconnectFakeParticipants();
		await deleteAllRooms();
	});

	it('never answers a server error to a Range header, whatever it says', async () => {
		const room = await plainRoom();
		const { token, file } = await sentFile(room);
		const ranges = [
			'bytes=5-2',
			'bytes=0-99999999999999999999',
			'bytes=99999999999999999999-',
			'bytes=0-0',
			`bytes=${PDF.length - 1}-${PDF.length - 1}`,
			`bytes=${PDF.length}-`,
			`bytes=0-${PDF.length * 10}`,
			'bytes=-5',
			'bytes=0-',
			'bytes=1-1,3-4',
			'items=0-1',
			'bytes=00-01',
			'bytes=9007199254740993-9007199254740994'
		];
		const statuses: number[] = [];

		for (const range of ranges) {
			const response = await download(room.room.roomId, token, file.fileId)
				.set('Range', range)
				.buffer(true)
				.parse(binaryParser);
			statuses.push(response.status);
		}

		expect(statuses.filter((status) => status >= 500)).toEqual([]);
	});

	it('records a well-formed name when it shortens one that ends in a character of two code units', async () => {
		const room = await plainRoom();
		const { token, file } = await sentFile(room, `${'😀'.repeat(70)}.pdf`);

		await download(room.room.roomId, token, file.fileId).expect(200);

		expect(Buffer.byteLength(file.name)).toBeLessThanOrEqual(255);
		expect(file.name).toBe(file.name.toWellFormed());
	});

	it('answers 401 for a file of the moderators chat to a demoted moderator whose token was not renewed', async () => {
		const room = await plainRoom();
		const { file } = await sentFile(room, 'plan.pdf', 'moderators');
		const { token, client } = await join(room, 'speaker', 'Sam');
		const { roomId } = room.room;
		await updateParticipant(roomId, client.identity, MeetParticipantModerationAction.UPGRADE, room.moderatorToken);
		const renewed = await refreshRoomMemberTokenRequest(roomId, token);
		const moderatorToken = `Bearer ${renewed.body.token}`;
		await download(roomId, moderatorToken, file.fileId).expect(200);

		await updateParticipant(
			roomId,
			client.identity,
			MeetParticipantModerationAction.DOWNGRADE,
			room.moderatorToken
		);

		await download(roomId, moderatorToken, file.fileId).expect(401);
	});
});
