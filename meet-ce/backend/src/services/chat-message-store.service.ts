import type { MeetChatMessage, MeetChatSaveRequest } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { LoggerService } from './logger.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What every message of a meeting shares. */
export interface ChatMeeting {
	roomId: string;
	meetingId: string;
	meetingStartDate: number;
}

/**
 * Stores the chat messages the participants of the meetings that save their chat send, whichever transport
 * brought them (see `MeetChatSaveTransport`): each transport reads the message and confirms it to its sender.
 */
@injectable()
export class ChatMessageStoreService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(WebhookDispatcherService) protected webhookDispatcher: WebhookDispatcherService
	) {}

	/**
	 * Stores the message a participant sent and sends its `chatMessageReceived` webhook when this call stored it.
	 * A message without a valid message id, or whose write fails, is left unconfirmed, for its sender to send
	 * again. One whose text is refused is confirmed without being stored, so it does not hold the sender's next
	 * ones back.
	 *
	 * @param meeting - The meeting the participant is in
	 * @param participant - The sender, as the server authenticated them
	 * @returns Whether the message has to be confirmed to its sender
	 */
	async store(
		{ roomId, meetingId, meetingStartDate }: ChatMeeting,
		participant: MeetChatMessage['participant'],
		{ messageId, text }: MeetChatSaveRequest
	): Promise<boolean> {
		if (!UUID_PATTERN.test(messageId)) {
			this.logger.debug(
				`Dropped a chat message of '${participant.identity}' in room '${roomId}': not a valid id`
			);
			return false;
		}

		if (!text.trim() || text.length > INTERNAL_CONFIG.CHAT_MESSAGE_MAX_LENGTH) return true;

		let stored: MeetChatMessage | undefined;

		try {
			stored = await this.chatMessageRepository.save({
				roomId,
				meetingId,
				meetingStartDate,
				messageId,
				channel: 'all',
				text,
				participant
			});
		} catch {
			return false;
		}

		if (stored) {
			this.webhookDispatcher.sendChatMessageReceivedWebhook(stored);
		}

		return true;
	}
}
