import type {
	MeetBroadcastInfo,
	MeetChatChannel,
	MeetChatMessage,
	MeetChatSystemFileDeletePayload,
	MeetBroadcastUpdatedPayload,
	MeetWaitingParticipantListUpdatedPayload,
	MeetWaitingParticipantStatusChangedSignalPayload,
	MeetParticipantMediaMutedPayload,
	MeetParticipantMuteOptions,
	MeetParticipantPermissionsUpdatedPayload,
	MeetParticipantReactionSentPayload,
	MeetReaction,
	MeetRecordingInfo,
	MeetRecordingUpdatedPayload,
	MeetSignalPayload
} from '@openvidu-meet/typings';
import { MeetSignalType } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { SendDataOptions } from 'livekit-server-sdk';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { WebSocketService } from './websocket.service.js';

const CHAT_SYSTEM_MESSAGE_SIGNALS: Record<MeetChatChannel, MeetSignalType> = {
	all: MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE,
	moderators: MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_MESSAGE
};

const CHAT_SYSTEM_DELETE_SIGNALS: Record<MeetChatChannel, MeetSignalType> = {
	all: MeetSignalType.MEET_CHAT_SYSTEM_DELETE,
	moderators: MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_DELETE
};

const CHAT_SYSTEM_FILE_DELETE_SIGNALS: Record<MeetChatChannel, MeetSignalType> = {
	all: MeetSignalType.MEET_CHAT_SYSTEM_FILE_DELETE,
	moderators: MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_FILE_DELETE
};

/**
 * Service responsible for all communication with the frontend
 * Centralizes all signals and events sent to the frontend
 */
@injectable()
export class FrontendEventService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(WebSocketService) protected webSocketService: WebSocketService
	) {}

	/**
	 * Sends a signal to notify participants about the latest recording state in a room, or one participant who
	 * just joined it.
	 */
	async sendRecordingUpdatedSignal(
		roomId: string,
		recordingInfo: MeetRecordingInfo,
		participantSid?: string
	): Promise<void> {
		this.logger.debug(`Sending recording updated signal for room '${roomId}'`);

		const payload: MeetRecordingUpdatedPayload = {
			roomId,
			recording: recordingInfo,
			timestamp: Date.now()
		};
		const options: SendDataOptions = {
			topic: MeetSignalType.MEET_RECORDING_UPDATED,
			...(participantSid ? { destinationSids: [participantSid] } : {})
		};

		await this.sendSignal(roomId, payload, options, { onlyIfRoomExists: !participantSid });
	}

	/**
	 * Sends a signal to notify participants about the latest live broadcast state in a room, or one
	 * participant who just joined it.
	 */
	async sendBroadcastUpdatedSignal(
		roomId: string,
		broadcastInfo: MeetBroadcastInfo,
		participantSid?: string
	): Promise<void> {
		this.logger.debug(`Sending broadcast updated signal for room '${roomId}'`);

		const payload: MeetBroadcastUpdatedPayload = {
			roomId,
			broadcast: broadcastInfo,
			timestamp: Date.now()
		};
		const options: SendDataOptions = {
			topic: MeetSignalType.MEET_BROADCAST_UPDATED,
			...(participantSid ? { destinationSids: [participantSid] } : {})
		};

		await this.sendSignal(roomId, payload, options);
	}

	/**
	 * Sends a signal to notify a participant that their permissions changed and
	 * they must regenerate their room member token, and has the realtime connections their token opened
	 * checked again.
	 */
	async sendParticipantPermissionsUpdatedSignal(roomId: string, participantIdentity: string): Promise<void> {
		this.webSocketService.recheck(roomId, participantIdentity);
		this.logger.debug(
			`Sending participant permissions updated signal for participant '${participantIdentity}' in room '${roomId}'`
		);

		const signalPayload: MeetParticipantPermissionsUpdatedPayload = {
			roomId,
			participantIdentity,
			timestamp: Date.now()
		};
		const signalOptions: SendDataOptions = {
			topic: MeetSignalType.MEET_PARTICIPANT_PERMISSIONS_UPDATED,
			destinationIdentities: [participantIdentity]
		};

		await this.sendSignal(roomId, signalPayload, signalOptions);
	}

	/**
	 * Sends a signal telling the given participants which of their devices a moderator just turned
	 * off, so their clients can attribute the change and stop reopening a device the moderator closed.
	 *
	 * One signal carries every recipient: they were all told the same thing, and the destinations are
	 * what scopes it to them.
	 */
	async sendParticipantMediaMutedSignal(
		roomId: string,
		participantIdentities: string[],
		media: MeetParticipantMuteOptions
	): Promise<void> {
		this.logger.debug(
			`Sending participant media muted signal to ${participantIdentities.length} participant(s) in room '${roomId}'`
		);

		const signalPayload: MeetParticipantMediaMutedPayload = {
			roomId,
			media,
			timestamp: Date.now()
		};
		const signalOptions: SendDataOptions = {
			topic: MeetSignalType.MEET_PARTICIPANT_MEDIA_MUTED,
			destinationIdentities: participantIdentities
		};

		await this.sendSignal(roomId, signalPayload, signalOptions);
	}

	/**
	 * Sends a participant's reaction to everyone in the meeting, the sender included, whose own client
	 * shows it from this signal like every other one does.
	 */
	async sendParticipantReactionSentSignal(
		roomId: string,
		participantIdentity: string,
		reaction: MeetReaction
	): Promise<void> {
		this.logger.debug(`Sending reaction of participant '${participantIdentity}' in room '${roomId}'`);

		const signalPayload: MeetParticipantReactionSentPayload = {
			roomId,
			participantIdentity,
			reaction,
			timestamp: Date.now()
		};

		await this.sendSignal(roomId, signalPayload, { topic: MeetSignalType.MEET_PARTICIPANT_REACTION_SENT });
	}

	/** Sends a system message to the topic of its chat, which the media server delivers only to its readers. */
	async sendChatSystemMessageSignal(message: MeetChatMessage): Promise<void> {
		await this.sendSignal(message.roomId, message, { topic: CHAT_SYSTEM_MESSAGE_SIGNALS[message.channel] });
	}

	/** Tells the readers of its chat in the meeting in progress that a message was deleted through the REST API. */
	async sendChatSystemDeleteSignal(message: MeetChatMessage): Promise<void> {
		await this.sendSignal(
			message.roomId,
			message,
			{ topic: CHAT_SYSTEM_DELETE_SIGNALS[message.channel] },
			{ onlyIfRoomExists: true }
		);
	}

	/**
	 * Tells the readers of its chat in the meeting in progress that one file of a message was deleted through the REST
	 * API. It names the file alone, so the signals of one message can arrive in any order.
	 */
	async sendChatSystemFileDeleteSignal(
		{ roomId, messageId, sender, channel, files }: MeetChatMessage,
		fileId: string
	): Promise<void> {
		const payload: MeetChatSystemFileDeletePayload = {
			roomId,
			messageId,
			sender,
			channel,
			fileId,
			deleteDate: files!.find((file) => file.fileId === fileId)!.deleteDate!
		};

		await this.sendSignal(
			roomId,
			payload,
			{ topic: CHAT_SYSTEM_FILE_DELETE_SIGNALS[channel] },
			{ onlyIfRoomExists: true }
		);
	}

	/**
	 * Tells the participants who may admit that the waiting list changed. The signal names nobody, and they fetch
	 * the list. A list changes also with no meeting running.
	 */
	async sendWaitingParticipantListUpdatedSignal(roomId: string): Promise<void> {
		const signalPayload: MeetWaitingParticipantListUpdatedPayload = { roomId, timestamp: Date.now() };

		await this.sendSignal(
			roomId,
			signalPayload,
			{ topic: MeetSignalType.MEET_WAITING_PARTICIPANT_LIST_UPDATED },
			{ onlyIfRoomExists: true }
		);
	}

	/**
	 * Tells the participants who may admit how a wait changed. The payload names the participant who waits, and the
	 * media server delivers its topic only to the holders of `waitingParticipantAdmin`.
	 */
	async sendWaitingParticipantStatusChangedSignal(
		signalPayload: MeetWaitingParticipantStatusChangedSignalPayload
	): Promise<void> {
		await this.sendSignal(signalPayload.roomId, signalPayload, {
			topic: MeetSignalType.MEET_WAITING_PARTICIPANT_STATUS_CHANGED
		});
	}

	/**
	 * Sends a signal to the frontend. A signal tells clients about a change the server has already
	 * applied, so a delivery failure is logged and never fails the operation that caused it.
	 *
	 * `onlyIfRoomExists` is for signals that may outlive their meeting: the media server answers data
	 * sent to a room it does not have only after a multi-second timeout.
	 */
	protected async sendSignal(
		roomId: string,
		rawData: MeetSignalPayload,
		options: SendDataOptions,
		{ onlyIfRoomExists = false } = {}
	): Promise<void> {
		this.logger.verbose(`Notifying participants in room ${roomId}: "${options.topic}".`);

		try {
			if (onlyIfRoomExists && !(await this.livekitService.roomExists(roomId))) {
				this.logger.warn(`Skipping signal "${options.topic}" because LiveKit room '${roomId}' does not exist`);
				return;
			}

			await this.livekitService.sendData(roomId, rawData, options);
		} catch (error) {
			this.logger.warn(`Error sending signal "${options.topic}" to room '${roomId}'`, error);
		}
	}
}
