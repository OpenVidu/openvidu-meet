import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { MeetParticipantType } from '@openvidu-meet/typings';
import { MeetChatMessageModel } from '../../../src/models/mongoose-schemas/chat-message.schema.js';
import { ChatMessageRepository } from '../../../src/repositories/chat-message.repository.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const participant = { identity: 'alice', name: 'Alice', type: MeetParticipantType.USER };
const messages = ['one', 'two', '$5 off'].map((text, index) => ({
	roomId: 'room-1',
	meetingId: 'RM_meeting-1',
	meetingStartDate: 5000,
	messageId: `id-${index}`,
	channel: 'all' as const,
	text,
	participant
}));
const DUPLICATE_KEY = 11000;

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
		const documents = messages.map((message) => ({ ...message, sendDate: 9000, schemaVersion: 1 }));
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
					'participant.identity': 'alice',
					messageId: 'id-2',
					sendDate: { $exists: false }
				},
				update: [
					{
						$set: expect.objectContaining({
							text: { $literal: '$5 off' },
							sendDate: { $toLong: '$$NOW' }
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
