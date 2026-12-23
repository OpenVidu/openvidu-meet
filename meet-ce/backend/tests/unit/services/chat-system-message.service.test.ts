import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage, MeetRecordingInfo } from '@openvidu-meet/typings';
import type { Room } from 'livekit-server-sdk';
import { MEET_ENV } from '../../../src/environment.js';
import type { OpenViduMeetError } from '../../../src/models/error.model.js';
import type { ChatMessageRepository } from '../../../src/repositories/chat-message.repository.js';
import type { RoomRepository } from '../../../src/repositories/room.repository.js';
import { ChatSystemMessageService } from '../../../src/services/chat-system-message.service.js';
import type { FrontendEventService } from '../../../src/services/frontend-event.service.js';
import { LiveKitService } from '../../../src/services/livekit.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';
import type { WebhookDispatcherService } from '../../../src/services/webhook-dispatcher.service.js';

const ROOM_ID = 'room-1';
const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, verbose: () => {} };
const refused = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });

const meetingMetadata = (chat: { enabled: boolean; persist: boolean }, e2ee = false, createdBy = MEET_ENV.NAME_ID) =>
	JSON.stringify({ createdBy, startDate: 5000, roomOptions: { config: { chat, e2ee: { enabled: e2ee } } } });
const SAVING = meetingMetadata({ enabled: true, persist: true });
const NOT_SAVING = meetingMetadata({ enabled: true, persist: false });

type Setup = {
	meeting?: Partial<Room> | null;
	listRooms?: () => Promise<Partial<Room>[]>;
	chatEnabled?: boolean;
	roomExists?: boolean;
	save?: (message: unknown) => Promise<MeetChatMessage | undefined>;
};

const build = ({
	meeting = { sid: 'RM_1', metadata: SAVING, creationTime: 7n },
	listRooms,
	chatEnabled = true,
	roomExists = true,
	save
}: Setup = {}) => {
	const livekitService = new LiveKitService(logger as unknown as LoggerService);
	(livekitService as unknown as { lk: unknown }).lk = {
		room: { listRooms: listRooms ?? (async () => (meeting ? [meeting] : [])) }
	};
	const findByRoomId = jest.fn(async () => (roomExists ? { config: { chat: { enabled: chatEnabled } } } : null));
	const storeMessage = jest.fn(
		save ?? (async (message: unknown) => ({ ...(message as object), sendDate: 9000 }) as MeetChatMessage)
	);
	const sendChatSystemMessageSignal = jest.fn(async (_message: MeetChatMessage) => {});
	const sendChatMessageReceivedWebhooks = jest.fn((_messages: MeetChatMessage[]) => {});
	const service = new ChatSystemMessageService(
		logger as unknown as LoggerService,
		{ findByRoomId } as unknown as RoomRepository,
		livekitService,
		{ save: storeMessage } as unknown as ChatMessageRepository,
		{ sendChatSystemMessageSignal } as unknown as FrontendEventService,
		{ sendChatMessageReceivedWebhooks } as unknown as WebhookDispatcherService
	);

	return { service, storeMessage, sendChatSystemMessageSignal, sendChatMessageReceivedWebhooks };
};

const outcome = (call: Promise<unknown>) =>
	call.then(
		() => 'sent',
		(error: OpenViduMeetError) => `${error.statusCode} ${error.message}`
	);

describe('ChatSystemMessageService.send', () => {
	it('stores the message of a meeting that saves its chat and sends it once to its topic', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal, sendChatMessageReceivedWebhooks } = build();

		const message = await service.send(ROOM_ID, 'The session ends in 5 minutes');

		expect(message).toEqual({
			messageId: expect.stringMatching(/^[0-9a-f-]{36}$/),
			roomId: ROOM_ID,
			meetingId: 'RM_1',
			meetingStartDate: 5000,
			channel: 'all',
			sendDate: 9000,
			text: 'The session ends in 5 minutes',
			participant: { type: 'system' }
		});
		expect(storeMessage).toHaveBeenCalledTimes(1);
		expect(sendChatSystemMessageSignal).toHaveBeenCalledTimes(1);
		expect(sendChatSystemMessageSignal).toHaveBeenCalledWith(message);
		expect(sendChatMessageReceivedWebhooks).toHaveBeenCalledWith([message]);
	});

	it('stores a message for the moderators with its chat, sends its webhook and delivers it, with no moderator in the meeting', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal, sendChatMessageReceivedWebhooks } = build();

		const message = await service.send(ROOM_ID, 'Two people are waiting', 'moderators');

		expect(message.channel).toBe('moderators');
		expect(storeMessage).toHaveBeenCalledWith(expect.objectContaining({ channel: 'moderators' }));
		expect(sendChatSystemMessageSignal).toHaveBeenCalledWith(message);
		expect(sendChatMessageReceivedWebhooks).toHaveBeenCalledWith([message]);
	});

	it('stores nothing and sends no webhook in a meeting that does not save its chat, but delivers it', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal, sendChatMessageReceivedWebhooks } = build({
			meeting: { sid: 'RM_1', metadata: NOT_SAVING, creationTime: 7n }
		});

		const message = await service.send(ROOM_ID, 'hello');

		expect(storeMessage).not.toHaveBeenCalled();
		expect(sendChatMessageReceivedWebhooks).not.toHaveBeenCalled();
		expect(message.sendDate).toBeGreaterThan(0);
		expect(sendChatSystemMessageSignal).toHaveBeenCalledWith(message);
	});

	it('stores nothing in an encrypted meeting, but delivers it', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal } = build({
			meeting: {
				sid: 'RM_1',
				metadata: meetingMetadata({ enabled: true, persist: true }, true),
				creationTime: 7n
			}
		});

		await service.send(ROOM_ID, 'hello');

		expect(storeMessage).not.toHaveBeenCalled();
		expect(sendChatSystemMessageSignal).toHaveBeenCalledTimes(1);
	});

	it('answers 500 and delivers nothing when a saving meeting cannot store the message', async () => {
		const { service, sendChatSystemMessageSignal, sendChatMessageReceivedWebhooks } = build({
			save: async () => {
				throw new Error('MongoDB down');
			}
		});

		await expect(service.send(ROOM_ID, 'hello')).rejects.toThrow('MongoDB down');
		expect(sendChatSystemMessageSignal).not.toHaveBeenCalled();
		expect(sendChatMessageReceivedWebhooks).not.toHaveBeenCalled();
	});

	it('gives each call a new message id', async () => {
		const { service } = build();

		const [first, second] = [await service.send(ROOM_ID, 'same'), await service.send(ROOM_ID, 'same')];

		expect(first.messageId).not.toBe(second.messageId);
	});

	it('answers 404 for a room that does not exist', async () => {
		const { service } = build({ roomExists: false });

		expect(await outcome(service.send(ROOM_ID, 'hello'))).toMatch(/^404 /);
	});

	it('answers 404 without a meeting running', async () => {
		const { service, storeMessage } = build({ meeting: null });

		expect(await outcome(service.send(ROOM_ID, 'hello'))).toBe("404 Room 'room-1' has no active meeting");
		expect(storeMessage).not.toHaveBeenCalled();
	});

	it('answers 404 for a LiveKit room that is not a Meet meeting', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal } = build({
			meeting: {
				sid: 'RM_1',
				metadata: meetingMetadata({ enabled: true, persist: true }, false, 'other'),
				creationTime: 7n
			}
		});

		expect(await outcome(service.send(ROOM_ID, 'hello'))).toBe("404 Room 'room-1' has no active meeting");
		expect(storeMessage).not.toHaveBeenCalled();
		expect(sendChatSystemMessageSignal).not.toHaveBeenCalled();
	});

	it('answers 409 and delivers nothing when the chat of the room is disabled', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal } = build({ chatEnabled: false });

		expect(await outcome(service.send(ROOM_ID, 'hello'))).toBe("409 Chat is disabled for room 'room-1'");
		expect(storeMessage).not.toHaveBeenCalled();
		expect(sendChatSystemMessageSignal).not.toHaveBeenCalled();
	});

	it('answers 503 when the media server refuses the connection', async () => {
		const { service, storeMessage } = build({
			listRooms: async () => {
				throw refused();
			}
		});

		expect(await outcome(service.send(ROOM_ID, 'hello'))).toBe('503 LiveKit is not available');
		expect(storeMessage).not.toHaveBeenCalled();
	});
});

describe('ChatSystemMessageService.announceRecording', () => {
	const recording = { recordingId: 'room-1--EG_1--uid', roomId: ROOM_ID } as MeetRecordingInfo;
	const original = { baseUrl: MEET_ENV.BASE_URL, basePath: MEET_ENV.BASE_PATH };

	afterEach(() => {
		Object.assign(MEET_ENV, { BASE_URL: original.baseUrl, BASE_PATH: original.basePath });
	});

	it('stores and sends to the chat with everyone the notice with the full link when MEET_BASE_URL is set', async () => {
		Object.assign(MEET_ENV, { BASE_URL: 'https://example.com', BASE_PATH: '/meet' });
		const { service, storeMessage, sendChatSystemMessageSignal, sendChatMessageReceivedWebhooks } = build();

		await service.announceRecording(recording);

		const sent = sendChatSystemMessageSignal.mock.calls[0][0];
		expect(sent).toMatchObject({
			roomId: ROOM_ID,
			meetingId: 'RM_1',
			channel: 'all',
			text: 'Recording finished: https://example.com/meet/recording/room-1--EG_1--uid',
			participant: { type: 'system' }
		});
		expect(storeMessage).toHaveBeenCalledTimes(1);
		expect(sendChatMessageReceivedWebhooks).toHaveBeenCalledWith([sent]);
	});

	it('links the path of the recording view page without MEET_BASE_URL', async () => {
		Object.assign(MEET_ENV, { BASE_URL: '', BASE_PATH: '/meet' });
		const { service, sendChatSystemMessageSignal } = build({ meeting: { sid: 'RM_1', metadata: NOT_SAVING } });

		await service.announceRecording(recording);

		expect(sendChatSystemMessageSignal.mock.calls[0][0].text).toBe(
			'Recording finished: /meet/recording/room-1--EG_1--uid'
		);
	});

	it.each([
		['the meeting has ended', { meeting: null }],
		['the room has a LiveKit room that is not a Meet meeting', { meeting: { sid: 'RM_X', metadata: '{}' } }],
		['the chat is disabled', { chatEnabled: false }],
		['the meeting running started after the recording', { recordingStart: 4000 }],
		['the room no longer exists', { roomExists: false }]
	])(
		'sends and stores nothing when %s',
		async (_case, { recordingStart = 6000, ...setup }: Setup & { recordingStart?: number }) => {
			const { service, storeMessage, sendChatSystemMessageSignal } = build(setup);

			await service.announceRecording({ ...recording, startDate: recordingStart });

			expect(storeMessage).not.toHaveBeenCalled();
			expect(sendChatSystemMessageSignal).not.toHaveBeenCalled();
		}
	);
});
