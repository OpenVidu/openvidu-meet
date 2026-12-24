import { NgTemplateOutlet } from '@angular/common';
import {
	AfterViewInit,
	Component,
	contentChild,
	effect,
	ElementRef,
	inject,
	input,
	OnDestroy,
	output,
	signal,
	TemplateRef,
	untracked,
	viewChild
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSidenavModule } from '@angular/material/sidenav';
import { NotificationsComponent } from '../../../../../shared/components/notifications/notifications.component';
import { DialogService } from '../../../../../shared/services/dialog.service';
import type { ILogger } from '../../../../../shared/models/logger.model';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { SidenavLayoutDirective } from '../../directives/layout/sidenav-layout.directive';
import {
	LayoutAdditionalElementsDirective,
	LeaveButtonDirective,
	ParticipantPanelAfterLocalParticipantDirective,
	ParticipantPanelBeforeLocalParticipantDirective,
	ParticipantsPanelHeaderActionsDirective,
	PreJoinDirective,
	SettingsPanelLayoutDirective,
	StatusRailEndDirective,
	ToolbarMoreOptionsAdditionalMenuItemsDirective,
	WaitingDirective
} from '../../directives/template/internals.directive';
import {
	ActivitiesPanelDirective,
	AdditionalPanelsDirective,
	ChatPanelDirective,
	LayoutDirective,
	PanelDirective,
	ParticipantPanelItemDirective,
	ParticipantPanelItemElementsDirective,
	ParticipantsPanelDirective,
	StreamDirective,
	ToolbarAdditionalButtonsDirective,
	ToolbarAdditionalPanelButtonsDirective,
	ToolbarDirective
} from '../../directives/template/openvidu-components-angular.directive';
import { CustomDevice } from '../../models/device.model';
import { LangOption } from '../../models/lang.model';
import { MeetingConnectionError } from '../../models/meeting-view-state.model';
import {
	ActivitiesPanelStatusEvent,
	ChatPanelStatusEvent,
	ParticipantsPanelStatusEvent,
	SettingsPanelStatusEvent
} from '../../models/panel.model';
import { BroadcastRequestedEvent } from '../../models/broadcast.model';
import { ParticipantLeftEvent, ParticipantLeftReason, ParticipantModel } from '../../models/participant.model';
import { RecordingStartRequestedEvent, RecordingStopRequestedEvent } from '../../models/recording.model';
import { TranslatePipe } from '../../pipes/translate.pipe';
import { ChatService } from '../../services/chat/chat.service';
import { MeetingUiConfigService } from '../../services/config/meeting-ui-config.service';
import { DeviceService } from '../../services/device/device.service';
import { FileViewerService } from '../../services/file-viewer/file-viewer.service';
import type { Room } from '../../services/livekit';
import { BroadcastNoticeService } from '../../services/broadcast-notice/broadcast-notice.service';
import { RecordingNoticeService } from '../../services/recording-notice/recording-notice.service';
import { MeetingEventsService } from '../../services/meeting-events/meeting-events.service';
import { LocalMediaService } from '../../services/local-media/local-media.service';
import { MeetingEndingSoonService } from '../../services/meeting-ending-soon/meeting-ending-soon.service';
import { MeetingPhaseService } from '../../services/meeting-phase/meeting-phase.service';
import { MeetingLiveKitService } from '../../services/meeting-livekit/meeting-livekit.service';
import { PanelService } from '../../services/panel/panel.service';
import { ParticipantService } from '../../services/participant/participant.service';
import { MediaStorageService } from '../../services/storage/storage.service';
import { TemplateRegistryService } from '../../services/template/template-registry.service';
import { MeetingTranslateService } from '../../services/translate/meeting-translate.service';
import { ViewportService } from '../../services/viewport/viewport.service';
import { VirtualBackgroundService } from '../../services/virtual-background/virtual-background.service';
import { FileViewerComponent } from '../file-viewer/file-viewer.component';
import { LandscapeWarningComponent } from '../landscape-warning/landscape-warning.component';
import { SmartLayoutComponent } from '../layout/smart-layout/smart-layout.component';
import { MeetingMediaSetupComponent } from '../meeting-media-setup/meeting-media-setup.component';
import { ActivitiesPanelComponent } from '../panel/activities-panel/activities-panel.component';
import { BackgroundEffectsPanelComponent } from '../panel/background-effects-panel/background-effects-panel.component';
import { ChatPanelComponent } from '../panel/chat-panel/chat-panel.component';
import { PanelComponent } from '../panel/panel.component';
import { ParticipantPanelItemComponent } from '../panel/participants-panel/participant-panel-item/participant-panel-item.component';
import { ParticipantsPanelComponent } from '../panel/participants-panel/participants-panel/participants-panel.component';
import { SettingsPanelComponent } from '../panel/settings-panel/settings-panel.component';
import { StatusRailComponent } from '../status-rail/status-rail.component';
import { StreamComponent } from '../stream/stream.component';
import { ToolbarComponent } from '../toolbar/toolbar.component';

/**
 * The **MeetingViewComponent** is the parent of all OpenVidu components: it owns the phase machine
 * that decides what is on screen (device setup → prejoin → connecting → live) **and** the live stage
 * itself, including the LiveKit connection.
 */
@Component({
	selector: 'ov-meeting-view',
	imports: [
		MatIconModule,
		MatProgressSpinnerModule,
		MatSidenavModule,
		SidenavLayoutDirective,
		TranslatePipe,
		MeetingMediaSetupComponent,
		LandscapeWarningComponent,
		NotificationsComponent,
		ToolbarComponent,
		PanelComponent,
		BackgroundEffectsPanelComponent,
		SettingsPanelComponent,
		ChatPanelComponent,
		FileViewerComponent,
		ActivitiesPanelComponent,
		ParticipantsPanelComponent,
		ParticipantPanelItemComponent,
		SmartLayoutComponent,
		StatusRailComponent,
		StreamComponent,
		NgTemplateOutlet
	],
	templateUrl: './meeting-view.component.html',
	styleUrls: ['./meeting-view.component.scss'],
	host: {
		'(window:beforeunload)': 'beforeunloadHandler()'
	}
})
export class MeetingViewComponent implements OnDestroy, AfterViewInit {
	private readonly loggerSrv = inject(LoggerService);
	private readonly storageSrv = inject(MediaStorageService);
	private readonly deviceSrv = inject(DeviceService);
	private readonly localMedia = inject(LocalMediaService);
	private readonly meetingPhase = inject(MeetingPhaseService);
	private readonly meetingEndingSoon = inject(MeetingEndingSoonService);
	private readonly meetingLiveKitService = inject(MeetingLiveKitService);
	private readonly dialogService = inject(DialogService);
	private readonly libService = inject(MeetingUiConfigService);
	private readonly participantService = inject(ParticipantService);
	private readonly chatService = inject(ChatService);
	private readonly panelService = inject(PanelService);
	private readonly backgroundService = inject(VirtualBackgroundService);
	private readonly meetingEventsService = inject(MeetingEventsService);
	private readonly translateService = inject(MeetingTranslateService);
	// Injected for its own sake: it watches the recording state and announces it to the room, and
	// this is the view that hosts the notifications it raises.
	private readonly recordingNoticeService = inject(RecordingNoticeService);
	private readonly broadcastNoticeService = inject(BroadcastNoticeService);
	protected readonly viewportService = inject(ViewportService);
	protected readonly fileViewer = inject(FileViewerService);
	readonly templateRegistry = inject(TemplateRegistryService);

	// Constants
	private static readonly SPINNER_DIAMETER = 50;
	private static readonly ENTER_ANIMATION_CLASS = 'ov-fade-in-enter';

	// *** Toolbar ***

	readonly externalToolbar = contentChild(ToolbarDirective);
	readonly externalToolbarAdditionalButtons = contentChild(ToolbarAdditionalButtonsDirective);
	readonly externalToolbarLeaveButton = contentChild(LeaveButtonDirective);
	readonly externalToolbarAdditionalPanelButtons = contentChild(ToolbarAdditionalPanelButtonsDirective);
	readonly externalAdditionalPanels = contentChild(AdditionalPanelsDirective);

	// *** Panels ***

	readonly externalPanel = contentChild(PanelDirective);
	readonly externalChatPanel = contentChild(ChatPanelDirective);
	readonly externalActivitiesPanel = contentChild(ActivitiesPanelDirective);
	readonly externalParticipantsPanel = contentChild(ParticipantsPanelDirective);
	readonly externalParticipantsPanelHeaderActions = contentChild(ParticipantsPanelHeaderActionsDirective);
	readonly externalParticipantPanelItem = contentChild(ParticipantPanelItemDirective);
	readonly externalParticipantPanelItemElements = contentChild(ParticipantPanelItemElementsDirective);

	// *** Layout ***

	readonly externalLayout = contentChild(LayoutDirective);
	readonly externalStream = contentChild(StreamDirective);

	// *** PreJoin ***

	readonly externalPreJoin = contentChild(PreJoinDirective);
	readonly externalWaiting = contentChild(WaitingDirective);
	readonly externalStatusRailEnd = contentChild(StatusRailEndDirective);
	readonly externalParticipantPanelBeforeLocalParticipant = contentChild(
		ParticipantPanelBeforeLocalParticipantDirective
	);
	readonly externalParticipantPanelAfterLocalParticipant = contentChild(
		ParticipantPanelAfterLocalParticipantDirective
	);
	readonly externalLayoutAdditionalElements = contentChild(LayoutAdditionalElementsDirective);
	readonly externalSettingsPanelLayout = contentChild(SettingsPanelLayoutDirective);
	readonly externalToolbarMoreOptionsAdditionalMenuItems = contentChild(
		ToolbarMoreOptionsAdditionalMenuItemsDirective
	);

	/**
	 * @internal
	 */
	readonly defaultToolbarTemplate = viewChild('defaultToolbar', { read: TemplateRef });
	/**
	 * @internal
	 */
	readonly defaultPanelTemplate = viewChild('defaultPanel', { read: TemplateRef });
	/**
	 * @internal
	 */
	readonly defaultChatPanelTemplate = viewChild('defaultChatPanel', { read: TemplateRef });
	/**
	 * @internal
	 */
	readonly defaultParticipantsPanelTemplate = viewChild('defaultParticipantsPanel', { read: TemplateRef });
	/**
	 * @internal
	 */
	readonly defaultActivitiesPanelTemplate = viewChild('defaultActivitiesPanel', { read: TemplateRef });

	/**
	 * @internal
	 */
	readonly defaultParticipantPanelItemTemplate = viewChild('defaultParticipantPanelItem', { read: TemplateRef });
	/**
	 * @internal
	 */
	readonly defaultLayoutTemplate = viewChild('defaultLayout', { read: TemplateRef });
	/**
	 * @internal
	 */
	readonly defaultStreamTemplate = viewChild('defaultStream', { read: TemplateRef });
	/**
	 * @internal
	 */
	readonly defaultBackgroundEffectsPanelTemplate = viewChild('defaultBackgroundEffectsPanel', { read: TemplateRef });
	/**
	 * @internal
	 */
	readonly defaultSettingsPanelTemplate = viewChild('defaultSettingsPanel', { read: TemplateRef });

	/**
	 * @internal
	 * The layout container entering the DOM is the cue that the live stage is on screen and the
	 * stored virtual background can be applied.
	 */
	readonly layoutContainerQuery = viewChild<ElementRef>('layoutContainer');

	private readonly sidenavMain = viewChild('sidenavMain', { read: ElementRef<HTMLElement> });

	/** Tells the file viewer how wide the area next to the side panel is, which decides where it leaves the videos. */
	private readonly measureAreaEffect = effect((onCleanup) => {
		const main = this.sidenavMain()?.nativeElement;

		if (!main) return;

		const observer = new ResizeObserver(([entry]) => this.fileViewer.areaWidth.set(entry.contentRect.width));

		observer.observe(main);
		onCleanup(() => observer.disconnect());
	});

	// ── State machine ────────────────────────────────────────────────────────
	// Single phase signal drives all UI branching. Effects only write to it
	// and use untracked() for any internal reads, so there are no reactive loops.
	//
	// IMPORTANT — template-registry ordering invariant: setupTemplates() runs in ngAfterViewInit
	// because it needs both the consumer's contentChild slots and this component's own viewChild
	// default <ng-template>s. The 'live' branch *reads* that registry through its ngTemplateOutlets,
	// and it is only reachable after a successful connect, i.e. strictly later than ngAfterViewInit.
	// Reordering the phases so that 'live' can be entered earlier breaks it.
	/** @internal */
	readonly phase = this.meetingPhase.phase;

	/** @internal - error details from token operations */
	readonly tokenError = signal<{ name: string; message: string } | undefined>(undefined);

	// No `room` field on purpose: MeetingLiveKitService owns the Room and may recreate it (E2EE
	// reconfiguration), so a copy here could go stale. Always read it through the service.

	// False until the connect starts: destroying the view during device setup or prejoin must not
	// reach into MeetingLiveKitService, which is root-provided and outlives this component.
	private shouldDisconnectRoomWhenComponentIsDestroyed = false;

	// MeetingLiveKitService is root-provided, so work resumed after this component is gone would
	// reach a live service with nothing on screen to own it.
	private destroyed = false;

	// Expose constants to template
	get spinnerDiameter(): number {
		return MeetingViewComponent.SPINNER_DIAMETER;
	}

	get enterAnimationClass(): string {
		return MeetingViewComponent.ENTER_ANIMATION_CLASS;
	}

	// ── Outputs ──────────────────────────────────────────────────────────────

	/**
	 * Provides event notifications that fire when Room is being reconnected for the local participant.
	 */
	readonly onRoomReconnecting = output<void>();

	/**
	 * Provides event notifications that fire when Room is reconnected for the local participant.
	 */
	readonly onRoomReconnected = output<void>();

	/**
	 * This event is emitted when the local participant leaves the room.
	 */
	readonly onParticipantLeft = output<ParticipantLeftEvent>();

	/**
	 * This event is emitted when the video state changes, providing information about if the video is enabled (true) or disabled (false).
	 */
	readonly onVideoEnabledChanged = output<boolean>();
	/**
	 * This event is emitted when the selected video device changes, providing information about the new custom device that has been selected.
	 */
	readonly onVideoDeviceChanged = output<CustomDevice>();

	/**
	 * This event is emitted when the audio state changes, providing information about if the audio is enabled (true) or disabled (false).
	 */
	readonly onAudioEnabledChanged = output<boolean>();

	/**
	 * This event is emitted when the selected audio device changes, providing information about the new custom device that has been selected.
	 */
	readonly onAudioDeviceChanged = output<CustomDevice>();

	/**
	 * This event is emitted when the language changes, providing information about the new language that has been selected.
	 */
	readonly onLangChanged = output<LangOption>();

	/**
	 * The event is emitted when the fullscreen state changes, providing information about if the fullscreen is enabled (true) or disabled (false).
	 */
	readonly onFullscreenEnabledChanged = output<boolean>();

	/**
	 * This event is fired when the chat panel status has been changed.
	 * It provides the new status of the chat panel as {@link ChatPanelStatusEvent} payload.
	 */
	readonly onChatPanelStatusChanged = output<ChatPanelStatusEvent>();

	/**
	 * This event is fired when the participants panel status has been changed.
	 * It provides the new status of the participants panel as {@link ParticipantsPanelStatusEvent} payload.
	 */
	readonly onParticipantsPanelStatusChanged = output<ParticipantsPanelStatusEvent>();

	/**
	 * This event is fired when the settings panel status has been changed.
	 * It provides the new status of the settings panel as {@link SettingsPanelStatusEvent} payload.
	 */
	readonly onSettingsPanelStatusChanged = output<SettingsPanelStatusEvent>();

	/**
	 * This event is fired when the activities panel status has been changed.
	 * It provides the new status of the activities panel as {@link ActivitiesPanelStatusEvent} payload.
	 */
	readonly onActivitiesPanelStatusChanged = output<ActivitiesPanelStatusEvent>();

	/**
	 * Provides event notifications that fire when stop recording button has been clicked.
	 * It provides the {@link RecordingStopRequestedEvent} payload as event data.
	 */
	readonly onRecordingStopRequested = output<RecordingStopRequestedEvent>();

	/**
	 * Fired whenever the user asks something of the live broadcast from the activities panel.
	 * It provides the {@link BroadcastRequestedEvent} payload as event data.
	 */
	readonly onBroadcastRequested = output<BroadcastRequestedEvent>();

	/**
	 * This event is fired when the user clicks on the start recording button.
	 * It provides the {@link RecordingStartRequestedEvent} payload as event data.
	 */
	readonly onRecordingStartRequested = output<RecordingStartRequestedEvent>();

	/**
	 * @internal
	 * This event is fired when the user clicks on the view recordings button.
	 */
	readonly onViewRecordingsClicked = output<void>();

	/**
	 * Provides event notifications that fire when Room is created for the local participant.
	 * It provides the {@link https://openvidu.io/latest/docs/getting-started/#room Room} payload as event data.
	 */
	readonly onRoomCreated = output<Room>();

	/**
	 * Provides event notifications that fire when local participant is connected to the Room.
	 * It provides the {@link ParticipantModel} payload as event data.
	 */
	readonly onParticipantConnected = output<ParticipantModel>();

	// ── Inputs ───────────────────────────────────────────────────────────────

	/**
	 * Mints the token this participant joins with, asked for when they commit to joining: the join
	 * click in the prejoin, or entering the view when there is no prejoin. Minting reserves the
	 * participant name, checks the meeting's capacity and creates the room, so it must not run while
	 * the participant is still choosing devices.
	 */
	readonly tokenProvider = input.required<() => Promise<string>>();

	// ── Effects ──────────────────────────────────────────────────────────────
	// Each effect reads only from libService signals and uses untracked() for
	// any reads of internal signals, preventing reactive dependency cycles.

	/**
	 * @internal
	 * Handles token errors received from the parent.
	 */
	private readonly _tokenErrorEffect = effect(() => {
		const error = this.libService.tokenErrorSignal();

		if (!error) return;

		this.log.e('Token error received', error);

		const prevPhase = untracked(() => this.phase());
		this.tokenError.set(error);
		this.meetingPhase.set('error');

		// Open dialog only when user is already in the session (not on prejoin)
		if (prevPhase !== 'prejoin' && prevPhase !== 'waiting' && prevPhase !== 'loading') {
			this.dialogService.showBlockingDialog({ title: error.name, message: error.message });
		}

		// A token error raised while connected has to release the room. Before the merge this was
		// implicit: leaving the live phase destroyed <ov-session>, whose ngOnDestroy disconnected.
		// Behaviour kept as it was, including the side effect that the disconnection emits
		// onParticipantLeft and therefore moves the phase on from 'error' to 'disconnected'.
		if (prevPhase === 'connecting' || prevPhase === 'live') {
			void this.disconnectRoom(ParticipantLeftReason.LEAVE);
		}
	});

	/**
	 * @internal
	 * Applies the stored virtual background once the live stage is on screen, and only when the
	 * background-effects button is enabled.
	 */
	private readonly applyStoredBackgroundEffect = effect(() => {
		const container = this.layoutContainerQuery();

		if (container) {
			// Use microtask instead of setTimeout for better performance
			Promise.resolve().then(async () => {
				if (container && this.libService.showBackgroundEffectsButton()) {
					await this.backgroundService.applyBackgroundFromStorage();
				}
			});
		}
	});

	/**
	 * @internal
	 * The Layout tab of the settings panel follows its projected template, which the host can add or
	 * remove at any time, unlike the slots registered once in setupTemplates().
	 */
	private readonly settingsPanelLayoutEffect = effect(() => {
		this.templateRegistry.settingsPanelLayout.set(this.externalSettingsPanelLayout()?.template);
	});

	// Close background effects panel and remove background if the button is disabled
	private readonly backgroundEffectsEffect = effect(() => {
		const enabled = this.libService.backgroundEffectsButtonSignal();

		if (enabled) return;

		if (this.backgroundService.isBackgroundApplied()) {
			void this.backgroundService.removeBackground().then(() => {
				if (this.panelService.isBackgroundEffectsPanelOpened()) {
					this.panelService.closePanel();
				}
			});
		}
	});

	private log: ILogger;

	/**
	 * @internal
	 */
	constructor() {
		this.log = this.loggerSrv.get('MeetingViewComponent');
	}

	async ngOnDestroy() {
		this.destroyed = true;
		this.chatService.clear();

		if (this.shouldDisconnectRoomWhenComponentIsDestroyed) {
			await this.disconnectRoom(ParticipantLeftReason.LEAVE);
		}

		await this.meetingLiveKitService.teardown();

		this.participantService.clear();
		this.deviceSrv.clear();
		this.localMedia.release();
		this.meetingPhase.set('loading');
	}

	/**
	 * @internal
	 */
	beforeunloadHandler() {
		// Only meaningful once there is something to disconnect from.
		if (this.phase() !== 'connecting' && this.phase() !== 'live') return;

		this.disconnectRoom(ParticipantLeftReason.BROWSER_UNLOAD);
	}

	/**
	 * @internal
	 */
	ngAfterViewInit() {
		this.setupTemplates();
		this.deviceSrv
			.initializeDevices()
			.catch((error) => {
				this.log.w('Device initialization failed. Continuing without blocking UI.', error);
			})
			.finally(() => {
				this._transitionAfterDevicesReady();
			});
	}

	/**
	 * @internal
	 * Called by the PreJoin component when the user clicks join.
	 * Transitions from 'prejoin' → 'connecting' by requesting the token for this join.
	 */
	_onReadyToJoin(): void {
		this.log.d('User clicked join in prejoin');

		const rawName = this.libService.getCurrentParticipantName() || this.storageSrv.getParticipantName() || '';
		this.storageSrv.setParticipantName(rawName);

		void this._requestTokenAndConnect();
	}

	/**
	 * @internal
	 */
	_onParticipantLeft(event: ParticipantLeftEvent) {
		this.meetingEndingSoon.trackMeetingEnd(undefined);
		this.onParticipantLeft.emit(event);
		// showPrejoin stays false to prevent track creation before navigation
		this.meetingPhase.set('disconnected');
	}

	// ── Private helpers ───────────────────────────────────────────────────────

	/**
	 * @internal
	 * Decides the next phase once device initialization finishes.
	 */
	private _transitionAfterDevicesReady(): void {
		if (this.destroyed) {
			this.deviceSrv.clear();
			return;
		}

		if (this.libService.showPrejoin()) {
			this.log.d('Devices ready, showing prejoin');
			this.meetingPhase.set('prejoin');
		} else {
			this.log.d('Devices ready, no prejoin, joining directly');
			void this._requestTokenAndConnect();
		}
	}

	/**
	 * @internal
	 * Asks the consumer for the token of this join and applies it: 'connecting' → 'live'. The consumer
	 * may answer only once the participant is let in, moving the phase to 'waiting' meanwhile.
	 *
	 * A join is committed to once. What takes the prejoin button off screen is the phase leaving
	 * 'prejoin', and that only lands on the next change detection, so a second click is turned away
	 * here: minting twice reserves a second name and a second participant identity server side.
	 *
	 * The mint is a round trip the participant can walk out of, and leaving the page destroys this
	 * view mid-flight, so nothing past the await runs once that has happened: connecting then would
	 * put a participant in the meeting with no view to leave it with, and the failure dialog would
	 * land on top of the error page the mint already navigated to.
	 */
	private async _requestTokenAndConnect(): Promise<void> {
		if (this.phase() === 'connecting' || this.phase() === 'waiting' || this.phase() === 'live') return;

		this.meetingPhase.set('connecting');
		this.meetingLiveKitService.init();

		let token: string;

		try {
			token = await this.tokenProvider()();
		} catch (error: unknown) {
			this.log.e('Error requesting the token to join the meeting:', error);

			if (this.destroyed) return;

			if (error instanceof MeetingConnectionError) {
				this.meetingPhase.set('error');
				this.showStartupError('ERRORS.MEETING_CONNECTION_FAILED');
			} else {
				this.showStartupError('ERRORS.MEETING_NOT_READY');
			}

			return;
		}

		if (this.destroyed) return;

		this._applyToken(token);
	}

	/**
	 * @internal
	 * Applies the token of this join and connects: 'connecting' → 'live'.
	 */
	private _applyToken(token: string): void {
		try {
			const livekitUrl = this.libService.getLivekitUrl();
			this.meetingLiveKitService.initializeAndSetToken(token, livekitUrl);
			this.log.d('Token applied, room is ready to connect');
		} catch (error: any) {
			this.log.e('Error applying token', error);
			this.tokenError.set({
				name: this.translateService.translate('ERRORS.TOKEN_TITLE'),
				message: error?.message ?? String(error)
			});
			this.meetingPhase.set('error');
			return;
		}

		void this._connectToRoom();
	}

	/**
	 * @internal
	 * Joins the room the token was applied to and transitions to the 'live' phase.
	 *
	 * Only reachable after `init()` created the room and `initializeAndSetToken()` pointed it at the
	 * meeting; `getRoom()` is still wrapped because it throws rather than returning undefined.
	 */
	private async _connectToRoom(): Promise<void> {
		this.shouldDisconnectRoomWhenComponentIsDestroyed = true;

		let room: Room;

		try {
			room = this.meetingLiveKitService.getRoom();
		} catch (error: unknown) {
			this.log.e('Unexpected error getting room:', error);
			this.showStartupError('ERRORS.MEETING_NOT_READY');
			return;
		}

		this.meetingEventsService.bindRoom(room, {
			onRoomReconnecting: () => this.onRoomReconnecting.emit(),
			onRoomReconnected: () => this.onRoomReconnected.emit(),
			onParticipantLeft: (event) => this._onParticipantLeft(event)
		});

		try {
			await this.localMedia.acquire();

			if (this.destroyed) return;

			await this.participantService.connect();

			if (this.destroyed) return;

			// Send room created after participant connect for avoiding to send incomplete room payload
			this.onRoomCreated.emit(room);

			this.meetingPhase.set('live');

			const localParticipant = this.participantService.localParticipant();

			if (localParticipant) {
				this.onParticipantConnected.emit(localParticipant);
			}
		} catch (error: any) {
			if (error?.code === 'CANCELLED') return;

			// The technical detail goes to the log; the user gets a translated, actionable message.
			this.log.e('There was an error connecting to the meeting:', error?.code, error?.message, error);
			this.showStartupError(
				error?.code === 'MEETING_FULL' ? 'ERRORS.MEETING_FULL' : 'ERRORS.MEETING_CONNECTION_FAILED'
			);
		}
	}

	/**
	 * @internal
	 * Leaves the room, emitting `onParticipantLeft` once the disconnection completes.
	 */
	async disconnectRoom(reason: ParticipantLeftReason) {
		// Mark the room as disconnected to avoid doing it again in ngOnDestroy
		this.shouldDisconnectRoomWhenComponentIsDestroyed = false;
		await this.meetingLiveKitService.disconnect(() => {
			this._onParticipantLeft({
				roomName: this.meetingLiveKitService.getRoomName(),
				participantName: this.participantService.getMyName() || '',
				identity: this.participantService.getMyIdentity() || '',
				reason
			});
		}, false);
	}

	/**
	 * Single policy for the errors that prevent the meeting from starting: same translated title,
	 * a translated message keyed by cause, and never the raw error — which used to leak LiveKit
	 * internals into the dialog. Callers are responsible for logging the technical detail.
	 */
	private showStartupError(messageKey: string): void {
		this.dialogService.showDialog({
			title: this.translateService.translate('ERRORS.SESSION'),
			message: this.translateService.translate(messageKey),
			showCancelButton: false,
			confirmText: this.translateService.translate('PANEL.CLOSE')
		});
	}

	/**
	 * @internal
	 */
	private setupTemplates(): void {
		const r = this.templateRegistry;

		// Core layout — external directive template takes priority over default
		r.toolbar.set(this.externalToolbar()?.template ?? this.defaultToolbarTemplate()!);
		r.panel.set(this.externalPanel()?.template ?? this.defaultPanelTemplate()!);
		r.layout.set(this.externalLayout()?.template ?? this.defaultLayoutTemplate()!);
		r.stream.set(this.externalStream()?.template ?? this.defaultStreamTemplate()!);
		r.preJoin.set(this.externalPreJoin()?.template);
		r.waiting.set(this.externalWaiting()?.template);

		// Panel slots
		r.chatPanel.set(this.externalChatPanel()?.template ?? this.defaultChatPanelTemplate()!);
		r.participantsPanel.set(this.externalParticipantsPanel()?.template ?? this.defaultParticipantsPanelTemplate()!);
		r.participantsPanelHeaderActions.set(this.externalParticipantsPanelHeaderActions()?.template);
		r.activitiesPanel.set(this.externalActivitiesPanel()?.template ?? this.defaultActivitiesPanelTemplate()!);
		r.additionalPanels.set(this.externalAdditionalPanels()?.template);
		r.backgroundEffectsPanel.set(this.defaultBackgroundEffectsPanelTemplate());
		r.settingsPanel.set(this.defaultSettingsPanelTemplate());

		// Participant slots
		r.participantPanelItem.set(
			this.externalParticipantPanelItem()?.template ?? this.defaultParticipantPanelItemTemplate()!
		);
		r.participantPanelItemElements.set(this.externalParticipantPanelItemElements()?.template);
		r.participantPanelBeforeLocalParticipant.set(this.externalParticipantPanelBeforeLocalParticipant()?.template);
		r.participantPanelAfterLocalParticipant.set(this.externalParticipantPanelAfterLocalParticipant()?.template);

		// Toolbar extensions
		r.toolbarAdditionalButtons.set(this.externalToolbarAdditionalButtons()?.template);
		r.toolbarLeaveButton.set(this.externalToolbarLeaveButton()?.template);
		r.toolbarAdditionalPanelButtons.set(this.externalToolbarAdditionalPanelButtons()?.template);
		r.toolbarMoreOptionsAdditionalMenuItems.set(this.externalToolbarMoreOptionsAdditionalMenuItems()?.template);

		// Additional layout elements
		r.layoutAdditionalElements.set(this.externalLayoutAdditionalElements()?.template);

		r.statusRailEnd.set(this.externalStatusRailEnd()?.template);
	}
}
