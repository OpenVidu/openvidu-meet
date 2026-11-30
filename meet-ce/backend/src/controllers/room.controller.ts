import type {
	MeetRoomAccessConfig,
	MeetRoomConfigOptions,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings,
	MeetRoomExtraField,
	MeetRoomField,
	MeetRoomOptions,
	MeetRoomRolesConfig,
	MeetRoomStatus
} from '@openvidu-meet/typings';
import { MeetRoomDeletionSuccessCode } from '@openvidu-meet/typings';
import type { Request, Response } from 'express';
import { container } from '../config/dependency-injector.config.js';
import { BroadcastHelper } from '../helpers/broadcast.helper.js';
import { roomToWire, rolesToWire } from '../helpers/permission-naming.helper.js';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import { handleError } from '../middlewares/error-handler.middleware.js';
import type { MeetRoomDeletionOptions } from '../models/request-context.model.js';
import { AnalyticsService } from '../services/analytics.service.js';
import { LoggerService } from '../services/logger.service.js';
import type { RoomAccessFacts } from '../services/room-access.service.js';
import { ROOM_ACCESS_FIELDS, RoomAccessService } from '../services/room-access.service.js';
import { RoomService } from '../services/room.service.js';
import type { RoomQueryWithFields } from '../types/room-projection.types.js';
import { getBaseUrl } from '../utils/url.utils.js';

export const createRoom = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const options = req.body as MeetRoomOptions;
	// Fields are merged from headers into req.query by the middleware
	const { fields, extraFields } = res.locals.validatedQuery as {
		fields?: MeetRoomField[];
		extraFields?: MeetRoomExtraField[];
	};

	try {
		logger.verbose(`Creating room with options '${JSON.stringify(BroadcastHelper.redactRoomOptions(options))}'`);

		let room = await roomService.createMeetRoom(options);
		room = MeetRoomHelper.applyFieldFilters(room, fields, extraFields);
		room = roomToWire(room);
		room = MeetRoomHelper.addResponseMetadata(room);

		res.set('Location', `${getBaseUrl()}${INTERNAL_CONFIG.API_BASE_PATH_V1}/rooms/${room.roomId}`);
		return res.status(201).json(room);
	} catch (error) {
		handleError(res, error, 'creating room');
	}
};

export const getRooms = async (_req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const roomAccessService = container.get(RoomAccessService);
	const queryParams = res.locals.validatedQuery as RoomQueryWithFields;

	logger.verbose(`Getting all rooms with filters: ${JSON.stringify(queryParams)}`);

	try {
		const fieldsForQuery = MeetRoomHelper.computeFieldsForRoomQuery(queryParams.fields, queryParams.extraFields);
		const shouldApplyPermissionFiltering = MeetRoomHelper.shouldApplyPermissionFilteringForFields(fieldsForQuery);
		const optimizedQueryParams: RoomQueryWithFields = {
			...queryParams,
			fields: shouldApplyPermissionFiltering ? [...fieldsForQuery, ...ROOM_ACCESS_FIELDS] : fieldsForQuery
		};
		const { rooms, isTruncated, nextPageToken } = await roomService.getAllMeetRooms(optimizedQueryParams);

		let filteredRooms = rooms;

		if (shouldApplyPermissionFiltering) {
			const permissions = await roomAccessService.getGrantedRoomMemberPermissionsInRooms(
				rooms as RoomAccessFacts[]
			);
			filteredRooms = rooms.map((room, index) =>
				MeetRoomHelper.applyFieldFilters(
					MeetRoomHelper.applyPermissionFiltering(room, permissions[index]),
					queryParams.fields,
					queryParams.extraFields
				)
			);
		}

		const maxItems = Number(queryParams.maxItems);

		const wireRooms = filteredRooms.map((room) => roomToWire(room));

		// Add metadata at response root level (multiple rooms strategy)
		let response = { rooms: wireRooms, pagination: { isTruncated, nextPageToken, maxItems } };
		response = MeetRoomHelper.addResponseMetadata(response);
		return res.status(200).json(response);
	} catch (error) {
		handleError(res, error, 'getting rooms');
	}
};

export const getRoomsSummary = async (_req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	logger.verbose('Getting rooms summary');

	try {
		const summary = await container.get(AnalyticsService).getRoomsSummary(res.locals.validatedQuery);
		return res.status(200).json(summary);
	} catch (error) {
		handleError(res, error, 'getting rooms summary');
	}
};

export const getRoom = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);

	const { roomId } = req.params as Record<string, string>;
	// Zod already validated and transformed to typed arrays
	const { fields, extraFields } = res.locals.validatedQuery as {
		fields?: MeetRoomField[];
		extraFields?: MeetRoomExtraField[];
	};

	try {
		logger.verbose(`Getting room '${roomId}' with filters: ${JSON.stringify({ fields, extraFields })}`);

		const roomService = container.get(RoomService);
		const fieldsForQuery = MeetRoomHelper.computeFieldsForRoomQuery(fields, extraFields);
		const shouldApplyPermissionFiltering = MeetRoomHelper.shouldApplyPermissionFilteringForFields(fieldsForQuery);

		let room = await roomService.getRequestRoom(
			roomId,
			shouldApplyPermissionFiltering ? [...fieldsForQuery, ...ROOM_ACCESS_FIELDS] : fieldsForQuery
		);

		if (shouldApplyPermissionFiltering) {
			const [permissions] = await container
				.get(RoomAccessService)
				.getGrantedRoomMemberPermissionsInRooms([room as RoomAccessFacts]);
			room = MeetRoomHelper.applyPermissionFiltering(room, permissions);
			room = MeetRoomHelper.applyFieldFilters(room, fields, extraFields);
		}

		room = roomToWire(room);
		room = MeetRoomHelper.addResponseMetadata(room);
		return res.status(200).json(room);
	} catch (error) {
		handleError(res, error, `getting room '${roomId}'`);
	}
};

export const deleteRoom = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);

	const { roomId } = req.params as Record<string, string>;
	const { fields, extraFields, withMeeting, withRecordings } = res.locals.validatedQuery as {
		fields?: MeetRoomField[];
		extraFields?: MeetRoomExtraField[];
		withMeeting: MeetRoomDeletionPolicyWithMeeting;
		withRecordings: MeetRoomDeletionPolicyWithRecordings;
	};

	try {
		logger.verbose(`Deleting room '${roomId}'`);
		const deleteOpts: MeetRoomDeletionOptions = {
			withMeeting,
			withRecordings,
			fields: MeetRoomHelper.computeFieldsForRoomQuery(fields, extraFields)
		};
		const response = await roomService.deleteMeetRoom(roomId, deleteOpts);

		if (response.room) {
			response.room = MeetRoomHelper.addResponseMetadata(roomToWire(response.room));
		}

		// Determine the status code based on the success code
		// If the room action is scheduled, return 202. Otherwise, return 200.
		const scheduledSuccessCodes = [
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_SCHEDULED_TO_BE_DELETED,
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_SCHEDULED_TO_BE_CLOSED,
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_AND_RECORDINGS_SCHEDULED_TO_BE_DELETED
		];
		const statusCode = scheduledSuccessCodes.includes(response.successCode) ? 202 : 200;

		logger.info(response.message);
		return res.status(statusCode).json(response);
	} catch (error) {
		handleError(res, error, `deleting room '${roomId}'`);
	}
};

export const bulkDeleteRooms = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);

	const { roomIds, fields, extraFields, withMeeting, withRecordings } = res.locals.validatedQuery as {
		roomIds: string[];
		fields?: MeetRoomField[];
		extraFields?: MeetRoomExtraField[];
		withMeeting: MeetRoomDeletionPolicyWithMeeting;
		withRecordings: MeetRoomDeletionPolicyWithRecordings;
	};
	const bulkValidation = res.locals.bulkValidation;

	try {
		logger.verbose(`Deleting rooms: ${String(roomIds)} with options: ${JSON.stringify(res.locals.validatedQuery)}`);

		const deleteOpts: MeetRoomDeletionOptions = {
			withMeeting,
			withRecordings,
			fields: MeetRoomHelper.computeFieldsForRoomQuery(fields, extraFields)
		};

		const roomIdsToProcess = bulkValidation?.processableIds ?? [];
		const preFailed = (bulkValidation?.failed as { roomId: string; error: string; message: string }[]) ?? [];

		const { successful, failed } =
			roomIdsToProcess.length > 0
				? await roomService.bulkDeleteMeetRooms(roomIdsToProcess, deleteOpts)
				: { successful: [], failed: [] };
		const allFailed = [...preFailed, ...failed];

		successful.forEach((item) => {
			if (item.room) {
				item.room = MeetRoomHelper.addResponseMetadata(roomToWire(item.room));
			}
		});

		if (allFailed.length === 0) {
			// All rooms were successfully processed
			return res
				.status(200)
				.json({ message: 'All rooms successfully processed for deletion', deleted: successful, failed: [] });
		} else {
			// Some rooms failed to process
			const response = {
				message: `${allFailed.length} room(s) failed to process while deleting`,
				deleted: successful,
				failed: allFailed
			};
			return res.status(400).json(response);
		}
	} catch (error) {
		handleError(res, error, `deleting rooms`);
	}
};

export const getRoomConfig = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const { roomId } = req.params as Record<string, string>;

	logger.verbose(`Getting room config for room '${roomId}'`);

	try {
		const { config } = await roomService.getRequestRoom(roomId, ['config']);
		return res.status(200).json(config);
	} catch (error) {
		handleError(res, error, `getting room config for room '${roomId}'`);
	}
};

export const updateRoomConfig = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const { config } = req.body as { config: MeetRoomConfigOptions };
	const { roomId } = req.params as Record<string, string>;

	logger.verbose(`Updating room config for room '${roomId}'`);

	try {
		const updatedRoom = await roomService.updateMeetRoomConfig(roomId, config);
		return res.status(200).json(updatedRoom.config);
	} catch (error) {
		handleError(res, error, `updating room config for room '${roomId}'`);
	}
};

export const updateRoomStatus = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const { status } = req.body as { status: MeetRoomStatus };
	const { roomId } = req.params as Record<string, string>;
	const { fields, extraFields } = res.locals.validatedQuery as {
		fields?: MeetRoomField[];
		extraFields?: MeetRoomExtraField[];
	};

	logger.verbose(`Updating room status for room '${roomId}' to '${status}'`);

	try {
		const { room, updated } = await roomService.updateMeetRoomStatus(roomId, status);

		let responseRoom = MeetRoomHelper.applyFieldFilters(room, fields, extraFields);
		responseRoom = roomToWire(responseRoom);
		responseRoom = MeetRoomHelper.addResponseMetadata(responseRoom);

		// 200 when the status change is applied immediately, 202 when it is scheduled
		// to take effect after the active meeting ends.
		return res.status(updated ? 200 : 202).json(responseRoom);
	} catch (error) {
		handleError(res, error, `updating room status for room '${roomId}'`);
	}
};

export const updateRoomRoles = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const { roles } = req.body as { roles: MeetRoomRolesConfig };
	const { roomId } = req.params as Record<string, string>;

	logger.verbose(`Updating roles permissions for room '${roomId}'`);

	try {
		const updatedRoom = await roomService.updateMeetRoomRoles(roomId, roles);
		return res.status(200).json(rolesToWire(updatedRoom.roles));
	} catch (error) {
		handleError(res, error, `updating roles permissions for room '${roomId}'`);
	}
};

export const updateRoomAccess = async (req: Request, res: Response) => {
	const logger = container.get(LoggerService);
	const roomService = container.get(RoomService);
	const { access } = req.body as { access: MeetRoomAccessConfig };
	const { roomId } = req.params as Record<string, string>;

	logger.verbose(`Updating access config for room '${roomId}'`);

	try {
		const updatedRoom = await roomService.updateMeetRoomAccess(roomId, access);
		return res.status(200).json(updatedRoom.access);
	} catch (error) {
		handleError(res, error, `updating access config for room '${roomId}'`);
	}
};
