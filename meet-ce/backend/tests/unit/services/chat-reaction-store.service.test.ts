import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { MeetParticipantType, MeetReaction } from '@openvidu-meet/typings';
import { ChatReactionStoreService } from '../../../src/services/chat-reaction-store.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const meeting = { roomId: 'room-1', meetingId: 'RM_meeting-1', meetingStartDate: 5000 };
const bob = { participantIdentity: 'bob', participantName: 'Bob', type: MeetParticipantType.USER };
const change = { messageId: 'id-1', sender: 'alice', reaction: MeetReaction.THUMBS_UP, remove: false };
const key = { roomId: 'room-1', sender: 'alice', messageId: 'id-1' };
const message = {
	roomId: 'room-1',
	meetingId: 'RM_earlier',
	messageId: 'id-1',
	reactions: [{ reaction: 'thumbs_up', participants: [{ participantIdentity: 'bob', participantName: 'Bob' }] }]
} as MeetChatMessage;

describe('ChatReactionStoreService', () => {
	let chatMessageRepository: {
		updateReaction: jest.Mock<(...args: unknown[]) => Promise<MeetChatMessage | undefined>>;
		messageExists: jest.Mock<(key: unknown) => Promise<boolean>>;
	};
	let webhookDispatcher: { sendChatMessageReactionsChangedWebhook: jest.Mock<(message: MeetChatMessage) => void> };
	let service: ChatReactionStoreService;

	beforeEach(() => {
		jest.clearAllMocks();
		chatMessageRepository = {
			updateReaction: jest.fn(async () => message),
			messageExists: jest.fn(async () => true)
		};
		webhookDispatcher = { sendChatMessageReactionsChangedWebhook: jest.fn() };
		service = new ChatReactionStoreService(
			logger as unknown as LoggerService,
			chatMessageRepository as never,
			webhookDispatcher as never
		);
	});

	it('adds the reaction as the authenticated participant, confirms it and sends the webhook with the message stored', async () => {
		await expect(service.apply(meeting, bob, change)).resolves.toBe('confirmed');

		expect(chatMessageRepository.updateReaction).toHaveBeenCalledWith(
			key,
			{ reaction: 'thumbs_up', participantIdentity: 'bob', participantName: 'Bob' },
			false
		);
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).toHaveBeenCalledTimes(1);
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).toHaveBeenCalledWith(message);
	});

	it('removes the reaction when the change says so, and keeps no name for a participant who has none', async () => {
		await service.apply(meeting, { ...bob, participantName: undefined }, { ...change, remove: true });

		expect(chatMessageRepository.updateReaction).toHaveBeenCalledWith(
			key,
			{ reaction: 'thumbs_up', participantIdentity: 'bob' },
			true
		);
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).toHaveBeenCalledTimes(1);
	});

	it.each([
		['an add sent again', false],
		['a remove sent again', true]
	])('confirms %s without a second webhook', async (_, remove) => {
		chatMessageRepository.updateReaction.mockResolvedValue(undefined);

		await expect(service.apply(meeting, bob, { ...change, remove })).resolves.toBe('confirmed');

		expect(chatMessageRepository.messageExists).toHaveBeenCalledWith(key);
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
	});

	it('answers missing for a message that is not stored, a system message included, and sends no webhook', async () => {
		chatMessageRepository.updateReaction.mockResolvedValue(undefined);
		chatMessageRepository.messageExists.mockResolvedValue(false);

		await expect(service.apply(meeting, bob, change)).resolves.toBe('missing');
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
	});

	it.each([
		['a reaction that is not one of the eight', { reaction: '👍' }],
		['no reaction', { reaction: undefined }],
		['a message id that is not a string', { messageId: 1 }],
		['a sender that is not a string', { sender: null }]
	])('confirms a change with %s without storing it', async (_, invalid) => {
		await expect(service.apply(meeting, bob, { ...change, ...invalid })).resolves.toBe('confirmed');

		expect(chatMessageRepository.updateReaction).not.toHaveBeenCalled();
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
	});

	it.each([
		['write', () => chatMessageRepository.updateReaction.mockRejectedValue(new Error('MongoDB down'))],
		['read', () => chatMessageRepository.messageExists.mockRejectedValue(new Error('MongoDB down'))]
	])('leaves the change unconfirmed, and logs it, when the %s fails', async (kind, arrange) => {
		chatMessageRepository.updateReaction.mockResolvedValue(undefined);
		arrange();

		await expect(service.apply(meeting, bob, change)).resolves.toBe('failed');

		expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("'bob'"), expect.any(Error));
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
	});
});
