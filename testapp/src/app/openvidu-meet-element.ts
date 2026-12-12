import {
	EmbeddedCommandName,
	EmbeddedCommandPayloadFor,
	EmbeddedEventName,
	EmbeddedEventPayloadFor,
	MeetBroadcastStartOptions,
	MeetBroadcastStopOptions,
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
	meetingEnd(): void;
	meetingLeave(): void;
	participantKick(participantIdentity: string): void;
	participantMute(participantIdentity: string, media: MeetParticipantMuteOptions): void;
	participantMuteAll(media: MeetParticipantMuteOptions): void;
	participantUpdateRole(participantIdentity: string, action: MeetParticipantModerationAction): void;
	mediaToggleAudio(active?: boolean): void;
	mediaToggleVideo(active?: boolean): void;
	mediaToggleScreenShare(active?: boolean): void;
	recordingStart(): void;
	recordingStop(): void;
	participantRaiseHand(): void;
	participantLowerHand(participantIdentity?: string): void;
	participantLowerAllHands(): void;
	participantSendReaction(reaction: MeetReaction): void;
	chatSendMessage(message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>['message']): void;
	chatReactToMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REACT_TO_MESSAGE>): void;
	chatEditMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>): void;
	chatDeleteMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>): void;
	waitingParticipantAdmit(options: MeetWaitingParticipantDecisionOptions): void;
	waitingParticipantAdmitAll(): void;
	waitingParticipantReject(options: MeetWaitingParticipantDecisionOptions): void;
	waitingParticipantRejectAll(): void;
	broadcastStart(options?: MeetBroadcastStartOptions): void;
	broadcastStop(options: MeetBroadcastStopOptions): void;
	broadcastStopAll(): void;
	/** @deprecated Renamed to `meetingEnd()`. Removed in 3.12.0. Declared so the e2e can drive it. */
	endMeeting(): void;
	/** @deprecated Renamed to `meetingLeave()`. Removed in 3.12.0. Declared so the e2e can drive it. */
	leaveRoom(): void;
	/** @deprecated Renamed to `participantKick()`. Removed in 3.12.0. Declared so the e2e can drive it. */
	kickParticipant(participantIdentity: string): void;
	on<E extends EmbeddedEventName>(eventName: E, callback: (eventPayload: EmbeddedEventPayloadFor<E>) => void): this;
	once<E extends EmbeddedEventName>(eventName: E, callback: (eventPayload: EmbeddedEventPayloadFor<E>) => void): this;
	off<E extends EmbeddedEventName>(eventName: E, callback?: (eventPayload: EmbeddedEventPayloadFor<E>) => void): this;
}
