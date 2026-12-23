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
import { rejectCommand } from '../../command-rejection';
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

		meetingEnd(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.MEETING_END, (app) => app.meetingEnd());
		}

		meetingLeave(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.MEETING_LEAVE, (app) => app.meetingLeave());
		}

		participantKick(participantIdentity: string): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.PARTICIPANT_KICK, (app) => app.participantKick(participantIdentity));
		}

		participantMute(
			participantIdentity: string,
			media: MeetParticipantMuteOptions
		): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.PARTICIPANT_MUTE, (app) =>
				app.participantMute(participantIdentity, media)
			);
		}

		participantMuteAll(media: MeetParticipantMuteOptions): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.PARTICIPANT_MUTE_ALL, (app) => app.participantMuteAll(media));
		}

		participantUpdateRole(
			participantIdentity: string,
			action: MeetParticipantModerationAction
		): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE, (app) =>
				app.participantUpdateRole(participantIdentity, action)
			);
		}

		mediaToggleAudio(active?: boolean): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.MEDIA_TOGGLE_AUDIO, (app) => app.mediaToggleAudio(active));
		}

		mediaToggleVideo(active?: boolean): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.MEDIA_TOGGLE_VIDEO, (app) => app.mediaToggleVideo(active));
		}

		mediaToggleScreenShare(active?: boolean): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE, (app) =>
				app.mediaToggleScreenShare(active)
			);
		}

		recordingStart(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.RECORDING_START, (app) => app.recordingStart());
		}

		recordingStop(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.RECORDING_STOP, (app) => app.recordingStop());
		}

		participantRaiseHand(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.PARTICIPANT_RAISE_HAND, (app) => app.participantRaiseHand());
		}

		participantLowerHand(participantIdentity?: string): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.PARTICIPANT_LOWER_HAND, (app) =>
				app.participantLowerHand(participantIdentity)
			);
		}

		participantLowerAllHands(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS, (app) => app.participantLowerAllHands());
		}

		participantSendReaction(reaction: MeetReaction): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.PARTICIPANT_SEND_REACTION, (app) =>
				app.participantSendReaction(reaction)
			);
		}

		chatSendMessage(
			message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>
		): Promise<EmbeddedCommandResult<MeetChatMessage>> {
			return this._run(EmbeddedCommandName.CHAT_SEND_MESSAGE, (app) => app.chatSendMessage(message));
		}

		chatAddReaction(
			options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION>
		): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.CHAT_ADD_REACTION, (app) => app.chatAddReaction(options));
		}

		chatRemoveReaction(
			options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REMOVE_REACTION>
		): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.CHAT_REMOVE_REACTION, (app) => app.chatRemoveReaction(options));
		}

		chatEditMessage(
			options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>
		): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.CHAT_EDIT_MESSAGE, (app) => app.chatEditMessage(options));
		}

		chatDeleteMessage(
			options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>
		): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.CHAT_DELETE_MESSAGE, (app) => app.chatDeleteMessage(options));
		}

		broadcastStart(options?: MeetBroadcastStartOptions): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.BROADCAST_START, (app) => app.broadcastStart(options));
		}

		broadcastStop(options: MeetBroadcastStopOptions): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.BROADCAST_STOP, (app) => app.broadcastStop(options));
		}

		broadcastStopAll(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.BROADCAST_STOP_ALL, (app) => app.broadcastStopAll());
		}

		waitingParticipantAdmit(options: MeetWaitingParticipantDecisionOptions): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT, (app) =>
				app.waitingParticipantAdmit(options)
			);
		}

		waitingParticipantAdmitAll(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL, (app) =>
				app.waitingParticipantAdmitAll()
			);
		}

		waitingParticipantReject(options: MeetWaitingParticipantDecisionOptions): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.WAITING_PARTICIPANT_REJECT, (app) =>
				app.waitingParticipantReject(options)
			);
		}

		waitingParticipantRejectAll(): Promise<EmbeddedCommandResult> {
			return this._run(EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL, (app) =>
				app.waitingParticipantRejectAll()
			);
		}

		// ── Deprecated method aliases ────────────────────────────────────────
		// Kept on the element (the public surface) rather than on the component, and routed
		// through the canonical method so both spellings share exactly one path.

		/** @deprecated Renamed to `meetingEnd()`. Removed in 3.12.0. */
		endMeeting(): Promise<EmbeddedCommandResult> {
			return this.meetingEnd();
		}

		/** @deprecated Renamed to `meetingLeave()`. Removed in 3.12.0. */
		leaveRoom(): Promise<EmbeddedCommandResult> {
			return this.meetingLeave();
		}

		/** @deprecated Renamed to `participantKick()`. Removed in 3.12.0. */
		kickParticipant(participantIdentity: string): Promise<EmbeddedCommandResult> {
			return this.participantKick(participantIdentity);
		}

		/** Runs a command on the component, or resolves it `not_available` while Meet has not started. */
		private _run<T = void>(
			command: EmbeddedCommandName,
			call: (app: App) => Promise<EmbeddedCommandResult<T>>
		): Promise<EmbeddedCommandResult<T>> {
			// Accesses Angular Elements internal strategy to reach the component instance.
			const app = (this as any).ngElementStrategy?.componentRef?.instance as App | undefined;

			return app ? call(app) : rejectCommand(command);
		}
	}

	return OpenViduMeetElement as unknown as CustomElementConstructor;
}
