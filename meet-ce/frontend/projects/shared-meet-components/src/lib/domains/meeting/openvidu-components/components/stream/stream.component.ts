import { Component, computed, effect, ElementRef, inject, input, OnDestroy, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetingReactionsService } from '../../../services/meeting-reactions.service';
import { AvatarView, DEFAULT_AVATAR_VIEW } from '../../models/avatar-view.model';
import { ParticipantStream } from '../../models/participant.model';
import { REACTION_NAME_KEYS } from '../../models/reaction.model';
import { TranslatePipe } from '../../pipes/translate.pipe';
import { MeetingUiConfigService } from '../../services/config/meeting-ui-config.service';
import { FileViewerService } from '../../services/file-viewer/file-viewer.service';
import { SmartLayoutService } from '../../services/layout/smart-layout.service';
import { StreamLayoutStateService } from '../../services/layout/stream-layout-state.service';
import { ParticipantService } from '../../services/participant/participant.service';
import { AudioWaveComponent } from '../audio-wave/audio-wave.component';
import { ConnectionQualityIndicatorComponent } from '../connection-quality-indicator/connection-quality-indicator.component';
import { ReactionComponent } from '../reaction/reaction.component';
import { VideoElementComponent } from '../video-element/video-element.component';

/**
 * The **StreamComponent** is hosted inside of the {@link LayoutComponent}.
 * It is in charge of displaying the participant video stream in the videoconference layout.
 */
@Component({
	selector: 'ov-stream',
	imports: [
		MatButtonModule,
		MatIconModule,
		MatTooltipModule,
		TranslatePipe,
		AudioWaveComponent,
		ConnectionQualityIndicatorComponent,
		ReactionComponent,
		VideoElementComponent
	],
	templateUrl: './stream.component.html',
	styleUrls: ['./stream.component.scss']
})
export class StreamComponent implements OnDestroy {
	private readonly layoutService = inject(SmartLayoutService);
	private readonly streamLayoutService = inject(StreamLayoutStateService);
	private readonly participantService = inject(ParticipantService);
	private readonly libService = inject(MeetingUiConfigService);
	private readonly reactionsService = inject(MeetingReactionsService);
	protected readonly fileViewer = inject(FileViewerService);
	readonly stream = input<ParticipantStream | undefined>(undefined);

	readonly showParticipantName = this.libService.displayParticipantNameSignal;
	readonly showAudioDetection = this.libService.displayAudioDetectionSignal;
	readonly showVideoControls = this.libService.streamVideoControlsSignal;
	readonly mouseHovering = signal(false);
	/** Whether the tile floats over the layout; beside the file viewer it is one more of the videos. */
	protected readonly isFloating = computed(() => !!this.stream()?.isFloating && !this.fileViewer.besideVideos());
	/** Whether the keyboard focus is on the tile or on its controls. */
	private readonly keyboardFocused = signal(false);
	protected readonly controlsRevealed = computed(() => this.mouseHovering() || this.keyboardFocused());

	/**
	 * Avatar poster descriptor for {@link VideoElementComponent}, derived from the participant
	 * stream. Computed (rather than an inline template literal) so its reference stays stable
	 * across change-detection cycles and only changes when the underlying state does.
	 */
	readonly avatarView = computed<AvatarView>(() => {
		const stream = this.stream();

		if (!stream) {
			return DEFAULT_AVATAR_VIEW;
		}

		return {
			show: stream.isCameraStream && (!stream.videoTrack || !stream.participant.isCameraEnabled),
			name: stream.participant.name ?? '',
			color: stream.participant.colorProfile,
			isSpeaking: this.showAudioDetection() && stream.participant.isSpeaking && stream.isCameraStream,
			hasEncryptionError: stream.participant.hasEncryptionError
		};
	});

	/** The raised hand's place in the queue, shown on the camera tile only. */
	readonly handPosition = computed(() => {
		const stream = this.stream();

		return stream?.isCameraStream
			? this.participantService.handQueuePositions().get(stream.participant.identity)
			: undefined;
	});

	/** The participant's reaction while it is on screen, shown on the camera tile only. */
	readonly reaction = computed(() => {
		const stream = this.stream();

		return stream?.isCameraStream ? this.reactionsService.live().get(stream.participant.identity) : undefined;
	});

	protected readonly reactionNameKeys = REACTION_NAME_KEYS;

	/**
	 * @ignore
	 */
	hoveringTimeout: ReturnType<typeof setTimeout> | undefined;
	/** True while the pointer is over the video controls; suppresses the auto-hide timer. */
	private isOverControls = false;

	/**
	 * @ignore
	 */
	readonly streamContainerQuery = viewChild('streamContainer', { read: ElementRef });

	private readonly HOVER_TIMEOUT = 2000;

	/** Element the native mousemove listener is currently attached to (the @if recreates it). */
	private hoverBoundElement: HTMLElement | undefined;
	private readonly onContainerMouseMove = (event: MouseEvent) => {
		event.preventDefault();
		this.revealControls();
	};

	/**
	 * Reveals the controls on pointer movement over the stream. Bound as a native listener rather
	 * than a template (mousemove) binding: mousemove fires at pointer rate and every template
	 * listener schedules a change-detection tick, while revealControls() only notifies when the
	 * mouseHovering signal actually flips.
	 */
	private readonly hoverListenerEffect = effect(() => {
		const element = this.streamContainerQuery()?.nativeElement as HTMLElement | undefined;

		if (element === this.hoverBoundElement) return;

		this.hoverBoundElement?.removeEventListener('mousemove', this.onContainerMouseMove);
		this.hoverBoundElement = element;
		element?.addEventListener('mousemove', this.onContainerMouseMove);
	});

	ngOnDestroy() {
		if (this.hoveringTimeout) {
			clearTimeout(this.hoveringTimeout);
		}

		this.hoverBoundElement?.removeEventListener('mousemove', this.onContainerMouseMove);
	}

	protected onFocusIn(event: FocusEvent): void {
		this.keyboardFocused.set((event.target as HTMLElement).matches(':focus-visible'));
	}

	protected onFocusOut(event: FocusEvent): void {
		const tile = event.currentTarget as HTMLElement;

		if (!tile.contains(event.relatedTarget as Node | null)) this.keyboardFocused.set(false);
	}

	/**
	 * @ignore
	 */
	toggleVideoPinned() {
		const stream = this.stream();

		if (stream?.participant) {
			// streamId (not videoTrack.trackSid) so pinning also works on avatar-only tiles.
			if (stream.participant.isLocal && stream.isFloating) {
				this.streamLayoutService.toggleStreamFloating(stream.streamId);
			}

			this.streamLayoutService.toggleStreamPinned(stream.streamId);
		}

		this.layoutService.update();
	}

	/**
	 * @ignore
	 */
	toggleFloat() {
		const stream = this.stream();

		if (stream?.participant && stream.participant.isLocal) {
			this.participantService.setLocalCameraFloating(!stream.isFloating);
			this.layoutService.update();
		}
	}

	toggleMuteForcibly() {
		const stream = this.stream();

		if (stream?.participant) {
			this.participantService.setRemoteMutedForcibly(
				stream.participant.sid,
				!stream.isMutedForcibly,
				stream.source
			);
		}
	}

	/**
	 * @ignore
	 * Pins the controls open while the pointer rests on them (clicking, hovering), so they don't
	 * vanish mid-interaction. The auto-hide timer stays disarmed until {@link releaseControls}.
	 */
	keepControlsVisible() {
		this.isOverControls = true;
		this.revealControls();
	}

	/**
	 * @ignore
	 * Re-arms the auto-hide timer once the pointer leaves the controls.
	 */
	releaseControls() {
		this.isOverControls = false;
		this.scheduleAutoHideControls();
	}

	/** Shows the controls and (re)arms the auto-hide timer, unless the pointer is parked on them. */
	private revealControls() {
		this.mouseHovering.set(true);
		this.scheduleAutoHideControls();
	}

	/**
	 * Arms the auto-hide timer, replacing any pending one. No-ops while the pointer rests on the
	 * controls so they remain visible until the pointer leaves.
	 */
	private scheduleAutoHideControls() {
		clearTimeout(this.hoveringTimeout);

		if (this.isOverControls) {
			return;
		}

		this.hoveringTimeout = setTimeout(() => this.mouseHovering.set(false), this.HOVER_TIMEOUT);
	}
}
