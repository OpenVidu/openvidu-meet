import { Injectable } from '@angular/core';
import {
	EmbeddedCommandName,
	EmbeddedCommandPayloadFor,
	EmbeddedCommand,
	EmbeddedEvent,
	MeetBroadcastStartOptions,
	MeetBroadcastStopOptions,
	MeetWaitingParticipantDecisionOptions,
	MeetParticipantModerationAction,
	MeetParticipantMuteOptions,
	MeetReaction
} from '@openvidu-meet/typings';

/** Receives a lifecycle event object posted by the embedded iframe. */
export type IframeLifecycleHandler = (event: EmbeddedEvent) => void;

/**
 * Host-side `postMessage` controller for the **iframe** integration — the piece a
 * real host page implements to embed Meet via a raw `<iframe>` (see the iframe
 * integration tutorial):
 *
 * - validates that inbound events come from the iframe's origin;
 * - relays every event the iframe posts to the caller;
 * - sends the embedded commands (and the deprecated 3.8.0 spellings, so both wire formats
 *   stay exercised).
 *
 * The embedded app resolves the trusted host origin on its own (from
 * `ancestorOrigins`/`referrer`), so the host sends commands without any prior handshake.
 *
 * It exposes the SAME public API as the `<openvidu-meet>` element, so the testapp
 * (and the e2e suite) drive both integrations identically — only the transport differs.
 */
@Injectable({ providedIn: 'root' })
export class IframeHostService {
	private iframe: HTMLIFrameElement | null = null;
	/** The iframe's resolved origin. Empty means "unknown" → the bridge stays closed (never `'*'`). */
	private targetOrigin = '';
	private onEvent: IframeLifecycleHandler | null = null;
	private readonly boundMessage = (event: MessageEvent): void => this.handleMessage(event);

	/**
	 * Begin driving an iframe.
	 *
	 * @param targetOrigin The iframe's origin. When empty (or the legacy `'*'`), it is
	 *   derived from the iframe `src` rather than falling back to a wildcard — an
	 *   allowlist of one anchored to a real origin, never "any origin".
	 */
	attach(iframe: HTMLIFrameElement, targetOrigin: string, onEvent: IframeLifecycleHandler): void {
		this.detach();
		this.iframe = iframe;
		this.targetOrigin = this.resolveTargetOrigin(iframe, targetOrigin);
		this.onEvent = onEvent;

		if (!this.targetOrigin) {
			// Without a concrete origin we can neither post commands safely nor validate
			// inbound events, so we refuse to talk to the iframe rather than open up to '*'.
			console.warn('IframeHostService: could not determine the iframe origin; not attaching.');
			this.iframe = null;
			this.onEvent = null;
			return;
		}

		window.addEventListener('message', this.boundMessage);
	}

	detach(): void {
		window.removeEventListener('message', this.boundMessage);
		this.iframe = null;
		this.onEvent = null;
		this.targetOrigin = '';
	}

	meetingEnd(): void {
		this.post({ command: EmbeddedCommandName.MEETING_END });
	}

	meetingLeave(): void {
		this.post({ command: EmbeddedCommandName.MEETING_LEAVE });
	}

	participantKick(participantIdentity: string): void {
		this.post({ command: EmbeddedCommandName.PARTICIPANT_KICK, payload: { participantIdentity } });
	}

	participantMute(participantIdentity: string, media: MeetParticipantMuteOptions): void {
		this.post({ command: EmbeddedCommandName.PARTICIPANT_MUTE, payload: { participantIdentity, media } });
	}

	participantMuteAll(media: MeetParticipantMuteOptions): void {
		this.post({ command: EmbeddedCommandName.PARTICIPANT_MUTE_ALL, payload: { media } });
	}

	participantUpdateRole(participantIdentity: string, action: MeetParticipantModerationAction): void {
		this.post({ command: EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE, payload: { participantIdentity, action } });
	}

	mediaToggleAudio(active?: boolean): void {
		this.post({
			command: EmbeddedCommandName.MEDIA_TOGGLE_AUDIO,
			payload: active === undefined ? undefined : { active }
		});
	}

	mediaToggleVideo(active?: boolean): void {
		this.post({
			command: EmbeddedCommandName.MEDIA_TOGGLE_VIDEO,
			payload: active === undefined ? undefined : { active }
		});
	}

	mediaToggleScreenShare(active?: boolean): void {
		this.post({
			command: EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE,
			payload: active === undefined ? undefined : { active }
		});
	}

	recordingStart(): void {
		this.post({ command: EmbeddedCommandName.RECORDING_START });
	}

	recordingStop(): void {
		this.post({ command: EmbeddedCommandName.RECORDING_STOP });
	}

	participantRaiseHand(): void {
		this.post({ command: EmbeddedCommandName.PARTICIPANT_RAISE_HAND });
	}

	participantLowerHand(participantIdentity?: string): void {
		this.post({
			command: EmbeddedCommandName.PARTICIPANT_LOWER_HAND,
			payload: participantIdentity === undefined ? undefined : { participantIdentity }
		});
	}

	participantLowerAllHands(): void {
		this.post({ command: EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS });
	}

	participantSendReaction(reaction: MeetReaction): void {
		this.post({ command: EmbeddedCommandName.PARTICIPANT_SEND_REACTION, payload: { reaction } });
	}

	chatSendMessage(message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>): void {
		this.post({ command: EmbeddedCommandName.CHAT_SEND_MESSAGE, payload: message });
	}

	chatAddReaction(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION>): void {
		this.post({ command: EmbeddedCommandName.CHAT_ADD_REACTION, payload: options });
	}

	chatRemoveReaction(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REMOVE_REACTION>): void {
		this.post({ command: EmbeddedCommandName.CHAT_REMOVE_REACTION, payload: options });
	}

	chatEditMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>): void {
		this.post({ command: EmbeddedCommandName.CHAT_EDIT_MESSAGE, payload: options });
	}

	chatDeleteMessage(options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>): void {
		this.post({ command: EmbeddedCommandName.CHAT_DELETE_MESSAGE, payload: options });
	}

	waitingParticipantAdmit(options: MeetWaitingParticipantDecisionOptions): void {
		this.post({ command: EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT, payload: options });
	}

	waitingParticipantAdmitAll(): void {
		this.post({ command: EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL });
	}

	waitingParticipantReject(options: MeetWaitingParticipantDecisionOptions): void {
		this.post({ command: EmbeddedCommandName.WAITING_PARTICIPANT_REJECT, payload: options });
	}

	waitingParticipantRejectAll(): void {
		this.post({ command: EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL });
	}

	broadcastStart(options: MeetBroadcastStartOptions): void {
		this.post({ command: EmbeddedCommandName.BROADCAST_START, payload: options });
	}

	broadcastStop(options: MeetBroadcastStopOptions): void {
		this.post({ command: EmbeddedCommandName.BROADCAST_STOP, payload: options });
	}

	broadcastStopAll(): void {
		this.post({ command: EmbeddedCommandName.BROADCAST_STOP_ALL });
	}

	// ── Deprecated command names ────────────────────────────────────────────
	// These post the OLD wire strings on purpose: they are how the e2e checks that a host
	// still on 3.8.0 keeps working. They are not forwarders to the canonical methods, since
	// what is under test is the name that travels over `postMessage`.

	/** @deprecated Sends the 3.8.0 `endMeeting` command. Removed in 3.12.0. */
	legacyEndMeeting(): void {
		this.post({ command: EmbeddedCommandName.END_MEETING });
	}

	/** @deprecated Sends the 3.8.0 `leaveRoom` command. Removed in 3.12.0. */
	legacyLeaveRoom(): void {
		this.post({ command: EmbeddedCommandName.LEAVE_ROOM });
	}

	/** @deprecated Sends the 3.8.0 `kickParticipant` command. Removed in 3.12.0. */
	legacyKickParticipant(participantIdentity: string): void {
		this.post({ command: EmbeddedCommandName.KICK_PARTICIPANT, payload: { participantIdentity } });
	}

	private handleMessage(event: MessageEvent): void {
		// Only trust messages coming from the iframe's own origin. No wildcard bypass:
		// if the origin is unknown, `targetOrigin` is empty and nothing is accepted.
		if (!this.targetOrigin || event.origin !== this.targetOrigin) {
			return;
		}

		const message = event.data as EmbeddedEvent | undefined;
		if (!message || typeof message.event !== 'string') {
			return;
		}

		this.onEvent?.(message);
	}

	/** Resolve the iframe's origin, deriving it from `src` when not given explicitly. */
	private resolveTargetOrigin(iframe: HTMLIFrameElement, explicit: string): string {
		if (explicit && explicit !== '*') {
			return explicit;
		}
		try {
			const origin = new URL(iframe.src, window.location.href).origin;
			return origin && origin !== 'null' ? origin : '';
		} catch {
			return '';
		}
	}

	private post(message: EmbeddedCommand): void {
		if (!this.targetOrigin) {
			return;
		}
		this.iframe?.contentWindow?.postMessage(message, this.targetOrigin);
	}
}
