import {
	MEET_RECORDING_FIELDS,
	MEET_RECORDING_SORT_FIELDS,
	MeetRecordingStatus,
	SortOrder,
	TextMatchMode
} from '@openvidu-meet/typings';
import { z } from 'zod';
import { INTERNAL_CONFIG } from '../../config/internal-config.js';
import { invalidRegexPatternReason } from '../../utils/string-match-filter.utils.js';
import { fieldListSchema } from './field-selection.schema.js';
import { encodingValidator } from './recording-encoding.schema.js';
import { recordingLayoutSchema } from './recording-layout.schema.js';
import { nonEmptySanitizedRoomId, RoomIdParamSchema } from './room-id.schema.js';
import { maxItemsSchema } from './pagination.schema.js';

const fieldsSchema = fieldListSchema(MEET_RECORDING_FIELDS);

const recordingStatusSchema = z.enum(MeetRecordingStatus);

const statusListSchema = z.string().transform((value, ctx) => {
	const statuses = new Set<MeetRecordingStatus>();

	for (const item of value.split(',')) {
		const { success, data, error } = recordingStatusSchema.safeParse(item.trim());

		if (!success) {
			ctx.addIssue({ code: 'custom', message: error.issues[0].message });
			return z.NEVER;
		}

		statuses.add(data);
	}

	return [...statuses];
});

export const nonEmptySanitizedRecordingId = (fieldName: string) =>
	z
		.string()
		.min(1, { message: `${fieldName} is required and cannot be empty` })
		.transform((val) => {
			const sanitizedValue = val.trim();

			// Verify the format of the recording ID
			// The recording ID should be in the format 'roomId--EG_xxx--uid'
			const parts = sanitizedValue.split('--');

			// If the recording ID is not in the expected format, return the sanitized value
			// The next validation will check if the format is correct
			if (parts.length !== 3) return sanitizedValue;

			// If the recording ID is in the expected format, sanitize the roomId part
			const { success, data } = RoomIdParamSchema.safeParse(parts[0]);

			if (!success) {
				// If the roomId part is not valid, return the sanitized value
				return sanitizedValue;
			}

			return `${data}--${parts[1]}--${parts[2]}`;
		})
		.refine((data) => data !== '', {
			message: `${fieldName} cannot be empty after sanitization`
		})
		.refine(
			(data) => {
				const parts = data.split('--');

				if (parts.length !== 3) return false;

				if (parts[0].length === 0) return false;

				if (!parts[1].startsWith('EG_') || parts[1].length <= 3) return false;

				if (parts[2].length === 0) return false;

				return true;
			},
			{
				message: `${fieldName} does not follow the expected format`
			}
		);

export const RecordingIdParamSchema = nonEmptySanitizedRecordingId('recordingId');

export const StartRecordingReqSchema = z.object({
	roomId: nonEmptySanitizedRoomId('roomId'),
	config: z
		.object({
			layout: recordingLayoutSchema.optional(),
			encoding: encodingValidator.optional()
		})
		.optional()
});

export const RecordingFiltersSchema = z
	.object({
		roomId: nonEmptySanitizedRoomId('roomId').optional(),
		roomName: z.string().optional(),
		roomNameMatchMode: z.enum(TextMatchMode).optional(),
		roomNameCaseInsensitive: z.preprocess((arg) => {
			if (typeof arg === 'string') {
				if (arg.toLowerCase() === 'true') return true;

				if (arg.toLowerCase() === 'false') return false;
			}

			return arg;
		}, z.boolean().optional().default(false)),
		status: statusListSchema.optional(),
		fields: fieldsSchema,
		maxItems: maxItemsSchema,
		nextPageToken: z.string().optional(),
		sortField: z.enum(MEET_RECORDING_SORT_FIELDS).optional().default('startDate'),
		sortOrder: z.enum(SortOrder).optional().default(SortOrder.DESC)
	})
	.superRefine((data, ctx) => {
		if (data.roomNameMatchMode === TextMatchMode.REGEX && data.roomName) {
			const reason = invalidRegexPatternReason(data.roomName);

			if (reason) {
				ctx.addIssue({ code: 'custom', path: ['roomName'], message: reason });
			}
		}
	});

export const BulkDeleteRecordingsReqSchema = z.object({
	recordingIds: z.preprocess(
		(arg) => {
			if (typeof arg === 'string') {
				// If the argument is a string, it is expected to be a comma-separated list of recording IDs.
				const recordingIds = arg
					.split(',')
					.map((s) => s.trim())
					.filter((s) => s !== '');
				return Array.from(new Set(recordingIds));
			}

			return [];
		},
		z
			.array(nonEmptySanitizedRecordingId('recordingId'))
			.min(1, { message: 'At least one recordingId is required' })
			.max(INTERNAL_CONFIG.BULK_DELETE_MAX_ITEMS, {
				message: `recordingIds cannot exceed ${INTERNAL_CONFIG.BULK_DELETE_MAX_ITEMS} items`
			})
	)
});

export const RecordingQueryFieldsSchema = z.object({
	fields: fieldsSchema
});

export const GetRecordingReqSchema = z.object({
	params: z.object({
		recordingId: nonEmptySanitizedRecordingId('recordingId')
	}),
	query: z.object({
		fields: fieldsSchema,
		recordingSecret: z.string().optional()
	})
});

export const StopRecordingReqSchema = z.object({
	params: z.object({
		recordingId: nonEmptySanitizedRecordingId('recordingId')
	}),
	query: z.object({
		fields: fieldsSchema
	})
});

export const GetRecordingMediaReqSchema = z.object({
	params: z.object({
		recordingId: nonEmptySanitizedRecordingId('recordingId')
	}),
	query: z.object({
		recordingSecret: z.string().optional()
	}),
	headers: z
		.object({
			range: z
				.string()
				.regex(/^bytes=\d+-\d*$/, {
					message: 'Invalid range header format. Expected: bytes=start-end'
				})
				.optional()
		})
		.loose() // Allow other headers to pass through
});

export const GetRecordingLinkReqSchema = z.object({
	params: z.object({
		recordingId: nonEmptySanitizedRecordingId('recordingId')
	}),
	query: z.object({
		recordingSecret: z.string().min(1)
	})
});

export const GetRecordingUrlReqSchema = z.object({
	params: z.object({
		recordingId: nonEmptySanitizedRecordingId('recordingId')
	}),
	query: z.object({
		privateAccess: z
			.preprocess((val) => {
				if (typeof val === 'string') {
					return val.toLowerCase() === 'true';
				}

				return val;
			}, z.boolean())
			.default(false)
	})
});
