import type {
	MeetChatFileType,
	MeetParticipantHandOptions,
	MeetParticipantReactionOptions
} from '@openvidu-meet/typings';
import {
	isChatMessageIdOf,
	isSenderlessChatMessageId,
	MEET_CHAT_CHANNELS,
	MEET_CHAT_FILE_TYPE_MIME_TYPES,
	MEET_CHAT_MAX_FILES,
	MEET_MEETING_EXTRA_FIELDS,
	MeetParticipantModerationAction,
	MeetReaction,
	MeetWaitingParticipantReason
} from '@openvidu-meet/typings';
import { z } from 'zod';
import { INTERNAL_CONFIG } from '../../config/internal-config.js';
import { fieldListSchema } from './field-selection.schema.js';
import { maxItemsSchema, pageSizeSchema } from './pagination.schema.js';

export const GetMeetingQuerySchema = z.object({
	extraFields: fieldListSchema(MEET_MEETING_EXTRA_FIELDS)
});

export const ListChatMessagesQuerySchema = z.object({
	channel: z.enum(MEET_CHAT_CHANNELS).default('all'),
	maxItems: pageSizeSchema.default(20),
	nextPageToken: z.string().optional()
});

export const ListRoomChatMessagesQuerySchema = z.object({
	channel: z.enum(MEET_CHAT_CHANNELS).optional(),
	meetingId: z.string().min(1).optional(),
	maxItems: maxItemsSchema,
	nextPageToken: z.string().optional()
});

/** A `messageId` with the identity of its sender, which it carries: none for the bare UUID of a system message. */
export const ChatMessageIdSchema = z.string().transform((messageId, context) => {
	const separator = messageId.lastIndexOf(':');
	const sender = separator === -1 ? undefined : messageId.slice(0, separator);
	const valid =
		sender === undefined ? isSenderlessChatMessageId(messageId) : !!sender && isChatMessageIdOf(messageId, sender);

	if (!valid) {
		context.addIssue({ code: 'custom', message: 'messageId is not the id of a chat message' });
		return z.NEVER;
	}

	return { messageId, sender };
});

export const ChatMessageParamsSchema = z.object({ messageId: ChatMessageIdSchema });

export const ListChatFilesQuerySchema = z.object({
	channel: z.enum(MEET_CHAT_CHANNELS).default('all'),
	type: z.enum(Object.keys(MEET_CHAT_FILE_TYPE_MIME_TYPES) as [MeetChatFileType, ...MeetChatFileType[]]).optional(),
	maxItems: pageSizeSchema.default(30),
	nextPageToken: z.string().optional()
});

export const SendChatSystemMessageReqSchema = z.object({
	channel: z.enum(MEET_CHAT_CHANNELS).default('all'),
	text: z.string().trim().min(1).max(INTERNAL_CONFIG.CHAT_MESSAGE_MAX_LENGTH)
});

export const SendChatFilesReqSchema = z.object({
	messageId: z.string().min(1).max(INTERNAL_CONFIG.CHAT_FIELD_MAX_LENGTH),
	channel: z.enum(MEET_CHAT_CHANNELS),
	fileIds: z.array(z.string().min(1).max(INTERNAL_CONFIG.CHAT_FIELD_MAX_LENGTH)).min(1).max(MEET_CHAT_MAX_FILES)
});

export const UpdateParticipantRoleReqSchema = z.object({
	action: z.enum(MeetParticipantModerationAction)
});

// Moderation is one-way: a moderator turns a remote device off, never on, so `false` is the only
// accepted value and an empty body has nothing to do.
export const MuteParticipantMediaReqSchema = z
	.object({
		audioActive: z.literal(false).optional(),
		videoActive: z.literal(false).optional(),
		screenShareActive: z.literal(false).optional()
	})
	.refine((media) => Object.values(media).some((active) => active === false), {
		error: 'At least one of audioActive, videoActive or screenShareActive must be set to false'
	});

export const UpdateParticipantHandReqSchema: z.ZodType<MeetParticipantHandOptions> = z.object({
	handRaised: z.boolean()
});

// Nobody raises a hand but its owner, so the bulk form only lowers.
export const LowerAllHandsReqSchema: z.ZodType<MeetParticipantHandOptions> = z.object({
	handRaised: z.literal(false)
});

export const SendParticipantReactionReqSchema: z.ZodType<MeetParticipantReactionOptions> = z.object({
	reaction: z.enum(MeetReaction)
});

export const WaitingTicketSchema = z.string().min(1).max(100);

export const WaitingParticipantLeaveReqSchema = z.object({
	waitingTicket: WaitingTicketSchema,
	reason: z.literal(MeetWaitingParticipantReason.PAGE_CLOSED).optional()
});

export const BulkRejectWaitingParticipantsReqSchema = z.object({
	participantIdentities: z.preprocess(
		(arg) =>
			typeof arg === 'string'
				? Array.from(
						new Set(
							arg
								.split(',')
								.map((s) => s.trim())
								.filter((s) => s !== '')
						)
					)
				: [],
		z
			.array(z.string())
			.min(1, { error: 'At least one participantIdentity is required' })
			.max(INTERNAL_CONFIG.BULK_DELETE_MAX_ITEMS, {
				error: `participantIdentities cannot exceed ${INTERNAL_CONFIG.BULK_DELETE_MAX_ITEMS} items`
			})
	)
});
