import { computed, inject, Injectable, signal } from '@angular/core';
import {
	EmbeddedCommandName,
	EmbeddedCommandPayloadFor,
	EmbeddedCommandResult,
	EmbeddedEventName,
	EmbeddedEventPayloadFor,
	MeetBroadcastStartOptions,
	MeetBroadcastStopOptions,
	MeetChatMessageMention,
	MeetWaitingParticipantDecisionOptions,
	MeetParticipantModerationAction,
	MeetParticipantMuteOptions,
	MeetReaction
} from '@openvidu-meet/typings';
import { Integration, TriState, toOptionalBoolean } from '../models';
import type { OpenViduMeetElement } from '../openvidu-meet-element';
import { BroadcastRosterService } from './broadcast-roster';
import { EventLogService } from './event-log';
import { IframeHostService } from './iframe-host';

/** The call's arguments as the log prints them: `()` for no options. */
export const optionsArgs = (options: object): string =>
	Object.keys(options).length ? `(${JSON.stringify(options)})` : '()';

const toggled = (ids: string[], id: string): string[] =>
	ids.includes(id) ? ids.filter((current) => current !== id) : [...ids, id];

type JoinedHandler = (eventPayload: EmbeddedEventPayloadFor<EmbeddedEventName.JOINED>) => void;

/**
 * Sends the embedded API's commands to whichever transport is mounted, and logs
 * each one. Both transports expose the same command surface — the webcomponent
 * element directly, the iframe through `postMessage` — so every method here is
 * the same call routed two ways.
 *
 * The shared arguments (target identity, muted devices, explicit `active`) live
 * here too, because they belong to the commands rather than to the mount config.
 */
@Injectable({ providedIn: 'root' })
export class MeetCommandsService {
	private readonly iframeHost = inject(IframeHostService);
	private readonly log = inject(EventLogService);
	private readonly broadcastRoster = inject(BroadcastRosterService);

	/** Participant addressed by `participantKick()`, `participantUpdateRole()`, `participantMute()`, `waitingParticipantAdmit()` and `waitingParticipantReject()`. */
	readonly participantIdentity = signal('');
	/** Devices the two moderation-mute commands turn off; any combination is a valid request. */
	readonly muteAudio = signal(true);
	readonly muteVideo = signal(false);
	readonly muteScreenShare = signal(false);
	/** Explicit `active` for the media toggles. `''` toggles instead. */
	readonly mediaActive = signal<TriState>('');
	/** Text `chatSendMessage()` sends. */
	readonly chatText = signal('');
	/** Message `chatSendMessage()` replies to, by its `messageId`; blank sends no reply. */
	readonly chatReplyMessageId = signal('');
	/** Sender of the message `chatSendMessage()` replies to, as its `replyTo.participantIdentity`; blank names none. */
	readonly chatReplySenderIdentity = signal('');
	/** JSON list of mentions `chatSendMessage()` sends; blank sends none, text that is not JSON is sent as typed. */
	readonly chatMentions = signal('');
	/** Message `chatReactToMessage()` reacts to, by its `messageId`. */
	readonly chatReactMessageId = signal('');
	/** Sender of the message `chatReactToMessage()` reacts to; blank names none. */
	readonly chatReactSenderIdentity = signal('');
	/** Reaction `chatReactToMessage()` adds or removes, typed freely so a value that is not one can be sent. */
	readonly chatReaction = signal<string>(MeetReaction.THUMBS_UP);
	/** Whether `chatReactToMessage()` removes the reaction instead of adding it. */
	readonly chatReactRemove = signal(false);
	/** Message `chatEditMessage()` edits, by its `messageId`. */
	readonly chatEditMessageId = signal('');
	/** New text `chatEditMessage()` gives the message. */
	readonly chatEditText = signal('');
	/** JSON list of mentions `chatEditMessage()` replaces the current ones with; blank leaves them as they are. */
	readonly chatEditMentions = signal('');
	/** Message `chatDeleteMessage()` deletes, by its `messageId`. */
	readonly chatDeleteMessageId = signal('');
	/** Sender of the message `chatDeleteMessage()` deletes; blank names none. */
	readonly chatDeleteSenderIdentity = signal('');
	/** Whether `broadcastStart()` names its room destinations; off, `destinationIds` is omitted. */
	readonly broadcastPickDestinations = signal(false);
	/** Room destinations `broadcastStart()` names when picking them; none picked sends `[]`. */
	readonly broadcastDestinationIds = signal<string[]>([]);
	/** A destination for this meeting only, sent in `destinations` when it has a URL. */
	readonly broadcastExtraName = signal('');
	readonly broadcastExtraUrl = signal('');
	/** The running broadcast `broadcastStop()` names. */
	private readonly broadcastStopPick = signal<string | undefined>(undefined);
	readonly broadcastStopId = computed(() => {
		const picked = this.broadcastStopPick();
		return this.broadcastRoster.broadcasts().some(({ broadcastId }) => broadcastId === picked) ? picked : undefined;
	});
	readonly broadcastStopOptions = computed<Partial<MeetBroadcastStopOptions>>(() => {
		const broadcastId = this.broadcastStopId();
		return broadcastId ? { broadcastId } : {};
	});
	readonly broadcastStartOptions = computed<MeetBroadcastStartOptions>(() => {
		const url = this.broadcastExtraUrl().trim();
		return {
			...(this.broadcastPickDestinations() && { destinationIds: this.broadcastDestinationIds() }),
			...(url && { destinations: [{ name: this.broadcastExtraName().trim() || 'Testapp', url }] })
		};
	});
	/** Whether an `on("joined")` handler is currently registered. */
	readonly joinedListenerRegistered = signal(false);

	private integration: Integration = 'webcomponent';
	private element: OpenViduMeetElement | null = null;
	private onJoinedHandler: JoinedHandler | null = null;

	/**
	 * Points the commands at the mounted transport. The shell calls this whenever
	 * the integration changes or the element remounts; any handler registered on a
	 * previous element is dropped with it.
	 */
	useTransport(integration: Integration, element: OpenViduMeetElement | null): void {
		if (this.element !== element) {
			this.onJoinedHandler = null;
			this.joinedListenerRegistered.set(false);
		}

		this.integration = integration;
		this.element = element;
	}

	// ── Meeting ─────────────────────────────────────────────────────────────

	meetingEnd(): void {
		this.dispatch(
			'meetingEnd',
			() => this.iframeHost.meetingEnd(),
			(element) => element.meetingEnd()
		);
		this.log.command('meetingEnd', '()');
	}

	meetingLeave(): void {
		this.dispatch(
			'meetingLeave',
			() => this.iframeHost.meetingLeave(),
			(element) => element.meetingLeave()
		);
		this.log.command('meetingLeave', '()');
	}

	// ── Participant moderation ──────────────────────────────────────────────

	participantKick(): void {
		const identity = this.requireIdentity('participantKick');

		if (!identity) return;

		this.dispatch(
			'participantKick',
			() => this.iframeHost.participantKick(identity),
			(element) => element.participantKick(identity)
		);
		this.log.command('participantKick', `("${identity}")`);
	}

	participantUpdateRole(action: MeetParticipantModerationAction): void {
		const identity = this.requireIdentity('participantUpdateRole');

		if (!identity) return;

		this.dispatch(
			'participantUpdateRole',
			() => this.iframeHost.participantUpdateRole(identity, action),
			(element) => element.participantUpdateRole(identity, action)
		);
		this.log.command('participantUpdateRole', `("${identity}", "${action}")`);
	}

	participantMute(): void {
		const identity = this.requireIdentity('participantMute');
		const media = this.muteOptions('participantMute');

		if (!identity || !media) return;

		this.dispatch(
			'participantMute',
			() => this.iframeHost.participantMute(identity, media),
			(element) => element.participantMute(identity, media)
		);
		this.log.command('participantMute', `("${identity}", ${JSON.stringify(media)})`);
	}

	participantMuteAll(): void {
		const media = this.muteOptions('participantMuteAll');

		if (!media) return;

		this.dispatch(
			'participantMuteAll',
			() => this.iframeHost.participantMuteAll(media),
			(element) => element.participantMuteAll(media)
		);
		this.log.command('participantMuteAll', `(${JSON.stringify(media)})`);
	}

	// ── Local media ─────────────────────────────────────────────────────────

	mediaToggleAudio(): void {
		const active = toOptionalBoolean(this.mediaActive());
		this.dispatch(
			'mediaToggleAudio',
			() => this.iframeHost.mediaToggleAudio(active),
			(element) => element.mediaToggleAudio(active)
		);
		this.log.command('mediaToggleAudio', `(${active ?? ''})`);
	}

	mediaToggleVideo(): void {
		const active = toOptionalBoolean(this.mediaActive());
		this.dispatch(
			'mediaToggleVideo',
			() => this.iframeHost.mediaToggleVideo(active),
			(element) => element.mediaToggleVideo(active)
		);
		this.log.command('mediaToggleVideo', `(${active ?? ''})`);
	}

	mediaToggleScreenShare(): void {
		const active = toOptionalBoolean(this.mediaActive());
		this.dispatch(
			'mediaToggleScreenShare',
			() => this.iframeHost.mediaToggleScreenShare(active),
			(element) => element.mediaToggleScreenShare(active)
		);
		this.log.command('mediaToggleScreenShare', `(${active ?? ''})`);
	}

	// ── Recording ───────────────────────────────────────────────────────────

	recordingStart(): void {
		this.dispatch(
			'recordingStart',
			() => this.iframeHost.recordingStart(),
			(element) => element.recordingStart()
		);
		this.log.command('recordingStart', '()');
	}

	recordingStop(): void {
		this.dispatch(
			'recordingStop',
			() => this.iframeHost.recordingStop(),
			(element) => element.recordingStop()
		);
		this.log.command('recordingStop', '()');
	}

	// ── Raise hand ──────────────────────────────────────────────────────────

	participantRaiseHand(): void {
		this.dispatch(
			'participantRaiseHand',
			() => this.iframeHost.participantRaiseHand(),
			(element) => element.participantRaiseHand()
		);
		this.log.command('participantRaiseHand', '()');
	}

	/** Lowers the hand of the participant identity above, or the own hand when it is empty. */
	participantLowerHand(): void {
		const identity = this.participantIdentity().trim() || undefined;
		this.dispatch(
			'participantLowerHand',
			() => this.iframeHost.participantLowerHand(identity),
			(element) => element.participantLowerHand(identity)
		);
		this.log.command('participantLowerHand', identity ? `("${identity}")` : '()');
	}

	participantLowerAllHands(): void {
		this.dispatch(
			'participantLowerAllHands',
			() => this.iframeHost.participantLowerAllHands(),
			(element) => element.participantLowerAllHands()
		);
		this.log.command('participantLowerAllHands', '()');
	}

	// ── Waiting participants ────────────────────────────────────────────────

	waitingParticipantAdmit(): void {
		const participantIdentity = this.requireIdentity('waitingParticipantAdmit');

		if (!participantIdentity) return;

		const options: MeetWaitingParticipantDecisionOptions = { participantIdentity };
		this.dispatch(
			'waitingParticipantAdmit',
			() => this.iframeHost.waitingParticipantAdmit(options),
			(element) => element.waitingParticipantAdmit(options)
		);
		this.log.command('waitingParticipantAdmit', optionsArgs(options));
	}

	waitingParticipantAdmitAll(): void {
		this.dispatch(
			'waitingParticipantAdmitAll',
			() => this.iframeHost.waitingParticipantAdmitAll(),
			(element) => element.waitingParticipantAdmitAll()
		);
		this.log.command('waitingParticipantAdmitAll', '()');
	}

	waitingParticipantReject(): void {
		const participantIdentity = this.requireIdentity('waitingParticipantReject');

		if (!participantIdentity) return;

		const options: MeetWaitingParticipantDecisionOptions = { participantIdentity };
		this.dispatch(
			'waitingParticipantReject',
			() => this.iframeHost.waitingParticipantReject(options),
			(element) => element.waitingParticipantReject(options)
		);
		this.log.command('waitingParticipantReject', optionsArgs(options));
	}

	waitingParticipantRejectAll(): void {
		this.dispatch(
			'waitingParticipantRejectAll',
			() => this.iframeHost.waitingParticipantRejectAll(),
			(element) => element.waitingParticipantRejectAll()
		);
		this.log.command('waitingParticipantRejectAll', '()');
	}

	// ── Reactions ───────────────────────────────────────────────────────────

	participantSendReaction(reaction: MeetReaction): void {
		this.dispatch(
			'participantSendReaction',
			() => this.iframeHost.participantSendReaction(reaction),
			(element) => element.participantSendReaction(reaction)
		);
		this.log.command('participantSendReaction', `("${reaction}")`);
	}

	// ── Chat ────────────────────────────────────────────────────────────────

	chatSendMessage(): void {
		const replyTo = this.chatReplyMessageId();
		const message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE> = {
			text: this.chatText(),
			...(replyTo && { replyTo: { messageId: replyTo, ...this.senderOf(this.chatReplySenderIdentity()) } }),
			...this.mentionsOf(this.chatMentions())
		};

		this.dispatch(
			'chatSendMessage',
			() => this.iframeHost.chatSendMessage(message),
			(element) => element.chatSendMessage(message)
		);
		this.log.command('chatSendMessage', `(${JSON.stringify(message)})`);
	}

	/** The `mentions` a field gives a command: its JSON, or the text itself when it is not JSON so a malformed value can be sent. */
	private mentionsOf(field: string): { mentions?: MeetChatMessageMention[] } {
		if (!field.trim()) return {};

		try {
			return { mentions: JSON.parse(field) };
		} catch {
			return { mentions: field as unknown as MeetChatMessageMention[] };
		}
	}

	/** The `participantIdentity` a field gives a command, left out when blank. */
	private senderOf(field: string): { participantIdentity?: string } {
		return field.trim() ? { participantIdentity: field.trim() } : {};
	}

	chatReactToMessage(): void {
		const options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REACT_TO_MESSAGE> = {
			messageId: this.chatReactMessageId(),
			...this.senderOf(this.chatReactSenderIdentity()),
			reaction: this.chatReaction() as MeetReaction,
			remove: this.chatReactRemove()
		};

		this.dispatch(
			'chatReactToMessage',
			() => this.iframeHost.chatReactToMessage(options),
			(element) => element.chatReactToMessage(options)
		);
		this.log.command('chatReactToMessage', `(${JSON.stringify(options)})`);
	}

	chatEditMessage(): void {
		const options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE> = {
			messageId: this.chatEditMessageId(),
			text: this.chatEditText(),
			...this.mentionsOf(this.chatEditMentions())
		};

		this.dispatch(
			'chatEditMessage',
			() => this.iframeHost.chatEditMessage(options),
			(element) => element.chatEditMessage(options)
		);
		this.log.command('chatEditMessage', `(${JSON.stringify(options)})`);
	}

	chatDeleteMessage(): void {
		const options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE> = {
			messageId: this.chatDeleteMessageId(),
			...this.senderOf(this.chatDeleteSenderIdentity())
		};

		this.dispatch(
			'chatDeleteMessage',
			() => this.iframeHost.chatDeleteMessage(options),
			(element) => element.chatDeleteMessage(options)
		);
		this.log.command('chatDeleteMessage', `(${JSON.stringify(options)})`);
	}

	// ── Live broadcast ──────────────────────────────────────────────────────

	toggleBroadcastDestination(destinationId: string): void {
		this.broadcastDestinationIds.update((ids) => toggled(ids, destinationId));
	}

	pickBroadcastStop(broadcastId: string): void {
		this.broadcastStopPick.set(broadcastId);
	}

	broadcastStart(): void {
		const options = this.broadcastStartOptions();
		this.dispatch(
			'broadcastStart',
			() => this.iframeHost.broadcastStart(options),
			(element) => element.broadcastStart(options)
		);
		this.log.command('broadcastStart', optionsArgs(options));
	}

	broadcastStop(): void {
		const { broadcastId } = this.broadcastStopOptions();

		if (!broadcastId) {
			this.log.warning('broadcastStop', 'pick a running broadcast');
			return;
		}

		const options = { broadcastId };
		this.dispatch(
			'broadcastStop',
			() => this.iframeHost.broadcastStop(options),
			(element) => element.broadcastStop(options)
		);
		this.log.command('broadcastStop', optionsArgs(options));
	}

	broadcastStopAll(): void {
		this.dispatch(
			'broadcastStopAll',
			() => this.iframeHost.broadcastStopAll(),
			(element) => element.broadcastStopAll()
		);
		this.log.command('broadcastStopAll', '()');
	}

	// ── Deprecated 3.8.0 spellings ──────────────────────────────────────────
	// Same actions under the old names, so the e2e can prove a host that never
	// migrates keeps working until 3.12.0.

	/** @deprecated Sends the 3.8.0 `endMeeting` command. Removed in 3.12.0. */
	legacyEndMeeting(): void {
		this.dispatch(
			'endMeeting',
			() => this.iframeHost.legacyEndMeeting(),
			(element) => element.endMeeting()
		);
		this.log.command('endMeeting', '() [deprecated]');
	}

	/** @deprecated Sends the 3.8.0 `leaveRoom` command. Removed in 3.12.0. */
	legacyLeaveRoom(): void {
		this.dispatch(
			'leaveRoom',
			() => this.iframeHost.legacyLeaveRoom(),
			(element) => element.leaveRoom()
		);
		this.log.command('leaveRoom', '() [deprecated]');
	}

	/** @deprecated Sends the 3.8.0 `kickParticipant` command. Removed in 3.12.0. */
	legacyKickParticipant(): void {
		const identity = this.requireIdentity('kickParticipant');

		if (!identity) return;

		this.dispatch(
			'kickParticipant',
			() => this.iframeHost.legacyKickParticipant(identity),
			(element) => element.kickParticipant(identity)
		);
		this.log.command('kickParticipant', `("${identity}") [deprecated]`);
	}

	// ── on / once / off (webcomponent element only) ─────────────────────────

	registerJoinedListener(): void {
		const element = this.requireElement();

		if (!element) return;

		if (this.onJoinedHandler) {
			this.log.warning('on("joined")', 'a handler is already registered, call off first');
			return;
		}

		this.onJoinedHandler = (payload) => this.log.info('on("joined")', `identity: ${payload.participantIdentity}`);
		element.on(EmbeddedEventName.JOINED, this.onJoinedHandler);
		this.joinedListenerRegistered.set(true);
		this.log.command('on', '("joined", handler)');
	}

	registerJoinedListenerOnce(): void {
		const element = this.requireElement();

		if (!element) return;

		element.once(EmbeddedEventName.JOINED, (payload) =>
			this.log.info('once("joined")', `identity: ${payload.participantIdentity}`)
		);
		this.log.command('once', '("joined", handler)');
	}

	removeJoinedListener(): void {
		const element = this.requireElement();

		if (!element) return;

		if (!this.onJoinedHandler) {
			this.log.warning('off("joined")', 'no handler registered');
			return;
		}

		element.off(EmbeddedEventName.JOINED, this.onJoinedHandler);
		this.onJoinedHandler = null;
		this.joinedListenerRegistered.set(false);
		this.log.command('off', '("joined", handler)');
	}

	private requireElement(): OpenViduMeetElement | null {
		if (this.integration === 'webcomponent' && this.element) return this.element;

		this.log.warning('on / once / off', 'webcomponent only, and no element is mounted');
		return null;
	}

	/** The target identity, or `null` (with a reason in the console) when none is set. */
	private requireIdentity(command: string): string | null {
		const identity = this.participantIdentity().trim();

		if (!identity) {
			this.log.warning(command, 'set a target participant identity');
			return null;
		}

		return identity;
	}

	/**
	 * Builds the one-way mute options the moderation commands carry from the selected
	 * devices, or `null` when none is selected: the API requires at least one.
	 */
	private muteOptions(command: string): MeetParticipantMuteOptions | null {
		const media: MeetParticipantMuteOptions = {};

		if (this.muteAudio()) media.audioActive = false;

		if (this.muteVideo()) media.videoActive = false;

		if (this.muteScreenShare()) media.screenShareActive = false;

		if (Object.keys(media).length === 0) {
			this.log.warning(command, 'select at least one device to mute');
			return null;
		}

		return media;
	}

	/** Sends the command through the mounted transport; the element's result is logged, the iframe's command has none. */
	private dispatch(
		command: string,
		onIframe: () => void,
		onElement: (element: OpenViduMeetElement) => Promise<EmbeddedCommandResult<unknown>>
	): void {
		if (this.integration === 'iframe') {
			onIframe();
			return;
		}

		if (this.element) {
			void onElement(this.element).then((result) => this.log.result(command, result));
		}
	}
}
