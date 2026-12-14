import type { MeetChatMessage, MeetChatMessageParticipant } from '@openvidu-meet/typings';
import { MeetReaction } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
import type { ChatMessageKey } from '../repositories/chat-message.repository.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { validDate, validMentions } from './chat-message-store.service.js';
import type { ChatMeeting } from './chat-message-store.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

/** What a client sent as a reaction change, before it is checked. */
export type ChatReactionRequest = { [Field in 'messageId' | 'sender' | 'reaction' | 'remove']?: unknown };

/** What a client sent as an edit, before it is checked. */
export type ChatEditRequest = { [Field in 'messageId' | 'text' | 'mentions' | 'editDate']?: unknown };

/** What a client sent as a deletion, before it is checked. */
export type ChatDeleteRequest = { [Field in 'messageId' | 'sender' | 'deleteDate']?: unknown };

/**
 * What the saving connection tells the client of a change: `confirmed` it no longer has to send it, `missing` the
 * message is not stored yet, `failed` nothing, so that it sends the change again.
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
		@inject(LiveKitService) protected livekitService: LiveKitService
	) {}

	/**
	 * Adds or removes the reaction of a participant on a stored message. A change that would change nothing (a
	 * resend, a repeat) is confirmed without a webhook, and one whose reaction is not one of the meeting's is
	 * confirmed without being stored. A message that is not stored, a system one included, is `missing`.
	 *
	 * @param meeting - The meeting the participant is in
	 * @param participant - The reacting participant, as the server authenticated them
	 * @param request - The change, as the client sent it
	 */
	async react(
		{ roomId }: ChatMeeting,
		{ participantIdentity, participantName }: MeetChatMessageParticipant,
		{ messageId, sender, reaction, remove }: ChatReactionRequest
	): Promise<ChatChangeOutcome> {
		if (typeof messageId !== 'string' || typeof sender !== 'string' || !REACTIONS.includes(reaction)) {
			return 'confirmed';
		}

		const key = { roomId, sender, messageId };

		return this.change(
			`a reaction of '${participantIdentity}' to chat message '${messageId}' of room '${roomId}'`,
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
		{ messageId, text, mentions, editDate }: ChatEditRequest
	): Promise<ChatChangeOutcome> {
		if (
			typeof messageId !== 'string' ||
			typeof text !== 'string' ||
			!text.trim() ||
			text.length > INTERNAL_CONFIG.CHAT_MESSAGE_MAX_LENGTH
		) {
			return 'confirmed';
		}

		const key = { roomId, sender: participantIdentity!, messageId };
		const mentioned = validMentions(mentions);

		return this.change(
			`an edit of chat message '${messageId}' of room '${roomId}' by '${participantIdentity}'`,
			key,
			() => this.chatMessageRepository.updateContent(key, text, mentioned, validDate(editDate)),
			(message) => this.webhookDispatcher.sendChatMessageUpdatedWebhook(message)
		);
	}

	/**
	 * Deletes a stored message of the participant or, while they hold `chatAdmin`, of anyone. Who holds it is read
	 * from the participant's current metadata in LiveKit, which every replica shares, so a change of permissions
	 * counts at once; a deletion without it is confirmed without being stored. A message already deleted is
	 * confirmed without a webhook, and one that is not stored, or is a system message, is `missing`.
	 *
	 * @param meeting - The meeting the participant is in
	 * @param participant - The deleting participant, as the server authenticated them
	 * @param request - The deletion, as the client sent it
	 */
	async delete(
		{ roomId }: ChatMeeting,
		participant: MeetChatMessageParticipant,
		{ messageId, sender, deleteDate }: ChatDeleteRequest
	): Promise<ChatChangeOutcome> {
		if (typeof messageId !== 'string' || typeof sender !== 'string') return 'confirmed';

		const { participantIdentity, participantName, type } = participant;
		const description = `a deletion of chat message '${messageId}' of room '${roomId}' by '${participantIdentity}'`;

		try {
			if (sender !== participantIdentity && !(await this.holdsChatAdmin(roomId, participantIdentity!))) {
				return 'confirmed';
			}
		} catch (error) {
			this.logger.error(`Error checking the permissions for ${description}:`, error);
			return 'failed';
		}

		const key = { roomId, sender, messageId };
		const deletedBy = { participantIdentity, ...(participantName && { participantName }), type };

		return this.change(
			description,
			key,
			() => this.chatMessageRepository.markDeleted(key, deletedBy, validDate(deleteDate)),
			(message) => this.webhookDispatcher.sendChatMessageDeletedWebhook(message)
		);
	}

	/** Whether the participant, as LiveKit lists them now, holds `chatAdmin` with `chatRead` and `chatWrite`. */
	protected async holdsChatAdmin(roomId: string, participantIdentity: string): Promise<boolean> {
		const participant = await this.livekitService.findParticipant(roomId, participantIdentity);
		const permissions = participant && MeetParticipantHelper.parseMeetingMetadata(participant)?.permissions;

		return !!permissions?.chatAdmin && permissions.chatRead && permissions.chatWrite;
	}

	/**
	 * Runs one update and, when it changed the message, sends its webhook; otherwise tells a message that is
	 * not stored from one that already had the change.
	 */
	protected async change(
		description: string,
		key: ChatMessageKey,
		update: () => Promise<MeetChatMessage | undefined>,
		notify: (message: MeetChatMessage) => void
	): Promise<ChatChangeOutcome> {
		try {
			const message = await update();

			if (message) {
				notify(message);
				return 'confirmed';
			}

			return (await this.chatMessageRepository.messageExists(key)) ? 'confirmed' : 'missing';
		} catch (error) {
			this.logger.error(`Error storing ${description}:`, error);
			return 'failed';
		}
	}
}
