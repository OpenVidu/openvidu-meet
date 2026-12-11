import type { MeetChatMessageParticipant } from '@openvidu-meet/typings';
import { MeetReaction } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import type { ChatMeeting } from './chat-message-store.service.js';
import { LoggerService } from './logger.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

/** What a client sent as a reaction change, before it is checked. */
export type ChatReactionRequest = { [Field in 'messageId' | 'sender' | 'reaction' | 'remove']?: unknown };

/**
 * What the saving connection tells the client of a change: `confirmed` it no longer has to send it, `missing` the
 * message is not stored yet, `failed` nothing, so that it sends the change again.
 */
export type ChatReactionOutcome = 'confirmed' | 'missing' | 'failed';

const REACTIONS: readonly unknown[] = Object.values(MeetReaction);

/**
 * Stores the reactions the participants of the meetings that save their chat send through their saving
 * connection, on the message each names, and sends the `chatMessageReactionsChanged` webhook of each change it
 * stored.
 */
@injectable()
export class ChatReactionStoreService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(WebhookDispatcherService) protected webhookDispatcher: WebhookDispatcherService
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
	async apply(
		{ roomId }: ChatMeeting,
		{ participantIdentity, participantName }: MeetChatMessageParticipant,
		{ messageId, sender, reaction, remove }: ChatReactionRequest
	): Promise<ChatReactionOutcome> {
		if (typeof messageId !== 'string' || typeof sender !== 'string' || !REACTIONS.includes(reaction)) {
			return 'confirmed';
		}

		const key = { roomId, sender, messageId };

		try {
			const message = await this.chatMessageRepository.updateReaction(
				key,
				{
					reaction: reaction as MeetReaction,
					participantIdentity: participantIdentity!,
					...(participantName && { participantName })
				},
				remove === true
			);

			if (message) {
				this.webhookDispatcher.sendChatMessageReactionsChangedWebhook(message);
				return 'confirmed';
			}

			return (await this.chatMessageRepository.messageExists(key)) ? 'confirmed' : 'missing';
		} catch (error) {
			this.logger.error(
				`Error storing a reaction of '${participantIdentity}' to chat message '${messageId}' of room '${roomId}':`,
				error
			);
			return 'failed';
		}
	}
}
