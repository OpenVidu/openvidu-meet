import { InjectionToken, InputSignal, OutputEmitterRef, Type } from '@angular/core';
import { MeetRecordingInfo } from '@openvidu-meet/typings';

/** What the recording view page and the console recording detail page give a recording player. */
export interface RecordingPlayer {
	recording: InputSignal<MeetRecordingInfo>;
	recordingSecret: InputSignal<string | undefined>;
	/** True on the console recording detail page, where the player may list more about the recording. */
	showDetails: InputSignal<boolean>;
	/** Emitted when the person asks to load the recording again. */
	retry: OutputEmitterRef<void>;
}

/** Loads the component both recording pages render; an edition provides its own to replace CE's player. */
export const RECORDING_PLAYER = new InjectionToken<() => Promise<Type<RecordingPlayer>>>('RECORDING_PLAYER', {
	factory: () => () =>
		import('../components/recording-video-player/recording-video-player.component').then(
			(module) => module.RecordingVideoPlayerComponent
		)
});
