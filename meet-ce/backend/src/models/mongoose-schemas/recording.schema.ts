import type { MeetRecordingInfo } from '@openvidu-meet/typings';
import { MeetRecordingStatus } from '@openvidu-meet/typings';
import { model, Schema } from 'mongoose';
import { INTERNAL_CONFIG } from '../../config/internal-config.js';
import type { DocumentOnlyField } from '../database.model.js';
import type { SchemaMigratableDocument } from '../migration.model.js';
import { recordingLayoutValidator } from '../recording-layout.model.js';

/**
 * Mongoose Document interface for Recordings.
 * Extends the MeetRecordingInfo interface with schemaVersion for migration tracking
 * and internal access secrets.
 */
export interface MeetRecordingDocument extends MeetRecordingInfo, SchemaMigratableDocument {
	roomOwner: string;
	roomUserAccess: boolean;
	accessSecrets: MeetRecordingAccessSecrets;
}

/**
 * The four secrets of a recording link: `public` and `private` grant play and download,
 * `publicPlay` and `privatePlay` grant play only.
 */
export interface MeetRecordingAccessSecrets {
	public: string;
	private: string;
	publicPlay: string;
	privatePlay: string;
}

/**
 * What a media request reads about a recording: its secrets, and the status and filename it serves with.
 */
export type MeetRecordingAccess = Pick<
	MeetRecordingDocument,
	'accessSecrets' | 'status' | 'filename' | 'size' | 'layout'
>;

/**
 * Type for fields in MeetRecordingDocument that are not present in MeetRecordingInfo domain model.
 */
export type MeetRecordingDocumentOnlyField = DocumentOnlyField<MeetRecordingDocument, MeetRecordingInfo>;

/**
 * List of fields that exist only in the MeetRecordingDocument and not in the MeetRecordingInfo domain model.
 * IMPORTANT: Update this list if new document-only fields are added to the MeetRecordingDocument interface
 */
export const MEET_RECORDING_DOCUMENT_ONLY_FIELDS = [
	'schemaVersion',
	'roomOwner',
	'roomUserAccess',
	'accessSecrets'
] as const satisfies readonly MeetRecordingDocumentOnlyField[];

/**
 * Mongoose schema for MeetRecordingInfo entity.
 * Defines the structure and validation rules for recording documents in MongoDB.
 */
const MeetRecordingSchema = new Schema<MeetRecordingDocument>(
	{
		schemaVersion: {
			type: Number,
			required: true,
			default: INTERNAL_CONFIG.RECORDING_SCHEMA_VERSION
		},
		recordingId: {
			type: String,
			required: true
		},
		roomId: {
			type: String,
			required: true
		},
		roomName: {
			type: String,
			required: true
		},
		roomOwner: {
			type: String,
			required: true
		},
		roomUserAccess: {
			type: Boolean,
			required: true
		},
		status: {
			type: String,
			enum: Object.values(MeetRecordingStatus),
			required: true
		},
		layout: {
			type: String,
			validate: recordingLayoutValidator,
			required: true
		},
		encoding: {
			type: Schema.Types.Mixed,
			required: false
		},
		filename: {
			type: String,
			required: false
		},
		startDate: {
			type: Number,
			required: false
		},
		endDate: {
			type: Number,
			required: false
		},
		duration: {
			type: Number,
			required: false
		},
		size: {
			type: Number,
			required: false
		},
		errorCode: {
			type: Number,
			required: false
		},
		error: {
			type: String,
			required: false
		},
		details: {
			type: String,
			required: false
		},
		accessSecrets: {
			public: {
				type: String,
				required: true
			},
			private: {
				type: String,
				required: true
			},
			publicPlay: {
				type: String,
				required: true
			},
			privatePlay: {
				type: String,
				required: true
			}
		}
	},
	{
		versionKey: false
	}
);

// Create indexes for efficient querying
MeetRecordingSchema.index({ recordingId: 1 }, { unique: true });
MeetRecordingSchema.index({ startDate: -1, _id: -1 });
MeetRecordingSchema.index({ roomId: 1, startDate: -1, _id: -1 });
MeetRecordingSchema.index({ roomName: 1, startDate: -1, _id: -1 });
MeetRecordingSchema.index({ roomName: 1, _id: 1 });
MeetRecordingSchema.index({ roomOwner: 1, startDate: -1, _id: -1 });
MeetRecordingSchema.index({ roomUserAccess: 1, startDate: -1, _id: -1 });
MeetRecordingSchema.index({ status: 1, startDate: -1, _id: -1 });
MeetRecordingSchema.index({ duration: -1, _id: -1 });
MeetRecordingSchema.index({ size: -1, _id: -1 });
MeetRecordingSchema.index({ schemaVersion: 1 });

export const meetRecordingCollectionName = 'MeetRecording';

/**
 * Mongoose model for MeetRecordingInfo entity.
 */
export const MeetRecordingModel = model<MeetRecordingDocument>(meetRecordingCollectionName, MeetRecordingSchema);
