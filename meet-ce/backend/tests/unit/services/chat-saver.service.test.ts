import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Room, TextStreamReader } from '@livekit/rtc-node';
import type { MeetChatMessage, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import {
	MEET_CHAT_SAVER_IDENTITY,
	MEET_PERMISSION_KEYS,
	MeetChatStreamAttribute,
	MeetParticipantType,
	MeetRoomMemberUIBadge
} from '@openvidu-meet/typings';
import { jwtDecode } from 'jwt-decode';
import type { Room as LivekitRoom } from 'livekit-server-sdk';
import ms from 'ms';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { INTERNAL_CONFIG, setInternalConfig } from '../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../src/environment.js';
import { MeetRoomHelper } from '../../../src/helpers/room.helper.js';
import { MeetChatMessageModel } from '../../../src/models/mongoose-schemas/chat-message.schema.js';
import { ChatMessageRepository } from '../../../src/repositories/chat-message.repository.js';
import { ChatMessageStoreService } from '../../../src/services/chat-message-store.service.js';
import { ChatSaveLimiter } from '../../../src/services/chat-save-limiter.js';
import { ChatSaverService } from '../../../src/services/chat-saver.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), verbose: jest.fn() };

const permissions = Object.fromEntries(
	MEET_PERMISSION_KEYS.map((key) => [key, true])
) as unknown as MeetRoomMemberPermissions;

const meetMetadata = (chat: { enabled: boolean; persist?: boolean }, e2ee = false, startDate?: number) =>
	JSON.stringify({
		createdBy: MEET_ENV.NAME_ID,
		startDate,
		roomOptions: { config: { chat, e2ee: { enabled: e2ee } } }
	});

const SAVING = meetMetadata({ enabled: true, persist: true }, false, 5000);
const NOT_SAVING = meetMetadata({ enabled: true, persist: false }, false, 5000);

const memberMetadata = (fields: Record<string, unknown> = {}) =>
	JSON.stringify({ iat: 1, roomId: 'room-1', permissions, badge: MeetRoomMemberUIBadge.OTHER, ...fields });

const MESSAGE_ID = '3f2b8f0e-5a7c-4a8e-9a43-8f6f0c3f6a11';

class FakeRoom extends EventEmitter {
	metadata: string | undefined = SAVING;
	creationTime = new Date(7000);
	sid = 'RM_meeting-1';
	localParticipant = { sid: 'PA_saver' };
	isConnected = true;
	remoteParticipants = new Map<string, { name: string; metadata: string }>();
	textHandler?: (reader: TextStreamReader, sender: { identity: string }) => void;
	connect = jest.fn(async (_url: string, _token: string, _options: Record<string, unknown>) => {});
	disconnect = jest.fn(async () => {
		this.emit('disconnected', 1);
	});

	async getSid() {
		return this.sid;
	}

	registerTextStreamHandler(topic: string, handler: typeof this.textHandler) {
		expect(topic).toBe('chat');
		this.textHandler = handler;
	}
}

class TestableChatSaverService extends ChatSaverService {
	rooms: FakeRoom[] = [];
	nextRoom = () => new FakeRoom();

	protected override async createRoom(): Promise<Room> {
		const room = this.nextRoom();
		this.rooms.push(room);
		return room as unknown as Room;
	}
}

const reader = (text: Promise<string>, messageId: string | null = MESSAGE_ID) => {
	const close = jest.fn(async () => {});
	const attributes = messageId === null ? {} : { [MeetChatStreamAttribute.MESSAGE_ID]: messageId };
	return { info: { attributes }, readAll: () => text, close } as unknown as TextStreamReader & { close: jest.Mock };
};

const settle = () => new Promise((resolve) => setImmediate(resolve));

const limit = {
	CHAT_SAVE_BURST: INTERNAL_CONFIG.CHAT_SAVE_BURST,
	CHAT_SAVE_RATE_PER_SECOND: INTERNAL_CONFIG.CHAT_SAVE_RATE_PER_SECOND
};

describe('ChatSaverService', () => {
	let livekitService: {
		findRoom: jest.Mock<() => Promise<Partial<LivekitRoom> | undefined>>;
		isParticipantConnected: jest.Mock<(roomId: string, identity: string) => Promise<boolean>>;
		roomHasConnectedParticipant: jest.Mock<() => Promise<boolean>>;
	};
	let frontendEventService: { sendChatMessageSavedSignal: jest.Mock<(...args: string[]) => Promise<void>> };
	let chatMessageRepository: { save: jest.Mock<(message: unknown) => Promise<MeetChatMessage | undefined>> };
	let webhookDispatcher: { sendChatMessageReceivedWebhook: jest.Mock<(message: MeetChatMessage) => void> };
	let service: TestableChatSaverService;

	beforeEach(() => {
		jest.clearAllMocks();
		livekitService = {
			findRoom: jest.fn(async () => ({ metadata: SAVING })),
			isParticipantConnected: jest.fn(async () => false),
			roomHasConnectedParticipant: jest.fn(async () => true)
		};
		frontendEventService = { sendChatMessageSavedSignal: jest.fn(async (..._args: string[]) => {}) };
		chatMessageRepository = {
			save: jest.fn(async (message: unknown) => ({ ...(message as object), sendDate: 9000 }) as MeetChatMessage)
		};
		webhookDispatcher = { sendChatMessageReceivedWebhook: jest.fn() };
		service = new TestableChatSaverService(
			logger as unknown as LoggerService,
			livekitService as never,
			frontendEventService as never,
			new ChatMessageStoreService(
				logger as unknown as LoggerService,
				chatMessageRepository as never,
				webhookDispatcher as never
			),
			new ChatSaveLimiter()
		);
	});

	afterEach(() => {
		jest.useRealTimers();
		setInternalConfig(limit);
	});

	describe('ensureSaver', () => {
		it('joins a meeting that saves its chat, hidden and subscribe-only, gathering routes once and reading streams of at most 2,000 bytes', async () => {
			await service.ensureSaver('room-1');

			const [room] = service.rooms;
			expect(room.connect).toHaveBeenCalledTimes(1);
			const [url, token, options] = room.connect.mock.calls[0];
			expect(url).toBe(MEET_ENV.LIVEKIT_URL_PRIVATE);
			expect(options).toEqual({
				autoSubscribe: false,
				dynacast: false,
				dataStream: { maxPayloadByteLength: 2000 },
				rtcConfig: { continualGatheringPolicy: 0, iceTransportType: 2, iceServers: [] }
			});

			const claims = jwtDecode<Record<string, unknown>>(token);
			expect(claims).toMatchObject({
				sub: MEET_CHAT_SAVER_IDENTITY,
				kind: 'agent',
				attributes: { 'openvidu.internal': 'meet' },
				video: {
					roomJoin: true,
					room: 'room-1',
					hidden: true,
					agent: true,
					canSubscribe: true,
					canPublish: false,
					canPublishData: false
				},
				roomConfig: { emptyTimeout: 1 }
			});
			expect(claims.attributes).toEqual({ 'openvidu.internal': 'meet' });
			const roomMetadata = (claims.roomConfig as { metadata: string }).metadata;
			expect(MeetRoomHelper.isChatSaverRoomMetadata(roomMetadata)).toBe(true);
			expect(JSON.parse(roomMetadata)).toMatchObject({ 'openvidu.internal': 'meet' });
		});

		it('uses the metadata the caller has instead of reading the room', async () => {
			await service.ensureSaver('room-1', SAVING);

			expect(livekitService.findRoom).not.toHaveBeenCalled();
			expect(service.rooms).toHaveLength(1);
		});

		it.each([
			['chat is off', meetMetadata({ enabled: false, persist: true })],
			['saving is off', NOT_SAVING],
			['the room is encrypted', meetMetadata({ enabled: true, persist: true }, true)],
			[
				"the room is not Meet's",
				JSON.stringify({
					createdBy: 'other',
					roomOptions: { config: { chat: { enabled: true, persist: true } } }
				})
			],
			["the room is the one a saver's join created", MeetRoomHelper.CHAT_SAVER_ROOM_METADATA],
			['the room has no metadata', undefined],
			[
				'the meeting saves through websocket',
				JSON.stringify({ ...JSON.parse(SAVING), chatSaveTransport: 'websocket' })
			]
		])(
			'does not join when %s in the room metadata, whatever the stored config of the Meet room says',
			async (_, metadata) => {
				livekitService.findRoom.mockResolvedValue({ metadata });

				await service.ensureSaver('room-1');

				expect(service.rooms).toHaveLength(0);
			}
		);

		it('does not join a room LiveKit does not have', async () => {
			livekitService.findRoom.mockResolvedValue(undefined);

			await service.ensureSaver('room-1');

			expect(service.rooms).toHaveLength(0);
		});

		it('does not join when a saver is connected, whichever replica holds it', async () => {
			livekitService.isParticipantConnected.mockResolvedValue(true);

			await service.ensureSaver('room-1');

			expect(livekitService.isParticipantConnected).toHaveBeenCalledWith('room-1', MEET_CHAT_SAVER_IDENTITY);
			expect(service.rooms).toHaveLength(0);
		});

		it('joins nothing in a room where nobody is connected, a saver listed by LiveKit and the sweep included', async () => {
			livekitService.roomHasConnectedParticipant.mockResolvedValue(false);

			await service.ensureSaver('room-1');
			await service.ensureSaver('room-1', SAVING);

			expect(service.rooms).toHaveLength(0);
		});

		it.each([
			['a saver is connected', 'isParticipantConnected' as const],
			['the people of the room are connected', 'roomHasConnectedParticipant' as const]
		])('does not join, and logs an error naming the room, when it cannot tell whether %s', async (_, check) => {
			livekitService[check].mockRejectedValue(new Error('LiveKit down'));

			await service.ensureSaver('room-1');

			expect(service.rooms).toHaveLength(0);
			expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("'room-1'"), expect.any(Error));
		});

		it('opens one connection when several triggers arrive together, checking the room again after it', async () => {
			livekitService.isParticipantConnected.mockResolvedValueOnce(false).mockResolvedValue(true);

			await Promise.all([
				service.ensureSaver('room-1'),
				service.ensureSaver('room-1'),
				service.ensureSaver('room-1')
			]);
			await settle();

			expect(service.rooms).toHaveLength(1);
			expect(livekitService.isParticipantConnected).toHaveBeenCalledTimes(2);
		});

		it('joins on a trigger that arrived while another one decided to join nothing', async () => {
			livekitService.isParticipantConnected.mockResolvedValueOnce(true).mockResolvedValue(false);

			await Promise.all([service.ensureSaver('room-1'), service.ensureSaver('room-1')]);
			await settle();

			expect(service.rooms).toHaveLength(1);
			expect(service.rooms[0].textHandler).toBeDefined();
		});

		it('replaces a connection whose saver LiveKit lists and no node holds', async () => {
			await service.ensureSaver('room-1');

			await service.ensureSaver('room-1');

			expect(service.rooms).toHaveLength(2);
			expect(service.rooms[0].disconnect).toHaveBeenCalledTimes(1);
		});

		it('keeps its connection, and joins nothing, while its saver is connected', async () => {
			await service.ensureSaver('room-1');
			livekitService.isParticipantConnected.mockResolvedValue(true);

			await service.ensureSaver('room-1');

			expect(service.rooms).toHaveLength(1);
			expect(service.rooms[0].disconnect).not.toHaveBeenCalled();
		});

		it('logs the error of a failed connection naming the room, and joins again on the next trigger', async () => {
			const failure = new Error('no WebRTC reach');
			service.nextRoom = () => {
				const room = new FakeRoom();
				room.connect.mockRejectedValueOnce(failure);
				room.disconnect.mockRejectedValueOnce(new Error('handle not found'));
				return room;
			};

			await service.ensureSaver('room-1');

			expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("'room-1'"), failure);
			expect(service.rooms[0].disconnect).toHaveBeenCalled();

			service.nextRoom = () => new FakeRoom();
			await service.ensureSaver('room-1');

			expect(service.rooms[1].textHandler).toBeDefined();
		});

		it('keeps no connection that LiveKit ended right after it connected', async () => {
			service.nextRoom = () => {
				const room = new FakeRoom();
				room.connect.mockImplementationOnce(async () => {
					room.isConnected = false;
				});
				return room;
			};

			await service.ensureSaver('room-1');
			await service.ensureSaver('room-1');

			expect(service.rooms).toHaveLength(2);
			expect(service.rooms[0].textHandler).toBeUndefined();
		});

		it('leaves, storing nothing, a connection that landed in the room a saver created', async () => {
			service.nextRoom = () =>
				Object.assign(new FakeRoom(), { metadata: MeetRoomHelper.CHAT_SAVER_ROOM_METADATA });

			await service.ensureSaver('room-1');

			const [room] = service.rooms;
			expect(room.disconnect).toHaveBeenCalledTimes(1);
			expect(room.textHandler).toBeUndefined();
			expect(chatMessageRepository.save).not.toHaveBeenCalled();
		});

		it('stays in a new meeting of the room that saves its chat, storing under its sid', async () => {
			service.nextRoom = () => Object.assign(new FakeRoom(), { sid: 'RM_meeting-2' });
			await service.ensureSaver('room-1');
			const [room] = service.rooms;
			room.remoteParticipants.set('alice', { name: 'Alice', metadata: memberMetadata({ userId: 'u1' }) });

			room.textHandler!(reader(Promise.resolve('hello')), { identity: 'alice' });
			await settle();

			expect(room.disconnect).not.toHaveBeenCalled();
			expect(chatMessageRepository.save).toHaveBeenCalledWith(
				expect.objectContaining({ meetingId: 'RM_meeting-2' })
			);
		});

		it('leaves a new meeting of the room that does not save its chat', async () => {
			service.nextRoom = () => Object.assign(new FakeRoom(), { metadata: NOT_SAVING });

			await service.ensureSaver('room-1');

			expect(service.rooms[0].disconnect).toHaveBeenCalledTimes(1);
			expect(service.rooms[0].textHandler).toBeUndefined();
		});

		it('leaves when it loses the media server, and joins nothing by itself', async () => {
			await service.ensureSaver('room-1');
			const [first] = service.rooms;

			first.emit('reconnecting');
			await settle();

			expect(first.disconnect).toHaveBeenCalledTimes(1);
			expect(service.rooms).toHaveLength(1);
			expect(livekitService.isParticipantConnected).toHaveBeenCalledTimes(1);

			await service.ensureSaver('room-1');

			expect(service.rooms).toHaveLength(2);
			expect(first.disconnect).toHaveBeenCalledTimes(1);
		});

		it('leaves its successor alone when a connection it replaced loses the media server late', async () => {
			await service.ensureSaver('room-1');
			await service.ensureSaver('room-1');
			const [first, second] = service.rooms;

			first.emit('reconnecting');
			await settle();

			expect(second.disconnect).not.toHaveBeenCalled();

			await service.leave('room-1');

			expect(second.disconnect).toHaveBeenCalledTimes(1);
		});

		it('forgets a connection LiveKit ended, so the next trigger joins again', async () => {
			await service.ensureSaver('room-1');
			service.rooms[0].emit('disconnected', 5);

			await service.ensureSaver('room-1');

			expect(service.rooms).toHaveLength(2);
			expect(service.rooms[0].disconnect).not.toHaveBeenCalled();
		});
	});

	describe('native binding', () => {
		it('is initialized without forwarding its logs, which nothing reads, to every room', () => {
			const livekitInitialize = jest.fn();
			const bindings = jest.requireActual<Record<string, unknown>>('@livekit/rtc-ffi-bindings');
			jest.doMock('@livekit/rtc-ffi-bindings', () => ({ ...bindings, livekitInitialize }));
			const ffiClientPath = join(
				dirname(createRequire(import.meta.url).resolve('@livekit/rtc-node')),
				'ffi_client.cjs'
			);
			const { FfiClient } = jest.requireActual<{ FfiClient: { instance: unknown } }>(ffiClientPath);

			void FfiClient.instance;
			delete (globalThis as { _ffiClientInstance?: unknown })._ffiClientInstance;

			expect(livekitInitialize).toHaveBeenCalledWith(expect.any(Function), false, expect.any(String));
		});
	});

	describe('leaveAll', () => {
		it('disconnects the saver of every meeting this replica saves', async () => {
			await service.ensureSaver('room-1');
			await service.ensureSaver('room-2');

			await service.leaveAll();

			expect(service.rooms.map((room) => room.disconnect.mock.calls.length)).toEqual([1, 1]);
		});

		it('joins nothing once the replica is stopping, though a departure triggers it again', async () => {
			await service.leaveAll();

			await service.ensureSaver('room-1');

			expect(service.rooms).toHaveLength(0);
		});

		it('leaves a meeting it was joining when the replica started stopping', async () => {
			const connected = Promise.withResolvers<void>();
			service.nextRoom = () => {
				const room = new FakeRoom();
				room.connect.mockReturnValueOnce(connected.promise);
				return room;
			};
			const joining = service.ensureSaver('room-1');
			await settle();

			const stopping = service.leaveAll();
			connected.resolve();
			await Promise.all([joining, stopping]);

			expect(service.rooms[0].disconnect).toHaveBeenCalledTimes(1);
			expect(service.rooms[0].textHandler).toBeUndefined();
		});
	});

	describe('leave', () => {
		it('disconnects the saver of the meeting it serves only', async () => {
			await service.ensureSaver('room-1');

			await service.leave('room-1', 'RM_another-meeting');
			expect(service.rooms[0].disconnect).not.toHaveBeenCalled();

			await service.leave('room-1', 'RM_meeting-1');
			expect(service.rooms[0].disconnect).toHaveBeenCalledTimes(1);
		});
	});

	describe('messages', () => {
		let room: FakeRoom;

		beforeEach(async () => {
			await service.ensureSaver('room-1');
			room = service.rooms[0];
			room.remoteParticipants.set('alice', { name: 'Alice', metadata: memberMetadata({ userId: 'u1' }) });
		});

		const receive = async (
			text: Promise<string> | string,
			{ messageId = MESSAGE_ID as string | null, identity = 'alice' } = {}
		) => {
			const stream = reader(Promise.resolve(text), messageId);
			room.textHandler!(stream, { identity });
			await settle();
			return stream;
		};
		const stored = () => chatMessageRepository.save.mock.calls.map(([message]) => message);

		it('stores the message with its sender as LiveKit reports it and confirms it to its sender', async () => {
			await receive('hello');

			expect(stored()).toEqual([
				{
					roomId: 'room-1',
					meetingId: 'RM_meeting-1',
					meetingStartDate: 5000,
					messageId: MESSAGE_ID,
					channel: 'all',
					text: 'hello',
					participant: { identity: 'alice', name: 'Alice', type: MeetParticipantType.USER }
				}
			]);
			expect(frontendEventService.sendChatMessageSavedSignal).toHaveBeenCalledWith('room-1', 'alice', MESSAGE_ID);
		});

		it('takes the start of the meeting from the room creation time when its metadata carries none', async () => {
			const withoutStart = meetMetadata({ enabled: true, persist: true });
			service.nextRoom = () => Object.assign(new FakeRoom(), { metadata: withoutStart });
			await service.ensureSaver('room-2', withoutStart);
			const [, second] = service.rooms;
			second.remoteParticipants.set('alice', { name: 'Alice', metadata: memberMetadata() });

			second.textHandler!(reader(Promise.resolve('hello')), { identity: 'alice' });
			await settle();

			expect(stored()).toEqual([expect.objectContaining({ roomId: 'room-2', meetingStartDate: 7000 })]);
		});

		it.each([
			['a user', { userId: 'u1' }, MeetParticipantType.USER],
			['an identified guest', { memberId: 'm1' }, MeetParticipantType.IDENTIFIED_GUEST],
			['an anonymous participant', {}, MeetParticipantType.ANONYMOUS]
		])('stores the message of %s with its type', async (_, fields, type) => {
			room.remoteParticipants.set('bob', { name: 'Bob', metadata: memberMetadata(fields) });

			await receive('hi', { identity: 'bob' });

			expect(stored()).toEqual([
				expect.objectContaining({ participant: { identity: 'bob', name: 'Bob', type } })
			]);
		});

		it('stores the message of the sender it keeps, under the identity of the stream and not any other the text claims', async () => {
			await receive('I am alice', { identity: 'mallory' });
			expect(stored()).toEqual([]);

			room.remoteParticipants.set('mallory', { name: 'Mallory', metadata: memberMetadata() });
			await receive('I am alice', { identity: 'mallory' });

			expect(stored()).toEqual([
				expect.objectContaining({ participant: expect.objectContaining({ identity: 'mallory' }) })
			]);
		});

		it.each(['$5 off', '$$ROOT', '{ $literal: 1 }'])(
			'stores a text and a sender name starting with $ as sent: %s',
			async (text) => {
				room.remoteParticipants.set('bob', { name: text, metadata: memberMetadata() });

				await receive(text, { identity: 'bob' });

				expect(stored()).toEqual([
					expect.objectContaining({ text, participant: expect.objectContaining({ name: text }) })
				]);
			}
		);

		it('leaves a message of an unknown sender unconfirmed, for its sender to send again', async () => {
			await receive('hello', { identity: 'nobody' });

			expect(stored()).toEqual([]);
			expect(frontendEventService.sendChatMessageSavedSignal).not.toHaveBeenCalled();
		});

		it.each([
			['no id', null],
			['an id that is not a UUID', 'message-1']
		])('drops a message with %s, unconfirmed', async (_, messageId) => {
			await receive('hello', { messageId });

			expect(stored()).toEqual([]);
			expect(frontendEventService.sendChatMessageSavedSignal).not.toHaveBeenCalled();
		});

		it.each([
			['a line break', '\n'],
			['whitespace', ' \t  '],
			['501 characters', 'x'.repeat(501)]
		])('confirms %s without storing it, so it does not hold its sender back', async (_, text) => {
			await receive(text);

			expect(stored()).toEqual([]);
			expect(frontendEventService.sendChatMessageSavedSignal).toHaveBeenCalledWith('room-1', 'alice', MESSAGE_ID);
		});

		it('stores a message of exactly 500 characters', async () => {
			await receive('x'.repeat(500));

			expect(stored()).toHaveLength(1);
		});

		it('drops a stream the binding ended with an error because it was over 2,000 bytes, unconfirmed', async () => {
			const stream = reader(Promise.reject(new Error('stream payload exceeds the maximum size')));
			room.textHandler!(stream, { identity: 'alice' });
			await settle();

			expect(stored()).toEqual([]);
			expect(frontendEventService.sendChatMessageSavedSignal).not.toHaveBeenCalled();
			expect(stream.close).toHaveBeenCalled();
		});

		it('stops reading a stream that has not ended after 10 seconds and drops it, unconfirmed', async () => {
			jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
			const stream = reader(new Promise<string>(() => {}));

			room.textHandler!(stream, { identity: 'alice' });
			await jest.advanceTimersByTimeAsync(ms(INTERNAL_CONFIG.CHAT_SAVER_STREAM_TIMEOUT) - 1);
			expect(stream.close).not.toHaveBeenCalled();
			await jest.advanceTimersByTimeAsync(1);
			await settle();

			expect(stream.close).toHaveBeenCalledTimes(1);
			expect(stored()).toEqual([]);
			expect(frontendEventService.sendChatMessageSavedSignal).not.toHaveBeenCalled();
		});

		it('sends no confirmation when the write fails, and stores the resend', async () => {
			chatMessageRepository.save.mockRejectedValueOnce(new Error('MongoDB down'));

			await receive('hello');
			expect(frontendEventService.sendChatMessageSavedSignal).not.toHaveBeenCalled();

			await receive('hello');
			expect(frontendEventService.sendChatMessageSavedSignal).toHaveBeenCalledTimes(1);
		});

		it('sends the chatMessageReceived webhook with the message as stored, once the write succeeds', async () => {
			await receive('hello');

			expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledTimes(1);
			expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledWith({
				roomId: 'room-1',
				meetingId: 'RM_meeting-1',
				meetingStartDate: 5000,
				messageId: MESSAGE_ID,
				channel: 'all',
				sendDate: 9000,
				text: 'hello',
				participant: { identity: 'alice', name: 'Alice', type: MeetParticipantType.USER }
			});
		});

		it('sends no webhook for a message sent again, which is confirmed all the same', async () => {
			chatMessageRepository.save.mockResolvedValueOnce(undefined);

			await receive('hello');

			expect(webhookDispatcher.sendChatMessageReceivedWebhook).not.toHaveBeenCalled();
			expect(frontendEventService.sendChatMessageSavedSignal).toHaveBeenCalledWith('room-1', 'alice', MESSAGE_ID);
		});

		it('sends no webhook when the write fails or the text is refused', async () => {
			chatMessageRepository.save.mockRejectedValueOnce(new Error('MongoDB down'));

			await receive('hello');
			await receive('x'.repeat(501));

			expect(webhookDispatcher.sendChatMessageReceivedWebhook).not.toHaveBeenCalled();
		});

		it('keeps the same message id of two senders apart', async () => {
			room.remoteParticipants.set('bob', { name: 'Bob', metadata: memberMetadata() });

			await receive('from alice');
			await receive('from bob', { identity: 'bob' });

			expect(
				stored().map((message) => (message as { participant: { identity: string } }).participant.identity)
			).toEqual(['alice', 'bob']);
			expect(frontendEventService.sendChatMessageSavedSignal.mock.calls).toEqual([
				['room-1', 'alice', MESSAGE_ID],
				['room-1', 'bob', MESSAGE_ID]
			]);
		});

		describe('saving limit', () => {
			const ids = (count: number) =>
				Array.from({ length: count }, (_, index) => MESSAGE_ID.replace(/.$/, String(index)));
			const withBurst = (burst: number) =>
				setInternalConfig({ CHAT_SAVE_BURST: burst, CHAT_SAVE_RATE_PER_SECOND: 0.000001 });

			it('neither stores, confirms nor announces a message over the limit, closing its reader', async () => {
				withBurst(2);
				const streams: Awaited<ReturnType<typeof receive>>[] = [];

				for (const id of ids(5)) streams.push(await receive(`hello ${id}`, { messageId: id }));

				expect(stored().map((message) => (message as { messageId: string }).messageId)).toEqual(
					ids(5).slice(0, 2)
				);
				expect(frontendEventService.sendChatMessageSavedSignal.mock.calls.map(([, , id]) => id)).toEqual(
					ids(5).slice(0, 2)
				);
				expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledTimes(2);
				expect(streams.map((stream) => stream.close.mock.calls.length)).toEqual([0, 0, 1, 1, 1]);
			});

			it('warns once for the sender and the connection', async () => {
				withBurst(1);

				for (const id of ids(3)) await receive('hello', { messageId: id });

				expect(logger.warn).toHaveBeenCalledTimes(1);
				expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("'alice'"));
			});

			it('counts a message sent again', async () => {
				withBurst(1);

				await receive('hello');
				await receive('hello');
				await receive('another', { messageId: ids(1)[0] });

				expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);
			});

			it('stores the messages of another sender', async () => {
				withBurst(1);
				room.remoteParticipants.set('bob', { name: 'Bob', metadata: memberMetadata() });
				const [one, two, three] = ids(3);
				await receive('one', { messageId: one });
				await receive('two', { messageId: two });

				await receive('from bob', { identity: 'bob', messageId: three });

				expect(frontendEventService.sendChatMessageSavedSignal.mock.calls).toEqual([
					['room-1', 'alice', one],
					['room-1', 'bob', three]
				]);
			});
		});
	});
});

/**
 * The write is one upsert whose stage reads a string starting with `$` as a field path unless it is
 * wrapped in `$literal`, and whose filter lets only a message not stored yet through, so a resend
 * finds nothing to update, tries an insert and fails on the unique key.
 */
describe('ChatMessageRepository.save', () => {
	const message = {
		roomId: 'room-1',
		meetingId: 'RM_1',
		meetingStartDate: 5000,
		messageId: MESSAGE_ID,
		channel: 'all' as const,
		text: '$5 off',
		participant: { identity: 'alice', name: '$$ROOT', type: MeetParticipantType.USER }
	};
	const repository = new ChatMessageRepository(logger as unknown as LoggerService);
	let findOneAndUpdate: jest.SpiedFunction<typeof MeetChatMessageModel.findOneAndUpdate>;

	const failingWith = (error: unknown) => {
		findOneAndUpdate.mockReturnValue({
			exec: async () => {
				throw error;
			}
		} as never);
	};

	beforeEach(() => {
		jest.clearAllMocks();
		findOneAndUpdate = jest
			.spyOn(MeetChatMessageModel, 'findOneAndUpdate')
			.mockReturnValue({ exec: async () => ({ ...message, sendDate: 9000, schemaVersion: 1 }) } as never);
	});

	afterEach(() => {
		findOneAndUpdate.mockRestore();
	});

	it('wraps every value of the stage but the send date in $literal, and takes the send date from MongoDB', async () => {
		await repository.save(message);

		const [filter, pipeline, options] = findOneAndUpdate.mock.calls[0] as unknown as [
			Record<string, unknown>,
			[{ $set: Record<string, unknown> }],
			Record<string, unknown>
		];
		expect(filter).toEqual({
			roomId: 'room-1',
			'participant.identity': 'alice',
			messageId: MESSAGE_ID,
			sendDate: { $exists: false }
		});
		expect(options).toMatchObject({ upsert: true, updatePipeline: true, returnDocument: 'after' });
		expect(pipeline).toHaveLength(1);
		const { sendDate, ...values } = pipeline[0].$set;
		expect(sendDate).toEqual({ $toLong: '$$NOW' });
		expect(values).toEqual(
			Object.fromEntries(
				Object.entries({ ...message, schemaVersion: INTERNAL_CONFIG.CHAT_MESSAGE_SCHEMA_VERSION }).map(
					([field, value]) => [field, { $literal: value }]
				)
			)
		);
	});

	it('returns the message as stored, with the send date MongoDB gave it and no persistence field', async () => {
		await expect(repository.save(message)).resolves.toEqual({ ...message, sendDate: 9000 });
	});

	it('returns nothing for a message that is already stored, a resend', async () => {
		failingWith(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }));

		await expect(repository.save(message)).resolves.toBeUndefined();
	});

	it('fails on any other error, so the message stays unconfirmed', async () => {
		failingWith(new Error('connection lost'));

		await expect(repository.save(message)).rejects.toThrow('connection lost');
	});
});
