import {
	afterNextRender,
	booleanAttribute,
	Component,
	computed,
	DestroyRef,
	effect,
	ElementRef,
	inject,
	input,
	output,
	ViewEncapsulation
} from '@angular/core';
import {
	AppCeMeetingComponent,
	ChangePasswordRequiredComponent,
	computeServerUrl,
	EmbeddedCommandService,
	EmbeddedEventBusService,
	EndMeetingComponent,
	ErrorComponent,
	LanguageService,
	LoginComponent,
	MeetingContextService,
	MeetingThemeService,
	NavigationErrorReason,
	RoomRecordingsComponent,
	RuntimeConfigService,
	ThemeService,
	ViewRecordingComponent,
	wcRouteFromAttributes,
	WcRouteName,
	WcRouterService
} from '@openvidu-meet/shared-components';
import {
	EmbeddedCommandName,
	EmbeddedCommandPayloadFor,
	EmbeddedCommandResult,
	EmbeddedEventName,
	EmbeddedEventPayloadFor,
	LeftEventReason,
	type EmbeddedEvent,
	type MeetBroadcastStartOptions,
	type MeetBroadcastStopOptions,
	type MeetChatMessage,
	type MeetWaitingParticipantDecisionOptions,
	type MeetParticipantModerationAction,
	type MeetParticipantMuteOptions,
	type MeetReaction,
	type WebComponentPropertyValues
} from '@openvidu-meet/typings';
import { ShadowBodyNodesService } from './shadow-dom/body-nodes.service';
import { ShadowOverlayContainer } from './shadow-dom/overlay-container.service';

/**
 * `booleanAttribute` with the third state kept: an attribute that was never set stays `undefined`
 * instead of collapsing to a default, so "the host said nothing" reaches whoever resolves precedence
 * as its own value. Otherwise identical, DOM strings included (`"false"` → `false`, bare → `true`).
 */
const optionalBooleanAttribute = (value: unknown): boolean | undefined =>
	value === undefined || value === null ? undefined : booleanAttribute(value);

/**
 * Root component of the OpenVidu Meet web component. It maps host attributes/properties to a
 * {@link WcRoute}, drives the {@link WcRouterService} (which runs that route's guard and may
 * redirect), renders the route's component inside a shadow root, and bridges host events both ways.
 */
@Component({
	selector: 'app-root',
	imports: [
		AppCeMeetingComponent,
		ChangePasswordRequiredComponent,
		EndMeetingComponent,
		ErrorComponent,
		LoginComponent,
		RoomRecordingsComponent,
		ViewRecordingComponent
	],
	templateUrl: './app.html',
	styleUrls: ['./app.material.scss', './app.css'],
	encapsulation: ViewEncapsulation.ShadowDom,
	providers: [ShadowBodyNodesService],
	host: {
		'[attr.role]': '"application"',
		'[attr.aria-label]': '"OpenVidu Meet"',
		// The theme lives on the element, never on the host page's document.
		'[attr.data-theme]': 'themeService.isDark() ? "dark" : null',
		'[style]': 'meetingThemeService.appliedVariables()'
	}
})
export class App {
	/**
	 * The mount that currently owns the state shared through the root injector (router, meeting
	 * context). A host remounting `<openvidu-meet>` replaces the element rather than moving it, so the
	 * incoming instance can be constructed before the outgoing one is destroyed. Ownership makes the
	 * newest mount the only writer, so the outgoing instance's cleanup cannot clear what the incoming
	 * one has already set up.
	 */
	private static activeMount: App | null = null;

	// ── Injected dependencies ────────────────────────────────────────────────
	protected readonly themeService = inject(ThemeService);
	protected readonly meetingThemeService = inject(MeetingThemeService);
	protected readonly router = inject(WcRouterService);
	private readonly commandService = inject(EmbeddedCommandService);
	private readonly eventBus = inject(EmbeddedEventBusService);
	private readonly runtimeConfigService = inject(RuntimeConfigService);
	private readonly languageService = inject(LanguageService);
	private readonly meetingContext = inject(MeetingContextService);
	private readonly _elRef = inject(ElementRef);
	private readonly _destroyRef = inject(DestroyRef);
	private readonly _shadowBodyNodes = inject(ShadowBodyNodesService);
	private readonly _shadowOverlay = inject(ShadowOverlayContainer);

	// ── Host inputs (element attributes/properties) ──────────────────────────
	readonly roomUrl = input<string | undefined>(undefined);
	readonly recordingUrl = input<string | undefined>(undefined);
	readonly participantName = input<string | undefined>(undefined);
	readonly participantExternalId = input<string | undefined>(undefined);
	readonly participantMetadata = input<string | undefined>(undefined);
	// Tri-state: unset means "no opinion", so the room's own default applies; either value set takes
	// precedence over it. A plain `input(true, …)` cannot tell those two apart.
	readonly initialAudioActive = input(undefined, { transform: optionalBooleanAttribute });
	readonly initialVideoActive = input(undefined, { transform: optionalBooleanAttribute });
	readonly language = input<string | undefined>(undefined);
	// Tri-state like the two above: unset keeps the selectors, only an explicit `false` hides them.
	readonly showLanguageSelector = input(undefined, { transform: optionalBooleanAttribute });
	readonly e2eeKey = input<string | undefined>(undefined);
	readonly leaveRedirectUrl = input<string | undefined>(undefined);
	readonly showOnlyRecordings = input(false, { transform: booleanAttribute });
	readonly showRecording = input<string | undefined>(undefined);

	// ── Host outputs (element events) ────────────────────────────────────────
	// Canonical names, plus their deprecated 3.8.0 spellings dispatched alongside them (Angular
	// Elements derives each CustomEvent's name from its output() property name) — a host listening
	// to both receives the event twice until the alias is removed in 3.12.0.
	readonly meetingJoined = output<EmbeddedEventPayloadFor<EmbeddedEventName.MEETING_JOINED>>();
	readonly meetingLeft = output<EmbeddedEventPayloadFor<EmbeddedEventName.MEETING_LEFT>>();
	readonly participantJoined = output<EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_JOINED>>();
	readonly participantLeft = output<EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_LEFT>>();
	readonly participantRoleChanged = output<EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_ROLE_CHANGED>>();
	readonly mediaAudioStatusChanged = output<EmbeddedEventPayloadFor<EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED>>();
	readonly mediaVideoStatusChanged = output<EmbeddedEventPayloadFor<EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED>>();
	readonly mediaScreenShareStatusChanged =
		output<EmbeddedEventPayloadFor<EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED>>();
	readonly recordingStarted = output<EmbeddedEventPayloadFor<EmbeddedEventName.RECORDING_STARTED>>();
	readonly recordingUpdated = output<EmbeddedEventPayloadFor<EmbeddedEventName.RECORDING_UPDATED>>();
	readonly recordingEnded = output<EmbeddedEventPayloadFor<EmbeddedEventName.RECORDING_ENDED>>();
	readonly participantHandChanged = output<EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_HAND_CHANGED>>();
	readonly participantReactionSent = output<EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_REACTION_SENT>>();
	readonly chatMessageReceived = output<EmbeddedEventPayloadFor<EmbeddedEventName.CHAT_MESSAGE_RECEIVED>>();
	readonly chatMessageReactionsChanged =
		output<EmbeddedEventPayloadFor<EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED>>();
	readonly chatMessageUpdated = output<EmbeddedEventPayloadFor<EmbeddedEventName.CHAT_MESSAGE_UPDATED>>();
	readonly chatMessageDeleted = output<EmbeddedEventPayloadFor<EmbeddedEventName.CHAT_MESSAGE_DELETED>>();
	readonly broadcastStarted = output<EmbeddedEventPayloadFor<EmbeddedEventName.BROADCAST_STARTED>>();
	readonly broadcastUpdated = output<EmbeddedEventPayloadFor<EmbeddedEventName.BROADCAST_UPDATED>>();
	readonly broadcastEnded = output<EmbeddedEventPayloadFor<EmbeddedEventName.BROADCAST_ENDED>>();
	readonly waitingParticipantKnocked =
		output<EmbeddedEventPayloadFor<EmbeddedEventName.WAITING_PARTICIPANT_KNOCKED>>();
	readonly waitingParticipantListUpdated =
		output<EmbeddedEventPayloadFor<EmbeddedEventName.WAITING_PARTICIPANT_LIST_UPDATED>>();
	readonly waitingParticipantStatusChanged =
		output<EmbeddedEventPayloadFor<EmbeddedEventName.WAITING_PARTICIPANT_STATUS_CHANGED>>();
	readonly embeddedCloseRequested = output<void>();

	/** @deprecated Renamed to `meetingJoined`. Removed in 3.12.0. Dispatched alongside it. */
	readonly joined = output<EmbeddedEventPayloadFor<EmbeddedEventName.JOINED>>();
	/** @deprecated Renamed to `meetingLeft`. Removed in 3.12.0. Dispatched alongside it. */
	readonly left = output<EmbeddedEventPayloadFor<EmbeddedEventName.LEFT>>();
	/** @deprecated Renamed to `embeddedCloseRequested`. Removed in 3.12.0. Dispatched alongside it. */
	readonly closed = output<void>();

	// ── Derived state ────────────────────────────────────────────────────────
	private readonly inputs = computed<WebComponentPropertyValues>(() => ({
		roomUrl: this.roomUrl(),
		recordingUrl: this.recordingUrl(),
		participantName: this.participantName(),
		participantExternalId: this.participantExternalId(),
		participantMetadata: this.participantMetadata(),
		initialAudioActive: this.initialAudioActive(),
		initialVideoActive: this.initialVideoActive(),
		e2eeKey: this.e2eeKey(),
		leaveRedirectUrl: this.leaveRedirectUrl(),
		showOnlyRecordings: this.showOnlyRecordings(),
		showRecording: this.showRecording()
	}));

	// Per-view inputs, narrowed from the current route. Empty/undefined when the route doesn't carry them.
	protected readonly recordingId = computed<string>(() => {
		const r = this.router.currentRoute();
		return r?.name === WcRouteName.SINGLE_RECORDING ? r.params.recordingId : '';
	});

	protected readonly recordingSecret = computed<string>(() => {
		const r = this.router.currentRoute();
		return r?.name === WcRouteName.SINGLE_RECORDING ? (r.params.recordingSecret ?? '') : '';
	});

	protected readonly roomId = computed<string>(() => {
		const r = this.router.currentRoute();
		return r?.name === WcRouteName.ROOM_RECORDINGS ? r.params.roomId : '';
	});

	protected readonly redirectTo = computed<string>(() => {
		const r = this.router.currentRoute();
		return r?.name === WcRouteName.LOGIN || r?.name === WcRouteName.CHANGE_PASSWORD
			? (r.params.redirectTo ?? '')
			: '';
	});

	protected readonly disconnectedReason = computed<LeftEventReason | undefined>(() => {
		const r = this.router.currentRoute();
		return r?.name === WcRouteName.DISCONNECTED ? r.params.reason : undefined;
	});

	// Reason passed to `<ov-error>`. INVALID (bad/absent embed config) renders the general
	// embedded-error copy; the specific cause is logged to the console for the integrator.
	protected readonly errorReason = computed<NavigationErrorReason | null>(() => {
		const r = this.router.currentRoute();

		if (r?.name === WcRouteName.ERROR) return r.params.reason;

		if (r?.name === WcRouteName.INVALID) return NavigationErrorReason.EMBEDDED_ERROR;

		return null;
	});

	constructor() {
		// Claim the shared state before the effects below run, so the navigate effect always starts
		// from a clean router and reaches syncHomeRoute with no stored home: re-entering the same room
		// is then a navigation, not a no-op.
		App.activeMount = this;
		this.meetingContext.clearMeetingContext();
		this.router.reset();

		// ── Reactive wiring ──
		// Effect creation order is significant: the server base URL must be set (first effect) before
		// the navigate effect runs, because the route guards call the API.

		// Publish the server base URL derived from the room/recording URL attributes.
		effect(() => {
			const roomUrl = this.roomUrl();
			const recordingUrl = this.recordingUrl();

			if (!roomUrl && !recordingUrl) {
				console.warn(
					'[OpenVidu Meet] Neither room-url nor recording-url attributes are set. The web component will not work.'
				);
				return;
			}

			// Compute the server base URL from the room/recording URL, and set it in the runtime config.
			// The guards will use this base URL to call the API.
			const serverUrl = roomUrl
				? computeServerUrl(roomUrl, '/room/')
				: computeServerUrl(recordingUrl!, '/recording/');

			if (serverUrl) {
				this.runtimeConfigService.setServerBaseUrl(serverUrl);
			}
		});

		// The language belongs to the element, not to a view: every screen follows the attribute, and
		// only a change of the attribute changes it.
		effect(() => this.languageService.setEmbeddedLanguage(this.language() || undefined));
		effect(() => this.languageService.setSelectorVisible(this.showLanguageSelector() ?? true));

		// Sync the mini-router's home route with the attribute-derived one. Registered AFTER the
		// server-base-URL effect so the base URL is set before the guard's first API call. The router
		// re-navigates only when the route-determining identity changes (see syncHomeRoute), so an
		// unrelated attribute change doesn't yank the user off an interrupt view (login, recordings…).
		effect(() => {
			// The outgoing mount of a remount stays alive for a moment: if its effect kept navigating the
			// shared router, the two mounts would re-trigger each other's navigation and race on the token.
			if (App.activeMount !== this) return;

			const route = wcRouteFromAttributes(this.inputs());

			// Surface the specific misconfiguration cause to the integrator via the console;
			// the in-shell `<ov-error>` shows the general embedded-error copy.
			if (route.name === WcRouteName.INVALID) {
				console.warn(`[OpenVidu Meet] ${route.params.message}`);
			}

			void this.router.syncHomeRoute(route);
		});

		// Drain and process every queued host event in order (queue → no same-tick loss).
		effect(() => {
			if (this.eventBus.events().length === 0) return;

			for (const event of this.eventBus.drain()) {
				this.handleWebComponentEvent(event);
			}
		});

		// ── Shadow DOM setup ──
		// enableWebcomponentMode() is called in main.wc.ts before element registration, so injected
		// services observe WC mode during their constructor-time effects.
		afterNextRender(() => {
			const { shadowRoot } = this._elRef.nativeElement as HTMLElement;

			if (shadowRoot) {
				this._shadowBodyNodes.rehost(shadowRoot, this._destroyRef);
				this._shadowOverlay.setShadowRoot(shadowRoot);
			}
		});

		// The meeting context and router outlive this component instance (shared root injector), so a
		// genuine destroy must clear both. A remount has already handed ownership to the incoming
		// mount by this point, and clearing there would blank it.
		this._destroyRef.onDestroy(() => {
			if (App.activeMount !== this) return;

			App.activeMount = null;
			this.meetingContext.clearMeetingContext();
			this.router.reset();
		});
	}

	// ── Imperative host API ──────────────────────────────────────────────────
	// Canonical names only. The deprecated spellings live on the custom-element wrapper
	// (`custom-element/wrapper.ts`), which is the actual public surface, and forward here.
	meetingEnd(): Promise<EmbeddedCommandResult> {
		return this.commandService.meetingEnd();
	}

	meetingLeave(): Promise<EmbeddedCommandResult> {
		return this.commandService.meetingLeave();
	}

	participantKick(participantIdentity: string): Promise<EmbeddedCommandResult> {
		return this.commandService.participantKick(participantIdentity);
	}

	participantMute(participantIdentity: string, media: MeetParticipantMuteOptions): Promise<EmbeddedCommandResult> {
		return this.commandService.participantMute(participantIdentity, media);
	}

	participantMuteAll(media: MeetParticipantMuteOptions): Promise<EmbeddedCommandResult> {
		return this.commandService.participantMuteAll(media);
	}

	participantUpdateRole(
		participantIdentity: string,
		action: MeetParticipantModerationAction
	): Promise<EmbeddedCommandResult> {
		return this.commandService.participantUpdateRole(participantIdentity, action);
	}

	mediaToggleAudio(active?: boolean): Promise<EmbeddedCommandResult> {
		return this.commandService.mediaToggleAudio(active);
	}

	mediaToggleVideo(active?: boolean): Promise<EmbeddedCommandResult> {
		return this.commandService.mediaToggleVideo(active);
	}

	mediaToggleScreenShare(active?: boolean): Promise<EmbeddedCommandResult> {
		return this.commandService.mediaToggleScreenShare(active);
	}

	recordingStart(): Promise<EmbeddedCommandResult> {
		return this.commandService.recordingStart();
	}

	recordingStop(): Promise<EmbeddedCommandResult> {
		return this.commandService.recordingStop();
	}

	participantRaiseHand(): Promise<EmbeddedCommandResult> {
		return this.commandService.participantRaiseHand();
	}

	participantLowerHand(participantIdentity?: string): Promise<EmbeddedCommandResult> {
		return this.commandService.participantLowerHand(participantIdentity);
	}

	participantLowerAllHands(): Promise<EmbeddedCommandResult> {
		return this.commandService.participantLowerAllHands();
	}

	participantSendReaction(reaction: MeetReaction): Promise<EmbeddedCommandResult> {
		return this.commandService.participantSendReaction(reaction);
	}

	chatSendMessage(
		message: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>
	): Promise<EmbeddedCommandResult<MeetChatMessage>> {
		return this.commandService.chatSendMessage(message);
	}

	chatAddReaction(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION>
	): Promise<EmbeddedCommandResult> {
		return this.commandService.chatAddReaction(options);
	}

	chatRemoveReaction(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REMOVE_REACTION>
	): Promise<EmbeddedCommandResult> {
		return this.commandService.chatRemoveReaction(options);
	}

	chatEditMessage(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>
	): Promise<EmbeddedCommandResult> {
		return this.commandService.chatEditMessage(options);
	}

	chatDeleteMessage(
		options: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>
	): Promise<EmbeddedCommandResult> {
		return this.commandService.chatDeleteMessage(options);
	}

	broadcastStart(options?: MeetBroadcastStartOptions): Promise<EmbeddedCommandResult> {
		return this.commandService.broadcastStart(options);
	}

	broadcastStop(options: MeetBroadcastStopOptions): Promise<EmbeddedCommandResult> {
		return this.commandService.broadcastStop(options);
	}

	broadcastStopAll(): Promise<EmbeddedCommandResult> {
		return this.commandService.broadcastStopAll();
	}

	waitingParticipantAdmit(options: MeetWaitingParticipantDecisionOptions): Promise<EmbeddedCommandResult> {
		return this.commandService.waitingParticipantAdmit(options);
	}

	waitingParticipantAdmitAll(): Promise<EmbeddedCommandResult> {
		return this.commandService.waitingParticipantAdmitAll();
	}

	waitingParticipantReject(options: MeetWaitingParticipantDecisionOptions): Promise<EmbeddedCommandResult> {
		return this.commandService.waitingParticipantReject(options);
	}

	waitingParticipantRejectAll(): Promise<EmbeddedCommandResult> {
		return this.commandService.waitingParticipantRejectAll();
	}

	// ── Internal ─────────────────────────────────────────────────────────────
	// The bus only ever queues canonical events (see EmbeddedEventBusService), so this switch
	// only ever handles canonical names; emitting the deprecated output alongside the canonical
	// one is this method's job, not the bus's.
	private handleWebComponentEvent(embeddedEvent: EmbeddedEvent): void {
		// The close-request events carry no payload, so they are handled before the destructuring below
		// (the deprecated CLOSED never actually reaches here — the bus is canonical-only).
		if (
			embeddedEvent.event === EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED ||
			embeddedEvent.event === EmbeddedEventName.CLOSED
		) {
			this.embeddedCloseRequested.emit();
			this.closed.emit();
			return;
		}

		const { event, payload } = embeddedEvent;

		switch (event) {
			case EmbeddedEventName.MEETING_JOINED:
				this.meetingJoined.emit(payload);
				this.joined.emit(payload);
				break;
			case EmbeddedEventName.MEETING_LEFT:
				this.meetingLeft.emit(payload);
				this.left.emit(payload);
				break;
			case EmbeddedEventName.PARTICIPANT_JOINED:
				this.participantJoined.emit(payload);
				break;
			case EmbeddedEventName.PARTICIPANT_LEFT:
				this.participantLeft.emit(payload);
				break;
			case EmbeddedEventName.PARTICIPANT_ROLE_CHANGED:
				this.participantRoleChanged.emit(payload);
				break;
			case EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED:
				this.mediaAudioStatusChanged.emit(payload);
				break;
			case EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED:
				this.mediaVideoStatusChanged.emit(payload);
				break;
			case EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED:
				this.mediaScreenShareStatusChanged.emit(payload);
				break;
			case EmbeddedEventName.RECORDING_STARTED:
				this.recordingStarted.emit(payload);
				break;
			case EmbeddedEventName.RECORDING_UPDATED:
				this.recordingUpdated.emit(payload);
				break;
			case EmbeddedEventName.RECORDING_ENDED:
				this.recordingEnded.emit(payload);
				break;
			case EmbeddedEventName.PARTICIPANT_HAND_CHANGED:
				this.participantHandChanged.emit(payload);
				break;
			case EmbeddedEventName.PARTICIPANT_REACTION_SENT:
				this.participantReactionSent.emit(payload);
				break;
			case EmbeddedEventName.CHAT_MESSAGE_RECEIVED:
				this.chatMessageReceived.emit(payload);
				break;
			case EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED:
				this.chatMessageReactionsChanged.emit(payload);
				break;
			case EmbeddedEventName.CHAT_MESSAGE_UPDATED:
				this.chatMessageUpdated.emit(payload);
				break;
			case EmbeddedEventName.CHAT_MESSAGE_DELETED:
				this.chatMessageDeleted.emit(payload);
				break;
			case EmbeddedEventName.BROADCAST_STARTED:
				this.broadcastStarted.emit(payload);
				break;
			case EmbeddedEventName.BROADCAST_UPDATED:
				this.broadcastUpdated.emit(payload);
				break;
			case EmbeddedEventName.BROADCAST_ENDED:
				this.broadcastEnded.emit(payload);
				break;
			case EmbeddedEventName.WAITING_PARTICIPANT_KNOCKED:
				this.waitingParticipantKnocked.emit(payload);
				break;
			case EmbeddedEventName.WAITING_PARTICIPANT_LIST_UPDATED:
				this.waitingParticipantListUpdated.emit(payload);
				break;
			case EmbeddedEventName.WAITING_PARTICIPANT_STATUS_CHANGED:
				this.waitingParticipantStatusChanged.emit(payload);
				break;
		}
	}
}
