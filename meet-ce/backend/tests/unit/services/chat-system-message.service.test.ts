import { describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import { MEET_PERMISSION_KEYS, MeetRoomMemberUIBadge } from '@openvidu-meet/typings';
import type { ParticipantInfo, Room } from 'livekit-server-sdk';
import { MEET_ENV } from '../../../src/environment.js';
import type { OpenViduMeetError } from '../../../src/models/error.model.js';
import type { ChatMessageRepository } from '../../../src/repositories/chat-message.repository.js';
import { ChatSystemMessageService } from '../../../src/services/chat-system-message.service.js';
import type { FrontendEventService } from '../../../src/services/frontend-event.service.js';
import { LiveKitService } from '../../../src/services/livekit.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';
import type { RoomService } from '../../../src/services/room.service.js';
import type { WebhookDispatcherService } from '../../../src/services/webhook-dispatcher.service.js';

const ROOM_ID = 'room-1';
const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, verbose: () => {} };
const refused = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });

const allPermissions = Object.fromEntries(
	MEET_PERMISSION_KEYS.map((key) => [key, true])
) as unknown as MeetRoomMemberPermissions;
const participant = (identity: string, permissions: Partial<MeetRoomMemberPermissions> = {}) =>
	({
		identity,
		metadata: JSON.stringify({
			iat: 1,
			roomId: ROOM_ID,
			permissions: { ...allPermissions, ...permissions },
			badge: MeetRoomMemberUIBadge.OTHER
		})
	}) as ParticipantInfo;

const meetingMetadata = (chat: { enabled: boolean; persist: boolean }, e2ee = false, createdBy = MEET_ENV.NAME_ID) =>
	JSON.stringify({ createdBy, startDate: 5000, roomOptions: { config: { chat, e2ee: { enabled: e2ee } } } });
const SAVING = meetingMetadata({ enabled: true, persist: true });
const NOT_SAVING = meetingMetadata({ enabled: true, persist: false });

type Setup = {
	meeting?: Partial<Room> | null;
	listRooms?: () => Promise<Partial<Room>[]>;
	participants?: ParticipantInfo[] | Error;
	chatEnabled?: boolean;
	save?: (message: unknown) => Promise<MeetChatMessage | undefined>;
};

const build = ({
	meeting = { sid: 'RM_1', metadata: SAVING, creationTime: 7n },
	listRooms,
	participants = [],
	chatEnabled = true,
	save
}: Setup = {}) => {
	const livekitService = new LiveKitService(logger as unknown as LoggerService);
	const listParticipants = jest.fn(async () => {
		if (participants instanceof Error) throw participants;
		return participants;
	});
	(livekitService as unknown as { lk: unknown }).lk = {
		room: { listRooms: listRooms ?? (async () => (meeting ? [meeting] : [])), listParticipants }
	};
	const getMeetRoom = jest.fn(async () => ({ config: { chat: { enabled: chatEnabled } } }));
	const storeMessage = jest.fn(
		save ?? (async (message: unknown) => ({ ...(message as object), sendDate: 9000 }) as MeetChatMessage)
	);
	const sendChatSystemMessageSignal = jest.fn(async (_identities: string[], _message: MeetChatMessage) => {});
	const sendChatMessageReceivedWebhook = jest.fn((_message: MeetChatMessage) => {});
	const service = new ChatSystemMessageService(
		logger as unknown as LoggerService,
		{ getMeetRoom } as unknown as RoomService,
		livekitService,
		{ save: storeMessage } as unknown as ChatMessageRepository,
		{ sendChatSystemMessageSignal } as unknown as FrontendEventService,
		{ sendChatMessageReceivedWebhook } as unknown as WebhookDispatcherService
	);

	return { service, storeMessage, sendChatSystemMessageSignal, sendChatMessageReceivedWebhook };
};

const outcome = (call: Promise<unknown>) =>
	call.then(
		() => 'sent',
		(error: OpenViduMeetError) => `${error.statusCode} ${error.message}`
	);

describe('ChatSystemMessageService.send', () => {
	it('stores the message of a meeting that saves its chat and delivers it only to the identities holding chatRead', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal, sendChatMessageReceivedWebhook } = build({
			participants: [
				participant('alice'),
				participant('bob', { chatRead: true }),
				participant('carol', { chatRead: false }),
				{ identity: 'saver' } as ParticipantInfo
			]
		});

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
		expect(sendChatSystemMessageSignal).toHaveBeenCalledWith(['alice', 'bob'], message);
		expect(sendChatMessageReceivedWebhook).toHaveBeenCalledWith(message);
	});

	it('stores nothing and sends no webhook in a meeting that does not save its chat, but delivers it', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal, sendChatMessageReceivedWebhook } = build({
			meeting: { sid: 'RM_1', metadata: NOT_SAVING, creationTime: 7n },
			participants: [participant('alice')]
		});

		const message = await service.send(ROOM_ID, 'hello');

		expect(storeMessage).not.toHaveBeenCalled();
		expect(sendChatMessageReceivedWebhook).not.toHaveBeenCalled();
		expect(message.sendDate).toBeGreaterThan(0);
		expect(sendChatSystemMessageSignal).toHaveBeenCalledWith(['alice'], message);
	});

	it('stores nothing in an encrypted meeting, but delivers it', async () => {
		const { service, storeMessage, sendChatSystemMessageSignal } = build({
			meeting: {
				sid: 'RM_1',
				metadata: meetingMetadata({ enabled: true, persist: true }, true),
				creationTime: 7n
			},
			participants: [participant('alice')]
		});

		await service.send(ROOM_ID, 'hello');

		expect(storeMessage).not.toHaveBeenCalled();
		expect(sendChatSystemMessageSignal).toHaveBeenCalledTimes(1);
	});

	it('sends no signal when no participant holds chatRead, since no destination would reach everyone', async () => {
		const { service, sendChatSystemMessageSignal } = build({
			participants: [participant('alice', { chatRead: false }), { identity: 'saver' } as ParticipantInfo]
		});

		await expect(service.send(ROOM_ID, 'hello')).resolves.toMatchObject({ text: 'hello' });
		expect(sendChatSystemMessageSignal).not.toHaveBeenCalled();
	});

	it('answers 500 and delivers nothing when a saving meeting cannot store the message', async () => {
		const { service, sendChatSystemMessageSignal, sendChatMessageReceivedWebhook } = build({
			participants: [participant('alice')],
			save: async () => {
				throw new Error('MongoDB down');
			}
		});

		await expect(service.send(ROOM_ID, 'hello')).rejects.toThrow('MongoDB down');
		expect(sendChatSystemMessageSignal).not.toHaveBeenCalled();
		expect(sendChatMessageReceivedWebhook).not.toHaveBeenCalled();
	});

	it('still returns a stored message, and sends its webhook, when listing the participants fails', async () => {
		const { service, sendChatSystemMessageSignal, sendChatMessageReceivedWebhook } = build({
			participants: new Error('LiveKit down')
		});

		await expect(service.send(ROOM_ID, 'hello')).resolves.toMatchObject({ sendDate: 9000 });
		expect(sendChatSystemMessageSignal).not.toHaveBeenCalled();
		expect(sendChatMessageReceivedWebhook).toHaveBeenCalledTimes(1);
	});

	it('fails, as nothing was stored or delivered, when listing the participants fails in a meeting that does not save', async () => {
		const { service, sendChatSystemMessageSignal } = build({
			meeting: { sid: 'RM_1', metadata: NOT_SAVING, creationTime: 7n },
			participants: new Error('LiveKit down')
		});

		await expect(service.send(ROOM_ID, 'hello')).rejects.toBeDefined();
		expect(sendChatSystemMessageSignal).not.toHaveBeenCalled();
	});

	it('gives each call a new message id', async () => {
		const { service } = build();

		const [first, second] = [await service.send(ROOM_ID, 'same'), await service.send(ROOM_ID, 'same')];

		expect(first.messageId).not.toBe(second.messageId);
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

	it('stores the message from any replica, never through the chat saver of the meeting', async () => {
		const { service, storeMessage } = build();

		await service.send(ROOM_ID, 'hello');

		expect(storeMessage).toHaveBeenCalledWith(
			expect.objectContaining({ roomId: ROOM_ID, meetingId: 'RM_1', participant: { type: 'system' } })
		);
	});
});
