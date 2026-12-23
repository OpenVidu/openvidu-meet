import { MEET_CHAT_CHANNELS } from '@openvidu-meet/typings';
import { model, Schema } from 'mongoose';
import { INTERNAL_CONFIG } from '../../config/internal-config.js';
import type { DocumentOnlyField } from '../database.model.js';
import type { MeetFile } from '../file.model.js';
import type { SchemaMigratableDocument } from '../migration.model.js';

/**
 * Mongoose Document interface for files shared in the chat.
 * Extends the MeetFile interface with schemaVersion for migration tracking.
 */
export interface MeetFileDocument extends MeetFile, SchemaMigratableDocument {}

/**
 * Type for fields in MeetFileDocument that are not present in MeetFile domain model.
 */
export type MeetFileDocumentOnlyField = DocumentOnlyField<MeetFileDocument, MeetFile>;

/**
 * List of fields that exist only in the MeetFileDocument and not in the MeetFile domain model.
 * IMPORTANT: Update this list if new document-only fields are added to the MeetFileDocument interface
 */
export const MEET_FILE_DOCUMENT_ONLY_FIELDS = ['schemaVersion'] as const satisfies readonly MeetFileDocumentOnlyField[];

const MeetFileSchema = new Schema<MeetFileDocument>(
	{
		schemaVersion: {
			type: Number,
			required: true,
			default: INTERNAL_CONFIG.FILE_SCHEMA_VERSION
		},
		fileId: { type: String, required: true },
		roomId: { type: String, required: true },
		meetingId: { type: String, required: true },
		participant: {
			participantIdentity: { type: String, required: true },
			participantName: { type: String, required: true }
		},
		name: { type: String, required: true },
		mimeType: { type: String, required: true },
		sizeBytes: { type: Number, required: true },
		uploadDate: { type: Number, required: false },
		messageId: { type: String, required: false },
		channel: { type: String, enum: MEET_CHAT_CHANNELS, required: false },
		kept: { type: Boolean, required: true, default: false },
		deleting: { type: Boolean, required: false }
	},
	{
		versionKey: false
	}
);

MeetFileSchema.index({ fileId: 1 }, { unique: true });
// The files of a message, and of the participants of a meeting
MeetFileSchema.index({ roomId: 1, meetingId: 1, messageId: 1 });
// What the clean-up reads: only the files that do not outlive their meeting
MeetFileSchema.index({ kept: 1, _id: 1 }, { partialFilterExpression: { kept: false } });
MeetFileSchema.index({ schemaVersion: 1 });

export const meetFileCollectionName = 'MeetFile';

/**
 * Mongoose model for MeetFile entity.
 */
export const MeetFileModel = model<MeetFileDocument>(meetFileCollectionName, MeetFileSchema);
