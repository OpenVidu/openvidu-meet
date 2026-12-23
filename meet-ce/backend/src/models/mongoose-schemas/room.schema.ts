import type { MeetRoom } from '@openvidu-meet/typings';
import {
	MeetChatHistory,
	MeetRecordingAutoStartMode,
	MeetRecordingLayout,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings,
	MeetRoomStatus,
	MeetRoomThemeMode,
	MeetingEndAction
} from '@openvidu-meet/typings';
import { Schema, model } from 'mongoose';
import { INTERNAL_CONFIG } from '../../config/internal-config.js';
import type { BroadcastDestinationUrls } from '../broadcast.model.js';
import type { DocumentOnlyField } from '../database.model.js';
import type { SchemaMigratableDocument } from '../migration.model.js';
import { recordingLayoutValidator } from '../recording-layout.model.js';
import { MeetRoomMemberPermissionsSchema } from './room-member.schema.js';

/**
 * Mongoose Document interface for rooms.
 * Extends the MeetRoom interface with schemaVersion for migration tracking, the real URL of each
 * broadcast destination, which the domain model only carries redacted, and the media server meeting the
 * room last ran, which no response carries.
 */
export interface MeetRoomDocument extends MeetRoom, SchemaMigratableDocument {
	broadcastDestinationUrls: BroadcastDestinationUrls;
	meetingId?: string;
}

/**
 * Type for fields in MeetRoomDocument that are not present in MeetRoom domain model.
 */
export type MeetRoomDocumentOnlyField = DocumentOnlyField<MeetRoomDocument, MeetRoom>;

/**
 * List of fields that exist only in the MeetRoomDocument and not in the MeetRoom domain model.
 * IMPORTANT: Update this list if new document-only fields are added to the MeetRoomDocument interface
 */
export const MEET_ROOM_DOCUMENT_ONLY_FIELDS = [
	'schemaVersion',
	'broadcastDestinationUrls',
	'meetingId'
] as const satisfies readonly MeetRoomDocumentOnlyField[];

/**
 * Sub-schema for auto-deletion policy.
 */
const MeetRoomAutoDeletionPolicySchema = new Schema(
	{
		withMeeting: {
			type: String,
			enum: Object.values(MeetRoomDeletionPolicyWithMeeting),
			required: true
		},
		withRecordings: {
			type: String,
			enum: Object.values(MeetRoomDeletionPolicyWithRecordings),
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for a broadcast destination. Its `url` is the redacted one; the real URL lives in the
 * document's `broadcastDestinationUrls`, by destination id.
 */
const MeetBroadcastDestinationSchema = new Schema(
	{
		id: {
			type: String,
			required: true
		},
		name: {
			type: String,
			required: true
		},
		url: {
			type: String,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema broadcast configuration.
 */
const MeetBroadcastConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		},
		destinations: {
			type: [MeetBroadcastDestinationSchema],
			required: true
		},
		layout: {
			type: String,
			enum: Object.values(MeetRecordingLayout),
			required: true
		},
		encoding: {
			type: Schema.Types.Mixed,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema recording configuration.
 */
const MeetRecordingConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		},
		autoStart: {
			type: String,
			enum: Object.values(MeetRecordingAutoStartMode),
			required: false
		},
		layout: {
			type: String,
			validate: recordingLayoutValidator,
			required: true
		},
		encoding: {
			type: Schema.Types.Mixed,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for chat configuration.
 */
const MeetChatConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		},
		persist: {
			type: Boolean,
			required: true
		},
		history: {
			type: String,
			enum: Object.values(MeetChatHistory),
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for virtual background configuration.
 */
const MeetVirtualBackgroundConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for E2EE configuration.
 */
const MeetE2EEConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for captions configuration.
 */
const MeetCaptionsConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for raise hand configuration.
 */
const MeetRaiseHandConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for reactions configuration.
 */
const MeetReactionsConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for file sharing configuration.
 */
const MeetFileConfigSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for room theme configuration.
 */
const MeetRoomThemeSchema = new Schema(
	{
		name: {
			type: String,
			required: true
		},
		enabled: {
			type: Boolean,
			required: true
		},
		baseTheme: {
			type: String,
			enum: Object.values(MeetRoomThemeMode),
			required: true
		},
		backgroundColor: {
			type: String,
			required: false
		},
		primaryColor: {
			type: String,
			required: false
		},
		secondaryColor: {
			type: String,
			required: false
		},
		accentColor: {
			type: String,
			required: false
		},
		surfaceColor: {
			type: String,
			required: false
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for appearance configuration.
 */
export const MeetAppearanceConfigSchema = new Schema(
	{
		themes: {
			type: [MeetRoomThemeSchema],
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for room roles configuration.
 */
const MeetRoomRolesSchema = new Schema(
	{
		moderator: {
			permissions: {
				type: MeetRoomMemberPermissionsSchema,
				required: true
			}
		},
		speaker: {
			permissions: {
				type: MeetRoomMemberPermissionsSchema,
				required: true
			}
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for the room lock.
 */
const MeetRoomLockSchema = new Schema(
	{
		enabled: {
			type: Boolean,
			required: true
		},
		message: {
			type: String,
			required: false
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for access configuration.
 */
const MeetRoomAccessSchema = new Schema(
	{
		anonymous: {
			moderator: {
				enabled: {
					type: Boolean,
					required: true
				},
				url: {
					type: String,
					required: true
				}
			},
			speaker: {
				enabled: {
					type: Boolean,
					required: true
				},
				url: {
					type: String,
					required: true
				}
			},
			recording: {
				enabled: {
					type: Boolean,
					required: true
				},
				url: {
					type: String,
					required: true
				}
			}
		},
		user: {
			enabled: {
				type: Boolean,
				required: true
			},
			url: {
				type: String,
				required: true
			}
		},
		lock: {
			type: MeetRoomLockSchema,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Sub-schema for room configuration.
 */
const MeetRoomConfigSchema = new Schema(
	{
		maxParticipants: {
			type: Number,
			required: false
		},
		maxDurationMinutes: {
			type: Number,
			required: false
		},
		initialAudioActive: {
			type: Boolean,
			required: false
		},
		initialVideoActive: {
			type: Boolean,
			required: false
		},
		chat: {
			type: MeetChatConfigSchema,
			required: true
		},
		file: {
			type: MeetFileConfigSchema,
			required: true
		},
		recording: {
			type: MeetRecordingConfigSchema,
			required: true
		},
		broadcast: {
			type: MeetBroadcastConfigSchema,
			required: true
		},
		virtualBackground: {
			type: MeetVirtualBackgroundConfigSchema,
			required: true
		},
		e2ee: {
			type: MeetE2EEConfigSchema,
			required: true
		},
		captions: {
			type: MeetCaptionsConfigSchema,
			required: true
		},
		raiseHand: {
			type: MeetRaiseHandConfigSchema,
			required: true
		},
		reactions: {
			type: MeetReactionsConfigSchema,
			required: true
		}
	},
	{ _id: false }
);

/**
 * Mongoose schema for MeetRoom entity.
 * Defines the structure and validation rules for room documents in MongoDB.
 */
const MeetRoomSchema = new Schema<MeetRoomDocument>(
	{
		schemaVersion: {
			type: Number,
			required: true,
			default: INTERNAL_CONFIG.ROOM_SCHEMA_VERSION
		},
		broadcastDestinationUrls: {
			type: Schema.Types.Mixed,
			required: true,
			default: () => ({})
		},
		meetingId: {
			type: String
		},
		roomId: {
			type: String,
			required: true
		},
		roomName: {
			type: String,
			required: true
		},
		owner: {
			type: String,
			required: true
		},
		creationDate: {
			type: Number,
			required: true
		},
		autoDeletionDate: {
			type: Number,
			required: false
		},
		autoDeletionPolicy: {
			type: MeetRoomAutoDeletionPolicySchema,
			required: false
		},
		config: {
			type: MeetRoomConfigSchema,
			required: true
		},
		roles: {
			type: MeetRoomRolesSchema,
			required: true
		},
		access: {
			type: MeetRoomAccessSchema,
			required: true
		},
		status: {
			type: String,
			enum: Object.values(MeetRoomStatus),
			required: true
		},
		rolesUpdatedAt: {
			type: Number,
			required: true
		},
		meetingEndAction: {
			type: String,
			enum: Object.values(MeetingEndAction),
			required: true
		}
	},
	{
		versionKey: false
	}
);

// Create indexes for efficient querying
MeetRoomSchema.index({ roomId: 1 }, { unique: true });
MeetRoomSchema.index({ creationDate: -1, _id: -1 });
MeetRoomSchema.index({ roomId: 1, creationDate: -1, _id: -1 });
MeetRoomSchema.index({ roomName: 1, creationDate: -1, _id: -1 });
MeetRoomSchema.index({ roomName: 1, _id: 1 });
MeetRoomSchema.index({ status: 1, creationDate: -1, _id: -1 });
MeetRoomSchema.index({ owner: 1, creationDate: -1, _id: -1 });
MeetRoomSchema.index({ 'access.user.enabled': 1, creationDate: -1, _id: -1 });
MeetRoomSchema.index({ autoDeletionDate: 1, _id: 1 });
MeetRoomSchema.index({ schemaVersion: 1 });

export const meetRoomCollectionName = 'MeetRoom';

/**
 * Mongoose model for MeetRoom entity.
 */
export const MeetRoomModel = model<MeetRoomDocument>(meetRoomCollectionName, MeetRoomSchema);
