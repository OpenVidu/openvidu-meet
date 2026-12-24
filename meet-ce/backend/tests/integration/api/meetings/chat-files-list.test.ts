import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { fileExtensionOf, MeetChatHistory, MeetParticipantType, mimeTypeOfExtension } from '@openvidu-meet/typings';
import { jwtDecode } from 'jwt-decode';
import type { ClaimGrants } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import { container } from '../../../../src/config/dependency-injector.config.js';
import {
	errorInsufficientPermissions,
	errorInvalidToken,
	errorLivekitNotAvailable,
	errorUnauthorized
} from '../../../../src/models/error.model.js';
import { MeetChatMessageModel } from '../../../../src/models/mongoose-schemas/chat-message.schema.js';
import type { ChatMessageToSave } from '../../../../src/repositories/chat-message.repository.js';
import {
	chatFilesIndex,
	chatFilesPipeline,
	ChatMessageRepository
} from '../../../../src/repositories/chat-message.repository.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { LoggerService } from '../../../../src/services/logger.service.js';
import { expectMeetError } from '../../../helpers/assertion-helpers.js';
import { disconnectFakeParticipants, joinFakeParticipant } from '../../../helpers/livekit-cli-helpers.js';
import {
	deleteAllRooms,
	endMeeting,
	generateRoomMemberToken,
	kickParticipant,
	listChatFiles,
	listChatMessages,
	startTestServer,
	updateRoomRoles
} from '../../../helpers/request-helpers.js';
import { setupSingleRoom } from '../../../helpers/test-scenarios.js';
import { waitForMeetingToEnd } from '../../../helpers/wait-helpers.js';
import { RoomData } from '../../../interfaces/scenarios.js';

const savingChat = { chat: { enabled: true, persist: true } };
const participantNamed = (name: string) => ({
	participantIdentity: name.toLowerCase(),
	participantName: name,
	type: MeetParticipantType.USER
});
const [marcos, diego] = ['Marcos', 'Diego'].map(participantNamed);
const MEETING_START = 1_600_000_000_000;

describe('Chat Files List Tests', () => {
	let chatMessageRepository: ChatMessageRepository;
	let livekitService: LiveKitService;
	let roomData: RoomData;

	beforeAll(async () => {
		await startTestServer();
		chatMessageRepository = container.get(ChatMessageRepository);
		livekitService = container.get(LiveKitService);
	});

	afterAll(async () => {
		await disconnectFakeParticipants();
		await deleteAllRooms();
		await MeetChatMessageModel.deleteMany({ roomId: /^TEST_ROOM|^chat-/ });
	});

	beforeEach(async () => {
		roomData = await setupSingleRoom(false, 'TEST_ROOM', savingChat);
	});

	/** Joins the meeting of the room through a join token, so the token acts as that participant. */
	const joinMeeting = async (room: RoomData, participantName: string, secret = room.speakerSecret) => {
		const token = await generateRoomMemberToken(room.room.roomId, {
			secret,
			joinMeeting: true,
			participantName
		});
		const { sub, metadata } = jwtDecode<ClaimGrants>(token.replace(/^Bearer\s+/i, ''));
		await joinFakeParticipant(room.room.roomId, sub!, metadata);
		return { token, identity: sub! };
	};

	const meetingSid = async () => (await livekitService.getRoom(roomData.room.roomId)).sid;

	/** Stores a message of the room that carries files of the given names, 10 bytes each. */
	const share = async (
		meetingId: string,
		names: string[],
		{
			sender = marcos,
			channel = 'all',
			sendDate
		}: { sender?: typeof marcos; channel?: 'all' | 'moderators'; sendDate?: number } = {}
	) => {
		const message: ChatMessageToSave = {
			roomId: roomData.room.roomId,
			meetingId,
			messageId: randomUUID(),
			channel,
			meetingStartDate: MEETING_START,
			sendDate,
			text: '',
			sender,
			files: names.map((name) => ({
				fileId: randomUUID(),
				name,
				mimeType: mimeTypeOfExtension(fileExtensionOf(name)),
				size: 10
			}))
		};
		await chatMessageRepository.save(message);
		return message;
	};

	const namesOf = (body: { items: { file: { name: string } }[] }) => body.items.map(({ file }) => file.name);

	describe('what the list holds', () => {
		it('should serve every file, newest first, with its sender and the date of its message', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			const sid = await meetingSid();
			await share(sid, ['boceto.png'], { sender: marcos, sendDate: 1_620_000_300_000 });
			const contract = await share(sid, ['contrato.docx'], { sender: diego, sendDate: 1_620_000_900_000 });

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(response.status).toBe(200);
			expect(namesOf(response.body)).toEqual(['contrato.docx', 'boceto.png']);
			expect(response.body.items[0]).toEqual({
				file: contract.files![0],
				messageId: contract.messageId,
				meetingId: sid,
				channel: 'all',
				sendDate: 1_620_000_900_000,
				sender: { ...diego, formerMember: true }
			});
			expect(response.body.pagination).toEqual({ isTruncated: false, maxItems: 30 });
		});

		it('should keep the files of a message in the order it lists them, and skip the messages that carry none', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			const sid = await meetingSid();
			await share(sid, ['slides.pdf', 'panel.png', 'notes.md']);
			await share(sid, []);
			await chatMessageRepository.save({
				roomId: roomData.room.roomId,
				meetingId: sid,
				messageId: randomUUID(),
				channel: 'all',
				meetingStartDate: MEETING_START,
				text: 'only text',
				sender: marcos
			});

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(namesOf(response.body)).toEqual(['slides.pdf', 'panel.png', 'notes.md']);
		});

		it('should hold the file of a message that the chat history leaves to a later page', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			const sid = await meetingSid();
			await share(sid, ['plan.pdf']);

			for (let index = 0; index < 40; index++) {
				await chatMessageRepository.save({
					roomId: roomData.room.roomId,
					meetingId: sid,
					messageId: randomUUID(),
					channel: 'all',
					meetingStartDate: MEETING_START,
					text: `hello ${index}`,
					sender: marcos
				});
			}

			const messages = await listChatMessages(roomData.room.roomId, reader.token);
			const files = await listChatFiles(roomData.room.roomId, reader.token);

			expect(messages.body.items.some((item: MeetChatMessage) => item.files)).toBe(false);
			expect(namesOf(files.body)).toEqual(['plan.pdf']);
		});

		it('should serve the files of the earlier meetings, with the date of their message, with history all_meetings', async () => {
			roomData = await setupSingleRoom(false, 'TEST_ROOM', {
				chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS }
			});
			const reader = await joinMeeting(roomData, 'Reader');
			await share('RM_earlier_meeting', ['old.pdf'], { sendDate: 1_610_000_000_000 });
			await share(await meetingSid(), ['new.pdf']);

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(namesOf(response.body)).toEqual(['new.pdf', 'old.pdf']);
			expect(response.body.items[1].sendDate).toBe(1_610_000_000_000);
		});

		it('should not serve the files of the earlier meetings with history current_meeting', async () => {
			roomData = await setupSingleRoom(false, 'TEST_ROOM', {
				chat: { enabled: true, persist: true, history: MeetChatHistory.CURRENT_MEETING }
			});
			const reader = await joinMeeting(roomData, 'Reader');
			await share('RM_earlier_meeting', ['old.pdf']);
			await share(await meetingSid(), ['new.pdf']);

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(namesOf(response.body)).toEqual(['new.pdf']);
		});

		it('should serve an empty page for a type none of the files has', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			await share(await meetingSid(), ['plan.pdf']);

			const response = await listChatFiles(roomData.room.roomId, reader.token, { type: 'multimedia' });

			expect(response.body).toEqual({ items: [], pagination: { isTruncated: false, maxItems: 30 } });
		});

		it('should serve no file, though some are stored, with history none', async () => {
			roomData = await setupSingleRoom(false, 'TEST_ROOM', {
				chat: { enabled: true, persist: true, history: MeetChatHistory.NONE }
			});
			const reader = await joinMeeting(roomData, 'Reader');
			await share(await meetingSid(), ['plan.pdf']);

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(response.status).toBe(200);
			expect(response.body).toEqual({ items: [], pagination: { isTruncated: false, maxItems: 30 } });
			expect(await MeetChatMessageModel.countDocuments({ roomId: roomData.room.roomId })).toBe(1);
		});

		it('should serve no file, though some are stored, in a room that does not save its chat', async () => {
			roomData = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: false } });
			const reader = await joinMeeting(roomData, 'Reader');
			await share(await meetingSid(), ['plan.pdf']);

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(response.status).toBe(200);
			expect(response.body.items).toEqual([]);
		});

		it('should leave out the files of a deleted message', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			const sid = await meetingSid();
			await share(sid, ['kept.pdf']);
			const deleted = await share(sid, ['plan.pdf', 'panel.png']);
			await chatMessageRepository.markDeleted(
				{ roomId: roomData.room.roomId, sender: 'marcos', messageId: deleted.messageId, channel: 'all' },
				marcos
			);

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(namesOf(response.body)).toEqual(['kept.pdf']);
		});

		it('should serve each chat apart', async () => {
			const moderator = await joinMeeting(roomData, 'Moderator', roomData.moderatorSecret);
			const sid = await meetingSid();
			await share(sid, ['plan.pdf'], { channel: 'all' });
			await share(sid, ['notes.md'], { channel: 'moderators' });

			const everyone = await listChatFiles(roomData.room.roomId, moderator.token);
			const moderators = await listChatFiles(roomData.room.roomId, moderator.token, { channel: 'moderators' });

			expect(namesOf(everyone.body)).toEqual(['plan.pdf']);
			expect(namesOf(moderators.body)).toEqual(['notes.md']);
		});
	});

	describe('filters', () => {
		const SHARED = ['boceto.png', 'demo.mp4', 'hoja-de-ruta.pdf', 'notas.md', 'contrato.docx', 'entrevistas.zip'];

		beforeEach(async () => {
			await joinMeeting(roomData, 'Host');
			const sid = await meetingSid();

			for (const name of SHARED) {
				await share(sid, [name]);
			}
		});

		it.each([
			['documents', ['contrato.docx', 'notas.md', 'hoja-de-ruta.pdf']],
			['images', ['boceto.png']],
			['multimedia', ['demo.mp4']]
		])('should keep only the %s, newest first', async (type, expected) => {
			const reader = await joinMeeting(roomData, 'Reader');

			const response = await listChatFiles(roomData.room.roomId, reader.token, { type });

			expect(namesOf(response.body)).toEqual(expected);
		});

		it('should serve every file, a ZIP and an unknown type included, without a type', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			await share(await meetingSid(), ['drawing.dwg']);

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(namesOf(response.body)).toEqual(['drawing.dwg', ...[...SHARED].reverse()]);
		});
	});

	describe('paging', () => {
		const NAMES = ['a.pdf', 'b.png', 'c.md', 'd.csv', 'e.txt'];

		const readAllPages = async (token: string, query: Record<string, unknown>) => {
			const pages: string[][] = [];
			let nextPageToken: string | undefined;

			do {
				const { body } = await listChatFiles(roomData.room.roomId, token, { ...query, nextPageToken });
				pages.push(namesOf(body));
				nextPageToken = body.pagination.nextPageToken ?? undefined;
			} while (nextPageToken);

			return pages;
		};

		it('should continue a page that ends inside a message from its next file, without repeating or skipping any', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			const sid = await meetingSid();
			await share(sid, [NAMES[3], NAMES[4]]);
			await share(sid, [NAMES[0], NAMES[1], NAMES[2]]);

			const pages = await readAllPages(reader.token, { maxItems: 2 });

			expect(pages).toEqual([['a.pdf', 'b.png'], ['c.md', 'd.csv'], ['e.txt']]);
		});

		it('should page the files of one type', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			const sid = await meetingSid();
			await share(sid, ['a.pdf', 'b.png', 'c.md']);
			await share(sid, ['d.csv', 'e.png', 'f.txt']);

			const pages = await readAllPages(reader.token, { maxItems: 2, type: 'documents' });

			expect(pages).toEqual([
				['d.csv', 'f.txt'],
				['a.pdf', 'c.md']
			]);
		});

		it('should serve the next page to a replica that has read nothing before', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			const sid = await meetingSid();
			await share(sid, NAMES.slice(0, 3));
			await share(sid, NAMES.slice(3));
			const first = await listChatFiles(roomData.room.roomId, reader.token, { maxItems: 4 });

			const otherReplica = new ChatMessageRepository(container.get(LoggerService));
			const second = await otherReplica.findFiles(
				{ roomId: roomData.room.roomId, channel: 'all', meetingId: sid },
				{ maxItems: 4, nextPageToken: first.body.pagination.nextPageToken }
			);

			expect(namesOf(first.body)).toEqual(['d.csv', 'e.txt', 'a.pdf', 'b.png']);
			expect(second.items.map(({ file }) => file.name)).toEqual(['c.md']);
			expect(second.isTruncated).toBe(false);
		});

		it('should answer 400 for a page token the server did not issue to this list', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			await share(await meetingSid(), ['plan.pdf']);
			await share(await meetingSid(), ['notes.md']);
			const messages = await listChatMessages(roomData.room.roomId, reader.token, { maxItems: 1 });

			const garbage = await listChatFiles(roomData.room.roomId, reader.token, { nextPageToken: 'not-a-token' });
			const ofMessages = await listChatFiles(roomData.room.roomId, reader.token, {
				nextPageToken: messages.body.pagination.nextPageToken
			});

			for (const response of [garbage, ofMessages]) {
				expect(response.status).toBe(400);
				expect(response.body).toEqual({ error: 'Bad Request', message: 'Invalid pagination token' });
			}
		});

		it('should cap the page size at 100 and say so', async () => {
			const reader = await joinMeeting(roomData, 'Reader');

			const response = await listChatFiles(roomData.room.roomId, reader.token, { maxItems: 1000 });

			expect(response.body.pagination.maxItems).toBe(100);
		});

		it.each([
			['a type that does not exist', { type: 'videos' }],
			['a chat that does not exist', { channel: 'speakers' }],
			['a page size of zero', { maxItems: 0 }]
		])('should answer 422 for %s', async (_description, query) => {
			const reader = await joinMeeting(roomData, 'Reader');

			const response = await listChatFiles(roomData.room.roomId, reader.token, query);

			expect(response.status).toBe(422);
		});
	});

	describe('its indexes', () => {
		const planOf = async (window: { roomId: string; channel?: 'all'; meetingId?: string }) => {
			const plan = await MeetChatMessageModel.aggregate(chatFilesPipeline(window, { limit: 31 }))
				.hint(chatFilesIndex(window))
				.explain('queryPlanner');
			return JSON.stringify(plan);
		};

		it('should serve the files of a meeting and of a room from the indexes of the messages that carry files, with no sort in memory', async () => {
			await MeetChatMessageModel.syncIndexes();

			const ofMeeting = await planOf({ roomId: 'room-1', channel: 'all', meetingId: 'RM_1' });
			const ofRoom = await planOf({ roomId: 'room-1', channel: 'all' });

			expect(ofMeeting).toContain('"indexName":"roomId_1_meetingId_1_channel_1_storedDate_-1__id_-1"');
			expect(ofRoom).toContain('"indexName":"roomId_1_channel_1_storedDate_-1__id_-1"');
			expect(ofMeeting + ofRoom).not.toContain('"isPartial":false');
			const ofBothChats = await planOf({ roomId: 'room-1' });

			expect(ofBothChats).toContain('"indexName":"roomId_1_channel_1_storedDate_-1__id_-1"');
			expect(ofMeeting + ofRoom + ofBothChats).not.toContain('"stage":"SORT"');
		});
	});

	describe('who may read it', () => {
		it('should answer 403 to a speaker holding chatRead who asks for the files of the moderators chat, and serve them the other', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			const sid = await meetingSid();
			await share(sid, ['notes.md'], { channel: 'moderators' });
			await share(sid, ['plan.pdf'], { channel: 'all' });

			const refused = await listChatFiles(roomData.room.roomId, reader.token, { channel: 'moderators' });
			const served = await listChatFiles(roomData.room.roomId, reader.token);

			expectMeetError(refused, errorInsufficientPermissions());
			expect(namesOf(served.body)).toEqual(['plan.pdf']);
		});

		it('should answer 403 to a participant without chatRead', async () => {
			await updateRoomRoles(roomData.room.roomId, { speaker: { permissions: { chatRead: false } } });
			const reader = await joinMeeting(roomData, 'Reader');

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expectMeetError(response, errorInsufficientPermissions());
		});

		it('should answer 403 to a token of another room', async () => {
			const otherRoom = await setupSingleRoom(false, 'TEST_ROOM', savingChat);

			const response = await listChatFiles(roomData.room.roomId, otherRoom.speakerToken);

			expectMeetError(response, errorInsufficientPermissions());
		});

		it('should answer 403 to a token that does not join', async () => {
			await joinMeeting(roomData, 'Reader');

			const response = await listChatFiles(roomData.room.roomId, roomData.speakerToken);

			expectMeetError(response, errorInsufficientPermissions());
		});

		it('should answer 403 to a participant who left the meeting, holding the token they joined with', async () => {
			await joinMeeting(roomData, 'Reader');
			const leaver = await joinMeeting(roomData, 'Leaver');
			await livekitService.deleteParticipant(roomData.room.roomId, leaver.identity);

			const response = await listChatFiles(roomData.room.roomId, leaver.token);

			expect(response.status).toBe(403);
			expect(response.body.error).toBe('Chat Error');
		});

		it('should answer 403 when no meeting is in progress', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			await endMeeting(roomData.room.roomId, roomData.moderatorToken);
			await waitForMeetingToEnd(roomData.room.roomId);

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expect(response.status).toBe(403);
			expect(response.body.error).toBe('Chat Error');
		});

		it('should answer 401 to a participant who was kicked, holding the token they joined with', async () => {
			await joinMeeting(roomData, 'Reader');
			const kicked = await joinMeeting(roomData, 'Kicked');
			const kick = await kickParticipant(roomData.room.roomId, kicked.identity, roomData.moderatorToken);
			expect(kick.status).toBe(200);

			const response = await listChatFiles(roomData.room.roomId, kicked.token);

			expectMeetError(response, errorInvalidToken());
		});

		it('should answer 401 without a room member token', async () => {
			const response = await listChatFiles(roomData.room.roomId);

			expectMeetError(response, errorUnauthorized());
		});

		it('should answer 503 when the media server refuses the connection', async () => {
			const reader = await joinMeeting(roomData, 'Reader');
			jest.spyOn(livekitService, 'findRoomOrUnavailable').mockRejectedValueOnce(errorLivekitNotAvailable());

			const response = await listChatFiles(roomData.room.roomId, reader.token);

			expectMeetError(response, errorLivekitNotAvailable());
		});
	});
});
