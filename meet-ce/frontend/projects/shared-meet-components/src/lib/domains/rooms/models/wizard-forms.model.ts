import { FormControl, FormGroup } from '@angular/forms';
import {
	MeetBroadcastDestination,
	MeetChatHistory,
	MeetRecordingAutoStartMode,
	MeetRecordingLayout,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings,
	MeetRoomMemberPermissions
} from '@openvidu-meet/typings';
import { EncodingSetting } from '../../../shared/models/broadcast.model';
import { RoomsMaterialSymbol } from '../icons/rooms-material-symbols';
import { WizardStep, WizardStepId } from './wizard.model';

// Form value and group types for the room settings of the wizard header: its name and auto-deletion

export interface RoomSettingsFormValue {
	roomName: string | undefined;
	autoDeletionDate: Date | undefined;
	autoDeletionHour: number;
	autoDeletionMinute: number;
	autoDeletionPolicyWithMeeting: MeetRoomDeletionPolicyWithMeeting;
	autoDeletionPolicyWithRecordings: MeetRoomDeletionPolicyWithRecordings;
}

export type RoomSettingsFormGroup = FormGroup<{
	roomName: FormControl<string | undefined>;
	autoDeletionDate: FormControl<Date | undefined>;
	autoDeletionHour: FormControl<number>;
	autoDeletionMinute: FormControl<number>;
	autoDeletionPolicyWithMeeting: FormControl<MeetRoomDeletionPolicyWithMeeting>;
	autoDeletionPolicyWithRecordings: FormControl<MeetRoomDeletionPolicyWithRecordings>;
}>;

// Form value and group types for the meeting step

/**
 * Bounds the meeting-limit inputs validate against, mirroring the `MEETING_MIN`/`MEETING_MAX`
 * participant and duration limits of the backend's `INTERNAL_CONFIG`, which is the authority: this
 * is a pre-submit check so the wizard can explain the bound instead of showing a `422`.
 */
export const MIN_PARTICIPANTS_LIMIT = 1;
export const MAX_PARTICIPANTS_LIMIT = 30;
export const MIN_DURATION_MINUTES_LIMIT = 1;
export const MAX_DURATION_MINUTES_LIMIT = 1_440;

export interface MeetingConfigFormValue {
	chatEnabled: boolean;
	chatPersistEnabled: boolean;
	chatHistory: MeetChatHistory;
	fileEnabled: boolean;
	virtualBackgroundEnabled: boolean;
	e2eeEnabled: boolean;
	captionsEnabled: boolean;
	raiseHandEnabled: boolean;
	reactionsEnabled: boolean;
	initialAudioActive: boolean;
	initialVideoActive: boolean;
	// `null` mirrors the stored "unlimited" value of the meeting limits (an empty input)
	maxParticipants: number | null;
	maxDurationMinutes: number | null;
}

export type MeetingConfigFormGroup = FormGroup<{
	chatEnabled: FormControl<boolean>;
	chatPersistEnabled: FormControl<boolean>;
	chatHistory: FormControl<MeetChatHistory>;
	fileEnabled: FormControl<boolean>;
	virtualBackgroundEnabled: FormControl<boolean>;
	e2eeEnabled: FormControl<boolean>;
	captionsEnabled: FormControl<boolean>;
	raiseHandEnabled: FormControl<boolean>;
	reactionsEnabled: FormControl<boolean>;
	initialAudioActive: FormControl<boolean>;
	initialVideoActive: FormControl<boolean>;
	maxParticipants: FormControl<number | null>;
	maxDurationMinutes: FormControl<number | null>;
}>;

// Form value and group types for the room access step

export type RoomAccessPermissionsControls = {
	[K in keyof MeetRoomMemberPermissions]: FormControl<boolean>;
};

export type RoomAccessRolePermissionsFormGroup = FormGroup<RoomAccessPermissionsControls>;

/** Longest locked room message the backend accepts. */
export const MAX_LOCKED_MESSAGE_LENGTH = 500;

export interface RoomAccessFormValue {
	anonymousModeratorEnabled: boolean;
	anonymousSpeakerEnabled: boolean;
	userEnabled: boolean;
	lockedEnabled: boolean;
	lockedMessage: string;
	moderator: Partial<MeetRoomMemberPermissions>;
	speaker: Partial<MeetRoomMemberPermissions>;
}

export type RoomAccessFormGroup = FormGroup<{
	anonymousModeratorEnabled: FormControl<boolean>;
	anonymousSpeakerEnabled: FormControl<boolean>;
	userEnabled: FormControl<boolean>;
	lockedEnabled: FormControl<boolean>;
	lockedMessage: FormControl<string>;
	moderator: RoomAccessRolePermissionsFormGroup;
	speaker: RoomAccessRolePermissionsFormGroup;
}>;

// Form value and group types for the recording step

/** When recording starts: by hand, or automatically at one of the `config.recording.autoStart` presets. */
export type RecordingTrigger = 'manual' | MeetRecordingAutoStartMode;

/** The triggers the recording step offers, with the translation keys of their title and description. */
export const RECORDING_TRIGGER_OPTIONS: {
	value: RecordingTrigger;
	icon: RoomsMaterialSymbol;
	titleKey: string;
	descriptionKey: string;
}[] = [
	{
		value: 'manual',
		icon: 'touch_app',
		titleKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.MANUAL_TITLE',
		descriptionKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.MANUAL_DESC'
	},
	{
		value: MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS,
		icon: 'person',
		titleKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_MODE_FIRST_TITLE',
		descriptionKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_MODE_FIRST_DESC'
	},
	{
		value: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS,
		icon: 'group',
		titleKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_MODE_SECOND_TITLE',
		descriptionKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_MODE_SECOND_DESC'
	},
	{
		value: MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS,
		icon: 'shield_person',
		titleKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_MODE_MODERATOR_TITLE',
		descriptionKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_MODE_MODERATOR_DESC'
	}
];

export interface RecordingFormValue {
	recordingEnabled: boolean;
	trigger: RecordingTrigger;
	layout: MeetRecordingLayout;
	encoding: EncodingSetting;
	anonymousRecordingEnabled: boolean;
}

export type RecordingFormGroup = FormGroup<{
	recordingEnabled: FormControl<boolean>;
	trigger: FormControl<RecordingTrigger>;
	layout: FormControl<MeetRecordingLayout>;
	encoding: FormControl<EncodingSetting>;
	anonymousRecordingEnabled: FormControl<boolean>;
}>;

// Form value and group types for the live broadcast step

export interface BroadcastFormValue {
	broadcastEnabled: boolean;
	destinations: MeetBroadcastDestination[];
	layout: MeetRecordingLayout;
	encoding: EncodingSetting;
}

export type BroadcastFormGroup = FormGroup<{
	broadcastEnabled: FormControl<boolean>;
	destinations: FormControl<MeetBroadcastDestination[]>;
	layout: FormControl<MeetRecordingLayout>;
	encoding: FormControl<EncodingSetting>;
}>;

/**
 * Mapping of wizard step identifiers to their corresponding form groups
 */
export type WizardStepFormGroupMap = {
	[WizardStepId.MEETING]: MeetingConfigFormGroup;
	[WizardStepId.RECORDING]: RecordingFormGroup;
	[WizardStepId.BROADCAST]: BroadcastFormGroup;
	[WizardStepId.ROOM_ACCESS]: RoomAccessFormGroup;
};

/**
 * Type representing any wizard step with its specific form group type
 */
export type AnyWizardStep = {
	[K in WizardStepId]: WizardStep<K, WizardStepFormGroupMap[K]>;
}[WizardStepId];
