import { MEET_CHAT_CHANNELS, MEET_CHAT_FILES_BULK_MAX } from '@openvidu-meet/typings';
import { z } from 'zod';
import { ListChatFilesQuerySchema } from './meeting.schema.js';
import { checkNamePattern, RoomMemberFiltersSchema } from './room-member.schema.js';

const { name, nameMatchMode, nameCaseInsensitive } = RoomMemberFiltersSchema.shape;

export const ListRoomChatFilesQuerySchema = z
	.object({
		name,
		nameMatchMode,
		nameCaseInsensitive,
		type: ListChatFilesQuerySchema.shape.type,
		channel: z.enum(MEET_CHAT_CHANNELS).optional(),
		maxItems: z.coerce.number().int().min(1).max(100).default(10),
		nextPageToken: z.string().optional()
	})
	.superRefine(checkNamePattern);

export const ChatFileIdsQuerySchema = z.object({
	fileIds: z.preprocess(
		(arg) => {
			if (typeof arg !== 'string') return [];

			const fileIds = arg.split(',').map((id) => id.trim());

			return [...new Set(fileIds.filter(Boolean))];
		},
		z
			.array(z.string())
			.min(1, { error: 'At least one fileId is required' })
			.max(MEET_CHAT_FILES_BULK_MAX, { error: `fileIds cannot exceed ${MEET_CHAT_FILES_BULK_MAX} items` })
	)
});
