import { MeetRecordingEncodingOptions, MeetRecordingEncodingPreset } from '@openvidu-meet/typings';
import { encodingKbps, EncodingSetting } from '../../../shared/models/broadcast.model';

/** The three choices a preset stands for. */
export interface EncodingFormat {
	orientation: 'landscape' | 'portrait';
	resolution: 720 | 1080;
	frameRate: 30 | 60;
}

export const splitEncodingPreset = (preset: MeetRecordingEncodingPreset): EncodingFormat => ({
	orientation: preset.startsWith('PORTRAIT_') ? 'portrait' : 'landscape',
	resolution: preset.includes('1080P') ? 1080 : 720,
	frameRate: preset.endsWith('_60') ? 60 : 30
});

export const joinEncodingPreset = ({
	orientation,
	resolution,
	frameRate
}: EncodingFormat): MeetRecordingEncodingPreset =>
	`${orientation === 'portrait' ? 'PORTRAIT_' : ''}H264_${resolution}P_${frameRate}` as MeetRecordingEncodingPreset;

export const closestEncodingPreset = ({ video }: MeetRecordingEncodingOptions): MeetRecordingEncodingPreset =>
	joinEncodingPreset({
		orientation: video.width >= video.height ? 'landscape' : 'portrait',
		resolution: Math.min(video.width, video.height) >= 1080 ? 1080 : 720,
		frameRate: video.framerate >= 45 ? 60 : 30
	});

export const encodingDimensions = ({ orientation, resolution }: EncodingFormat): { width: number; height: number } => {
	const long = (resolution * 16) / 9;

	return orientation === 'portrait' ? { width: resolution, height: long } : { width: long, height: resolution };
};

export const recordingBytesPerHour = (encoding: EncodingSetting): number => (encodingKbps(encoding) * 1000 * 3600) / 8;
