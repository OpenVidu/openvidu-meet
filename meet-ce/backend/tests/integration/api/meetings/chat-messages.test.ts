import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
	MEET_CHAT_SAVER_IDENTITY,
	MeetChatHistory,
	MeetChatSaveTransport,
	MeetParticipantType,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomMemberRole,
	MeetUserRole
} from '@openvidu-meet/typings';
import { jwtDecode } from 'jwt-decode';
import type { ClaimGrants } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import { container } from '../../../../src/config/dependency-injector.config.js';
import { MEET_ENV } from '../../../../src/environment.js';
import {
	errorInsufficientPermissions,
	errorChatDisabled,
	errorInvalidToken,
	errorLivekitNotAvailable,
	errorNoActiveMeeting,
	errorRoomNotFound,
	errorUnauthorized
} from '../../../../src/models/error.model.js';
import { MeetChatMessageModel } from '../../../../src/models/mongoose-schemas/chat-message.schema.js';
import type { ChatMessageToSave } from '../../../../src/repositories/chat-message.repository.js';
import { ChatMessageRepository } from '../../../../src/repositories/chat-message.repository.js';
import { ChatSaverService } from '../../../../src/services/chat-saver.service.js';
import { FrontendEventService } from '../../../../src/services/frontend-event.service.js';
import { LiveKitService } from '../../../../src/services/livekit.service.js';
import { expectErrorResponse, expectMeetError } from '../../../helpers/assertion-helpers.js';
import { ChatClient, RESEND_INTERVAL_MS } from '../../../helpers/chat-client.js';
import { disconnectFakeParticipants, joinFakeParticipant } from '../../../helpers/livekit-cli-helpers.js';
import {
	bulkDeleteRooms,
	createRoomMember,
	createUser,
	deleteAllRooms,
	deleteRoom,
	deleteRoomMember,
	deleteUser,
	endMeeting,
	generateRoomMemberToken,
	kickParticipant,
	listChatMessages,
	sendChatSystemMessage,
	startTestServer,
	updateRoomAccessConfig,
	updateRoomConfig,
	updateRoomRoles
} from '../../../helpers/request-helpers.js';
import { setupSingleRoom, setupTestUsersForRoom } from '../../../helpers/test-scenarios.js';
import {
	pollUntil,
	waitForMeetingToEnd,
	waitForMeetingToStart,
	waitForRoomToDelete
} from '../../../helpers/wait-helpers.js';
import { RoomData } from '../../../interfaces/scenarios.js';

const savingChat = { chat: { enabled: true, persist: true } };
const RESENDS_WHILE_UNCONFIRMED = 8;
const alice = { identity: 'alice', name: 'Alice', type: MeetParticipantType.USER };

describe('Meetings API Tests', () => {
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

	const message = (roomId: string, meetingId: string, text: string, participant = alice): ChatMessageToSave => ({
		roomId,
		meetingId,
		messageId: randomUUID(),
		channel: 'all',
		meetingStartDate: Date.now(),
		text,
		participant
	});

	const saveMessages = async (roomId: string, meetingId: string, texts: string[]) => {
		for (const text of texts) {
			await chatMessageRepository.save(message(roomId, meetingId, text));
		}
	};

	const storedMessages = (roomId: string) => MeetChatMessageModel.countDocuments({ roomId });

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

	const meetingSid = async (roomId: string) => (await livekitService.getRoom(roomId)).sid;

	describe('Chat History Tests', () => {
		beforeEach(async () => {
			roomData = await setupSingleRoom(false, 'TEST_ROOM', savingChat);
		});

		describe('reading the history', () => {
			it('should serve the messages of the meeting in progress, newest first', async () => {
				const reader = await joinMeeting(roomData, 'Reader');
				const sid = await meetingSid(roomData.room.roomId);
				await saveMessages(roomData.room.roomId, sid, ['hello', 'hi alice']);

				const response = await listChatMessages(roomData.room.roomId, reader.token);

				expect(response.status).toBe(200);
				expect(response.body.items.map((item: { text: string }) => item.text)).toEqual(['hi alice', 'hello']);
				expect(response.body.items[0]).toMatchObject({
					roomId: roomData.room.roomId,
					meetingId: sid,
					channel: 'all',
					sendDate: expect.any(Number),
					participant: alice
				});
				expect(response.body.items[0]).not.toHaveProperty('schemaVersion');
				expect(response.body.pagination).toEqual({ isTruncated: false, maxItems: 20 });
			});

			it('should page the messages, newest first, across two pages', async () => {
				const reader = await joinMeeting(roomData, 'Reader');
				const sid = await meetingSid(roomData.room.roomId);
				await saveMessages(roomData.room.roomId, sid, ['m1', 'm2', 'm3', 'm4', 'm5']);
				const textsOf = (body: { items: { text: string }[] }) => body.items.map((item) => item.text);

				const first = await listChatMessages(roomData.room.roomId, reader.token, { maxItems: 2 });
				const second = await listChatMessages(roomData.room.roomId, reader.token, {
					maxItems: 2,
					nextPageToken: first.body.pagination.nextPageToken
				});
				const last = await listChatMessages(roomData.room.roomId, reader.token, {
					maxItems: 2,
					nextPageToken: second.body.pagination.nextPageToken
				});

				expect(textsOf(first.body)).toEqual(['m5', 'm4']);
				expect(first.body.pagination).toMatchObject({ isTruncated: true, maxItems: 2 });
				expect(textsOf(second.body)).toEqual(['m3', 'm2']);
				expect(second.body.pagination.isTruncated).toBe(true);
				expect(textsOf(last.body)).toEqual(['m1']);
				expect(last.body.pagination.isTruncated).toBe(false);
			});

			it('should cap the page size at 100 and say so', async () => {
				const reader = await joinMeeting(roomData, 'Reader');

				const response = await listChatMessages(roomData.room.roomId, reader.token, { maxItems: 500 });

				expect(response.status).toBe(200);
				expect(response.body.pagination.maxItems).toBe(100);
			});

			it('should not serve the messages of an earlier meeting', async () => {
				const reader = await joinMeeting(roomData, 'Reader');
				const sid = await meetingSid(roomData.room.roomId);
				await saveMessages(roomData.room.roomId, 'RM_earlier_meeting', ['from before']);
				await saveMessages(roomData.room.roomId, sid, ['hello']);

				const response = await listChatMessages(roomData.room.roomId, reader.token);

				expect(response.body.items.map((item: { text: string }) => item.text)).toEqual(['hello']);
				expect(await storedMessages(roomData.room.roomId)).toBe(2);
			});

			it('should answer an empty page, though messages are stored, in a room that does not save its chat', async () => {
				roomData = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: false } });
				const reader = await joinMeeting(roomData, 'Reader');
				await saveMessages(roomData.room.roomId, await meetingSid(roomData.room.roomId), ['hello']);

				const response = await listChatMessages(roomData.room.roomId, reader.token);

				expect(response.status).toBe(200);
				expect(response.body).toEqual({ items: [], pagination: { isTruncated: false, maxItems: 20 } });
			});

			it('should answer 422 for a page size of zero', async () => {
				const reader = await joinMeeting(roomData, 'Reader');

				const response = await listChatMessages(roomData.room.roomId, reader.token, { maxItems: 0 });

				expectErrorResponse(response, 422, 'Unprocessable Entity', 'Invalid request', [
					{ field: 'maxItems', message: 'maxItems must be a positive number' }
				]);
			});

			it('should answer 400 for a page token the server did not issue', async () => {
				const reader = await joinMeeting(roomData, 'Reader');

				const response = await listChatMessages(roomData.room.roomId, reader.token, {
					nextPageToken: 'not-a-token'
				});

				expect(response.status).toBe(400);
				expect(response.body).toEqual({ error: 'Bad Request', message: 'Invalid pagination token' });
			});
		});

		describe('what the history shows', () => {
			const textsOf = (body: { items: { text: string }[] }) => body.items.map((item) => item.text);
			const savingWith = (history: MeetChatHistory) =>
				setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: true, history } });

			it('should serve no message, though messages are stored, with history none', async () => {
				roomData = await savingWith(MeetChatHistory.NONE);
				const reader = await joinMeeting(roomData, 'Reader');
				await saveMessages(roomData.room.roomId, await meetingSid(roomData.room.roomId), ['hello']);

				const response = await listChatMessages(roomData.room.roomId, reader.token);

				expect(response.status).toBe(200);
				expect(response.body).toEqual({ items: [], pagination: { isTruncated: false, maxItems: 20 } });
				expect(await storedMessages(roomData.room.roomId)).toBe(1);
			});

			it('should serve the earlier meetings too, each message with its meeting, with history all_meetings', async () => {
				roomData = await savingWith(MeetChatHistory.ALL_MEETINGS);
				const reader = await joinMeeting(roomData, 'Reader');
				const sid = await meetingSid(roomData.room.roomId);
				await saveMessages(roomData.room.roomId, 'RM_earlier_meeting', ['hello']);
				await saveMessages(roomData.room.roomId, sid, ['hi']);

				const response = await listChatMessages(roomData.room.roomId, reader.token);

				expect(textsOf(response.body)).toEqual(['hi', 'hello']);
				expect(response.body.items.map((item: { meetingId: string }) => item.meetingId)).toEqual([
					sid,
					'RM_earlier_meeting'
				]);
			});

			it('should page into the earlier meeting, in order, with the token continuing across it', async () => {
				roomData = await savingWith(MeetChatHistory.ALL_MEETINGS);
				const reader = await joinMeeting(roomData, 'Reader');
				const old = Array.from({ length: 15 }, (_, index) => `old-${index + 1}`);
				const current = Array.from({ length: 10 }, (_, index) => `new-${index + 1}`);
				await saveMessages(roomData.room.roomId, 'RM_earlier_meeting', old);
				await saveMessages(roomData.room.roomId, await meetingSid(roomData.room.roomId), current);

				const first = await listChatMessages(roomData.room.roomId, reader.token);
				const second = await listChatMessages(roomData.room.roomId, reader.token, {
					nextPageToken: first.body.pagination.nextPageToken
				});

				expect(textsOf(first.body)).toEqual([...[...current].reverse(), ...[...old].reverse()].slice(0, 20));
				expect(first.body.pagination).toMatchObject({ isTruncated: true, maxItems: 20 });
				expect(textsOf(second.body)).toEqual(['old-5', 'old-4', 'old-3', 'old-2', 'old-1']);
				expect(second.body.pagination.isTruncated).toBe(false);
			});

			it('should not serve what an earlier meeting exchanged while it did not save its chat, though saving is on now', async () => {
				roomData = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: false } });
				const { roomId } = roomData.room;
				const token = await generateRoomMemberToken(roomId, {
					secret: roomData.speakerSecret,
					joinMeeting: true,
					participantName: 'Sender'
				});
				const sender = await ChatClient.connect(token.replace(/^Bearer\s+/i, ''));
				await waitForMeetingToStart(roomId);
				const messageId = randomUUID();
				for (let resend = 0; resend < RESENDS_WHILE_UNCONFIRMED; resend++) {
					await sender.send('before', { messageId });
					await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
				}
				await sender.disconnect();
				await endMeeting(roomId, roomData.moderatorToken);
				await waitForMeetingToEnd(roomId);
				const update = await updateRoomConfig(roomId, {
					chat: { enabled: true, persist: true, history: MeetChatHistory.ALL_MEETINGS }
				});
				expect(update.status).toBe(200);
				const reader = await joinMeeting(roomData, 'Reader');

				const response = await listChatMessages(roomId, reader.token);

				expect(response.status).toBe(200);
				expect(textsOf(response.body)).not.toContain('before');
				expect(await storedMessages(roomId)).toBe(0);
			});

			describe('former members', () => {
				const formerMemberOf = async (roomId: string, token: string, text: string) => {
					const response = await listChatMessages(roomId, token);
					const found = response.body.items.find((item: { text: string }) => item.text === text);

					return found.participant.formerMember;
				};

				it.each([MeetChatHistory.CURRENT_MEETING, MeetChatHistory.ALL_MEETINGS])(
					'should label the messages of an identified guest whose member was removed, with history %s',
					async (history) => {
						roomData = await savingWith(history);
						const { roomId } = roomData.room;
						const guest = await createRoomMember(roomId, {
							name: 'diego',
							baseRole: MeetRoomMemberRole.SPEAKER
						});
						expect(guest.status).toBe(201);
						const diego = {
							identity: guest.body.memberId,
							name: 'diego',
							type: MeetParticipantType.IDENTIFIED_GUEST
						};
						const reader = await joinMeeting(roomData, 'Reader');
						const sid = await meetingSid(roomId);
						await chatMessageRepository.save(message(roomId, sid, 'see you', diego));
						expect(await formerMemberOf(roomId, reader.token, 'see you')).toBeUndefined();

						expect((await deleteRoomMember(roomId, guest.body.memberId)).status).toBe(200);

						expect(await formerMemberOf(roomId, reader.token, 'see you')).toBe(true);
						const stored = await MeetChatMessageModel.findOne({ roomId, text: 'see you' }).lean();
						expect(stored?.participant).toEqual(diego);
					}
				);

				it('should label the messages of a user whose account was deleted', async () => {
					roomData = await savingWith(MeetChatHistory.ALL_MEETINGS);
					const { roomId } = roomData.room;
					const evaId = `eva_${Date.now()}`;
					expect(
						(
							await createUser({
								userId: evaId,
								name: 'Eva',
								role: MeetUserRole.ROOM_MEMBER,
								password: 'password123'
							})
						).status
					).toBe(201);
					expect(
						(await createRoomMember(roomId, { userId: evaId, baseRole: MeetRoomMemberRole.SPEAKER })).status
					).toBe(201);
					const reader = await joinMeeting(roomData, 'Reader');
					await chatMessageRepository.save(
						message(roomId, 'RM_earlier_meeting', 'see you', {
							identity: evaId,
							name: 'Eva',
							type: MeetParticipantType.USER
						})
					);
					expect(await formerMemberOf(roomId, reader.token, 'see you')).toBeUndefined();

					expect((await deleteUser(evaId)).status).toBe(200);

					expect(await formerMemberOf(roomId, reader.token, 'see you')).toBe(true);
				});

				it('should never label the room owner, who is not one of its members', async () => {
					roomData = await setupTestUsersForRoom(await savingWith(MeetChatHistory.ALL_MEETINGS));
					const { roomId } = roomData.room;
					const owner = roomData.users!.roomManagerOwner.user;
					const reader = await joinMeeting(roomData, 'Reader');
					await chatMessageRepository.save(
						message(roomId, 'RM_earlier_meeting', 'welcome', {
							identity: owner.userId,
							name: owner.name,
							type: MeetParticipantType.USER
						})
					);

					expect(await formerMemberOf(roomId, reader.token, 'welcome')).toBeUndefined();
				});

				it('should label a user who is not a member only while the room user access is off', async () => {
					roomData = await savingWith(MeetChatHistory.ALL_MEETINGS);
					const { roomId } = roomData.room;
					const inesId = `ines_${Date.now()}`;
					await createUser({
						userId: inesId,
						name: 'Ines',
						role: MeetUserRole.ROOM_MEMBER,
						password: 'password123'
					});
					expect((await updateRoomAccessConfig(roomId, { user: { enabled: true } })).status).toBe(200);
					const reader = await joinMeeting(roomData, 'Reader');
					await chatMessageRepository.save(
						message(roomId, 'RM_earlier_meeting', 'hello', {
							identity: inesId,
							name: 'Ines',
							type: MeetParticipantType.USER
						})
					);
					expect(await formerMemberOf(roomId, reader.token, 'hello')).toBeUndefined();

					const moderatorToken = await generateRoomMemberToken(roomId, { secret: roomData.moderatorSecret });
					expect((await endMeeting(roomId, moderatorToken)).status).toBe(200);
					expect((await updateRoomAccessConfig(roomId, { user: { enabled: false } })).status).toBe(200);
					const nextReader = await joinMeeting(roomData, 'Next reader');

					expect(await formerMemberOf(roomId, nextReader.token, 'hello')).toBe(true);
				});

				it('should never label an anonymous sender', async () => {
					roomData = await savingWith(MeetChatHistory.ALL_MEETINGS);
					const reader = await joinMeeting(roomData, 'Reader');
					await chatMessageRepository.save(
						message(roomData.room.roomId, 'RM_earlier_meeting', 'hi', {
							identity: 'dave-1',
							name: 'dave',
							type: MeetParticipantType.ANONYMOUS
						})
					);

					expect(await formerMemberOf(roomData.room.roomId, reader.token, 'hi')).toBeUndefined();
				});
			});
		});

		describe('who may read it', () => {
			it('should answer 403 to a participant without chatRead', async () => {
				await updateRoomRoles(roomData.room.roomId, { speaker: { permissions: { chatRead: false } } });
				const reader = await joinMeeting(roomData, 'Reader');

				const response = await listChatMessages(roomData.room.roomId, reader.token);

				expectMeetError(response, errorInsufficientPermissions());
			});

			it('should answer 403 to a token of another room', async () => {
				const otherRoom = await setupSingleRoom(false, 'TEST_ROOM', savingChat);

				const response = await listChatMessages(roomData.room.roomId, otherRoom.speakerToken);

				expectMeetError(response, errorInsufficientPermissions());
			});

			it('should answer 403 to a token that does not join', async () => {
				await joinMeeting(roomData, 'Reader');

				const response = await listChatMessages(roomData.room.roomId, roomData.speakerToken);

				expectMeetError(response, errorInsufficientPermissions());
			});

			it('should answer 403 to a participant who left the meeting, holding the token they joined with', async () => {
				await joinMeeting(roomData, 'Reader');
				const leaver = await joinMeeting(roomData, 'Leaver');
				await livekitService.deleteParticipant(roomData.room.roomId, leaver.identity);

				const response = await listChatMessages(roomData.room.roomId, leaver.token);

				expect(response.status).toBe(403);
				expect(response.body.error).toBe('Chat Error');
			});

			it('should answer 403 when no meeting is in progress', async () => {
				const reader = await joinMeeting(roomData, 'Reader');
				await endMeeting(roomData.room.roomId, roomData.moderatorToken);
				await waitForMeetingToEnd(roomData.room.roomId);

				const response = await listChatMessages(roomData.room.roomId, reader.token);

				expect(response.status).toBe(403);
				expect(response.body.error).toBe('Chat Error');
			});

			it('should answer 401 to a participant who was kicked, holding the token they joined with', async () => {
				await joinMeeting(roomData, 'Reader');
				const kicked = await joinMeeting(roomData, 'Kicked');
				const kick = await kickParticipant(roomData.room.roomId, kicked.identity, roomData.moderatorToken);
				expect(kick.status).toBe(200);

				const response = await listChatMessages(roomData.room.roomId, kicked.token);

				expectMeetError(response, errorInvalidToken());
			});

			it('should answer 401 without a room member token', async () => {
				const response = await listChatMessages(roomData.room.roomId);

				expectMeetError(response, errorUnauthorized());
			});
		});
	});

	describe('Chat System Message Tests', () => {
		const clients: ChatClient[] = [];
		let signal: jest.SpiedFunction<FrontendEventService['sendChatSystemMessageSignal']>;

		/** Joins the meeting of the room as a connected client, whose token carries the permissions of its secret. */
		const connect = async (room: RoomData, participantName: string, secret = room.speakerSecret) => {
			const token = await generateRoomMemberToken(room.room.roomId, {
				secret,
				joinMeeting: true,
				participantName
			});
			const client = await ChatClient.connect(token.replace(/^Bearer\s+/i, ''));
			clients.push(client);
			await waitForMeetingToStart(room.room.roomId);
			return { token, client };
		};

		const receivers = () => signal.mock.calls.flatMap(([identities]) => identities);

		beforeEach(() => {
			signal = jest.spyOn(container.get(FrontendEventService), 'sendChatSystemMessageSignal');
		});

		afterEach(async () => {
			jest.restoreAllMocks();
			await Promise.all(clients.splice(0).map((client) => client.disconnect().catch(() => {})));
		});

		describe.each([MeetChatSaveTransport.PARTICIPANT, MeetChatSaveTransport.WEBSOCKET])(
			'in a room that saves its chat through %s',
			(transport) => {
				beforeEach(async () => {
					jest.replaceProperty(MEET_ENV, 'CHAT_SAVE_TRANSPORT', transport);
					roomData = await setupSingleRoom(false, 'TEST_ROOM', savingChat);
				});

				it('should deliver the message only to the participants holding chatRead', async () => {
					await updateRoomRoles(roomData.room.roomId, { speaker: { permissions: { chatRead: false } } });
					const first = await connect(roomData, 'First', roomData.moderatorSecret);
					const second = await connect(roomData, 'Second', roomData.moderatorSecret);
					const third = await connect(roomData, 'Third');

					const response = await sendChatSystemMessage(roomData.room.roomId, {
						text: '  The session ends in 5 minutes '
					});

					expect(response.status).toBe(201);
					expect(response.body).toEqual({
						messageId: expect.any(String),
						roomId: roomData.room.roomId,
						meetingId: await meetingSid(roomData.room.roomId),
						meetingStartDate: expect.any(Number),
						channel: 'all',
						sendDate: expect.any(Number),
						text: 'The session ends in 5 minutes',
						participant: { type: 'system' }
					});
					expect(await first.client.waitUntilSystemMessage(response.body.messageId)).toEqual(response.body);
					expect(await second.client.waitUntilSystemMessage(response.body.messageId)).toEqual(response.body);
					expect(receivers().sort()).toEqual([first.client.identity, second.client.identity].sort());
					expect(third.client.systemMessages).toEqual([]);
				});

				it('should store the message once and deliver it once when the request reaches another replica than the one saving', async () => {
					const first = await connect(roomData, 'First');
					const second = await connect(roomData, 'Second');
					const roomId = roomData.room.roomId;

					if (transport === MeetChatSaveTransport.PARTICIPANT) {
						await pollUntil(
							async () =>
								(await container.get(LiveKitService).listRoomParticipants(roomId)).some(
									({ identity }) => identity === MEET_CHAT_SAVER_IDENTITY
								),
							{ errorMessage: 'The deployment did not join the saver' }
						);
						const thisReplica = container.get(ChatSaverService) as unknown as {
							connections: Map<string, unknown>;
						};
						expect(thisReplica.connections.has(roomId)).toBe(false);
					}

					const sent = await sendChatSystemMessage(roomId, { text: 'Sent to the other replica' });
					const marker = await sendChatSystemMessage(roomId, { text: 'Sent after it' });

					expect(sent.status).toBe(201);

					for (const { client } of [first, second]) {
						await client.waitUntilSystemMessage(marker.body.messageId);
						expect(
							client.systemMessages.filter(({ messageId }) => messageId === sent.body.messageId)
						).toEqual([sent.body]);
					}

					expect(await MeetChatMessageModel.countDocuments({ messageId: sent.body.messageId })).toBe(1);
				});

				it('should store the message, so a participant who joins afterwards finds it in the history', async () => {
					await connect(roomData, 'Early');
					const sent = await sendChatSystemMessage(roomData.room.roomId, {
						text: 'Recording will start shortly'
					});
					const late = await joinMeeting(roomData, 'Late');

					const history = await listChatMessages(roomData.room.roomId, late.token);

					expect(sent.status).toBe(201);
					expect(history.body.items).toEqual([sent.body]);
					const [stored] = await MeetChatMessageModel.find({ roomId: roomData.room.roomId }).lean();
					expect(stored.sendDate).toBe(sent.body.sendDate);
				});

				it('should answer 500 and deliver nothing when the message cannot be stored', async () => {
					await connect(roomData, 'Reader');
					jest.spyOn(chatMessageRepository, 'save').mockRejectedValueOnce(new Error('MongoDB is down'));

					const response = await sendChatSystemMessage(roomData.room.roomId, { text: 'hello' });

					expect(response.status).toBe(500);
					expect(signal).not.toHaveBeenCalled();
					expect(await storedMessages(roomData.room.roomId)).toBe(0);
				});

				it('should send each call as a new message', async () => {
					const { client } = await connect(roomData, 'Reader');

					const first = await sendChatSystemMessage(roomData.room.roomId, { text: 'same' });
					const second = await sendChatSystemMessage(roomData.room.roomId, { text: 'same' });

					expect(first.body.messageId).not.toBe(second.body.messageId);
					await client.waitUntilSystemMessage(first.body.messageId);
					await client.waitUntilSystemMessage(second.body.messageId);
					expect(await storedMessages(roomData.room.roomId)).toBe(2);
				});
			}
		);

		describe('in a room that does not save its chat', () => {
			it('should deliver the message and keep it only among the participants of the meeting', async () => {
				roomData = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: false } });
				const { client } = await connect(roomData, 'Reader');

				const response = await sendChatSystemMessage(roomData.room.roomId, { text: 'hello' });
				const late = await joinMeeting(roomData, 'Late');

				expect(response.status).toBe(201);
				await client.waitUntilSystemMessage(response.body.messageId);
				expect((await listChatMessages(roomData.room.roomId, late.token)).body.items).toEqual([]);
				expect(await storedMessages(roomData.room.roomId)).toBe(0);
			});

			it('should deliver the message in an encrypted meeting, storing nothing', async () => {
				roomData = await setupSingleRoom(false, 'TEST_ROOM', {
					chat: { enabled: true, persist: true },
					e2ee: { enabled: true }
				});
				const { client } = await connect(roomData, 'Reader');

				const response = await sendChatSystemMessage(roomData.room.roomId, { text: 'hello' });

				expect(response.status).toBe(201);
				await client.waitUntilSystemMessage(response.body.messageId);
				expect(await storedMessages(roomData.room.roomId)).toBe(0);
			});

			it('should answer 201 and send no signal when no participant holds chatRead', async () => {
				roomData = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: true, persist: false } });
				await updateRoomRoles(roomData.room.roomId, { speaker: { permissions: { chatRead: false } } });
				const { client } = await connect(roomData, 'Reader');

				const response = await sendChatSystemMessage(roomData.room.roomId, { text: 'hello' });

				expect(response.status).toBe(201);
				expect(signal).not.toHaveBeenCalled();
				expect(client.systemMessages).toEqual([]);
			});
		});

		describe('refused requests', () => {
			beforeEach(async () => {
				roomData = await setupSingleRoom(false, 'TEST_ROOM', savingChat);
			});

			it('should answer 404 without a meeting running, keeping nothing for a later meeting', async () => {
				const response = await sendChatSystemMessage(roomData.room.roomId, { text: 'hello' });
				const late = await joinMeeting(roomData, 'Late');

				expectMeetError(response, errorNoActiveMeeting(roomData.room.roomId));
				expect((await listChatMessages(roomData.room.roomId, late.token)).body.items).toEqual([]);
				expect(await storedMessages(roomData.room.roomId)).toBe(0);
			});

			it('should answer 404 for a room that does not exist', async () => {
				const response = await sendChatSystemMessage('unknown-room', { text: 'hello' });

				expectMeetError(response, errorRoomNotFound('unknown-room'));
			});

			it('should answer 409 and deliver nothing when the chat of the room is disabled', async () => {
				roomData = await setupSingleRoom(false, 'TEST_ROOM', { chat: { enabled: false } });
				await connect(roomData, 'Reader');

				const response = await sendChatSystemMessage(roomData.room.roomId, { text: 'hello' });

				expectMeetError(response, errorChatDisabled(roomData.room.roomId));
				expect(signal).not.toHaveBeenCalled();
			});

			it.each([
				['a blank text', { text: ' \n ' }],
				['a text of 501 characters', { text: 'x'.repeat(501) }],
				['no text', {}]
			])('should answer 422 for %s and deliver nothing', async (_, body) => {
				await connect(roomData, 'Reader');

				const response = await sendChatSystemMessage(roomData.room.roomId, body);

				expect(response.status).toBe(422);
				expect(signal).not.toHaveBeenCalled();
				expect(await storedMessages(roomData.room.roomId)).toBe(0);
			});

			it('should accept a text of 500 characters', async () => {
				await connect(roomData, 'Reader');

				const response = await sendChatSystemMessage(roomData.room.roomId, { text: 'x'.repeat(500) });

				expect(response.status).toBe(201);
			});

			it('should answer 401 to a room member token holding chatWrite, and to no credential', async () => {
				const { token } = await connect(roomData, 'Reader');

				const withToken = await sendChatSystemMessage(
					roomData.room.roomId,
					{ text: 'hello' },
					{ roomMemberToken: token }
				);
				const withoutCredential = await sendChatSystemMessage(roomData.room.roomId, { text: 'hello' }, 'none');

				expectMeetError(withToken, errorUnauthorized());
				expectMeetError(withoutCredential, errorUnauthorized());
				expect(signal).not.toHaveBeenCalled();
			});

			it('should answer 503 when the media server refuses the connection', async () => {
				jest.spyOn(livekitService, 'findRoomOrUnavailable').mockRejectedValueOnce(errorLivekitNotAvailable());

				const response = await sendChatSystemMessage(roomData.room.roomId, { text: 'hello' });

				expectMeetError(response, errorLivekitNotAvailable());
			});
		});
	});

	describe('Saved Chat Messages Tests', () => {
		beforeEach(async () => {
			roomData = await setupSingleRoom(false, 'TEST_ROOM', savingChat);
		});

		it('should store a message once, as sent, however many times it is saved', async () => {
			const original = message(roomData.room.roomId, 'RM_1', '$5 off $$ROOT', {
				identity: 'alice',
				name: '$name',
				type: MeetParticipantType.USER
			});

			await chatMessageRepository.save(original);
			const [stored] = await MeetChatMessageModel.find({ roomId: roomData.room.roomId }).lean();
			await chatMessageRepository.save({ ...original, text: 'changed' });

			const documents = await MeetChatMessageModel.find({ roomId: roomData.room.roomId }).lean();
			expect(documents).toHaveLength(1);
			expect(documents[0]).toMatchObject({
				...original,
				schemaVersion: 1,
				text: '$5 off $$ROOT',
				participant: { name: '$name' }
			});
			expect(Math.abs(stored.sendDate - Date.now())).toBeLessThan(60_000);
			expect(documents[0].sendDate).toBe(stored.sendDate);
		});

		it('should store the same message id of two senders apart', async () => {
			const original = message(roomData.room.roomId, 'RM_1', 'hello');

			await chatMessageRepository.save(original);
			await chatMessageRepository.save({ ...original, participant: { ...alice, identity: 'bob', name: 'Bob' } });

			expect(await storedMessages(roomData.room.roomId)).toBe(2);
		});

		describe('saving several at once', () => {
			it('should store each as sent, once, and leave what was already stored as it was', async () => {
				const { roomId } = roomData.room;
				const earlier = message(roomId, 'RM_1', 'earlier');
				const group = [message(roomId, 'RM_1', '$5 off $$ROOT'), earlier, message(roomId, 'RM_1', 'last')];
				await chatMessageRepository.save(earlier);
				const [before] = await MeetChatMessageModel.find({ roomId }).lean();

				const { inserted, failedIndexes } = await chatMessageRepository.saveMany(group);

				const documents = await MeetChatMessageModel.find({ roomId }).lean();
				expect(failedIndexes.size).toBe(0);
				expect(inserted.map(({ text }) => text).sort()).toEqual(['$5 off $$ROOT', 'last']);
				expect(documents).toHaveLength(3);
				expect(documents.find(({ messageId }) => messageId === earlier.messageId)?.sendDate).toBe(
					before.sendDate
				);

				for (const stored of inserted) {
					const document = documents.find(({ messageId }) => messageId === stored.messageId)!;
					expect(stored).toEqual({
						...group.find(({ messageId }) => messageId === stored.messageId),
						sendDate: document.sendDate
					});
					expect(Math.abs(stored.sendDate - Date.now())).toBeLessThan(60_000);
				}
			});

			it('should store once, and report as stored, a message that appears twice in a group', async () => {
				const { roomId } = roomData.room;
				const repeated = message(roomId, 'RM_1', 'repeated');

				const { inserted, failedIndexes } = await chatMessageRepository.saveMany([
					repeated,
					message(roomId, 'RM_1', 'other'),
					repeated
				]);

				expect(failedIndexes.size).toBe(0);
				expect(inserted).toHaveLength(2);
				expect(await storedMessages(roomId)).toBe(2);
			});
		});

		describe('deletion', () => {
			it('should delete the messages of a room with it, and only those', async () => {
				const otherRoom = await setupSingleRoom(false, 'TEST_ROOM', savingChat);
				await saveMessages(roomData.room.roomId, 'RM_1', ['hello', 'bye']);
				await saveMessages(otherRoom.room.roomId, 'RM_1', ['hello']);

				const response = await deleteRoom(roomData.room.roomId);

				expect(response.status).toBe(200);
				expect(await storedMessages(roomData.room.roomId)).toBe(0);
				expect(await storedMessages(otherRoom.room.roomId)).toBe(1);
			});

			it('should delete the messages of every room of a bulk deletion', async () => {
				const otherRoom = await setupSingleRoom(false, 'TEST_ROOM', savingChat);
				await saveMessages(roomData.room.roomId, 'RM_1', ['hello']);
				await saveMessages(otherRoom.room.roomId, 'RM_1', ['hello']);

				const response = await bulkDeleteRooms([roomData.room.roomId, otherRoom.room.roomId]);

				expect(response.status).toBe(200);
				expect(await storedMessages(roomData.room.roomId)).toBe(0);
				expect(await storedMessages(otherRoom.room.roomId)).toBe(0);
			});

			it('should delete the messages of a room that waited for its meeting to end, once it ends', async () => {
				await joinMeeting(roomData, 'Reader');
				await waitForMeetingToStart(roomData.room.roomId);
				await saveMessages(roomData.room.roomId, await meetingSid(roomData.room.roomId), ['hello']);

				const response = await deleteRoom(roomData.room.roomId, {
					withMeeting: MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS
				});
				expect(response.status).toBe(202);
				expect(await storedMessages(roomData.room.roomId)).toBe(1);

				await endMeeting(roomData.room.roomId, roomData.moderatorToken);
				await waitForRoomToDelete(roomData.room.roomId);

				expect(await storedMessages(roomData.room.roomId)).toBe(0);
			});

			it('should keep the messages, as stored, when saving is turned off, encryption on and their sender deleted', async () => {
				const anaId = `ana_${Date.now()}`;
				const ana = await createUser({
					userId: anaId,
					name: 'Ana',
					role: MeetUserRole.ROOM_MEMBER,
					password: 'password123'
				});
				expect(ana.status).toBe(201);
				const stored = message(roomData.room.roomId, 'RM_1', 'hello', {
					identity: anaId,
					name: 'Ana',
					type: MeetParticipantType.USER
				});
				await chatMessageRepository.save(stored);

				const update = await updateRoomConfig(roomData.room.roomId, {
					chat: { enabled: true, persist: false },
					e2ee: { enabled: true }
				});
				expect(update.status).toBe(200);
				expect((await deleteUser(anaId)).status).toBe(200);

				const documents = await MeetChatMessageModel.find({ roomId: roomData.room.roomId }).lean();
				expect(documents).toHaveLength(1);
				expect(documents[0]).toMatchObject(stored);
			});
		});
	});
});
