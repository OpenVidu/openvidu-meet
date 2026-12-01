import type { MeetRecordingField } from '@openvidu-meet/typings';
import type { Request, Response } from 'express';
import type { Readable } from 'stream';
import type { z } from 'zod';
import { handleError, rejectRequestFromMeetError } from '../middlewares/error-handler.middleware.js';
import type { StartRecordingReqSchema } from '../models/zod-schemas/recording.schema.js';
import { container } from '../config/dependency-injector.config.js';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { RecordingHelper } from '../helpers/recording.helper.js';
import { errorRecordingsZipEmpty, internalError } from '../models/error.model.js';
import { AnalyticsService } from '../services/analytics.service.js';
import { LoggerService } from '../services/logger.service.js';
import type { RecordingMedia, RecordingStream } from '../services/recording.service.js';
import { RecordingService } from '../services/recording.service.js';
import { getBaseUrl } from '../utils/url.utils.js';

export const startRecording = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const recordingService = container.get(RecordingService);
	const { roomId, config } = req.body as z.infer<typeof StartRecordingReqSchema>;
	const { fields } = res.locals.validatedQuery as { fields?: MeetRecordingField[] };
	logger.info(`Starting recording in room '${roomId}'`);

	try {
		let recordingInfo = await recordingService.startRecording(roomId, config);
		res.setHeader(
			'Location',
			`${getBaseUrl()}${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingInfo.recordingId}`
		);

		recordingInfo = RecordingHelper.applyFieldFilters(recordingInfo, fields);
		return res.status(201).json(recordingInfo);
	} catch (error) {
		handleError(res, error, `starting recording in room '${roomId}'`);
	}
};

export const stopRecording = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const recordingId = req.params.recordingId as string;
	const { fields } = res.locals.validatedQuery as { fields?: MeetRecordingField[] };

	try {
		logger.info(`Stopping recording '${recordingId}'`);
		const recordingService = container.get(RecordingService);

		let recordingInfo = await recordingService.stopRecording(recordingId);
		res.setHeader('Location', `${getBaseUrl()}${INTERNAL_CONFIG.API_BASE_PATH_V1}/recordings/${recordingId}`);

		recordingInfo = RecordingHelper.applyFieldFilters(recordingInfo, fields);
		return res.status(202).json(recordingInfo);
	} catch (error) {
		handleError(res, error, `stopping recording '${recordingId}'`);
	}
};

export const getRecordings = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const recordingService = container.get(RecordingService);
	const queryParams = res.locals.validatedQuery ?? {};

	logger.verbose('Getting all recordings');

	try {
		const { recordings, isTruncated, nextPageToken } = await recordingService.getAllRecordings(queryParams);
		const maxItems = Number(queryParams.maxItems);

		return res.status(200).json({
			recordings,
			pagination: {
				isTruncated,
				nextPageToken,
				maxItems
			}
		});
	} catch (error) {
		handleError(res, error, 'getting recordings');
	}
};

export const getRecordingsSummary = async (_req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	logger.verbose('Getting recordings summary');

	try {
		const summary = await container.get(AnalyticsService).getRecordingsSummary(res.locals.validatedQuery);
		return res.status(200).json(summary);
	} catch (error) {
		handleError(res, error, 'getting recordings summary');
	}
};

export const bulkDeleteRecordings = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const recordingService = container.get(RecordingService);
	const { recordingIds } = res.locals.validatedQuery as { recordingIds: string[] };
	const { accessible = [], failed: preFailed = [] } = res.locals.bulkRecordings ?? {};

	logger.info(`Deleting recordings: ${String(recordingIds)}`);

	try {
		const { deleted, failed } =
			accessible.length > 0
				? await recordingService.bulkDeleteRecordings(accessible)
				: { deleted: [], failed: [] };
		const allFailed = [...preFailed, ...failed];

		// All recordings were successfully deleted
		if (allFailed.length === 0) {
			return res.status(200).json({ message: 'All recordings deleted successfully', deleted, failed: [] });
		}

		// Some or all recordings could not be deleted
		return res
			.status(400)
			.json({ message: `${allFailed.length} recording(s) could not be deleted`, deleted, failed: allFailed });
	} catch (error) {
		handleError(res, error, 'deleting recordings');
	}
};

export const getRecording = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const recordingService = container.get(RecordingService);
	const recordingId = req.params.recordingId as string;
	const { fields } = res.locals.validatedQuery as { fields?: MeetRecordingField[] };

	logger.verbose(`Getting recording '${recordingId}'`);

	try {
		const recordingInfo = await recordingService.getRecording(recordingId, fields);
		return res.status(200).json(recordingInfo);
	} catch (error) {
		handleError(res, error, `getting recording '${recordingId}'`);
	}
};

export const deleteRecording = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const recordingService = container.get(RecordingService);
	const recordingId = req.params.recordingId as string;
	logger.info(`Deleting recording '${recordingId}'`);

	try {
		await recordingService.deleteRecording(recordingId);
		return res.status(200).json({ message: `Recording '${recordingId}' deleted successfully` });
	} catch (error) {
		handleError(res, error, `deleting recording '${recordingId}'`);
	}
};

/**
 * Writes a recording's media to the response, either inline (playback: a stream that covers a range is
 * answered with 206 and its `Content-Range`, for seeking) or as an attachment (download:
 * `Content-Disposition` makes the browser save the file instead of navigating to it). A stream of unknown
 * size is sent without a length and without ranges. The stream is destroyed when the client goes away.
 *
 * @param what - What is streamed, for logs and errors (for example `recording 'roomId--EG_x--uid'`)
 * @param openStream - Opens the stream; its errors are answered like those of any controller
 */
export const sendRecordingStream = async (
	req: Request,
	res: Response,
	what: string,
	openStream: () => Promise<RecordingStream>,
	asAttachment = false
) => {
	const logger = container.get(LoggerService);
	const range = req.headers.range;
	let fileStream: Readable | undefined;

	try {
		logger.debug(`Streaming ${what}${asAttachment ? ' as attachment' : ''}`);
		const result = await openStream();
		const { fileSize, start, end, contentType, attachmentName } = result;
		const contentDisposition = asAttachment ? `attachment; filename="${attachmentName}"` : undefined;
		fileStream = result.fileStream;

		fileStream.on('error', (streamError) => {
			logger.warn(`Error streaming ${what}`, streamError);

			if (!res.headersSent) {
				const error = internalError(`streaming ${what}`);
				rejectRequestFromMeetError(res, error);
			}

			res.end();
		});

		// Handle client disconnection
		req.on('close', () => {
			if (fileStream && !fileStream.destroyed) {
				logger.debug(`Client closed connection for ${what}`);
				fileStream.destroy();
			}
		});

		// Handle partial requests (HTTP Range requests)
		if (range && fileSize && start !== undefined && end !== undefined) {
			const contentLength = end - start + 1;

			// Set headers for partial content response
			res.writeHead(206, {
				'Content-Range': `bytes ${start}-${end}/${fileSize}`,
				'Accept-Ranges': 'bytes',
				'Content-Length': contentLength,
				'Content-Type': contentType,
				'Cache-Control': 'public, max-age=3600',
				...(contentDisposition ? { 'Content-Disposition': contentDisposition } : {})
			});
		} else {
			// Set headers for full content response
			res.writeHead(200, {
				...(fileSize ? { 'Accept-Ranges': 'bytes', 'Content-Length': fileSize } : {}),
				'Content-Type': contentType,
				'Cache-Control': 'public, max-age=3600',
				...(contentDisposition ? { 'Content-Disposition': contentDisposition } : {})
			});
		}

		fileStream
			.pipe(res)
			.on('finish', () => {
				logger.debug(`Finished streaming ${what}`);
				res.end();
			})
			.on('error', (err) => {
				logger.warn(`Error in response stream for ${what}`, err);

				if (!res.headersSent) {
					res.status(500).end();
				}
			});
	} catch (error) {
		if (fileStream && !fileStream.destroyed) {
			fileStream.destroy();
		}

		handleError(res, error, `streaming ${what}`);
	}
};

/** Streams the recording of the request inline, or as an attachment for its download. */
const streamRecordingMedia = (req: Request, res: Response, asAttachment: boolean) => {
	const recordingId = req.params.recordingId as string;
	const recording = res.locals.recording as RecordingMedia;
	const range = req.headers.range;
	const recordingService = container.get(RecordingService);

	return sendRecordingStream(
		req,
		res,
		`recording '${recordingId}'`,
		() =>
			asAttachment
				? recordingService.getRecordingDownload(recordingId, recording, range)
				: recordingService.getRecordingAsStream(recordingId, recording, range),
		asAttachment
	);
};

/**
 * Get recording media
 *
 * This controller endpoint retrieves a recording by its ID and streams it as a video/mp4 file.
 * It supports HTTP range requests, allowing for features like video seeking and partial downloads.
 */
export const getRecordingMedia = async (req: Request, res: Response) => {
	return streamRecordingMedia(req, res, false);
};

/**
 * Download recording media
 *
 * Same stream as getRecordingMedia, served with `Content-Disposition: attachment` so the browser
 * saves the file. A separate endpoint because playing and downloading are gated by different
 * permissions (recordingPlay vs recordingDownload) and the server cannot tell the intent apart on
 * the shared /media endpoint.
 */
export const downloadRecordingMedia = async (req: Request, res: Response) => {
	return streamRecordingMedia(req, res, true);
};

export const getRecordingUrl = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const recordingService = container.get(RecordingService);
	const recordingId = req.params.recordingId as string;
	const { privateAccess } = res.locals.validatedQuery as { privateAccess: boolean };

	logger.verbose(`Getting URL for recording '${recordingId}'`);

	try {
		const recordingUrl = await recordingService.generateRecordingUrl(recordingId, privateAccess);
		return res.status(200).json({ url: recordingUrl });
	} catch (error) {
		handleError(res, error, `getting URL for recording '${recordingId}'`);
	}
};

export const getRecordingLink = async (req: Request, res: Response) => {
	const recordingService = container.get(RecordingService);
	const recordingId = req.params.recordingId as string;
	const recordingSecret = req.query.recordingSecret as string;

	try {
		const { download } = await recordingService.getRecordingSecretGrant(recordingId, recordingSecret);
		return res.status(200).json({ download });
	} catch (error) {
		handleError(res, error, `getting the link of recording '${recordingId}'`);
	}
};

export const downloadRecordingsZip = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const recordingService = container.get(RecordingService);

	const { recordingIds } = res.locals.validatedQuery as { recordingIds: string[] };
	const { accessible = [], failed = [] } = res.locals.bulkRecordings ?? {};

	logger.info(`Preparing ZIP download for recordings: ${String(recordingIds)}`);

	failed.forEach((failure) => {
		logger.warn(
			`Skipping recording '${failure.recordingId}' from ZIP download due to access issue: ${failure.error}`
		);
	});

	if (accessible.length === 0) {
		handleError(res, errorRecordingsZipEmpty(), 'downloading recordings ZIP');
		return;
	}

	res.setHeader('Content-Type', 'application/zip');
	res.setHeader('Content-Disposition', 'attachment; filename="recordings.zip"');

	const download = new AbortController();
	res.on('close', () => download.abort());

	try {
		await recordingService.writeRecordingsZip(
			recordingService.zipEntriesOfRecordings(accessible),
			res,
			download.signal
		);
	} catch (error) {
		if (!download.signal.aborted) {
			logger.error('Error writing recordings ZIP', error);
		}

		res.destroy();
	}
};
