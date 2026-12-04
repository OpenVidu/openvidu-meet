import type { MeetChatMessage, MeetChatSaveRequest } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import type { ChatMessageToSave } from '../repositories/chat-message.repository.js';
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

interface QueuedMessage {
	message: ChatMessageToSave;
	confirm: (confirmed: boolean) => void;
}

/**
 * Stores the chat messages the participants of the meetings that save their chat send, whichever transport
 * brought them (see `MeetChatSaveTransport`): each transport reads the message and confirms it to its sender.
 */
@injectable()
export class ChatMessageStoreService {
	private queue: QueuedMessage[] = [];
	private flushing = false;

	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(WebhookDispatcherService) protected webhookDispatcher: WebhookDispatcherService
	) {}

	/**
	 * Stores the message a participant sent and sends its `chatMessageReceived` webhook when this call stored it.
	 * Messages that arrive while a write is in flight are written together.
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

		return new Promise<boolean>((resolve) => {
			this.queue.push({
				message: { roomId, meetingId, meetingStartDate, messageId, channel: 'all', text, participant },
				confirm: resolve
			});
			void this.flush();
		});
	}

	/**
	 * Writes what is queued, one write at a time: whatever arrives while one is in flight goes in the next,
	 * so a lone message is written at once and a group forms only under load.
	 */
	protected async flush(): Promise<void> {
		if (this.flushing) return;

		this.flushing = true;

		try {
			while (this.queue.length > 0) {
				await this.write(this.queue.splice(0));
			}
		} finally {
			this.flushing = false;
		}
	}

	/**
	 * Writes a group, one message once however many callers sent it, and answers each caller.
	 */
	protected async write(group: QueuedMessage[]): Promise<void> {
		const callers = [
			...Map.groupBy(group, ({ message: { roomId, participant, messageId } }) =>
				JSON.stringify([roomId, participant.identity, messageId])
			).values()
		];
		let inserted: MeetChatMessage[] = [];
		let failedIndexes = new Set<number>();

		try {
			if (callers.length === 1) {
				const stored = await this.chatMessageRepository.save(callers[0][0].message);
				inserted = stored ? [stored] : [];
			} else {
				({ inserted, failedIndexes } = await this.chatMessageRepository.saveMany(
					callers.map(([{ message }]) => message)
				));
			}
		} catch {
			failedIndexes = new Set(callers.keys());
		}

		inserted.forEach((message) => this.webhookDispatcher.sendChatMessageReceivedWebhook(message));
		callers.forEach((sameMessage, index) =>
			sameMessage.forEach(({ confirm }) => confirm(!failedIndexes.has(index)))
		);
	}
}
