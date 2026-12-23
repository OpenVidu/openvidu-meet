import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { chatMessageIdOf, MeetParticipantType } from '@openvidu-meet/typings';
import { MeetRoomMemberHelper } from '../../../src/helpers/room-member.helper.js';
import { ChatAccessService } from '../../../src/services/chat-access.service.js';
import { ChatMessageStoreService } from '../../../src/services/chat-message-store.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const UUID = '3f2b8f0e-5a7c-4a8e-9a43-8f6f0c3f6a11';
const meeting = { roomId: 'room-1', meetingId: 'RM_meeting-1', meetingStartDate: 5000 };
const alice = { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER };
const bob = { participantIdentity: 'bob', participantName: 'Bob', type: MeetParticipantType.USER };
const carol = { participantIdentity: 'carol', participantName: 'Carol', type: MeetParticipantType.USER };
const idOf = ({ participantIdentity }: typeof alice, uuid = UUID) => chatMessageIdOf(participantIdentity, uuid);
const MESSAGE_ID = idOf(alice);
const uuidOf = (suffix: string) => `3f2b8f0e-5a7c-4a8e-9a43-8f6f0c3f6${suffix.padEnd(3, '0')}`;
const ids = [idOf(alice, uuidOf('a1')), idOf(bob, uuidOf('b1')), idOf(carol, uuidOf('c1')), idOf(alice, uuidOf('a2'))];
/** A participant as LiveKit lists them, with the badge their metadata carries. */
const listedAs = (badge: string) => ({
	identity: 'alice',
	metadata: JSON.stringify({ iat: 1, roomId: 'room-1', badge, permissions: MeetRoomMemberHelper.allPermissions() })
});
type SaveManyResult = { inserted: MeetChatMessage[]; failedIndexes: Set<number> };

const stored = (message: unknown) => ({ ...(message as object), sendDate: 9000 }) as MeetChatMessage;

describe('ChatMessageStoreService', () => {
	let chatMessageRepository: {
		save: jest.Mock<(message: unknown) => Promise<MeetChatMessage | undefined>>;
		saveMany: jest.Mock<(messages: Array<{ messageId: string }>) => Promise<SaveManyResult>>;
		fileIdsOfMessage: jest.Mock<(roomId: string, sender: string, messageId: string) => Promise<string[]>>;
	};
	let webhookDispatcher: { sendChatMessageReceivedWebhooks: jest.Mock<(messages: MeetChatMessage[]) => void> };
	const webhooksSent = () =>
		webhookDispatcher.sendChatMessageReceivedWebhooks.mock.calls.flatMap(([messages]) => messages);
	let livekitService: { findParticipant: jest.Mock<(...args: unknown[]) => Promise<unknown>> };
	let fileRepository: {
		findSentOfMessage: jest.Mock<(message: unknown) => Promise<unknown[]>>;
		markKept: jest.Mock<(fileIds: string[]) => Promise<void>>;
	};
	let service: ChatMessageStoreService;

	beforeEach(() => {
		jest.clearAllMocks();
		chatMessageRepository = {
			save: jest.fn(async (message: unknown) => stored(message)),
			saveMany: jest.fn(async (messages) => ({
				inserted: messages.map(stored),
				failedIndexes: new Set<number>()
			})),
			fileIdsOfMessage: jest.fn(async () => {
				const { files } = (chatMessageRepository.save.mock.calls.at(-1)?.[0] ?? {}) as {
					files?: { fileId: string }[];
				};
				return files?.map(({ fileId }) => fileId) ?? [];
			})
		};
		webhookDispatcher = { sendChatMessageReceivedWebhooks: jest.fn() };
		livekitService = { findParticipant: jest.fn(async () => listedAs('moderator')) };
		fileRepository = { findSentOfMessage: jest.fn(async () => []), markKept: jest.fn(async () => undefined) };
		service = new ChatMessageStoreService(
			logger as unknown as LoggerService,
			chatMessageRepository as never,
			webhookDispatcher as never,
			new ChatAccessService(logger as unknown as LoggerService, livekitService as never),
			fileRepository as never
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
		expect(webhooksSent()).toEqual([{ ...message, sendDate: 9000 }]);
	});

	describe('moderators chat', () => {
		const storeInModerators = (channel: unknown = 'moderators') =>
			service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'hello', channel: channel as 'moderators' });

		it('stores the message of a participant LiveKit lists as a moderator in the moderators chat, with its webhook', async () => {
			await expect(storeInModerators()).resolves.toBe(true);

			expect(chatMessageRepository.save).toHaveBeenCalledWith(expect.objectContaining({ channel: 'moderators' }));
			expect(webhooksSent()).toEqual([expect.objectContaining({ channel: 'moderators' })]);
			expect(livekitService.findParticipant).toHaveBeenCalledTimes(1);
			expect(livekitService.findParticipant).toHaveBeenCalledWith('room-1', 'alice');
		});

		it('confirms without storing a message of a participant LiveKit lists as a speaker', async () => {
			livekitService.findParticipant.mockResolvedValue(listedAs('other'));

			await expect(storeInModerators()).resolves.toBe(true);

			expect(chatMessageRepository.save).not.toHaveBeenCalled();
			expect(webhooksSent()).toEqual([]);
		});

		it.each([
			['cannot be read', () => livekitService.findParticipant.mockRejectedValue(new Error('LiveKit down'))],
			['does not list the participant', () => livekitService.findParticipant.mockResolvedValue(undefined)]
		])('leaves the message unconfirmed, and stores nothing, when LiveKit %s', async (_, arrange) => {
			arrange();

			await expect(storeInModerators()).resolves.toBe(false);

			expect(chatMessageRepository.save).not.toHaveBeenCalled();
			expect(webhooksSent()).toEqual([]);
		});

		it('reads the right on each message, so that a demotion counts at once', async () => {
			await storeInModerators();
			livekitService.findParticipant.mockResolvedValue(listedAs('other'));
			await service.store(meeting, alice, {
				messageId: idOf(alice, uuidOf('a1')),
				text: 'again',
				channel: 'moderators'
			});

			expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);
		});

		it.each(['speakers', 5, null, ''])('confirms a message of the chat %p without storing it', async (channel) => {
			await expect(storeInModerators(channel)).resolves.toBe(true);

			expect(chatMessageRepository.save).not.toHaveBeenCalled();
			expect(livekitService.findParticipant).not.toHaveBeenCalled();
		});

		it('stores in the chat with everyone a message that names none, asking LiveKit nothing', async () => {
			await service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'hello' });

			expect(chatMessageRepository.save).toHaveBeenCalledWith(expect.objectContaining({ channel: 'all' }));
			expect(livekitService.findParticipant).not.toHaveBeenCalled();
		});
	});

	describe('send date', () => {
		const storeWithDate = (sendDate: unknown) =>
			service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'hello', sendDate: sendDate as number });
		const savedMessage = () => chatMessageRepository.save.mock.calls[0][0] as { sendDate?: number };

		it('hands the date the sender stamped to the repository, which bounds it', async () => {
			await expect(storeWithDate(7000)).resolves.toBe(true);

			expect(savedMessage().sendDate).toBe(7000);
		});

		it.each([
			['a string', '7000'],
			['a fraction', 7000.5],
			['not a number', Number.NaN],
			['infinity', Number.POSITIVE_INFINITY],
			['null', null],
			['no date', undefined]
		])('leaves the date to the server when the client sent %s, and confirms the message', async (_, sendDate) => {
			await expect(storeWithDate(sendDate)).resolves.toBe(true);

			expect(savedMessage().sendDate).toBeUndefined();
			expect(webhooksSent()).toHaveLength(1);
		});
	});

	describe('reply', () => {
		const replyTo = { messageId: idOf(alice, uuidOf('a1')), participantIdentity: 'alice' };
		const storeReply = (reply: unknown) =>
			service.store(meeting, bob, { messageId: idOf(bob), text: 'yes', replyTo: reply as typeof replyTo });
		const savedMessage = () => chatMessageRepository.save.mock.calls[0][0] as { replyTo?: unknown };

		it('stores the message with the ids of the message it replies to, and nothing else of it', async () => {
			await expect(storeReply({ ...replyTo, text: 'copied' })).resolves.toBe(true);

			expect(savedMessage().replyTo).toEqual(replyTo);
			expect(webhooksSent()).toEqual([expect.objectContaining({ replyTo })]);
		});

		it('stores a reply to a message of a sender whose identity has exactly 256 characters', async () => {
			const longSender = { ...alice, participantIdentity: 'p'.repeat(256) };
			const longReply = { messageId: idOf(longSender), participantIdentity: longSender.participantIdentity };

			await storeReply(longReply);

			expect(savedMessage().replyTo).toEqual(longReply);
		});

		it.each([
			['a message stored by a development build', UUID],
			['a system message', uuidOf('f0')]
		])('stores a reply to %s, whose id is a UUID alone', async (_, messageId) => {
			await storeReply({ ...replyTo, messageId });

			expect(savedMessage().replyTo).toEqual({ ...replyTo, messageId });
		});

		it.each([
			['an id of another identity', { ...replyTo, participantIdentity: 'carol' }],
			['an id of an identity that is the start of another', { ...replyTo, participantIdentity: 'alic' }],
			['an id that is not a UUID after the identity', { ...replyTo, messageId: 'alice:original-1' }],
			['an id with no UUID', { ...replyTo, messageId: 'original-1' }],
			['an empty id', { ...replyTo, messageId: '' }],
			['an empty identity', { ...replyTo, participantIdentity: '' }],
			[
				'an identity of 257 characters',
				{
					messageId: idOf({ ...alice, participantIdentity: 'p'.repeat(257) }),
					participantIdentity: 'p'.repeat(257)
				}
			],
			['no identity', { messageId: replyTo.messageId }],
			['a message id that is not a string', { ...replyTo, messageId: 7 }],
			['a reply that is not an object', 'original-1'],
			['a null reply', null]
		])('stores the message without a reply that holds %s, and confirms it', async (_, reply) => {
			await expect(storeReply(reply)).resolves.toBe(true);

			expect(savedMessage()).not.toHaveProperty('replyTo');
			expect(webhooksSent()).toHaveLength(1);
		});
	});

	describe('mentions', () => {
		const sara = { type: 'participant', participantIdentity: 'sara', participantName: 'Sara Díaz' };
		const storeMentions = (mentions: unknown) =>
			service.store(meeting, alice, {
				messageId: MESSAGE_ID,
				text: '@meeting @Sara Díaz',
				mentions: mentions as MeetChatMessage['mentions']
			});
		const savedMessage = () => chatMessageRepository.save.mock.calls[0][0] as { mentions?: unknown };

		it('stores the participant and the meeting it mentions, and sends them in the webhook', async () => {
			const mentions = [{ type: 'meeting' }, sara];

			await expect(storeMentions(mentions)).resolves.toBe(true);

			expect(savedMessage().mentions).toEqual(mentions);
			expect(webhooksSent()).toEqual([expect.objectContaining({ mentions })]);
		});

		it('keeps only the fields of a mention, in the order of the typings, and collapses duplicates', async () => {
			await storeMentions([
				{ participantName: 'Sara Díaz', participantIdentity: 'sara', type: 'participant', extra: 1 },
				sara,
				{ type: 'meeting', participantIdentity: 'sara' },
				{ type: 'meeting' }
			]);

			expect(JSON.stringify(savedMessage().mentions)).toBe(JSON.stringify([sara, { type: 'meeting' }]));
		});

		it('stores the well-formed entries of a list and drops the malformed ones', async () => {
			await storeMentions([
				{ type: 'participant' },
				{ ...sara, participantName: '' },
				{ ...sara, participantIdentity: 7 },
				{ ...sara, participantName: 'n'.repeat(257) },
				{ type: 'everyone' },
				null,
				'meeting',
				sara
			]);

			expect(savedMessage().mentions).toEqual([sara]);
		});

		it('stores 50 mentions within 8 KB, one with a name of exactly 256 characters', async () => {
			const mentions = Array.from({ length: 50 }, (_, index) => ({
				...sara,
				participantIdentity: `p${index}`,
				participantName: index === 0 ? 'n'.repeat(256) : 'n'.repeat(40)
			}));

			await storeMentions(mentions);

			expect(savedMessage().mentions).toEqual(mentions);
		});

		it.each([
			[
				'a list over 50 entries',
				Array.from({ length: 51 }, (_, index) => ({ ...sara, participantIdentity: `p${index}` }))
			],
			[
				'a list over 8 KB as JSON',
				Array.from({ length: 30 }, (_, index) => ({
					...sara,
					participantIdentity: `p${index}`,
					participantName: 'n'.repeat(256)
				}))
			],
			['a list of malformed entries', [{ type: 'participant' }]],
			['an empty list', []],
			['mentions that are not a list', { type: 'meeting' }],
			['no mentions', undefined]
		])('stores the message without mentions for %s, and confirms it', async (_, mentions) => {
			await expect(storeMentions(mentions)).resolves.toBe(true);

			expect(savedMessage()).not.toHaveProperty('mentions');
			expect(webhooksSent()).toHaveLength(1);
		});
	});

	it('asks to confirm a message already stored, without a second webhook', async () => {
		chatMessageRepository.save.mockResolvedValueOnce(undefined);

		await expect(service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'hello' })).resolves.toBe(true);
		expect(webhooksSent()).toEqual([]);
	});

	it('stores a message whose sender has an identity of 256 characters', async () => {
		const longSender = { ...alice, participantIdentity: 'p'.repeat(256) };

		await expect(service.store(meeting, longSender, { messageId: idOf(longSender), text: 'hello' })).resolves.toBe(
			true
		);
		expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);
	});

	it.each([
		['of another participant', idOf(bob)],
		['of an identity that is the start of the sender', idOf({ ...alice, participantIdentity: 'ali' })],
		['of an identity the sender starts', idOf({ ...alice, participantIdentity: 'alice:x' })],
		['a UUID alone', UUID],
		['not a UUID after the identity', 'alice:message-1'],
		['a UUID cut short', `alice:${UUID.slice(0, -1)}`],
		['empty', '']
	])('drops a message whose id is %s, unconfirmed', async (_, messageId) => {
		await expect(service.store(meeting, alice, { messageId, text: 'hello' })).resolves.toBe(false);
		expect(chatMessageRepository.save).not.toHaveBeenCalled();
	});

	it.each([
		['a line break', '\n'],
		['whitespace', ' \t  '],
		['501 characters', 'x'.repeat(501)]
	])('asks to confirm %s without storing it', async (_, text) => {
		await expect(service.store(meeting, alice, { messageId: MESSAGE_ID, text })).resolves.toBe(true);
		expect(chatMessageRepository.save).not.toHaveBeenCalled();
		expect(webhooksSent()).toEqual([]);
	});

	it('stores a message of exactly 500 characters', async () => {
		await service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'x'.repeat(500) });

		expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);
	});

	it('leaves a message whose write fails unconfirmed, with no webhook', async () => {
		chatMessageRepository.save.mockRejectedValueOnce(new Error('MongoDB down'));

		await expect(service.store(meeting, alice, { messageId: MESSAGE_ID, text: 'hello' })).resolves.toBe(false);
		expect(webhooksSent()).toEqual([]);
	});

	describe('files', () => {
		const record = (fileId: string, name = `${fileId}.pdf`) => ({
			fileId,
			roomId: 'room-1',
			meetingId: 'RM_meeting-1',
			participant: alice,
			name,
			mimeType: 'application/pdf',
			sizeBytes: 10,
			messageId: MESSAGE_ID,
			channel: 'all',
			kept: false
		});
		const chatFile = (fileId: string, name = `${fileId}.pdf`) => ({
			fileId,
			name,
			mimeType: 'application/pdf',
			sizeBytes: 10
		});
		const storeFiles = (fileIds: unknown, text = 'here they are', channel: unknown = 'all') =>
			service.store(meeting, alice, {
				messageId: MESSAGE_ID,
				text,
				channel: channel as 'all',
				fileIds: fileIds as string[]
			});
		const savedMessage = () => chatMessageRepository.save.mock.calls[0][0] as { files?: unknown; text: string };

		it('stores the files the server recorded as sent in the message by its sender, in the order listed, and keeps them', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([record('file-b'), record('file-a', 'plan.pdf')]);

			await expect(storeFiles(['file-a', 'file-b'])).resolves.toBe(true);

			expect(fileRepository.findSentOfMessage).toHaveBeenCalledWith({
				roomId: 'room-1',
				meetingId: 'RM_meeting-1',
				messageId: MESSAGE_ID,
				channel: 'all',
				sender: 'alice'
			});
			expect(savedMessage().files).toEqual([chatFile('file-a', 'plan.pdf'), chatFile('file-b')]);
			expect(webhooksSent()).toEqual([
				expect.objectContaining({ files: [chatFile('file-a', 'plan.pdf'), chatFile('file-b')] })
			]);
			expect(fileRepository.markKept).toHaveBeenCalledWith(['file-a', 'file-b']);
		});

		it('leaves out a file the server has no record of in the message, and stores the others', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([record('file-a')]);

			await expect(storeFiles(['file-x', 'file-a'])).resolves.toBe(true);

			expect(savedMessage().files).toEqual([chatFile('file-a')]);
		});

		it('stores a message with only files, with empty text', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([record('file-a')]);

			await expect(storeFiles(['file-a'], '')).resolves.toBe(true);

			expect(savedMessage()).toMatchObject({ text: '', files: [chatFile('file-a')] });
		});

		it.each([
			['without any file recorded', ['file-a'], []],
			['whose files were deleted', ['file-a'], []]
		])('confirms a message without text %s without storing it', async (_case, fileIds, recorded) => {
			fileRepository.findSentOfMessage.mockResolvedValue(recorded);

			await expect(storeFiles(fileIds, '  ')).resolves.toBe(true);

			expect(chatMessageRepository.save).not.toHaveBeenCalled();
			expect(fileRepository.markKept).not.toHaveBeenCalled();
		});

		it.each([
			['a list of more than ten', Array.from({ length: 11 }, (_, index) => `file-${index}`)],
			['something that is not a list', 'file-a'],
			['ids that are not strings', [1, 2]]
		])('ignores %s, and does not store a message without text', async (_case, fileIds) => {
			await expect(storeFiles(fileIds, '')).resolves.toBe(true);

			expect(fileRepository.findSentOfMessage).not.toHaveBeenCalled();
			expect(chatMessageRepository.save).not.toHaveBeenCalled();
		});

		it('stores no files for a message that lists none', async () => {
			await storeFiles(undefined);

			expect(fileRepository.findSentOfMessage).not.toHaveBeenCalled();
			expect(savedMessage()).not.toHaveProperty('files');
			expect(fileRepository.markKept).not.toHaveBeenCalled();
		});

		it('asks again for the message when its files cannot be read, storing nothing', async () => {
			fileRepository.findSentOfMessage.mockRejectedValue(new Error('mongo down'));

			await expect(storeFiles(['file-a'])).resolves.toBe(false);

			expect(chatMessageRepository.save).not.toHaveBeenCalled();
		});

		it('asks again for the message when its files cannot be kept', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([record('file-a')]);
			fileRepository.markKept.mockRejectedValue(new Error('mongo down'));

			await expect(storeFiles(['file-a'])).resolves.toBe(false);
		});

		it('keeps only the files the message stored earlier lists when the message is sent again with others', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([record('file-a'), record('file-b')]);
			chatMessageRepository.save.mockResolvedValueOnce(undefined);
			chatMessageRepository.fileIdsOfMessage.mockResolvedValue(['file-a']);

			await expect(storeFiles(['file-a', 'file-b'])).resolves.toBe(true);

			expect(fileRepository.markKept).toHaveBeenCalledWith(['file-a']);
		});

		it('reads what the stored message lists once, however many files the message has', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue(
				Array.from({ length: 10 }, (_, index) => record(`file-${index}`))
			);

			await storeFiles(Array.from({ length: 10 }, (_, index) => `file-${index}`));

			expect(chatMessageRepository.fileIdsOfMessage).toHaveBeenCalledTimes(1);
			expect(chatMessageRepository.fileIdsOfMessage).toHaveBeenCalledWith('room-1', 'alice', MESSAGE_ID);
			expect(fileRepository.markKept).toHaveBeenCalledTimes(1);
		});

		it('keeps the files again when the message is sent again', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([record('file-a')]);
			chatMessageRepository.save.mockResolvedValueOnce(undefined);

			await expect(storeFiles(['file-a'])).resolves.toBe(true);

			expect(fileRepository.markKept).toHaveBeenCalledWith(['file-a']);
		});
	});

	describe('grouped writes', () => {
		let firstWrite: PromiseWithResolvers<MeetChatMessage | undefined>;

		const store = (sender: typeof alice, messageId: string) =>
			service.store(meeting, sender, { messageId, text: `from ${sender.participantIdentity}` });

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

		it('writes together the messages that arrive while a write is in flight, and hands their webhooks over together', async () => {
			const first = startFirstWrite();
			const second = store(bob, ids[1]);
			const third = store(carol, ids[2]);
			await new Promise(setImmediate);

			expect(chatMessageRepository.save).toHaveBeenCalledTimes(1);
			expect(chatMessageRepository.saveMany).not.toHaveBeenCalled();

			firstWrite.resolve(stored({ messageId: ids[0] }));

			await expect(Promise.all([first, second, third])).resolves.toEqual([true, true, true]);
			expect(chatMessageRepository.saveMany).toHaveBeenCalledTimes(1);
			expect(chatMessageRepository.saveMany.mock.calls[0][0].map(({ messageId }) => messageId)).toEqual([
				ids[1],
				ids[2]
			]);
			expect(webhooksSent()).toHaveLength(3);
			expect(webhookDispatcher.sendChatMessageReceivedWebhooks).toHaveBeenLastCalledWith(
				[ids[1], ids[2]].map((messageId) => expect.objectContaining({ messageId }))
			);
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
			expect(webhooksSent()).toEqual([expect.objectContaining({ messageId: ids[2] })]);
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
			expect(webhooksSent()).toHaveLength(3);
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
			expect(webhooksSent()).toHaveLength(2);
		});

		it('leaves a whole group unconfirmed when its write fails, and writes the ones after it', async () => {
			const first = startFirstWrite();
			const second = store(bob, ids[1]);
			const third = store(carol, ids[2]);
			chatMessageRepository.saveMany.mockRejectedValueOnce(new Error('MongoDB down'));

			firstWrite.resolve(stored({ messageId: ids[0] }));

			await expect(Promise.all([first, second, third])).resolves.toEqual([true, false, false]);
			expect(webhooksSent()).toHaveLength(1);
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
			const bobsSecond = idOf(bob, uuidOf('b2'));
			await Promise.all([store(alice, ids[3]), store(bob, bobsSecond)]);

			expect(written).toHaveLength(4);
			expect(written.indexOf(ids[3])).toBeGreaterThan(written.indexOf(ids[0]));
			expect(written.indexOf(bobsSecond)).toBeGreaterThan(written.indexOf(ids[1]));
		});
	});
});
