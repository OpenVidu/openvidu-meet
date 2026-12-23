import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { MEET_CHAT_SAVE_CREDENTIAL } from '@openvidu-meet/typings';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { MeetChatMessageModel } from '../../../../src/models/mongoose-schemas/chat-message.schema.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { ChatSaveReplica } from '../../../helpers/chat-save-replica.js';
import { ChatClient } from '../../../helpers/chat-client.js';
import { disconnectFakeParticipants } from '../../../helpers/livekit-cli-helpers.js';
import { deleteAllRooms, generateRoomMemberToken, startTestServer } from '../../../helpers/request-helpers.js';
import { setupSingleRoom } from '../../../helpers/test-scenarios.js';

const withoutBearer = (token: string) => token.replace(/^Bearer\s+/i, '');

describe('Chat saver hostile frames Tests', () => {
	const clients: ChatClient[] = [];
	let replica: ChatSaveReplica;

	const stored = (roomId: string) => MeetChatMessageModel.find({ roomId }).sort({ storedDate: 1, _id: 1 }).lean();

	const joined = async () => {
		const room = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: true } });
		const token = withoutBearer(
			await generateRoomMemberToken(room.room.roomId, {
				secret: room.speakerSecret,
				joinMeeting: true,
				participantName: 'Sender'
			})
		);
		const client = await ChatClient.connect(token, replica);
		clients.push(client);
		return { roomId: room.room.roomId, token, client };
	};

	const rawSocket = (token: string) => {
		const socket = new WebSocket(replica.url(`${MEET_CHAT_SAVE_CREDENTIAL}=${encodeURIComponent(token)}`));
		socket.on('error', () => {});
		return socket;
	};

	beforeAll(async () => {
		await startTestServer();
		replica = await new ChatSaveReplica().start();
	});

	afterEach(async () => {
		await Promise.all(clients.splice(0).map((client) => client.disconnect().catch(() => {})));
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await MeetChatMessageModel.deleteMany({ roomId: /^TEST_ROOM/ });

		for (const room of await container.get(LiveKitService).listRooms()) {
			if (room.name.startsWith('TEST_ROOM')) await container.get(LiveKitService).deleteRoom(room.name);
		}
	});

	afterAll(async () => {
		await replica.stop();
		await disconnectFakeParticipants();
		await deleteAllRooms();
	});

	it('keeps a connection that is sent frames that mean nothing, and stores what it sends after them', async () => {
		const { roomId, client } = await joined();
		const junk = [
			'not json',
			'[]',
			'null',
			'5',
			'"chat.save"',
			'{"type":5}',
			'{"type":"chat.save"}',
			'{"type":"chat.save","data":null}',
			'{"type":"chat.save","data":{"messageId":{},"text":[]}}',
			'{"type":"chat.save","data":{"__proto__":{"text":"x"},"messageId":1}}',
			'{"type":"chat.react","data":{"changeId":{},"messageId":[]}}',
			'{"type":"chat.edit","data":{"changeId":"c","messageId":"m","text":{}}}',
			'{"type":"chat.delete","data":{"changeId":"c","messageId":null,"sender":null}}'
		];

		for (const frame of junk) client.saving!['socket'].send(frame);

		const messageId = await client.sendUntilConfirmed('after the junk');

		expect(client.saving!.isOpen).toBe(true);
		expect(await stored(roomId)).toMatchObject([{ messageId, text: 'after the junk' }]);
	});

	it('closes a connection that sends a frame over its limit, and takes a new one', async () => {
		const { token, client } = await joined();
		const socket = rawSocket(token);
		await new Promise((resolve) => socket.once('message', resolve));
		const closed = new Promise<number>((resolve) => socket.once('close', resolve));

		socket.send(JSON.stringify({ type: 'chat.save', data: { messageId: 'x', text: 'a'.repeat(20_000) } }));

		expect(await closed).toBe(1009);

		const reopened = await client.openSaving(replica);
		expect(reopened.isOpen).toBe(true);
	});

	it('stores a text of 500 characters and confirms without storing one of 501', async () => {
		const { roomId, client } = await joined();

		const long = await client.sendUntilConfirmed('a'.repeat(501));
		const exact = await client.sendUntilConfirmed('é'.repeat(500));

		expect(client.confirmed).toContain(long);
		expect((await stored(roomId)).map(({ messageId }) => messageId)).toEqual([exact]);
	});

	it('stores a message whose mentions or files are over their limits without them', async () => {
		const { roomId, client } = await joined();
		const mentions = Array.from({ length: 51 }, (_, index) => ({
			type: 'participant',
			participantIdentity: `p${index}`,
			participantName: `P${index}`
		}));

		const messageId = await client.sendUntilConfirmed('many', {
			attributes: { mentions, fileIds: Array.from({ length: 11 }, () => randomUUID()) }
		});

		const [message] = await stored(roomId);
		expect(message).toMatchObject({ messageId, text: 'many' });
		expect(message.mentions).toBeUndefined();
		expect(message.files).toBeUndefined();
	});
});
