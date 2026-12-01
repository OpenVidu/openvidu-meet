import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { MeetRecordingStatus } from '@openvidu-meet/typings';
import express from 'express';
import { Readable } from 'stream';
import request from 'supertest';
import { container, registerDependencies } from '../../../src/config/dependency-injector.config.js';
import { downloadRecordingMedia, sendRecordingStream } from '../../../src/controllers/recording.controller.js';
import { errorRecordingNotFound } from '../../../src/models/error.model.js';
import type { RecordingStream } from '../../../src/services/recording.service.js';
import { RecordingService } from '../../../src/services/recording.service.js';

const recordingService = { getRecordingDownload: jest.fn() } as unknown as RecordingService & {
	getRecordingDownload: jest.Mock<() => Promise<RecordingStream>>;
};

const app = express().get('/recordings/:recordingId/download', (req, res) => {
	res.locals.recording = { status: MeetRecordingStatus.COMPLETE, layout: 'grid' };
	return downloadRecordingMedia(req, res);
});

let openStream: () => Promise<RecordingStream>;
app.get('/files/:fileId', (req, res) =>
	sendRecordingStream(req, res, `file '${req.params.fileId}'`, () => openStream())
);

const download = (stream: Omit<RecordingStream, 'fileStream'>) => {
	recordingService.getRecordingDownload.mockResolvedValue({ ...stream, fileStream: Readable.from(['bytes']) });
	return request(app).get('/recordings/room-1--EG_1--uid1/download').responseType('blob');
};

beforeAll(() => {
	registerDependencies();
	container.rebind(RecordingService).toConstantValue(recordingService);
});

describe('downloadRecordingMedia', () => {
	it('sends a download of known size with its length', async () => {
		const response = await download({
			fileSize: 5,
			contentType: 'video/mp4',
			attachmentName: 'room-1--uid1.mp4'
		});

		expect(response.status).toBe(200);
		expect(response.headers['content-length']).toBe('5');
		expect(response.headers['accept-ranges']).toBe('bytes');
		expect(response.headers['content-disposition']).toBe('attachment; filename="room-1--uid1.mp4"');
	});

	it('sends a download of unknown size without a length nor ranges', async () => {
		const response = await download({
			fileSize: undefined,
			contentType: 'application/zip',
			attachmentName: 'room-1--EG_1--uid1.zip'
		});

		expect(response.status).toBe(200);
		expect(response.headers['content-type']).toBe('application/zip');
		expect(response.headers['content-length']).toBeUndefined();
		expect(response.headers['accept-ranges']).toBeUndefined();
		expect(response.headers['content-disposition']).toBe('attachment; filename="room-1--EG_1--uid1.zip"');
		expect(response.body.toString()).toBe('bytes');
	});
});

describe('sendRecordingStream', () => {
	it('answers 206 with the Content-Range of a stream that covers a range, inline', async () => {
		openStream = async () => ({
			fileSize: 10,
			start: 2,
			end: 5,
			fileStream: Readable.from(['cdef']),
			contentType: 'video/webm',
			attachmentName: 'a.webm'
		});

		const response = await request(app).get('/files/a.webm').set('Range', 'bytes=2-5').responseType('blob');

		expect(response.status).toBe(206);
		expect(response.headers['content-range']).toBe('bytes 2-5/10');
		expect(response.headers['content-length']).toBe('4');
		expect(response.headers['content-type']).toBe('video/webm');
		expect(response.headers['content-disposition']).toBeUndefined();
		expect(response.body.toString()).toBe('cdef');
	});

	it('answers the error that opening the stream throws', async () => {
		openStream = async () => {
			throw errorRecordingNotFound('room-1--EG_1--uid1');
		};

		const response = await request(app).get('/files/a.webm');

		expect(response.status).toBe(404);
	});
});
