import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { MeetParticipantType, MeetReaction } from '@openvidu-meet/typings';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import { MeetRoomMemberHelper } from '../../../src/helpers/room-member.helper.js';
import { ChatAccessService } from '../../../src/services/chat-access.service.js';
import { ChatChangeStoreService } from '../../../src/services/chat-change-store.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const meeting = { roomId: 'room-1', meetingId: 'RM_meeting-1', meetingStartDate: 5000 };
const bob = { participantIdentity: 'bob', participantName: 'Bob', type: MeetParticipantType.USER };
const change = { messageId: 'id-1', sender: 'alice', reaction: MeetReaction.THUMBS_UP, remove: false };
const key = { roomId: 'room-1', sender: 'alice', messageId: 'id-1', channel: 'all' };
const message = {
	roomId: 'room-1',
	meetingId: 'RM_earlier',
	messageId: 'id-1',
	channel: 'all',
	reactions: [{ reaction: 'thumbs_up', participants: [{ participantIdentity: 'bob', participantName: 'Bob' }] }]
} as MeetChatMessage;

const alice = { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER };
const edit = { messageId: 'id-1', text: 'see you at 6' };
const edited = { ...message, text: 'see you at 6', editDate: 9500 } as MeetChatMessage;
const deletion = { messageId: 'id-1', sender: 'alice' };
const deleted = { ...message, text: '', deleteDate: 9800, deletedBy: alice } as MeetChatMessage;

/** A participant as LiveKit lists them, with the permissions their metadata carries. */
const livekitParticipant = (permissions: object, badge = 'moderator') => ({
	identity: 'bob',
	metadata: JSON.stringify({
		iat: 1,
		roomId: 'room-1',
		badge,
		permissions: { ...MeetRoomMemberHelper.allPermissions(), ...permissions }
	})
});

describe('ChatChangeStoreService', () => {
	let chatMessageRepository: {
		updateReaction: jest.Mock<(...args: unknown[]) => Promise<MeetChatMessage | undefined>>;
		updateContent: jest.Mock<(...args: unknown[]) => Promise<MeetChatMessage | undefined>>;
		markDeleted: jest.Mock<(...args: unknown[]) => Promise<MeetChatMessage | undefined>>;
		messageExists: jest.Mock<(key: unknown) => Promise<boolean>>;
	};
	let webhookDispatcher: {
		sendChatMessageReactionsChangedWebhook: jest.Mock<(message: MeetChatMessage) => void>;
		sendChatMessageUpdatedWebhook: jest.Mock<(message: MeetChatMessage) => void>;
		sendChatMessageDeletedWebhook: jest.Mock<(message: MeetChatMessage) => void>;
	};
	let livekitService: { findParticipant: jest.Mock<(...args: unknown[]) => Promise<unknown>> };
	let fileService: {
		markDeletingOfStoredMessage: jest.Mock<(key: unknown) => Promise<unknown[]>>;
		removeFiles: jest.Mock<(files: unknown[]) => Promise<void>>;
	};
	let service: ChatChangeStoreService;

	beforeEach(() => {
		jest.clearAllMocks();
		chatMessageRepository = {
			updateReaction: jest.fn(async () => message),
			updateContent: jest.fn(async () => edited),
			markDeleted: jest.fn(async () => deleted),
			messageExists: jest.fn(async () => true)
		};
		webhookDispatcher = {
			sendChatMessageReactionsChangedWebhook: jest.fn(),
			sendChatMessageUpdatedWebhook: jest.fn(),
			sendChatMessageDeletedWebhook: jest.fn()
		};
		livekitService = { findParticipant: jest.fn(async () => livekitParticipant({ chatAdmin: true })) };
		fileService = {
			markDeletingOfStoredMessage: jest.fn(async () => []),
			removeFiles: jest.fn(async () => undefined)
		};
		service = new ChatChangeStoreService(
			logger as unknown as LoggerService,
			chatMessageRepository as never,
			webhookDispatcher as never,
			new ChatAccessService(logger as unknown as LoggerService, livekitService as never),
			fileService as never,
			{} as never,
			{} as never
		);
	});

	it('adds the reaction as the authenticated participant, confirms it and sends the webhook with the message stored', async () => {
		await expect(service.react(meeting, bob, change)).resolves.toBe('confirmed');

		expect(chatMessageRepository.updateReaction).toHaveBeenCalledWith(
			key,
			{ reaction: 'thumbs_up', participantIdentity: 'bob', participantName: 'Bob' },
			false
		);
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).toHaveBeenCalledTimes(1);
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).toHaveBeenCalledWith(message);
	});

	it('removes the reaction when the change says so, and keeps no name for a participant who has none', async () => {
		await service.react(meeting, { ...bob, participantName: undefined }, { ...change, remove: true });

		expect(chatMessageRepository.updateReaction).toHaveBeenCalledWith(
			key,
			{ reaction: 'thumbs_up', participantIdentity: 'bob' },
			true
		);
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).toHaveBeenCalledTimes(1);
	});

	it.each([
		['an add sent again', false],
		['a remove sent again', true]
	])('confirms %s without a second webhook', async (_, remove) => {
		chatMessageRepository.updateReaction.mockResolvedValue(undefined);

		await expect(service.react(meeting, bob, { ...change, remove })).resolves.toBe('confirmed');

		expect(chatMessageRepository.messageExists).toHaveBeenCalledWith(key);
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
	});

	it('answers missing for a message that is not stored, a system message included, and sends no webhook', async () => {
		chatMessageRepository.updateReaction.mockResolvedValue(undefined);
		chatMessageRepository.messageExists.mockResolvedValue(false);

		await expect(service.react(meeting, bob, change)).resolves.toBe('missing');
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
	});

	it.each([
		[
			'reaction',
			() => chatMessageRepository.updateReaction,
			() => webhookDispatcher.sendChatMessageReactionsChangedWebhook,
			() => service.react(meeting, bob, change)
		],
		[
			'edit',
			() => chatMessageRepository.updateContent,
			() => webhookDispatcher.sendChatMessageUpdatedWebhook,
			() => service.edit(meeting, alice, edit)
		],
		[
			'deletion',
			() => chatMessageRepository.markDeleted,
			() => webhookDispatcher.sendChatMessageDeletedWebhook,
			() => service.delete(meeting, alice, deletion)
		]
	])(
		'applies a %s to a message that was stored between its update and the read that looks for the message',
		async (_, update, webhook, change) => {
			update().mockResolvedValueOnce(undefined);

			await expect(change()).resolves.toBe('confirmed');

			expect(update()).toHaveBeenCalledTimes(2);
			expect(webhook()).toHaveBeenCalledTimes(1);
		}
	);

	it.each([
		['a reaction that is not one of the eight', { reaction: '👍' }],
		['no reaction', { reaction: undefined }],
		['a message id that is not a string', { messageId: 1 }],
		['a sender that is not a string', { sender: null }]
	])('confirms a change with %s without storing it', async (_, invalid) => {
		await expect(service.react(meeting, bob, { ...change, ...invalid })).resolves.toBe('confirmed');

		expect(chatMessageRepository.updateReaction).not.toHaveBeenCalled();
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
	});

	it.each([
		['write', () => chatMessageRepository.updateReaction.mockRejectedValue(new Error('MongoDB down'))],
		['read', () => chatMessageRepository.messageExists.mockRejectedValue(new Error('MongoDB down'))]
	])('leaves the change unconfirmed, and logs it, when the %s fails', async (kind, arrange) => {
		chatMessageRepository.updateReaction.mockResolvedValue(undefined);
		arrange();

		await expect(service.react(meeting, bob, change)).resolves.toBe('failed');

		expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("'bob'"), expect.any(Error));
		expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
	});

	describe('edit', () => {
		it('replaces the text on the message of the authenticated participant, confirms it and sends the webhook with the message stored', async () => {
			await expect(service.edit(meeting, alice, edit)).resolves.toBe('confirmed');

			expect(chatMessageRepository.updateContent).toHaveBeenCalledWith(key, 'see you at 6', [], undefined);
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).toHaveBeenCalledTimes(1);
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).toHaveBeenCalledWith(edited);
			expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
		});

		it('hands the edit date its author stamped to the repository, which bounds it, and leaves a date that is not an integer to the server', async () => {
			await service.edit(meeting, alice, { ...edit, editDate: 9400 });
			await service.edit(meeting, alice, { ...edit, editDate: '9400' });

			expect(chatMessageRepository.updateContent).toHaveBeenNthCalledWith(1, key, 'see you at 6', [], 9400);
			expect(chatMessageRepository.updateContent).toHaveBeenNthCalledWith(2, key, 'see you at 6', [], undefined);
		});

		describe('mentions', () => {
			const sara = { type: 'participant', participantIdentity: 'sara', participantName: 'Sara Díaz' };
			const editWith = (mentions: unknown) => service.edit(meeting, alice, { ...edit, mentions });

			it('stores the whole list after the edit, the meeting included', async () => {
				const mentions = [{ type: 'all' }, sara];

				await editWith(mentions);

				expect(chatMessageRepository.updateContent).toHaveBeenCalledWith(
					key,
					'see you at 6',
					mentions,
					undefined
				);
			});

			it('stores the well-formed entries only, duplicates collapsed', async () => {
				await editWith([sara, { type: 'participant' }, { ...sara }, null]);

				expect(chatMessageRepository.updateContent).toHaveBeenCalledWith(
					key,
					'see you at 6',
					[sara],
					undefined
				);
			});

			it.each([
				['no mentions', undefined],
				['an empty list', []],
				['a list over 50 entries', Array.from({ length: 51 }, () => ({ type: 'all' }))],
				['mentions that are not a list', 'meeting']
			])('stores none for %s, which removes the ones the message has', async (_, mentions) => {
				await editWith(mentions);

				expect(chatMessageRepository.updateContent).toHaveBeenCalledWith(key, 'see you at 6', [], undefined);
			});

			it('sends the webhook of an edit that only changes the mentions, and none for the same text and mentions sent again', async () => {
				await editWith([sara]);
				expect(webhookDispatcher.sendChatMessageUpdatedWebhook).toHaveBeenCalledTimes(1);

				chatMessageRepository.updateContent.mockResolvedValue(undefined);
				await editWith([sara]);
				expect(webhookDispatcher.sendChatMessageUpdatedWebhook).toHaveBeenCalledTimes(1);
			});
		});

		it('names the message by the participant the server authenticated, never by the request', async () => {
			await service.edit(meeting, bob, { ...edit, sender: 'alice' } as never);

			expect(chatMessageRepository.updateContent).toHaveBeenCalledWith(
				{ ...key, sender: 'bob' },
				'see you at 6',
				[],
				undefined
			);
		});

		it('confirms an edit sent again, or to the text the message has, without a second webhook', async () => {
			chatMessageRepository.updateContent.mockResolvedValue(undefined);

			await expect(service.edit(meeting, alice, edit)).resolves.toBe('confirmed');

			expect(chatMessageRepository.messageExists).toHaveBeenCalledWith(key);
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).not.toHaveBeenCalled();
		});

		it('answers missing for a message that is not stored, another sender included, and sends no webhook', async () => {
			chatMessageRepository.updateContent.mockResolvedValue(undefined);
			chatMessageRepository.messageExists.mockResolvedValue(false);

			await expect(service.edit(meeting, bob, edit)).resolves.toBe('missing');

			expect(chatMessageRepository.messageExists).toHaveBeenCalledWith({ ...key, sender: 'bob' });
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).not.toHaveBeenCalled();
		});

		it('answers missing for a system message, which has no sender identity to match', async () => {
			chatMessageRepository.updateContent.mockResolvedValue(undefined);
			chatMessageRepository.messageExists.mockResolvedValue(false);

			await expect(service.edit(meeting, alice, { messageId: 'system-1', text: 'edited' })).resolves.toBe(
				'missing'
			);
		});

		it.each([
			['a text that is not a string', { text: 5 }],
			['no text', { text: undefined }],
			['a blank text', { text: '   ' }],
			['an empty text', { text: '' }],
			['a text over the limit', { text: 'a'.repeat(INTERNAL_CONFIG.CHAT_MESSAGE_MAX_LENGTH + 1) }],
			['a message id that is not a string', { messageId: 1 }]
		])('confirms an edit with %s without storing it', async (_, invalid) => {
			await expect(service.edit(meeting, alice, { ...edit, ...invalid })).resolves.toBe('confirmed');

			expect(chatMessageRepository.updateContent).not.toHaveBeenCalled();
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).not.toHaveBeenCalled();
		});

		it('stores a text of exactly the limit', async () => {
			const text = 'a'.repeat(INTERNAL_CONFIG.CHAT_MESSAGE_MAX_LENGTH);

			await service.edit(meeting, alice, { ...edit, text });

			expect(chatMessageRepository.updateContent).toHaveBeenCalledWith(key, text, [], undefined);
		});

		it.each([
			['write', () => chatMessageRepository.updateContent.mockRejectedValue(new Error('MongoDB down'))],
			['read', () => chatMessageRepository.messageExists.mockRejectedValue(new Error('MongoDB down'))]
		])('leaves the edit unconfirmed, and logs it, when the %s fails', async (kind, arrange) => {
			chatMessageRepository.updateContent.mockResolvedValue(undefined);
			arrange();

			await expect(service.edit(meeting, alice, edit)).resolves.toBe('failed');

			expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("'alice'"), expect.any(Error));
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).not.toHaveBeenCalled();
		});
	});

	describe('delete', () => {
		it('deletes the message of the authenticated participant as them, confirms it and sends the webhook with the message stored', async () => {
			await expect(service.delete(meeting, alice, deletion)).resolves.toBe('confirmed');

			expect(chatMessageRepository.markDeleted).toHaveBeenCalledWith(key, alice, undefined);
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).toHaveBeenCalledTimes(1);
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).toHaveBeenCalledWith(deleted);
			expect(webhookDispatcher.sendChatMessageReactionsChangedWebhook).not.toHaveBeenCalled();
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).not.toHaveBeenCalled();
			expect(livekitService.findParticipant).not.toHaveBeenCalled();
		});

		it('stops serving the files of the message before it marks the message, and deletes their content after', async () => {
			const files = [{ fileId: 'file-1' }];
			const order: string[] = [];
			fileService.markDeletingOfStoredMessage.mockImplementation(async () => {
				order.push('mark files');
				return files;
			});
			chatMessageRepository.markDeleted.mockImplementation(async () => {
				order.push('mark message');
				return deleted;
			});
			fileService.removeFiles.mockImplementation(async () => {
				order.push('remove files');
			});

			await expect(service.delete(meeting, alice, deletion)).resolves.toBe('confirmed');

			expect(fileService.markDeletingOfStoredMessage).toHaveBeenCalledWith(key);
			expect(fileService.removeFiles).toHaveBeenCalledWith(files);
			expect(order).toEqual(['mark files', 'mark message', 'remove files']);
		});

		it('confirms the deletion without waiting for the content of the files to be deleted', async () => {
			fileService.markDeletingOfStoredMessage.mockResolvedValue([{ fileId: 'file-1' }]);
			fileService.removeFiles.mockReturnValue(new Promise(() => undefined));

			await expect(service.delete(meeting, alice, deletion)).resolves.toBe('confirmed');

			expect(webhookDispatcher.sendChatMessageDeletedWebhook).toHaveBeenCalledTimes(1);
		});

		it('hands the deletion date its author stamped to the repository, which bounds it, and leaves a date that is not an integer to the server', async () => {
			await service.delete(meeting, alice, { ...deletion, deleteDate: 9700 });
			await service.delete(meeting, alice, { ...deletion, deleteDate: 'now' });

			expect(chatMessageRepository.markDeleted).toHaveBeenNthCalledWith(1, key, alice, 9700);
			expect(chatMessageRepository.markDeleted).toHaveBeenNthCalledWith(2, key, alice, undefined);
		});

		it("deletes another participant's message when LiveKit lists the participant holding chatAdmin, recording who deleted it", async () => {
			await expect(service.delete(meeting, bob, deletion)).resolves.toBe('confirmed');

			expect(livekitService.findParticipant).toHaveBeenCalledWith('room-1', 'bob');
			expect(chatMessageRepository.markDeleted).toHaveBeenCalledWith(key, bob, undefined);
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).toHaveBeenCalledTimes(1);
		});

		it('keeps no name for a deleting participant who has none', async () => {
			await service.delete(meeting, { ...bob, participantName: undefined }, deletion);

			expect(chatMessageRepository.markDeleted).toHaveBeenCalledWith(
				key,
				{ participantIdentity: 'bob', type: MeetParticipantType.USER },
				undefined
			);
		});

		it.each([
			['without chatAdmin', livekitParticipant({ chatAdmin: false })],
			['with chatAdmin but without chatWrite', livekitParticipant({ chatAdmin: true, chatWrite: false })],
			['with chatAdmin but without chatRead', livekitParticipant({ chatAdmin: true, chatRead: false })]
		])("confirms another participant's deletion of a participant %s without storing it", async (_, listed) => {
			livekitService.findParticipant.mockResolvedValue(listed);

			await expect(service.delete(meeting, bob, deletion)).resolves.toBe('confirmed');

			expect(chatMessageRepository.markDeleted).not.toHaveBeenCalled();
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).not.toHaveBeenCalled();
		});

		it('reads the permission as LiveKit holds it now: a revoked chatAdmin deletes nothing', async () => {
			await service.delete(meeting, bob, deletion);
			livekitService.findParticipant.mockResolvedValue(livekitParticipant({ chatAdmin: false }));
			await service.delete(meeting, bob, { ...deletion, messageId: 'id-2' });

			expect(chatMessageRepository.markDeleted).toHaveBeenCalledTimes(1);
		});

		it.each([
			["whose metadata is not Meet's", { identity: 'bob', metadata: '' }],
			['who is no longer in the meeting', undefined]
		])("leaves another participant's deletion of a participant %s unconfirmed", async (_, listed) => {
			livekitService.findParticipant.mockResolvedValue(listed);

			await expect(service.delete(meeting, bob, deletion)).resolves.toBe('failed');

			expect(chatMessageRepository.markDeleted).not.toHaveBeenCalled();
		});

		it('leaves the deletion unconfirmed, and logs it, when LiveKit does not answer', async () => {
			livekitService.findParticipant.mockRejectedValue(new Error('LiveKit down'));

			await expect(service.delete(meeting, bob, deletion)).resolves.toBe('failed');

			expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("'bob'"), expect.any(Error));
			expect(chatMessageRepository.markDeleted).not.toHaveBeenCalled();
		});

		it('confirms a deletion sent again, or of a message already deleted, without a second webhook', async () => {
			chatMessageRepository.markDeleted.mockResolvedValue(undefined);

			await expect(service.delete(meeting, alice, deletion)).resolves.toBe('confirmed');

			expect(chatMessageRepository.messageExists).toHaveBeenCalledWith(key);
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).not.toHaveBeenCalled();
		});

		it('answers missing for a message that is not stored, and sends no webhook', async () => {
			chatMessageRepository.markDeleted.mockResolvedValue(undefined);
			chatMessageRepository.messageExists.mockResolvedValue(false);

			await expect(service.delete(meeting, bob, deletion)).resolves.toBe('missing');

			expect(webhookDispatcher.sendChatMessageDeletedWebhook).not.toHaveBeenCalled();
		});

		it.each([
			['a message id that is not a string', { messageId: 1 }],
			['a sender that is not a string', { sender: null }]
		])('confirms a deletion with %s without storing it', async (_, invalid) => {
			await expect(service.delete(meeting, alice, { ...deletion, ...invalid })).resolves.toBe('confirmed');

			expect(chatMessageRepository.markDeleted).not.toHaveBeenCalled();
		});

		it.each([
			['write', () => chatMessageRepository.markDeleted.mockRejectedValue(new Error('MongoDB down'))],
			['read', () => chatMessageRepository.messageExists.mockRejectedValue(new Error('MongoDB down'))]
		])('leaves the deletion unconfirmed, and logs it, when the %s fails', async (kind, arrange) => {
			chatMessageRepository.markDeleted.mockResolvedValue(undefined);
			arrange();

			await expect(service.delete(meeting, alice, deletion)).resolves.toBe('failed');

			expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("'alice'"), expect.any(Error));
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).not.toHaveBeenCalled();
		});
	});

	describe('moderators chat', () => {
		const moderators = { channel: 'moderators' };
		const moderatorsKey = { ...key, channel: 'moderators' };
		const speaker = livekitParticipant({}, 'other');
		const changes = {
			react: () => service.react(meeting, bob, { ...change, ...moderators }),
			edit: () => service.edit(meeting, bob, { ...edit, ...moderators }),
			delete: () => service.delete(meeting, bob, { ...deletion, ...moderators })
		};
		const stores = {
			react: () => chatMessageRepository.updateReaction,
			edit: () => chatMessageRepository.updateContent,
			delete: () => chatMessageRepository.markDeleted
		};
		const webhooks = () => Object.values(webhookDispatcher);

		it.each(['react', 'edit', 'delete'] as const)(
			'names the moderators chat in the %s of a message, so that the other chat cannot match it',
			async (kind) => {
				await expect(changes[kind]()).resolves.toBe('confirmed');

				expect(stores[kind]().mock.calls[0][0]).toMatchObject(
					kind === 'edit' ? { ...moderatorsKey, sender: 'bob' } : moderatorsKey
				);
			}
		);

		it.each(['react', 'edit', 'delete'] as const)(
			'confirms the %s of a participant LiveKit lists as a speaker without storing it',
			async (kind) => {
				livekitService.findParticipant.mockResolvedValue(speaker);

				await expect(changes[kind]()).resolves.toBe('confirmed');

				expect(stores[kind]()).not.toHaveBeenCalled();
				webhooks().forEach((webhook) => expect(webhook).not.toHaveBeenCalled());
			}
		);

		it.each(['react', 'edit', 'delete'] as const)(
			'leaves the %s unconfirmed when LiveKit cannot be read, or does not list the participant',
			async (kind) => {
				livekitService.findParticipant.mockRejectedValueOnce(new Error('LiveKit down'));
				await expect(changes[kind]()).resolves.toBe('failed');

				livekitService.findParticipant.mockResolvedValueOnce(undefined);
				await expect(changes[kind]()).resolves.toBe('failed');

				expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("'bob'"), expect.any(Error));
				expect(stores[kind]()).not.toHaveBeenCalled();
			}
		);

		it.each([
			['a moderator without chatAdmin', livekitParticipant({ chatAdmin: false })],
			['a speaker with chatAdmin', livekitParticipant({ chatAdmin: true }, 'other')],
			['a moderator with chatAdmin', livekitParticipant({ chatAdmin: true })]
		])("reads LiveKit once for the deletion of another participant's message by %s", async (_, listed) => {
			livekitService.findParticipant.mockResolvedValue(listed);

			await changes.delete();

			expect(livekitService.findParticipant).toHaveBeenCalledTimes(1);
		});

		it('answers missing for a message the change names in the wrong chat', async () => {
			chatMessageRepository.updateReaction.mockResolvedValue(undefined);
			chatMessageRepository.messageExists.mockResolvedValue(false);

			await expect(changes.react()).resolves.toBe('missing');

			expect(chatMessageRepository.messageExists).toHaveBeenCalledWith(moderatorsKey);
		});

		it.each(['speakers', 5, null, ''])(
			'confirms a change that names the chat %p without storing it',
			async (channel) => {
				await expect(service.react(meeting, bob, { ...change, channel })).resolves.toBe('confirmed');
				await expect(service.edit(meeting, bob, { ...edit, channel })).resolves.toBe('confirmed');
				await expect(service.delete(meeting, bob, { ...deletion, channel })).resolves.toBe('confirmed');

				Object.values(chatMessageRepository).forEach((call) => expect(call).not.toHaveBeenCalled());
				expect(livekitService.findParticipant).not.toHaveBeenCalled();
			}
		);

		it('asks LiveKit nothing for a reaction or an edit in the chat with everyone', async () => {
			await service.react(meeting, bob, change);
			await service.edit(meeting, bob, edit);

			expect(livekitService.findParticipant).not.toHaveBeenCalled();
		});
	});

	describe('deleteAsSystem', () => {
		const savingRoom = { config: { chat: { enabled: true, persist: true }, e2ee: { enabled: false } } };
		let findMessage: jest.Mock<(ref: unknown) => Promise<MeetChatMessage | undefined>>;
		let sendChatSystemDeleteSignal: jest.Mock<(message: MeetChatMessage) => Promise<void>>;
		let systemService: ChatChangeStoreService;

		beforeEach(() => {
			findMessage = jest.fn(async () => message);
			sendChatSystemDeleteSignal = jest.fn(async () => undefined);
			systemService = new ChatChangeStoreService(
				logger as unknown as LoggerService,
				{ ...chatMessageRepository, findMessage } as never,
				webhookDispatcher as never,
				new ChatAccessService(logger as unknown as LoggerService, livekitService as never),
				fileService as never,
				{ findByRoomId: jest.fn(async () => savingRoom) } as never,
				{ sendChatSystemDeleteSignal } as never
			);
		});

		it('answers 404 without touching the files of a message that is not stored', async () => {
			findMessage.mockResolvedValue(undefined);

			await expect(systemService.deleteAsSystem('room-1', deletion)).rejects.toMatchObject({ statusCode: 404 });
			expect(fileService.markDeletingOfStoredMessage).not.toHaveBeenCalled();
			expect(chatMessageRepository.markDeleted).not.toHaveBeenCalled();
		});

		it('answers a message already deleted as it was, without a second webhook or signal', async () => {
			findMessage.mockResolvedValue(deleted);

			await expect(systemService.deleteAsSystem('room-1', deletion)).resolves.toBe(deleted);
			expect(fileService.markDeletingOfStoredMessage).not.toHaveBeenCalled();
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).not.toHaveBeenCalled();
			expect(sendChatSystemDeleteSignal).not.toHaveBeenCalled();
		});

		it('answers the message as another call deleted it meanwhile, without a webhook or signal', async () => {
			const deletedElsewhere = { ...deleted, deletedBy: { type: 'system' } } as MeetChatMessage;
			chatMessageRepository.markDeleted.mockResolvedValue(undefined);
			findMessage.mockResolvedValueOnce(message).mockResolvedValueOnce(deletedElsewhere);

			await expect(systemService.deleteAsSystem('room-1', deletion)).resolves.toBe(deletedElsewhere);
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).not.toHaveBeenCalled();
			expect(sendChatSystemDeleteSignal).not.toHaveBeenCalled();
		});

		it('deletes a stored message as the system and sends its webhook and signal', async () => {
			await expect(systemService.deleteAsSystem('room-1', deletion)).resolves.toBe(deleted);
			expect(chatMessageRepository.markDeleted).toHaveBeenCalledWith(
				{ roomId: 'room-1', sender: 'alice', messageId: 'id-1' },
				{ type: 'system' },
				undefined
			);
			expect(webhookDispatcher.sendChatMessageDeletedWebhook).toHaveBeenCalledWith(deleted);
			expect(sendChatSystemDeleteSignal).toHaveBeenCalledWith(deleted);
		});
	});

	describe('deleteFileAsSystem', () => {
		const savingRoom = { config: { chat: { enabled: true, persist: true }, e2ee: { enabled: false } } };
		const file = { fileId: 'f-1', name: 'plan.pdf', mimeType: 'application/pdf', size: 10 };
		const deletedFile = { fileId: 'f-1', name: '', mimeType: '', size: 0, deleteDate: 9800 };
		const carrying = { ...message, files: [file] } as MeetChatMessage;
		const withoutIt = { ...message, files: [deletedFile] } as MeetChatMessage;
		const records = [{ fileId: 'f-1' }];
		let calls: string[];
		let findByRoomId: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
		let findMessageByFile: jest.Mock<(...args: unknown[]) => Promise<MeetChatMessage | undefined>>;
		let markFileDeleted: jest.Mock<(...args: unknown[]) => Promise<MeetChatMessage | undefined>>;
		let markDeletingOfStoredFile: jest.Mock<(...args: unknown[]) => Promise<unknown[]>>;
		let sendChatSystemFileDeleteSignal: jest.Mock<(...args: unknown[]) => Promise<void>>;
		let fileDeletion: ChatChangeStoreService;

		beforeEach(() => {
			calls = [];
			findByRoomId = jest.fn(async () => savingRoom);
			findMessageByFile = jest.fn(async () => carrying);
			markDeletingOfStoredFile = jest.fn(async () => {
				calls.push('stop serving');
				return records;
			});
			markFileDeleted = jest.fn(async () => {
				calls.push('store');
				return withoutIt;
			});
			sendChatSystemFileDeleteSignal = jest.fn(async () => undefined);
			fileDeletion = new ChatChangeStoreService(
				logger as unknown as LoggerService,
				{ findMessageByFile, markFileDeleted } as never,
				webhookDispatcher as never,
				new ChatAccessService(logger as unknown as LoggerService, livekitService as never),
				{ ...fileService, markDeletingOfStoredFile } as never,
				{ findByRoomId } as never,
				{ sendChatSystemFileDeleteSignal } as never
			);
		});

		const expectNothingDone = () => {
			expect(markDeletingOfStoredFile).not.toHaveBeenCalled();
			expect(markFileDeleted).not.toHaveBeenCalled();
			expect(fileService.removeFiles).not.toHaveBeenCalled();
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).not.toHaveBeenCalled();
			expect(sendChatSystemFileDeleteSignal).not.toHaveBeenCalled();
		};

		it('stops serving the file before it stores the deletion, then removes it and tells the integrator and the meeting', async () => {
			await expect(fileDeletion.deleteFileAsSystem('room-1', 'f-1')).resolves.toBe(withoutIt);

			expect(calls).toEqual(['stop serving', 'store']);
			expect(fileService.removeFiles).toHaveBeenCalledWith(records);
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).toHaveBeenCalledWith(withoutIt);
			expect(sendChatSystemFileDeleteSignal).toHaveBeenCalledWith(withoutIt, 'f-1');
		});

		it.each([
			['a room that does not exist', () => findByRoomId.mockResolvedValue(null)],
			[
				'a room that does not save its chat',
				() => findByRoomId.mockResolvedValue({ config: { chat: { enabled: true, persist: false } } })
			],
			['a file no stored message carries', () => findMessageByFile.mockResolvedValue(undefined)]
		])('answers 404 for %s without touching the file', async (_, given) => {
			given();

			await expect(fileDeletion.deleteFileAsSystem('room-1', 'f-1')).rejects.toMatchObject({ statusCode: 404 });
			expectNothingDone();
		});

		it('answers the message of a file already deleted as it is, and does nothing else', async () => {
			findMessageByFile.mockResolvedValue(withoutIt);

			await expect(fileDeletion.deleteFileAsSystem('room-1', 'f-1')).resolves.toBe(withoutIt);
			expectNothingDone();
		});

		it('answers the message as another call stored the deletion meanwhile, without a webhook or signal', async () => {
			markFileDeleted.mockResolvedValue(undefined);
			findMessageByFile.mockResolvedValueOnce(carrying).mockResolvedValueOnce(withoutIt);

			await expect(fileDeletion.deleteFileAsSystem('room-1', 'f-1')).resolves.toBe(withoutIt);
			expect(webhookDispatcher.sendChatMessageUpdatedWebhook).not.toHaveBeenCalled();
			expect(sendChatSystemFileDeleteSignal).not.toHaveBeenCalled();
		});

		it('answers 404 when the message was deleted meanwhile', async () => {
			markFileDeleted.mockResolvedValue(undefined);
			findMessageByFile.mockResolvedValueOnce(carrying).mockResolvedValueOnce(undefined);

			await expect(fileDeletion.deleteFileAsSystem('room-1', 'f-1')).rejects.toMatchObject({ statusCode: 404 });
		});

		it('deletes the others when one file fails, and says why it did', async () => {
			findMessageByFile.mockImplementation(async (_, fileId) => (fileId === 'f-1' ? carrying : undefined));
			markDeletingOfStoredFile.mockRejectedValueOnce(new Error('database down'));

			await expect(fileDeletion.bulkDeleteFilesAsSystem('room-1', ['f-1', 'missing'])).resolves.toEqual({
				deleted: [],
				failed: [
					{ fileId: 'f-1', error: "Unexpected error while deleting file 'f-1'" },
					{ fileId: 'missing', error: "File 'missing' does not exist" }
				]
			});
			await expect(fileDeletion.bulkDeleteFilesAsSystem('room-1', ['f-1'])).resolves.toEqual({
				deleted: ['f-1'],
				failed: []
			});
		});
	});
});
