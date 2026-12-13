import { inject, Service } from '@angular/core';
import {
	EmbeddedCommandName,
	EmbeddedCommandPayloadFor,
	MeetBroadcastStartOptions,
	MeetBroadcastStopOptions,
	MeetChatMessageReplyTo,
	MeetWaitingParticipantDecisionOptions,
	MeetParticipantModerationAction,
	MeetParticipantMuteOptions,
	MeetReaction,
	MeetRoomMemberPermissions
} from '@openvidu-meet/typings';
import {
	BroadcastStateService,
	ChatService,
	isBroadcastRunning,
	LocalMediaService,
	MeetingLiveKitService,
	MeetingPhaseService,
	ScreenShareService
} from '../../meeting/openvidu-components';
import {
	isChatMentionList,
	isChatTextValid,
	MAX_CHAT_MESSAGE_LENGTH,
	normalizeChatText
} from '../../meeting/openvidu-components/models/chat.model';
import { RecordingService as RecordingStateService } from '../../meeting/openvidu-components/services/recording/recording.service';
import { BroadcastService } from '../../meeting/services/broadcast.service';
import { MeetingContextService } from '../../meeting/services/meeting-context.service';
import { MeetingHandService } from '../../meeting/services/meeting-hand.service';
import { MeetingModerationService } from '../../meeting/services/meeting-moderation.service';
import { MeetingReactionsService } from '../../meeting/services/meeting-reactions.service';
import { WaitingParticipantsAdminService } from '../../meeting/waiting-participants/waiting-participants-admin.service';
import { WaitingParticipantService } from '../../meeting/waiting-participants/waiting-participant.service';
import { RecordingService } from '../../recordings/services/recording.service';
import { RoomMemberContextService } from '../../room-members/services/room-member-context.service';
import { LoggerService } from '../../../shared/services/logger.service';

/**
 * Commands that also work while the preview is on, on the device setup screen or the waiting screen.
 * `meetingLeave` also works while waiting; every other command needs an active session.
 */
const PREVIEW_CAPABLE_COMMANDS: ReadonlySet<EmbeddedCommandName> = new Set([
	EmbeddedCommandName.MEDIA_TOGGLE_AUDIO,
	EmbeddedCommandName.MEDIA_TOGGLE_VIDEO
]);

/**
 * Meeting-domain command bridge for the `<openvidu-meet>` webcomponent and the iframe `postMessage`
 * bridge. Both transports call these methods, so every command is accepted or rejected identically
 * through {@link run}.
 */
@Service()
export class EmbeddedCommandService {
	private readonly meetingModerationService = inject(MeetingModerationService);
	private readonly meetingContextService = inject(MeetingContextService);
	private readonly roomMemberContextService = inject(RoomMemberContextService);
	private readonly meetingLiveKitService = inject(MeetingLiveKitService);
	private readonly localMedia = inject(LocalMediaService);
	private readonly screenShare = inject(ScreenShareService);
	private readonly meetingPhase = inject(MeetingPhaseService);
	private readonly recordingService = inject(RecordingService);
	private readonly recordingState = inject(RecordingStateService);
	private readonly handService = inject(MeetingHandService);
	private readonly reactionsService = inject(MeetingReactionsService);
	private readonly chatService = inject(ChatService);
	private readonly broadcastService = inject(BroadcastService);
	private readonly broadcastState = inject(BroadcastStateService);
	private readonly waitingParticipant = inject(WaitingParticipantService);
	private readonly waitingAdmin = inject(WaitingParticipantsAdminService);
	private readonly log = inject(LoggerService).get('EmbeddedCommandService');
	private lastRecordingStart: Promise<void> | undefined;

	async meetingEnd(): Promise<void> {
		await this.run(EmbeddedCommandName.MEETING_END, 'meetingEnd', async () => {
			const roomId = this.meetingContextService.roomId();

			if (!roomId) {
				this.log.w('meetingEnd() called but room id is undefined');
				return;
			}

			await this.meetingModerationService.endMeeting(roomId);
		});
	}

	async meetingLeave(): Promise<void> {
		await this.run(EmbeddedCommandName.MEETING_LEAVE, null, async () => {
			if (this.waitingParticipant.isWaiting()) {
				this.waitingParticipant.leave();
			} else {
				await this.meetingLiveKitService.disconnect();
			}
		});
	}

	async participantKick(participantIdentity: string): Promise<void> {
		await this.run(EmbeddedCommandName.PARTICIPANT_KICK, 'participantKick', async () => {
			const roomId = this.meetingContextService.roomId();

			if (!participantIdentity || !roomId) {
				this.log.w('participantKick() called without a participant identity or room id');
				return;
			}

			await this.meetingModerationService.kickParticipant(roomId, participantIdentity);
		});
	}

	async participantMute(participantIdentity: string, media: MeetParticipantMuteOptions): Promise<void> {
		await this.run(EmbeddedCommandName.PARTICIPANT_MUTE, 'participantMute', async () => {
			const roomId = this.meetingContextService.roomId();

			if (!participantIdentity || !roomId) {
				this.log.w('participantMute() called without a participant identity or room id');
				return;
			}

			await this.meetingModerationService.muteParticipant(roomId, participantIdentity, media);
		});
	}

	async participantMuteAll(media: MeetParticipantMuteOptions): Promise<void> {
		await this.run(EmbeddedCommandName.PARTICIPANT_MUTE_ALL, 'participantMute', async () => {
			const roomId = this.meetingContextService.roomId();

			if (!roomId) {
				this.log.w('participantMuteAll() called but room id is undefined');
				return;
			}

			await this.meetingModerationService.muteAllParticipants(roomId, media);
		});
	}

	async participantUpdateRole(participantIdentity: string, action: MeetParticipantModerationAction): Promise<void> {
		await this.run(EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE, 'participantPromote', async () => {
			const roomId = this.meetingContextService.roomId();

			if (!participantIdentity || !roomId) {
				this.log.w('participantUpdateRole() called without a participant identity or room id');
				return;
			}

			await this.meetingModerationService.changeParticipantRole(roomId, participantIdentity, action);
		});
	}

	async mediaToggleAudio(active?: boolean): Promise<void> {
		await this.run(EmbeddedCommandName.MEDIA_TOGGLE_AUDIO, 'mediaPublishAudio', () =>
			this.localMedia.setMicrophoneEnabled(this.resolveToggle(active, this.localMedia.microphone.enabled()))
		);
	}

	async mediaToggleVideo(active?: boolean): Promise<void> {
		await this.run(EmbeddedCommandName.MEDIA_TOGGLE_VIDEO, 'mediaPublishVideo', () =>
			this.localMedia.setCameraEnabled(this.resolveToggle(active, this.localMedia.camera.enabled()))
		);
	}

	async mediaToggleScreenShare(active?: boolean): Promise<void> {
		await this.run(EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE, 'mediaShareScreen', () =>
			this.screenShare.setEnabled(this.resolveToggle(active, this.screenShare.enabled()))
		);
	}

	async recordingStart(): Promise<void> {
		await this.run(EmbeddedCommandName.RECORDING_START, 'recordingControl', async () => {
			const roomId = this.meetingContextService.roomId();

			if (!roomId) {
				this.log.w('recordingStart() called but room id is undefined');
				return;
			}

			this.lastRecordingStart = this.startRecording(roomId);
			await this.lastRecordingStart;
		});
	}

	async recordingStop(): Promise<void> {
		await this.run(EmbeddedCommandName.RECORDING_STOP, 'recordingControl', async () => {
			// A stop sent right after a start must name the recording that start is creating.
			await this.lastRecordingStart?.catch(() => undefined);
			const recordingId = this.recordingState.recordingStatus().id;

			if (!recordingId) {
				this.log.w('recordingStop() called but no recording is in progress');
				return;
			}

			await this.recordingService.stopRecording(recordingId);
		});
	}

	async participantRaiseHand(): Promise<void> {
		await this.run(EmbeddedCommandName.PARTICIPANT_RAISE_HAND, null, () => this.handService.raise());
	}

	async participantLowerHand(participantIdentity?: string): Promise<void> {
		const permission = this.handService.isOwn(participantIdentity) ? null : 'participantLowerHand';
		await this.run(EmbeddedCommandName.PARTICIPANT_LOWER_HAND, permission, () =>
			this.handService.lower(participantIdentity)
		);
	}

	async participantLowerAllHands(): Promise<void> {
		await this.run(EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS, 'participantLowerHand', () =>
			this.handService.lowerAll()
		);
	}

	async participantSendReaction(reaction: MeetReaction): Promise<void> {
		await this.run(EmbeddedCommandName.PARTICIPANT_SEND_REACTION, 'participantSendReaction', async () => {
			if (!Object.values(MeetReaction).includes(reaction)) {
				this.log.w(`participantSendReaction() called with '${reaction}', which is not a reaction`);
				return;
			}

			this.reactionsService.send(reaction);
		});
	}

	async chatSendMessage(
		message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>['message']
	): Promise<void> {
		await this.run(EmbeddedCommandName.CHAT_SEND_MESSAGE, 'chatWrite', async () => {
			const text = typeof message?.text === 'string' ? message.text.trim() : '';

			if (!text || text.length > MAX_CHAT_MESSAGE_LENGTH) {
				this.log.w(
					`chatSendMessage() called with a text that is blank or over ${MAX_CHAT_MESSAGE_LENGTH} characters`
				);
				return;
			}

			if (!this.chatService.canSend()) {
				this.log.w('chatSendMessage() called but the chat is disabled or the participant cannot read it');
				return;
			}

			let replyTo: MeetChatMessageReplyTo | undefined;

			if (message.replyTo !== undefined) {
				const original = this.shownMessage(message.replyTo?.messageId);

				if (!original || !this.chatService.canReplyTo(original)) {
					this.log.w(
						`chatSendMessage() called with a replyTo of '${message.replyTo?.messageId}', which does not name one message of the chat to reply to`
					);
					return;
				}

				replyTo = { messageId: original.messageId!, participantIdentity: original.identity! };
			}

			if (message.mentions !== undefined && !isChatMentionList(message.mentions)) {
				this.log.w('chatSendMessage() called with malformed mentions');
				return;
			}

			await this.chatService.sendMessage(text, replyTo, message.mentions);
		});
	}

	async chatReactToMessage(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REACT_TO_MESSAGE>
	): Promise<void> {
		await this.run(EmbeddedCommandName.CHAT_REACT_TO_MESSAGE, 'chatWrite', async () => {
			const reaction = options?.reaction;

			if (!Object.values(MeetReaction).includes(reaction)) {
				this.log.w(`chatReactToMessage() called with '${reaction}', which is not a reaction`);
				return;
			}

			if (!this.chatService.canSend()) {
				this.log.w('chatReactToMessage() called but the chat is disabled or the participant cannot read it');
				return;
			}

			const messageId = options.messageId;
			const shown = this.shownMessage(messageId);

			if (!shown || !this.chatService.canReactTo(shown)) {
				this.log.w(
					`chatReactToMessage() called with '${messageId}', which does not name one message of the chat to react to`
				);
				return;
			}

			await this.chatService.react(shown, reaction, options.remove === true);
		});
	}

	async chatEditMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>): Promise<void> {
		await this.run(EmbeddedCommandName.CHAT_EDIT_MESSAGE, 'chatWrite', async () => {
			const text = typeof options?.text === 'string' ? normalizeChatText(options.text) : '';

			if (!isChatTextValid(text)) {
				this.log.w(
					`chatEditMessage() called with a text that is blank or over ${MAX_CHAT_MESSAGE_LENGTH} characters`
				);
				return;
			}

			if (!this.chatService.canSend()) {
				this.log.w('chatEditMessage() called but the chat is disabled or the participant cannot read it');
				return;
			}

			const messageId = options.messageId;
			const own = this.chatService
				.chatMessages()
				.find((message) => message.messageId === messageId && this.chatService.canEdit(message));

			if (!own) {
				this.log.w(
					`chatEditMessage() called with '${messageId}', which does not name a message of the participant`
				);
				return;
			}

			if (options.mentions !== undefined && !isChatMentionList(options.mentions)) {
				this.log.w('chatEditMessage() called with malformed mentions');
				return;
			}

			await this.chatService.edit(own, text, options.mentions);
		});
	}

	async chatDeleteMessage(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>
	): Promise<void> {
		await this.run(EmbeddedCommandName.CHAT_DELETE_MESSAGE, 'chatWrite', async () => {
			if (!this.chatService.canSend()) {
				this.log.w('chatDeleteMessage() called but the chat is disabled or the participant cannot read it');
				return;
			}

			const messageId = options?.messageId;
			const shown = this.shownMessage(messageId);

			if (!shown || shown.system) {
				this.log.w(
					`chatDeleteMessage() called with '${messageId}', which does not name one message of the chat`
				);
				return;
			}

			if (this.chatService.isDeleted(shown)) return;

			if (!this.chatService.canDelete(shown)) {
				this.log.w(`chatDeleteMessage() called with '${messageId}', a message the participant cannot delete`);
				return;
			}

			await this.chatService.delete(shown);
		});
	}

	/** The one message the chat shows with that id, if there is exactly one. */
	private shownMessage(messageId: unknown) {
		const shown = this.chatService.chatMessages().filter((message) => message.messageId === messageId);

		return typeof messageId === 'string' && shown.length === 1 ? shown[0] : undefined;
	}

	private async startRecording(roomId: string): Promise<void> {
		const { recordingId } = await this.recordingService.startRecording(roomId);
		this.recordingState.setRecordingStarting(recordingId);
	}

	async broadcastStart(options: MeetBroadcastStartOptions = {}): Promise<void> {
		await this.run(EmbeddedCommandName.BROADCAST_START, 'broadcastControl', async () => {
			const roomId = this.meetingContextService.roomId();

			if (!roomId) {
				this.log.w('broadcastStart() called but room id is undefined');
				return;
			}

			await this.broadcastService.request({ ...options, action: 'start', roomId });
		});
	}

	async broadcastStop({ broadcastId }: MeetBroadcastStopOptions): Promise<void> {
		await this.run(EmbeddedCommandName.BROADCAST_STOP, 'broadcastControl', async () => {
			const roomId = this.meetingContextService.roomId();

			if (!roomId || !broadcastId) {
				this.log.w('broadcastStop() called without a broadcast id');
				return;
			}

			await this.broadcastService.request({ action: 'stop', roomId, broadcastId });
		});
	}

	async broadcastStopAll(): Promise<void> {
		await this.run(EmbeddedCommandName.BROADCAST_STOP_ALL, 'broadcastControl', async () => {
			const roomId = this.meetingContextService.roomId();
			const running = this.broadcastState.inProgress().filter(({ status }) => isBroadcastRunning(status));

			if (!roomId || (running.length === 0 && !this.broadcastState.isStartPending())) {
				this.log.w('broadcastStopAll() called but no broadcast is running or starting');
				return;
			}

			await this.broadcastService.request({ action: 'stop', roomId });
		});
	}

	async waitingParticipantAdmit({ participantIdentity }: MeetWaitingParticipantDecisionOptions): Promise<void> {
		await this.run(EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT, 'waitingParticipantAdmin', async () => {
			await this.waitingAdmin.admit(participantIdentity);
		});
	}

	async waitingParticipantAdmitAll(): Promise<void> {
		await this.run(EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL, 'waitingParticipantAdmin', async () => {
			await this.waitingAdmin.admitAll();
		});
	}

	async waitingParticipantReject({ participantIdentity }: MeetWaitingParticipantDecisionOptions): Promise<void> {
		await this.run(EmbeddedCommandName.WAITING_PARTICIPANT_REJECT, 'waitingParticipantAdmin', async () => {
			await this.waitingAdmin.reject(participantIdentity);
		});
	}

	async waitingParticipantRejectAll(): Promise<void> {
		await this.run(EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL, 'waitingParticipantAdmin', async () => {
			await this.waitingAdmin.rejectAll();
		});
	}

	/** Anything other than an actual boolean (e.g. a webcomponent attribute string) means "toggle". */
	private resolveToggle(active: boolean | undefined, currentlyEnabled: boolean): boolean {
		return typeof active === 'boolean' ? active : !currentlyEnabled;
	}

	private async run(
		command: EmbeddedCommandName,
		permission: keyof MeetRoomMemberPermissions | null,
		action: () => Promise<void>
	): Promise<void> {
		if (permission && !this.roomMemberContextService.hasPermission(permission)) {
			this.log.w(`${command} rejected: local participant lacks the '${permission}' permission`);
			return;
		}

		const allowed =
			this.meetingLiveKitService.isSessionActive() ||
			(PREVIEW_CAPABLE_COMMANDS.has(command) && this.meetingPhase.isPreviewing()) ||
			(command === EmbeddedCommandName.MEETING_LEAVE && this.waitingParticipant.isWaiting());

		if (!allowed) {
			this.log.w(`${command} rejected: not available in the current meeting phase`);
			return;
		}

		try {
			await action();
		} catch (error) {
			this.log.e(`Error running ${command}:`, error);
		}
	}

	/** @deprecated Renamed to {@link EmbeddedCommandService.meetingEnd}. Removed in 3.12.0. */
	endMeeting(): Promise<void> {
		return this.meetingEnd();
	}

	/** @deprecated Renamed to {@link EmbeddedCommandService.meetingLeave}. Removed in 3.12.0. */
	leaveRoom(): Promise<void> {
		return this.meetingLeave();
	}

	/** @deprecated Renamed to {@link EmbeddedCommandService.participantKick}. Removed in 3.12.0. */
	kickParticipant(participantIdentity: string): Promise<void> {
		return this.participantKick(participantIdentity);
	}
}
