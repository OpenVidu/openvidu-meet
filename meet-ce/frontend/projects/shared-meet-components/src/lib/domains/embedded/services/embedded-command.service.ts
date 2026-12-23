import { HttpErrorResponse } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import {
	EmbeddedCommandErrorCode,
	EmbeddedCommandName,
	EmbeddedCommandPayloadFor,
	EmbeddedCommandResult,
	MeetBroadcastStartOptions,
	MEET_CHAT_CHANNELS,
	MEET_CHAT_MAX_FILES,
	MeetBroadcastStopOptions,
	MeetChatChannel,
	MeetChatMessage,
	MeetChatMessageMention,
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
	FileRefusedError,
	isBroadcastRunning,
	LEAVE_SETTLE_MS,
	LocalMediaService,
	MeetingLiveKitService,
	MeetingPhaseService,
	ParticipantService,
	ScreenShareService
} from '../../meeting/openvidu-components';
import {
	isChatMentionList,
	isChatTextValid,
	MAX_CHAT_MENTIONS,
	MAX_CHAT_MESSAGE_LENGTH,
	mentionableReaders,
	normalizeChatText,
	normalizeMentions,
	textHoldsMention,
	writeMentions
} from '../../meeting/openvidu-components/models/chat.model';
import { channelOf } from '../../meeting/openvidu-components/services/chat/chat-wire';
import { RecordingService as RecordingStateService } from '../../meeting/openvidu-components/services/recording/recording.service';
import { BroadcastService } from '../../meeting/services/broadcast.service';
import { MeetingContextService } from '../../meeting/services/meeting-context.service';
import { MeetingHandService } from '../../meeting/services/meeting-hand.service';
import { MeetingStateService } from '../../meeting/services/meeting-state.service';
import { toEmbeddedChatMessage } from '../../meeting/utils/embedded-chat-message.utils';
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

type RoomFeature = 'recording' | 'broadcast' | 'raiseHand' | 'reactions';

/** The room feature a command acts on: the command fails with `not_available` while the room has it switched off. */
const FEATURE_OF_COMMAND: Partial<Record<EmbeddedCommandName, RoomFeature>> = {
	[EmbeddedCommandName.RECORDING_START]: 'recording',
	[EmbeddedCommandName.RECORDING_STOP]: 'recording',
	[EmbeddedCommandName.BROADCAST_START]: 'broadcast',
	[EmbeddedCommandName.BROADCAST_STOP]: 'broadcast',
	[EmbeddedCommandName.BROADCAST_STOP_ALL]: 'broadcast',
	[EmbeddedCommandName.PARTICIPANT_RAISE_HAND]: 'raiseHand',
	[EmbeddedCommandName.PARTICIPANT_LOWER_HAND]: 'raiseHand',
	[EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS]: 'raiseHand',
	[EmbeddedCommandName.PARTICIPANT_SEND_REACTION]: 'reactions'
};

const { PERMISSION_DENIED, NOT_AVAILABLE, INVALID_PARAMETERS, NOT_FOUND, FAILED } = EmbeddedCommandErrorCode;

/** The code of a failed server request, by its status. */
const ERROR_CODE_BY_STATUS: Partial<Record<number, EmbeddedCommandErrorCode>> = {
	400: INVALID_PARAMETERS,
	403: PERMISSION_DENIED,
	404: NOT_FOUND,
	422: INVALID_PARAMETERS
};

/** A command ended with a code: thrown by {@link EmbeddedCommandService.reject}, resolved as its failed result. */
class CommandRejection extends Error {
	constructor(
		readonly code: EmbeddedCommandErrorCode,
		message: string
	) {
		super(message);
	}
}

const failure = (code: EmbeddedCommandErrorCode, message: string): EmbeddedCommandResult<never> => ({
	success: false,
	error: { code, message }
});

/**
 * Meeting-domain command bridge for the `<openvidu-meet>` webcomponent and the iframe `postMessage`
 * bridge. Both transports call these methods, so every command is accepted or rejected identically
 * through {@link run}.
 */
@Service()
export class EmbeddedCommandService {
	private readonly meetingModerationService = inject(MeetingModerationService);
	private readonly meetingContextService = inject(MeetingContextService);
	private readonly meetingState = inject(MeetingStateService);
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
	private readonly participantService = inject(ParticipantService);
	private readonly broadcastService = inject(BroadcastService);
	private readonly broadcastState = inject(BroadcastStateService);
	private readonly waitingParticipant = inject(WaitingParticipantService);
	private readonly waitingAdmin = inject(WaitingParticipantsAdminService);
	private readonly log = inject(LoggerService).get('EmbeddedCommandService');
	private lastRecordingStart: Promise<void> | undefined;

	async meetingEnd(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.MEETING_END, 'meetingEnd', async () => {
			const roomId = this.requireRoomId('meetingEnd');

			await this.chatService.settle(LEAVE_SETTLE_MS);
			await this.meetingModerationService.endMeeting(roomId);
		});
	}

	async meetingLeave(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.MEETING_LEAVE, null, async () => {
			if (this.waitingParticipant.isWaiting()) {
				this.waitingParticipant.leave();
			} else {
				await this.chatService.settle(LEAVE_SETTLE_MS);
				await this.meetingLiveKitService.disconnect();
			}
		});
	}

	async participantKick(participantIdentity: string): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.PARTICIPANT_KICK, 'participantKick', async () => {
			this.requireParticipantIdentity('participantKick', participantIdentity);

			const roomId = this.requireRoomId('participantKick');

			await this.meetingModerationService.kickParticipant(roomId, participantIdentity);
		});
	}

	async participantMute(
		participantIdentity: string,
		media: MeetParticipantMuteOptions
	): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.PARTICIPANT_MUTE, 'participantMute', async () => {
			this.requireParticipantIdentity('participantMute', participantIdentity);

			const roomId = this.requireRoomId('participantMute');

			await this.meetingModerationService.muteParticipant(roomId, participantIdentity, media);
		});
	}

	async participantMuteAll(media: MeetParticipantMuteOptions): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.PARTICIPANT_MUTE_ALL, 'participantMute', async () => {
			const roomId = this.requireRoomId('participantMuteAll');

			await this.meetingModerationService.muteAllParticipants(roomId, media);
		});
	}

	async participantUpdateRole(
		participantIdentity: string,
		action: MeetParticipantModerationAction
	): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE, 'participantPromote', async () => {
			this.requireParticipantIdentity('participantUpdateRole', participantIdentity);

			const roomId = this.requireRoomId('participantUpdateRole');

			await this.meetingModerationService.changeParticipantRole(roomId, participantIdentity, action);
		});
	}

	async mediaToggleAudio(active?: boolean): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.MEDIA_TOGGLE_AUDIO, 'mediaPublishAudio', () =>
			this.localMedia.setMicrophoneEnabled(this.resolveToggle(active, this.localMedia.microphone.enabled()))
		);
	}

	async mediaToggleVideo(active?: boolean): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.MEDIA_TOGGLE_VIDEO, 'mediaPublishVideo', () =>
			this.localMedia.setCameraEnabled(this.resolveToggle(active, this.localMedia.camera.enabled()))
		);
	}

	async mediaToggleScreenShare(active?: boolean): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE, 'mediaShareScreen', () =>
			this.screenShare.setEnabled(this.resolveToggle(active, this.screenShare.enabled()))
		);
	}

	async recordingStart(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.RECORDING_START, 'recordingControl', async () => {
			const roomId = this.requireRoomId('recordingStart');

			if (this.meetingContextService.recordingConfig()?.autoStart) {
				this.reject(NOT_AVAILABLE, 'recordingStart() called but the room starts recording on its own');
			}

			this.lastRecordingStart = this.startRecording(roomId);
			await this.lastRecordingStart;
		});
	}

	async recordingStop(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.RECORDING_STOP, 'recordingControl', async () => {
			// A stop sent right after a start must name the recording that start is creating.
			await this.lastRecordingStart?.catch(() => undefined);
			const recordingId = this.recordingState.recordingStatus().id;

			if (!recordingId) this.reject(NOT_FOUND, 'recordingStop() called but no recording is in progress');

			await this.recordingService.stopRecording(recordingId);
		});
	}

	async participantRaiseHand(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.PARTICIPANT_RAISE_HAND, null, () => this.handService.raise());
	}

	async participantLowerHand(participantIdentity?: string): Promise<EmbeddedCommandResult> {
		const permission = this.handService.isOwn(participantIdentity) ? null : 'participantLowerHand';
		return this.run(EmbeddedCommandName.PARTICIPANT_LOWER_HAND, permission, () =>
			this.handService.lower(participantIdentity)
		);
	}

	async participantLowerAllHands(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS, 'participantLowerHand', () =>
			this.handService.lowerAll()
		);
	}

	async participantSendReaction(reaction: MeetReaction): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.PARTICIPANT_SEND_REACTION, 'participantSendReaction', async () => {
			if (!Object.values(MeetReaction).includes(reaction)) {
				this.reject(
					INVALID_PARAMETERS,
					`participantSendReaction() called with '${reaction}', which is not a reaction`
				);
			}

			this.requireRoomId('participantSendReaction');

			await this.reactionsService.send(reaction);
		});
	}

	async chatSendMessage(
		message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>
	): Promise<EmbeddedCommandResult<MeetChatMessage>> {
		return this.run<MeetChatMessage>(EmbeddedCommandName.CHAT_SEND_MESSAGE, 'chatWrite', async () => {
			const text = typeof message?.text === 'string' ? message.text.trim() : '';
			const files = message?.files ?? [];

			if ((!text && files.length === 0) || text.length > MAX_CHAT_MESSAGE_LENGTH) {
				this.reject(
					INVALID_PARAMETERS,
					`chatSendMessage() called with neither a text nor files, or a text over ${MAX_CHAT_MESSAGE_LENGTH} characters`
				);
			}

			if (
				!Array.isArray(files) ||
				files.length > MEET_CHAT_MAX_FILES ||
				!Array.from(files).every((file) => file instanceof File)
			) {
				this.reject(
					INVALID_PARAMETERS,
					`chatSendMessage() called with files that are not up to ${MEET_CHAT_MAX_FILES} File objects`
				);
			}

			const channel = message.channel ?? 'all';

			if (!MEET_CHAT_CHANNELS.includes(channel)) {
				this.reject(
					INVALID_PARAMETERS,
					`chatSendMessage() called with a channel of '${channel}', which is not a chat`
				);
			}

			const replyToId =
				message.replyTo === undefined
					? undefined
					: this.requireMessageId('chatSendMessage', message.replyTo?.messageId);

			const written = this.writeChatMentions('chatSendMessage', text, channel);

			this.assertChatUsable('chatSendMessage', channel);

			let replyTo: MeetChatMessageReplyTo | undefined;

			if (replyToId !== undefined) {
				const original = this.shownMessage(replyToId);

				if (original && channelOf(original) !== channel) {
					this.reject(
						INVALID_PARAMETERS,
						`chatSendMessage() called with a replyTo of '${replyToId}', a message of the other chat`
					);
				}

				if (!original) {
					this.reject(
						NOT_FOUND,
						`chatSendMessage() called with a replyTo of '${replyToId}', which does not name one message of the chat`
					);
				}

				if (!this.chatService.canReplyTo(original)) {
					this.reject(
						INVALID_PARAMETERS,
						`chatSendMessage() called with a replyTo of '${original.messageId}', a message that cannot be replied to`
					);
				}

				replyTo = { messageId: original.messageId!, participantIdentity: original.identity! };
			}

			const sent =
				files.length > 0
					? await this.sendFiles(channel, written, files, replyTo)
					: await this.chatService.sendMessage(written.text, replyTo, written.mentions, channel);
			const data =
				sent &&
				(await toEmbeddedChatMessage(
					sent,
					this.meetingState.lkRoom(),
					this.meetingContextService.roomId(),
					this.chatService.meetingStartDate()
				));

			if (!data) this.reject(FAILED, 'chatSendMessage() sent the message but could not describe it');

			return { success: true, data };
		});
	}

	async chatAddReaction(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION>
	): Promise<EmbeddedCommandResult> {
		return this.reactToChatMessage(EmbeddedCommandName.CHAT_ADD_REACTION, options);
	}

	async chatRemoveReaction(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REMOVE_REACTION>
	): Promise<EmbeddedCommandResult> {
		return this.reactToChatMessage(EmbeddedCommandName.CHAT_REMOVE_REACTION, options);
	}

	private reactToChatMessage(
		command: EmbeddedCommandName.CHAT_ADD_REACTION | EmbeddedCommandName.CHAT_REMOVE_REACTION,
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION>
	): Promise<EmbeddedCommandResult> {
		return this.run(command, 'chatWrite', async () => {
			const reaction = options?.reaction;

			if (!Object.values(MeetReaction).includes(reaction)) {
				this.reject(INVALID_PARAMETERS, `${command}() called with '${reaction}', which is not a reaction`);
			}

			const messageId = this.requireMessageId(command, options.messageId);

			this.assertChatUsable(command);

			const shown = this.shownMessage(messageId);

			if (!shown) {
				this.reject(
					NOT_FOUND,
					`${command}() called with '${messageId}', which does not name one message of the chat`
				);
			}

			if (!this.chatService.canReactTo(shown)) {
				this.reject(
					INVALID_PARAMETERS,
					`${command}() called with '${messageId}', a message that cannot be reacted to`
				);
			}

			await this.chatService.react(shown, reaction, command === EmbeddedCommandName.CHAT_REMOVE_REACTION);
		});
	}

	async chatEditMessage(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>
	): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.CHAT_EDIT_MESSAGE, 'chatWrite', async () => {
			const text = typeof options?.text === 'string' ? normalizeChatText(options.text) : '';

			if (!isChatTextValid(text)) {
				this.reject(
					INVALID_PARAMETERS,
					`chatEditMessage() called with a text that is blank or over ${MAX_CHAT_MESSAGE_LENGTH} characters`
				);
			}

			const messageId = this.requireMessageId('chatEditMessage', options.messageId);

			this.assertChatUsable('chatEditMessage');

			const target = this.shownMessage(messageId);

			if (!target) {
				this.reject(
					NOT_FOUND,
					`chatEditMessage() called with '${messageId}', which does not name a message of the chat`
				);
			}

			if (!this.chatService.canEdit(target)) {
				this.reject(
					target.system || this.chatService.isDeleted(target) ? INVALID_PARAMETERS : PERMISSION_DENIED,
					`chatEditMessage() called with '${messageId}', a message the participant cannot edit`
				);
			}

			const written = this.writeChatMentions(
				'chatEditMessage',
				text,
				channelOf(target),
				this.chatService.mentionsOf(target)
			);

			await this.chatService.edit(target, written.text, written.mentions);
		});
	}

	async chatDeleteMessage(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>
	): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.CHAT_DELETE_MESSAGE, 'chatWrite', async () => {
			const messageId = this.requireMessageId('chatDeleteMessage', options?.messageId);

			this.assertChatUsable('chatDeleteMessage');

			const shown = this.shownMessage(messageId);

			if (!shown) {
				this.reject(
					NOT_FOUND,
					`chatDeleteMessage() called with '${messageId}', which does not name one message of the chat`
				);
			}

			if (shown.system) {
				this.reject(
					INVALID_PARAMETERS,
					`chatDeleteMessage() called with '${messageId}', a system message that cannot be deleted`
				);
			}

			if (this.chatService.isDeleted(shown)) return;

			if (!this.chatService.canDelete(shown)) {
				this.reject(
					PERMISSION_DENIED,
					`chatDeleteMessage() called with '${messageId}', a message the participant cannot delete`
				);
			}

			await this.chatService.delete(shown);
		});
	}

	private requireRoomId(command: string): string {
		const roomId = this.meetingContextService.roomId();

		if (!roomId) this.reject(NOT_AVAILABLE, `${command}() called but room id is undefined`);

		return roomId;
	}

	private requireParticipantIdentity(command: string, participantIdentity: unknown): string {
		if (typeof participantIdentity !== 'string' || !participantIdentity) {
			this.reject(INVALID_PARAMETERS, `${command}() called without a participant identity`);
		}

		return participantIdentity;
	}

	private requireMessageId(command: string, messageId: unknown): string {
		if (typeof messageId !== 'string' || !messageId) {
			this.reject(INVALID_PARAMETERS, `${command}() called without a message id`);
		}

		return messageId;
	}

	/**
	 * The text with the identities it mentions written as names and its mentions, which are those the text names and
	 * the earlier ones whose name it still holds; it must still fit a message.
	 */
	private writeChatMentions(
		command: string,
		text: string,
		channel: MeetChatChannel,
		earlier: readonly MeetChatMessageMention[] = []
	) {
		const { text: written, mentions } = writeMentions(
			text,
			mentionableReaders(this.participantService.remoteParticipants(), channel)
		);
		const all = normalizeMentions([
			...earlier.filter((mention) => textHoldsMention(written, mention)),
			...mentions
		]);

		if (written.length > MAX_CHAT_MESSAGE_LENGTH || !isChatMentionList(all)) {
			this.reject(
				INVALID_PARAMETERS,
				`${command}() called with a text over ${MAX_CHAT_MESSAGE_LENGTH} characters once its mentions are written as names, or that mentions over ${MAX_CHAT_MENTIONS} participants`
			);
		}

		return { text: written, mentions: all };
	}

	/** Rejects the command when the chat is off in the room or the participant cannot write in it. */
	private assertChatUsable(command: string, channel: MeetChatChannel = 'all'): void {
		if (this.chatService.canSendTo(channel)) return;

		if (this.chatService.canSend()) {
			this.reject(PERMISSION_DENIED, `${command}() called but the participant is not a moderator`);
		}

		if (this.roomMemberContextService.hasPermission('chatRead')) {
			this.reject(NOT_AVAILABLE, `${command}() called but the chat is disabled in this room`);
		}

		this.reject(PERMISSION_DENIED, `${command}() called but the participant lacks the 'chatRead' permission`);
	}

	/**
	 * Sends the message with its files, rejecting the command, before anything uploads, when the participant cannot share
	 * files or one cannot go, and after discarding what it uploaded when the upload or the send fails.
	 */
	private async sendFiles(
		channel: MeetChatChannel,
		{ text, mentions }: { text: string; mentions: MeetChatMessageMention[] },
		files: readonly File[],
		replyTo?: MeetChatMessageReplyTo
	) {
		if (!this.roomMemberContextService.hasPermission('fileShare')) {
			this.reject(PERMISSION_DENIED, "chatSendMessage() called with files but the participant lacks 'fileShare'");
		}

		if (!this.chatService.canAttachTo(channel)) {
			this.reject(NOT_AVAILABLE, 'chatSendMessage() called with files but they are disabled in this room');
		}

		const refusal = await this.chatService.refusalOfFiles(files).catch((error) => {
			this.reject(
				FAILED,
				`chatSendMessage() called with files while their limits cannot be read: ${error?.message ?? error}`
			);
		});

		if (refusal) {
			this.reject(
				INVALID_PARAMETERS,
				`chatSendMessage() called with a file that cannot be sent: ${refusal.kind}`
			);
		}

		try {
			return await this.chatService.sendFiles(channel, text, files, replyTo, mentions);
		} catch (error) {
			this.reject(
				this.fileFailureCode(error),
				`chatSendMessage() could not send its files: ${(error as Error)?.message ?? error}`
			);
		}
	}

	/** The code of a failure while uploading the files of a message or sending it, by what the server answered. */
	private fileFailureCode(error: unknown): EmbeddedCommandErrorCode {
		const status = error instanceof HttpErrorResponse ? error.status : 0;

		if (error instanceof FileRefusedError || status === 413 || status === 415) return INVALID_PARAMETERS;

		return status === 403 ? PERMISSION_DENIED : FAILED;
	}

	/** The message the chats the participant reads show with that id. */
	private shownMessage(messageId: string) {
		return this.chatService
			.readableChannels()
			.flatMap((channel) => this.chatService.stateOf(channel)?.messages() ?? [])
			.find((message) => message.messageId === messageId);
	}

	private async startRecording(roomId: string): Promise<void> {
		const { recordingId } = await this.recordingService.startRecording(roomId);
		this.recordingState.setRecordingStarting(recordingId);
	}

	async broadcastStart(options: MeetBroadcastStartOptions = {}): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.BROADCAST_START, 'broadcastControl', async () => {
			const roomId = this.requireRoomId('broadcastStart');

			await this.broadcastService.request({ ...options, action: 'start', roomId });
		});
	}

	async broadcastStop({ broadcastId }: MeetBroadcastStopOptions): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.BROADCAST_STOP, 'broadcastControl', async () => {
			if (!broadcastId) this.reject(INVALID_PARAMETERS, 'broadcastStop() called without a broadcast id');

			const roomId = this.requireRoomId('broadcastStop');

			await this.broadcastService.request({ action: 'stop', roomId, broadcastId });
		});
	}

	async broadcastStopAll(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.BROADCAST_STOP_ALL, 'broadcastControl', async () => {
			const roomId = this.requireRoomId('broadcastStopAll');
			const running = this.broadcastState.inProgress().filter(({ status }) => isBroadcastRunning(status));

			if (running.length === 0 && !this.broadcastState.isStartPending()) {
				this.reject(NOT_FOUND, 'broadcastStopAll() called but no broadcast is running or starting');
			}

			await this.broadcastService.request({ action: 'stop', roomId });
		});
	}

	async waitingParticipantAdmit(options: MeetWaitingParticipantDecisionOptions): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT, 'waitingParticipantAdmin', () =>
			this.waitingAdmin.admit(
				this.requireParticipantIdentity('waitingParticipantAdmit', options?.participantIdentity)
			)
		);
	}

	async waitingParticipantAdmitAll(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL, 'waitingParticipantAdmin', () =>
			this.waitingAdmin.admitAll()
		);
	}

	async waitingParticipantReject(options: MeetWaitingParticipantDecisionOptions): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.WAITING_PARTICIPANT_REJECT, 'waitingParticipantAdmin', () =>
			this.waitingAdmin.reject(
				this.requireParticipantIdentity('waitingParticipantReject', options?.participantIdentity)
			)
		);
	}

	async waitingParticipantRejectAll(): Promise<EmbeddedCommandResult> {
		return this.run(EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL, 'waitingParticipantAdmin', () =>
			this.waitingAdmin.rejectAll()
		);
	}

	/** Anything other than an actual boolean (e.g. a webcomponent attribute string) means "toggle". */
	private resolveToggle(active: boolean | undefined, currentlyEnabled: boolean): boolean {
		return typeof active === 'boolean' ? active : !currentlyEnabled;
	}

	private async run<T = void>(
		command: EmbeddedCommandName,
		permission: keyof MeetRoomMemberPermissions | null,
		action: () => Promise<EmbeddedCommandResult<T> | void>
	): Promise<EmbeddedCommandResult<T>> {
		try {
			this.assertAllowed(command, permission);

			return (await action()) ?? { success: true };
		} catch (error) {
			if (error instanceof CommandRejection) return failure(error.code, error.message);

			this.log.e(`Error running ${command}:`, error);

			return failure(
				(error instanceof HttpErrorResponse && ERROR_CODE_BY_STATUS[error.status]) || FAILED,
				`Error running ${command}: ${(error as Error)?.message ?? error}`
			);
		}
	}

	/** Rejects the command when the participant lacks its permission, the meeting phase or the room's features do not allow it. */
	private assertAllowed(command: EmbeddedCommandName, permission: keyof MeetRoomMemberPermissions | null): void {
		if (permission && !this.roomMemberContextService.hasPermission(permission)) {
			this.reject(
				PERMISSION_DENIED,
				`${command} rejected: local participant lacks the '${permission}' permission`
			);
		}

		const allowed =
			this.meetingLiveKitService.isSessionActive() ||
			(PREVIEW_CAPABLE_COMMANDS.has(command) && this.meetingPhase.isPreviewing()) ||
			(command === EmbeddedCommandName.MEETING_LEAVE && this.waitingParticipant.isWaiting());

		if (!allowed) this.reject(NOT_AVAILABLE, `${command} rejected: not available in the current meeting phase`);

		const feature = FEATURE_OF_COMMAND[command];

		if (feature && !this.isFeatureOn(feature)) {
			this.reject(NOT_AVAILABLE, `${command} rejected: ${feature} is switched off in this room`);
		}
	}

	private isFeatureOn(feature: RoomFeature): boolean {
		switch (feature) {
			case 'recording':
				return !!this.meetingContextService.recordingConfig()?.enabled;
			case 'broadcast':
				return !!this.meetingContextService.broadcastConfig()?.enabled;
			case 'raiseHand':
				return this.meetingContextService.meetingUI().showRaiseHand;
			case 'reactions':
				return this.meetingContextService.meetingUI().showReactions;
		}
	}

	/** Logs the rejection of a command in the console and ends it with that code. */
	private reject(code: EmbeddedCommandErrorCode, message: string): never {
		this.log.w(message);

		throw new CommandRejection(code, message);
	}

	/** @deprecated Renamed to {@link EmbeddedCommandService.meetingEnd}. Removed in 3.12.0. */
	endMeeting(): Promise<EmbeddedCommandResult> {
		return this.meetingEnd();
	}

	/** @deprecated Renamed to {@link EmbeddedCommandService.meetingLeave}. Removed in 3.12.0. */
	leaveRoom(): Promise<EmbeddedCommandResult> {
		return this.meetingLeave();
	}

	/** @deprecated Renamed to {@link EmbeddedCommandService.participantKick}. Removed in 3.12.0. */
	kickParticipant(participantIdentity: string): Promise<EmbeddedCommandResult> {
		return this.participantKick(participantIdentity);
	}
}
