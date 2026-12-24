import {
	EmbeddedCommandName,
	EmbeddedCommandPayloadFor,
	EmbeddedCommandResult,
	EmbeddedEventName,
	EmbeddedEventPayloadFor,
	MeetBroadcastStartOptions,
	MeetBroadcastStopOptions,
	MeetChatMessage,
	MeetWaitingParticipantDecisionOptions,
	MeetParticipantModerationAction,
	MeetParticipantMuteOptions,
	MeetReaction
} from '@openvidu-meet/typings';

/**
 * Minimal typing for the `<openvidu-meet>` custom element registered by the
 * OpenVidu Meet bundle (loaded via the backend `<script>`).
 *
 * A host that consumes only the bundle declares the subset of the element's API
 * it actually uses — this is that subset, used by the testapp to type its
 * `viewChild` element reference and imperative calls.
 */
export interface OpenViduMeetElement extends HTMLElement {
	meetingEnd(): Promise<EmbeddedCommandResult>;
	meetingLeave(): Promise<EmbeddedCommandResult>;
	participantKick(participantIdentity: string): Promise<EmbeddedCommandResult>;
	participantMute(participantIdentity: string, media: MeetParticipantMuteOptions): Promise<EmbeddedCommandResult>;
	participantMuteAll(media: MeetParticipantMuteOptions): Promise<EmbeddedCommandResult>;
	participantUpdateRole(
		participantIdentity: string,
		action: MeetParticipantModerationAction
	): Promise<EmbeddedCommandResult>;
	mediaToggleAudio(active?: boolean): Promise<EmbeddedCommandResult>;
	mediaToggleVideo(active?: boolean): Promise<EmbeddedCommandResult>;
	mediaToggleScreenShare(active?: boolean): Promise<EmbeddedCommandResult>;
	recordingStart(): Promise<EmbeddedCommandResult>;
	recordingStop(): Promise<EmbeddedCommandResult>;
	participantRaiseHand(): Promise<EmbeddedCommandResult>;
	participantLowerHand(participantIdentity?: string): Promise<EmbeddedCommandResult>;
	participantLowerAllHands(): Promise<EmbeddedCommandResult>;
	participantSendReaction(reaction: MeetReaction): Promise<EmbeddedCommandResult>;
	chatSendMessage(
		message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>
	): Promise<EmbeddedCommandResult<MeetChatMessage>>;
	chatAddReaction(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION>
	): Promise<EmbeddedCommandResult>;
	chatRemoveReaction(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REMOVE_REACTION>
	): Promise<EmbeddedCommandResult>;
	chatEditMessage(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>
	): Promise<EmbeddedCommandResult>;
	chatDeleteMessage(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>
	): Promise<EmbeddedCommandResult>;
	waitingParticipantAdmit(options: MeetWaitingParticipantDecisionOptions): Promise<EmbeddedCommandResult>;
	waitingParticipantAdmitAll(): Promise<EmbeddedCommandResult>;
	waitingParticipantReject(options: MeetWaitingParticipantDecisionOptions): Promise<EmbeddedCommandResult>;
	waitingParticipantRejectAll(): Promise<EmbeddedCommandResult>;
	broadcastStart(options?: MeetBroadcastStartOptions): Promise<EmbeddedCommandResult>;
	broadcastStop(options: MeetBroadcastStopOptions): Promise<EmbeddedCommandResult>;
	broadcastStopAll(): Promise<EmbeddedCommandResult>;
	/** @deprecated Renamed to `meetingEnd()`. Removed in 3.12.0. Declared so the e2e can drive it. */
	endMeeting(): Promise<EmbeddedCommandResult>;
	/** @deprecated Renamed to `meetingLeave()`. Removed in 3.12.0. Declared so the e2e can drive it. */
	leaveRoom(): Promise<EmbeddedCommandResult>;
	/** @deprecated Renamed to `participantKick()`. Removed in 3.12.0. Declared so the e2e can drive it. */
	kickParticipant(participantIdentity: string): Promise<EmbeddedCommandResult>;
	on<E extends EmbeddedEventName>(eventName: E, callback: (eventPayload: EmbeddedEventPayloadFor<E>) => void): this;
	once<E extends EmbeddedEventName>(eventName: E, callback: (eventPayload: EmbeddedEventPayloadFor<E>) => void): this;
	off<E extends EmbeddedEventName>(eventName: E, callback?: (eventPayload: EmbeddedEventPayloadFor<E>) => void): this;
}
