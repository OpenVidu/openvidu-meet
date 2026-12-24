import type {
	MeetChatFilesBulkDeleteResponse,
	MeetChatFilesPage,
	MeetChatFilesSendRequest,
	MeetChatFilesSendResponse
} from '@openvidu-meet/typings';
import { MEET_FILE_NAME_HEADER } from '@openvidu-meet/typings';
import type { Request, Response } from 'express';
import { container } from '../config/dependency-injector.config.js';
import { handleError, rejectRequestFromMeetError } from '../middlewares/error-handler.middleware.js';
import {
	errorFileContentTypeNotSupported,
	errorFilesZipEmpty,
	errorInsufficientPermissions
} from '../models/error.model.js';
import { ChatChangeStoreService } from '../services/chat-change-store.service.js';
import { ChatHistoryService } from '../services/chat-history.service.js';
import { FileService } from '../services/file.service.js';
import { LoggerService } from '../services/logger.service.js';
import { RequestSessionService } from '../services/request-session.service.js';
import { writeZip } from '../utils/zip.utils.js';
import { sendStoredMedia, sendZip } from './media-response.js';

/**
 * The participant the request's token belongs to, or the answer that refuses the request when it names none.
 */
const participantOf = ({ params: { roomId } }: Request, res: Response): string | undefined => {
	const participantIdentity = container.get(RequestSessionService).getParticipantIdentity();

	if (!participantIdentity) {
		container
			.get(LoggerService)
			.warn(
				`Could not resolve the participant identity from the token when using the files of room '${String(roomId)}'`
			);
		rejectRequestFromMeetError(res, errorInsufficientPermissions());
	}

	return participantIdentity;
};

/**
 * The size an upload declares, undefined when it declares none (a chunked body) or something that is not a size.
 */
const declaredLength = (req: Request): number | undefined => {
	const header = req.headers['content-length'];
	return header !== undefined && /^\d+$/.test(header) ? Number(header) : undefined;
};

export const uploadFile = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomId = req.params.roomId as string;
	const participantIdentity = participantOf(req, res);

	if (!participantIdentity) return;

	const aborter = new AbortController();
	req.on('error', () => undefined);
	res.on('close', () => {
		if (!res.writableFinished) aborter.abort();
	});

	try {
		if (req.header('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') {
			throw errorFileContentTypeNotSupported();
		}

		const file = await container.get(FileService).upload({
			roomId,
			participantIdentity,
			encodedName: req.header(MEET_FILE_NAME_HEADER),
			contentLength: declaredLength(req),
			body: req,
			signal: aborter.signal
		});
		return res.status(201).json(file);
	} catch (error) {
		if (aborter.signal.aborted || (req.destroyed && !req.complete)) {
			logger.debug(`The upload of a file of '${participantIdentity}' to room '${roomId}' was cut`);
			return;
		}

		// A refusal answers before the body is read: the connection does not wait for the rest of it
		res.set('Connection', 'close');
		handleError(res, error, `uploading a file to room '${roomId}'`);
	}
};

export const uploadFilePreview = async (req: Request, res: Response) => {
	const { roomId, fileId } = req.params as Record<string, string>;
	const participantIdentity = participantOf(req, res);

	if (!participantIdentity) return;

	try {
		if (req.header('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') {
			throw errorFileContentTypeNotSupported();
		}

		await container
			.get(FileService)
			.uploadPreview({ roomId, participantIdentity, fileId, contentLength: declaredLength(req), body: req });
		return res.status(204).end();
	} catch (error) {
		if (req.destroyed && !req.complete) {
			container
				.get(LoggerService)
				.debug(`The upload of a preview of file '${fileId}' to room '${roomId}' was cut`);
			return;
		}

		res.set('Connection', 'close');
		handleError(res, error, `uploading the preview of file '${fileId}' of room '${roomId}'`);
	}
};

export const sendFiles = async (req: Request, res: Response) => {
	const roomId = req.params.roomId as string;
	const participantIdentity = participantOf(req, res);

	if (!participantIdentity) return;

	try {
		const files = await container
			.get(FileService)
			.send(roomId, participantIdentity, req.body as MeetChatFilesSendRequest);
		const response: MeetChatFilesSendResponse = { files };
		return res.status(200).json(response);
	} catch (error) {
		handleError(res, error, `sending files in room '${roomId}'`);
	}
};

export const discardFiles = async (req: Request, res: Response) => {
	const roomId = req.params.roomId as string;
	const participantIdentity = participantOf(req, res);

	if (!participantIdentity) return;

	try {
		await container.get(FileService).discardUnsent(roomId, participantIdentity);
		return res.status(204).end();
	} catch (error) {
		handleError(res, error, `discarding the files of room '${roomId}'`);
	}
};

export const discardFile = async (req: Request, res: Response) => {
	const { roomId, fileId } = req.params as Record<string, string>;
	const participantIdentity = participantOf(req, res);

	if (!participantIdentity) return;

	try {
		await container
			.get(FileService)
			.discardFile(
				roomId,
				participantIdentity,
				fileId,
				container.get(RequestSessionService).getRoomMemberPermissions()
			);
		return res.status(204).end();
	} catch (error) {
		handleError(res, error, `discarding file '${fileId}' of room '${roomId}'`);
	}
};

export const deleteMessageFiles = async (req: Request, res: Response) => {
	const { roomId, messageId } = req.params as Record<string, string>;
	const participantIdentity = participantOf(req, res);

	if (!participantIdentity) return;

	try {
		await container.get(FileService).deleteOfMessage(roomId, participantIdentity, messageId);
		return res.status(204).end();
	} catch (error) {
		handleError(res, error, `deleting the files of message '${messageId}' of room '${roomId}'`);
	}
};

/**
 * `Content-Disposition` that makes the browser save the file under its name: the name in UTF-8 (RFC 5987) and an
 * ASCII fallback for the clients that do not read it.
 */
const attachmentHeader = (name: string): string => {
	const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
	return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
};

export const downloadFile = async (req: Request, res: Response) => {
	const { roomId, fileId } = req.params as Record<string, string>;
	const session = container.get(RequestSessionService);
	const withApiKey = session.getRoomIdFromMember() === undefined;
	const participantIdentity = withApiKey ? undefined : participantOf(req, res);

	if (!withApiKey && !participantIdentity) return;

	return sendStoredMedia(req, res, `file '${fileId}' of room '${roomId}'`, async () => {
		const fileService = container.get(FileService);
		const { file, media } = participantIdentity
			? await fileService.download(
					roomId,
					participantIdentity,
					fileId,
					{ badge: session.getRoomMemberBadge(), permissions: session.getRoomMemberPermissions() },
					req.headers.range
				)
			: await fileService.downloadWithApiKey(roomId, fileId, req.headers.range);
		return {
			...media,
			headers: {
				'Content-Type': file.mimeType,
				'Content-Disposition': attachmentHeader(file.name),
				'Cache-Control': 'private, no-transform',
				'X-Content-Type-Options': 'nosniff'
			}
		};
	});
};

export const downloadFilePreview = async (req: Request, res: Response) => {
	const { roomId, fileId } = req.params as Record<string, string>;
	const session = container.get(RequestSessionService);
	const participantIdentity = participantOf(req, res);

	if (!participantIdentity) return;

	return sendStoredMedia(req, res, `the preview of file '${fileId}' of room '${roomId}'`, async () => {
		const { contentType, ...media } = await container
			.get(FileService)
			.downloadPreview(roomId, participantIdentity, fileId, {
				badge: session.getRoomMemberBadge(),
				permissions: session.getRoomMemberPermissions()
			});
		return {
			...media,
			headers: {
				'Content-Type': contentType ?? 'application/octet-stream',
				'Cache-Control': 'private, max-age=31536000, immutable',
				'X-Content-Type-Options': 'nosniff'
			}
		};
	});
};

export const listRoomChatFiles = async (req: Request, res: Response) => {
	const { roomId } = req.params as Record<string, string>;
	const query = res.locals.validatedQuery as Parameters<ChatHistoryService['listRoomFiles']>[1];

	try {
		const { items, isTruncated, nextPageToken } = await container
			.get(ChatHistoryService)
			.listRoomFiles(roomId, query);
		const page: MeetChatFilesPage = {
			items,
			pagination: { isTruncated, nextPageToken, maxItems: query.maxItems }
		};
		return res.status(200).json(page);
	} catch (error) {
		handleError(res, error, `listing the files of room '${roomId}'`);
	}
};

export const deleteRoomChatFile = async (req: Request, res: Response) => {
	const { roomId, fileId } = req.params as Record<string, string>;

	try {
		const message = await container.get(ChatChangeStoreService).deleteFileAsSystem(roomId, fileId);
		return res.status(200).json(message);
	} catch (error) {
		handleError(res, error, `deleting file '${fileId}' of room '${roomId}'`);
	}
};

export const bulkDeleteRoomChatFiles = async (req: Request, res: Response) => {
	const { roomId } = req.params as Record<string, string>;
	const { fileIds } = res.locals.validatedQuery as { fileIds: string[] };

	try {
		const { deleted, failed } = await container
			.get(ChatChangeStoreService)
			.bulkDeleteFilesAsSystem(roomId, fileIds);
		const response: MeetChatFilesBulkDeleteResponse = {
			message:
				failed.length === 0
					? 'All files deleted successfully'
					: `${failed.length} file(s) could not be deleted`,
			deleted,
			failed
		};
		return res.status(failed.length === 0 ? 200 : 400).json(response);
	} catch (error) {
		handleError(res, error, `deleting files of room '${roomId}'`);
	}
};

export const bulkDownloadRoomChatFiles = async (req: Request, res: Response) => {
	const { roomId } = req.params as Record<string, string>;
	const { fileIds } = res.locals.validatedQuery as { fileIds: string[] };

	try {
		const fileService = container.get(FileService);
		const files = await fileService.findDownloadableWithApiKey(roomId, fileIds);

		if (files.length === 0) throw errorFilesZipEmpty();

		await sendZip(res, 'files.zip', (signal) =>
			writeZip(fileService.zipEntriesOf(files), res, signal, container.get(LoggerService))
		);
	} catch (error) {
		handleError(res, error, `downloading files of room '${roomId}' as a ZIP`);
	}
};
