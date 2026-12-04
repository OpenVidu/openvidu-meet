import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { MeetParticipantType } from '@openvidu-meet/typings';
import { ChatMessageStoreService } from '../../../src/services/chat-message-store.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const MESSAGE_ID = '3f2b8f0e-5a7c-4a8e-9a43-8f6f0c3f6a11';
const meeting = { roomId: 'room-1', meetingId: 'RM_meeting-1', meetingStartDate: 5000 };
const alice = { identity: 'alice', name: 'Alice', type: MeetParticipantType.USER };
const bob = { identity: 'bob', name: 'Bob', type: MeetParticipantType.USER };
const carol = { identity: 'carol', name: 'Carol', type: MeetParticipantType.USER };
const ids = ['a1', 'b1', 'c1', 'a2'].map((suffix) => `3f2b8f0e-5a7c-4a8e-9a43-8f6f0c3f6${suffix.padEnd(3, '0')}`);
type SaveManyResult = { inserted: MeetChatMessage[]; failedIndexes: Set<number> };

const stored = (message: unknown) => ({ ...(message as object), sendDate: 9000 }) as MeetChatMessage;

describe('ChatMessageStoreService', () => {
	let chatMessageRepository: {
		save: jest.Mock<(message: unknown) => Promise<MeetChatMessage | undefined>>;
		saveMany: jest.Mock<(messages: Array<{ messageId: string }>) => Promise<SaveManyResult>>;
	};
	let webhookDispatcher: { sendChatMessageReceivedWebhook: jest.Mock<(message: MeetChatMessage) => void> };
	let service: ChatMessageStoreService;

	beforeEach(() => {
		jest.clearAllMocks();
		chatMessageRepository = {
			save: jest.fn(async (message: unknown) => stored(message)),
			saveMany: jest.fn(async (messages) => ({
				inserted: messages.map(stored),
				failedIndexes: new Set<number>()
			}))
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

	describe('grouped writes', () => {
		let firstWrite: PromiseWithResolvers<MeetChatMessage | undefined>;

		const store = (sender: typeof alice, messageId: string) =>
			service.store(meeting, sender, { messageId, text: `from ${sender.identity}` });

		const startFirstWrite = () => {
			firstWrite = Promise.withResolvers();
			chatMessageRepository.save.mockReturnValueOnce(firstWrite.promise);
			return store(alice, ids[0]);
		};

		it('writes a lone message at once with save, never with saveMany', async () => {
			await store(alice, ids[0]);

			expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);
			expect(chatMessageRepository.saveMany).not.toHaveBeenCalled();
		});

		it('writes together the messages that arrive while a write is in flight, with one webhook each', async () => {
			const first = startFirstWrite();
			const second = store(bob, ids[1]);
			const third = store(carol, ids[2]);

			expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);
			expect(chatMessageRepository.saveMany).not.toHaveBeenCalled();

			firstWrite.resolve(stored({ messageId: ids[0] }));

			await expect(Promise.all([first, second, third])).resolves.toEqual([true, true, true]);
			expect(chatMessageRepository.saveMany).toHaveBeenCalledTimes(1);
			expect(chatMessageRepository.saveMany.mock.calls[0][0].map(({ messageId }) => messageId)).toEqual([
				ids[1],
				ids[2]
			]);
			expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledTimes(3);
		});

		it('writes the next group only after the previous write ends', async () => {
			const first = startFirstWrite();
			const secondWrite = Promise.withResolvers<SaveManyResult>();
			chatMessageRepository.saveMany.mockReturnValueOnce(secondWrite.promise);
			const second = store(bob, ids[1]);
			const third = store(carol, ids[2]);

			firstWrite.resolve(stored({ messageId: ids[0] }));
			await first;
			const fourth = store(alice, ids[3]);

			expect(chatMessageRepository.saveMany).toHaveBeenCalledTimes(1);
			expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);

			secondWrite.resolve({ inserted: [], failedIndexes: new Set() });

			await expect(Promise.all([second, third, fourth])).resolves.toEqual([true, true, true]);
			expect(chatMessageRepository.save).toHaveBeenCalledTimes(2);
		});

		it('confirms a message already stored, without its webhook', async () => {
			const first = startFirstWrite();
			const second = store(bob, ids[1]);
			const third = store(carol, ids[2]);
			chatMessageRepository.saveMany.mockResolvedValueOnce({
				inserted: [stored({ messageId: ids[2] })],
				failedIndexes: new Set()
			});

			firstWrite.resolve(undefined);

			await expect(Promise.all([first, second, third])).resolves.toEqual([true, true, true]);
			expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledTimes(1);
			expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledWith(
				expect.objectContaining({ messageId: ids[2] })
			);
		});

		it('stores one message sent twice in a group once, with one webhook, and confirms both callers', async () => {
			const first = startFirstWrite();
			const second = store(bob, ids[1]);
			const resent = store(bob, ids[1]);
			const third = store(carol, ids[2]);

			firstWrite.resolve(stored({ messageId: ids[0] }));

			await expect(Promise.all([first, second, resent, third])).resolves.toEqual([true, true, true, true]);
			expect(chatMessageRepository.saveMany.mock.calls[0][0].map(({ messageId }) => messageId)).toEqual([
				ids[1],
				ids[2]
			]);
			expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledTimes(3);
		});

		it('writes with save a group that holds one message once its repeats are joined', async () => {
			const first = startFirstWrite();
			const second = store(bob, ids[1]);
			const resent = store(bob, ids[1]);

			firstWrite.resolve(stored({ messageId: ids[0] }));

			await expect(Promise.all([first, second, resent])).resolves.toEqual([true, true, true]);
			expect(chatMessageRepository.saveMany).not.toHaveBeenCalled();
			expect(chatMessageRepository.save).toHaveBeenCalledTimes(2);
		});

		it('leaves only the messages that could not be written unconfirmed', async () => {
			const first = startFirstWrite();
			const second = store(bob, ids[1]);
			const third = store(carol, ids[2]);
			chatMessageRepository.saveMany.mockResolvedValueOnce({
				inserted: [stored({ messageId: ids[2] })],
				failedIndexes: new Set([0])
			});

			firstWrite.resolve(stored({ messageId: ids[0] }));

			await expect(Promise.all([first, second, third])).resolves.toEqual([true, false, true]);
			expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledTimes(2);
		});

		it('leaves a whole group unconfirmed when its write fails, and writes the ones after it', async () => {
			const first = startFirstWrite();
			const second = store(bob, ids[1]);
			const third = store(carol, ids[2]);
			chatMessageRepository.saveMany.mockRejectedValueOnce(new Error('MongoDB down'));

			firstWrite.resolve(stored({ messageId: ids[0] }));

			await expect(Promise.all([first, second, third])).resolves.toEqual([true, false, false]);
			expect(webhookDispatcher.sendChatMessageReceivedWebhook).toHaveBeenCalledTimes(1);
			await expect(store(bob, ids[1])).resolves.toBe(true);
		});

		it('writes the next message of a sender after the previous one, whatever the others send', async () => {
			const written: string[] = [];
			chatMessageRepository.save.mockImplementation(async (message) => {
				written.push((message as { messageId: string }).messageId);
				return stored(message);
			});
			chatMessageRepository.saveMany.mockImplementation(async (messages) => {
				written.push(...messages.map(({ messageId }) => messageId));
				return { inserted: messages.map(stored), failedIndexes: new Set() };
			});

			await Promise.all([store(alice, ids[0]), store(bob, ids[1])]);
			await Promise.all([store(alice, ids[3]), store(bob, ids[2])]);

			expect(written).toHaveLength(4);
			expect(written.indexOf(ids[3])).toBeGreaterThan(written.indexOf(ids[0]));
			expect(written.indexOf(ids[2])).toBeGreaterThan(written.indexOf(ids[1]));
		});
	});
});
