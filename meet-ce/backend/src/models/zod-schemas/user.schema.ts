import type { MeetUserOptions } from '@openvidu-meet/typings';
import { MEET_USER_SORT_FIELDS, MeetUserRole, SortOrder, TextMatchMode } from '@openvidu-meet/typings';
import { z } from 'zod';
import { INTERNAL_CONFIG } from '../../config/internal-config.js';
import { invalidRegexPatternReason } from '../../utils/string-match-filter.utils.js';
import { maxItemsSchema } from './pagination.schema.js';

export const UserOptionsSchema: z.ZodType<MeetUserOptions> = z.object({
	userId: z
		.string()
		.min(5, 'userId must be at least 5 characters long')
		.max(20, 'userId cannot exceed 20 characters')
		.regex(/^[a-z0-9_]+$/, 'userId must contain only lowercase letters, numbers, and underscores')
		.refine((userId) => userId !== INTERNAL_CONFIG.RESERVED_NAME, {
			error: `userId cannot be '${INTERNAL_CONFIG.RESERVED_NAME}', a reserved word of the chat`
		}),
	name: z.string().min(1, 'name is required and cannot be empty').max(50, 'name cannot exceed 50 characters'),
	role: z.enum(MeetUserRole),
	password: z.string().min(5, 'password must be at least 5 characters long')
});

export const UserFiltersSchema = z
	.object({
		userId: z.string().optional(),
		name: z.string().optional(),
		nameMatchMode: z.enum(TextMatchMode).optional(),
		nameCaseInsensitive: z.preprocess((arg) => {
			if (typeof arg === 'string') {
				if (arg.toLowerCase() === 'true') return true;

				if (arg.toLowerCase() === 'false') return false;
			}

			return arg;
		}, z.boolean().optional().default(false)),
		role: z.enum(MeetUserRole).optional(),
		maxItems: maxItemsSchema,
		nextPageToken: z.string().optional(),
		sortField: z.enum(MEET_USER_SORT_FIELDS).optional().default('registrationDate'),
		sortOrder: z.enum(SortOrder).optional().default(SortOrder.DESC)
	})
	.superRefine((data, ctx) => {
		if (data.nameMatchMode === TextMatchMode.REGEX && data.name) {
			const reason = invalidRegexPatternReason(data.name);

			if (reason) {
				ctx.addIssue({ code: 'custom', path: ['name'], message: reason });
			}
		}
	});

export const BulkDeleteUsersReqSchema = z.object({
	userIds: z.preprocess(
		(arg) => {
			if (typeof arg === 'string') {
				// If the argument is a string, it is expected to be a comma-separated list of user IDs.
				return arg
					.split(',')
					.map((s) => s.trim())
					.filter((s) => s !== '');
			}

			return [];
		},
		z.array(z.string()).min(1, {
			error: 'At least one userId is required'
		})
	)
});

export const ChangePasswordReqSchema = z.object({
	currentPassword: z.string(),
	newPassword: z.string().min(5, 'New password must be at least 5 characters long')
});

export const ResetUserPasswordReqSchema = z.object({
	newPassword: z.string().min(5, 'New password must be at least 5 characters long')
});

export const UpdateUserRoleReqSchema = z.object({
	role: z.enum(MeetUserRole)
});
