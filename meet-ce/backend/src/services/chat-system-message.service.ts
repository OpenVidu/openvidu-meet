import type { MeetChatMessage } from '@openvidu-meet/typings';
import { randomUUID } from 'crypto';
import { inject, injectable } from 'inversify';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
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
	 * meeting saves its chat, and its webhook is sent then. It is delivered live to the participants holding
	 * `chatRead`; a failure to list them is logged, as the message is already stored.
	 *
	 * @param roomId - The ID of the room
	 * @param text - The text of the message, already trimmed and validated
	 * @returns The message as the integrator receives it
	 * @throws A 404 error when the room does not exist or has no meeting of Meet running, a 409 when its chat is
	 * disabled, a 503 when the media server refuses the connection and a 500 when a saving meeting cannot store it
	 */
	async send(roomId: string, text: string): Promise<MeetChatMessage> {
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
			channel: 'all',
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

		try {
			await this.deliver(sent);
		} catch (error) {
			if (!stored) throw error;

			this.logger.warn(
				`Could not deliver the stored system message '${sent.messageId}' of room '${roomId}'`,
				error
			);
		}

		return sent;
	}

	protected async deliver(message: MeetChatMessage): Promise<void> {
		const readers = (await this.livekitService.listRoomParticipants(message.roomId))
			.filter((participant) => MeetParticipantHelper.parseMeetingMetadata(participant)?.permissions.chatRead)
			.map(({ identity }) => identity);

		if (readers.length > 0) {
			await this.frontendEventService.sendChatSystemMessageSignal(readers, message);
		}
	}
}
