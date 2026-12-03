import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { MeetParticipantType } from '@openvidu-meet/typings';
import { ChatMessageStoreService } from '../../../src/services/chat-message-store.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const MESSAGE_ID = '3f2b8f0e-5a7c-4a8e-9a43-8f6f0c3f6a11';
const meeting = { roomId: 'room-1', meetingId: 'RM_meeting-1', meetingStartDate: 5000 };
const alice = { identity: 'alice', name: 'Alice', type: MeetParticipantType.USER };

describe('ChatMessageStoreService', () => {
	let chatMessageRepository: { save: jest.Mock<(message: unknown) => Promise<MeetChatMessage | undefined>> };
	let webhookDispatcher: { sendChatMessageReceivedWebhook: jest.Mock<(message: MeetChatMessage) => void> };
	let service: ChatMessageStoreService;

	beforeEach(() => {
		jest.clearAllMocks();
		chatMessageRepository = {
			save: jest.fn(async (message: unknown) => ({ ...(message as object), sendDate: 9000 }) as MeetChatMessage)
		};
		webhookDispatcher = { sendChatMessageReceivedWebhook: jest.fn() };
		service = new ChatMessageStoreService(
			logger as unknown as LoggerService,
			chatMessageRepository as never,
			webhookDispatcher as never
		);
	});

	it('stores the message under its meeting and sender, sends its webhook and asks to confirm it', async () => {
		await expect(service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'hello' })).resolves.toBe(true);

		const message = {
			...meeting,
			messageId: MESSAGE_ID,
			channel: 'all' as const,
			text: 'hello',
			participant: alice
		};
		expect(chatMessageRepository.save).toHaveBeenCalledWith(message);
		expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledWith({ ...message, sendDate: 9000 });
	});

	it('asks to confirm a message already stored, without a second webhook', async () => {
		chatMessageRepository.save.mockResolvedValueOnce(undefined);

		await expect(service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'hello' })).resolves.toBe(true);
		expect(webhookDispatcher.sendChatMessageReceivedWebhook).not.toHaveBeenCalled();
	});

	it.each(['message-1', '', '3f2b8f0e-5a7c-4a8e-9a43-8f6f0c3f6a1'])(
		'drops a message whose id is %p, unconfirmed',
		async (messageId) => {
			await expect(service.store(meeting, alice, { messageId, text: 'hello' })).resolves.toBe(false);
			expect(chatMessageRepository.save).not.toHaveBeenCalled();
		}
	);

	it.each([
		['a line break', '\n'],
		['whitespace', ' \t  '],
		['501 characters', 'x'.repeat(501)]
	])('asks to confirm %s without storing it', async (_, text) => {
		await expect(service.store(meeting, alice, { messageId: MESSAGE_ID, text })).resolves.toBe(true);
		expect(chatMessageRepository.save).not.toHaveBeenCalled();
		expect(webhookDispatcher.sendChatMessageReceivedWebhook).not.toHaveBeenCalled();
	});

	it('stores a message of exactly 500 characters', async () => {
		await service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'x'.repeat(500) });

		expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);
	});

	it('leaves a message whose write fails unconfirmed, with no webhook', async () => {
		chatMessageRepository.save.mockRejectedValueOnce(new Error('MongoDB down'));

		await expect(service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'hello' })).resolves.toBe(false);
		expect(webhookDispatcher.sendChatMessageReceivedWebhook).not.toHaveBeenCalled();
	});
});
