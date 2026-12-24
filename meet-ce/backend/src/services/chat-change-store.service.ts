import type { MeetChatFilesBulkDeleteResponse, MeetChatMessage, MeetChatMessageSender } from '@openvidu-meet/typings';
import { MeetReaction } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import {
	errorChatMessageNotFound,
	errorFileNotFound,
	errorRoomNotFound,
	OpenViduMeetError,
	toMeetError
} from '../models/error.model.js';
import type { ChatMessageKey, ChatMessageRef } from '../repositories/chat-message.repository.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { RoomRepository } from '../repositories/room.repository.js';
import { runConcurrently } from '../utils/concurrency.utils.js';
import { ChatAccessService } from './chat-access.service.js';
import { FileService } from './file.service.js';
import { FrontendEventService } from './frontend-event.service.js';
import { validChannel, validDate, validMentions } from './chat-message-store.service.js';
import type { ChatMeeting } from './chat-message-store.service.js';
import { LoggerService } from './logger.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

/** What a client sent as a reaction change, before it is checked. */
export type ChatReactionRequest = { [Field in 'messageId' | 'channel' | 'sender' | 'reaction' | 'remove']?: unknown };

/** What a client sent as an edit, before it is checked. */
export type ChatEditRequest = { [Field in 'messageId' | 'channel' | 'text' | 'mentions' | 'editDate']?: unknown };

/** What a client sent as a deletion, before it is checked. */
export type ChatDeleteRequest = { [Field in 'messageId' | 'channel' | 'sender' | 'deleteDate']?: unknown };

/**
 * What the saving connection tells the client of a change: `confirmed` it no longer has to send it, `missing` the
 * message is not stored yet in the chat the change names, `failed` nothing, so that it sends the change again.
 */
export type ChatChangeOutcome = 'confirmed' | 'missing' | 'failed';

const REACTIONS: readonly unknown[] = Object.values(MeetReaction);

/**
 * Stores the changes to a message already stored, the reactions, edits and deletions the participants of the meetings
 * that save their chat send through their saving connection and the deletions of the integrator, and sends the webhook
 * of each change it stored.
 */
@injectable()
export class ChatChangeStoreService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(WebhookDispatcherService) protected webhookDispatcher: WebhookDispatcherService,
		@inject(ChatAccessService) protected chatAccess: ChatAccessService,
		@inject(FileService) protected fileService: FileService,
		@inject(RoomRepository) protected roomRepository: RoomRepository,
		@inject(FrontendEventService) protected frontendEventService: FrontendEventService
	) {}

	/**
	 * Adds or removes the reaction of a participant on a stored message. A change that would change nothing (a
	 * resend, a repeat) is confirmed without a webhook, and one whose reaction is not one of the meeting's, or whose
	 * chat is unknown or the moderators chat of a participant who may not write there, is confirmed without being
	 * stored. A message that is not stored in the chat the change names, a system one included, is `missing`.
	 *
	 * @param meeting - The meeting the participant is in
	 * @param participant - The reacting participant, as the server authenticated them
	 * @param request - The change, as the client sent it
	 */
	async react(
		{ roomId }: ChatMeeting,
		{ participantIdentity, participantName }: MeetChatMessageSender,
		{ messageId, channel: requestedChannel, sender, reaction, remove }: ChatReactionRequest
	): Promise<ChatChangeOutcome> {
		const channel = validChannel(requestedChannel);

		if (typeof messageId !== 'string' || typeof sender !== 'string' || !REACTIONS.includes(reaction) || !channel) {
			return 'confirmed';
		}

		const key = { roomId, sender, messageId, channel };

		return this.change(
			`a reaction of '${participantIdentity}' to chat message '${messageId}' of room '${roomId}'`,
			participantIdentity!,
			key,
			() =>
				this.chatMessageRepository.updateReaction(
					key,
					{
						reaction: reaction as MeetReaction,
						participantIdentity: participantIdentity!,
						...(participantName && { participantName })
					},
					remove === true
				),
			(message) => this.webhookDispatcher.sendChatMessageReactionsChangedWebhook(message)
		);
	}

	/**
	 * Replaces the text and the mentions of a stored message of the participant, `mentions` being the whole list
	 * after the edit (none when absent or empty; the malformed entries are dropped, and the whole list when it is
	 * over the limit). An edit that would change nothing (a resend, the text and mentions it already has) is
	 * confirmed without a webhook, and one whose text is blank or too long is confirmed without being stored. A
	 * message that is not stored, or is not the participant's, is `missing`: only a message of the authenticated
	 * participant matches.
	 *
	 * @param meeting - The meeting the participant is in
	 * @param participant - The editing participant, as the server authenticated them
	 * @param request - The edit, as the client sent it
	 */
	async edit(
		{ roomId }: ChatMeeting,
		{ participantIdentity }: MeetChatMessageSender,
		{ messageId, channel: requestedChannel, text, mentions, editDate }: ChatEditRequest
	): Promise<ChatChangeOutcome> {
		const channel = validChannel(requestedChannel);

		if (
			typeof messageId !== 'string' ||
			typeof text !== 'string' ||
			!text.trim() ||
			text.length > INTERNAL_CONFIG.CHAT_MESSAGE_MAX_LENGTH ||
			!channel
		) {
			return 'confirmed';
		}

		const key = { roomId, sender: participantIdentity!, messageId, channel };
		const mentioned = validMentions(mentions);

		return this.change(
			`an edit of chat message '${messageId}' of room '${roomId}' by '${participantIdentity}'`,
			participantIdentity!,
			key,
			() => this.chatMessageRepository.updateContent(key, text, mentioned, validDate(editDate)),
			(message) => this.webhookDispatcher.sendChatMessageUpdatedWebhook(message)
		);
	}

	/**
	 * Deletes a stored message of the participant or, while they hold `chatAdmin`, of anyone, in the chat the deletion
	 * names. Who holds it is read from the participant's current metadata in LiveKit, which every replica shares, so
	 * a change of permissions counts at once; a deletion without it is confirmed without being stored. A message
	 * already deleted is confirmed without a webhook, and one that is not stored in that chat, or is a system message,
	 * is `missing`.
	 *
	 * @param meeting - The meeting the participant is in
	 * @param participant - The deleting participant, as the server authenticated them
	 * @param request - The deletion, as the client sent it
	 */
	async delete(
		{ roomId }: ChatMeeting,
		participant: MeetChatMessageSender,
		{ messageId, channel: requestedChannel, sender, deleteDate }: ChatDeleteRequest
	): Promise<ChatChangeOutcome> {
		const channel = validChannel(requestedChannel);

		if (typeof messageId !== 'string' || typeof sender !== 'string' || !channel) return 'confirmed';

		const { participantIdentity, participantName, type } = participant;
		const key = { roomId, sender, messageId, channel };
		const deletedBy = { participantIdentity, ...(participantName && { participantName }), type };

		return this.change(
			`a deletion of chat message '${messageId}' of room '${roomId}' by '${participantIdentity}'`,
			participantIdentity!,
			key,
			() => this.deleteStored(key, deletedBy, validDate(deleteDate)),
			(message) => this.webhookDispatcher.sendChatMessageDeletedWebhook(message),
			sender !== participantIdentity
		);
	}

	/**
	 * Deletes a stored message of a room for the integrator, a system one included, with or without a meeting, and
	 * sends its webhook and the signal of the meeting when this call deleted it.
	 *
	 * @param roomId - The ID of the room
	 * @param message - The message as its id names it
	 * @returns The deleted message, as it was deleted when it already was
	 * @throws A 404 error when the room does not exist or does not save its chat, or the message is not stored
	 */
	async deleteAsSystem(
		roomId: string,
		{ messageId, sender }: Pick<ChatMessageRef, 'messageId' | 'sender'>
	): Promise<MeetChatMessage> {
		await this.requireSavingRoom(roomId, () => errorChatMessageNotFound(roomId, messageId));

		const ref = { roomId, sender, messageId };
		const stored = await this.chatMessageRepository.findMessage(ref);

		if (!stored) {
			throw errorChatMessageNotFound(roomId, messageId);
		}

		if (stored.deleteDate) return stored;

		const deleted = await this.deleteStored(ref, { type: 'system' });

		if (!deleted) {
			return (await this.chatMessageRepository.findMessage(ref)) ?? stored;
		}

		this.webhookDispatcher.sendChatMessageDeletedWebhook(deleted);
		await this.frontendEventService.sendChatSystemDeleteSignal(deleted);
		return deleted;
	}

	/**
	 * Deletes one file of a stored message of a room, with or without a meeting, and sends the webhook and the signal
	 * of the meeting when this call deleted it. The file stops being served before the message is marked.
	 *
	 * @param roomId - The ID of the room
	 * @param fileId - The file to delete
	 * @returns The message that carries the file, as it is when the file was already deleted
	 * @throws A 404 error when the room does not exist or does not save its chat, or no stored message carries the file
	 */
	async deleteFileAsSystem(roomId: string, fileId: string): Promise<MeetChatMessage> {
		await this.requireSavingRoom(roomId, () => errorFileNotFound(fileId));

		const stored = await this.findMessageCarrying(roomId, fileId);

		if (stored.files!.find((file) => file.fileId === fileId)!.deleteDate) return stored;

		const files = await this.fileService.markDeletingOfStoredFile(roomId, fileId);
		const deleted = await this.chatMessageRepository.markFileDeleted(roomId, fileId);

		if (!deleted) return this.findMessageCarrying(roomId, fileId);

		void this.fileService.removeFiles(files);
		this.webhookDispatcher.sendChatMessageUpdatedWebhook(deleted);
		await this.frontendEventService.sendChatSystemFileDeleteSignal(deleted, fileId);
		return deleted;
	}

	/**
	 * {@link deleteFileAsSystem} for each file, keeping the deletions made when others fail.
	 *
	 * @returns The ids of the files deleted and, for each of the others, why it was not
	 */
	async bulkDeleteFilesAsSystem(
		roomId: string,
		fileIds: string[]
	): Promise<Pick<MeetChatFilesBulkDeleteResponse, 'deleted' | 'failed'>> {
		const results = await runConcurrently(fileIds, (fileId) => this.deleteFileAsSystem(roomId, fileId), {
			concurrency: INTERNAL_CONFIG.CONCURRENCY_BULK_DELETE_STORAGE
		});
		const deleted: string[] = [];
		const failed: MeetChatFilesBulkDeleteResponse['failed'] = [];

		results.forEach((result, index) => {
			const fileId = fileIds[index];

			if (result.status === 'fulfilled') {
				deleted.push(fileId);
				return;
			}

			if (!(result.reason instanceof OpenViduMeetError)) {
				this.logger.error(`Error deleting file '${fileId}' of room '${roomId}':`, result.reason);
			}

			failed.push({ fileId, error: toMeetError(result.reason, `deleting file '${fileId}'`).message });
		});

		return { deleted, failed };
	}

	/**
	 * @throws A 404 error when the room does not exist, and `notStored` when it does not save its chat
	 */
	protected async requireSavingRoom(roomId: string, notStored: () => OpenViduMeetError): Promise<void> {
		const room = await this.roomRepository.findByRoomId(roomId, ['config']);

		if (!room) {
			throw errorRoomNotFound(roomId);
		}

		if (!MeetRoomHelper.savesChat(room.config)) {
			throw notStored();
		}
	}

	/**
	 * @throws A 404 error when no stored message of the room carries the file
	 */
	protected async findMessageCarrying(roomId: string, fileId: string): Promise<MeetChatMessage> {
		const message = await this.chatMessageRepository.findMessageByFile(roomId, fileId);

		if (!message) {
			throw errorFileNotFound(fileId);
		}

		return message;
	}

	/**
	 * Empties a stored message and deletes its files, which stop being served before the message is marked.
	 *
	 * @returns The message after the deletion, undefined when it does not exist or was already deleted
	 */
	protected async deleteStored(
		ref: ChatMessageRef,
		deletedBy: MeetChatMessageSender,
		deleteDate?: number
	): Promise<MeetChatMessage | undefined> {
		const files = await this.fileService.markDeletingOfStoredMessage(ref);
		const message = await this.chatMessageRepository.markDeleted(ref, deletedBy, deleteDate);
		void this.fileService.removeFiles(files);
		return message;
	}

	/**
	 * Runs one update, once LiveKit says the participant may write in the chat of the message (and hold `chatAdmin`
	 * when `chatAdmin` is set) and, when it changed the message, sends its webhook; otherwise tells a message that is
	 * not stored from one that already had the change, which the update runs again for, since the message may have
	 * been stored after the first.
	 */
	protected async change(
		description: string,
		participantIdentity: string,
		key: ChatMessageKey,
		update: () => Promise<MeetChatMessage | undefined>,
		notify: (message: MeetChatMessage) => void,
		chatAdmin = false
	): Promise<ChatChangeOutcome> {
		const verdict = await this.chatAccess.canWrite(key.roomId, participantIdentity, key.channel, { chatAdmin });

		if (verdict !== 'allowed') return verdict === 'refused' ? 'confirmed' : 'failed';

		try {
			let message = await update();

			if (!message) {
				if (!(await this.chatMessageRepository.messageExists(key))) return 'missing';

				message = await update();
			}

			if (message) notify(message);

			return 'confirmed';
		} catch (error) {
			this.logger.error(`Error storing ${description}:`, error);
			return 'failed';
		}
	}
}
