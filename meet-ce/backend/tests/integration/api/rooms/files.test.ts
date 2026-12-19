import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatChannel, MeetChatFile } from '@openvidu-meet/typings';
import { MeetChatHistory, MeetParticipantModerationAction, MEET_FILE_NAME_HEADER } from '@openvidu-meet/typings';
import { Express } from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import {
	errorFileLengthRequired,
	errorFilesNotShared,
	errorFileTooLarge,
	errorTooManyUnsentFiles
} from '../../../../src/models/error.model.js';
import { MeetFileModel } from '../../../../src/models/mongoose-schemas/file.schema.js';
import { FileRepository } from '../../../../src/repositories/file.repository.js';
import { ChatAccessService } from '../../../../src/services/chat-access.service.js';
import { FileService } from '../../../../src/services/file.service.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { BlobStorageService } from '../../../../src/services/storage/blob-storage.service.js';
import { expectMeetError } from '../../../helpers/assertion-helpers.js';
import { ChatClient } from '../../../helpers/chat-client.js';
import { disconnectFakeParticipants } from '../../../helpers/livekit-cli-helpers.js';
import {
	deleteAllRooms,
	deleteRoom,
	endMeeting,
	generateRoomMemberToken,
	getFullPath,
	refreshRoomMemberTokenRequest,
	startTestServer,
	updateParticipant,
	updateRoomRoles
} from '../../../helpers/request-helpers.js';
import { setupSingleRoom } from '../../../helpers/test-scenarios.js';
import { pollUntil } from '../../../helpers/wait-helpers.js';
import type { RoomData } from '../../../interfaces/scenarios.js';

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2000, 'x')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500, 1)]);
const WINDOWS_PROGRAM = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(500)]);
const MEGABYTE = 1024 * 1024;

const internalPath = (roomId: string, suffix = '') =>
	getFullPath(`${INTERNAL_CONFIG.INTERNAL_API_BASE_PATH_V1}/rooms/${roomId}/files${suffix}`);
const downloadPath = (roomId: string, fileId: string) =>
	getFullPath(`${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${roomId}/files/${fileId}`);

describe('Chat files Tests', () => {
	let app: Express;
	let blobStorage: BlobStorageService;
	const clients: ChatClient[] = [];
	const sockets: http.Server[] = [];

	const withToken = (req: request.Test, token: string) => req.set(INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER, token);

	/** The backend of the deployment: another process over the database, Redis and storage this one uses, so a second replica. */
	const otherReplica = () => request(`http://localhost:${MEET_ENV.SERVER_PORT}`);

	const upload = (roomId: string, token: string, name: string, content: Buffer, via = request(app)) =>
		withToken(via.post(internalPath(roomId)), token)
			.set(MEET_FILE_NAME_HEADER, encodeURIComponent(name))
			.set('Content-Type', 'application/octet-stream')
			.send(content);

	const uploaded = async (roomId: string, token: string, name: string, content: Buffer = PDF) => {
		const response = await upload(roomId, token, name, content);
		expect(response.status).toBe(201);
		return response.body as MeetChatFile;
	};

	const sendFiles = (roomId: string, token: string, messageId: string, fileIds: string[], channel = 'all') =>
		withToken(request(app).post(internalPath(roomId, '/send')), token).send({ messageId, channel, fileIds });

	const download = (roomId: string, token: string, fileId: string, via = request(app)) =>
		withToken(via.get(downloadPath(roomId, fileId)), token);

	const discardAll = (roomId: string, token: string) => withToken(request(app).delete(internalPath(roomId)), token);

	const objectExists = async (roomId: string, fileId: string) => {
		const key = container.get(BlobStorageService)['keyBuilder'].buildFileKey(roomId, fileId);
		const provider = container.get(BlobStorageService)['storageProvider'];
		return provider
			.getObjectHeaders(key)
			.then(({ contentLength }) => !!contentLength)
			.catch(() => false);
	};

	const records = (roomId: string) => MeetFileModel.find({ roomId }).lean();

	/** A participant of the meeting of the room, as `lk` joins them under their token. */
	const join = async (room: RoomData, role: 'speaker' | 'moderator', participantName: string) => {
		const token = await generateRoomMemberToken(room.room.roomId, {
			secret: role === 'speaker' ? room.speakerSecret : room.moderatorSecret,
			joinMeeting: true,
			participantName
		});
		const client = await ChatClient.connect(token.replace(/^Bearer\s+/i, ''));
		clients.push(client);
		return { token, client, roomId: room.room.roomId };
	};

	const messageIdOf = (client: ChatClient) => client.newMessageId();

	/** The token of the same participant as the server issues it now, after their permissions changed. */
	const renewed = async (roomId: string, token: string) => {
		const response = await refreshRoomMemberTokenRequest(roomId, token);
		expect(response.status).toBe(200);
		return `Bearer ${response.body.token}`;
	};

	const plainRoom = (config: object = {}) =>
		setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: false }, ...config });

	beforeAll(async () => {
		app = await startTestServer();
		blobStorage = container.get(BlobStorageService);
	});

	afterEach(async () => {
		jest.restoreAllMocks();
		MEET_ENV.FILE_MAX_SIZE_MB = 50;
		await Promise.all(clients.splice(0).map((client) => client.disconnect().catch(() => {})));
		await Promise.all(sockets.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await MeetFileModel.deleteMany({ roomId: /^TEST_ROOM|^room/ });
		const livekit = container.get(LiveKitService);

		for (const room of await livekit.listRooms()) {
			if (room.name.startsWith('TEST_ROOM')) await livekit.deleteRoom(room.name);
		}
	});

	afterAll(async () => {
		await disconnectFakeParticipants();
		await deleteAllRooms();
	});

	describe('Uploading', () => {
		it('stores the content and answers the file with the name and type the server recorded', async () => {
			const room = await plainRoom();
			const { token, client } = await join(room, 'speaker', 'Alice');

			const file = await uploaded(room.room.roomId, token, 'informe año 🎉.pdf');

			expect(file).toEqual({
				fileId: expect.any(String),
				name: 'informe año 🎉.pdf',
				mimeType: 'application/pdf',
				sizeBytes: PDF.length
			});
			expect(await records(room.room.roomId)).toMatchObject([
				{
					fileId: file.fileId,
					participant: { participantIdentity: client.identity, participantName: 'Alice' },
					kept: false,
					uploadDate: expect.any(Number)
				}
			]);
			expect(await objectExists(room.room.roomId, file.fileId)).toBe(true);
		});

		it('answers 413 naming the limit, and stores nothing, for a file over it', async () => {
			MEET_ENV.FILE_MAX_SIZE_MB = 1;
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');

			const response = await upload(
				room.room.roomId,
				token,
				'big.pdf',
				Buffer.concat([PDF, Buffer.alloc(MEGABYTE)])
			);

			expectMeetError(response, errorFileTooLarge(MEGABYTE));
			expect(await records(room.room.roomId)).toEqual([]);
		});

		it.each([
			['a type that is not allowed', 'installer.exe', PDF],
			['a program renamed to .pdf', 'report.pdf', WINDOWS_PROGRAM],
			['a png that is not one', 'picture.png', PDF],
			['an empty file', 'empty.pdf', Buffer.alloc(0)]
		])('answers 415 and stores nothing for %s', async (_case, name, content) => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');

			const response = await upload(room.room.roomId, token, name, content);

			expect(response.status).toBe(415);
			expect(await records(room.room.roomId)).toEqual([]);
		});

		it('accepts an extension Meet does not know by the extension alone', async () => {
			MEET_ENV.FILE_ALLOWED_TYPES = [...MEET_ENV.FILE_ALLOWED_TYPES, 'dwg'];
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');

			const response = await upload(room.room.roomId, token, 'floor.dwg', Buffer.from('any bytes'));

			expect(response.status).toBe(201);
			expect(response.body.mimeType).toBe('application/octet-stream');
			MEET_ENV.FILE_ALLOWED_TYPES = MEET_ENV.FILE_ALLOWED_TYPES.filter((type) => type !== 'dwg');
		});

		it('answers 411 to an upload that declares no length', async () => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');
			const server = http.createServer(app).listen(0);
			sockets.push(server);

			const status = await new Promise<number>((resolve, reject) => {
				const req = http.request(
					{
						port: (server.address() as AddressInfo).port,
						method: 'POST',
						path: internalPath(room.room.roomId),
						headers: {
							[INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER]: token,
							[MEET_FILE_NAME_HEADER]: 'plan.pdf',
							'Content-Type': 'application/octet-stream',
							'Transfer-Encoding': 'chunked'
						}
					},
					(response) => {
						response.resume();
						resolve(response.statusCode!);
					}
				);
				req.on('error', reject);
				req.end(PDF);
			});

			expect(status).toBe(errorFileLengthRequired().statusCode);
			expect(await records(room.room.roomId)).toEqual([]);
		});

		it.each([
			['JSON', 'application/json', JSON.stringify({ name: 'plan.pdf' })],
			['urlencoded', 'application/x-www-form-urlencoded', 'name=plan.pdf'],
			['text', 'text/plain', PDF.toString()]
		])(
			'answers 415 to a body of type %s, which would be stored empty, and stores nothing',
			async (_case, type, body) => {
				const room = await plainRoom();
				const { token } = await join(room, 'speaker', 'Alice');

				const response = await withToken(request(app).post(internalPath(room.room.roomId)), token)
					.set(MEET_FILE_NAME_HEADER, 'plan.pdf')
					.set('Content-Type', type)
					.send(body);

				expect(response.status).toBe(415);
				expect(await records(room.room.roomId)).toEqual([]);
			}
		);

		it('discards the file when the client leaves after the whole body arrived and before the answer', async () => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');
			const server = http.createServer(app).listen(0);
			sockets.push(server);
			const putFile = jest.spyOn(blobStorage, 'putFile').mockImplementation(
				(_roomId, _fileId, body, { signal }) =>
					new Promise((_resolve, reject) => {
						body.resume();
						signal!.addEventListener('abort', () => reject(signal!.reason as Error));
					})
			);

			const req = http.request({
				port: (server.address() as AddressInfo).port,
				method: 'POST',
				path: internalPath(room.room.roomId),
				headers: {
					[INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER]: token,
					[MEET_FILE_NAME_HEADER]: 'plan.pdf',
					'Content-Type': 'application/octet-stream',
					'Content-Length': PDF.length
				}
			});
			req.on('error', () => {});
			req.end(PDF);
			await pollUntil(async () => putFile.mock.calls.length === 1, { errorMessage: 'The upload did not start' });
			const [, fileId] = putFile.mock.calls[0];

			req.destroy();

			await pollUntil(async () => (await records(room.room.roomId)).length === 0, {
				errorMessage: 'The upload of a client that left was not discarded'
			});
			expect(await objectExists(room.room.roomId, fileId)).toBe(false);
		});

		it('leaves nothing, and the server up, when the client cuts the upload', async () => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');
			const server = http.createServer(app).listen(0);
			sockets.push(server);

			const req = http.request({
				port: (server.address() as AddressInfo).port,
				method: 'POST',
				path: internalPath(room.room.roomId),
				headers: {
					[INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER]: token,
					[MEET_FILE_NAME_HEADER]: 'plan.pdf',
					'Content-Type': 'application/octet-stream',
					'Content-Length': 5 * MEGABYTE
				}
			});
			req.on('error', () => {});
			req.write(PDF);
			await pollUntil(async () => (await records(room.room.roomId)).length === 1, {
				errorMessage: 'The upload did not start'
			});
			const [{ fileId }] = await records(room.room.roomId);

			req.destroy();

			await pollUntil(async () => (await records(room.room.roomId)).length === 0, {
				errorMessage: 'The cut upload left its record'
			});
			expect(await objectExists(room.room.roomId, fileId)).toBe(false);
			const { token: otherToken } = await join(room, 'moderator', 'Bob');
			await uploaded(room.room.roomId, otherToken, 'still-up.pdf');
		});

		it('answers 404 and leaves nothing in the storage when the room is deleted before the upload ends', async () => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');
			const server = http.createServer(app).listen(0);
			sockets.push(server);
			const content = Buffer.concat([PDF, Buffer.alloc(5 * MEGABYTE, 'x')]);
			let req!: http.ClientRequest;
			const status = new Promise<number>((resolve, reject) => {
				req = http.request(
					{
						port: (server.address() as AddressInfo).port,
						method: 'POST',
						path: internalPath(room.room.roomId),
						headers: {
							[INTERNAL_CONFIG.ROOM_MEMBER_TOKEN_HEADER]: token,
							[MEET_FILE_NAME_HEADER]: 'plan.pdf',
							'Content-Type': 'application/octet-stream',
							'Content-Length': content.length
						}
					},
					(response) => {
						response.resume();
						resolve(response.statusCode!);
					}
				);
				req.on('error', reject);
			});
			const putFile = jest.spyOn(blobStorage, 'putFile');
			req.write(content.subarray(0, MEGABYTE));
			await pollUntil(async () => putFile.mock.calls.length === 1, { errorMessage: 'The upload did not start' });
			const [, fileId] = putFile.mock.calls[0];

			await deleteRoom(room.room.roomId, { withMeeting: 'force' });
			await pollUntil(async () => (await records(room.room.roomId)).length === 0, {
				errorMessage: 'The files of the room were not deleted'
			});
			req.end(content.subarray(MEGABYTE));

			expect(await status).toBe(404);
			expect(await objectExists(room.room.roomId, fileId)).toBe(false);
		});

		it('answers 503 and stores nothing when the storage does not answer', async () => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');
			jest.spyOn(blobStorage, 'putFile').mockRejectedValue(new Error('storage down'));

			const response = await upload(room.room.roomId, token, 'plan.pdf', PDF);

			expect(response.status).toBe(503);
			expect(await records(room.room.roomId)).toEqual([]);
		});

		it('answers 403 to a token whose role lacks fileShare', async () => {
			const room = await plainRoom();
			await updateRoomRoles(room.room.roomId, { speaker: { permissions: { fileShare: false } } });
			const { token } = await join(room, 'speaker', 'Alice');

			const response = await upload(room.room.roomId, token, 'plan.pdf', PDF);

			expect(response.status).toBe(403);
			expect(await records(room.room.roomId)).toEqual([]);
		});

		it('answers 403 to a token whose holder is not in the meeting', async () => {
			const room = await plainRoom();
			await join(room, 'moderator', 'Bob');
			const token = await generateRoomMemberToken(room.room.roomId, {
				secret: room.speakerSecret,
				participantName: 'Alice'
			});

			const response = await upload(room.room.roomId, token, 'plan.pdf', PDF);

			expect(response.status).toBe(403);
			expect(await records(room.room.roomId)).toEqual([]);
		});

		it.each([
			['files off in the room', { file: { enabled: false } }],
			['end-to-end encryption', { e2ee: { enabled: true } }]
		])('answers 403 in a meeting of a room with %s', async (_case, config) => {
			const room = await plainRoom(config);
			const { token } = await join(room, 'speaker', 'Alice');

			const response = await upload(room.room.roomId, token, 'plan.pdf', PDF);

			expectMeetError(response, errorFilesNotShared(room.room.roomId));
			expect(await records(room.room.roomId)).toEqual([]);
		});

		it('answers 409 to the eleventh unsent file, whichever replica serves it, and accepts one after the others were discarded', async () => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');

			for (let index = 0; index < 10; index++) {
				await uploaded(room.room.roomId, token, `file-${index}.pdf`);
			}

			const response = await upload(room.room.roomId, token, 'one-more.pdf', PDF);

			expectMeetError(response, errorTooManyUnsentFiles(10));
			expect(await records(room.room.roomId)).toHaveLength(10);

			await discardAll(room.room.roomId, token).expect(204);
			await uploaded(room.room.roomId, token, 'one-more.pdf');
			expect(await records(room.room.roomId)).toHaveLength(1);
		});

		it('answers 409 to the eleventh unsent file when ten were uploaded through another replica', async () => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');

			for (let index = 0; index < 10; index++) {
				expect((await upload(room.room.roomId, token, `file-${index}.pdf`, PDF, otherReplica())).status).toBe(
					201
				);
			}

			const response = await upload(room.room.roomId, token, 'one-more.pdf', PDF);

			expectMeetError(response, errorTooManyUnsentFiles(10));
			expect(await records(room.room.roomId)).toHaveLength(10);
		});
	});

	describe('Sending', () => {
		it('gives the files to the message in the order asked and answers them as the server recorded them', async () => {
			const room = await plainRoom();
			const { token, client } = await join(room, 'speaker', 'Alice');
			const first = await uploaded(room.room.roomId, token, 'slides.pdf');
			const second = await uploaded(room.room.roomId, token, 'panel.png', PNG);
			const messageId = messageIdOf(client);

			const response = await sendFiles(room.room.roomId, token, messageId, [second.fileId, first.fileId]);

			expect(response.status).toBe(200);
			expect(response.body.files).toEqual([second, first]);
			expect(await records(room.room.roomId)).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ fileId: first.fileId, messageId, channel: 'all' }),
					expect.objectContaining({ fileId: second.fileId, messageId, channel: 'all' })
				])
			);
			await sendFiles(room.room.roomId, token, messageId, [first.fileId]).expect(200);
		});

		it('answers 200 to two identical sends at once and leaves the files with the message', async () => {
			const room = await plainRoom();
			const { roomId } = room.room;
			const { token, client } = await join(room, 'speaker', 'Alice');
			const first = await uploaded(roomId, token, 'slides.pdf');
			const second = await uploaded(roomId, token, 'panel.png', PNG);
			const messageId = messageIdOf(client);
			const chatAccess = container.get(ChatAccessService);
			const canWrite = chatAccess.canWrite.bind(chatAccess);
			const bothArrived = Promise.withResolvers<void>();
			let arrived = 0;
			jest.spyOn(chatAccess, 'canWrite').mockImplementation(async (...args) => {
				if (++arrived === 2) bothArrived.resolve();

				await bothArrived.promise;
				return canWrite(...args);
			});
			const fileIds = [first.fileId, second.fileId];

			const responses = await Promise.all([
				sendFiles(roomId, token, messageId, fileIds),
				sendFiles(roomId, token, messageId, fileIds)
			]);

			expect(responses.map(({ status }) => status)).toEqual([200, 200]);
			expect((await records(roomId)).map(({ fileId, messageId: held }) => [fileId, held]).sort()).toEqual(
				[
					[first.fileId, messageId],
					[second.fileId, messageId]
				].sort()
			);
		});

		it("answers 409 for another participant's file and sends none of the message's", async () => {
			const room = await plainRoom();
			const alice = await join(room, 'speaker', 'Alice');
			const mallory = await join(room, 'moderator', 'Mallory');
			const aliceFile = await uploaded(room.room.roomId, alice.token, 'plan.pdf');
			const malloryFile = await uploaded(room.room.roomId, mallory.token, 'mine.pdf');

			const response = await sendFiles(room.room.roomId, mallory.token, messageIdOf(mallory.client), [
				malloryFile.fileId,
				aliceFile.fileId
			]);

			expect(response.status).toBe(409);
			expect((await records(room.room.roomId)).filter(({ messageId }) => messageId)).toEqual([]);
		});

		it('answers 409 for a message id of another sender and for a file that is not there', async () => {
			const room = await plainRoom();
			const alice = await join(room, 'speaker', 'Alice');
			const bob = await join(room, 'moderator', 'Bob');
			const file = await uploaded(room.room.roomId, alice.token, 'plan.pdf');

			await sendFiles(room.room.roomId, alice.token, messageIdOf(bob.client), [file.fileId]).expect(409);
			await sendFiles(room.room.roomId, alice.token, messageIdOf(alice.client), ['missing']).expect(409);
		});

		it('answers 403 for a chat the participant does not write in', async () => {
			const room = await plainRoom();
			const { token, client } = await join(room, 'speaker', 'Alice');
			const file = await uploaded(room.room.roomId, token, 'plan.pdf');

			const response = await sendFiles(
				room.room.roomId,
				token,
				messageIdOf(client),
				[file.fileId],
				'moderators' satisfies MeetChatChannel
			);

			expect(response.status).toBe(403);
		});

		it('answers 422 to a request that is not one', async () => {
			const room = await plainRoom();
			const { token } = await join(room, 'speaker', 'Alice');

			await sendFiles(room.room.roomId, token, 'id', []).expect(422);
		});
	});

	describe('Downloading', () => {
		const sentFile = async (room: RoomData, channel: MeetChatChannel = 'all') => {
			const sender = await join(room, 'moderator', 'Mod');
			const file = await uploaded(room.room.roomId, sender.token, 'plan é.pdf');
			await sendFiles(room.room.roomId, sender.token, messageIdOf(sender.client), [file.fileId], channel).expect(
				200
			);
			return { ...sender, file };
		};

		it('serves the file under its name with the headers that make the browser save it', async () => {
			const room = await plainRoom();
			const { token, file } = await sentFile(room);

			const response = await download(room.room.roomId, token, file.fileId).buffer(true).parse(binaryParser);

			expect(response.status).toBe(200);
			expect(response.body).toEqual(PDF);
			expect(response.headers['content-type']).toBe('application/pdf');
			expect(response.headers['content-disposition']).toBe(
				`attachment; filename="plan _.pdf"; filename*=UTF-8''plan%20%C3%A9.pdf`
			);
			expect(response.headers['x-content-type-options']).toBe('nosniff');
			expect(response.headers['cache-control']).toBe('private, no-transform');
		});

		it('serves a range, and answers 416 for one outside the file', async () => {
			const room = await plainRoom();
			const { token, file } = await sentFile(room);

			const part = await download(room.room.roomId, token, file.fileId)
				.set('Range', 'bytes=0-999')
				.buffer(true)
				.parse(binaryParser);
			const outside = await download(room.room.roomId, token, file.fileId).set('Range', 'bytes=5000-');

			expect(part.status).toBe(206);
			expect(part.body).toEqual(PDF.subarray(0, 1000));
			expect(part.headers['content-range']).toBe(`bytes 0-999/${PDF.length}`);
			expect(outside.status).toBe(416);
		});

		it('answers 404 for a file that is not sent, one that does not exist, and 401 to an API key', async () => {
			const room = await plainRoom();
			const alice = await join(room, 'speaker', 'Alice');
			const bob = await join(room, 'moderator', 'Bob');
			const unsent = await uploaded(room.room.roomId, alice.token, 'draft.pdf');

			await download(room.room.roomId, bob.token, unsent.fileId).expect(404);
			await download(room.room.roomId, bob.token, 'missing').expect(404);
			await request(app)
				.get(downloadPath(room.room.roomId, unsent.fileId))
				.set(INTERNAL_CONFIG.API_KEY_HEADER, MEET_ENV.INITIAL_API_KEY)
				.expect(401);
		});

		it('answers 403 to a speaker for a file of the moderators chat, and serves it to a moderator', async () => {
			const room = await plainRoom();
			const { file } = await sentFile(room, 'moderators');
			const speaker = await join(room, 'speaker', 'Sam');
			const moderator = await join(room, 'moderator', 'Mod2');

			await download(room.room.roomId, speaker.token, file.fileId).expect(403);
			await download(room.room.roomId, moderator.token, file.fileId).expect(200);
		});

		it('serves through another replica a file uploaded and sent through this one', async () => {
			const room = await plainRoom();
			const { token, file } = await sentFile(room);

			const response = await download(room.room.roomId, token, file.fileId, otherReplica())
				.buffer(true)
				.parse(binaryParser);

			expect(response.status).toBe(200);
			expect(response.body).toEqual(PDF);
		});

		it('answers 403 for a file of the moderators chat to a moderator who was demoted, with the token renewed after it', async () => {
			const room = await plainRoom();
			const { file } = await sentFile(room, 'moderators');
			const { token, client } = await join(room, 'speaker', 'Sam');
			const { roomId } = room.room;
			await updateParticipant(
				roomId,
				client.identity,
				MeetParticipantModerationAction.UPGRADE,
				room.moderatorToken
			);
			const moderatorToken = await renewed(roomId, token);
			await download(roomId, moderatorToken, file.fileId).expect(200);

			await updateParticipant(
				roomId,
				client.identity,
				MeetParticipantModerationAction.DOWNGRADE,
				room.moderatorToken
			);

			await download(roomId, await renewed(roomId, moderatorToken), file.fileId).expect(403);
		});

		it.each([
			[MeetChatHistory.CURRENT_MEETING, 404],
			[MeetChatHistory.ALL_MEETINGS, 200]
		])(
			'answers %s history with %s to the download of a kept file of an earlier meeting',
			async (history, status) => {
				const room = await setupSingleRoom(false, 'TEST_ROOM', {
					chat: { enabled: true, persist: true, history }
				});
				const { roomId } = room.room;
				const { file } = await sentFile(room);
				await MeetFileModel.updateOne({ fileId: file.fileId }, { $set: { kept: true } });
				const moderator = await join(room, 'moderator', 'Mod2');
				await endMeeting(roomId, moderator.token);
				await pollUntil(async () => !(await container.get(LiveKitService).findRoom(roomId)), {
					errorMessage: 'The meeting did not end'
				});
				const reader = await join(room, 'speaker', 'Reader');

				await download(roomId, reader.token, file.fileId).expect(status);
			}
		);

		it('answers 403 to a participant who left the meeting', async () => {
			const room = await plainRoom();
			const { file } = await sentFile(room);
			const speaker = await join(room, 'speaker', 'Sam');
			await download(room.room.roomId, speaker.token, file.fileId).expect(200);

			await speaker.client.leaveMeeting();

			await pollUntil(async () => (await download(room.room.roomId, speaker.token, file.fileId)).status === 403, {
				errorMessage: 'The participant who left still downloads'
			});
		});

		it('answers 503 when the storage does not answer', async () => {
			const room = await plainRoom();
			const { token, file } = await sentFile(room);
			jest.spyOn(blobStorage, 'getFileMedia').mockRejectedValue(new Error('storage down'));

			await download(room.room.roomId, token, file.fileId).expect(503);
		});
	});

	describe('Deleting', () => {
		const sentBy = async (room: RoomData, role: 'speaker' | 'moderator', name: string) => {
			const sender = await join(room, role, name);
			const file = await uploaded(room.room.roomId, sender.token, 'plan.pdf');
			const messageId = messageIdOf(sender.client);
			await sendFiles(room.room.roomId, sender.token, messageId, [file.fileId]).expect(200);
			return { ...sender, file, messageId };
		};
		const deleteMessageFiles = (roomId: string, token: string, messageId: string) =>
			withToken(request(app).delete(internalPath(roomId, `/messages/${encodeURIComponent(messageId)}`)), token);

		it('deletes the files of a message its sender deletes in a room that does not save its chat', async () => {
			const room = await plainRoom();
			const alice = await sentBy(room, 'speaker', 'Alice');
			const reader = await join(room, 'speaker', 'Reader');

			await deleteMessageFiles(room.room.roomId, alice.token, alice.messageId).expect(204);

			await download(room.room.roomId, reader.token, alice.file.fileId).expect(404);
			expect(await objectExists(room.room.roomId, alice.file.fileId)).toBe(false);
			expect(await records(room.room.roomId)).toEqual([]);
		});

		it('stops serving a file whose content the storage cannot delete, and the clean-up deletes it once the storage is back', async () => {
			const room = await plainRoom();
			const { roomId } = room.room;
			const alice = await sentBy(room, 'speaker', 'Alice');
			const reader = await join(room, 'speaker', 'Reader');
			jest.spyOn(blobStorage, 'deleteFiles').mockRejectedValue(new Error('storage down'));

			await deleteMessageFiles(roomId, alice.token, alice.messageId).expect(204);

			await download(roomId, reader.token, alice.file.fileId).expect(404);
			expect(await objectExists(roomId, alice.file.fileId)).toBe(true);
			expect(await records(roomId)).toMatchObject([{ fileId: alice.file.fileId, deleting: true, kept: false }]);

			jest.restoreAllMocks();
			await container.get(FileService).cleanUp();

			expect(await objectExists(roomId, alice.file.fileId)).toBe(false);
			expect(await records(roomId)).toEqual([]);
		});

		it('does not delete a file that is sent when it is sent right after a discard marked it, nor one sent before the mark', async () => {
			const room = await plainRoom();
			const { roomId } = room.room;
			const alice = await join(room, 'speaker', 'Alice');
			const late = await uploaded(roomId, alice.token, 'late.pdf');
			const early = await uploaded(roomId, alice.token, 'early.pdf');
			await sendFiles(roomId, alice.token, messageIdOf(alice.client), [early.fileId]).expect(200);
			const repository = container.get(FileRepository);
			const findAll = repository['findAll'].bind(repository);
			let lateSend: request.Response | undefined;
			jest.spyOn(repository as unknown as { findAll: typeof findAll }, 'findAll').mockImplementationOnce(
				async (...args) => {
					lateSend = await sendFiles(roomId, alice.token, messageIdOf(alice.client), [late.fileId]);
					return findAll(...args);
				}
			);

			await discardAll(roomId, alice.token).expect(204);

			expect(lateSend?.status).toBe(409);
			expect(await objectExists(roomId, late.fileId)).toBe(false);
			expect((await records(roomId)).map(({ fileId }) => fileId)).toEqual([early.fileId]);
			expect(await objectExists(roomId, early.fileId)).toBe(true);
		});

		it('discards a file whose delivery failed after it was sent, while the participant writes in its chat and no more', async () => {
			const room = await plainRoom();
			const { roomId } = room.room;
			const { token, client } = await join(room, 'speaker', 'Sam');
			await updateParticipant(
				roomId,
				client.identity,
				MeetParticipantModerationAction.UPGRADE,
				room.moderatorToken
			);
			const moderatorToken = await renewed(roomId, token);
			const first = await uploaded(roomId, moderatorToken, 'first.pdf');
			const second = await uploaded(roomId, moderatorToken, 'second.pdf');
			await sendFiles(roomId, moderatorToken, messageIdOf(client), [first.fileId], 'moderators').expect(200);
			await sendFiles(roomId, moderatorToken, messageIdOf(client), [second.fileId], 'moderators').expect(200);
			const discard = (bearer: string, fileId: string) =>
				withToken(request(app).delete(internalPath(roomId, `/${fileId}`)), bearer);

			await discard(moderatorToken, first.fileId).expect(204);
			expect(await objectExists(roomId, first.fileId)).toBe(false);

			await updateParticipant(
				roomId,
				client.identity,
				MeetParticipantModerationAction.DOWNGRADE,
				room.moderatorToken
			);
			await discard(await renewed(roomId, moderatorToken), second.fileId).expect(403);

			expect(await objectExists(roomId, second.fileId)).toBe(true);
			expect((await records(roomId)).map(({ fileId }) => fileId)).toEqual([second.fileId]);
		});

		it('deletes them for a participant holding chatAdmin, and answers 403 to one who does not hold it', async () => {
			const room = await plainRoom();
			const mallory = await sentBy(room, 'speaker', 'Mallory');
			const other = await join(room, 'speaker', 'Other');
			const moderator = await join(room, 'moderator', 'Mod');

			await deleteMessageFiles(room.room.roomId, other.token, mallory.messageId).expect(403);
			await download(room.room.roomId, other.token, mallory.file.fileId).expect(200);

			await deleteMessageFiles(room.room.roomId, moderator.token, mallory.messageId).expect(204);
			await download(room.room.roomId, other.token, mallory.file.fileId).expect(404);
		});

		it('answers 403 in a room that saves its chat, where the files go with the stored message', async () => {
			const room = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: true } });
			const alice = await sentBy(room, 'speaker', 'Alice');

			await deleteMessageFiles(room.room.roomId, alice.token, alice.messageId).expect(403);
			await download(room.room.roomId, alice.token, alice.file.fileId).expect(200);
		});

		it('discards a file of the participant that is not sent, and leaves the files of others alone', async () => {
			const room = await plainRoom();
			const alice = await join(room, 'speaker', 'Alice');
			const bob = await join(room, 'moderator', 'Bob');
			const aliceFile = await uploaded(room.room.roomId, alice.token, 'a.pdf');
			const bobFile = await uploaded(room.room.roomId, bob.token, 'b.pdf');

			await withToken(
				request(app).delete(internalPath(room.room.roomId, `/${bobFile.fileId}`)),
				alice.token
			).expect(204);
			expect((await records(room.room.roomId)).map(({ fileId }) => fileId)).toContain(bobFile.fileId);

			await withToken(
				request(app).delete(internalPath(room.room.roomId, `/${aliceFile.fileId}`)),
				alice.token
			).expect(204);
			expect(await objectExists(room.room.roomId, aliceFile.fileId)).toBe(false);
			expect((await records(room.room.roomId)).map(({ fileId }) => fileId)).toEqual([bobFile.fileId]);
		});

		it('keeps the files that were sent when the participant discards what is not', async () => {
			const room = await plainRoom();
			const alice = await sentBy(room, 'speaker', 'Alice');
			const draft = await uploaded(room.room.roomId, alice.token, 'draft.pdf');

			await discardAll(room.room.roomId, alice.token).expect(204);

			expect((await records(room.room.roomId)).map(({ fileId }) => fileId)).toEqual([alice.file.fileId]);
			expect(await objectExists(room.room.roomId, draft.fileId)).toBe(false);
		});

		it('deletes the files of a room that is deleted', async () => {
			const room = await plainRoom();
			const alice = await sentBy(room, 'speaker', 'Alice');

			await deleteRoom(room.room.roomId, { withMeeting: 'force' });

			await pollUntil(async () => (await records(room.room.roomId)).length === 0, {
				errorMessage: 'The files of the room were not deleted'
			});
			expect(await objectExists(room.room.roomId, alice.file.fileId)).toBe(false);
		});

		it('deletes the files of a room that does not save its chat when its meeting ends', async () => {
			const room = await plainRoom();
			const alice = await sentBy(room, 'speaker', 'Alice');
			const draft = await uploaded(room.room.roomId, alice.token, 'draft.pdf');
			const moderator = await join(room, 'moderator', 'Mod');

			await endMeeting(room.room.roomId, moderator.token);

			await pollUntil(async () => (await records(room.room.roomId)).length === 0, {
				errorMessage: 'The files of the meeting were not deleted'
			});
			expect(await objectExists(room.room.roomId, alice.file.fileId)).toBe(false);
			expect(await objectExists(room.room.roomId, draft.fileId)).toBe(false);
		});

		it('deletes the unsent files of a room that saves its chat when its meeting ends, and the clean-up another replica runs deletes the sent ones no stored message lists', async () => {
			const room = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: true } });
			const alice = await sentBy(room, 'speaker', 'Alice');
			const draft = await uploaded(room.room.roomId, alice.token, 'draft.pdf');
			const moderator = await join(room, 'moderator', 'Mod');

			await endMeeting(room.room.roomId, moderator.token);

			await pollUntil(async () => !(await objectExists(room.room.roomId, draft.fileId)), {
				errorMessage: 'The unsent file was not deleted'
			});
			expect((await records(room.room.roomId)).map(({ fileId }) => fileId)).toEqual([alice.file.fileId]);

			await container.get(FileService).cleanUp();

			expect(await records(room.room.roomId)).toEqual([]);
			expect(await objectExists(room.room.roomId, alice.file.fileId)).toBe(false);
		});
	});

	describe('Clean-up', () => {
		const stage = async (roomId: string, meetingId: string, fields: object = {}) => {
			const fileId = crypto.randomUUID();
			await MeetFileModel.create({
				schemaVersion: INTERNAL_CONFIG.FILE_SCHEMA_VERSION,
				fileId,
				roomId,
				meetingId,
				participant: { participantIdentity: 'ghost', participantName: 'Ghost' },
				name: 'old.pdf',
				mimeType: 'application/pdf',
				sizeBytes: 3,
				uploadDate: Date.now(),
				kept: false,
				...fields
			});
			await blobStorage.putFile(
				roomId,
				fileId,
				(await import('node:stream')).Readable.from([Buffer.from('abc')]),
				{
					contentLength: 3,
					contentType: 'application/pdf'
				}
			);
			return fileId;
		};

		it.each([
			['sent', { messageId: 'ghost:message', channel: 'all' }],
			['kept', { kept: true }]
		])('leaves a file that was %s after the clean-up read it and before it marked it', async (_case, change) => {
			const room = await plainRoom();
			const { roomId } = room.room;
			const fileId = await stage(roomId, 'RM_ended');
			const repository = container.get(FileRepository);
			const readPage = repository.findUnkeptPage.bind(repository);
			jest.spyOn(repository, 'findUnkeptPage').mockImplementationOnce(async (...args) => {
				const page = await readPage(...args);
				await MeetFileModel.updateOne({ fileId }, { $set: change });
				return page;
			});

			await container.get(FileService).cleanUp();

			expect(await MeetFileModel.findOne({ fileId }).lean()).toMatchObject(change);
			expect((await MeetFileModel.findOne({ fileId }).lean())?.deleting).toBeFalsy();
			expect(await objectExists(roomId, fileId)).toBe(true);
		});

		it('never writes kept on a file that is being deleted', async () => {
			const room = await plainRoom();
			const fileId = await stage(room.room.roomId, 'RM_ended', { deleting: true });

			await container.get(FileRepository).markKept([fileId]);

			expect(await MeetFileModel.findOne({ fileId }).lean()).toMatchObject({ deleting: true, kept: false });
		});

		it('deletes what a stopped replica left: files being deleted, files of a meeting that is over and files of a room that is gone, and keeps the rest', async () => {
			const room = await plainRoom();
			const { roomId } = room.room;
			const live = await join(room, 'speaker', 'Alice');
			const liveSid = (await container.get(LiveKitService).getRoom(roomId)).sid;
			const keptFile = await uploaded(roomId, live.token, 'running.pdf');
			const deleting = await stage(roomId, liveSid, { deleting: true });
			const ofEndedMeeting = await stage(roomId, 'RM_ended');
			const keptOfEndedMeeting = await stage(roomId, 'RM_ended', { kept: true });
			const ofGoneRoom = await stage('room-that-is-gone', 'RM_any', { kept: true });

			await container.get(FileService).cleanUp();

			for (const fileId of [deleting, ofEndedMeeting]) {
				expect(await objectExists(roomId, fileId)).toBe(false);
			}

			expect(await objectExists('room-that-is-gone', ofGoneRoom)).toBe(false);
			expect(await MeetFileModel.countDocuments({ fileId: ofGoneRoom })).toBe(0);
			expect((await records(roomId)).map(({ fileId }) => fileId).sort()).toEqual(
				[keptFile.fileId, keptOfEndedMeeting].sort()
			);
			expect(await objectExists(roomId, keptFile.fileId)).toBe(true);
			expect(await objectExists(roomId, keptOfEndedMeeting)).toBe(true);
		});
	});
});

const binaryParser = (res: request.Response, callback: (error: Error | null, body: Buffer) => void) => {
	const chunks: Buffer[] = [];
	res.on('data', (chunk: Buffer) => chunks.push(chunk));
	res.on('end', () => callback(null, Buffer.concat(chunks)));
};
