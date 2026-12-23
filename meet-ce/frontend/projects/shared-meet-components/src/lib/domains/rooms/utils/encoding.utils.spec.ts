import {
	MeetRecordingAudioCodec,
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingVideoCodec
} from '@openvidu-meet/typings';
import { broadcastUploadMbps } from '../../../shared/models/broadcast.model';
import { formatBytes } from '../../../shared/utils/format.utils';
import {
	closestEncodingPreset,
	encodingDimensions,
	joinEncodingPreset,
	recordingBytesPerHour,
	splitEncodingPreset
} from './encoding.utils';

const options = (width: number, height: number, framerate: number, bitrate = 5000): MeetRecordingEncodingOptions => ({
	video: {
		width,
		height,
		framerate,
		bitrate,
		codec: MeetRecordingVideoCodec.H264_HIGH,
		keyFrameInterval: 2,
		depth: 24
	},
	audio: { codec: MeetRecordingAudioCodec.OPUS, bitrate: 128, frequency: 48000 }
});

describe('encoding utils', () => {
	it('splits every preset into its choices and joins them back', () => {
		for (const preset of Object.values(MeetRecordingEncodingPreset)) {
			expect(joinEncodingPreset(splitEncodingPreset(preset))).toBe(preset);
		}

		expect(splitEncodingPreset(MeetRecordingEncodingPreset.PORTRAIT_H264_1080P_60)).toEqual({
			orientation: 'portrait',
			resolution: 1080,
			frameRate: 60
		});
	});

	it('takes the closest preset to the options', () => {
		expect(closestEncodingPreset(options(1920, 1080, 25))).toBe(MeetRecordingEncodingPreset.H264_1080P_30);
		expect(closestEncodingPreset(options(720, 1280, 45))).toBe(MeetRecordingEncodingPreset.PORTRAIT_H264_720P_60);
		expect(closestEncodingPreset(options(1080, 1080, 44))).toBe(MeetRecordingEncodingPreset.H264_1080P_30);
		expect(closestEncodingPreset(options(640, 480, 60))).toBe(MeetRecordingEncodingPreset.H264_720P_60);
	});

	it('gives the size of a preset, swapped in portrait', () => {
		expect(encodingDimensions({ orientation: 'landscape', resolution: 720, frameRate: 30 })).toEqual({
			width: 1280,
			height: 720
		});
		expect(encodingDimensions({ orientation: 'portrait', resolution: 1080, frameRate: 30 })).toEqual({
			width: 1080,
			height: 1920
		});
	});

	it('estimates an hour of recording in the recording size format', () => {
		expect(formatBytes(recordingBytesPerHour(MeetRecordingEncodingPreset.H264_720P_30))).toBe('1.3 GB');
		expect(formatBytes(recordingBytesPerHour(options(1920, 1080, 25)))).toBe('2.1 GB');
	});

	it('prices the upload of each destination at its encoding, summing before rounding', () => {
		expect(broadcastUploadMbps(MeetRecordingEncodingPreset.H264_720P_30)).toBe(3.1);
		expect(broadcastUploadMbps(MeetRecordingEncodingPreset.H264_1080P_60)).toBe(6.1);
		expect(broadcastUploadMbps(MeetRecordingEncodingPreset.H264_1080P_60, 2)).toBe(12.3);
		expect(broadcastUploadMbps(options(1920, 1080, 25))).toBe(5.1);
	});
});
