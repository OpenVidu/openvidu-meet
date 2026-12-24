import {
	DestroyRef,
	effect,
	EnvironmentProviders,
	inject,
	provideAppInitializer,
	Service,
	signal
} from '@angular/core';
import {
	deprecatedEmbeddedEventAliasOf,
	EmbeddedCommand,
	EmbeddedCommandName,
	EmbeddedCommandPayloadFor,
	EmbeddedEvent,
	MeetParticipantModerationAction,
	resolveEmbeddedCommandName
} from '@openvidu-meet/typings';
import { LoggerService } from '../../../shared/services/logger.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import type { EmbeddedCommandService } from './embedded-command.service';
import { EmbeddedEventBusService } from './embedded-event-bus.service';

/**
 * `postMessage` transport for the embedded **iframe** integration, started with the app so the
 * iframe listens and relays events on every screen.
 *
 * When Meet is loaded inside a cross-document `<iframe>`, the
 * host page drives it over `window.postMessage` instead of element methods/DOM
 * events. This service is the only iframe-specific piece: it is a thin adapter that
 * delegates to the already-centralized API so the iframe exposes the *same* public
 * surface as the webcomponent:
 *
 * - **Commands** (host → app) are forwarded to the {@link EmbeddedCommandService} the meeting page
 *   attaches, which checks the permission and meeting phase each command declares. Before it is
 *   attached no command can run, so each is rejected with the phase warning.
 * - **Events** (app → host) are drained from {@link EmbeddedEventBusService.events}
 *   (the shared lifecycle-event queue, canonical names only) and relayed as `postMessage` events —
 *   each canonical event is followed by a second post under its deprecated 3.8.0 name, if it has
 *   one, so a host on the old wire format keeps working during the deprecation window.
 */
@Service()
export class IframeBridgeService {
	private readonly eventBus = inject(EmbeddedEventBusService);
	private readonly runtimeConfig = inject(RuntimeConfigService);
	private readonly log = inject(LoggerService).get('IframeBridgeService');

	private commandService: EmbeddedCommandService | undefined;
	private initialized = false;
	private readonly boundHandleMessage = (event: MessageEvent): void => {
		void this.handleMessage(event);
	};

	/** Trusted parent origin, resolved once when the bridge starts; empty until then. */
	private readonly parentDomain = signal('');

	/** Set when the bridge refuses to open: nobody will ever consume the events, so they are dropped. */
	private readonly refused = signal(false);

	/**
	 * Relays queued lifecycle events to the host. Gated on the trusted parent
	 * origin: until it is resolved (when the bridge starts) events stay queued.
	 * Setting `parentDomain` re-runs this effect and flushes them. A bridge that refused to
	 * open drops every event instead.
	 */
	private readonly eventRelayEffect = effect(() => {
		const queued = this.eventBus.events();
		const target = this.parentDomain();

		if (this.refused()) {
			this.eventBus.drain();
			return;
		}

		if (!this.initialized || !target || queued.length === 0) {
			return;
		}

		for (const event of this.eventBus.drain()) {
			this.relayEventToParent(event);
		}
	});

	constructor() {
		// Detach the global message listener when the root injector is torn down.
		inject(DestroyRef).onDestroy(() => window.removeEventListener('message', this.boundHandleMessage));
	}

	/** Hands the bridge the command service of the meeting page; commands run through it from then on. */
	attachCommands(commandService: EmbeddedCommandService): void {
		this.commandService = commandService;
	}

	/**
	 * Starts the iframe bridge. No-op unless running inside an iframe, so the app startup
	 * can call it unconditionally. Resolves the trusted parent origin
	 * up front (no handshake); if it cannot be determined the bridge stays closed
	 * rather than falling back to a wildcard.
	 */
	initialize(): void {
		if (this.initialized || !this.runtimeConfig.isIframeMode()) {
			return;
		}

		const parentOrigin = this.resolveParentOrigin();

		if (!parentOrigin) {
			// Without a concrete parent origin we can neither validate inbound commands nor
			// safely target outbound events, so we refuse to open the bridge instead of
			// trusting/posting to '*'.
			this.log.e('Could not determine the parent origin; iframe bridge not started.');
			this.refused.set(true);
			return;
		}

		this.log.d(`Initializing iframe bridge (trusted parent origin: ${parentOrigin})...`);
		this.initialized = true;
		this.parentDomain.set(parentOrigin);
		window.addEventListener('message', this.boundHandleMessage);
	}

	/**
	 * Resolves the trusted parent origin without a handshake. Prefers
	 * `location.ancestorOrigins` (browser-stamped and unforgeable, available in
	 * Chromium/WebKit); falls back to the `document.referrer` origin (e.g. Firefox).
	 * Returns `''` when neither yields a usable origin, leaving the bridge closed.
	 */
	private resolveParentOrigin(): string {
		const ancestors = window.location.ancestorOrigins;
		const fromAncestors = ancestors && ancestors.length > 0 ? ancestors[0] : '';

		if (fromAncestors && fromAncestors !== 'null') {
			return fromAncestors;
		}

		if (document.referrer) {
			try {
				const origin = new URL(document.referrer).origin;
				return origin && origin !== 'null' ? origin : '';
			} catch {
				return '';
			}
		}

		return '';
	}

	private async handleMessage(event: MessageEvent): Promise<void> {
		const message = event.data as EmbeddedCommand | undefined;

		if (!message || typeof message.command !== 'string') {
			return;
		}

		// Reject anything not coming from the trusted parent origin (resolved at start).
		if (event.origin !== this.parentDomain()) {
			this.log.w(`Ignoring message from untrusted origin: ${event.origin}`);
			return;
		}

		// Hosts written against 3.8.0 post the deprecated names; resolving up front means the
		// switch only ever deals with canonical ones, and adding a future alias is a typings
		// change alone. This resolve call is itself removed in 3.12.0 along with the aliases —
		// see resolveEmbeddedCommandName's own @deprecated tag.
		const command = resolveEmbeddedCommandName(message.command);
		const commandService = this.commandService;

		if (!Object.values(EmbeddedCommandName).includes(command)) {
			return;
		}

		if (!commandService) {
			this.log.w(`${command} rejected: not available in the current meeting phase`);
			return;
		}

		switch (command) {
			case EmbeddedCommandName.MEETING_END:
				await commandService.meetingEnd();
				break;
			case EmbeddedCommandName.MEETING_LEAVE:
				await commandService.meetingLeave();
				break;

			case EmbeddedCommandName.PARTICIPANT_KICK: {
				// Resolving the name discards the discriminant, so narrow on the payload's presence
				// instead — only the payload-carrying commands have one.
				const payload = 'payload' in message ? message.payload : undefined;
				const participantIdentity =
					payload && 'participantIdentity' in payload ? payload.participantIdentity : undefined;

				if (!participantIdentity) {
					this.log.e('participantKick command received without a participantIdentity');
					return;
				}

				await commandService.participantKick(participantIdentity);
				break;
			}

			case EmbeddedCommandName.PARTICIPANT_MUTE: {
				const payload = 'payload' in message ? message.payload : undefined;
				const participantIdentity =
					payload && 'participantIdentity' in payload ? payload.participantIdentity : undefined;
				const media = payload && 'media' in payload ? payload.media : undefined;

				if (!participantIdentity || !media) {
					this.log.e('participantMute command received without a participantIdentity or media');
					return;
				}

				await commandService.participantMute(participantIdentity, media);
				break;
			}

			case EmbeddedCommandName.PARTICIPANT_MUTE_ALL: {
				const payload = 'payload' in message ? message.payload : undefined;
				const media = payload && 'media' in payload ? payload.media : undefined;

				if (!media) {
					this.log.e('participantMuteAll command received without media');
					return;
				}

				await commandService.participantMuteAll(media);
				break;
			}

			case EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE: {
				const payload = 'payload' in message ? message.payload : undefined;
				const participantIdentity =
					payload && 'participantIdentity' in payload ? payload.participantIdentity : undefined;
				const requestedAction = payload && 'action' in payload ? payload.action : undefined;
				const action = Object.values(MeetParticipantModerationAction).find(
					(known) => known === requestedAction
				);

				if (!participantIdentity || !action) {
					this.log.e(
						'participantUpdateRole command received without a participantIdentity or a valid action'
					);
					return;
				}

				await commandService.participantUpdateRole(participantIdentity, action);
				break;
			}

			case EmbeddedCommandName.MEDIA_TOGGLE_AUDIO:
				await commandService.mediaToggleAudio(this.extractActivePayload(message));
				break;

			case EmbeddedCommandName.MEDIA_TOGGLE_VIDEO:
				await commandService.mediaToggleVideo(this.extractActivePayload(message));
				break;

			case EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE:
				await commandService.mediaToggleScreenShare(this.extractActivePayload(message));
				break;

			case EmbeddedCommandName.RECORDING_START:
				await commandService.recordingStart();
				break;

			case EmbeddedCommandName.RECORDING_STOP:
				await commandService.recordingStop();
				break;

			case EmbeddedCommandName.PARTICIPANT_RAISE_HAND:
				await commandService.participantRaiseHand();
				break;

			case EmbeddedCommandName.PARTICIPANT_LOWER_HAND: {
				const payload = 'payload' in message ? message.payload : undefined;
				const participantIdentity =
					payload && 'participantIdentity' in payload ? payload.participantIdentity : undefined;

				await commandService.participantLowerHand(participantIdentity);
				break;
			}

			case EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS:
				await commandService.participantLowerAllHands();
				break;

			case EmbeddedCommandName.PARTICIPANT_SEND_REACTION: {
				const payload = 'payload' in message ? message.payload : undefined;
				const reaction = payload && 'reaction' in payload ? payload.reaction : undefined;

				if (!reaction) {
					this.log.e('participantSendReaction command received without a reaction');
					return;
				}

				await commandService.participantSendReaction(reaction);
				break;
			}

			case EmbeddedCommandName.CHAT_SEND_MESSAGE: {
				const payload = ('payload' in message ? message.payload : undefined) as Parameters<
					typeof commandService.chatSendMessage
				>[0];

				await commandService.chatSendMessage(payload);
				break;
			}

			case EmbeddedCommandName.CHAT_ADD_REACTION: {
				const options = this.extractReactionPayload(message);

				if (options) await commandService.chatAddReaction(options);

				break;
			}

			case EmbeddedCommandName.CHAT_REMOVE_REACTION: {
				const options = this.extractReactionPayload(message);

				if (options) await commandService.chatRemoveReaction(options);

				break;
			}

			case EmbeddedCommandName.CHAT_EDIT_MESSAGE: {
				const { messageId, text } = (('payload' in message ? message.payload : undefined) ?? {}) as Partial<
					EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>
				>;

				if (!messageId || text === undefined) {
					this.log.e('chatEditMessage command received without a messageId and a text');
					return;
				}

				await commandService.chatEditMessage({ messageId, text });
				break;
			}

			case EmbeddedCommandName.CHAT_DELETE_MESSAGE: {
				const { messageId } = (('payload' in message ? message.payload : undefined) ?? {}) as Partial<
					EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>
				>;

				if (!messageId) {
					this.log.e('chatDeleteMessage command received without a messageId');
					return;
				}

				await commandService.chatDeleteMessage({ messageId });
				break;
			}

			case EmbeddedCommandName.BROADCAST_START: {
				const payload = 'payload' in message ? message.payload : undefined;
				const destinationIds = payload && 'destinationIds' in payload ? payload.destinationIds : undefined;
				const destinations = payload && 'destinations' in payload ? payload.destinations : undefined;
				await commandService.broadcastStart({ destinationIds, destinations });
				break;
			}

			case EmbeddedCommandName.BROADCAST_STOP: {
				const payload = 'payload' in message ? message.payload : undefined;
				const broadcastId = payload && 'broadcastId' in payload ? payload.broadcastId : undefined;

				if (!broadcastId) {
					this.log.e('broadcastStop command received without a broadcastId');
					return;
				}

				await commandService.broadcastStop({ broadcastId });
				break;
			}

			case EmbeddedCommandName.BROADCAST_STOP_ALL:
				await commandService.broadcastStopAll();
				break;

			case EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT: {
				const participantIdentity = this.extractWaitingParticipantIdentity(command, message);

				if (participantIdentity) await commandService.waitingParticipantAdmit({ participantIdentity });

				break;
			}

			case EmbeddedCommandName.WAITING_PARTICIPANT_REJECT: {
				const participantIdentity = this.extractWaitingParticipantIdentity(command, message);

				if (participantIdentity) await commandService.waitingParticipantReject({ participantIdentity });

				break;
			}

			case EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL:
				await commandService.waitingParticipantAdmitAll();
				break;

			case EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL:
				await commandService.waitingParticipantRejectAll();
				break;

			default:
				break;
		}
	}

	/** Reads the `participantIdentity` a waiting participant command names, logging its absence. */
	private extractWaitingParticipantIdentity(
		command: EmbeddedCommandName,
		message: EmbeddedCommand
	): string | undefined {
		const payload = 'payload' in message ? message.payload : undefined;
		const participantIdentity =
			payload && 'participantIdentity' in payload ? payload.participantIdentity : undefined;

		if (!participantIdentity) this.log.e(`${command} command received without a participantIdentity`);

		return participantIdentity;
	}

	private extractReactionPayload(
		message: EmbeddedCommand
	): EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION> | undefined {
		const { messageId, reaction } = (('payload' in message ? message.payload : undefined) ?? {}) as Partial<
			EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION>
		>;

		if (!messageId || !reaction) {
			this.log.e(`${message.command} command received without a messageId and a reaction`);
			return undefined;
		}

		return { messageId, reaction };
	}

	/**
	 * Reads the optional `active` flag of a media toggle command message: absent payload (or
	 * flag) means "toggle".
	 */
	private extractActivePayload(message: EmbeddedCommand): boolean | undefined {
		const payload = 'payload' in message ? message.payload : undefined;
		const active = payload && 'active' in payload ? payload.active : undefined;
		return typeof active === 'boolean' ? active : undefined;
	}

	/**
	 * Posts a lifecycle event to the trusted parent origin, then posts it again under its
	 * deprecated 3.8.0 name if it has one. The event bus only ever queues canonical events, so a
	 * host still on the old wire format would see nothing without this second post; a host
	 * listening for both names receives the event twice (documented in `webcomponent/CLAUDE.md`).
	 */
	private relayEventToParent(event: EmbeddedEvent): void {
		const targetOrigin = this.parentDomain();

		if (!this.initialized || !targetOrigin) {
			return;
		}

		this.log.d('Relaying event to parent:', event);
		window.parent.postMessage(event, targetOrigin);

		// Removed in 3.12.0 along with EMBEDDED_EVENT_ALIASES: deprecatedEmbeddedEventAliasOf will
		// always return undefined once the 3.8.0 event names leave the typings, so this whole
		// second post goes away with it.
		const legacyEventName = deprecatedEmbeddedEventAliasOf(event.event);

		if (legacyEventName) {
			window.parent.postMessage({ ...event, event: legacyEventName }, targetOrigin);
		}
	}
}

/** Starts the iframe bridge with the application. Every application shell built on the library lists it. */
export function provideEmbeddedIframeBridge(): EnvironmentProviders {
	return provideAppInitializer(() => inject(IframeBridgeService).initialize());
}
