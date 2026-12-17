import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { MeetRecordingStatus } from '@openvidu-meet/typings';
import express from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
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
app.get('/streams/:name', (req, res) =>
	sendRecordingStream(req, res, `stream '${req.params.name}'`, () => openStream())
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
			contentType: 'application/octet-stream',
			attachmentName: 'room-1--uid1.bin'
		});

		expect(response.status).toBe(200);
		expect(response.headers['content-type']).toBe('application/octet-stream');
		expect(response.headers['content-length']).toBeUndefined();
		expect(response.headers['accept-ranges']).toBeUndefined();
		expect(response.headers['content-disposition']).toBe('attachment; filename="room-1--uid1.bin"');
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
			contentType: 'video/mp4',
			attachmentName: 'a.mp4'
		});

		const response = await request(app).get('/streams/a').set('Range', 'bytes=2-5').responseType('blob');

		expect(response.status).toBe(206);
		expect(response.headers['content-range']).toBe('bytes 2-5/10');
		expect(response.headers['content-length']).toBe('4');
		expect(response.headers['content-type']).toBe('video/mp4');
		expect(response.headers['content-disposition']).toBeUndefined();
		expect(response.body.toString()).toBe('cdef');
	});

	it('answers the error that opening the stream throws', async () => {
		openStream = async () => {
			throw errorRecordingNotFound('room-1--EG_1--uid1');
		};

		const response = await request(app).get('/streams/a');

		expect(response.status).toBe(404);
	});

	it('destroys the stream when the client left while it was opening', async () => {
		const fileStream = new Readable({ read() {} });
		let clientLeft!: () => void;
		const gone = new Promise<void>((resolve) => (clientLeft = resolve));
		let opening!: () => void;
		const started = new Promise<void>((resolve) => (opening = resolve));
		openStream = async () => {
			opening();
			await gone;
			return { fileSize: 10, fileStream, contentType: 'video/mp4', attachmentName: 'a.mp4' };
		};
		const server = http
			.createServer(
				express().get('/streams/:name', (req, res) => {
					res.on('close', clientLeft);
					return sendRecordingStream(req, res, 'stream', () => openStream());
				})
			)
			.listen(0);

		try {
			const req = http.request({ port: (server.address() as AddressInfo).port, path: '/streams/a' });
			req.on('error', () => undefined);
			req.end();
			await started;
			req.destroy();
			await gone;
			await new Promise((resolve) => setImmediate(resolve));

			expect(fileStream.destroyed).toBe(true);
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	});
});
