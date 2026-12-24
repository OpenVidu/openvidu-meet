import { MeetBroadcastInfo } from './database/broadcast.entity.js';
import { MeetChatChannel, MeetChatMessage, MeetChatMessageSender } from './database/chat-message.entity.js';
import { MeetRecordingInfo } from './database/recording.entity.js';
import { MeetReaction } from './reaction.js';
import { MeetParticipantMuteOptions } from './request/meeting-request.js';
import type { MeetWaitingParticipantStatusChangedPayload } from './webhook.js';

/**
 * Prefixes of the data topics, one per audience: each permission that lets a participant receive or publish data
 * grants exactly one of them, and no two overlap. A topic is a prefix followed by the name of its event.
 *
 * @internal
 */
export enum MeetDataTopicPrefix {
	/** The chat everyone in the meeting reads: messages, reactions, edits, deletions and system messages */
	CHAT = 'chat.all.',
	/** The chat the moderators of the meeting read, with the same events */
	CHAT_MODERATORS = 'chat.moderators.',
	/** The signals the server sends to everyone, or to some participants by identity */
	SIGNALS = 'meet.all.',
	/** The signals the server sends to the participants holding `waitingParticipantAdmin` */
	WAITING_ADMINS = 'meet.waitingAdmins.'
}

/**
 * Signals OpenVidu Meet sends to clients over the LiveKit data channel to notify them about real-time updates in the
 * meeting. Each value is the topic of the signal.
 *
 * @internal
 */
export enum MeetSignalType {
	/** Emitted when the recording state of a meeting room is updated */
	MEET_RECORDING_UPDATED = 'meet.all.recordingUpdated',
	/** Emitted when the live broadcast state of a meeting room is updated */
	MEET_BROADCAST_UPDATED = 'meet.all.broadcastUpdated',
	/** Emitted when a participant must regenerate their room member token to sync updated permissions */
	MEET_PARTICIPANT_PERMISSIONS_UPDATED = 'meet.all.permissionsUpdated',
	/** Emitted when a moderator turns off a participant's microphone, camera or screen share */
	MEET_PARTICIPANT_MEDIA_MUTED = 'meet.all.mediaMuted',
	/** Emitted to everyone in the meeting when a participant sends a reaction */
	MEET_PARTICIPANT_REACTION_SENT = 'meet.all.reactionSent',
	/** Emitted to the participants holding `waitingParticipantAdmin` when the list of participants waiting to join changes */
	MEET_WAITING_PARTICIPANT_LIST_UPDATED = 'meet.waitingAdmins.listUpdated',
	/** Emitted to the participants holding `waitingParticipantAdmin` when a wait changes after the knock */
	MEET_WAITING_PARTICIPANT_STATUS_CHANGED = 'meet.waitingAdmins.statusChanged',
	/** Emitted to the participants holding `chatRead` with a system message: one sent through the REST API or the notice of a finished recording */
	MEET_CHAT_SYSTEM_MESSAGE = 'chat.all.system',
	/** Emitted to the participants who read the moderators chat with a system message sent to it through the REST API */
	MEET_CHAT_MODERATORS_SYSTEM_MESSAGE = 'chat.moderators.system',
	/** Emitted to the participants holding `chatRead` with a message of the chat with everyone deleted by the API */
	MEET_CHAT_SYSTEM_DELETE = 'chat.all.systemDelete',
	/** Emitted to the participants who read the moderators chat with a message of it deleted through the REST API */
	MEET_CHAT_MODERATORS_SYSTEM_DELETE = 'chat.moderators.systemDelete',
	/** Emitted to the participants holding `chatRead` with a file of the chat with everyone deleted by the API */
	MEET_CHAT_SYSTEM_FILE_DELETE = 'chat.all.systemFileDelete',
	/** Emitted to the participants who read the moderators chat with a file of it deleted through the REST API */
	MEET_CHAT_MODERATORS_SYSTEM_FILE_DELETE = 'chat.moderators.systemFileDelete'
}

/**
 * Payload for MEET_RECORDING_UPDATED signal,
 * containing the latest recording state for a room.
 */
export interface MeetRecordingUpdatedPayload {
	/** ID of the room whose recording state has changed */
	roomId: string;
	/** Latest recording state for the room */
	recording: MeetRecordingInfo;
	/** Timestamp in milliseconds when the update occurred */
	timestamp: number;
}

/**
 * Payload for MEET_BROADCAST_UPDATED signal,
 * containing the latest state of one live broadcast of a room.
 */
export interface MeetBroadcastUpdatedPayload {
	/** ID of the room whose broadcast state has changed */
	roomId: string;
	/** Latest state of the broadcast that changed */
	broadcast: MeetBroadcastInfo;
	/** Timestamp in milliseconds when the update occurred */
	timestamp: number;
}

/**
 * Payload for MEET_PARTICIPANT_PERMISSIONS_UPDATED signal,
 * containing routing information for the participant that must regenerate their room member token.
 */
export interface MeetParticipantPermissionsUpdatedPayload {
	/** ID of the room where permissions were updated */
	roomId: string;
	/** Identity of the participant that must regenerate the token */
	participantIdentity: string;
	/** Timestamp in milliseconds when the permission update occurred */
	timestamp: number;
}

/**
 * Payload for MEET_PARTICIPANT_MEDIA_MUTED signal, telling the affected participants which of their
 * devices a moderator just turned off. The signal is addressed to exactly those participants, so
 * the payload names the devices and not who they belong to.
 *
 * The mute itself travels through LiveKit, which stops the tracks on its own; this signal is what
 * lets the client attribute the change to a moderator and stop asking for a device the moderator
 * closed.
 */
export interface MeetParticipantMediaMutedPayload {
	/** ID of the room where the participants were muted */
	roomId: string;
	/** The devices that were turned off */
	media: MeetParticipantMuteOptions;
	/** Timestamp in milliseconds when the mute occurred */
	timestamp: number;
}

/**
 * Payload for MEET_PARTICIPANT_REACTION_SENT signal. The server sends it on behalf of the participant
 * once it has checked the room allows reactions and the participant may send them, so the identity
 * it names is the sender's.
 */
export interface MeetParticipantReactionSentPayload {
	/** ID of the room where the reaction was sent */
	roomId: string;
	/** Identity of the participant who sent the reaction */
	participantIdentity: string;
	/** The reaction sent */
	reaction: MeetReaction;
	/** Timestamp in milliseconds when the reaction was sent */
	timestamp: number;
}

/**
 * Payload for MEET_WAITING_PARTICIPANT_LIST_UPDATED signal. It only says that the list of waiting participants
 * changed: the participants who may admit them, the only ones who receive it, fetch the list.
 */
export interface MeetWaitingParticipantListUpdatedPayload {
	/** ID of the room whose waiting list changed */
	roomId: string;
	/** Timestamp in milliseconds when the change occurred */
	timestamp: number;
}

/**
 * Payload for MEET_WAITING_PARTICIPANT_STATUS_CHANGED signal: the change the
 * {@link MeetWaitingParticipantStatusChangedPayload} webhook reports, without the room name.
 */
export interface MeetWaitingParticipantStatusChangedSignalPayload extends Omit<
	MeetWaitingParticipantStatusChangedPayload,
	'roomName'
> {
	/** Timestamp in milliseconds when the change occurred */
	timestamp: number;
}

/**
 * Payload for the MEET_CHAT_SYSTEM_FILE_DELETE and MEET_CHAT_MODERATORS_SYSTEM_FILE_DELETE signals: one file of a
 * message, deleted on its own through the REST API.
 */
export interface MeetChatSystemFileDeletePayload {
	/** ID of the room */
	roomId: string;
	/** `messageId` of the message that carries the file */
	messageId: string;
	/** Who sent the message */
	sender: MeetChatMessageSender;
	/** The chat the message belongs to */
	channel: MeetChatChannel;
	/** Identifier of the deleted file */
	fileId: string;
	/** When the file was deleted, in milliseconds since epoch by the server's clock */
	deleteDate: number;
}

/**
 * Union type representing the payload of a MeetSignal.
 * It can be either a {@link MeetRecordingUpdatedPayload}, {@link MeetBroadcastUpdatedPayload},
 * {@link MeetParticipantPermissionsUpdatedPayload}, {@link MeetParticipantMediaMutedPayload},
 * {@link MeetParticipantReactionSentPayload}, {@link MeetWaitingParticipantListUpdatedPayload},
 * {@link MeetWaitingParticipantStatusChangedSignalPayload}, {@link MeetChatMessage} (for the system message and
 * system deletion signals of both chats) or {@link MeetChatSystemFileDeletePayload}, depending on the signal type.
 */
export type MeetSignalPayload =
	| MeetRecordingUpdatedPayload
	| MeetBroadcastUpdatedPayload
	| MeetParticipantPermissionsUpdatedPayload
	| MeetParticipantMediaMutedPayload
	| MeetParticipantReactionSentPayload
	| MeetWaitingParticipantListUpdatedPayload
	| MeetWaitingParticipantStatusChangedSignalPayload
	| MeetChatMessage
	| MeetChatSystemFileDeletePayload;
