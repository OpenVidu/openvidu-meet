import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { MeetFileModel } from '../../../src/models/mongoose-schemas/file.schema.js';
import { FileRepository } from '../../../src/repositories/file.repository.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const owner = { roomId: 'room-1', meetingId: 'RM_now', participantIdentity: 'alice' };
const ownerFilter = { roomId: 'room-1', meetingId: 'RM_now', 'participant.participantIdentity': 'alice' };
const record = (fileId: string, fields: object = {}) => ({
	schemaVersion: 1,
	fileId,
	roomId: 'room-1',
	meetingId: 'RM_now',
	participant: { participantIdentity: 'alice', participantName: 'Alice' },
	name: `${fileId}.pdf`,
	mimeType: 'application/pdf',
	sizeBytes: 3,
	uploadDate: 1,
	kept: false,
	...fields
});

describe('FileRepository', () => {
	let find: jest.Mock<(...args: unknown[]) => unknown>;
	let updateMany: jest.Mock<(...args: unknown[]) => unknown>;
	let updateOne: jest.Mock<(...args: unknown[]) => unknown>;
	let countDocuments: jest.Mock<(...args: unknown[]) => unknown>;
	let repository: FileRepository;

	const found = (documents: unknown[]) =>
		find.mockReturnValue({ lean: () => ({ exec: async () => documents }) } as never);
	const updated = (...modifiedCounts: number[]) => {
		for (const modifiedCount of modifiedCounts) {
			updateMany.mockReturnValueOnce({ exec: async () => ({ modifiedCount }) } as never);
		}
	};

	beforeEach(() => {
		jest.clearAllMocks();
		find = jest.spyOn(MeetFileModel, 'find') as unknown as typeof find;
		updateMany = jest.spyOn(MeetFileModel, 'updateMany') as unknown as typeof updateMany;
		updateOne = jest.spyOn(MeetFileModel, 'updateOne') as unknown as typeof updateOne;
		countDocuments = jest.spyOn(MeetFileModel, 'countDocuments') as unknown as typeof countDocuments;
		repository = new FileRepository(logger as unknown as LoggerService);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('assignToMessage', () => {
		it("looks only among the sender's uploaded files that are unsent or already of this message, being deleted none", async () => {
			found([]);

			await repository.assignToMessage(owner, ['a'], 'alice:m', 'all');

			expect(find).toHaveBeenCalledWith({
				...ownerFilter,
				fileId: { $in: ['a'] },
				deleting: { $ne: true },
				uploadDate: { $exists: true },
				$or: [{ messageId: { $exists: false } }, { messageId: 'alice:m', channel: 'all' }]
			});
		});

		it('sends nothing when a file is not found', async () => {
			found([record('a')]);

			await expect(repository.assignToMessage(owner, ['a', 'b'], 'alice:m', 'all')).resolves.toBeUndefined();

			expect(updateOne).not.toHaveBeenCalled();
		});

		const gave = (...modifiedCounts: number[]) => {
			for (const modifiedCount of modifiedCounts) {
				updateOne.mockReturnValueOnce({ exec: async () => ({ modifiedCount }) } as never);
			}
		};
		const holding = (count: number) => countDocuments.mockReturnValue({ exec: async () => count } as never);

		it('gives each unsent file to the message with its own update and answers every file in the order asked, without the schema version', async () => {
			found([record('a'), record('b', { messageId: 'alice:m', channel: 'all' })]);
			gave(1);

			const files = await repository.assignToMessage(owner, ['b', 'a'], 'alice:m', 'all');

			expect(files!.map(({ fileId }) => fileId)).toEqual(['b', 'a']);
			expect(files![1]).toMatchObject({ messageId: 'alice:m', channel: 'all' });
			expect(files![0]).not.toHaveProperty('schemaVersion');
			expect(updateOne).toHaveBeenCalledTimes(1);
			expect(updateOne).toHaveBeenCalledWith(
				{ ...ownerFilter, fileId: 'a', deleting: { $ne: true }, messageId: { $exists: false } },
				{ $set: { messageId: 'alice:m', channel: 'all' } }
			);
			expect(countDocuments).not.toHaveBeenCalled();
		});

		it('answers the files an identical call, running at once, gave, and releases nothing', async () => {
			found([record('a'), record('b')]);
			gave(0, 0);
			holding(2);

			const files = await repository.assignToMessage(owner, ['a', 'b'], 'alice:m', 'all');

			expect(files!.map(({ fileId }) => fileId)).toEqual(['a', 'b']);
			expect(countDocuments).toHaveBeenCalledWith({
				...ownerFilter,
				fileId: { $in: ['a', 'b'] },
				messageId: 'alice:m',
				channel: 'all',
				deleting: { $ne: true }
			});
			expect(updateMany).not.toHaveBeenCalled();
		});

		it('releases only the files this call gave, and sends nothing, when another is not held by the message', async () => {
			found([record('a'), record('b'), record('c')]);
			gave(1, 0, 0);
			holding(2);
			updated(1);

			await expect(repository.assignToMessage(owner, ['a', 'b', 'c'], 'alice:m', 'all')).resolves.toBeUndefined();

			expect(updateMany).toHaveBeenCalledWith(
				{ fileId: { $in: ['a'] }, messageId: 'alice:m', channel: 'all', kept: false },
				{ $unset: { messageId: 1, channel: 1 } }
			);
		});
	});

	describe('marking as being deleted', () => {
		const marking = (documents: unknown[] = []) => {
			found(documents);
			updated(documents.length);
		};
		const mark = { $set: { deleting: true, kept: false } };

		it('marks by the conditions that selected the files, so a file written to meanwhile is not marked, and answers the files being deleted', async () => {
			marking([record('a', { deleting: true })]);

			const files = await repository.markDeletingUnsent(owner);

			const filter = { ...ownerFilter, messageId: { $exists: false } };
			expect(updateMany).toHaveBeenCalledWith(filter, mark);
			expect(find).toHaveBeenCalledWith({ ...filter, deleting: true }, expect.anything());
			expect(files.map(({ fileId }) => fileId)).toEqual(['a']);
			expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(find.mock.invocationCallOrder[0]);
		});

		it('answers a file that is being deleted already, which the update leaves as it is', async () => {
			found([record('a', { deleting: true })]);
			updated(0);

			const files = await repository.markDeletingUnkept({ fileId: 'a' });

			expect(files.map(({ fileId }) => fileId)).toEqual(['a']);
		});

		it.each([
			['unsent', undefined, { $exists: false }],
			['sent', 'alice:m', 'alice:m']
		])(
			'takes a file that was %s when read only if it is still not kept and in that state',
			async (_case, messageId, condition) => {
				marking();

				await repository.markDeletingUnkept({ fileId: 'a', messageId });

				expect(updateMany).toHaveBeenCalledWith({ fileId: 'a', kept: false, messageId: condition }, mark);
			}
		);

		it.each([
			['every file', false, { roomId: 'room-1', meetingId: 'RM_now', kept: false }],
			[
				'only the unsent files',
				true,
				{ roomId: 'room-1', meetingId: 'RM_now', kept: false, messageId: { $exists: false } }
			]
		])('takes of a meeting that ends %s that no stored message keeps', async (_case, onlyUnsent, filter) => {
			marking();

			await repository.markDeletingOfMeeting('room-1', 'RM_now', onlyUnsent);

			expect(updateMany).toHaveBeenCalledWith(filter, mark);
		});

		it('takes the files of a message by its sender, and the sent ones only when reading them', async () => {
			marking();
			await repository.markDeletingOfMessage({
				roomId: 'room-1',
				messageId: 'alice:m',
				channel: 'all',
				sender: 'alice'
			});
			expect(updateMany).toHaveBeenLastCalledWith(
				{ roomId: 'room-1', messageId: 'alice:m', channel: 'all', 'participant.participantIdentity': 'alice' },
				mark
			);

			found([]);
			await repository.findSentOfMessage({ roomId: 'room-1', meetingId: 'RM_now', messageId: 'alice:m' });
			expect(find).toHaveBeenLastCalledWith(
				{ roomId: 'room-1', meetingId: 'RM_now', messageId: 'alice:m', deleting: { $ne: true } },
				expect.anything()
			);
		});
	});

	it('writes kept only on files that are not being deleted', async () => {
		updated(1);

		await repository.markKept(['a']);

		expect(updateMany).toHaveBeenCalledWith(
			{ fileId: { $in: ['a'] }, deleting: { $ne: true } },
			{ $set: { kept: true } }
		);
	});

	describe('findUnkeptPage', () => {
		const paged = (documents: unknown[]) => {
			const query = { sort: jest.fn(), limit: jest.fn(), lean: jest.fn(), exec: async () => documents };
			query.sort.mockReturnValue(query);
			query.limit.mockReturnValue(query);
			query.lean.mockReturnValue(query);
			find.mockReturnValue(query as never);
		};

		it('answers the cursor of the next page when the page is full and none on the last', async () => {
			paged([
				{ ...record('a'), _id: 'id-1' },
				{ ...record('b'), _id: 'id-2' }
			]);
			expect((await repository.findUnkeptPage(undefined, 2)).next).toBe('id-2');

			paged([{ ...record('a'), _id: 'id-1' }]);
			expect((await repository.findUnkeptPage('id-0', 2)).next).toBeUndefined();
			expect(find).toHaveBeenLastCalledWith({ kept: false, _id: { $gt: 'id-0' } });
		});
	});
});
