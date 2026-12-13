import { MeetBroadcastInfo } from '../database/broadcast.entity.js';
import { MeetChatMessage } from '../database/chat-message.entity.js';
import { MeetRecordingInfo } from '../database/recording.entity.js';
import { MeetEventOrigin } from '../event-origin.js';
import { LeftEventReason } from '../leave-reason.js';
import { MeetReaction } from '../reaction.js';
import {
	MeetWaitingParticipant,
	MeetWaitingParticipantReason,
	MeetWaitingParticipantStatus
} from '../response/waiting-participant-response.js';
import { MeetParticipantInfo, MeetParticipantPayload } from '../response/participant-response.js';
import type { MeetChatMessageReactionsChangedPayload, MeetParticipantDeparturePayload } from '../webhook.js';

/**
 * All available events that can be emitted by the embedded OpenVidu Meet application.
 *
 * Canonical names follow the `moduleEvent` scheme (module first, past tense). The former bare names
 * are kept as `@deprecated` aliases and are removed in **3.12.0**: until then **both** names are
 * dispatched for every lifecycle transition, so a host listening to the old and the new name is
 * called twice. They are listed and marked deprecated in the generated documentation so a host
 * still listening for one can find it in the reference.
 * @category Communication
 */
export enum EmbeddedEventName {
	/**
	 * Event emitted when the local participant joins the meeting: once they are connected and the meeting shows,
	 * before their camera and microphone are sent to the other participants.
	 */
	MEETING_JOINED = 'meetingJoined',
	/**
	 * Event emitted when the local participant leaves the meeting.
	 */
	MEETING_LEFT = 'meetingLeft',
	/**
	 * Event emitted when a remote participant joins the meeting. Only live transitions are
	 * notified: participants already in the meeting when the local one joins are not replayed.
	 * The local participant's own join is notified through `meetingJoined` instead.
	 */
	PARTICIPANT_JOINED = 'participantJoined',
	/**
	 * Event emitted when a remote participant leaves the meeting.
	 * The local participant's own departure is notified through `meetingLeft` instead.
	 */
	PARTICIPANT_LEFT = 'participantLeft',
	/**
	 * Event emitted to the local participant when they are promoted to moderator or returned to their
	 * original role, once the permissions of the new role are in effect. A change made while the
	 * participant is still joining is reported after `meetingJoined`. The other participants are not
	 * notified.
	 */
	PARTICIPANT_ROLE_CHANGED = 'participantRoleChanged',
	/**
	 * Event emitted to the participants in the meeting holding `waitingParticipantAdmin` when a participant asks to
	 * join a locked room. Those already waiting on joining, and those waiting again after a failed admission, come
	 * only in `waitingParticipantListUpdated`.
	 */
	WAITING_PARTICIPANT_KNOCKED = 'waitingParticipantKnocked',
	/**
	 * Event emitted to the participants in the meeting holding `waitingParticipantAdmin` with the whole waiting list
	 * of a locked room: on joining, on gaining the permission, and on every change.
	 */
	WAITING_PARTICIPANT_LIST_UPDATED = 'waitingParticipantListUpdated',
	/**
	 * Event emitted when a wait to join a locked room changes status: to the waiting participant for their own wait,
	 * and to the participants in the meeting holding `waitingParticipantAdmin` for every wait of the room.
	 */
	WAITING_PARTICIPANT_STATUS_CHANGED = 'waitingParticipantStatusChanged',
	/**
	 * Event emitted to every participant when a participant's hand is raised or lowered, by
	 * themselves or by a moderator. A participant joining a meeting with raised hands receives one
	 * event per raised hand, in queue order, right after `meetingJoined`. The queue is ordered by
	 * `participant.handRaiseDate`.
	 */
	PARTICIPANT_HAND_CHANGED = 'participantHandChanged',
	/**
	 * Event emitted to every participant, the sender included, when a participant sends a reaction.
	 * Reactions are not replayed: a participant joining later is not notified of the ones sent before.
	 */
	PARTICIPANT_REACTION_SENT = 'participantReactionSent',
	/**
	 * Event emitted to the local participant when their microphone state changes. Emitted from the
	 * prejoin screen onwards, before `meetingJoined`, and also on the waiting screen. A microphone that could
	 * not be sent to the meeting on entering is turned off with `origin` `system`.
	 */
	MEDIA_AUDIO_STATUS_CHANGED = 'mediaAudioStatusChanged',
	/**
	 * Event emitted to the local participant when their camera state changes. Emitted from the
	 * prejoin screen onwards, before `meetingJoined`, and also on the waiting screen. A camera that could
	 * not be sent to the meeting on entering is turned off with `origin` `system`.
	 */
	MEDIA_VIDEO_STATUS_CHANGED = 'mediaVideoStatusChanged',
	/**
	 * Event emitted to the local participant when their screen share starts or stops, once the meeting
	 * is joined.
	 */
	MEDIA_SCREEN_SHARE_STATUS_CHANGED = 'mediaScreenShareStatusChanged',
	/**
	 * Event emitted to every participant when a recording of the meeting starts, whoever started it. A
	 * participant who joins while the meeting is being recorded receives it on joining, right after
	 * `meetingJoined`, so the host can always show that the meeting is being recorded.
	 */
	RECORDING_STARTED = 'recordingStarted',
	/**
	 * Event emitted to every participant when a recording in progress changes, for example when it
	 * goes active once media is being recorded, or starts ending.
	 */
	RECORDING_UPDATED = 'recordingUpdated',
	/**
	 * Event emitted to every participant when a recording of the meeting ends, normally or because it
	 * failed.
	 */
	RECORDING_ENDED = 'recordingEnded',
	/**
	 * Event emitted to every participant when a live broadcast of the meeting starts, one per
	 * destination. A participant who joins while broadcasts are running receives one event per
	 * running broadcast on joining, so the host can always show that the meeting is being streamed.
	 */
	BROADCAST_STARTED = 'broadcastStarted',
	/**
	 * Event emitted to every participant when a running broadcast changes, for example when it goes
	 * active once media reaches its destination, or starts ending.
	 */
	BROADCAST_UPDATED = 'broadcastUpdated',
	/**
	 * Event emitted to every participant when a live broadcast of the meeting ends, normally or
	 * because it failed.
	 */
	BROADCAST_ENDED = 'broadcastEnded',
	/**
	 * Event emitted to a participant holding `chatRead` for every new chat message they receive: other
	 * participants' messages, their own when they send it, and system messages. The chat history is not
	 * replayed: messages loaded from it emit nothing. Emitted in every room with chat, saving or not.
	 */
	CHAT_MESSAGE_RECEIVED = 'chatMessageReceived',
	/**
	 * Event emitted to a participant holding `chatRead` each time the reactions of a message their chat
	 * shows change, their own changes included. Reactions loaded with the history emit nothing. Emitted in
	 * every room with chat, saving or not.
	 */
	CHAT_MESSAGE_REACTIONS_CHANGED = 'chatMessageReactionsChanged',
	/**
	 * Event emitted to a participant holding `chatRead` each time a message their chat shows is edited, their
	 * own edits included. Edits loaded with the history emit nothing. Emitted in every room with chat, saving
	 * or not.
	 */
	CHAT_MESSAGE_UPDATED = 'chatMessageUpdated',
	/**
	 * Event emitted to a participant holding `chatRead` each time a message their chat shows is deleted, their
	 * own deletions included. Deletions loaded with the history emit nothing. Emitted in every room with chat,
	 * saving or not.
	 */
	CHAT_MESSAGE_DELETED = 'chatMessageDeleted',
	/**
	 * Event emitted when the participant asks to close OpenVidu Meet by dismissing the post-meeting,
	 * join, error or recording screen. The host application responds by removing the embedded
	 * element or routing the participant elsewhere; the meeting itself may still be running for the
	 * other participants.
	 */
	EMBEDDED_CLOSE_REQUESTED = 'embeddedCloseRequested',
	/**
	 * Event emitted when the local participant joins the meeting: once they are connected and the meeting shows,
	 * before their camera and microphone are sent to the other participants.
	 * @deprecated Renamed to `meetingJoined` ({@link EmbeddedEventName.MEETING_JOINED}). Removed in 3.12.0.
	 */
	JOINED = 'joined',
	/**
	 * Event emitted when the local participant leaves the meeting.
	 * @deprecated Renamed to `meetingLeft` ({@link EmbeddedEventName.MEETING_LEFT}). Removed in 3.12.0.
	 */
	LEFT = 'left',
	/**
	 * Event emitted when the participant asks to close OpenVidu Meet.
	 * @deprecated Renamed to `embeddedCloseRequested` ({@link EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED}). Removed in 3.12.0.
	 */
	CLOSED = 'closed'
}

/**
 * Type definitions for event payloads.
 * Each property corresponds to an event in {@link EmbeddedEventName}.
 *
 * A deprecated alias always carries the **same** payload as its canonical event, expressed as an
 * indexed access so the two can never drift apart.
 * @category Communication
 */
export interface EmbeddedEventPayloads {
	/**
	 * Payload for the {@link EmbeddedEventName.MEETING_JOINED} event.
	 */
	[EmbeddedEventName.MEETING_JOINED]: {
		roomId: string;
		participantIdentity: string;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.MEETING_LEFT} event.
	 */
	[EmbeddedEventName.MEETING_LEFT]: {
		roomId: string;
		participantIdentity: string;
		reason: LeftEventReason;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.PARTICIPANT_JOINED} event.
	 */
	[EmbeddedEventName.PARTICIPANT_JOINED]: {
		roomId: string;
		participant: MeetParticipantPayload;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.PARTICIPANT_LEFT} event.
	 * `participant.leaveReason` is why the participant left, the same value the `participantLeft`
	 * webhook carries. When they left and how long they stayed are on the webhook alone: each client
	 * would tell them by its own clock.
	 */
	[EmbeddedEventName.PARTICIPANT_LEFT]: {
		roomId: string;
		participant: Omit<MeetParticipantDeparturePayload, 'leaveDate' | 'durationSeconds'>;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.PARTICIPANT_ROLE_CHANGED} event.
	 * `participant` is the local participant with the role now in effect (see {@link MeetParticipantInfo}).
	 */
	[EmbeddedEventName.PARTICIPANT_ROLE_CHANGED]: {
		roomId: string;
		participant: MeetParticipantInfo;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.PARTICIPANT_HAND_CHANGED} event.
	 * `participant.handRaised` is the new hand state (see {@link MeetParticipantInfo}). `origin` says
	 * who lowered the hand, the participant or a moderator; a raise always originates from the
	 * participant.
	 */
	[EmbeddedEventName.PARTICIPANT_HAND_CHANGED]: {
		roomId: string;
		participant: MeetParticipantInfo;
		origin: MeetEventOrigin.PARTICIPANT | MeetEventOrigin.MODERATOR;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.WAITING_PARTICIPANT_KNOCKED} event: the participant who asks to join.
	 */
	[EmbeddedEventName.WAITING_PARTICIPANT_KNOCKED]: {
		roomId: string;
		participant: MeetWaitingParticipant;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.WAITING_PARTICIPANT_LIST_UPDATED} event: the participants waiting, in no
	 * particular order.
	 */
	[EmbeddedEventName.WAITING_PARTICIPANT_LIST_UPDATED]: {
		roomId: string;
		participants: MeetWaitingParticipant[];
	};
	/**
	 * Payload for the {@link EmbeddedEventName.WAITING_PARTICIPANT_STATUS_CHANGED} event: the participant who waits, the
	 * new `status`, who caused it (`origin`, absent for `waiting` and when the waiting participant's meeting could not
	 * learn it) and, where those do not tell, the `reason`.
	 */
	[EmbeddedEventName.WAITING_PARTICIPANT_STATUS_CHANGED]: {
		roomId: string;
		participant: MeetWaitingParticipant;
		status: MeetWaitingParticipantStatus;
		origin?: MeetEventOrigin;
		reason?: MeetWaitingParticipantReason;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.PARTICIPANT_REACTION_SENT} event.
	 * `participant` is who sent the reaction, as they are at that moment (see {@link MeetParticipantInfo}),
	 * and `reaction` one of the reactions in {@link MeetReaction}.
	 */
	[EmbeddedEventName.PARTICIPANT_REACTION_SENT]: {
		roomId: string;
		participant: MeetParticipantInfo;
		reaction: MeetReaction;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED} event.
	 * `origin` says who caused the change (see {@link MeetEventOrigin}).
	 */
	[EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED]: {
		active: boolean;
		origin: MeetEventOrigin;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED} event.
	 * `origin` says who caused the change (see {@link MeetEventOrigin}).
	 */
	[EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED]: {
		active: boolean;
		origin: MeetEventOrigin;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED} event.
	 * `origin` says who caused the change (see {@link MeetEventOrigin}).
	 */
	[EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED]: {
		active: boolean;
		origin: MeetEventOrigin;
	};
	/**
	 * Payload for the {@link EmbeddedEventName.RECORDING_STARTED} event: the recording as it starts.
	 */
	[EmbeddedEventName.RECORDING_STARTED]: MeetRecordingInfo;
	/**
	 * Payload for the {@link EmbeddedEventName.RECORDING_UPDATED} event: the recording after the change.
	 */
	[EmbeddedEventName.RECORDING_UPDATED]: MeetRecordingInfo;
	/**
	 * Payload for the {@link EmbeddedEventName.RECORDING_ENDED} event: the recording in its final
	 * state, with its end date, duration and error if it failed.
	 */
	[EmbeddedEventName.RECORDING_ENDED]: MeetRecordingInfo;
	/**
	 * Payload for the {@link EmbeddedEventName.BROADCAST_STARTED} event: the broadcast as it starts.
	 */
	[EmbeddedEventName.BROADCAST_STARTED]: MeetBroadcastInfo;
	/**
	 * Payload for the {@link EmbeddedEventName.BROADCAST_UPDATED} event: the broadcast after the change.
	 */
	[EmbeddedEventName.BROADCAST_UPDATED]: MeetBroadcastInfo;
	/**
	 * Payload for the {@link EmbeddedEventName.BROADCAST_ENDED} event: the broadcast in its final
	 * state, with its end date, duration and error if it failed.
	 */
	[EmbeddedEventName.BROADCAST_ENDED]: MeetBroadcastInfo;
	/**
	 * Payload for the {@link EmbeddedEventName.CHAT_MESSAGE_RECEIVED} event: the message (see
	 * {@link MeetChatMessage}), with `sendDate` the time the browser received it.
	 */
	[EmbeddedEventName.CHAT_MESSAGE_RECEIVED]: MeetChatMessage;
	/**
	 * Payload for the {@link EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED} event: the message's room,
	 * meeting and id, and all its reactions after the change (see
	 * {@link MeetChatMessageReactionsChangedPayload}).
	 */
	[EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED]: MeetChatMessageReactionsChangedPayload;
	/**
	 * Payload for the {@link EmbeddedEventName.CHAT_MESSAGE_UPDATED} event: the edited message (see
	 * {@link MeetChatMessage}), with its new `text` and `editDate` the time the browser applied the edit.
	 */
	[EmbeddedEventName.CHAT_MESSAGE_UPDATED]: MeetChatMessage;
	/**
	 * Payload for the {@link EmbeddedEventName.CHAT_MESSAGE_DELETED} event: the deleted message (see
	 * {@link MeetChatMessage}), with `text` `""`, `deletedBy` and `deleteDate` the time the browser applied it.
	 */
	[EmbeddedEventName.CHAT_MESSAGE_DELETED]: MeetChatMessage;
	/**
	 * Payload for the {@link EmbeddedEventName.JOINED} event.
	 * @deprecated Use {@link EmbeddedEventName.MEETING_JOINED}. Removed in 3.12.0.
	 */
	[EmbeddedEventName.JOINED]: EmbeddedEventPayloads[EmbeddedEventName.MEETING_JOINED];
	/**
	 * Payload for the {@link EmbeddedEventName.LEFT} event.
	 * @deprecated Use {@link EmbeddedEventName.MEETING_LEFT}. Removed in 3.12.0.
	 */
	[EmbeddedEventName.LEFT]: EmbeddedEventPayloads[EmbeddedEventName.MEETING_LEFT];
}

/**
 * Maps every deprecated event alias to the canonical event it mirrors. The embedding shells derive
 * the parallel dispatch from this map instead of hardcoding pairs.
 *
 * @deprecated This map, {@link EmbeddedDeprecatedEventName} and {@link deprecatedEmbeddedEventAliasOf}
 * only exist to support the 3.8.0 aliases below and are removed together with them in **3.12.0**.
 * @category Communication
 */
export const EMBEDDED_EVENT_ALIASES = {
	[EmbeddedEventName.JOINED]: EmbeddedEventName.MEETING_JOINED,
	[EmbeddedEventName.LEFT]: EmbeddedEventName.MEETING_LEFT,
	[EmbeddedEventName.CLOSED]: EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED
} as const satisfies Readonly<Partial<Record<EmbeddedEventName, EmbeddedEventName>>>;

/**
 * A deprecated event name that aliases a canonical one.
 * @deprecated Removed in 3.12.0, together with {@link EMBEDDED_EVENT_ALIASES}.
 * @category Type Helpers
 */
export type EmbeddedDeprecatedEventName = keyof typeof EMBEDDED_EVENT_ALIASES;

/**
 * The deprecated alias of a canonical event name, or `undefined` when it has none.
 * @deprecated Once the 3.8.0 aliases are removed in 3.12.0 no canonical event has an alias, so this
 * always returns `undefined` and is removed along with them.
 * @category Type Helpers
 */
export function deprecatedEmbeddedEventAliasOf(event: EmbeddedEventName): EmbeddedDeprecatedEventName | undefined {
	const entry = Object.entries(EMBEDDED_EVENT_ALIASES).find(([, canonical]) => canonical === event);
	return entry?.[0] as EmbeddedDeprecatedEventName | undefined;
}

/**
 * Gets the type-safe payload for a specific event.
 * This type allows TypeScript to infer the correct payload type based on the event.
 * @category Type Helpers
 * @private
 */
export type EmbeddedEventPayloadFor<T extends EmbeddedEventName> = T extends keyof EmbeddedEventPayloads
	? EmbeddedEventPayloads[T]
	: never;

/**
 * Event message emitted when the local participant joins the meeting: the event name plus its payload,
 * derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedMeetingJoinedEvent {
	event: EmbeddedEventName.MEETING_JOINED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.MEETING_JOINED>;
}

/**
 * Event message emitted when the local participant leaves the meeting: the event name plus its payload,
 * derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedMeetingLeftEvent {
	event: EmbeddedEventName.MEETING_LEFT;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.MEETING_LEFT>;
}

/**
 * Event message emitted when a remote participant joins the meeting: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantJoinedEvent {
	event: EmbeddedEventName.PARTICIPANT_JOINED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_JOINED>;
}

/**
 * Event message emitted when a remote participant leaves the meeting: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantLeftEvent {
	event: EmbeddedEventName.PARTICIPANT_LEFT;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_LEFT>;
}

/**
 * Event message emitted to the local participant when their role changes: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantRoleChangedEvent {
	event: EmbeddedEventName.PARTICIPANT_ROLE_CHANGED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_ROLE_CHANGED>;
}

/**
 * Event message emitted when a participant's hand is raised or lowered: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantHandChangedEvent {
	event: EmbeddedEventName.PARTICIPANT_HAND_CHANGED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_HAND_CHANGED>;
}

/**
 * Event message emitted when a participant asks to join: the event name plus its payload, derived
 * from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedWaitingParticipantKnockedEvent {
	event: EmbeddedEventName.WAITING_PARTICIPANT_KNOCKED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.WAITING_PARTICIPANT_KNOCKED>;
}

/**
 * Event message emitted when the list of waiting participants changes: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedWaitingParticipantListUpdatedEvent {
	event: EmbeddedEventName.WAITING_PARTICIPANT_LIST_UPDATED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.WAITING_PARTICIPANT_LIST_UPDATED>;
}

/**
 * Event message emitted when the wait of the local participant changes: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedWaitingParticipantStatusChangedEvent {
	event: EmbeddedEventName.WAITING_PARTICIPANT_STATUS_CHANGED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.WAITING_PARTICIPANT_STATUS_CHANGED>;
}

/**
 * Event message emitted when a participant sends a reaction: the event name plus its payload,
 * derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantReactionSentEvent {
	event: EmbeddedEventName.PARTICIPANT_REACTION_SENT;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.PARTICIPANT_REACTION_SENT>;
}

/**
 * Event message emitted to the local participant when their microphone state changes: the event
 * name plus its payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedMediaAudioStatusChangedEvent {
	event: EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED>;
}

/**
 * Event message emitted to the local participant when their camera state changes: the event name
 * plus its payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedMediaVideoStatusChangedEvent {
	event: EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED>;
}

/**
 * Event message emitted to the local participant when their screen share state changes: the event
 * name plus its payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedMediaScreenShareStatusChangedEvent {
	event: EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED>;
}

/**
 * Event message emitted when a recording of the meeting starts: the event name plus its payload,
 * derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedRecordingStartedEvent {
	event: EmbeddedEventName.RECORDING_STARTED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.RECORDING_STARTED>;
}

/**
 * Event message emitted when a recording in progress changes: the event name plus its payload,
 * derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedRecordingUpdatedEvent {
	event: EmbeddedEventName.RECORDING_UPDATED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.RECORDING_UPDATED>;
}

/**
 * Event message emitted when a recording of the meeting ends: the event name plus its payload,
 * derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedRecordingEndedEvent {
	event: EmbeddedEventName.RECORDING_ENDED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.RECORDING_ENDED>;
}

/**
 * Event message emitted when a live broadcast of the meeting starts: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedBroadcastStartedEvent {
	event: EmbeddedEventName.BROADCAST_STARTED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.BROADCAST_STARTED>;
}

/**
 * Event message emitted when a running broadcast changes: the event name plus its payload, derived
 * from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedBroadcastUpdatedEvent {
	event: EmbeddedEventName.BROADCAST_UPDATED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.BROADCAST_UPDATED>;
}

/**
 * Event message emitted when the live broadcast of the meeting ends: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedBroadcastEndedEvent {
	event: EmbeddedEventName.BROADCAST_ENDED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.BROADCAST_ENDED>;
}

/**
 * Event message emitted when the local participant receives a chat message: the event name plus its
 * payload, derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatMessageReceivedEvent {
	event: EmbeddedEventName.CHAT_MESSAGE_RECEIVED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.CHAT_MESSAGE_RECEIVED>;
}

/**
 * Event message emitted when the reactions of a chat message change: the event name plus its payload,
 * derived from {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatMessageReactionsChangedEvent {
	event: EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED>;
}

/**
 * Event message emitted when a chat message is edited: the event name plus its payload, derived from
 * {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatMessageUpdatedEvent {
	event: EmbeddedEventName.CHAT_MESSAGE_UPDATED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.CHAT_MESSAGE_UPDATED>;
}

/**
 * Event message emitted when a chat message is deleted: the event name plus its payload, derived from
 * {@link EmbeddedEventPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatMessageDeletedEvent {
	event: EmbeddedEventName.CHAT_MESSAGE_DELETED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.CHAT_MESSAGE_DELETED>;
}

/**
 * Event message emitted when the participant asks to close OpenVidu Meet (no payload).
 * @category Communication
 */
export interface EmbeddedCloseRequestedEvent {
	event: EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED;
}

/**
 * Event message emitted when the local participant joins the meeting.
 * @category Communication
 * @deprecated Use {@link EmbeddedMeetingJoinedEvent}. Removed in 3.12.0.
 */
export interface EmbeddedJoinedEvent {
	event: EmbeddedEventName.JOINED;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.JOINED>;
}

/**
 * Event message emitted when the local participant leaves the meeting.
 * @category Communication
 * @deprecated Use {@link EmbeddedMeetingLeftEvent}. Removed in 3.12.0.
 */
export interface EmbeddedLeftEvent {
	event: EmbeddedEventName.LEFT;
	payload: EmbeddedEventPayloadFor<EmbeddedEventName.LEFT>;
}

/**
 * Event message emitted when the participant asks to close OpenVidu Meet (no payload).
 * @category Communication
 * @deprecated Use {@link EmbeddedCloseRequestedEvent}. Removed in 3.12.0.
 */
export interface EmbeddedClosedEvent {
	event: EmbeddedEventName.CLOSED;
}

/**
 * Discriminated union of every event message the embedded app emits; narrow on `event`. It is drained
 * from the app's event queue and either re-emitted as a DOM `CustomEvent` (webcomponent) or posted
 * verbatim over `postMessage` (iframe integration). The queue itself only ever carries canonical
 * events; the deprecated members exist because the shells also dispatch the alias.
 * @category Communication
 */
export type EmbeddedEvent =
	| EmbeddedMeetingJoinedEvent
	| EmbeddedMeetingLeftEvent
	| EmbeddedParticipantJoinedEvent
	| EmbeddedParticipantLeftEvent
	| EmbeddedParticipantRoleChangedEvent
	| EmbeddedWaitingParticipantKnockedEvent
	| EmbeddedWaitingParticipantListUpdatedEvent
	| EmbeddedWaitingParticipantStatusChangedEvent
	| EmbeddedParticipantHandChangedEvent
	| EmbeddedParticipantReactionSentEvent
	| EmbeddedMediaAudioStatusChangedEvent
	| EmbeddedMediaVideoStatusChangedEvent
	| EmbeddedMediaScreenShareStatusChangedEvent
	| EmbeddedRecordingStartedEvent
	| EmbeddedRecordingUpdatedEvent
	| EmbeddedRecordingEndedEvent
	| EmbeddedBroadcastStartedEvent
	| EmbeddedBroadcastUpdatedEvent
	| EmbeddedBroadcastEndedEvent
	| EmbeddedChatMessageReceivedEvent
	| EmbeddedChatMessageReactionsChangedEvent
	| EmbeddedChatMessageUpdatedEvent
	| EmbeddedChatMessageDeletedEvent
	| EmbeddedCloseRequestedEvent
	| EmbeddedJoinedEvent
	| EmbeddedLeftEvent
	| EmbeddedClosedEvent;
