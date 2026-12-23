import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import {
	MEET_CHAT_SAVE_CREDENTIAL,
	MEET_PERMISSION_KEYS,
	MeetChatSaveMessageType,
	MeetParticipantType,
	MeetReaction,
	MeetRoomMemberUIBadge,
	MeetWebSocketCloseCode
} from '@openvidu-meet/typings';
import { ParticipantInfo_Kind } from '@livekit/protocol';
import ms from 'ms';
import { INTERNAL_CONFIG, setInternalConfig } from '../../../src/config/internal-config.js';
import { MEET_ENV } from '../../../src/environment.js';
import { errorInvalidToken, internalError } from '../../../src/models/error.model.js';
import type { WebSocketConnection } from '../../../src/models/websocket.model.js';
import type { ChatSaveContext } from '../../../src/services/chat-save-realtime.handler.js';
import { ChatSaveLimiter } from '../../../src/services/chat-save-limiter.js';
import { ChatSaveRealtimeHandler } from '../../../src/services/chat-save-realtime.handler.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const MESSAGE_ID = '3f2b8f0e-5a7c-4a8e-9a43-8f6f0c3f6a11';
const ROOM_ID = 'room-1';
const allPermissions = Object.fromEntries(
	MEET_PERMISSION_KEYS.map((key) => [key, true])
) as unknown as MeetRoomMemberPermissions;

const livekitRoom = (overrides: Record<string, unknown> = {}) => ({
	sid: 'RM_1',
	creationTime: 7n,
	metadata: JSON.stringify({
		createdBy: MEET_ENV.NAME_ID,
		startDate: 5000,
		roomOptions: { config: { chat: { enabled: true, persist: true }, e2ee: { enabled: false } } }
	}),
	...overrides
});

const livekitParticipant = (overrides: Record<string, unknown> = {}) => ({
	identity: 'alice',
	name: 'Alice',
	kind: ParticipantInfo_Kind.STANDARD,
	metadata: JSON.stringify({
		iat: 1,
		roomId: ROOM_ID,
		permissions: allPermissions,
		badge: MeetRoomMemberUIBadge.OTHER,
		userId: 'u1'
	}),
	...overrides
});

const limit = {
	CHAT_SAVE_BURST: INTERNAL_CONFIG.CHAT_SAVE_BURST,
	CHAT_SAVE_RATE_PER_SECOND: INTERNAL_CONFIG.CHAT_SAVE_RATE_PER_SECOND
};

describe('ChatSaveRealtimeHandler', () => {
	let tokenService: { verifyRoomMemberToken: jest.Mock<(token: string) => Promise<unknown>> };
	let livekitService: {
		findRoom: jest.Mock<() => Promise<unknown>>;
		findParticipant: jest.Mock<() => Promise<unknown>>;
	};
	let chatMessageStore: { store: jest.Mock<(...args: unknown[]) => Promise<boolean>> };
	let chatChangeStore: {
		react: jest.Mock<(...args: unknown[]) => Promise<'confirmed' | 'missing' | 'failed'>>;
		edit: jest.Mock<(...args: unknown[]) => Promise<'confirmed' | 'missing' | 'failed'>>;
		delete: jest.Mock<(...args: unknown[]) => Promise<'confirmed' | 'missing' | 'failed'>>;
	};
	let handler: ChatSaveRealtimeHandler;

	const verified = (permissions = allPermissions) => ({
		participantIdentity: 'alice',
		metadata: { roomId: ROOM_ID, permissions }
	});

	beforeEach(() => {
		jest.clearAllMocks();
		tokenService = { verifyRoomMemberToken: jest.fn(async () => verified()) };
		livekitService = {
			findRoom: jest.fn(async () => livekitRoom()),
			findParticipant: jest.fn(async () => livekitParticipant())
		};
		chatMessageStore = { store: jest.fn(async () => true) };
		chatChangeStore = {
			react: jest.fn(async () => 'confirmed' as const),
			edit: jest.fn(async () => 'confirmed' as const),
			delete: jest.fn(async () => 'confirmed' as const)
		};
		const webSocketService = { register: jest.fn() };
		handler = new ChatSaveRealtimeHandler(
			webSocketService as never,
			tokenService as never,
			livekitService as never,
			chatMessageStore as never,
			chatChangeStore as never,
			logger as unknown as LoggerService,
			new ChatSaveLimiter()
		);
	});

	afterEach(() => {
		jest.useRealTimers();
		setInternalConfig(limit);
	});

	it('registers itself for the room member token', () => {
		expect(handler.credential).toBe(MEET_CHAT_SAVE_CREDENTIAL);
	});

	describe('resolve', () => {
		it('opens a connection addressed by the identity of the participant, keeping what its messages are stored under', async () => {
			const resolution = await handler.resolve('token');

			expect(resolution).toEqual({
				roomId: ROOM_ID,
				address: 'alice',
				context: {
					token: 'token',
					meeting: { roomId: ROOM_ID, meetingId: 'RM_1', meetingStartDate: 5000 },
					participant: {
						participantIdentity: 'alice',
						participantName: 'Alice',
						type: MeetParticipantType.USER
					},
					nextCheckAt: expect.any(Number)
				}
			});
		});

		it('takes the start of the meeting from the room creation time when its metadata carries none', async () => {
			livekitService.findRoom.mockResolvedValue(
				livekitRoom({
					metadata: JSON.stringify({
						createdBy: MEET_ENV.NAME_ID,
						roomOptions: { config: { chat: { enabled: true, persist: true } } }
					})
				})
			);

			expect((await handler.resolve('token'))?.context?.meeting.meetingStartDate).toBe(7000);
		});

		it('refuses a token that is no longer valid with the 401 the verification throws', async () => {
			tokenService.verifyRoomMemberToken.mockRejectedValue(errorInvalidToken());

			await expect(handler.resolve('token')).resolves.toBeNull();
		});

		it.each([
			['chatWrite', { ...allPermissions, chatWrite: false }],
			['chatRead', { ...allPermissions, chatRead: false }]
		])('refuses a token without %s', async (_, permissions) => {
			tokenService.verifyRoomMemberToken.mockResolvedValue(verified(permissions));

			await expect(handler.resolve('token')).resolves.toBeNull();
		});

		it('refuses a token that names no participant', async () => {
			tokenService.verifyRoomMemberToken.mockResolvedValue({ ...verified(), participantIdentity: undefined });

			await expect(handler.resolve('token')).resolves.toBeNull();
		});

		it.each([
			['LiveKit has no room', () => livekitService.findRoom.mockResolvedValue(undefined)],
			[
				'the room is not a meeting of Meet',
				() => livekitService.findRoom.mockResolvedValue(livekitRoom({ metadata: '{}' }))
			],
			[
				'the meeting does not save its chat',
				() =>
					livekitService.findRoom.mockResolvedValue(
						livekitRoom({
							metadata: JSON.stringify({
								createdBy: MEET_ENV.NAME_ID,
								roomOptions: { config: { chat: { enabled: true, persist: false } } }
							})
						})
					)
			],
			[
				'the meeting is encrypted',
				() =>
					livekitService.findRoom.mockResolvedValue(
						livekitRoom({
							metadata: JSON.stringify({
								createdBy: MEET_ENV.NAME_ID,
								roomOptions: {
									config: { chat: { enabled: true, persist: true }, e2ee: { enabled: true } }
								}
							})
						})
					)
			],
			[
				'LiveKit does not list the participant',
				() => livekitService.findParticipant.mockResolvedValue(undefined)
			],
			[
				'the participant is not a standard one',
				() =>
					livekitService.findParticipant.mockResolvedValue(
						livekitParticipant({ kind: ParticipantInfo_Kind.AGENT })
					)
			]
		])('refuses the token when %s', async (_, arrange) => {
			arrange();

			await expect(handler.resolve('token')).resolves.toBeNull();
		});

		it.each([
			['MongoDB or Redis', () => tokenService.verifyRoomMemberToken.mockRejectedValue(new Error('down'))],
			['LiveKit, reading the room', () => livekitService.findRoom.mockRejectedValue(internalError('x'))],
			['LiveKit, reading the participant', () => livekitService.findParticipant.mockRejectedValue(new Error('x'))]
		])('throws when %s cannot be asked, so that the client tries again', async (_, arrange) => {
			arrange();

			await expect(handler.resolve('token')).rejects.toThrow();
		});
	});

	const connectionOf = async (token = 'token') => {
		const { roomId, address, context } = (await handler.resolve(token))!;
		const sent: { type: string; data?: unknown }[] = [];
		const connection = {
			roomId,
			address,
			context: context as ChatSaveContext,
			lastSeenAt: 0,
			send: (type: string, data?: unknown) => sent.push({ type, data }),
			close: jest.fn()
		} satisfies WebSocketConnection<ChatSaveContext>;
		return { connection, sent };
	};

	describe('onOpen', () => {
		it('tells the client the connection is accepted', async () => {
			const { connection, sent } = await connectionOf();

			handler.onOpen(connection);

			expect(sent).toEqual([{ type: MeetChatSaveMessageType.READY, data: undefined }]);
		});
	});

	describe('onMessage', () => {
		it('stores the message under its participant and meeting, and confirms it on the connection', async () => {
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, { messageId: MESSAGE_ID, text: 'hello' });

			expect(chatMessageStore.store).toHaveBeenCalledWith(
				{ roomId: ROOM_ID, meetingId: 'RM_1', meetingStartDate: 5000 },
				{ participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER },
				{ messageId: MESSAGE_ID, text: 'hello' }
			);
			expect(sent).toEqual([{ type: MeetChatSaveMessageType.SAVED, data: { messageId: MESSAGE_ID } }]);
			expect(tokenService.verifyRoomMemberToken).toHaveBeenCalledTimes(1);
			expect(livekitService.findRoom).toHaveBeenCalledTimes(1);
		});

		it('hands the reply of a message to the store as the client sent it', async () => {
			const { connection } = await connectionOf();
			const replyTo = { messageId: 'original-1', participantIdentity: 'bob' };

			await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, {
				messageId: MESSAGE_ID,
				text: 'yes',
				replyTo
			});

			expect(chatMessageStore.store).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
				messageId: MESSAGE_ID,
				text: 'yes',
				replyTo
			});
		});

		it('hands the send date of a message to the store as the client sent it', async () => {
			const { connection } = await connectionOf();

			await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, {
				messageId: MESSAGE_ID,
				text: 'hello',
				sendDate: 7000
			});

			expect(chatMessageStore.store).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
				messageId: MESSAGE_ID,
				text: 'hello',
				sendDate: 7000
			});
		});

		it('hands the mentions of a message to the store as the client sent them', async () => {
			const { connection } = await connectionOf();
			const mentions = [
				{ type: 'meeting' },
				{ type: 'participant', participantIdentity: 'bob', participantName: 'Bob' }
			];

			await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, {
				messageId: MESSAGE_ID,
				text: '@meeting @Bob',
				mentions
			});

			expect(chatMessageStore.store).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
				messageId: MESSAGE_ID,
				text: '@meeting @Bob',
				mentions
			});
		});

		it('confirms nothing the store step leaves unconfirmed', async () => {
			chatMessageStore.store.mockResolvedValue(false);
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, { messageId: MESSAGE_ID, text: 'hello' });

			expect(sent).toEqual([]);
		});

		describe('one message at a time', () => {
			const SECOND_ID = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';

			const sendTwice = async (connection: WebSocketConnection<ChatSaveContext>, settle: () => void) => {
				const first = handler.onMessage(connection, MeetChatSaveMessageType.SAVE, {
					messageId: MESSAGE_ID,
					text: 'first'
				});
				await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, {
					messageId: SECOND_ID,
					text: 'second'
				});
				settle();
				await first.catch(() => {});
			};

			const heldStore = () => {
				let settle: (confirmed: boolean | Error) => void = () => {};
				chatMessageStore.store.mockImplementationOnce(
					() =>
						new Promise<boolean>((resolve, reject) => {
							settle = (outcome) => (outcome instanceof Error ? reject(outcome) : resolve(outcome));
						})
				);
				return (outcome: boolean | Error) => settle(outcome);
			};

			it('ignores a message that arrives while the previous one is being stored, and confirms the first', async () => {
				const { connection, sent } = await connectionOf();
				const settle = heldStore();

				await sendTwice(connection, () => settle(true));

				expect(chatMessageStore.store).toHaveBeenCalledTimes(1);
				expect(sent).toEqual([{ type: MeetChatSaveMessageType.SAVED, data: { messageId: MESSAGE_ID } }]);
			});

			it.each([
				['is confirmed', true],
				['is left unconfirmed', false],
				['fails', new Error('MongoDB is down')]
			])('stores the next message once the previous one %s', async (_, outcome) => {
				const { connection } = await connectionOf();
				const settle = heldStore();

				await sendTwice(connection, () => settle(outcome));
				await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, {
					messageId: SECOND_ID,
					text: 'second'
				});

				expect(chatMessageStore.store).toHaveBeenCalledTimes(2);
				expect(chatMessageStore.store).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), {
					messageId: SECOND_ID,
					text: 'second'
				});
			});

			it('does not take the slot for a message it ignores', async () => {
				const { connection, sent } = await connectionOf();

				await handler.onMessage(connection, 'chat.other', { messageId: MESSAGE_ID, text: 'hello' });
				await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, { messageId: 1, text: 'hello' });
				await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, {
					messageId: MESSAGE_ID,
					text: 'hello'
				});

				expect(sent).toEqual([{ type: MeetChatSaveMessageType.SAVED, data: { messageId: MESSAGE_ID } }]);
			});

			it('keeps the slot of one connection apart from the slot of another', async () => {
				const [first, second] = [await connectionOf(), await connectionOf()];
				const settle = heldStore();

				const pending = handler.onMessage(first.connection, MeetChatSaveMessageType.SAVE, {
					messageId: MESSAGE_ID,
					text: 'first'
				});
				await handler.onMessage(second.connection, MeetChatSaveMessageType.SAVE, {
					messageId: SECOND_ID,
					text: 'second'
				});
				settle(true);
				await pending;

				expect(chatMessageStore.store).toHaveBeenCalledTimes(2);
			});
		});

		it.each([
			['another type', 'chat.other', { messageId: MESSAGE_ID, text: 'hello' }],
			['no data', MeetChatSaveMessageType.SAVE, undefined],
			['null data', MeetChatSaveMessageType.SAVE, null],
			['a message id that is not a string', MeetChatSaveMessageType.SAVE, { messageId: 1, text: 'hello' }],
			['a text that is not a string', MeetChatSaveMessageType.SAVE, { messageId: MESSAGE_ID, text: 5 }]
		])('ignores a message with %s', async (_, type, data) => {
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, type, data);

			expect(chatMessageStore.store).not.toHaveBeenCalled();
			expect(sent).toEqual([]);
		});
	});

	describe('changes to a stored message', () => {
		const react = { changeId: 'change-1', messageId: MESSAGE_ID, sender: 'bob', reaction: MeetReaction.THUMBS_UP };
		const edit = { changeId: 'change-2', messageId: MESSAGE_ID, text: 'edited' };
		const deletion = { changeId: 'change-4', messageId: MESSAGE_ID, sender: 'bob' };

		it('stores a deletion as the participant the server authenticated, and confirms it with its change id', async () => {
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, MeetChatSaveMessageType.DELETE, deletion);

			expect(chatChangeStore.delete).toHaveBeenCalledWith(
				connection.context.meeting,
				connection.context.participant,
				{ messageId: MESSAGE_ID, sender: 'bob' }
			);
			expect(sent).toEqual([{ type: MeetChatSaveMessageType.SAVED, data: { changeId: 'change-4' } }]);
		});

		it('stores an edit as the participant the server authenticated, and confirms it with its change id', async () => {
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, MeetChatSaveMessageType.EDIT, edit);

			expect(chatChangeStore.edit).toHaveBeenCalledWith(
				connection.context.meeting,
				connection.context.participant,
				{ messageId: MESSAGE_ID, text: 'edited' }
			);
			expect(sent).toEqual([{ type: MeetChatSaveMessageType.SAVED, data: { changeId: 'change-2' } }]);
		});

		it('hands the date of an edit and of a deletion to the store as the client sent it', async () => {
			const { connection } = await connectionOf();

			await handler.onMessage(connection, MeetChatSaveMessageType.EDIT, { ...edit, editDate: 9400 });
			await handler.onMessage(connection, MeetChatSaveMessageType.DELETE, { ...deletion, deleteDate: 9700 });

			expect(chatChangeStore.edit).toHaveBeenCalledWith(
				connection.context.meeting,
				connection.context.participant,
				{ messageId: MESSAGE_ID, text: 'edited', editDate: 9400 }
			);
			expect(chatChangeStore.delete).toHaveBeenCalledWith(
				connection.context.meeting,
				connection.context.participant,
				{ messageId: MESSAGE_ID, sender: 'bob', deleteDate: 9700 }
			);
		});

		it('hands the mentions of an edit to the store as the client sent them', async () => {
			const { connection } = await connectionOf();
			const mentions = [{ type: 'meeting' }];

			await handler.onMessage(connection, MeetChatSaveMessageType.EDIT, { ...edit, mentions });

			expect(chatChangeStore.edit).toHaveBeenCalledWith(
				connection.context.meeting,
				connection.context.participant,
				{
					messageId: MESSAGE_ID,
					text: 'edited',
					mentions
				}
			);
		});

		it('stores a reaction change as the participant the server authenticated, and confirms it with its change id', async () => {
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, MeetChatSaveMessageType.REACT, react);

			expect(chatChangeStore.react).toHaveBeenCalledWith(
				connection.context.meeting,
				connection.context.participant,
				{ messageId: MESSAGE_ID, sender: 'bob', reaction: MeetReaction.THUMBS_UP, remove: undefined }
			);
			expect(sent).toEqual([{ type: MeetChatSaveMessageType.SAVED, data: { changeId: 'change-1' } }]);
		});

		it.each([
			['edit', MeetChatSaveMessageType.EDIT, edit],
			['reaction change', MeetChatSaveMessageType.REACT, react]
		])('answers a %s whose message is not stored with its change id', async (_, type, data) => {
			chatChangeStore.edit.mockResolvedValue('missing');
			chatChangeStore.react.mockResolvedValue('missing');
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, type, data);

			expect(sent).toEqual([{ type: MeetChatSaveMessageType.MISSING, data: { changeId: data.changeId } }]);
		});

		it.each([
			['edit', MeetChatSaveMessageType.EDIT, edit],
			['reaction change', MeetChatSaveMessageType.REACT, react]
		])('answers nothing to a %s that failed to be stored', async (_, type, data) => {
			chatChangeStore.edit.mockResolvedValue('failed');
			chatChangeStore.react.mockResolvedValue('failed');
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, type, data);

			expect(sent).toEqual([]);
		});

		it.each([
			['an edit', MeetChatSaveMessageType.EDIT, { messageId: MESSAGE_ID, text: 'edited' }],
			['an edit with a change id that is not a string', MeetChatSaveMessageType.EDIT, { ...edit, changeId: 1 }],
			['a reaction change', MeetChatSaveMessageType.REACT, { ...react, changeId: undefined }]
		])('ignores %s without a change id', async (_, type, data) => {
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, type, data);

			expect(chatChangeStore.edit).not.toHaveBeenCalled();
			expect(chatChangeStore.react).not.toHaveBeenCalled();
			expect(sent).toEqual([]);
		});

		it('hands the chat a message and each change name to the store as the client sent it', async () => {
			const { connection } = await connectionOf();
			const channel = 'moderators';

			await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, {
				messageId: MESSAGE_ID,
				channel,
				text: 'hi'
			});
			await handler.onMessage(connection, MeetChatSaveMessageType.REACT, { ...react, channel });
			await handler.onMessage(connection, MeetChatSaveMessageType.EDIT, { ...edit, channel: 'speakers' });
			await handler.onMessage(connection, MeetChatSaveMessageType.DELETE, { ...deletion, channel });

			const { meeting, participant } = connection.context;
			expect(chatMessageStore.store).toHaveBeenCalledWith(meeting, participant, {
				messageId: MESSAGE_ID,
				channel,
				text: 'hi'
			});
			expect(chatChangeStore.react).toHaveBeenCalledWith(
				meeting,
				participant,
				expect.objectContaining({ channel })
			);
			expect(chatChangeStore.edit).toHaveBeenCalledWith(
				meeting,
				participant,
				expect.objectContaining({ channel: 'speakers' })
			);
			expect(chatChangeStore.delete).toHaveBeenCalledWith(
				meeting,
				participant,
				expect.objectContaining({ channel })
			);
		});

		it('ignores a frame of a type it does not know even when it carries a change id', async () => {
			const { connection, sent } = await connectionOf();

			await handler.onMessage(connection, 'chat.bogus', deletion);

			expect(chatChangeStore.react).not.toHaveBeenCalled();
			expect(chatChangeStore.edit).not.toHaveBeenCalled();
			expect(chatChangeStore.delete).not.toHaveBeenCalled();
			expect(sent).toEqual([]);
		});

		it('ignores an edit that arrives while the previous change is being stored, and confirms the first', async () => {
			let settle: (outcome: 'confirmed') => void = () => {};
			chatChangeStore.edit.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
			const { connection, sent } = await connectionOf();

			const first = handler.onMessage(connection, MeetChatSaveMessageType.EDIT, edit);
			await handler.onMessage(connection, MeetChatSaveMessageType.EDIT, { ...edit, changeId: 'change-3' });
			settle('confirmed');
			await first;

			expect(chatChangeStore.edit).toHaveBeenCalledTimes(1);
			expect(sent).toEqual([{ type: MeetChatSaveMessageType.SAVED, data: { changeId: 'change-2' } }]);
		});
	});

	describe('saving limit', () => {
		const SECOND_ID = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
		const withBurst = (burst: number) =>
			setInternalConfig({ CHAT_SAVE_BURST: burst, CHAT_SAVE_RATE_PER_SECOND: 0.000001 });
		const save = (connection: WebSocketConnection<ChatSaveContext>, messageId = MESSAGE_ID) =>
			handler.onMessage(connection, MeetChatSaveMessageType.SAVE, { messageId, text: 'hello' });

		it('neither stores nor confirms a message over the limit, and warns once for the connection', async () => {
			withBurst(2);
			const { connection, sent } = await connectionOf();

			for (const id of ['1', '2', '3', '4', '5']) await save(connection, id);

			expect(chatMessageStore.store.mock.calls.map(([, , message]) => message)).toEqual([
				{ messageId: '1', text: 'hello' },
				{ messageId: '2', text: 'hello' }
			]);
			expect(sent.map(({ data }) => data)).toEqual([{ messageId: '1' }, { messageId: '2' }]);
			expect(logger.warn).toHaveBeenCalledTimes(1);
			expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("'alice'"));
		});

		it('counts a message sent again, one confirmed and one ignored while another is stored', async () => {
			withBurst(2);
			const { connection } = await connectionOf();

			await save(connection);
			await save(connection);
			await save(connection);

			expect(chatMessageStore.store).toHaveBeenCalledTimes(2);
		});

		it('counts a participant by identity, so that another connection of theirs refills nothing', async () => {
			withBurst(2);
			const [first, second] = [await connectionOf(), await connectionOf()];

			await save(first.connection);
			await save(first.connection, SECOND_ID);
			await save(second.connection, '3');

			expect(chatMessageStore.store).toHaveBeenCalledTimes(2);
			expect(second.sent).toEqual([]);
		});

		it('asks the limiter before anything else, so that a malformed message spends a token too', async () => {
			withBurst(1);
			const { connection } = await connectionOf();

			await handler.onMessage(connection, MeetChatSaveMessageType.SAVE, undefined);
			await save(connection);

			expect(chatMessageStore.store).not.toHaveBeenCalled();
		});

		it('spends the same tokens on a reaction change as on a message, and neither stores nor confirms one over the limit', async () => {
			withBurst(1);
			const { connection, sent } = await connectionOf();

			await save(connection);
			await handler.onMessage(connection, MeetChatSaveMessageType.REACT, {
				changeId: 'change-1',
				messageId: MESSAGE_ID,
				sender: 'bob',
				reaction: MeetReaction.THUMBS_UP,
				remove: false
			});

			expect(chatChangeStore.react).not.toHaveBeenCalled();
			expect(sent.map(({ data }) => data)).toEqual([{ messageId: MESSAGE_ID }]);
		});

		it('spends the same tokens on an edit, and neither stores nor confirms one over the limit', async () => {
			withBurst(1);
			const { connection, sent } = await connectionOf();

			await save(connection);
			await handler.onMessage(connection, MeetChatSaveMessageType.EDIT, {
				changeId: 'change-1',
				messageId: MESSAGE_ID,
				text: 'edited'
			});

			expect(chatChangeStore.edit).not.toHaveBeenCalled();
			expect(sent.map(({ data }) => data)).toEqual([{ messageId: MESSAGE_ID }]);
		});

		it('spends the same tokens on a deletion, and neither stores nor confirms one over the limit', async () => {
			withBurst(1);
			const { connection, sent } = await connectionOf();

			await save(connection);
			await handler.onMessage(connection, MeetChatSaveMessageType.DELETE, {
				changeId: 'change-1',
				messageId: MESSAGE_ID,
				sender: 'bob'
			});

			expect(chatChangeStore.delete).not.toHaveBeenCalled();
			expect(sent.map(({ data }) => data)).toEqual([{ messageId: MESSAGE_ID }]);
		});

		it('stores the messages of another participant', async () => {
			withBurst(1);
			const mallory = await connectionOf();
			await save(mallory.connection);
			await save(mallory.connection, SECOND_ID);
			tokenService.verifyRoomMemberToken.mockResolvedValue({ ...verified(), participantIdentity: 'bob' });
			livekitService.findParticipant.mockResolvedValue(livekitParticipant({ identity: 'bob', name: 'Bob' }));
			const bob = await connectionOf();

			await save(bob.connection, '3');

			expect(chatMessageStore.store).toHaveBeenCalledTimes(2);
			expect(bob.sent).toEqual([{ type: MeetChatSaveMessageType.SAVED, data: { messageId: '3' } }]);
		});
	});

	describe('onRecheck', () => {
		it('keeps a connection that still passes the check', async () => {
			const { connection } = await connectionOf();

			await handler.onRecheck(connection);

			expect(connection.close).not.toHaveBeenCalled();
		});

		it.each([
			['its token was refused', () => tokenService.verifyRoomMemberToken.mockRejectedValue(errorInvalidToken())],
			['its participant left', () => livekitService.findParticipant.mockResolvedValue(undefined)],
			['its meeting ended', () => livekitService.findRoom.mockResolvedValue(undefined)],
			[
				'its participant is in the next meeting of the room',
				() => livekitService.findRoom.mockResolvedValue(livekitRoom({ sid: 'RM_2' }))
			]
		])('closes the connection as forbidden when %s', async (_, arrange) => {
			const { connection } = await connectionOf();
			arrange();

			await handler.onRecheck(connection);

			expect(connection.close).toHaveBeenCalledWith(MeetWebSocketCloseCode.FORBIDDEN);
		});

		it.each([
			['MongoDB or Redis', () => tokenService.verifyRoomMemberToken.mockRejectedValue(new Error('down'))],
			['LiveKit', () => livekitService.findRoom.mockRejectedValue(internalError('x'))]
		])('keeps the connection open, and logs it, when %s does not answer', async (_, arrange) => {
			const { connection } = await connectionOf();
			arrange();

			await handler.onRecheck(connection);

			expect(connection.close).not.toHaveBeenCalled();
			expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(`'${ROOM_ID}'`), expect.any(Error));
		});

		it('gives up a check that does not settle after the time of a credential, and keeps the connection open', async () => {
			const { connection } = await connectionOf();
			tokenService.verifyRoomMemberToken.mockReturnValue(new Promise(() => {}));
			jest.useFakeTimers();

			const checking = handler.onRecheck(connection);
			await jest.advanceTimersByTimeAsync(ms(INTERNAL_CONFIG.WEBSOCKET_CREDENTIAL_TIMEOUT));
			await checking;

			expect(connection.close).not.toHaveBeenCalled();
			expect(logger.warn).toHaveBeenCalled();
		});

		it('starts no second check at the same time on a connection whose check is still running', async () => {
			const { connection } = await connectionOf();
			tokenService.verifyRoomMemberToken.mockClear();
			const pending = Promise.withResolvers<unknown>();
			tokenService.verifyRoomMemberToken.mockReturnValue(pending.promise);

			const first = handler.onRecheck(connection);
			await handler.onRecheck(connection);
			await handler.onRecheck(connection);

			expect(tokenService.verifyRoomMemberToken).toHaveBeenCalledTimes(1);

			pending.resolve(verified());
			await first;

			expect(tokenService.verifyRoomMemberToken).toHaveBeenCalledTimes(2);

			await handler.onRecheck(connection);
			expect(tokenService.verifyRoomMemberToken).toHaveBeenCalledTimes(3);
		});

		it('checks once more, when the running check ends, for a check asked for meanwhile, so that a revocation is not missed', async () => {
			const { connection } = await connectionOf();
			tokenService.verifyRoomMemberToken.mockClear();
			const pending = Promise.withResolvers<unknown>();
			tokenService.verifyRoomMemberToken.mockReturnValueOnce(pending.promise);

			const first = handler.onRecheck(connection);
			tokenService.verifyRoomMemberToken.mockRejectedValue(errorInvalidToken());
			await handler.onRecheck(connection);
			await handler.onRecheck(connection);
			pending.resolve(verified());
			await first;

			expect(tokenService.verifyRoomMemberToken).toHaveBeenCalledTimes(2);
			expect(connection.close).toHaveBeenCalledWith(MeetWebSocketCloseCode.FORBIDDEN);
		});
	});

	describe('onPong', () => {
		it('checks the connection again once the interval has passed, and then waits another one', async () => {
			jest.useFakeTimers({ now: 1_000_000 });
			const { connection } = await connectionOf();
			tokenService.verifyRoomMemberToken.mockClear();
			const interval = ms(INTERNAL_CONFIG.CHAT_SAVE_RECHECK_INTERVAL);

			await handler.onPong(connection);
			expect(tokenService.verifyRoomMemberToken).not.toHaveBeenCalled();

			jest.setSystemTime(1_000_000 + interval);
			await handler.onPong(connection);
			await handler.onPong(connection);

			expect(tokenService.verifyRoomMemberToken).toHaveBeenCalledTimes(1);
			expect(connection.context.nextCheckAt).toBeLessThan(1_000_000 + 2 * interval);
			expect(connection.context.nextCheckAt).toBeGreaterThan(1_000_000 + interval);
		});

		it('checks within the interval, whatever the jitter', async () => {
			jest.useFakeTimers({ now: 1_000_000 });
			const interval = ms(INTERNAL_CONFIG.CHAT_SAVE_RECHECK_INTERVAL);

			for (let i = 0; i < 20; i++) {
				const { connection } = await connectionOf();
				expect(connection.context.nextCheckAt).toBeLessThanOrEqual(1_000_000 + interval);
			}
		});
	});
});
