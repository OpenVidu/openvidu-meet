import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { encryptedFileSize, MeetChatHistory } from '@openvidu-meet/typings';
import { Readable } from 'stream';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../src/environment.js';
import { MeetLock } from '../../../src/helpers/redis.helper.js';
import { errorFileNotFound } from '../../../src/models/error.model.js';
import type { MeetFile } from '../../../src/models/file.model.js';
import { FileService } from '../../../src/services/file.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 0x41)]);
const MEGABYTE = 1024 * 1024;

const pngOf = (width: number, height: number) => {
	const size = Buffer.alloc(8);
	size.writeUInt32BE(width);
	size.writeUInt32BE(height, 4);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
		Buffer.from('IHDR'),
		size,
		Buffer.alloc(100)
	]);
};

const metadataOf = (config: object) => JSON.stringify({ roomOptions: { config } });
const SHARING = metadataOf({
	chat: { enabled: true, persist: false },
	file: { enabled: true },
	e2ee: { enabled: false }
});
const ENCRYPTED = metadataOf({
	chat: { enabled: true, persist: false },
	file: { enabled: true },
	e2ee: { enabled: true }
});
const SAVING_ALL = metadataOf({
	chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS },
	file: { enabled: true }
});
const SAVING_CURRENT = metadataOf({
	chat: { enabled: true, persist: true, history: MeetChatHistory.CURRENT_MEETING },
	file: { enabled: true }
});

const file = (fields: Partial<MeetFile> = {}): MeetFile => ({
	fileId: 'file-1',
	roomId: 'room-1',
	meetingId: 'RM_now',
	participant: { participantIdentity: 'alice', participantName: 'Alice' },
	name: 'plan.pdf',
	mimeType: 'application/pdf',
	sizeBytes: PDF.length,
	kept: false,
	messageId: 'alice:m1',
	channel: 'all',
	...fields
});

const FILE_REPOSITORY_METHODS = [
	'create',
	'findByFileId',
	'findSentOfMessage',
	'countUnsent',
	'markUploaded',
	'assignToMessage',
	'markKept',
	'markDeletingUnsent',
	'markDeletingOfMessage',
	'markDeletingOfMeeting',
	'markDeletingOfRoom',
	'markDeletingUnkept',
	'deleteByFileIds',
	'findUnkeptPage',
	'findRoomIdsPage'
] as const;

const unavailable = new Error('down');

describe('FileService', () => {
	let fileRepository: Record<
		(typeof FILE_REPOSITORY_METHODS)[number],
		jest.Mock<(...args: unknown[]) => Promise<unknown>>
	>;
	let chatMessageRepository: { messageHasFile: jest.Mock<(...args: unknown[]) => Promise<boolean>> };
	let roomRepository: { findByRoomId: jest.Mock<(...args: unknown[]) => Promise<unknown>> };
	let blobStorage: Record<
		| 'putFile'
		| 'getFileMedia'
		| 'deleteFiles'
		| 'deleteRoomFiles'
		| 'putFilePreview'
		| 'getFilePreviewMedia'
		| 'deleteFilePreview',
		jest.Mock<(...args: unknown[]) => Promise<unknown>>
	>;
	let livekitService: Record<
		'findRoomOrUnavailable' | 'findRoom' | 'findParticipant',
		jest.Mock<(...args: unknown[]) => Promise<unknown>>
	>;
	let chatAccess: { canWrite: jest.Mock<(...args: unknown[]) => Promise<string>> };
	let mutexService: { withRetryLock: jest.Mock<(...args: unknown[]) => Promise<unknown>> };
	let service: FileService;

	const inMeeting = (metadata = SHARING, sid = 'RM_now') => {
		livekitService.findRoomOrUnavailable.mockResolvedValue({ sid, metadata });
		livekitService.findRoom.mockResolvedValue({ sid, metadata });
		livekitService.findParticipant.mockResolvedValue({ identity: 'alice', name: 'Alice' });
	};

	const upload = (overrides: Partial<Parameters<FileService['upload']>[0]> = {}, content: Buffer = PDF) =>
		service.upload({
			roomId: 'room-1',
			participantIdentity: 'alice',
			encodedName: 'plan.pdf',
			contentLength: content.length,
			body: Readable.from([content]),
			signal: new AbortController().signal,
			...overrides
		});

	const reader = { badge: 'other' as never, permissions: { chatRead: true } as never };

	beforeEach(() => {
		jest.clearAllMocks();
		MEET_ENV.FILE_MAX_SIZE_MB = 1;
		MEET_ENV.FILE_ALLOWED_TYPES = ['pdf', 'png', 'dwg'];
		fileRepository = Object.fromEntries(
			FILE_REPOSITORY_METHODS.map((name) => [
				name,
				jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue([])
			])
		) as typeof fileRepository;
		fileRepository.countUnsent.mockResolvedValue(1);
		fileRepository.markUploaded.mockResolvedValue(true);
		fileRepository.findUnkeptPage.mockResolvedValue({ files: [], next: undefined });
		chatMessageRepository = {
			messageHasFile: jest.fn<(...args: unknown[]) => Promise<boolean>>().mockResolvedValue(false)
		};
		roomRepository = {
			findByRoomId: jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue({ roomId: 'room-1' })
		};
		blobStorage = Object.fromEntries(
			[
				'putFile',
				'getFileMedia',
				'deleteFiles',
				'deleteRoomFiles',
				'putFilePreview',
				'getFilePreviewMedia',
				'deleteFilePreview'
			].map((name) => [name, jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(undefined)])
		) as typeof blobStorage;
		livekitService = {
			findRoomOrUnavailable: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
			findRoom: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
			findParticipant: jest.fn<(...args: unknown[]) => Promise<unknown>>()
		};
		chatAccess = { canWrite: jest.fn<(...args: unknown[]) => Promise<string>>().mockResolvedValue('allowed') };
		mutexService = {
			withRetryLock: jest
				.fn<(...args: unknown[]) => Promise<unknown>>()
				.mockImplementation((_key, _ttl, callback) => (callback as () => Promise<unknown>)())
		};
		inMeeting();
		service = new FileService(
			logger as unknown as LoggerService,
			fileRepository as never,
			chatMessageRepository as never,
			roomRepository as never,
			blobStorage as never,
			livekitService as never,
			chatAccess as never,
			mutexService as never
		);
	});

	describe('upload', () => {
		it('records the file before its content, stores the content under the recorded type and marks it uploaded', async () => {
			const result = await upload({ encodedName: 'informe%20a%C3%B1o.PDF' });

			expect(result).toEqual({
				fileId: expect.any(String),
				name: 'informe año.PDF',
				mimeType: 'application/pdf',
				sizeBytes: PDF.length
			});
			expect(fileRepository.create).toHaveBeenCalledWith(
				expect.objectContaining({
					fileId: result.fileId,
					roomId: 'room-1',
					meetingId: 'RM_now',
					participant: { participantIdentity: 'alice', participantName: 'Alice' },
					kept: false
				})
			);
			expect(fileRepository.create.mock.invocationCallOrder[0]).toBeLessThan(
				blobStorage.putFile.mock.invocationCallOrder[0]
			);
			expect(blobStorage.putFile).toHaveBeenCalledWith(
				'room-1',
				result.fileId,
				expect.anything(),
				expect.objectContaining({ contentLength: PDF.length, contentType: 'application/pdf' })
			);
			expect(fileRepository.markUploaded).toHaveBeenCalledWith(result.fileId, expect.any(Number));
		});

		it('gives an extension Meet does not know the type application/octet-stream and checks nothing of its content', async () => {
			const result = await upload({ encodedName: 'floor.dwg' }, Buffer.from('anything'));

			expect(result.mimeType).toBe('application/octet-stream');
		});

		it.each([
			[
				'the participant is not in the meeting',
				() => livekitService.findParticipant.mockResolvedValue(undefined),
				403
			],
			['no meeting runs', () => livekitService.findRoomOrUnavailable.mockResolvedValue(undefined), 403],
			[
				'the media server cannot say',
				() => livekitService.findRoomOrUnavailable.mockRejectedValue(unavailable),
				503
			],
			[
				'the meeting shares no files',
				() => inMeeting(metadataOf({ chat: { enabled: true }, file: { enabled: false } })),
				403
			]
		])('answers %s with %s and records nothing', async (_case, arrange, status) => {
			arrange();

			await expect(upload()).rejects.toMatchObject({ statusCode: status });

			expect(fileRepository.create).not.toHaveBeenCalled();
		});

		it.each([
			['without a length', { contentLength: undefined }, 411],
			['over the limit', { contentLength: MEGABYTE + 1 }, 413],
			['of a type that is not allowed', { encodedName: 'installer.exe' }, 415],
			['without an extension', { encodedName: 'README' }, 415],
			['empty', { contentLength: 0 }, 415]
		])('answers a file %s with %s before recording it or reading its body', async (_case, overrides, status) => {
			await expect(upload(overrides as never)).rejects.toMatchObject({ statusCode: status });

			expect(fileRepository.create).not.toHaveBeenCalled();
			expect(blobStorage.putFile).not.toHaveBeenCalled();
		});

		it('answers 415 for a program renamed to .pdf, deletes the record and stores nothing', async () => {
			await expect(
				upload({}, Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(100)]))
			).rejects.toMatchObject({
				statusCode: 415
			});

			expect(blobStorage.putFile).not.toHaveBeenCalled();
			expect(fileRepository.markDeletingUnkept).toHaveBeenCalledTimes(1);
		});

		it('answers 409 for the eleventh unsent file and records nothing', async () => {
			fileRepository.countUnsent.mockResolvedValue(10);

			await expect(upload()).rejects.toMatchObject({ statusCode: 409 });

			expect(fileRepository.create).not.toHaveBeenCalled();
			expect(blobStorage.putFile).not.toHaveBeenCalled();
		});

		it('counts and records under the lock of the participant, and answers 503 when it is not taken', async () => {
			await upload();

			expect(mutexService.withRetryLock).toHaveBeenCalledWith(
				MeetLock.getChatFilesLock('room-1', 'alice'),
				expect.any(Number),
				expect.any(Function),
				INTERNAL_CONFIG.CHAT_FILES_LOCK_ATTEMPTS,
				INTERNAL_CONFIG.CHAT_FILES_LOCK_RETRY_DELAY
			);

			mutexService.withRetryLock.mockResolvedValue(null);
			fileRepository.create.mockClear();

			await expect(upload()).rejects.toMatchObject({ statusCode: 503 });

			expect(fileRepository.create).not.toHaveBeenCalled();
		});

		it('answers 503 and deletes the record when the storage fails', async () => {
			blobStorage.putFile.mockRejectedValue(unavailable);

			await expect(upload()).rejects.toMatchObject({ statusCode: 503 });

			expect(fileRepository.markDeletingUnkept).toHaveBeenCalledTimes(1);
			expect(fileRepository.markUploaded).not.toHaveBeenCalled();
		});

		it('answers 503 and records nothing when the database fails', async () => {
			fileRepository.create.mockRejectedValue(unavailable);

			await expect(upload()).rejects.toMatchObject({ statusCode: 503 });

			expect(blobStorage.putFile).not.toHaveBeenCalled();
		});

		it('deletes the content and answers 404 when the record is gone by the time the upload ends', async () => {
			fileRepository.markUploaded.mockResolvedValue(false);
			fileRepository.markDeletingUnkept.mockResolvedValue([]);

			await expect(upload()).rejects.toMatchObject({ statusCode: 404 });

			const [, storedFileId] = blobStorage.putFile.mock.calls[0];
			expect(blobStorage.deleteFiles).toHaveBeenCalledWith([expect.objectContaining({ fileId: storedFileId })]);
		});

		it('discards the file at once when the client leaves after the content was stored and before the answer', async () => {
			const client = new AbortController();
			blobStorage.putFile.mockImplementation(async () => client.abort());

			await expect(upload({ signal: client.signal })).rejects.toMatchObject({ name: 'AbortError' });

			expect(fileRepository.markUploaded).not.toHaveBeenCalled();
			expect(blobStorage.deleteFiles).toHaveBeenCalledTimes(1);
		});

		it('leaves the record and the content for the clean-up when a cut upload cannot be discarded either', async () => {
			const body = new Readable({ read() {} });
			setImmediate(() => body.destroy(new Error('aborted')));
			fileRepository.markDeletingUnkept.mockRejectedValue(unavailable);

			await expect(upload({ body, contentLength: 1000 })).rejects.toThrow('aborted');

			expect(blobStorage.putFile).not.toHaveBeenCalled();
			expect(logger.warn).toHaveBeenCalled();
		});

		it('deletes the record and stores nothing when the connection of the upload is gone before its head arrives', async () => {
			const body = new Readable({ read() {} });
			body.destroy(new Error('aborted'));

			await expect(upload({ body, contentLength: 1000 })).rejects.toThrow('aborted');

			expect(blobStorage.putFile).not.toHaveBeenCalled();
			expect(fileRepository.markDeletingUnkept).toHaveBeenCalledTimes(1);
		});

		it('waits for the head of an upload that arrives in pieces and stores all of it', async () => {
			const stored: Buffer[] = [];
			blobStorage.putFile.mockImplementation(async (...args) => {
				for await (const chunk of args[2] as Readable) stored.push(chunk as Buffer);
			});

			await upload({ body: Readable.from([PDF.subarray(0, 3), PDF.subarray(3, 20), PDF.subarray(20)]) });

			expect(Buffer.concat(stored)).toEqual(PDF);
		});
	});

	describe('upload in an encrypted meeting', () => {
		const encryptedLimit = encryptedFileSize(MEGABYTE);
		const ciphertext = (length: number) => Buffer.alloc(length, 0x5a);

		beforeEach(() => inMeeting(ENCRYPTED));

		it('stores a body at the limit plus what encryption adds under the fileId, as application/octet-stream', async () => {
			const content = ciphertext(encryptedLimit);

			const result = await upload({ encodedName: 'plan.pdf' }, content);

			expect(result).toEqual({
				fileId: expect.any(String),
				name: result.fileId,
				mimeType: 'application/octet-stream',
				sizeBytes: encryptedLimit
			});
			expect(blobStorage.putFile).toHaveBeenCalledWith(
				'room-1',
				result.fileId,
				expect.anything(),
				expect.objectContaining({ contentLength: encryptedLimit, contentType: 'application/octet-stream' })
			);
			expect(fileRepository.markUploaded).toHaveBeenCalledWith(result.fileId, expect.any(Number));
		});

		it('answers 413 naming the limit of the file for a body one byte over the limit plus what encryption adds', async () => {
			await expect(upload({}, ciphertext(encryptedLimit + 1))).rejects.toMatchObject({
				statusCode: 413,
				message: expect.stringContaining(`${MEGABYTE} bytes`)
			});

			expect(fileRepository.create).not.toHaveBeenCalled();
		});

		it('accepts a body named installer.exe and one without a name, as it checks neither type nor content', async () => {
			const named = await upload({ encodedName: 'installer.exe' }, ciphertext(100));
			const unnamed = await upload({ encodedName: undefined }, ciphertext(100));

			expect(named.name).toBe(named.fileId);
			expect(unnamed.name).toBe(unnamed.fileId);
			expect(blobStorage.putFile).toHaveBeenCalledTimes(2);
		});

		it('still answers 411 without a length and 415 for an empty body', async () => {
			await expect(upload({ contentLength: undefined })).rejects.toMatchObject({ statusCode: 411 });
			await expect(upload({ contentLength: 0 }, Buffer.alloc(0))).rejects.toMatchObject({ statusCode: 415 });

			expect(fileRepository.create).not.toHaveBeenCalled();
		});

		it('answers 403 when the room has files off, with encryption on', async () => {
			inMeeting(metadataOf({ chat: { enabled: true }, file: { enabled: false }, e2ee: { enabled: true } }));

			await expect(upload({}, ciphertext(100))).rejects.toMatchObject({ statusCode: 403 });
		});
	});

	describe('send', () => {
		const request = {
			messageId: 'alice:3f2b8c1e-5a47-4d0e-9c1b-7e6a2d4f8b10',
			channel: 'all' as const,
			fileIds: ['file-1', 'file-2']
		};

		it('gives the files to the message and answers them in the order asked', async () => {
			fileRepository.assignToMessage.mockResolvedValue([file({ fileId: 'file-1' }), file({ fileId: 'file-2' })]);

			const files = await service.send('room-1', 'alice', request);

			expect(files.map(({ fileId }) => fileId)).toEqual(['file-1', 'file-2']);
			expect(fileRepository.assignToMessage).toHaveBeenCalledWith(
				{ roomId: 'room-1', meetingId: 'RM_now', participantIdentity: 'alice' },
				['file-1', 'file-2'],
				request.messageId,
				'all'
			);
		});

		it.each([
			['no files', { fileIds: [] }],
			['more than ten files', { fileIds: Array.from({ length: 11 }, (_, index) => `f${index}`) }],
			['a message id of another sender', { messageId: 'bob:m1' }]
		])('answers 409 for %s without asking anything else', async (_case, overrides) => {
			await expect(service.send('room-1', 'alice', { ...request, ...overrides })).rejects.toMatchObject({
				statusCode: 409
			});

			expect(fileRepository.assignToMessage).not.toHaveBeenCalled();
		});

		it('sends the id once when the request repeats it', async () => {
			fileRepository.assignToMessage.mockResolvedValue([file()]);

			await service.send('room-1', 'alice', { ...request, fileIds: ['file-1', 'file-1'] });

			expect(fileRepository.assignToMessage).toHaveBeenCalledWith(
				expect.anything(),
				['file-1'],
				request.messageId,
				'all'
			);
		});

		it('answers 409 when the files are not sendable', async () => {
			fileRepository.assignToMessage.mockResolvedValue(undefined);

			await expect(service.send('room-1', 'alice', request)).rejects.toMatchObject({ statusCode: 409 });
		});

		it('answers 403 when the meeting shares no files', async () => {
			inMeeting(metadataOf({ chat: { enabled: true }, file: { enabled: false } }));

			await expect(service.send('room-1', 'alice', request)).rejects.toMatchObject({ statusCode: 403 });
		});

		it('answers 403 for a chat the participant does not write in and 503 when that cannot be known', async () => {
			chatAccess.canWrite.mockResolvedValueOnce('refused').mockResolvedValueOnce('unconfirmed');

			await expect(service.send('room-1', 'alice', request)).rejects.toMatchObject({ statusCode: 403 });
			await expect(service.send('room-1', 'alice', request)).rejects.toMatchObject({ statusCode: 503 });
			expect(fileRepository.assignToMessage).not.toHaveBeenCalled();
		});
	});

	describe('discarding', () => {
		it('needs the participant in the meeting only: neither the sharing of files nor the right to write', async () => {
			inMeeting(metadataOf({ chat: { enabled: true }, file: { enabled: false } }));
			chatAccess.canWrite.mockResolvedValue('refused');
			fileRepository.markDeletingUnsent.mockResolvedValue([file({ messageId: undefined })]);

			await service.discardUnsent('room-1', 'alice');

			expect(fileRepository.markDeletingUnsent).toHaveBeenCalledWith({
				roomId: 'room-1',
				meetingId: 'RM_now',
				participantIdentity: 'alice'
			});
			expect(blobStorage.deleteFiles).toHaveBeenCalledWith([file({ messageId: undefined })]);
			expect(fileRepository.deleteByFileIds).toHaveBeenCalledWith(['file-1']);
		});

		describe('one file', () => {
			const writer = { chatRead: true, chatWrite: true } as never;
			const discard = (permissions?: never) => service.discardFile('room-1', 'alice', 'file-1', permissions);

			it('discards an unsent file of the participant with no permission asked', async () => {
				const unsent = file({ messageId: undefined });
				fileRepository.findByFileId.mockResolvedValue(unsent);
				fileRepository.markDeletingUnkept.mockResolvedValue([unsent]);

				await discard();

				expect(fileRepository.markDeletingUnkept).toHaveBeenCalledWith(unsent);
				expect(chatAccess.canWrite).not.toHaveBeenCalled();
				expect(blobStorage.deleteFiles).toHaveBeenCalledWith([unsent]);
			});

			it('discards a sent file of a participant who still writes in its chat', async () => {
				fileRepository.findByFileId.mockResolvedValue(file({ channel: 'moderators' }));

				await discard(writer);

				expect(chatAccess.canWrite.mock.calls[0].slice(0, 3)).toEqual(['room-1', 'alice', 'moderators']);
				expect(fileRepository.markDeletingUnkept).toHaveBeenCalledWith(file({ channel: 'moderators' }));
			});

			it.each([
				['a token without chatWrite', { chatRead: true } as never, 'allowed', 403],
				['a token without chatRead', { chatWrite: true } as never, 'allowed', 403],
				['no permissions of the token', undefined, 'allowed', 403],
				[
					'a participant who no longer writes in the chat',
					{ chatRead: true, chatWrite: true } as never,
					'refused',
					403
				],
				['a media server that cannot say', { chatRead: true, chatWrite: true } as never, 'unconfirmed', 503]
			])('answers %s with %s and keeps a sent file', async (_case, permissions, verdict, status) => {
				fileRepository.findByFileId.mockResolvedValue(file());
				chatAccess.canWrite.mockResolvedValue(verdict);

				await expect(discard(permissions)).rejects.toMatchObject({ statusCode: status });

				expect(fileRepository.markDeletingUnkept).not.toHaveBeenCalled();
				expect(blobStorage.deleteFiles).not.toHaveBeenCalled();
			});

			it.each([
				['one that does not exist', null],
				[
					'one of another participant',
					file({ participant: { participantIdentity: 'bob', participantName: 'Bob' } })
				],
				['one of another meeting', file({ meetingId: 'RM_before' })],
				['one of another room', file({ roomId: 'room-2' })]
			])('leaves alone %s', async (_case, record) => {
				fileRepository.findByFileId.mockResolvedValue(record);

				await discard(writer);

				expect(fileRepository.markDeletingUnkept).not.toHaveBeenCalled();
			});
		});

		it('answers 403 to a participant who is not in the meeting', async () => {
			livekitService.findParticipant.mockResolvedValue(undefined);

			await expect(service.discardUnsent('room-1', 'alice')).rejects.toMatchObject({ statusCode: 403 });
		});

		it('answers the same, and keeps the records for the clean-up, when the storage cannot delete the content', async () => {
			fileRepository.markDeletingUnsent.mockResolvedValue([file()]);
			blobStorage.deleteFiles.mockRejectedValue(unavailable);

			await service.discardUnsent('room-1', 'alice');

			expect(fileRepository.deleteByFileIds).not.toHaveBeenCalled();
			expect(logger.warn).toHaveBeenCalled();
		});
	});

	describe('deleteOfMessage', () => {
		it('deletes the files of a message its sender deletes', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([file()]);
			fileRepository.markDeletingOfMessage.mockResolvedValue([file()]);

			await service.deleteOfMessage('room-1', 'alice', 'alice:m1');

			expect(chatAccess.canWrite).toHaveBeenCalledWith('room-1', 'alice', 'all', { chatAdmin: false });
			expect(blobStorage.deleteFiles).toHaveBeenCalledWith([file()]);
		});

		it("asks for chatAdmin in the file's chat when another participant deletes", async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([file({ channel: 'moderators' })]);
			fileRepository.markDeletingOfMessage.mockResolvedValue([file()]);

			await service.deleteOfMessage('room-1', 'bob', 'alice:m1');

			expect(chatAccess.canWrite).toHaveBeenCalledWith('room-1', 'bob', 'moderators', { chatAdmin: true });
		});

		it('answers 403 and deletes nothing when that is refused', async () => {
			fileRepository.findSentOfMessage.mockResolvedValue([file()]);
			chatAccess.canWrite.mockResolvedValue('refused');

			await expect(service.deleteOfMessage('room-1', 'bob', 'alice:m1')).rejects.toMatchObject({
				statusCode: 403
			});

			expect(fileRepository.markDeletingOfMessage).not.toHaveBeenCalled();
		});

		it('answers 403 in a meeting that saves its chat, whose stored message carries its files', async () => {
			inMeeting(SAVING_CURRENT);

			await expect(service.deleteOfMessage('room-1', 'alice', 'alice:m1')).rejects.toMatchObject({
				statusCode: 403
			});

			expect(fileRepository.markDeletingOfMessage).not.toHaveBeenCalled();
		});
	});

	describe('download', () => {
		const sent = (fields: Partial<MeetFile> = {}) => fileRepository.findByFileId.mockResolvedValue(file(fields));

		it('opens a sent file of the meeting for a participant who reads its chat, with the range asked', async () => {
			sent();
			blobStorage.getFileMedia.mockResolvedValue({ fileSize: 10, fileStream: Readable.from([]) });

			const { media } = await service.download('room-1', 'bob', 'file-1', reader, 'bytes=0-9');

			expect(media.fileSize).toBe(10);
			expect(blobStorage.getFileMedia).toHaveBeenCalledWith(file(), { start: 0, end: 9 });
		});

		it.each([
			['does not exist', () => fileRepository.findByFileId.mockResolvedValue(null)],
			['is of another room', () => sent({ roomId: 'room-2' })],
			['is not sent', () => sent({ messageId: undefined })],
			['is being deleted', () => sent({ deleting: true })]
		])('answers 404 for a file that %s', async (_case, arrange) => {
			arrange();

			await expect(service.download('room-1', 'bob', 'file-1', reader)).rejects.toMatchObject({
				statusCode: 404
			});

			expect(blobStorage.getFileMedia).not.toHaveBeenCalled();
		});

		it('answers 403 to a participant who is not in the meeting, before it looks the file up', async () => {
			livekitService.findParticipant.mockResolvedValue(undefined);

			await expect(service.download('room-1', 'bob', 'file-1', reader)).rejects.toMatchObject({
				statusCode: 403
			});

			expect(fileRepository.findByFileId).not.toHaveBeenCalled();
		});

		it('answers 403 to a speaker for a file of the moderators chat and serves it to a moderator', async () => {
			sent({ channel: 'moderators' });
			blobStorage.getFileMedia.mockResolvedValue({ fileSize: 10, fileStream: Readable.from([]) });

			await expect(service.download('room-1', 'bob', 'file-1', reader)).rejects.toMatchObject({
				statusCode: 403
			});
			await expect(
				service.download('room-1', 'bob', 'file-1', {
					badge: 'moderator' as never,
					permissions: { chatRead: true } as never
				})
			).resolves.toBeDefined();
		});

		describe('a file of an earlier meeting', () => {
			beforeEach(() => {
				sent({ meetingId: 'RM_before', kept: true });
			});

			it('is served when a stored message keeps it and the room shows all its meetings', async () => {
				inMeeting(SAVING_ALL);
				blobStorage.getFileMedia.mockResolvedValue({ fileSize: 10, fileStream: Readable.from([]) });

				await expect(service.download('room-1', 'bob', 'file-1', reader)).resolves.toBeDefined();
			});

			it.each([
				['the room shows only the current meeting', () => inMeeting(SAVING_CURRENT)],
				['the room does not save its chat', () => inMeeting(SHARING)],
				[
					'no stored message keeps it',
					() => sent({ meetingId: 'RM_before', kept: false }) && inMeeting(SAVING_ALL)
				]
			])('answers 404 when %s', async (_case, arrange) => {
				arrange();

				await expect(service.download('room-1', 'bob', 'file-1', reader)).rejects.toMatchObject({
					statusCode: 404
				});
			});
		});

		it('answers 503 when the storage fails', async () => {
			sent();
			blobStorage.getFileMedia.mockRejectedValueOnce(unavailable);

			await expect(service.download('room-1', 'bob', 'file-1', reader)).rejects.toMatchObject({
				statusCode: 503
			});
		});
	});

	describe('uploadPreview', () => {
		const uploaded = (fields: Partial<MeetFile> = {}) =>
			file({ messageId: undefined, channel: undefined, uploadDate: 1, mimeType: 'image/png', ...fields });
		const preview = (
			overrides: Partial<Parameters<FileService['uploadPreview']>[0]> = {},
			content = pngOf(480, 270)
		) =>
			service.uploadPreview({
				roomId: 'room-1',
				participantIdentity: 'alice',
				fileId: 'file-1',
				contentLength: content.length,
				body: Readable.from([content]),
				...overrides
			});

		beforeEach(() => {
			fileRepository.findByFileId.mockResolvedValue(uploaded());
		});

		it('stores the preview under the type its own header shows and reads the record again afterwards', async () => {
			const content = pngOf(640, 360);

			await preview({}, content);

			expect(blobStorage.putFilePreview).toHaveBeenCalledWith('room-1', 'file-1', content, 'image/png');
			expect(fileRepository.findByFileId).toHaveBeenCalledTimes(2);
			expect(fileRepository.findByFileId.mock.invocationCallOrder[1]).toBeGreaterThan(
				blobStorage.putFilePreview.mock.invocationCallOrder[0]
			);
			expect(blobStorage.deleteFilePreview).not.toHaveBeenCalled();
		});

		it('takes the preview of a PDF', async () => {
			fileRepository.findByFileId.mockResolvedValue(uploaded({ mimeType: 'application/pdf' }));

			await expect(preview()).resolves.toBeUndefined();
		});

		it.each([
			[
				'the participant is not in the meeting',
				() => livekitService.findParticipant.mockResolvedValue(undefined),
				403
			],
			[
				'the meeting shares no files',
				() => inMeeting(metadataOf({ chat: { enabled: true }, file: { enabled: false } })),
				403
			],
			[
				"the file is another participant's",
				() =>
					fileRepository.findByFileId.mockResolvedValue(
						uploaded({ participant: { participantIdentity: 'bob', participantName: 'Bob' } })
					),
				403
			],
			[
				'the file is of another meeting',
				() => fileRepository.findByFileId.mockResolvedValue(uploaded({ meetingId: 'RM_before' })),
				403
			],
			['the file does not exist', () => fileRepository.findByFileId.mockResolvedValue(null), 404],
			[
				'the file is of another room',
				() => fileRepository.findByFileId.mockResolvedValue(uploaded({ roomId: 'room-2' })),
				404
			],
			[
				'the file is being deleted',
				() => fileRepository.findByFileId.mockResolvedValue(uploaded({ deleting: true })),
				404
			],
			[
				'the message of the file was sent',
				() => fileRepository.findByFileId.mockResolvedValue(uploaded({ messageId: 'alice:m1' })),
				409
			],
			[
				'the file is not uploaded yet',
				() => fileRepository.findByFileId.mockResolvedValue(uploaded({ uploadDate: undefined })),
				409
			],
			[
				'the file is a document',
				() =>
					fileRepository.findByFileId.mockResolvedValue(
						uploaded({
							mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
						})
					),
				415
			],
			[
				'the file is a video',
				() => fileRepository.findByFileId.mockResolvedValue(uploaded({ mimeType: 'video/mp4' })),
				415
			]
		])('answers %s with %s, reads no body and stores nothing', async (_case, arrange, status) => {
			arrange();
			const body = Readable.from([pngOf(10, 10)]);

			await expect(preview({ body })).rejects.toMatchObject({ statusCode: status });

			expect(body.readableDidRead).toBe(false);
			expect(blobStorage.putFilePreview).not.toHaveBeenCalled();
		});

		it.each([
			['without a length', { contentLength: undefined }, 411],
			['over 512 KB', { contentLength: 512 * 1024 + 1 }, 413]
		])('answers a preview %s with %s before it looks the file up', async (_case, overrides, status) => {
			await expect(preview(overrides as never)).rejects.toMatchObject({ statusCode: status });

			expect(fileRepository.findByFileId).not.toHaveBeenCalled();
		});

		it.each([
			['a ZIP', Buffer.from('PK\x03\x04 and the rest of an archive that is not an image at all')],
			['a PDF', PDF],
			['a body of no bytes', Buffer.alloc(0)],
			['an image over 640 pixels wide', pngOf(641, 100)],
			['an image over 640 pixels high', pngOf(100, 641)],
			['an image with no area', pngOf(0, 100)]
		])('answers 415 for %s and stores nothing', async (_case, content) => {
			await expect(preview({}, content)).rejects.toMatchObject({ statusCode: 415 });

			expect(blobStorage.putFilePreview).not.toHaveBeenCalled();
		});

		it.each([
			[
				'gone',
				() => fileRepository.findByFileId.mockResolvedValueOnce(uploaded()).mockResolvedValueOnce(null),
				404
			],
			[
				'being deleted',
				() =>
					fileRepository.findByFileId
						.mockResolvedValueOnce(uploaded())
						.mockResolvedValueOnce(uploaded({ deleting: true })),
				404
			],
			[
				'sent',
				() =>
					fileRepository.findByFileId
						.mockResolvedValueOnce(uploaded())
						.mockResolvedValueOnce(uploaded({ messageId: 'alice:m1', channel: 'all' })),
				409
			]
		])(
			'deletes the preview it stored and answers %s when its file turns out %s',
			async (_case, arrange, status) => {
				arrange();

				await expect(preview()).rejects.toMatchObject({ statusCode: status });

				expect(blobStorage.putFilePreview).toHaveBeenCalledTimes(1);
				expect(blobStorage.deleteFilePreview).toHaveBeenCalledWith({ roomId: 'room-1', fileId: 'file-1' });
			}
		);

		it('answers 503 and leaves the preview it had when the storage fails', async () => {
			blobStorage.putFilePreview.mockRejectedValue(unavailable);

			await expect(preview()).rejects.toMatchObject({ statusCode: 503 });

			expect(blobStorage.deleteFilePreview).not.toHaveBeenCalled();
		});

		it('answers the refusal, not the failure to delete the preview, when that deletion fails', async () => {
			fileRepository.findByFileId.mockResolvedValueOnce(uploaded()).mockResolvedValueOnce(null);
			blobStorage.deleteFilePreview.mockRejectedValue(unavailable);

			await expect(preview()).rejects.toMatchObject({ statusCode: 404 });
		});
	});

	describe('uploadPreview in an encrypted meeting', () => {
		const encryptedLimit = encryptedFileSize(512 * 1024);
		const ciphertext = (length: number) => Buffer.alloc(length, 0x5a);
		const preview = (content: Buffer, overrides: Partial<Parameters<FileService['uploadPreview']>[0]> = {}) =>
			service.uploadPreview({
				roomId: 'room-1',
				participantIdentity: 'alice',
				fileId: 'file-1',
				contentLength: content.length,
				body: Readable.from([content]),
				...overrides
			});

		beforeEach(() => {
			inMeeting(ENCRYPTED);
			fileRepository.findByFileId.mockResolvedValue(
				file({ messageId: undefined, channel: undefined, uploadDate: 1, mimeType: 'application/octet-stream' })
			);
		});

		it('stores a body that is not an image, for a file of any type, as application/octet-stream', async () => {
			const content = ciphertext(encryptedLimit);

			await preview(content);

			expect(blobStorage.putFilePreview).toHaveBeenCalledWith(
				'room-1',
				'file-1',
				content,
				'application/octet-stream'
			);
		});

		it('answers 413 for a preview over 512 KB plus what encryption adds, 2 MB included, and stores nothing', async () => {
			await expect(preview(ciphertext(encryptedLimit + 1))).rejects.toMatchObject({ statusCode: 413 });
			await expect(preview(ciphertext(2 * MEGABYTE))).rejects.toMatchObject({ statusCode: 413 });

			expect(blobStorage.putFilePreview).not.toHaveBeenCalled();
		});

		it("answers 403 for the preview of another participant's file", async () => {
			fileRepository.findByFileId.mockResolvedValue(
				file({
					messageId: undefined,
					uploadDate: 1,
					participant: { participantIdentity: 'bob', participantName: 'Bob' }
				})
			);

			await expect(preview(ciphertext(100))).rejects.toMatchObject({ statusCode: 403 });

			expect(blobStorage.putFilePreview).not.toHaveBeenCalled();
		});

		it('answers 409 for the preview of a file already sent', async () => {
			fileRepository.findByFileId.mockResolvedValue(file({ uploadDate: 1 }));

			await expect(preview(ciphertext(100))).rejects.toMatchObject({ statusCode: 409 });
		});
	});

	describe('downloadPreview', () => {
		it('opens the preview of a sent file for a participant who reads its chat', async () => {
			fileRepository.findByFileId.mockResolvedValue(file());
			const media = { fileSize: 10, fileStream: Readable.from([]), contentType: 'image/webp' };
			blobStorage.getFilePreviewMedia.mockResolvedValue(media);

			await expect(service.downloadPreview('room-1', 'bob', 'file-1', reader)).resolves.toBe(media);
			expect(blobStorage.getFilePreviewMedia).toHaveBeenCalledWith(file());
		});

		it.each([
			['does not exist', () => fileRepository.findByFileId.mockResolvedValue(null)],
			['is not sent', () => fileRepository.findByFileId.mockResolvedValue(file({ messageId: undefined }))],
			['is being deleted', () => fileRepository.findByFileId.mockResolvedValue(file({ deleting: true }))]
		])('answers 404 for the preview of a file that %s', async (_case, arrange) => {
			arrange();

			await expect(service.downloadPreview('room-1', 'bob', 'file-1', reader)).rejects.toMatchObject({
				statusCode: 404
			});
			expect(blobStorage.getFilePreviewMedia).not.toHaveBeenCalled();
		});

		it('answers 403 to a speaker for the preview of a file of the moderators chat', async () => {
			fileRepository.findByFileId.mockResolvedValue(file({ channel: 'moderators' }));

			await expect(service.downloadPreview('room-1', 'bob', 'file-1', reader)).rejects.toMatchObject({
				statusCode: 403
			});
		});

		it('answers 404 without a 503 when the file has no preview', async () => {
			fileRepository.findByFileId.mockResolvedValue(file());
			blobStorage.getFilePreviewMedia.mockRejectedValue(errorFileNotFound('file-1'));

			await expect(service.downloadPreview('room-1', 'bob', 'file-1', reader)).rejects.toMatchObject({
				statusCode: 404
			});
			expect(logger.error).not.toHaveBeenCalled();
		});
	});

	describe('settleMeeting', () => {
		it('deletes every file of a meeting that ends in a room that does not save its chat', async () => {
			roomRepository.findByRoomId.mockResolvedValue({
				config: { chat: { enabled: true, persist: false }, e2ee: { enabled: false } }
			});

			await service.settleMeeting('room-1', 'RM_now');

			expect(fileRepository.markDeletingOfMeeting).toHaveBeenCalledWith('room-1', 'RM_now', false);
		});

		it('deletes only the unsent files in a room that saves its chat', async () => {
			roomRepository.findByRoomId.mockResolvedValue({
				config: { chat: { enabled: true, persist: true }, e2ee: { enabled: false } }
			});

			await service.settleMeeting('room-1', 'RM_now');

			expect(fileRepository.markDeletingOfMeeting).toHaveBeenCalledWith('room-1', 'RM_now', true);
		});

		it('deletes the files of a room that is gone', async () => {
			roomRepository.findByRoomId.mockResolvedValue(null);

			await service.settleMeeting('room-1', 'RM_now');

			expect(blobStorage.deleteRoomFiles).toHaveBeenCalledWith('room-1');
		});

		it('swallows a failure, which the clean-up repairs', async () => {
			roomRepository.findByRoomId.mockRejectedValue(unavailable);

			await expect(service.settleMeeting('room-1', 'RM_now')).resolves.toBeUndefined();
		});
	});

	describe('deleteOfRoom', () => {
		it('marks the records, deletes the content under the room and then the records', async () => {
			fileRepository.markDeletingOfRoom.mockResolvedValue([file(), file({ fileId: 'file-2' })]);

			await service.deleteOfRoom('room-1');

			expect(blobStorage.deleteRoomFiles).toHaveBeenCalledWith('room-1');
			expect(fileRepository.deleteByFileIds).toHaveBeenCalledWith(['file-1', 'file-2']);
		});

		it('keeps the records when the storage fails, for the clean-up', async () => {
			blobStorage.deleteRoomFiles.mockRejectedValue(unavailable);

			await service.deleteOfRoom('room-1');

			expect(fileRepository.deleteByFileIds).not.toHaveBeenCalled();
		});
	});

	describe('cleanUp', () => {
		const page = (...files: MeetFile[]) =>
			fileRepository.findUnkeptPage.mockResolvedValueOnce({ files, next: undefined });

		it('finishes the deletion of a file being deleted without asking the media server', async () => {
			page(file({ deleting: true }));

			await service.cleanUp();

			expect(livekitService.findRoom).not.toHaveBeenCalled();
			expect(blobStorage.deleteFiles).toHaveBeenCalledWith([file({ deleting: true })]);
			expect(fileRepository.deleteByFileIds).toHaveBeenCalledWith(['file-1']);
		});

		it('leaves the files of a meeting that is still running', async () => {
			page(file({ meetingId: 'RM_now' }));
			livekitService.findRoom.mockResolvedValue({ sid: 'RM_now' });

			await service.cleanUp();

			expect(fileRepository.markDeletingUnkept).not.toHaveBeenCalled();
			expect(blobStorage.deleteFiles).not.toHaveBeenCalled();
		});

		it('leaves the files of a room when LiveKit cannot answer', async () => {
			page(file({ meetingId: 'RM_before' }));
			livekitService.findRoom.mockRejectedValue(unavailable);

			await service.cleanUp();

			expect(fileRepository.markDeletingUnkept).not.toHaveBeenCalled();
		});

		it('keeps the file a stored message lists and deletes the one nothing lists', async () => {
			const orphan = file({ fileId: 'orphan', meetingId: 'RM_before' });
			page(file({ fileId: 'listed', meetingId: 'RM_before' }), orphan);
			livekitService.findRoom.mockResolvedValue(undefined);
			chatMessageRepository.messageHasFile.mockImplementation(async (...args) => args[3] === 'listed');
			fileRepository.markDeletingUnkept.mockResolvedValue([orphan]);

			await service.cleanUp();

			expect(fileRepository.markKept).toHaveBeenCalledWith(['listed']);
			expect(fileRepository.markDeletingUnkept).toHaveBeenCalledTimes(1);
			expect(fileRepository.markDeletingUnkept).toHaveBeenCalledWith(orphan);
			expect(fileRepository.deleteByFileIds).toHaveBeenCalledWith(['orphan']);
		});

		it('leaves a file that was sent or kept after the clean-up read it, whose mark finds nothing', async () => {
			page(file({ meetingId: 'RM_before' }));
			livekitService.findRoom.mockResolvedValue(undefined);
			fileRepository.markDeletingUnkept.mockResolvedValue([]);

			await service.cleanUp();

			expect(fileRepository.markDeletingUnkept).toHaveBeenCalledWith(file({ meetingId: 'RM_before' }));
			expect(blobStorage.deleteFiles).not.toHaveBeenCalled();
			expect(fileRepository.deleteByFileIds).not.toHaveBeenCalled();
		});

		it('keeps going after a file it cannot clean up', async () => {
			page(file({ fileId: 'a', deleting: true }), file({ fileId: 'b', deleting: true }));
			blobStorage.deleteFiles.mockRejectedValueOnce(unavailable);

			await service.cleanUp();

			expect(fileRepository.deleteByFileIds).toHaveBeenCalledWith(['b']);
		});

		it('deletes the files of a room that no longer exists and only those', async () => {
			fileRepository.findRoomIdsPage.mockResolvedValueOnce(['gone', 'here']);
			roomRepository.findByRoomId.mockImplementation(async (roomId) => (roomId === 'here' ? { roomId } : null));

			await service.cleanUp();

			expect(blobStorage.deleteRoomFiles).toHaveBeenCalledTimes(1);
			expect(blobStorage.deleteRoomFiles).toHaveBeenCalledWith('gone');
		});

		it('walks every page', async () => {
			fileRepository.findUnkeptPage
				.mockResolvedValueOnce({ files: [file({ fileId: 'a', deleting: true })], next: 'cursor' })
				.mockResolvedValueOnce({ files: [file({ fileId: 'b', deleting: true })], next: undefined });

			await service.cleanUp();

			expect(fileRepository.findUnkeptPage).toHaveBeenNthCalledWith(
				2,
				'cursor',
				INTERNAL_CONFIG.BATCH_SIZE_FILES_GC
			);
			expect(fileRepository.deleteByFileIds).toHaveBeenCalledTimes(2);
		});
	});
});
