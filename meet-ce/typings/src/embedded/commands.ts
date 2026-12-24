import { MeetChatChannel } from '../database/chat-message.entity.js';
import { MeetReaction } from '../reaction.js';
import { MeetBroadcastStartOptions, MeetBroadcastStopOptions } from '../request/broadcast-request.js';
import { MeetParticipantMuteOptions, MeetWaitingParticipantDecisionOptions } from '../request/meeting-request.js';
import { MeetParticipantModerationAction } from '../request/room-member-request.js';

/**
 * All available commands that can be sent to the embedded OpenVidu Meet application.
 *
 * Canonical names follow the `moduleAction` scheme (module first, then an imperative verb), so a
 * module's commands sort and autocomplete together. The former action-first names are kept as
 * `@deprecated` aliases that forward to the canonical command, and are removed in **3.12.0**.
 * They are listed and marked deprecated in the generated documentation so a host still calling one
 * can find it in the reference.
 */
export enum EmbeddedCommandName {
	/**
	 * Disconnects the local participant from the current meeting, or takes them out of the waiting
	 * room while they wait to be admitted. In a meeting that saves its chat, it first waits up to 5
	 * seconds for the participant's messages still being saved, not for one
	 * whose files are still uploading.
	 */
	MEETING_LEAVE = 'meetingLeave',
	/**
	 * Ends the current meeting for all participants. In a meeting that saves its chat, it first waits
	 * up to 5 seconds for the participant's messages still being saved, not for one
	 * whose files are still uploading.
	 * @permission meetingEnd
	 */
	MEETING_END = 'meetingEnd',
	/**
	 * Kicks a participant from the meeting.
	 * @permission participantKick
	 */
	PARTICIPANT_KICK = 'participantKick',
	/**
	 * Turns off a participant's microphone, camera or screen share. The participant may turn the
	 * device back on.
	 * @permission participantMute
	 */
	PARTICIPANT_MUTE = 'participantMute',
	/**
	 * Turns off the microphone, camera or screen share of every participant except the moderators and
	 * the caller. Each participant may turn their devices back on.
	 * @permission participantMute
	 */
	PARTICIPANT_MUTE_ALL = 'participantMuteAll',
	/**
	 * Promotes a participant to moderator (`upgrade`) or returns a promoted one to their original role
	 * (`downgrade`). The participant is told through the `participantRoleChanged` event.
	 * @permission participantPromote
	 */
	PARTICIPANT_UPDATE_ROLE = 'participantUpdateRole',
	/**
	 * Raises the local participant's hand. Every participant is notified through the
	 * `participantHandChanged` event. Rejected while the room's `raiseHand.enabled` config is `false`.
	 */
	PARTICIPANT_RAISE_HAND = 'participantRaiseHand',
	/**
	 * Lowers the local participant's hand, or another participant's when `participantIdentity` is
	 * given. Only lowering someone else's hand needs the permission.
	 * @permission participantLowerHand
	 */
	PARTICIPANT_LOWER_HAND = 'participantLowerHand',
	/**
	 * Lowers every raised hand in the meeting.
	 * @permission participantLowerHand
	 */
	PARTICIPANT_LOWER_ALL_HANDS = 'participantLowerAllHands',
	/**
	 * Admits the waiting participant `participantIdentity`, if a place is free.
	 * @permission waitingParticipantAdmin
	 */
	WAITING_PARTICIPANT_ADMIT = 'waitingParticipantAdmit',
	/**
	 * Admits everyone waiting, or nobody when they outnumber the free places.
	 * @permission waitingParticipantAdmin
	 */
	WAITING_PARTICIPANT_ADMIT_ALL = 'waitingParticipantAdmitAll',
	/**
	 * Rejects the waiting participant `participantIdentity`, who may ask to join again.
	 * @permission waitingParticipantAdmin
	 */
	WAITING_PARTICIPANT_REJECT = 'waitingParticipantReject',
	/**
	 * Rejects everyone the meeting shows waiting. Those who stopped waiting meanwhile are not an error.
	 * @permission waitingParticipantAdmin
	 */
	WAITING_PARTICIPANT_REJECT_ALL = 'waitingParticipantRejectAll',
	/**
	 * Sends a reaction from the local participant, which every participant sees for a few seconds and
	 * is notified of through the `participantReactionSent` event.
	 * @permission participantSendReaction
	 */
	PARTICIPANT_SEND_REACTION = 'participantSendReaction',
	/**
	 * Toggles the local participant's microphone, or sets it when `active` is provided.
	 * @permission mediaPublishAudio
	 * @prejoin Works from the prejoin screen onwards, before the meeting is joined, and on the waiting screen.
	 */
	MEDIA_TOGGLE_AUDIO = 'mediaToggleAudio',
	/**
	 * Toggles the local participant's camera, or sets it when `active` is provided.
	 * @permission mediaPublishVideo
	 * @prejoin Works from the prejoin screen onwards, before the meeting is joined, and on the waiting screen.
	 */
	MEDIA_TOGGLE_VIDEO = 'mediaToggleVideo',
	/**
	 * Toggles the local participant's screen share, or sets it when `active` is provided.
	 * @permission mediaShareScreen
	 */
	MEDIA_TOGGLE_SCREEN_SHARE = 'mediaToggleScreenShare',
	/**
	 * Starts recording the meeting. Its progress is reported by the `recordingStarted`,
	 * `recordingUpdated` and `recordingEnded` events.
	 * @permission recordingControl
	 */
	RECORDING_START = 'recordingStart',
	/**
	 * Stops the recording in progress.
	 * @permission recordingControl
	 */
	RECORDING_STOP = 'recordingStop',
	/**
	 * Starts a live broadcast of the meeting to each of the given destinations, one broadcast per
	 * destination: the room destinations named by `destinationIds`, or, when it is omitted, each
	 * room destination not being streamed to yet, plus the `destinations` given by name and URL for
	 * this meeting only, which also need `broadcastEdit`. The room must have live
	 * broadcast enabled.
	 * @permission broadcastControl
	 */
	BROADCAST_START = 'broadcastStart',
	/**
	 * Stops the live broadcast of the meeting named by `broadcastId`.
	 * @permission broadcastControl
	 */
	BROADCAST_STOP = 'broadcastStop',
	/**
	 * Stops the live broadcasts of the current meeting that are running when it is called.
	 * @permission broadcastControl
	 */
	BROADCAST_STOP_ALL = 'broadcastStopAll',
	/**
	 * Sends a chat message as the local participant, with its text, its files or both, to the chat `channel`
	 * names, the one of the whole meeting by default or the one of its moderators, as a reply to the message
	 * `replyTo` names when it is given, and resolves with the sent message as `data`, its `files` included, once
	 * every file has uploaded, however long that takes. Whom its text mentions is notified. Fails with
	 * `invalid_parameters` when it has neither a text that is not blank nor files, when the text is longer than 500
	 * characters, as written or once its mentions are written as names, when it mentions over 50 participants, when
	 * `channel` is neither chat, when `replyTo` names a system message, a deleted one or one of the other chat, when
	 * it carries more than 10 files, or a file that is not a `File`, is empty, is over the deployment's size limit
	 * (`MEET_FILE_MAX_SIZE_MB`) or of a type Meet does not accept, all before anything uploads, or when the server finds a file's content does not
	 * match its type; with `not_found` when `replyTo` names no message the chat shows; with `not_available` when
	 * the room's chat is disabled or, for files, its files are; with `permission_denied` when the participant does
	 * not also hold `chatRead`, for `moderators` is not a moderator, or for files does not hold `fileShare`; with
	 * `failed` when the participant already has 10 files uploaded and not sent, the storage or the media server is
	 * unavailable or the connection is lost. When it fails, nothing is sent and the files it uploaded are
	 * discarded.
	 * @permission chatWrite
	 */
	CHAT_SEND_MESSAGE = 'chatSendMessage',
	/**
	 * Adds the local participant's reaction to a message the chat shows, as if they used it. A reaction already
	 * there changes nothing and succeeds. Fails with `not_found` for a message the chat does not show; with
	 * `invalid_parameters` for a system or a deleted message or a value that is not one of the meeting's reactions;
	 * with `not_available` when the room's chat is disabled; with `permission_denied` when the participant does not
	 * also hold `chatRead`.
	 * @permission chatWrite
	 */
	CHAT_ADD_REACTION = 'chatAddReaction',
	/**
	 * Removes the local participant's reaction from a message the chat shows, as if they used it. A reaction that is
	 * not there changes nothing and succeeds. Fails as {@link EmbeddedCommandName.CHAT_ADD_REACTION} does.
	 * @permission chatWrite
	 */
	CHAT_REMOVE_REACTION = 'chatRemoveReaction',
	/**
	 * Replaces the text of one of the local participant's own messages the chat shows, as if they edited it:
	 * one sent with their current identity (a user's or identified guest's of any meeting, an anonymous
	 * participant's only from their current join). The message mentions whom the new text mentions and keeps each
	 * earlier mention whose `@` and name the new text still holds. An edit notifies nobody, and an unchanged text
	 * changes nothing and succeeds. Fails with `not_found` for a message the chat does not show; with
	 * `permission_denied` for another participant's message or when the participant does not also hold `chatRead`;
	 * with `invalid_parameters` for a system or a deleted message, a blank text or one longer than 500 characters,
	 * as written or once its mentions are written as names, or one that mentions over 50 participants; with
	 * `not_available` when the room's chat is disabled.
	 * @permission chatWrite
	 */
	CHAT_EDIT_MESSAGE = 'chatEditMessage',
	/**
	 * Deletes, without asking, a message the chat shows, as if the local participant deleted it: one of their
	 * own sent with their current identity, or another participant's when they also hold `chatAdmin`. A
	 * message already deleted changes nothing and succeeds. Fails with `not_found` for a message the chat does not
	 * show; with `invalid_parameters` for a system message; with `permission_denied` for another participant's
	 * message without `chatAdmin` or when the participant does not also hold `chatRead`; with `not_available` when
	 * the room's chat is disabled.
	 * @permission chatWrite
	 */
	CHAT_DELETE_MESSAGE = 'chatDeleteMessage',
	/**
	 * Ends the current meeting for all participants. In a meeting that saves its chat, it first waits
	 * up to 5 seconds for the participant's messages still being saved, not for one
	 * whose files are still uploading.
	 * @permission meetingEnd
	 * @deprecated Renamed to `meetingEnd` ({@link EmbeddedCommandName.MEETING_END}). Removed in 3.12.0.
	 */
	END_MEETING = 'endMeeting',
	/**
	 * Disconnects the local participant from the current meeting, or takes them out of the waiting
	 * room while they wait to be admitted. In a meeting that saves its chat, it first waits up to 5
	 * seconds for the participant's messages still being saved, not for one
	 * whose files are still uploading.
	 * @deprecated Renamed to `meetingLeave` ({@link EmbeddedCommandName.MEETING_LEAVE}). Removed in 3.12.0.
	 */
	LEAVE_ROOM = 'leaveRoom',
	/**
	 * Kicks a participant from the meeting.
	 * @permission participantKick
	 * @deprecated Renamed to `participantKick` ({@link EmbeddedCommandName.PARTICIPANT_KICK}). Removed in 3.12.0.
	 */
	KICK_PARTICIPANT = 'kickParticipant'
}

/**
 * Code of a command that the `<openvidu-meet>` element rejected or that failed, in {@link EmbeddedCommandResult}.
 * The list can grow; a host should treat an unknown code as {@link EmbeddedCommandErrorCode.FAILED}.
 * @category Communication
 */
export enum EmbeddedCommandErrorCode {
	/** The local participant lacks the permission the command needs, or the server refused it for that reason. */
	PERMISSION_DENIED = 'permission_denied',
	/**
	 * The command cannot run now: Meet has not started, the meeting phase does not allow it, or the room has
	 * the feature it acts on switched off.
	 */
	NOT_AVAILABLE = 'not_available',
	/** A parameter is missing, malformed or outside its type, or names something the command cannot act on. */
	INVALID_PARAMETERS = 'invalid_parameters',
	/** What the command names does not exist, or there is nothing for it to act on. */
	NOT_FOUND = 'not_found',
	/** The server or the action failed. */
	FAILED = 'failed'
}

/**
 * What a method of the `<openvidu-meet>` element resolves with once its command is done in the browser (sent to
 * the media server, or answered by the server); it never waits for anything to be stored. The promise always
 * resolves and never rejects. `data` is present only where the command says so, such as the sent message of
 * {@link EmbeddedCommandName.CHAT_SEND_MESSAGE}; `error.message` is a text for developers, with no compatibility
 * promise. Commands posted to an iframe get no reply.
 * @category Communication
 */
export type EmbeddedCommandResult<T = void> =
	{ success: true; data?: T } | { success: false; error: { code: EmbeddedCommandErrorCode; message: string } };

/**
 * Type definitions for command payloads.
 * Each property corresponds to a command in {@link EmbeddedCommandName}.
 *
 * A deprecated alias always carries the **same** payload as its canonical command, expressed as an
 * indexed access so the two can never drift apart.
 * @category Communication
 */
export interface EmbeddedCommandPayloads {
	/**
	 * Payload for the {@link EmbeddedCommandName.MEETING_LEAVE} command.
	 */
	[EmbeddedCommandName.MEETING_LEAVE]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.MEETING_END} command.
	 */
	[EmbeddedCommandName.MEETING_END]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.PARTICIPANT_KICK} command.
	 */
	[EmbeddedCommandName.PARTICIPANT_KICK]: {
		participantIdentity: string;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.PARTICIPANT_MUTE} command.
	 */
	[EmbeddedCommandName.PARTICIPANT_MUTE]: {
		participantIdentity: string;
		media: MeetParticipantMuteOptions;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.PARTICIPANT_MUTE_ALL} command.
	 */
	[EmbeddedCommandName.PARTICIPANT_MUTE_ALL]: {
		media: MeetParticipantMuteOptions;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE} command.
	 * `action` is the change to apply (see {@link MeetParticipantModerationAction}).
	 */
	[EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE]: {
		participantIdentity: string;
		action: MeetParticipantModerationAction;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.PARTICIPANT_RAISE_HAND} command.
	 */
	[EmbeddedCommandName.PARTICIPANT_RAISE_HAND]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.PARTICIPANT_LOWER_HAND} command.
	 * When `participantIdentity` is omitted, the local participant's own hand is lowered.
	 */
	[EmbeddedCommandName.PARTICIPANT_LOWER_HAND]: {
		participantIdentity?: string;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS} command.
	 */
	[EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT} command. See
	 * {@link MeetWaitingParticipantDecisionOptions}.
	 */
	[EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT]: MeetWaitingParticipantDecisionOptions;
	/**
	 * Payload for the {@link EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL} command.
	 */
	[EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.WAITING_PARTICIPANT_REJECT} command. See
	 * {@link MeetWaitingParticipantDecisionOptions}.
	 */
	[EmbeddedCommandName.WAITING_PARTICIPANT_REJECT]: MeetWaitingParticipantDecisionOptions;
	/**
	 * Payload for the {@link EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL} command.
	 */
	[EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.PARTICIPANT_SEND_REACTION} command.
	 * `reaction` is one of the reactions in {@link MeetReaction}.
	 */
	[EmbeddedCommandName.PARTICIPANT_SEND_REACTION]: {
		reaction: MeetReaction;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.MEDIA_TOGGLE_AUDIO} command.
	 * When `active` is omitted, the microphone state is toggled.
	 */
	[EmbeddedCommandName.MEDIA_TOGGLE_AUDIO]: {
		active?: boolean;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.MEDIA_TOGGLE_VIDEO} command.
	 * When `active` is omitted, the camera state is toggled.
	 */
	[EmbeddedCommandName.MEDIA_TOGGLE_VIDEO]: {
		active?: boolean;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE} command.
	 * When `active` is omitted, the screen share state is toggled.
	 */
	[EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE]: {
		active?: boolean;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.RECORDING_START} command.
	 */
	[EmbeddedCommandName.RECORDING_START]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.RECORDING_STOP} command.
	 */
	[EmbeddedCommandName.RECORDING_STOP]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.BROADCAST_START} command. When `destinationIds` is
	 * omitted, every room destination not streamed to yet. See {@link MeetBroadcastStartOptions}.
	 */
	[EmbeddedCommandName.BROADCAST_START]: MeetBroadcastStartOptions;
	/**
	 * Payload for the {@link EmbeddedCommandName.BROADCAST_STOP} command. See {@link MeetBroadcastStopOptions}.
	 */
	[EmbeddedCommandName.BROADCAST_STOP]: MeetBroadcastStopOptions;
	/**
	 * Payload for the {@link EmbeddedCommandName.BROADCAST_STOP_ALL} command.
	 */
	[EmbeddedCommandName.BROADCAST_STOP_ALL]: void;
	/**
	 * Payload for the {@link EmbeddedCommandName.CHAT_SEND_MESSAGE} command: the message to send, whose
	 * `text` is trimmed and holds at most 500 characters, and at least 1 when there are no `files`; the `channel`
	 * to send it to, `all` by default or `moderators`, the chat of the moderators of the meeting; to send it as a
	 * reply, `replyTo` with the `messageId` of a message that chat shows (as the `chatMessageReceived` event gives
	 * it); `files`, up to 10 `File` objects sent in the message in that order (an iframe host posts them in
	 * `payload.files`). A message needs a `text` or a file. The text and the files attached in the participant's
	 * chat input stay as they are.
	 *
	 * The text mentions a participant by an `@` with no letter, digit or `_` right before it, followed by their
	 * `participantIdentity` (as the `participantJoined` event gives it), which Meet writes as `@` and their name: the
	 * identity is the longest run of lowercase letters, digits, `_` and `-` after the `@`, and it mentions only another
	 * participant in the meeting who reads that chat. `@all` mentions everyone who reads it. Any other `@` stays as
	 * written and mentions nobody.
	 */
	[EmbeddedCommandName.CHAT_SEND_MESSAGE]: {
		text?: string;
		channel?: MeetChatChannel;
		replyTo?: { messageId: string };
		files?: File[];
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.CHAT_ADD_REACTION} command: the `messageId` of the message (as the
	 * `chatMessageReceived` event gives it) and the reaction to add.
	 */
	[EmbeddedCommandName.CHAT_ADD_REACTION]: {
		messageId: string;
		reaction: MeetReaction;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.CHAT_REMOVE_REACTION} command: the `messageId` of the message (as
	 * the `chatMessageReceived` event gives it) and the reaction to remove.
	 */
	[EmbeddedCommandName.CHAT_REMOVE_REACTION]: {
		messageId: string;
		reaction: MeetReaction;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.CHAT_EDIT_MESSAGE} command: the `messageId` of the message
	 * (as the `chatMessageReceived` event gives it) and its new `text`, trimmed, of 1 to 500 characters, which
	 * mentions as the text of {@link EmbeddedCommandName.CHAT_SEND_MESSAGE} does.
	 */
	[EmbeddedCommandName.CHAT_EDIT_MESSAGE]: {
		messageId: string;
		text: string;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.CHAT_DELETE_MESSAGE} command: the `messageId` of the message
	 * (as the `chatMessageReceived` event gives it).
	 */
	[EmbeddedCommandName.CHAT_DELETE_MESSAGE]: {
		messageId: string;
	};
	/**
	 * Payload for the {@link EmbeddedCommandName.END_MEETING} command.
	 * @deprecated Use {@link EmbeddedCommandName.MEETING_END}. Removed in 3.12.0.
	 */
	[EmbeddedCommandName.END_MEETING]: EmbeddedCommandPayloads[EmbeddedCommandName.MEETING_END];
	/**
	 * Payload for the {@link EmbeddedCommandName.LEAVE_ROOM} command.
	 * @deprecated Use {@link EmbeddedCommandName.MEETING_LEAVE}. Removed in 3.12.0.
	 */
	[EmbeddedCommandName.LEAVE_ROOM]: EmbeddedCommandPayloads[EmbeddedCommandName.MEETING_LEAVE];
	/**
	 * Payload for the {@link EmbeddedCommandName.KICK_PARTICIPANT} command.
	 * @deprecated Use {@link EmbeddedCommandName.PARTICIPANT_KICK}. Removed in 3.12.0.
	 */
	[EmbeddedCommandName.KICK_PARTICIPANT]: EmbeddedCommandPayloads[EmbeddedCommandName.PARTICIPANT_KICK];
}

/**
 * Maps every deprecated command alias to the canonical command it forwards to. Consumers that must
 * accept both spellings (the iframe bridge, the webcomponent shell) derive their handling from this
 * map instead of hardcoding pairs.
 *
 * @deprecated This map, {@link EmbeddedDeprecatedCommandName} and {@link resolveEmbeddedCommandName}
 * only exist to support the 3.8.0 aliases below and are removed together with them in **3.12.0**.
 * @category Communication
 */
export const EMBEDDED_COMMAND_ALIASES = {
	[EmbeddedCommandName.END_MEETING]: EmbeddedCommandName.MEETING_END,
	[EmbeddedCommandName.LEAVE_ROOM]: EmbeddedCommandName.MEETING_LEAVE,
	[EmbeddedCommandName.KICK_PARTICIPANT]: EmbeddedCommandName.PARTICIPANT_KICK
} as const satisfies Readonly<Partial<Record<EmbeddedCommandName, EmbeddedCommandName>>>;

/**
 * A deprecated command name that aliases a canonical one.
 * @deprecated Removed in 3.12.0, together with {@link EMBEDDED_COMMAND_ALIASES}.
 * @category Type Helpers
 */
export type EmbeddedDeprecatedCommandName = keyof typeof EMBEDDED_COMMAND_ALIASES;

/**
 * Resolves a command name to its canonical form, leaving canonical names untouched.
 * @deprecated Once the 3.8.0 aliases are removed in 3.12.0 every command is already canonical, so
 * this becomes a no-op identity function and is removed along with them.
 * @category Type Helpers
 */
export function resolveEmbeddedCommandName(command: EmbeddedCommandName): EmbeddedCommandName {
	return EMBEDDED_COMMAND_ALIASES[command as EmbeddedDeprecatedCommandName] ?? command;
}

/**
 * Gets the type-safe payload for a specific command.
 * This type allows TypeScript to infer the correct payload type based on the command.
 * @category Type Helpers
 * @private
 */
export type EmbeddedCommandPayloadFor<T extends EmbeddedCommandName> = T extends keyof EmbeddedCommandPayloads
	? EmbeddedCommandPayloads[T]
	: never;

/**
 * Command message for {@link EmbeddedCommandName.MEETING_LEAVE} (no payload).
 * @category Communication
 */
export interface EmbeddedMeetingLeaveCommand {
	command: EmbeddedCommandName.MEETING_LEAVE;
}

/**
 * Command message for {@link EmbeddedCommandName.MEETING_END} (no payload).
 * @category Communication
 */
export interface EmbeddedMeetingEndCommand {
	command: EmbeddedCommandName.MEETING_END;
}

/**
 * Command message for {@link EmbeddedCommandName.PARTICIPANT_KICK}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantKickCommand {
	command: EmbeddedCommandName.PARTICIPANT_KICK;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.PARTICIPANT_KICK>;
}

/**
 * Command message for {@link EmbeddedCommandName.PARTICIPANT_MUTE}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantMuteCommand {
	command: EmbeddedCommandName.PARTICIPANT_MUTE;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.PARTICIPANT_MUTE>;
}

/**
 * Command message for {@link EmbeddedCommandName.PARTICIPANT_MUTE_ALL}: the command name plus its
 * payload, derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantMuteAllCommand {
	command: EmbeddedCommandName.PARTICIPANT_MUTE_ALL;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.PARTICIPANT_MUTE_ALL>;
}

/**
 * Command message for {@link EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE}: the command name plus its
 * payload, derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantUpdateRoleCommand {
	command: EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE>;
}

/**
 * Command message for {@link EmbeddedCommandName.PARTICIPANT_RAISE_HAND} (no payload).
 * @category Communication
 */
export interface EmbeddedParticipantRaiseHandCommand {
	command: EmbeddedCommandName.PARTICIPANT_RAISE_HAND;
}

/**
 * Command message for {@link EmbeddedCommandName.PARTICIPANT_LOWER_HAND}: the command name plus its
 * optional payload (omitted payload or `participantIdentity` = the local participant's own hand),
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantLowerHandCommand {
	command: EmbeddedCommandName.PARTICIPANT_LOWER_HAND;
	payload?: EmbeddedCommandPayloadFor<EmbeddedCommandName.PARTICIPANT_LOWER_HAND>;
}

/**
 * Command message for {@link EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS} (no payload).
 * @category Communication
 */
export interface EmbeddedParticipantLowerAllHandsCommand {
	command: EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS;
}

/**
 * Command message for {@link EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedWaitingParticipantAdmitCommand {
	command: EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT>;
}

/**
 * Command message for {@link EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL}.
 * @category Communication
 */
export interface EmbeddedWaitingParticipantAdmitAllCommand {
	command: EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL;
}

/**
 * Command message for {@link EmbeddedCommandName.WAITING_PARTICIPANT_REJECT}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedWaitingParticipantRejectCommand {
	command: EmbeddedCommandName.WAITING_PARTICIPANT_REJECT;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.WAITING_PARTICIPANT_REJECT>;
}

/**
 * Command message for {@link EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL}.
 * @category Communication
 */
export interface EmbeddedWaitingParticipantRejectAllCommand {
	command: EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL;
}

/**
 * Command message for {@link EmbeddedCommandName.PARTICIPANT_SEND_REACTION}: the command name plus its
 * payload, derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedParticipantSendReactionCommand {
	command: EmbeddedCommandName.PARTICIPANT_SEND_REACTION;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.PARTICIPANT_SEND_REACTION>;
}

/**
 * Command message for {@link EmbeddedCommandName.END_MEETING} (no payload).
 * @category Communication
 * @deprecated Use {@link EmbeddedMeetingEndCommand}. Removed in 3.12.0.
 */
export interface EmbeddedEndMeetingCommand {
	command: EmbeddedCommandName.END_MEETING;
}

/**
 * Command message for {@link EmbeddedCommandName.LEAVE_ROOM} (no payload).
 * @category Communication
 * @deprecated Use {@link EmbeddedMeetingLeaveCommand}. Removed in 3.12.0.
 */
export interface EmbeddedLeaveRoomCommand {
	command: EmbeddedCommandName.LEAVE_ROOM;
}

/**
 * Command message for {@link EmbeddedCommandName.KICK_PARTICIPANT}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 * @deprecated Use {@link EmbeddedParticipantKickCommand}. Removed in 3.12.0.
 */
export interface EmbeddedKickParticipantCommand {
	command: EmbeddedCommandName.KICK_PARTICIPANT;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.KICK_PARTICIPANT>;
}

/**
 * Command message for {@link EmbeddedCommandName.MEDIA_TOGGLE_AUDIO}: the command name plus its
 * optional payload (omitted payload or `active` = toggle), derived from
 * {@link EmbeddedCommandPayloadFor}.
 */
export interface EmbeddedMediaToggleAudioCommand {
	command: EmbeddedCommandName.MEDIA_TOGGLE_AUDIO;
	payload?: EmbeddedCommandPayloadFor<EmbeddedCommandName.MEDIA_TOGGLE_AUDIO>;
}

/**
 * Command message for {@link EmbeddedCommandName.MEDIA_TOGGLE_VIDEO}: the command name plus its
 * optional payload (omitted payload or `active` = toggle), derived from
 * {@link EmbeddedCommandPayloadFor}.
 */
export interface EmbeddedMediaToggleVideoCommand {
	command: EmbeddedCommandName.MEDIA_TOGGLE_VIDEO;
	payload?: EmbeddedCommandPayloadFor<EmbeddedCommandName.MEDIA_TOGGLE_VIDEO>;
}

/**
 * Command message for {@link EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE}: the command name plus
 * its optional payload (omitted payload or `active` = toggle), derived from
 * {@link EmbeddedCommandPayloadFor}.
 */
export interface EmbeddedMediaToggleScreenShareCommand {
	command: EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE;
	payload?: EmbeddedCommandPayloadFor<EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE>;
}

/**
 * Command message for {@link EmbeddedCommandName.RECORDING_START} (no payload).
 * @category Communication
 */
export interface EmbeddedRecordingStartCommand {
	command: EmbeddedCommandName.RECORDING_START;
}

/**
 * Command message for {@link EmbeddedCommandName.RECORDING_STOP} (no payload).
 * @category Communication
 */
export interface EmbeddedRecordingStopCommand {
	command: EmbeddedCommandName.RECORDING_STOP;
}

/**
 * Command message for {@link EmbeddedCommandName.BROADCAST_START}.
 * @category Communication
 */
export interface EmbeddedBroadcastStartCommand {
	command: EmbeddedCommandName.BROADCAST_START;
	payload?: EmbeddedCommandPayloadFor<EmbeddedCommandName.BROADCAST_START>;
}

/**
 * Command message for {@link EmbeddedCommandName.BROADCAST_STOP}.
 * @category Communication
 */
export interface EmbeddedBroadcastStopCommand {
	command: EmbeddedCommandName.BROADCAST_STOP;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.BROADCAST_STOP>;
}

/**
 * Command message for {@link EmbeddedCommandName.BROADCAST_STOP_ALL}.
 * @category Communication
 */
export interface EmbeddedBroadcastStopAllCommand {
	command: EmbeddedCommandName.BROADCAST_STOP_ALL;
}

/**
 * Command message for {@link EmbeddedCommandName.CHAT_SEND_MESSAGE}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatSendMessageCommand {
	command: EmbeddedCommandName.CHAT_SEND_MESSAGE;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>;
}

/**
 * Command message for {@link EmbeddedCommandName.CHAT_ADD_REACTION}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatAddReactionCommand {
	command: EmbeddedCommandName.CHAT_ADD_REACTION;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_ADD_REACTION>;
}

/**
 * Command message for {@link EmbeddedCommandName.CHAT_REMOVE_REACTION}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatRemoveReactionCommand {
	command: EmbeddedCommandName.CHAT_REMOVE_REACTION;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_REMOVE_REACTION>;
}

/**
 * Command message for {@link EmbeddedCommandName.CHAT_EDIT_MESSAGE}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatEditMessageCommand {
	command: EmbeddedCommandName.CHAT_EDIT_MESSAGE;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>;
}

/**
 * Command message for {@link EmbeddedCommandName.CHAT_DELETE_MESSAGE}: the command name plus its payload,
 * derived from {@link EmbeddedCommandPayloadFor}.
 * @category Communication
 */
export interface EmbeddedChatDeleteMessageCommand {
	command: EmbeddedCommandName.CHAT_DELETE_MESSAGE;
	payload: EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_DELETE_MESSAGE>;
}

/**
 * Discriminated union of every command message the host can send to the embedded app; narrow on
 * `command`. In the iframe integration this is the object posted verbatim over `postMessage`.
 * Includes the deprecated aliases, which hosts written against 3.8.0 still send.
 * @category Communication
 */
export type EmbeddedCommand =
	| EmbeddedMeetingLeaveCommand
	| EmbeddedMeetingEndCommand
	| EmbeddedParticipantKickCommand
	| EmbeddedParticipantMuteCommand
	| EmbeddedParticipantMuteAllCommand
	| EmbeddedParticipantUpdateRoleCommand
	| EmbeddedParticipantRaiseHandCommand
	| EmbeddedParticipantLowerHandCommand
	| EmbeddedParticipantLowerAllHandsCommand
	| EmbeddedWaitingParticipantAdmitCommand
	| EmbeddedWaitingParticipantAdmitAllCommand
	| EmbeddedWaitingParticipantRejectCommand
	| EmbeddedWaitingParticipantRejectAllCommand
	| EmbeddedParticipantSendReactionCommand
	| EmbeddedMediaToggleAudioCommand
	| EmbeddedMediaToggleVideoCommand
	| EmbeddedMediaToggleScreenShareCommand
	| EmbeddedRecordingStartCommand
	| EmbeddedRecordingStopCommand
	| EmbeddedBroadcastStartCommand
	| EmbeddedBroadcastStopCommand
	| EmbeddedBroadcastStopAllCommand
	| EmbeddedChatSendMessageCommand
	| EmbeddedChatAddReactionCommand
	| EmbeddedChatRemoveReactionCommand
	| EmbeddedChatEditMessageCommand
	| EmbeddedChatDeleteMessageCommand
	| EmbeddedEndMeetingCommand
	| EmbeddedLeaveRoomCommand
	| EmbeddedKickParticipantCommand;
