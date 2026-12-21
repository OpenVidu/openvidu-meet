import type { MeetChatChannel, MeetChatMessage, MeetRecordingInfo } from '@openvidu-meet/typings';
import { randomUUID } from 'crypto';
import { inject, injectable } from 'inversify';
import type { Room } from 'livekit-server-sdk';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import { errorChatDisabled, errorNoActiveMeeting, errorRoomNotFound } from '../models/error.model.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { RoomRepository } from '../repositories/room.repository.js';
import { getPublicUrlOrPath } from '../utils/url.utils.js';
import { FrontendEventService } from './frontend-event.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

/**
 * Sends system messages to the chat of a meeting: the ones an integrator posts through the REST API and the notice of
 * a finished recording.
 */
@injectable()
export class ChatSystemMessageService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(RoomRepository) protected roomRepository: RoomRepository,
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
		const room = await this.roomRepository.findByRoomId(roomId, ['config']);

		if (!room) {
			throw errorRoomNotFound(roomId);
		}

		const meeting = await this.findMeetMeeting(roomId);

		if (!meeting) {
			throw errorNoActiveMeeting(roomId);
		}

		if (!room.config.chat.enabled) {
			throw errorChatDisabled(roomId);
		}

		return this.deliver(roomId, meeting, text, channel);
	}

	/**
	 * Sends the notice of a finished recording, with the link to its view page, to the chat with everyone of the
	 * meeting running in its room. Nothing is sent when the room has no meeting of Meet, the meeting running started
	 * after the recording (its own meeting has ended) or its chat is disabled.
	 *
	 * @param recording - The recording that finished
	 * @throws When the media server cannot be asked or a saving meeting cannot store it
	 */
	async announceRecording({ roomId, recordingId, startDate }: MeetRecordingInfo): Promise<void> {
		const room = await this.roomRepository.findByRoomId(roomId, ['config']);

		if (!room?.config.chat.enabled) return;

		const meeting = await this.findMeetMeeting(roomId);

		if (!meeting || (startDate !== undefined && startDate < this.meetingStartOf(meeting))) return;

		await this.deliver(
			roomId,
			meeting,
			`Recording finished: ${getPublicUrlOrPath(`/recording/${recordingId}`)}`,
			'all'
		);
	}

	protected meetingStartOf(meeting: Room): number {
		return (
			MeetRoomHelper.extractMeetingStartDateFromMetadata(meeting.metadata) ?? Number(meeting.creationTime) * 1000
		);
	}

	protected async findMeetMeeting(roomId: string): Promise<Room | undefined> {
		const meeting = await this.livekitService.findRoomOrUnavailable(roomId);
		return meeting && MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet(meeting.metadata) ? meeting : undefined;
	}

	/**
	 * Stores the message, before it is delivered, when the meeting saves its chat, sending its webhook then, and sends
	 * it once to the topic of its chat.
	 */
	protected async deliver(
		roomId: string,
		meeting: Room,
		text: string,
		channel: MeetChatChannel
	): Promise<MeetChatMessage> {
		const message: Omit<MeetChatMessage, 'sendDate'> = {
			messageId: randomUUID(),
			roomId,
			meetingId: meeting.sid,
			meetingStartDate: this.meetingStartOf(meeting),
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
