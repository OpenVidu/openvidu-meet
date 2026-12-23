import { MeetRecordingEncodingOptions, MeetRecordingEncodingPreset } from '@openvidu-meet/typings';

/** A room's `encoding`: one of the presets, or the options set through the REST API. */
export type EncodingSetting = MeetRecordingEncodingPreset | MeetRecordingEncodingOptions;

/** The encoding of a room that chooses none. */
export const DEFAULT_ENCODING = MeetRecordingEncodingPreset.H264_720P_30;

/** The nominal video bitrate of each preset, in kbps. */
const PRESET_VIDEO_KBPS: Record<MeetRecordingEncodingPreset, number> = {
	H264_720P_30: 3000,
	H264_720P_60: 4500,
	H264_1080P_30: 4500,
	H264_1080P_60: 6000,
	PORTRAIT_H264_720P_30: 3000,
	PORTRAIT_H264_720P_60: 4500,
	PORTRAIT_H264_1080P_30: 4500,
	PORTRAIT_H264_1080P_60: 6000
};

const PRESET_AUDIO_KBPS = 128;

/** The bitrate of a composed stream with that encoding, video and audio, in kbps. */
export const encodingKbps = (encoding: EncodingSetting): number =>
	typeof encoding === 'string'
		? PRESET_VIDEO_KBPS[encoding] + PRESET_AUDIO_KBPS
		: encoding.video.bitrate + encoding.audio.bitrate;

/** kbps as the Mbps the UI shows, with one decimal. */
export const toMbps = (kbps: number): number => Math.round(kbps / 100) / 10;

/**
 * What streaming to that many destinations at once costs the server in upload, in Mbps, each sent the
 * same encoding. Shown wherever destinations are chosen, so nobody takes streaming to be free.
 */
export const broadcastUploadMbps = (encoding: EncodingSetting, destinations = 1): number =>
	toMbps(encodingKbps(encoding) * destinations);

/** A streaming platform Meet shows its own icon for, told apart by the host of the RTMP URL. */
export type BroadcastPlatform = 'youtube' | 'facebook' | 'instagram' | 'x' | 'vimeo' | 'twitch' | 'kick' | 'other';

export const BROADCAST_PLATFORM_LABELS: Record<BroadcastPlatform, string> = {
	youtube: 'YouTube',
	facebook: 'Facebook',
	instagram: 'Instagram',
	x: 'X',
	vimeo: 'Vimeo',
	twitch: 'Twitch',
	kick: 'Kick',
	other: 'RTMP server'
};
