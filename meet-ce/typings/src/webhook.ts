import { MeetBroadcastInfo } from './database/broadcast.entity.js';
import { MeetChatChannel, MeetChatMessage, MeetChatMessageReaction } from './database/chat-message.entity.js';
import { MeetRecordingInfo } from './database/recording.entity.js';
import { MeetRoom } from './database/room.entity.js';
import { MeetEventOrigin } from './event-origin.js';
import { LeftEventReason } from './leave-reason.js';
import {
	MeetWaitingParticipant,
	MeetWaitingParticipantReason,
	MeetWaitingParticipantStatus
} from './response/waiting-participant-response.js';
import { MeetParticipantInfo, MeetParticipantPayload } from './response/participant-response.js';

/**
 * Interface representing a webhook event emitted by OpenVidu Meet.
 */
export interface MeetWebhookEvent {
	/** Timestamp in milliseconds since epoch when the event was created */
	creationDate: number;
	/** Type of the webhook event. See {@link MeetWebhookEventType} for details. */
	event: MeetWebhookEventType;
	/** Payload of the webhook event, containing relevant data about the event. See {@link MeetWebhookPayload} for details. */
	data: MeetWebhookPayload;
}

/**
 * Webhook event types that can be emitted by OpenVidu Meet.
 */
export enum MeetWebhookEventType {
	/** Emitted when a meeting starts in a room */
	MEETING_STARTED = 'meetingStarted',
	/** Emitted when a meeting ends in a room */
	MEETING_ENDED = 'meetingEnded',
	/** Emitted when a participant joins a meeting */
	PARTICIPANT_JOINED = 'participantJoined',
	/** Emitted when a participant leaves a meeting */
	PARTICIPANT_LEFT = 'participantLeft',
	/** Emitted when a participant in a meeting is promoted to moderator or demoted back to their original role */
	PARTICIPANT_ROLE_CHANGED = 'participantRoleChanged',
	/** Emitted when a participant asks to join a locked room and starts waiting to be admitted */
	WAITING_PARTICIPANT_KNOCKED = 'waitingParticipantKnocked',
	/** Emitted when a participant waiting to join is admitted, rejected or otherwise stops waiting */
	WAITING_PARTICIPANT_STATUS_CHANGED = 'waitingParticipantStatusChanged',
	/** Emitted when a participant's hand is raised or lowered */
	PARTICIPANT_HAND_CHANGED = 'participantHandChanged',
	/** Emitted when a recording starts in a room */
	RECORDING_STARTED = 'recordingStarted',
	/** Emitted when a recording is updated */
	RECORDING_UPDATED = 'recordingUpdated',
	/** Emitted when a recording ends */
	RECORDING_ENDED = 'recordingEnded',
	/** Emitted when a live broadcast starts in a room, one per destination */
	BROADCAST_STARTED = 'broadcastStarted',
	/** Emitted when a live broadcast is updated: it goes active once media reaches its destination, or it starts ending */
	BROADCAST_UPDATED = 'broadcastUpdated',
	/** Emitted when a live broadcast ends */
	BROADCAST_ENDED = 'broadcastEnded',
	/**
	 * Emitted when a chat message is saved, a participant's or a system one; sent at most once per message and only
	 * in rooms that save their chat
	 */
	CHAT_MESSAGE_RECEIVED = 'chatMessageReceived',
	/**
	 * Emitted when the reactions of a saved chat message change, with their whole state; sent at most once per change
	 * and only in rooms that save their chat
	 */
	CHAT_MESSAGE_REACTIONS_CHANGED = 'chatMessageReactionsChanged',
	/**
	 * Emitted when the edit of a saved chat message is stored, carrying the message as stored; sent at most once per
	 * edit and only in rooms that save their chat
	 */
	CHAT_MESSAGE_UPDATED = 'chatMessageUpdated',
	/**
	 * Emitted when the deletion of a saved chat message is stored, carrying the emptied message and who deleted it;
	 * sent at most once per deletion and only in rooms that save their chat
	 */
	CHAT_MESSAGE_DELETED = 'chatMessageDeleted'
}

/**
 * Envelope sent to a webhook's URL by the `webhookTest` endpoint, to verify it is reachable. Distinct
 * from {@link MeetWebhookEvent}: `event` is the fixed literal `'testEvent'` rather than a
 * {@link MeetWebhookEventType} member, since this delivery reports no real occurrence. It is not
 * filterable through a webhook's `events` subscription list and is not part of the naming charter's
 * `moduleEvent` scheme. A receiver validating `event` against {@link MeetWebhookEventType} should
 * treat this literal as a recognized, benign test delivery rather than reject it.
 */
export interface MeetWebhookTestEvent {
	/** Always `'testEvent'`. */
	event: 'testEvent';
	/** Timestamp in milliseconds since epoch when the test event was created */
	creationDate: number;
	/** Fixed test payload; carries no information about any real occurrence */
	data: {
		message: string;
	};
}

/**
 * The {@link LeftEventReason} values the `participantLeft` webhook and embedded event can carry.
 *
 * Both derive the reason from the media server's disconnect reason, which says that the meeting
 * ended but not who ended it, nor whether the duration limit did. Those two distinctions exist only
 * on the client of the participant who left, so they reach the embedded `meetingLeft` event alone.
 */
export type MeetParticipantLeaveReason = Exclude<
	LeftEventReason,
	LeftEventReason.MEETING_ENDED_BY_SELF | LeftEventReason.MEETING_ENDED_BY_DURATION_LIMIT
>;

const LEAVE_REASON_BY_DISCONNECT_REASON: Partial<Record<string, MeetParticipantLeaveReason>> = {
	CLIENT_INITIATED: LeftEventReason.VOLUNTARY_LEAVE,
	SIGNAL_CLOSE: LeftEventReason.NETWORK_DISCONNECT,
	STATE_MISMATCH: LeftEventReason.NETWORK_DISCONNECT,
	CONNECTION_TIMEOUT: LeftEventReason.NETWORK_DISCONNECT,
	MEDIA_FAILURE: LeftEventReason.NETWORK_DISCONNECT,
	SERVER_SHUTDOWN: LeftEventReason.SERVER_SHUTDOWN,
	PARTICIPANT_REMOVED: LeftEventReason.PARTICIPANT_KICKED,
	ROOM_DELETED: LeftEventReason.MEETING_ENDED,
	ROOM_CLOSED: LeftEventReason.MEETING_ENDED,
	DUPLICATE_IDENTITY: LeftEventReason.DUPLICATE_IDENTITY
};

/**
 * The {@link MeetParticipantLeaveReason} of a LiveKit disconnect reason, given by its
 * `DisconnectReason` name. The `participantLeft` webhook and embedded event both map it here, so
 * they always agree; a reason with no public equivalent, or none at all, is `unknown`.
 */
export const participantLeaveReasonOf = (disconnectReason: string | undefined): MeetParticipantLeaveReason =>
	LEAVE_REASON_BY_DISCONNECT_REASON[disconnectReason ?? ''] ?? LeftEventReason.UNKNOWN;

/**
 * A participant that has left a meeting, as carried by the
 * {@link MeetWebhookEventType.PARTICIPANT_LEFT} webhook event.
 *
 * How and when the participant left describes that participant's own session, not the room: when
 * several participants leave, each one has its own departure time, duration and reason. They
 * therefore sit next to {@link MeetParticipantPayload.joinDate} rather than beside the room fields.
 */
export interface MeetParticipantDeparturePayload extends MeetParticipantPayload {
	/** Timestamp in milliseconds since epoch when the participant left the meeting */
	leaveDate: number;
	/** Duration in seconds the participant stayed in the meeting */
	durationSeconds: number;
	/** Reason why the participant left the meeting. See {@link MeetParticipantLeaveReason} for details */
	leaveReason: MeetParticipantLeaveReason;
}

/**
 * Why a meeting was force-ended rather than ended normally (a moderator ended it, or the room
 * emptied out), as carried by the {@link MeetWebhookEventType.MEETING_ENDED} webhook event.
 *
 * Describes the end of the meeting itself. {@link LeftEventReason} answers a different question,
 * why one participant's own session ended, and the two never share a value.
 */
export enum MeetMeetingEndedReason {
	/** The meeting reached its configured maximum duration and was force-ended by the server */
	MAX_DURATION_REACHED = 'max_duration_reached'
}

/**
 * Payload for the {@link MeetWebhookEventType.MEETING_ENDED} webhook event.
 */
export interface MeetMeetingEndedPayload extends MeetRoom {
	/** Set only when the meeting was force-ended. Absent for a normal end. See {@link MeetMeetingEndedReason} for details */
	reason?: MeetMeetingEndedReason;
}

/**
 * Payload for the {@link MeetWebhookEventType.PARTICIPANT_JOINED} webhook event.
 */
export interface MeetParticipantJoinedPayload {
	/** Identifier of the room the participant joined */
	roomId: string;
	/** Name of the room the participant joined */
	roomName: string;
	/** The participant that joined. See {@link MeetParticipantPayload} for details */
	participant: MeetParticipantPayload;
}

/**
 * Payload for the {@link MeetWebhookEventType.PARTICIPANT_LEFT} webhook event.
 */
export interface MeetParticipantLeftPayload extends MeetParticipantJoinedPayload {
	/** The participant that left. See {@link MeetParticipantDeparturePayload} for details */
	participant: MeetParticipantDeparturePayload;
}

/**
 * Payload for the {@link MeetWebhookEventType.PARTICIPANT_ROLE_CHANGED} webhook event.
 */
export interface MeetParticipantRoleChangedPayload {
	/** Identifier of the room where the participant's role changed */
	roomId: string;
	/** Name of the room where the participant's role changed */
	roomName: string;
	/** The participant whose role changed, carrying the new role. See {@link MeetParticipantInfo} for details */
	participant: MeetParticipantInfo;
}

/**
 * Payload for the {@link MeetWebhookEventType.PARTICIPANT_HAND_CHANGED} webhook event.
 */
export interface MeetParticipantHandChangedPayload extends MeetParticipantJoinedPayload {
	/** The participant whose hand changed, carrying the new hand state. See {@link MeetParticipantInfo} for details */
	participant: MeetParticipantInfo;
	/** Who lowered the hand, the participant or a moderator; a raise always originates from the participant */
	origin: MeetEventOrigin.PARTICIPANT | MeetEventOrigin.MODERATOR;
}

/**
 * Payload for the {@link MeetWebhookEventType.WAITING_PARTICIPANT_KNOCKED} webhook event, sent once per wait when
 * the participant asks to join. Webhooks arrive in no guaranteed order: `participant.knockDate` and `creationDate`
 * order them.
 */
export interface MeetWaitingParticipantKnockedPayload {
	/** Identifier of the room the participant asked to join */
	roomId: string;
	/** Name of the room the participant asked to join */
	roomName: string;
	/** The participant who waits. See {@link MeetWaitingParticipant} */
	participant: MeetWaitingParticipant;
}

/**
 * Payload for the {@link MeetWebhookEventType.WAITING_PARTICIPANT_STATUS_CHANGED} webhook event, sent for every
 * change of a wait after the knock, one per participant. The time waited is `creationDate` minus
 * `participant.knockDate`.
 */
export interface MeetWaitingParticipantStatusChangedPayload extends MeetWaitingParticipantKnockedPayload {
	/** New status of the wait. See {@link MeetWaitingParticipantStatus} */
	status: MeetWaitingParticipantStatus;
	/**
	 * Who caused the change: `participant` for `left`; `moderator` for a request by anyone else (a decision,
	 * ending the meeting, closing the room, unlocking it); `system` for expiry, a return to waiting and the
	 * duration limit
	 */
	origin: MeetEventOrigin;
	/** Why the wait changed, where `status` and `origin` do not tell. See {@link MeetWaitingParticipantReason} */
	reason?: MeetWaitingParticipantReason;
}

/**
 * Payload of `chatMessageReactionsChanged`, the webhook and the embedded event: a chat message's reactions after a
 * change.
 */
export interface MeetChatMessageReactionsChangedPayload {
	/** ID of the room the message was sent in */
	roomId: string;
	/** Identifier of the meeting the message was sent in, which may be an earlier meeting of the room */
	meetingId: string;
	/** Identifier of the message, as {@link MeetChatMessage.messageId} */
	messageId: string;
	/** The chat the message was sent to, as {@link MeetChatMessage.channel} */
	channel: MeetChatChannel;
	/** Every reaction of the message after the change, empty when the last one was removed. See {@link MeetChatMessageReaction} */
	reactions: MeetChatMessageReaction[];
}

/**
 * Payload for OpenVidu Meet webhook events.
 * Depending on the event type, the payload can be {@link MeetRecordingInfo}, {@link MeetBroadcastInfo},
 * {@link MeetRoom}, {@link MeetMeetingEndedPayload}, {@link MeetParticipantJoinedPayload},
 * {@link MeetParticipantLeftPayload}, {@link MeetParticipantRoleChangedPayload},
 * {@link MeetParticipantHandChangedPayload}, {@link MeetWaitingParticipantKnockedPayload},
 * {@link MeetWaitingParticipantStatusChangedPayload}, {@link MeetChatMessage} or
 * {@link MeetChatMessageReactionsChangedPayload}.
 */
export type MeetWebhookPayload =
	| MeetRecordingInfo
	| MeetBroadcastInfo
	| MeetRoom
	| MeetMeetingEndedPayload
	| MeetParticipantJoinedPayload
	| MeetParticipantLeftPayload
	| MeetParticipantRoleChangedPayload
	| MeetParticipantHandChangedPayload
	| MeetWaitingParticipantKnockedPayload
	| MeetWaitingParticipantStatusChangedPayload
	| MeetChatMessage
	| MeetChatMessageReactionsChangedPayload;
