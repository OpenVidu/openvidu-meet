import { describe, expect, it } from '@jest/globals';
import { EgressStatus } from '@livekit/protocol';
import type { MeetRecordingInfo } from '@openvidu-meet/typings';
import { MeetRecordingEncodingPreset, MeetRecordingLayout } from '@openvidu-meet/typings';
import {
	EgressInfo,
	EncodingOptions,
	EncodingOptionsPreset,
	FileOutput,
	Output,
	StartEgressRequest,
	StreamOutput,
	TemplateSource
} from 'livekit-server-sdk';
import { EgressHelper } from '../../../src/helpers/egress.helper.js';
import { EncodingConverter } from '../../../src/helpers/encoding-converter.helper.js';
import { RecordingHelper } from '../../../src/helpers/recording.helper.js';

const recordingEgress = (request?: { layout?: string; encoding?: StartEgressRequest['encoding'] }, file: object = {}) =>
	new EgressInfo({
		egressId: 'EG_1',
		roomName: 'room-1',
		request: request
			? {
					case: 'egress',
					value: new StartEgressRequest({
						roomName: 'room-1',
						source: { case: 'template', value: new TemplateSource({ layout: request.layout }) },
						encoding: request.encoding
					})
				}
			: { case: undefined },
		fileResults: [{ filename: 'openvidu-meet/recordings/room-1/room-1--uid1.mp4', ...file }]
	});

describe('RecordingHelper reading a recording egress', () => {
	it('names the recording after its room, its egress and the uid of its file', () => {
		const egress = recordingEgress({ layout: 'grid' });

		expect(RecordingHelper.extractFilename(egress)).toBe('room-1--uid1.mp4');
		expect(RecordingHelper.extractRecordingIdFromEgress(egress)).toBe('room-1--EG_1--uid1');
	});

	it('stores a recording under its room', () => {
		const recording = { roomId: 'room-1', filename: 'room-1--uid1.mp4' } as MeetRecordingInfo;

		expect(RecordingHelper.extractFilename(recording)).toBe('room-1/room-1--uid1.mp4');
	});

	it.each([
		['grid', MeetRecordingLayout.GRID],
		['speaker', MeetRecordingLayout.SPEAKER],
		['single-speaker', MeetRecordingLayout.SINGLE_SPEAKER],
		['some-future-layout', MeetRecordingLayout.GRID]
	])('reads the LiveKit layout %s as %s', (layout, expected) => {
		expect(RecordingHelper.extractRecordingLayout(recordingEgress({ layout }))).toBe(expected);
	});

	it('reads the encoding preset the recording was started with', () => {
		const egress = recordingEgress({
			layout: 'grid',
			encoding: { case: 'preset', value: EncodingOptionsPreset.H264_720P_30 }
		});

		expect(RecordingHelper.extractRecordingEncoding(egress)).toBe(MeetRecordingEncodingPreset.H264_720P_30);
	});

	it('reads the advanced encoding options the recording was started with', () => {
		const options = new EncodingOptions({ width: 640, height: 360, framerate: 15, videoBitrate: 800 });
		const encoding = { case: 'advanced' as const, value: options };
		const egress = recordingEgress({ layout: 'grid', encoding });

		expect(RecordingHelper.extractRecordingEncoding(egress)).toEqual(EncodingConverter.fromLivekit(encoding));
		expect(RecordingHelper.extractRecordingEncoding(egress)).toMatchObject({ video: { width: 640, height: 360 } });
	});

	it('reads the default preset from an egress started without encoding options', () => {
		expect(RecordingHelper.extractRecordingEncoding(recordingEgress({ layout: 'grid' }))).toBe(
			MeetRecordingEncodingPreset.H264_720P_30
		);
	});

	it('reads no layout or encoding from an egress that is not a template egress', () => {
		const egress = recordingEgress();

		expect(RecordingHelper.extractRecordingLayout(egress)).toBeUndefined();
		expect(RecordingHelper.extractRecordingEncoding(egress)).toBeUndefined();
	});

	it('reads the size, duration and end of a finished file, and none of an unfinished one', () => {
		const finished = recordingEgress({}, { size: 2048n, duration: 3_500_000_000n });
		finished.endedAt = 1_700_000_000_123_456_789n;

		expect(RecordingHelper.extractSize(finished)).toBe(2048);
		expect(RecordingHelper.extractDuration(finished)).toBe(3.5);
		expect(RecordingHelper.extractEndDate(finished)).toBe(1_700_000_000_123);

		const unfinished = recordingEgress({});
		expect(RecordingHelper.extractSize(unfinished)).toBeUndefined();
		expect(RecordingHelper.extractDuration(unfinished)).toBeUndefined();
		expect(RecordingHelper.extractEndDate(unfinished)).toBeUndefined();
		expect(RecordingHelper.extractSize(new EgressInfo({}))).toBeUndefined();
	});
});

describe('RecordingHelper reading a recording egress by its request', () => {
	const filepath = 'openvidu-meet/recordings/room-1/room-1--uid1';
	const requestedEgress = (outputs: Output[], file?: object) =>
		new EgressInfo({
			egressId: 'EG_1',
			roomName: 'room-1',
			status: EgressStatus.EGRESS_ACTIVE,
			request: {
				case: 'egress',
				value: new StartEgressRequest({
					roomName: 'room-1',
					source: { case: 'template', value: new TemplateSource({ layout: 'grid' }) },
					outputs
				})
			},
			fileResults: file ? [{ filename: `${filepath}.mp4`, ...file }] : []
		});
	const fileOutputs = [new Output({ config: { case: 'file', value: new FileOutput({ filepath }) } })];

	it('names a composite recording the same from its requested path as from its file', () => {
		const composite = requestedEgress(fileOutputs, { size: 2048n, duration: 3_500_000_000n });

		expect(RecordingHelper.extractRecordingIdFromEgress(composite)).toBe('room-1--EG_1--uid1');
		expect(RecordingHelper.extractRecordingIdFromEgress(recordingEgress({ layout: 'grid' }))).toBe(
			'room-1--EG_1--uid1'
		);
		expect(RecordingHelper.toRecordingInfo(composite, 'Room 1')).toMatchObject({
			recordingId: 'room-1--EG_1--uid1',
			roomId: 'room-1',
			roomName: 'Room 1',
			layout: MeetRecordingLayout.GRID,
			encoding: MeetRecordingEncodingPreset.H264_720P_30,
			status: 'active',
			filename: 'room-1--uid1.mp4',
			size: 2048,
			duration: 3.5
		});
	});

	it('names a recording whose egress has reported no file yet, without a filename, size, start or duration', () => {
		const starting = requestedEgress(fileOutputs);
		const info = RecordingHelper.toRecordingInfo(starting, 'Room 1');

		expect(RecordingHelper.extractRecordingIdFromEgress(starting)).toBe('room-1--EG_1--uid1');
		expect(info).toMatchObject({ recordingId: 'room-1--EG_1--uid1', layout: MeetRecordingLayout.GRID });
		expect([info.filename, info.size, info.startDate, info.duration]).toEqual([
			undefined,
			undefined,
			undefined,
			undefined
		]);
	});

	it('takes the uid from the segment of the requested path that names the room, wherever the path goes on', () => {
		const nested = requestedEgress([
			new Output({
				config: {
					case: 'file',
					value: new FileOutput({ filepath: `${filepath}/part-1` })
				}
			})
		]);

		expect(RecordingHelper.extractRecordingIdFromEgress(nested)).toBe('room-1--EG_1--uid1');
	});

	it('reads a stream egress as the broadcast it is, never as a recording with a file', () => {
		const stream = requestedEgress([
			new Output({ config: { case: 'stream', value: new StreamOutput({ urls: ['rtmp://host/app/key'] }) } })
		]);

		expect(EgressHelper.outputOf(stream)).toBe('stream');
		expect(EgressHelper.isFileEgress(stream)).toBe(false);
	});
});

describe('RecordingHelper.extractInfoFromRecordingId', () => {
	it('splits a recording id into its room, egress and uid', () => {
		expect(RecordingHelper.extractInfoFromRecordingId('room-1--EG_1--uid1')).toEqual({
			roomId: 'room-1',
			egressId: 'EG_1',
			uid: 'uid1'
		});
	});

	it.each(['room-1', 'room-1--EG_1', '--EG_1--uid1', 'room-1----uid1', 'room-1--EG_1--'])(
		'refuses the malformed recording id %j',
		(recordingId) => {
			expect(() => RecordingHelper.extractInfoFromRecordingId(recordingId)).toThrow(
				`Invalid recordingId format: ${recordingId}`
			);
		}
	);
});
