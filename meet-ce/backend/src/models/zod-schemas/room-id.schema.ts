import { z } from 'zod';
import { MeetRoomHelper } from '../../helpers/room.helper.js';

export const nonEmptySanitizedRoomId = (fieldName: string) =>
	z
		.string()
		.min(1, { error: `${fieldName} is required and cannot be empty` })
		.max(100, { error: `${fieldName} cannot exceed 100 characters` })
		.transform((value) => MeetRoomHelper.sanitizeRoomId(value))
		.refine((data) => data !== '', {
			error: `${fieldName} cannot be empty after sanitization`
		});

export const RoomIdParamSchema = nonEmptySanitizedRoomId('roomId');
