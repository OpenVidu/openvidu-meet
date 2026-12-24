import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import {
	MEET_CHAT_FILE_TYPE_MIME_TYPES,
	MeetParticipantType,
	MeetReaction,
	TextMatchMode
} from '@openvidu-meet/typings';
import { Types } from 'mongoose';
import { MeetChatMessageModel } from '../../../src/models/mongoose-schemas/chat-message.schema.js';
import { ChatMessageRepository } from '../../../src/repositories/chat-message.repository.js';
import type { LoggerService } from '../../../src/services/logger.service.js';
import { encodePaginationCursor } from '../../../src/utils/pagination-cursor.utils.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const sender = { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER };
const messages = ['one', 'two', '$5 off'].map((text, index) => ({
	roomId: 'room-1',
	meetingId: 'RM_meeting-1',
	meetingStartDate: 5000,
	messageId: `id-${index}`,
	channel: 'all' as const,
	text,
	sender
}));
const DUPLICATE_KEY = 11000;
const NOW = { $toLong: '$$NOW' };
/** The expression of a date a client stamped, not earlier than `lowerBound` and not later than MongoDB's time. */
const bounded = (date: number, lowerBound: unknown) => ({ $min: [{ $max: [{ $literal: date }, lowerBound] }, NOW] });

function bulkWriteError(writeErrors: Array<{ index: number; code: number }>, upsertedIds: Record<number, string>) {
	return Object.assign(new Error('bulk write failed'), { writeErrors, result: { upsertedIds } });
}

describe('ChatMessageRepository.saveMany', () => {
	let bulkWrite: jest.SpiedFunction<typeof MeetChatMessageModel.bulkWrite>;
	let find: jest.SpiedFunction<typeof MeetChatMessageModel.find>;
	let repository: ChatMessageRepository;

	const readBack = (documents: unknown[]) => {
		find.mockReturnValue({ read: () => ({ lean: () => ({ exec: async () => documents }) }) } as never);
	};

	beforeEach(() => {
		jest.clearAllMocks();
		bulkWrite = jest.spyOn(MeetChatMessageModel, 'bulkWrite');
		find = jest.spyOn(MeetChatMessageModel, 'find');
		repository = new ChatMessageRepository(logger as unknown as LoggerService);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('writes the upserts of `save` in one unordered bulk write and reads back what it inserted', async () => {
		const documents = messages.map((message) => ({
			...message,
			sendDate: 9000,
			storedDate: 9100,
			schemaVersion: 3
		}));
		bulkWrite.mockResolvedValue({ upsertedIds: { 0: 'id-a', 1: 'id-b', 2: 'id-c' } } as never);
		readBack(documents);

		const result = await repository.saveMany(messages);

		expect(bulkWrite).toHaveBeenCalledTimes(1);
		const [operations, options] = bulkWrite.mock.calls[0];
		expect(options).toEqual({ ordered: false });
		expect(operations).toHaveLength(3);
		expect(operations[2]).toEqual({
			updateOne: {
				filter: {
					roomId: 'room-1',
					'sender.participantIdentity': 'alice',
					messageId: 'id-2',
					sendDate: { $exists: false }
				},
				update: [
					{
						$set: expect.objectContaining({
							text: { $literal: '$5 off' },
							sendDate: NOW,
							storedDate: NOW
						})
					}
				],
				upsert: true
			}
		});
		expect(find.mock.calls[0][0]).toEqual({ _id: { $in: ['id-a', 'id-b', 'id-c'] } });
		expect(result.failedIndexes.size).toBe(0);
		expect(result.inserted).toHaveLength(3);
		expect(result.inserted.every((message: MeetChatMessage) => message.sendDate === 9000)).toBe(true);
		expect(result.inserted[0]).not.toHaveProperty('schemaVersion');
		expect(result.inserted[0]).not.toHaveProperty('storedDate');
	});

	it("bounds the send date its sender stamped between the meeting's start and MongoDB's time, and stamps its own when it has none", async () => {
		bulkWrite.mockResolvedValue({ upsertedIds: {} } as never);

		await repository.saveMany([
			{ ...messages[0], sendDate: 7000 },
			{ ...messages[1], sendDate: undefined }
		]);

		const [operations] = bulkWrite.mock.calls[0];
		const [{ updateOne: stamped }, { updateOne: unstamped }] = operations as unknown as Array<{
			updateOne: { update: Array<{ $set: Record<string, unknown> }> };
		}>;
		expect(stamped.update[0].$set).toMatchObject({
			sendDate: bounded(7000, { $literal: 5000 }),
			storedDate: NOW
		});
		expect(unstamped.update[0].$set).toMatchObject({ sendDate: NOW, storedDate: NOW });
	});

	it('does not read back when nothing was inserted', async () => {
		bulkWrite.mockResolvedValue({ upsertedIds: {} } as never);

		await expect(repository.saveMany(messages)).resolves.toEqual({ inserted: [], failedIndexes: new Set() });
		expect(find).not.toHaveBeenCalled();
	});

	it('counts a duplicate key as stored and reads back the others', async () => {
		bulkWrite.mockRejectedValue(bulkWriteError([{ index: 1, code: DUPLICATE_KEY }], { 0: 'id-a', 2: 'id-c' }));
		readBack([{ ...messages[0], sendDate: 9000 }]);

		const result = await repository.saveMany(messages);

		expect(result.failedIndexes.size).toBe(0);
		expect(find.mock.calls[0][0]).toEqual({ _id: { $in: ['id-a', 'id-c'] } });
	});

	it('leaves out only the message with another write error', async () => {
		bulkWrite.mockRejectedValue(
			bulkWriteError(
				[
					{ index: 1, code: 121 },
					{ index: 2, code: DUPLICATE_KEY }
				],
				{ 0: 'id-a' }
			)
		);
		readBack([{ ...messages[0], sendDate: 9000 }]);

		const result = await repository.saveMany(messages);

		expect([...result.failedIndexes]).toEqual([1]);
		expect(result.inserted).toHaveLength(1);
	});

	it('fails as a whole when the bulk write does, without reading', async () => {
		bulkWrite.mockRejectedValue(new Error('MongoDB down'));

		await expect(repository.saveMany(messages)).rejects.toThrow('MongoDB down');
		expect(find).not.toHaveBeenCalled();
	});

	it('fails as a whole when the connection is lost during the bulk write, which the driver reports with an empty result', async () => {
		bulkWrite.mockRejectedValue(bulkWriteError([], {}));

		await expect(repository.saveMany(messages)).rejects.toBeDefined();
		expect(find).not.toHaveBeenCalled();
	});

	it('fails as a whole when the read after the bulk write does', async () => {
		bulkWrite.mockResolvedValue({ upsertedIds: { 0: 'id-a' } } as never);
		find.mockReturnValue({
			read: () => ({
				lean: () => ({
					exec: async () => {
						throw new Error('MongoDB down');
					}
				})
			})
		} as never);

		await expect(repository.saveMany(messages)).rejects.toThrow('MongoDB down');
	});
});

describe('ChatMessageRepository reactions', () => {
	let findOneAndUpdate: jest.SpiedFunction<typeof MeetChatMessageModel.findOneAndUpdate>;
	let exists: jest.SpiedFunction<typeof MeetChatMessageModel.exists>;
	let repository: ChatMessageRepository;
	const key = { roomId: 'room-1', sender: 'alice', messageId: 'id-0', channel: 'moderators' as const };
	const stored = { ...messages[0], sendDate: 9000, schemaVersion: 2 };
	const servedAfter = { returnDocument: 'after', lean: true, projection: { _id: 0, __v: 0 } };

	const updated = (document: unknown) => {
		findOneAndUpdate.mockReturnValue({ exec: async () => document } as never);
	};

	beforeEach(() => {
		jest.clearAllMocks();
		findOneAndUpdate = jest.spyOn(MeetChatMessageModel, 'findOneAndUpdate');
		exists = jest.spyOn(MeetChatMessageModel, 'exists');
		repository = new ChatMessageRepository(logger as unknown as LoggerService);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('adds a reaction only to a message that has not got it from that participant', async () => {
		updated({
			...stored,
			reactionEntries: [{ reaction: MeetReaction.THUMBS_UP, participantIdentity: 'bob', participantName: 'Bob' }]
		});
		const entry = { reaction: MeetReaction.THUMBS_UP, participantIdentity: 'bob', participantName: 'Bob' };

		const message = await repository.updateReaction(key, entry, false);

		const reacted = { $elemMatch: { reaction: 'thumbs_up', participantIdentity: 'bob' } };
		const [filter, update, options] = findOneAndUpdate.mock.calls[0];
		expect(filter).toEqual({
			roomId: 'room-1',
			'sender.participantIdentity': 'alice',
			messageId: 'id-0',
			channel: 'moderators',
			deleteDate: { $exists: false },
			reactionEntries: { $not: reacted }
		});
		expect(update).toEqual({ $push: { reactionEntries: entry } });
		expect(options).toEqual(servedAfter);
		expect(message?.reactions).toEqual([
			{ reaction: 'thumbs_up', participants: [{ participantIdentity: 'bob', participantName: 'Bob' }] }
		]);
	});

	it('removes a reaction only from a message that has it from that participant', async () => {
		updated({ ...stored, reactionEntries: [] });

		const message = await repository.updateReaction(
			key,
			{ reaction: MeetReaction.THUMBS_UP, participantIdentity: 'bob', participantName: 'Bob' },
			true
		);

		const entry = { reaction: 'thumbs_up', participantIdentity: 'bob' };
		const [filter, update] = findOneAndUpdate.mock.calls[0];
		expect(filter).toEqual({
			roomId: 'room-1',
			'sender.participantIdentity': 'alice',
			messageId: 'id-0',
			channel: 'moderators',
			deleteDate: { $exists: false },
			reactionEntries: { $elemMatch: entry }
		});
		expect(update).toEqual({ $pull: { reactionEntries: entry } });
		expect(message).toEqual({ ...messages[0], sendDate: 9000 });
	});

	it('returns nothing when no message matches', async () => {
		updated(null);

		await expect(
			repository.updateReaction(key, { reaction: MeetReaction.RED_HEART, participantIdentity: 'bob' }, false)
		).resolves.toBeUndefined();
	});

	it('groups the reactions of a message by reaction, in the order each first appeared, leaving out missing names', async () => {
		updated({
			...stored,
			reactionEntries: [
				{ reaction: MeetReaction.THUMBS_UP, participantIdentity: 'bob', participantName: 'Bob' },
				{ reaction: MeetReaction.RED_HEART, participantIdentity: 'carol', participantName: 'Carol' },
				{ reaction: MeetReaction.THUMBS_UP, participantIdentity: 'dave' }
			]
		});

		const message = await repository.updateReaction(
			key,
			{ reaction: MeetReaction.THUMBS_UP, participantIdentity: 'dave' },
			false
		);

		expect(message?.reactions).toEqual([
			{
				reaction: 'thumbs_up',
				participants: [{ participantIdentity: 'bob', participantName: 'Bob' }, { participantIdentity: 'dave' }]
			},
			{ reaction: 'red_heart', participants: [{ participantIdentity: 'carol', participantName: 'Carol' }] }
		]);
		expect(message).not.toHaveProperty('reactionEntries');
		expect(message).not.toHaveProperty('schemaVersion');
	});

	it.each([
		['no reactions', stored],
		['every reaction removed', { ...stored, reactionEntries: [] }]
	])('serves a message with %s without the field', async (_, document) => {
		updated(document);

		const message = await repository.updateReaction(
			key,
			{ reaction: MeetReaction.RED_HEART, participantIdentity: 'bob' },
			true
		);

		expect(message).not.toHaveProperty('reactions');
		expect(message).not.toHaveProperty('reactionEntries');
	});

	it.each([
		[{ _id: 'x' }, true],
		[null, false]
	])('tells whether a message is stored from the primary: %p', async (found, expected) => {
		const read = jest.fn((_preference: string) => ({ exec: async () => found }));
		exists.mockReturnValue({ read } as never);

		await expect(repository.messageExists(key)).resolves.toBe(expected);
		expect(exists.mock.calls[0][0]).toEqual({
			roomId: 'room-1',
			'sender.participantIdentity': 'alice',
			messageId: 'id-0',
			channel: 'moderators'
		});
		expect(read).toHaveBeenCalledWith('primary');
	});

	describe('updateContent', () => {
		const sara = { type: 'participant' as const, participantIdentity: 'sara', participantName: 'Sara Díaz' };
		const baseFilter = {
			roomId: 'room-1',
			'sender.participantIdentity': 'alice',
			messageId: 'id-0',
			channel: 'moderators',
			deleteDate: { $exists: false }
		};

		it("replaces the text and sets the mentions of the message of that sender with MongoDB's time as its edit date, only when the text or the mentions differ", async () => {
			const mentions = [{ type: 'all' as const }, sara];
			updated({ ...stored, text: '$5 more', editDate: 9500, mentions });

			const message = await repository.updateContent(key, '$5 more', mentions);

			const [filter, update, options] = findOneAndUpdate.mock.calls[0];
			expect(filter).toEqual({
				...baseFilter,
				$or: [{ text: { $ne: '$5 more' } }, { mentions: { $ne: mentions } }]
			});
			expect(update).toEqual([
				{ $set: { text: { $literal: '$5 more' }, editDate: { $toLong: '$$NOW' } } },
				{ $set: { mentions: { $literal: mentions } } }
			]);
			expect(options).toEqual({ updatePipeline: true, ...servedAfter });
			expect(message).toEqual({ ...messages[0], sendDate: 9000, text: '$5 more', editDate: 9500, mentions });
		});

		it("records the edit date its author stamped, not earlier than the message's send date and not later than MongoDB's time", async () => {
			updated({ ...stored, editDate: 9500 });

			await repository.updateContent(key, 'one', [], 9400);

			const [, update] = findOneAndUpdate.mock.calls[0];
			expect(update).toEqual([
				{ $set: { text: { $literal: 'one' }, editDate: bounded(9400, '$sendDate') } },
				{ $unset: 'mentions' }
			]);
		});

		it('unsets the mentions when the list is empty, and then matches a message that has some even with the same text', async () => {
			updated({ ...stored, editDate: 9500 });

			const message = await repository.updateContent(key, 'one', []);

			const [filter, update] = findOneAndUpdate.mock.calls[0];
			expect(filter).toEqual({ ...baseFilter, $or: [{ text: { $ne: 'one' } }, { mentions: { $exists: true } }] });
			expect(update).toEqual([
				{ $set: { text: { $literal: 'one' }, editDate: { $toLong: '$$NOW' } } },
				{ $unset: 'mentions' }
			]);
			expect(message).not.toHaveProperty('mentions');
		});

		it('serves the reactions of the edited message and not the fields of the document only', async () => {
			updated({
				...stored,
				editDate: 9500,
				reactionEntries: [
					{ reaction: MeetReaction.THUMBS_UP, participantIdentity: 'bob', participantName: 'Bob' }
				]
			});

			const message = await repository.updateContent(key, 'one', []);

			expect(message?.reactions).toEqual([
				{ reaction: 'thumbs_up', participants: [{ participantIdentity: 'bob', participantName: 'Bob' }] }
			]);
			expect(message).not.toHaveProperty('reactionEntries');
			expect(message).not.toHaveProperty('schemaVersion');
		});

		it('returns nothing when no message matches', async () => {
			updated(null);

			await expect(repository.updateContent(key, 'one', [])).resolves.toBeUndefined();
		});
	});

	describe('markDeleted', () => {
		const deletedBy = { participantIdentity: 'carol', participantName: 'Carol', type: MeetParticipantType.USER };

		it('empties the message and unsets its reactions, edit mark, reply and mentions, only when it is not deleted yet', async () => {
			updated({ ...stored, text: '', deleteDate: 9500, deletedBy });

			const message = await repository.markDeleted(key, deletedBy);

			const [filter, update, options] = findOneAndUpdate.mock.calls[0];
			expect(options).toEqual({ updatePipeline: true, ...servedAfter });
			expect(filter).toEqual({
				roomId: 'room-1',
				'sender.participantIdentity': 'alice',
				messageId: 'id-0',
				channel: 'moderators',
				deleteDate: { $exists: false }
			});
			expect(update).toEqual([
				{ $set: { text: '', deleteDate: { $toLong: '$$NOW' }, deletedBy: { $literal: deletedBy } } },
				{ $unset: ['reactionEntries', 'editDate', 'replyTo', 'mentions', 'files'] }
			]);
			expect(message).not.toHaveProperty('replyTo');
		});

		it("records the deletion date its author stamped, not earlier than the message's send date and not later than MongoDB's time", async () => {
			updated({ ...stored, text: '', deleteDate: 9500, deletedBy });

			await repository.markDeleted(key, deletedBy, 9400);

			const [, update] = findOneAndUpdate.mock.calls[0];
			expect(update).toEqual([
				{ $set: { text: '', deleteDate: bounded(9400, '$sendDate'), deletedBy: { $literal: deletedBy } } },
				{ $unset: ['reactionEntries', 'editDate', 'replyTo', 'mentions', 'files'] }
			]);
		});
	});

	it('serves the reply of a stored message that has one', async () => {
		const replyTo = { messageId: 'id-9', participantIdentity: 'bob' };
		updated({ ...stored, replyTo });

		await expect(repository.updateContent(key, 'one', [])).resolves.toHaveProperty('replyTo', replyTo);
	});

	it('keeps the edit date of a stored message when it is mapped, and has none for one never edited', async () => {
		updated({ ...stored, editDate: 9500 });
		await expect(repository.updateContent(key, 'one', [])).resolves.toHaveProperty('editDate', 9500);

		updated(stored);
		await expect(repository.updateContent(key, 'one', [])).resolves.not.toHaveProperty('editDate');
	});
});

describe('ChatMessageRepository history', () => {
	it('reads the history of one chat of a meeting, and of a room across its meetings, apart from the other chat', async () => {
		const repository = new ChatMessageRepository(logger as unknown as LoggerService);
		const findMany = jest
			.spyOn(repository as unknown as { findMany: (...args: unknown[]) => Promise<unknown> }, 'findMany')
			.mockResolvedValue({});
		const sort = { sortField: 'storedDate', sortOrder: 'desc' };

		await repository.findPage({ roomId: 'room-1', meetingId: 'RM_1', channel: 'moderators' }, { maxItems: 20 });
		await repository.findPage({ roomId: 'room-1', channel: 'all' }, { maxItems: 20, nextPageToken: 'next' });
		await repository.findPage({ roomId: 'room-1' }, { maxItems: 20 });

		expect(findMany).toHaveBeenNthCalledWith(
			1,
			{ roomId: 'room-1', meetingId: 'RM_1', channel: 'moderators' },
			{ maxItems: 20, ...sort }
		);
		expect(findMany).toHaveBeenNthCalledWith(
			3,
			{ roomId: 'room-1', channel: { $in: ['all', 'moderators'] } },
			{ maxItems: 20, ...sort }
		);
		expect(findMany).toHaveBeenNthCalledWith(
			2,
			{ roomId: 'room-1', channel: 'all' },
			{ maxItems: 20, nextPageToken: 'next', ...sort }
		);
	});
});

describe('ChatMessageRepository.findFiles', () => {
	let aggregate: jest.SpiedFunction<typeof MeetChatMessageModel.aggregate>;
	const hint = jest.fn();
	let repository: ChatMessageRepository;
	const window = { roomId: 'room-1', channel: 'all' as const };
	const file = { fileId: 'f-1', name: 'plan.pdf', mimeType: 'application/pdf', size: 10 };
	const row = (index: number, fileIndex = 0) => ({
		_id: new Types.ObjectId(),
		storedDate: 9000 - index,
		fileIndex,
		file: { ...file, fileId: `f-${index}-${fileIndex}` },
		messageId: `id-${index}`,
		meetingId: 'RM_1',
		channel: 'all',
		sender,
		sendDate: 8000 - index
	});

	const rowsRead = (rows: unknown[]) => {
		aggregate.mockReturnValue({ hint, exec: async () => rows } as never);
		hint.mockReturnValue({ exec: async () => rows } as never);
	};
	const pipelineRead = () => aggregate.mock.calls[0][0] as Array<Record<string, any>>;

	beforeEach(() => {
		jest.clearAllMocks();
		aggregate = jest.spyOn(MeetChatMessageModel, 'aggregate');
		rowsRead([]);
		repository = new ChatMessageRepository(logger as unknown as LoggerService);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('reads the messages of the chat that carry files, newest first, one entry per file, one more than the page', async () => {
		await repository.findFiles({ ...window, meetingId: 'RM_1' }, { maxItems: 30 });

		const [match, sort, unwind, typeAndCursor, limit] = pipelineRead();
		expect(match.$match).toEqual({
			roomId: 'room-1',
			channel: 'all',
			meetingId: 'RM_1',
			'files.0': { $exists: true }
		});
		expect(sort.$sort).toEqual({ storedDate: -1, _id: -1 });
		expect(unwind.$unwind).toEqual({ path: '$files', includeArrayIndex: 'fileIndex' });
		expect(typeAndCursor.$match).toEqual({ 'files.deleteDate': { $exists: false } });
		expect(limit.$limit).toBe(31);
	});

	it('names the index of the messages that carry files for the meeting and for the room', async () => {
		await repository.findFiles({ ...window, meetingId: 'RM_1' }, { maxItems: 30 });
		await repository.findFiles(window, { maxItems: 30 });

		expect(hint.mock.calls).toEqual([
			[{ roomId: 1, meetingId: 1, channel: 1, storedDate: -1, _id: -1 }],
			[{ roomId: 1, channel: 1, storedDate: -1, _id: -1 }]
		]);
	});

	it('reads the chat of the whole room when it names no meeting', async () => {
		await repository.findFiles({ ...window, channel: 'moderators' }, { maxItems: 30 });

		expect(pipelineRead()[0].$match).toEqual({
			roomId: 'room-1',
			channel: 'moderators',
			'files.0': { $exists: true }
		});
	});

	it('reads both chats of the room when it names none', async () => {
		await repository.findFiles({ roomId: 'room-1' }, { maxItems: 30 });

		expect(pipelineRead()[0].$match).toEqual({
			roomId: 'room-1',
			channel: { $in: ['all', 'moderators'] },
			'files.0': { $exists: true }
		});
		expect(hint.mock.calls[0]).toEqual([{ roomId: 1, channel: 1, storedDate: -1, _id: -1 }]);
	});

	it.each(['documents', 'images', 'multimedia'] as const)('keeps the files of the %s mime types', async (type) => {
		await repository.findFiles(window, { type, maxItems: 30 });

		expect(pipelineRead()[3].$match).toEqual({
			'files.deleteDate': { $exists: false },
			'files.mimeType': { $in: MEET_CHAT_FILE_TYPE_MIME_TYPES[type] }
		});
	});

	it('keeps the files whose name matches as the match mode and the case say', async () => {
		await repository.findFiles(window, {
			name: 'ruta',
			nameMatchMode: TextMatchMode.PARTIAL,
			nameCaseInsensitive: true,
			maxItems: 30
		});

		expect(pipelineRead()[3].$match['files.name']).toEqual(/ruta/i);
	});

	it('serves the entries of a page without its position, and no token when nothing follows', async () => {
		rowsRead([row(0), row(1)]);

		const page = await repository.findFiles(window, { maxItems: 2 });

		expect(page.items.map(({ file: { fileId }, messageId }) => [fileId, messageId])).toEqual([
			['f-0-0', 'id-0'],
			['f-1-0', 'id-1']
		]);
		expect(page.items[0]).toEqual({
			file: { ...file, fileId: 'f-0-0' },
			messageId: 'id-0',
			meetingId: 'RM_1',
			channel: 'all',
			sender,
			sendDate: 8000
		});
		expect(page).toMatchObject({ isTruncated: false, nextPageToken: undefined });
	});

	it('continues a page that ends inside a message from the file after its last one', async () => {
		const rows = [row(0, 0), row(0, 1), row(0, 2)];
		rowsRead(rows);

		const first = await repository.findFiles(window, { maxItems: 2 });
		aggregate.mockClear();
		rowsRead([]);
		await repository.findFiles(window, { maxItems: 2, nextPageToken: first.nextPageToken });

		expect(first.items).toHaveLength(2);
		expect(first.isTruncated).toBe(true);
		const [match, , , afterCursor] = pipelineRead();
		expect(match.$match.storedDate).toEqual({ $lte: 9000 });
		expect(afterCursor.$match.$or).toEqual([
			{ storedDate: { $lt: 9000 } },
			{ storedDate: 9000, _id: { $lt: rows[1]._id } },
			{ storedDate: 9000, _id: rows[1]._id, fileIndex: { $gt: 1 } }
		]);
	});

	it.each([
		['one that is not base64 JSON', 'not a token'],
		[
			'one of the messages list, with no file position',
			encodePaginationCursor({ _id: new Types.ObjectId() }, 'storedDate')
		],
		[
			'one whose date is not a number',
			encodePaginationCursor({ _id: new Types.ObjectId(), storedDate: 'x' } as { _id: unknown }, 'storedDate', 0)
		],
		[
			'one with an operator as its position',
			Buffer.from(
				JSON.stringify({ fieldValue: 1, id: new Types.ObjectId().toString(), itemIndex: { $gt: 0 } })
			).toString('base64')
		]
	])('refuses with 400, without reading, %s', async (_description, nextPageToken) => {
		await expect(repository.findFiles(window, { maxItems: 30, nextPageToken })).rejects.toMatchObject({
			statusCode: 400
		});
		expect(aggregate).not.toHaveBeenCalled();
	});
});

describe('ChatMessageRepository.fileIdsOfMessage', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	const stubFindOne = (stored: unknown) => {
		const read = jest.fn().mockReturnValue({ lean: () => ({ exec: async () => stored }) });
		const findOne = jest.spyOn(MeetChatMessageModel, 'findOne').mockReturnValue({ read } as never);

		return { findOne, read };
	};

	it('reads the ids of all the files of a stored message in one query, from the primary', async () => {
		const { findOne, read } = stubFindOne({ files: [{ fileId: 'file-a' }, { fileId: 'file-b' }] });
		const repository = new ChatMessageRepository(logger as unknown as LoggerService);

		await expect(repository.fileIdsOfMessage('room-1', 'alice', 'msg-1')).resolves.toEqual(['file-a', 'file-b']);

		expect(findOne).toHaveBeenCalledTimes(1);
		expect(findOne.mock.calls[0]).toEqual([
			{ roomId: 'room-1', 'sender.participantIdentity': 'alice', messageId: 'msg-1' },
			{ _id: 0, 'files.fileId': 1 }
		]);
		expect(read).toHaveBeenCalledWith('primary');
	});

	it.each([
		['is not stored', null],
		['lists no files', {}]
	])('has no files for a message that %s', async (_case, stored) => {
		stubFindOne(stored);
		const repository = new ChatMessageRepository(logger as unknown as LoggerService);

		await expect(repository.fileIdsOfMessage('room-1', 'alice', 'msg-1')).resolves.toEqual([]);
	});
});

describe('ChatMessageRepository.markFileDeleted', () => {
	let findOneAndUpdate: jest.SpiedFunction<typeof MeetChatMessageModel.findOneAndUpdate>;
	let repository: ChatMessageRepository;

	beforeEach(() => {
		findOneAndUpdate = jest.spyOn(MeetChatMessageModel, 'findOneAndUpdate');
		findOneAndUpdate.mockReturnValue({ exec: async () => null } as never);
		repository = new ChatMessageRepository(logger as unknown as LoggerService);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('empties that one file, on the message of the room that carries it and neither it nor the file deleted', async () => {
		jest.spyOn(Date, 'now').mockReturnValue(9800);

		await expect(repository.markFileDeleted('room-1', 'f-1')).resolves.toBeUndefined();

		const [filter, update, options] = findOneAndUpdate.mock.calls[0];
		expect(filter).toEqual({
			roomId: 'room-1',
			'files.fileId': 'f-1',
			'files.0': { $exists: true },
			deleteDate: { $exists: false },
			files: { $elemMatch: { fileId: 'f-1', deleteDate: { $exists: false } } }
		});
		expect(update).toEqual({
			$set: {
				'files.$[file].deleteDate': 9800,
				'files.$[file].name': '',
				'files.$[file].mimeType': '',
				'files.$[file].size': 0
			}
		});
		expect(options).toMatchObject({ arrayFilters: [{ 'file.fileId': 'f-1' }] });
	});
});
