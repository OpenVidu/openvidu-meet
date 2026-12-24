import type { MeetChatFile, MeetChatMessage, MeetChatMessageMention } from '@openvidu-meet/typings';
import { MEET_CHAT_CHANNELS, MeetParticipantType, MeetReaction } from '@openvidu-meet/typings';
import { model, Schema } from 'mongoose';
import { INTERNAL_CONFIG } from '../../config/internal-config.js';
import type { DocumentOnlyField } from '../database.model.js';
import type { SchemaMigratableDocument } from '../migration.model.js';

/**
 * One reaction of one participant to a message, as stored.
 */
export interface MeetChatMessageReactionEntry {
	reaction: MeetReaction;
	participantIdentity: string;
	participantName?: string;
}

/**
 * Mongoose Document interface for saved chat messages.
 * Extends the MeetChatMessage interface with schemaVersion for migration tracking, the flat list of reactions
 * the atomic updates work on, which the repository groups into `MeetChatMessage.reactions`, and the time the server
 * stored the message at, which orders the history whatever the message's `sendDate`.
 */
export interface MeetChatMessageDocument extends MeetChatMessage, SchemaMigratableDocument {
	storedDate: number;
	reactionEntries?: MeetChatMessageReactionEntry[];
}

/**
 * Type for fields in MeetChatMessageDocument that are not present in MeetChatMessage domain model.
 */
export type MeetChatMessageDocumentOnlyField = DocumentOnlyField<MeetChatMessageDocument, MeetChatMessage>;

/**
 * List of fields that exist only in the MeetChatMessageDocument and not in the MeetChatMessage domain model.
 * IMPORTANT: Update this list if new document-only fields are added to the MeetChatMessageDocument interface
 */
export const MEET_CHAT_MESSAGE_DOCUMENT_ONLY_FIELDS = [
	'schemaVersion',
	'storedDate',
	'reactionEntries'
] as const satisfies readonly MeetChatMessageDocumentOnlyField[];

const SENDER_TYPES = [...Object.values(MeetParticipantType), 'system'];

const MeetChatMessageReactionEntrySchema = new Schema<MeetChatMessageReactionEntry>(
	{
		reaction: {
			type: String,
			enum: Object.values(MeetReaction),
			required: true
		},
		participantIdentity: {
			type: String,
			required: true
		},
		participantName: {
			type: String,
			required: false
		}
	},
	{ _id: false }
);

const MeetChatMessageMentionSchema = new Schema<MeetChatMessageMention>(
	{
		type: {
			type: String,
			enum: ['all', 'participant'],
			required: true
		},
		participantIdentity: {
			type: String,
			required: false
		},
		participantName: {
			type: String,
			required: false
		}
	},
	{ _id: false }
);

const MeetChatFileSchema = new Schema<MeetChatFile>(
	{
		fileId: { type: String, required: true },
		name: { type: String, required: true },
		mimeType: { type: String, required: true },
		size: { type: Number, required: true },
		deleteDate: { type: Number, required: false }
	},
	{ _id: false }
);

/**
 * Mongoose schema for MeetChatMessage entity.
 * Defines the structure and validation rules for saved chat message documents in MongoDB.
 */
const MeetChatMessageSchema = new Schema<MeetChatMessageDocument>(
	{
		schemaVersion: {
			type: Number,
			required: true,
			default: INTERNAL_CONFIG.CHAT_MESSAGE_SCHEMA_VERSION
		},
		roomId: {
			type: String,
			required: true
		},
		meetingId: {
			type: String,
			required: true
		},
		messageId: {
			type: String,
			required: true
		},
		channel: {
			type: String,
			enum: MEET_CHAT_CHANNELS,
			required: true
		},
		sendDate: {
			type: Number,
			required: true
		},
		storedDate: {
			type: Number,
			required: true
		},
		editDate: {
			type: Number,
			required: false
		},
		deleteDate: {
			type: Number,
			required: false
		},
		deletedBy: {
			participantIdentity: {
				type: String,
				required: false
			},
			participantName: {
				type: String,
				required: false
			},
			type: {
				type: String,
				enum: SENDER_TYPES,
				required: false
			}
		},
		replyTo: {
			messageId: {
				type: String,
				required: false
			},
			participantIdentity: {
				type: String,
				required: false
			}
		},
		mentions: {
			type: [MeetChatMessageMentionSchema],
			default: undefined
		},
		files: {
			type: [MeetChatFileSchema],
			default: undefined
		},
		meetingStartDate: {
			type: Number,
			required: true
		},
		text: {
			type: String,
			required: true
		},
		sender: {
			participantIdentity: {
				type: String,
				required: false
			},
			participantName: {
				type: String,
				required: false
			},
			type: {
				type: String,
				enum: SENDER_TYPES,
				required: true
			}
		},
		reactionEntries: {
			type: [MeetChatMessageReactionEntrySchema],
			default: undefined
		}
	},
	{
		versionKey: false
	}
);

// A message is stored once per sender and message id, however many times its sender sends it
MeetChatMessageSchema.index({ roomId: 1, 'sender.participantIdentity': 1, messageId: 1 }, { unique: true });
// The history of a chat of a meeting, paged by when the messages were stored
MeetChatMessageSchema.index({ roomId: 1, meetingId: 1, channel: 1, storedDate: 1, _id: 1 });
// The history of a chat of a room across its meetings
MeetChatMessageSchema.index({ roomId: 1, channel: 1, storedDate: 1, _id: 1 });
// The files of a chat, which only the messages that carry one index, newest first
const WITH_FILES = { partialFilterExpression: { 'files.0': { $exists: true } } };
MeetChatMessageSchema.index({ roomId: 1, meetingId: 1, channel: 1, storedDate: -1, _id: -1 }, WITH_FILES);
MeetChatMessageSchema.index({ roomId: 1, channel: 1, storedDate: -1, _id: -1 }, WITH_FILES);
// The message that carries a file
MeetChatMessageSchema.index({ roomId: 1, 'files.fileId': 1 }, WITH_FILES);
MeetChatMessageSchema.index({ schemaVersion: 1 });

export const meetChatMessageCollectionName = 'MeetChatMessage';

/**
 * Mongoose model for MeetChatMessage entity.
 */
export const MeetChatMessageModel = model<MeetChatMessageDocument>(
	meetChatMessageCollectionName,
	MeetChatMessageSchema
);
