import type { Request, Response } from 'express';
import type { Readable } from 'stream';
import { container } from '../config/dependency-injector.config.js';
import { handleError, rejectRequestFromMeetError } from '../middlewares/error-handler.middleware.js';
import { internalError } from '../models/error.model.js';
import { LoggerService } from '../services/logger.service.js';

/** A stored file as a stream, with the range it covers and the headers of its response. */
export type MediaResponse = {
	fileSize: number | undefined;
	fileStream: Readable;
	start?: number;
	end?: number;
	headers: Record<string, string>;
};

/**
 * Writes the media of a stored file to the response: `200`, or `206` with its `Content-Range` when the stream
 * covers the range the request asked for. A stream of unknown size is sent without a length and without ranges.
 * The stream is destroyed when the client goes away.
 *
 * @param what - What is streamed, for logs and errors
 * @param openStream - Opens the stream; its errors are answered like those of any controller
 */
export const sendStoredMedia = async (
	req: Request,
	res: Response,
	what: string,
	openStream: () => Promise<MediaResponse>
) => {
	const logger = container.get(LoggerService);
	let fileStream: Readable | undefined;

	res.on('close', () => {
		if (fileStream && !fileStream.destroyed) {
			logger.debug(`Client closed connection for ${what}`);
			fileStream.destroy();
		}
	});

	try {
		logger.debug(`Streaming ${what}`);
		const result = await openStream();
		const { fileSize, start, end, headers } = result;
		fileStream = result.fileStream;

		if (res.closed) {
			fileStream.destroy();
			return;
		}

		fileStream.on('error', (streamError) => {
			logger.warn(`Error streaming ${what}`, streamError);

			if (!res.headersSent) {
				const error = internalError(`streaming ${what}`);
				rejectRequestFromMeetError(res, error);
			}

			res.end();
		});

		if (req.headers.range && fileSize && start !== undefined && end !== undefined) {
			res.writeHead(206, {
				'Content-Range': `bytes ${start}-${end}/${fileSize}`,
				'Accept-Ranges': 'bytes',
				'Content-Length': end - start + 1,
				...headers
			});
		} else {
			res.writeHead(200, {
				...(fileSize ? { 'Accept-Ranges': 'bytes', 'Content-Length': fileSize } : {}),
				...headers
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

/**
 * Writes a ZIP to the response as an attachment, as it is built. The status is sent with its first bytes, so a
 * failure cuts the response.
 *
 * @param fileName - The name the client saves it under
 * @param write - Writes the ZIP into the response, stopping when the signal aborts, which the client leaving does
 */
export const sendZip = async (res: Response, fileName: string, write: (signal: AbortSignal) => Promise<void>) => {
	res.setHeader('Content-Type', 'application/zip');
	res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

	const download = new AbortController();
	res.on('close', () => download.abort());

	try {
		await write(download.signal);
	} catch (error) {
		if (!download.signal.aborted) {
			container.get(LoggerService).error(`Error writing ${fileName}`, error);
		}

		res.destroy();
	}
};
