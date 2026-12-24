import { computed, inject, Service, Signal } from '@angular/core';
import { StreamLayoutStateService } from '../layout/stream-layout-state.service';
import type { ScreenShareCaptureOptions } from '../livekit';
import { VideoPresets } from '../livekit';
import { ParticipantService } from '../participant/participant.service';
import { LoggerService } from '../../../../../shared/services/logger.service';

/**
 * The local participant's screen share. Meeting only: there is no share before joining, so it is
 * published straight through the participant, and pinning it is a layout decision taken here.
 */
@Service()
export class ScreenShareService {
	private readonly participantService = inject(ParticipantService);
	private readonly streamLayoutService = inject(StreamLayoutStateService);
	private readonly log = inject(LoggerService).get('ScreenShareService');

	/** Whether the local participant is sharing their screen. */
	readonly enabled: Signal<boolean> = computed(
		() => this.participantService.localParticipant()?.isScreenShareEnabled ?? false
	);

	private starting: Promise<unknown> = Promise.resolve();

	private readonly stopWhenEnded = () => {
		this.log.d('Clicked native stop button. Stopping screen sharing');
		this.setEnabled(false).catch((error) => this.log.w('Failed to stop the screen share that ended:', error));
	};

	/**
	 * Share or unshare the local participant screen. The screen's video and audio are published separately and
	 * LiveKit unpublishes only what is already published, so a stop waits for the start in progress.
	 * @param enabled: true to share the screen, false to unshare it
	 */
	async setEnabled(enabled: boolean): Promise<void> {
		if (!enabled) {
			await this.starting;
			return this.applyEnabled(false);
		}

		const start = this.applyEnabled(true);
		this.starting = Promise.allSettled([this.starting, start]);
		return start;
	}

	private async applyEnabled(enabled: boolean): Promise<void> {
		const localParticipant = this.participantService.localParticipant();
		const options = this.captureOptions();
		const track = await localParticipant?.setScreenShareEnabled(enabled, options);

		if (enabled && track) {
			// Set all videos to normal size when a local screen is shared
			this.streamLayoutService.unpinAllStreams();
			this.streamLayoutService.toggleStreamPinned(track.trackSid);
			this.streamLayoutService.recordScreenSharePublication(track.trackSid, new Date().getTime());

			track.addListener('ended', this.stopWhenEnded);
		} else if (!enabled && track) {
			// Enlarge the last screen shared when a local screen is stopped
			this.streamLayoutService.clearScreenSharePublication(track.trackSid);
			this.streamLayoutService.unpinAllStreams();
			this.streamLayoutService.setLastScreenPinned();
		}

		localParticipant?.bump();
	}

	/**
	 * Switches the active screen share track showing a native browser dialog to select a screen or window.
	 */
	async switch(): Promise<void> {
		const localParticipant = this.participantService.localParticipant();

		if (!localParticipant) {
			this.log.e('Local participant is undefined when switching screenshare');
			return;
		}

		// Chrome / Safari: seamless replaceTrack keeps the same publication SID.
		const options = this.captureOptions();
		const [newTrack] = await localParticipant.createScreenTracks(options);

		if (newTrack) {
			newTrack.addListener('ended', this.stopWhenEnded);

			try {
				await localParticipant.switchScreenshare(newTrack);
			} catch (error) {
				newTrack.stop();
				throw error;
			}
		}
	}

	private captureOptions(): ScreenShareCaptureOptions {
		return {
			// Played as the shared surface plays it: the microphone's voice processing would filter music
			// and keep sending a silent tab. Only system audio can contain the meeting itself.
			audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true },
			video: {
				displaySurface: 'browser' // Set browser tab as default options
			},
			systemAudio: 'include', // Include system audio as an option
			resolution: VideoPresets.h1080.resolution,
			contentHint: 'text', // Optimized for detailed content, adjust based on use case
			suppressLocalAudioPlayback: true, // Prevent echo by not playing local audio
			selfBrowserSurface: 'exclude', // Avoid self capture to prevent mirror effect
			surfaceSwitching: 'include', // Allow users to switch shared tab dynamically
			preferCurrentTab: false // Do not force current tab to be selected
		};
	}
}
