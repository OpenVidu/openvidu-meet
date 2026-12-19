import type { MeetChatMessage, MeetChatMessageParticipant } from '@openvidu-meet/typings';
import { MeetReaction } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type { ChatMessageKey } from '../repositories/chat-message.repository.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { ChatAccessService } from './chat-access.service.js';
import { FileService } from './file.service.js';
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
 * Stores the changes the participants of the meetings that save their chat send through their saving connection
 * to a message already stored, the reactions, the edits and the deletions, and sends the webhook of each change it stored.
 */
@injectable()
export class ChatChangeStoreService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(WebhookDispatcherService) protected webhookDispatcher: WebhookDispatcherService,
		@inject(ChatAccessService) protected chatAccess: ChatAccessService,
		@inject(FileService) protected fileService: FileService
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
		{ participantIdentity, participantName }: MeetChatMessageParticipant,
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
		{ participantIdentity }: MeetChatMessageParticipant,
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
		participant: MeetChatMessageParticipant,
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
			async () => {
				const files = await this.fileService.markDeletingOfStoredMessage(key);
				const message = await this.chatMessageRepository.markDeleted(key, deletedBy, validDate(deleteDate));
				void this.fileService.removeFiles(files);
				return message;
			},
			(message) => this.webhookDispatcher.sendChatMessageDeletedWebhook(message),
			sender !== participantIdentity
		);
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
