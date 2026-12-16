import type { MeetChatChannel, MeetChatMessage } from '@openvidu-meet/typings';
import { randomUUID } from 'crypto';
import { inject, injectable } from 'inversify';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import { errorChatDisabled, errorNoActiveMeeting } from '../models/error.model.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { FrontendEventService } from './frontend-event.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { RoomService } from './room.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

/**
 * Sends the system messages an integrator posts to the chat of a meeting through the REST API.
 */
@injectable()
export class ChatSystemMessageService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(RoomService) protected roomService: RoomService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(FrontendEventService) protected frontendEventService: FrontendEventService,
		@inject(WebhookDispatcherService) protected webhookDispatcher: WebhookDispatcherService
	) {}

	/**
	 * Sends a new system message to the meeting of a room. The message is stored, before it is delivered, when the
	 * meeting saves its chat, and its webhook is sent then. It is sent once to the topic of its chat, which the media
	 * server delivers to the participants who read it, also when there are none.
	 *
	 * @param roomId - The ID of the room
	 * @param text - The text of the message, already trimmed and validated
	 * @param channel - The chat the message goes to
	 * @returns The message as the integrator receives it
	 * @throws A 404 error when the room does not exist or has no meeting of Meet running, a 409 when its chat is
	 * disabled, a 503 when the media server refuses the connection and a 500 when a saving meeting cannot store it
	 */
	async send(roomId: string, text: string, channel: MeetChatChannel = 'all'): Promise<MeetChatMessage> {
		const { config } = await this.roomService.getMeetRoom(roomId, ['config']);
		const meeting = await this.livekitService.findRoomOrUnavailable(roomId);

		if (!meeting || !MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet(meeting.metadata)) {
			throw errorNoActiveMeeting(roomId);
		}

		if (!config.chat.enabled) {
			throw errorChatDisabled(roomId);
		}

		const message: Omit<MeetChatMessage, 'sendDate'> = {
			messageId: randomUUID(),
			roomId,
			meetingId: meeting.sid,
			meetingStartDate:
				MeetRoomHelper.extractMeetingStartDateFromMetadata(meeting.metadata) ??
				Number(meeting.creationTime) * 1000,
			channel,
			text,
			participant: { type: 'system' }
		};
		const stored = MeetRoomHelper.metadataSavesChat(meeting.metadata)
			? await this.chatMessageRepository.save(message)
			: undefined;
		const sent: MeetChatMessage = stored ?? { ...message, sendDate: Date.now() };

		if (stored) {
			this.webhookDispatcher.sendChatMessageReceivedWebhooks([stored]);
		}

		await this.frontendEventService.sendChatSystemMessageSignal(sent);

		return sent;
	}
}
