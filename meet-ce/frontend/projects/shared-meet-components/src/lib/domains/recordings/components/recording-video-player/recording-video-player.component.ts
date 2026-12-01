import { Component, computed, ElementRef, inject, input, OnDestroy, output, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetRecordingInfo, MeetRecordingLayout, MeetRecordingStatus } from '@openvidu-meet/typings';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { ViewportService } from '../../../meeting/openvidu-components';
import { RecordingPlayer } from '../../models/recording-player.model';
import { RecordingService } from '../../services/recording.service';
import { RecordingUiUtils } from '../../utils/ui';

@Component({
	selector: 'ov-recording-video-player',
	imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule, TranslatePipe],
	templateUrl: './recording-video-player.component.html',
	styleUrl: './recording-video-player.component.scss'
})
export class RecordingVideoPlayerComponent implements RecordingPlayer, OnDestroy {
	viewportService = inject(ViewportService);
	private readonly recordingService = inject(RecordingService);

	recording = input.required<MeetRecordingInfo>();
	recordingSecret = input<string | undefined>(undefined);
	showDetails = input(false);

	/**
	 * True for a complete recording of a layout this player does not know
	 */
	isUnsupportedLayout = computed(() => {
		const { layout, status } = this.recording();
		return (
			status === MeetRecordingStatus.COMPLETE &&
			!!layout &&
			!Object.values<string>(MeetRecordingLayout).includes(layout)
		);
	});

	/**
	 * URL of the recording video to play
	 */
	recordingUrl = computed(() => {
		const { recordingId, status } = this.recording();
		return RecordingUiUtils.isPlayable(status) && !this.isUnsupportedLayout()
			? this.recordingService.getRecordingMediaUrl(recordingId, this.recordingSecret())
			: undefined;
	});

	recordingStatus = computed(() => this.recording().status);

	/**
	 * Emitted when retry button is clicked
	 */
	retry = output<void>();

	// Internal state
	hasVideoError = signal(false);
	isVideoLoaded = signal(false);
	showMobileControls = signal(true);
	private controlsTimeout?: number;

	videoPlayer = viewChild<ElementRef<HTMLVideoElement>>('videoPlayer');

	RecordingUiUtils = RecordingUiUtils;

	async onVideoLoaded() {
		this.isVideoLoaded.set(true);
		this.hasVideoError.set(false);

		// Start controls timeout for mobile
		if (this.viewportService.isMobileView()) {
			this.resetControlsTimeout();
		}

		// Try play unmuted and if it fails, mute and play again
		const videoElement = this.videoPlayer()?.nativeElement;

		if (videoElement) {
			try {
				await videoElement.play();
				// Autoplay started successfully without muting
			} catch {
				// Autoplay was prevented, mute and try again
				videoElement.muted = true;
				videoElement.play().catch((err) => {
					console.error('Error playing video after muting:', err);
				});
			}
		}
	}

	onVideoError() {
		console.error('Error loading video');
		this.hasVideoError.set(true);
		this.isVideoLoaded.set(false);
	}

	openInMeet() {
		this.recordingService.playRecording(this.recording().recordingId, this.recordingSecret());
	}

	onRetryClick() {
		this.hasVideoError.set(false);
		this.isVideoLoaded.set(false);
		this.retry.emit();
	}

	private resetControlsTimeout(): void {
		if (this.controlsTimeout) {
			clearTimeout(this.controlsTimeout);
		}

		if (this.showMobileControls()) {
			this.controlsTimeout = window.setTimeout(() => {
				this.showMobileControls.set(false);
			}, 3000); // Hide controls after 3 seconds
		}
	}

	ngOnDestroy(): void {
		if (this.controlsTimeout) {
			clearTimeout(this.controlsTimeout);
		}
	}
}
