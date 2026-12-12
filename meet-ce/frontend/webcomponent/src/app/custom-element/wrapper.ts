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
import { warnCommandRejected } from '../../command-rejection';
import { EventListeners } from '../../event-listeners';
import type { App } from '../app';

/**
 * Wraps the Angular Elements base class to add the imperative command methods (plus the
 * deprecated 3.8.0 spellings of the renamed ones) and the convenience event API (on/once/off).
 */
export function createOpenViduMeetElementClass(
	NgElementConstructor: CustomElementConstructor
): CustomElementConstructor {
	// Declared, not returned as a class expression: mutation testing does not instrument inside one.
	class OpenViduMeetElement extends (NgElementConstructor as any) {
		private readonly _listeners = new EventListeners(this as unknown as HTMLElement);

		on(
			eventName: EmbeddedEventName,
			callback: (eventPayload: EmbeddedEventPayloadFor<EmbeddedEventName>) => void
		): this {
			this._listeners.add(eventName, callback);
			return this;
		}

		once(
			eventName: EmbeddedEventName,
			callback: (eventPayload: EmbeddedEventPayloadFor<EmbeddedEventName>) => void
		): this {
			this._listeners.add(eventName, callback, true);
			return this;
		}

		off(
			eventName: EmbeddedEventName,
			callback?: (eventPayload: EmbeddedEventPayloadFor<EmbeddedEventName>) => void
		): this {
			this._listeners.remove(eventName, callback);
			return this;
		}

		meetingEnd(): void {
			this._run(EmbeddedCommandName.MEETING_END, (app) => app.meetingEnd());
		}

		meetingLeave(): void {
			this._run(EmbeddedCommandName.MEETING_LEAVE, (app) => app.meetingLeave());
		}

		participantKick(participantIdentity: string): void {
			this._run(EmbeddedCommandName.PARTICIPANT_KICK, (app) => app.participantKick(participantIdentity));
		}

		participantMute(participantIdentity: string, media: MeetParticipantMuteOptions): void {
			this._run(EmbeddedCommandName.PARTICIPANT_MUTE, (app) => app.participantMute(participantIdentity, media));
		}

		participantMuteAll(media: MeetParticipantMuteOptions): void {
			this._run(EmbeddedCommandName.PARTICIPANT_MUTE_ALL, (app) => app.participantMuteAll(media));
		}

		participantUpdateRole(participantIdentity: string, action: MeetParticipantModerationAction): void {
			this._run(EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE, (app) =>
				app.participantUpdateRole(participantIdentity, action)
			);
		}

		mediaToggleAudio(active?: boolean): void {
			this._run(EmbeddedCommandName.MEDIA_TOGGLE_AUDIO, (app) => app.mediaToggleAudio(active));
		}

		mediaToggleVideo(active?: boolean): void {
			this._run(EmbeddedCommandName.MEDIA_TOGGLE_VIDEO, (app) => app.mediaToggleVideo(active));
		}

		mediaToggleScreenShare(active?: boolean): void {
			this._run(EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE, (app) => app.mediaToggleScreenShare(active));
		}

		recordingStart(): void {
			this._run(EmbeddedCommandName.RECORDING_START, (app) => app.recordingStart());
		}

		recordingStop(): void {
			this._run(EmbeddedCommandName.RECORDING_STOP, (app) => app.recordingStop());
		}

		participantRaiseHand(): void {
			this._run(EmbeddedCommandName.PARTICIPANT_RAISE_HAND, (app) => app.participantRaiseHand());
		}

		participantLowerHand(participantIdentity?: string): void {
			this._run(EmbeddedCommandName.PARTICIPANT_LOWER_HAND, (app) =>
				app.participantLowerHand(participantIdentity)
			);
		}

		participantLowerAllHands(): void {
			this._run(EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS, (app) => app.participantLowerAllHands());
		}

		participantSendReaction(reaction: MeetReaction): void {
			this._run(EmbeddedCommandName.PARTICIPANT_SEND_REACTION, (app) => app.participantSendReaction(reaction));
		}

		chatSendMessage(message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>['message']): void {
			this._run(EmbeddedCommandName.CHAT_SEND_MESSAGE, (app) => app.chatSendMessage(message));
		}

		chatReactToMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REACT_TO_MESSAGE>): void {
			this._run(EmbeddedCommandName.CHAT_REACT_TO_MESSAGE, (app) => app.chatReactToMessage(options));
		}

		chatEditMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>): void {
			this._run(EmbeddedCommandName.CHAT_EDIT_MESSAGE, (app) => app.chatEditMessage(options));
		}

		chatDeleteMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>): void {
			this._run(EmbeddedCommandName.CHAT_DELETE_MESSAGE, (app) => app.chatDeleteMessage(options));
		}

		broadcastStart(options?: MeetBroadcastStartOptions): void {
			this._run(EmbeddedCommandName.BROADCAST_START, (app) => app.broadcastStart(options));
		}

		broadcastStop(options: MeetBroadcastStopOptions): void {
			this._run(EmbeddedCommandName.BROADCAST_STOP, (app) => app.broadcastStop(options));
		}

		broadcastStopAll(): void {
			this._run(EmbeddedCommandName.BROADCAST_STOP_ALL, (app) => app.broadcastStopAll());
		}

		waitingParticipantAdmit(options: MeetWaitingParticipantDecisionOptions): void {
			this._run(EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT, (app) => app.waitingParticipantAdmit(options));
		}

		waitingParticipantAdmitAll(): void {
			this._run(EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL, (app) => app.waitingParticipantAdmitAll());
		}

		waitingParticipantReject(options: MeetWaitingParticipantDecisionOptions): void {
			this._run(EmbeddedCommandName.WAITING_PARTICIPANT_REJECT, (app) => app.waitingParticipantReject(options));
		}

		waitingParticipantRejectAll(): void {
			this._run(EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL, (app) => app.waitingParticipantRejectAll());
		}

		// ── Deprecated method aliases ────────────────────────────────────────
		// Kept on the element (the public surface) rather than on the component, and routed
		// through the canonical method so both spellings share exactly one path.

		/** @deprecated Renamed to `meetingEnd()`. Removed in 3.12.0. */
		endMeeting(): void {
			this.meetingEnd();
		}

		/** @deprecated Renamed to `meetingLeave()`. Removed in 3.12.0. */
		leaveRoom(): void {
			this.meetingLeave();
		}

		/** @deprecated Renamed to `participantKick()`. Removed in 3.12.0. */
		kickParticipant(participantIdentity: string): void {
			this.participantKick(participantIdentity);
		}

		/** Runs a command on the component, or rejects it with a warning while Meet has not started. */
		private _run(command: EmbeddedCommandName, call: (app: App) => void): void {
			// Accesses Angular Elements internal strategy to reach the component instance.
			const app = (this as any).ngElementStrategy?.componentRef?.instance as App | undefined;

			if (!app) {
				warnCommandRejected(command);
				return;
			}

			call(app);
		}
	}

	return OpenViduMeetElement as unknown as CustomElementConstructor;
}
