import { MEET_MEETING_EXTRA_FIELDS } from '@openvidu-meet/typings';
import type { NextFunction, Request, Response } from 'express';
import { ChatFileIdsQuerySchema, ListRoomChatFilesQuerySchema } from '../../models/zod-schemas/chat-file.schema.js';
import { mergeFieldsHeaderIntoQuery } from '../../models/zod-schemas/field-selection.schema.js';
import {
	BulkRejectWaitingParticipantsReqSchema,
	ChatMessageParamsSchema,
	WaitingParticipantLeaveReqSchema,
	GetMeetingQuerySchema,
	ListChatFilesQuerySchema,
	ListChatMessagesQuerySchema,
	ListRoomChatMessagesQuerySchema,
	LowerAllHandsReqSchema,
	MuteParticipantMediaReqSchema,
	SendChatFilesReqSchema,
	SendChatSystemMessageReqSchema,
	SendParticipantReactionReqSchema,
	UpdateParticipantHandReqSchema,
	UpdateParticipantRoleReqSchema
} from '../../models/zod-schemas/meeting.schema.js';
import { rejectUnprocessableRequest } from '../error-handler.middleware.js';

export const validateGetMeetingReq = (req: Request, res: Response, next: NextFunction) => {
	const query = req.query;
	mergeFieldsHeaderIntoQuery(req.headers, query, MEET_MEETING_EXTRA_FIELDS, 'extraFields');

	const { success, error, data } = GetMeetingQuerySchema.safeParse(query);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.validatedQuery = data;
	next();
};

export const validateListChatMessagesReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = ListChatMessagesQuerySchema.safeParse(req.query);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.validatedQuery = data;
	next();
};

export const validateListRoomChatMessagesReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = ListRoomChatMessagesQuerySchema.safeParse(req.query);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.validatedQuery = data;
	next();
};

export const validateChatMessageId = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = ChatMessageParamsSchema.safeParse(req.params);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.chatMessage = data.messageId;
	next();
};

export const validateListChatFilesReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = ListChatFilesQuerySchema.safeParse(req.query);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.validatedQuery = data;
	next();
};

export const validateListRoomChatFilesReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = ListRoomChatFilesQuerySchema.safeParse(req.query);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.validatedQuery = data;
	next();
};

export const validateChatFileIdsReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = ChatFileIdsQuerySchema.safeParse(req.query);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.validatedQuery = data;
	next();
};

export const validateSendChatSystemMessageReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = SendChatSystemMessageReqSchema.safeParse(req.body);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	req.body = data;
	next();
};

export const validateSendChatFilesReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = SendChatFilesReqSchema.safeParse(req.body);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	req.body = data;
	next();
};

export const validateUpdateParticipantRoleReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = UpdateParticipantRoleReqSchema.safeParse(req.body);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	req.body = data;
	next();
};

export const validateMuteParticipantMediaReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = MuteParticipantMediaReqSchema.safeParse(req.body);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	req.body = data;
	next();
};

export const validateUpdateParticipantHandReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = UpdateParticipantHandReqSchema.safeParse(req.body);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	req.body = data;
	next();
};

export const validateLowerAllHandsReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = LowerAllHandsReqSchema.safeParse(req.body);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	req.body = data;
	next();
};

export const validateSendParticipantReactionReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = SendParticipantReactionReqSchema.safeParse(req.body);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	req.body = data;
	next();
};

export const validateWaitingParticipantLeaveReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = WaitingParticipantLeaveReqSchema.safeParse(req.query);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.validatedQuery = data;
	next();
};

export const validateBulkRejectWaitingParticipantsReq = (req: Request, res: Response, next: NextFunction) => {
	const { success, error, data } = BulkRejectWaitingParticipantsReqSchema.safeParse(req.query);

	if (!success) {
		return rejectUnprocessableRequest(res, error);
	}

	res.locals.validatedQuery = data;
	next();
};
