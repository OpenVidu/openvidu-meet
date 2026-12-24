import type {
	MeetChatChannel,
	MeetChatFileType,
	MeetMeetingExtraField,
	MeetParticipantHandOptions,
	MeetParticipantModerationAction,
	MeetParticipantMuteOptions,
	MeetParticipantReactionOptions
} from '@openvidu-meet/typings';
import { chatAccessOf, MEET_MEETING_EXTRA_FIELDS, MeetEventOrigin } from '@openvidu-meet/typings';
import type { Request, Response } from 'express';
import { container } from '../config/dependency-injector.config.js';
import { addHttpResponseMetadata } from '../helpers/field-filter.helper.js';
import { handleError, rejectRequestFromMeetError } from '../middlewares/error-handler.middleware.js';
import type { PaginatedResult } from '../models/database.model.js';
import { errorInsufficientPermissions } from '../models/error.model.js';
import { ChatChangeStoreService } from '../services/chat-change-store.service.js';
import { ChatHistoryService } from '../services/chat-history.service.js';
import { ChatSystemMessageService } from '../services/chat-system-message.service.js';
import { LiveKitService } from '../services/livekit.service.js';
import { WaitingParticipantService } from '../services/waiting-participants/waiting-participant.service.js';
import { LoggerService } from '../services/logger.service.js';
import { MeetingService } from '../services/meeting.service.js';
import { RoomAccessService } from '../services/room-access.service.js';
import { RequestSessionService } from '../services/request-session.service.js';
import { RoomMemberService } from '../services/room-member.service.js';
import { RoomService } from '../services/room.service.js';

const readableExtraFields = async (roomId: string, extraFields: MeetMeetingExtraField[]) => {
	if (!extraFields.includes('waitingParticipants')) return extraFields;

	const { waitingParticipantAdmin } = await container
		.get(RoomAccessService)
		.getAuthenticatedRoomMemberPermissions(roomId);
	return waitingParticipantAdmin ? extraFields : extraFields.filter((field) => field !== 'waitingParticipants');
};

export const getMeeting = async (req: Request, res: Response) => {
	const meetingService = container.get(MeetingService);
	const { roomId } = req.params as Record<string, string>;
	const { extraFields = [] } = res.locals.validatedQuery as { extraFields?: MeetMeetingExtraField[] };

	try {
		const meeting = await meetingService.getMeetingInfo(roomId, await readableExtraFields(roomId, extraFields));
		res.status(200).json(addHttpResponseMetadata(meeting, MEET_MEETING_EXTRA_FIELDS));
	} catch (error) {
		handleError(res, error, `getting meeting in room '${roomId}'`);
	}
};

export const getMeetingParticipants = async (req: Request, res: Response) => {
	const meetingService = container.get(MeetingService);
	const { roomId } = req.params as Record<string, string>;

	try {
		const participants = await meetingService.getParticipants(roomId);
		res.status(200).json({ participants });
	} catch (error) {
		handleError(res, error, `getting participants of meeting in room '${roomId}'`);
	}
};

export const getMeetingParticipant = async (req: Request, res: Response) => {
	const meetingService = container.get(MeetingService);
	const { roomId, participantIdentity } = req.params as Record<string, string>;

	try {
		const participant = await meetingService.getParticipant(roomId, participantIdentity);
		res.status(200).json(participant);
	} catch (error) {
		handleError(res, error, `getting participant '${participantIdentity}' of meeting in room '${roomId}'`);
	}
};

export const endMeeting = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const livekitService = container.get(LiveKitService);

	const { roomId } = req.params as Record<string, string>;

	// Check if the room exists
	try {
		await roomService.getMeetRoom(roomId, ['roomId']);
	} catch (error) {
		return handleError(res, error, `getting room '${roomId}'`);
	}

	try {
		logger.info(`Ending meeting from room '${roomId}'`);

		// To end a meeting, we need to delete the room from LiveKit
		if (await livekitService.deleteRoom(roomId)) {
			await container.get(WaitingParticipantService).endMeeting(roomId, MeetEventOrigin.MODERATOR);
		}

		res.status(200).json({ message: `Meeting in room '${roomId}' ended successfully` });
	} catch (error) {
		handleError(res, error, `ending meeting from room '${roomId}'`);
	}
};

export const updateParticipantRole = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomMemberService = container.get(RoomMemberService);
	const { roomId, participantIdentity } = req.params as Record<string, string>;
	const { action } = req.body as { action: MeetParticipantModerationAction };

	try {
		logger.verbose(
			`Applying moderation action '${action}' for participant '${participantIdentity}' in room '${roomId}'`
		);
		await roomMemberService.updateParticipantRole(roomId, participantIdentity, action);
		res.status(200).json({
			message: `Moderation action '${action}' applied to participant '${participantIdentity}' in room '${roomId}'`
		});
	} catch (error) {
		handleError(
			res,
			error,
			`applying moderation action for participant '${participantIdentity}' in room '${roomId}'`
		);
	}
};

export const muteParticipantMedia = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const meetingService = container.get(MeetingService);
	const { roomId, participantIdentity } = req.params as Record<string, string>;
	const media = req.body as MeetParticipantMuteOptions;

	try {
		logger.verbose(`Muting media of participant '${participantIdentity}' in room '${roomId}'`);
		await meetingService.muteParticipant(roomId, participantIdentity, media);
		res.status(200).json({
			message: `Media of participant '${participantIdentity}' muted in meeting in room '${roomId}'`
		});
	} catch (error) {
		handleError(res, error, `muting media of participant '${participantIdentity}' in room '${roomId}'`);
	}
};

export const muteAllParticipantsMedia = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const meetingService = container.get(MeetingService);
	const { roomId } = req.params as Record<string, string>;
	const media = req.body as MeetParticipantMuteOptions;

	try {
		logger.verbose(`Muting media of every participant in room '${roomId}'`);
		await meetingService.muteAllParticipants(roomId, media);
		res.status(200).json({ message: `Media of participants in meeting in room '${roomId}' muted` });
	} catch (error) {
		handleError(res, error, `muting media of participants in room '${roomId}'`);
	}
};

export const updateParticipantHand = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const meetingService = container.get(MeetingService);
	const { roomId, participantIdentity } = req.params as Record<string, string>;
	const { handRaised } = req.body as MeetParticipantHandOptions;
	const action = handRaised ? 'raised' : 'lowered';

	try {
		logger.verbose(`Hand of participant '${participantIdentity}' in room '${roomId}' ${action}`);
		await meetingService.updateParticipantHand(roomId, participantIdentity, handRaised);
		res.status(200).json({
			message: `Hand of participant '${participantIdentity}' ${action} in meeting in room '${roomId}'`
		});
	} catch (error) {
		handleError(res, error, `updating hand of participant '${participantIdentity}' in room '${roomId}'`);
	}
};

export const lowerAllHands = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const meetingService = container.get(MeetingService);
	const { roomId } = req.params as Record<string, string>;

	try {
		logger.verbose(`Lowering every hand in room '${roomId}'`);
		await meetingService.lowerAllHands(roomId);
		res.status(200).json({ message: `Hands of participants in meeting in room '${roomId}' lowered` });
	} catch (error) {
		handleError(res, error, `lowering hands in room '${roomId}'`);
	}
};

export const sendParticipantReaction = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const meetingService = container.get(MeetingService);
	const { roomId } = req.params as Record<string, string>;
	const { reaction } = req.body as MeetParticipantReactionOptions;
	const participantIdentity = container.get(RequestSessionService).getParticipantIdentity();

	if (!participantIdentity) {
		logger.warn(
			`Could not resolve the participant identity from the token when sending a reaction in room '${roomId}'`
		);
		return rejectRequestFromMeetError(res, errorInsufficientPermissions());
	}

	try {
		await meetingService.sendParticipantReaction(roomId, participantIdentity, reaction);
		res.status(200).json({
			message: `Reaction of participant '${participantIdentity}' sent in meeting in room '${roomId}'`
		});
	} catch (error) {
		handleError(res, error, `sending reaction of participant '${participantIdentity}' in room '${roomId}'`);
	}
};

export const sendChatSystemMessage = async (req: Request, res: Response) => {
	const { roomId } = req.params as Record<string, string>;
	const { text, channel } = req.body as { text: string; channel: MeetChatChannel };

	try {
		const message = await container.get(ChatSystemMessageService).send(roomId, text, channel);
		res.status(201).json(message);
	} catch (error) {
		handleError(res, error, `sending a system message to the chat of room '${roomId}'`);
	}
};

type ChatPageQuery = { channel: MeetChatChannel; maxItems: number; nextPageToken?: string };

/**
 * Answers a page of the stored chat to a participant who reads that chat: the one `read` returns for the query
 * the validator parsed and the identity the token carries.
 */
const respondWithChatPage = async <TQuery extends ChatPageQuery>(
	req: Request,
	res: Response,
	reading: string,
	read: (participantIdentity: string, query: TQuery) => Promise<PaginatedResult<unknown>>
) => {
	const logger = container.get(LoggerService);
	const { roomId } = req.params as Record<string, string>;
	const query = res.locals.validatedQuery as TQuery;
	const session = container.get(RequestSessionService);
	const participantIdentity = session.getParticipantIdentity();

	if (!participantIdentity) {
		logger.warn(
			`Could not resolve the participant identity from the token when reading the ${reading} of room '${roomId}'`
		);
		return rejectRequestFromMeetError(res, errorInsufficientPermissions());
	}

	const { read: mayRead } = chatAccessOf(query.channel, {
		badge: session.getRoomMemberBadge(),
		permissions: session.getRoomMemberPermissions()
	});

	if (!mayRead) {
		return rejectRequestFromMeetError(res, errorInsufficientPermissions());
	}

	try {
		const { items, isTruncated, nextPageToken } = await read(participantIdentity, query);
		res.status(200).json({ items, pagination: { isTruncated, nextPageToken, maxItems: query.maxItems } });
	} catch (error) {
		handleError(res, error, `reading the ${reading} of room '${roomId}' for participant '${participantIdentity}'`);
	}
};

export const listMeetingChatMessages = (req: Request, res: Response) => {
	const { roomId } = req.params as Record<string, string>;

	return respondWithChatPage<ChatPageQuery>(req, res, 'chat', (participantIdentity, { channel, ...page }) =>
		container.get(ChatHistoryService).listMessages(roomId, participantIdentity, channel, page)
	);
};

export const listRoomChatMessages = async (req: Request, res: Response) => {
	const { roomId } = req.params as Record<string, string>;
	const query = res.locals.validatedQuery as Parameters<ChatHistoryService['listRoomMessages']>[1];

	try {
		const { items, isTruncated, nextPageToken } = await container
			.get(ChatHistoryService)
			.listRoomMessages(roomId, query);
		res.status(200).json({ messages: items, pagination: { isTruncated, nextPageToken, maxItems: query.maxItems } });
	} catch (error) {
		handleError(res, error, `reading the chat of room '${roomId}'`);
	}
};

export const deleteRoomChatMessage = async (req: Request, res: Response) => {
	const { roomId } = req.params as Record<string, string>;
	const chatMessage = res.locals.chatMessage as Parameters<ChatChangeStoreService['deleteAsSystem']>[1];

	try {
		const message = await container.get(ChatChangeStoreService).deleteAsSystem(roomId, chatMessage);
		res.status(200).json(message);
	} catch (error) {
		handleError(res, error, `deleting chat message '${chatMessage.messageId}' of room '${roomId}'`);
	}
};

export const listMeetingChatFiles = (req: Request, res: Response) => {
	const { roomId } = req.params as Record<string, string>;

	return respondWithChatPage<ChatPageQuery & { type?: MeetChatFileType }>(
		req,
		res,
		'files of the chat',
		(participantIdentity, { channel, ...page }) =>
			container.get(ChatHistoryService).listFiles(roomId, participantIdentity, channel, page)
	);
};

export const kickParticipantFromMeeting = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const meetingService = container.get(MeetingService);
	const { roomId, participantIdentity } = req.params as Record<string, string>;

	// Check if the room exists
	try {
		await roomService.getMeetRoom(roomId, ['roomId']);
	} catch (error) {
		return handleError(res, error, `getting room '${roomId}'`);
	}

	try {
		logger.verbose(`Kicking participant '${participantIdentity}' from room '${roomId}'`);
		await meetingService.kickParticipant(roomId, participantIdentity);
		res.status(200).json({
			message: `Participant '${participantIdentity}' kicked successfully from meeting in room '${roomId}'`
		});
	} catch (error) {
		handleError(res, error, `kicking participant '${participantIdentity}' from meeting in room '${roomId}'`);
	}
};
