import { MeetReaction } from '../reaction.js';
import { MeetParticipantType } from '../response/participant-response.js';

/**
 * Who sent a chat message.
 */
export interface MeetChatMessageParticipant {
	/**
	 * Identity the sender had in the meeting. Absent for a message no participant sent.
	 */
	participantIdentity?: string;
	/**
	 * Display name the sender had when the message was sent. Absent for a message no participant sent.
	 */
	participantName?: string;
	/**
	 * How the sender joined the meeting, or `system` for a message no participant sent.
	 * See {@link MeetParticipantType}.
	 */
	type: MeetParticipantType | 'system';
}

/**
 * A chat message of a meeting, saved or not, as integrators receive it: in the response of the
 * `chatSendMessage` REST operation, the `chatMessageReceived` webhook and the `chatMessageReceived`
 * embedded event. The server saves it when the room's `config.chat.persist` is on.
 */
export interface MeetChatMessage {
	/**
	 * Identifier of the message (a UUID): the sender's client gives it, the server gives it to a system
	 * message. Unique per sender within a room; it ties the webhook and the embedded event of a message.
	 */
	messageId: string;
	/**
	 * ID of the room the message was sent in.
	 */
	roomId: string;
	/**
	 * Identifier of the meeting the message was sent in.
	 */
	meetingId: string;
	/**
	 * Who the message was sent to. `all` is the whole meeting, the only channel today; more values may
	 * be added.
	 */
	channel: 'all';
	/**
	 * Timestamp of the message (milliseconds since epoch): when the server stored it in the REST
	 * response and the webhook of a room that saves its chat (saved messages are ordered by it), the
	 * server's time in a room that does not save, and the time the browser received it in the embedded
	 * event.
	 */
	sendDate: number;
	/**
	 * Timestamp of the last edit of the text (milliseconds since epoch), absent when the message was never
	 * edited: when the server stored the edit in the REST response and the webhook of a room that saves its
	 * chat, and the time the browser applied it in the embedded event and in a room that does not save.
	 */
	editDate?: number;
	/**
	 * Timestamp of the deletion (milliseconds since epoch), absent while the message is not deleted: when the
	 * server stored it in the REST response and the webhook of a room that saves its chat, and the time the
	 * browser applied it in the embedded event and in a room that does not save. A deleted message has `text`
	 * `""` and neither `reactions` nor `editDate`.
	 */
	deleteDate?: number;
	/**
	 * Who deleted the message, its sender or a participant holding `chatAdmin`; present only when it is
	 * deleted. See {@link MeetChatMessageParticipant}.
	 */
	deletedBy?: MeetChatMessageParticipant;
	/**
	 * The message this one replies to, absent when it replies to none and once it is deleted. It names the
	 * original only, never copies it: the original may be edited, deleted or never stored. See
	 * {@link MeetChatMessageReplyTo}.
	 */
	replyTo?: MeetChatMessageReplyTo;
	/**
	 * Who the message mentions, the one source of who is notified and highlighted: the text keeps each `@name`
	 * as typed and alone mentions nobody. An edit replaces the list; absent when it mentions nobody and once the
	 * message is deleted. See {@link MeetChatMessageMention}.
	 */
	mentions?: MeetChatMessageMention[];
	/**
	 * Timestamp when the meeting the message was sent in started (milliseconds since epoch).
	 */
	meetingStartDate: number;
	/**
	 * Text of the message.
	 */
	text: string;
	/**
	 * Who sent the message. See {@link MeetChatMessageParticipant}.
	 */
	participant: MeetChatMessageParticipant;
	/**
	 * Reactions of the participants to the message, one entry per reaction in the order each was first
	 * added. Absent when the message has none. See {@link MeetChatMessageReaction}.
	 */
	reactions?: MeetChatMessageReaction[];
}

/**
 * One reaction to a chat message and the participants who reacted with it.
 */
export interface MeetChatMessageReaction {
	/**
	 * The reaction, one of the meeting's reactions. See {@link MeetReaction}.
	 */
	reaction: MeetReaction;
	/**
	 * Who reacted with it, in the order they did, each named as they were when they reacted.
	 */
	participants: MeetChatMessageReactionParticipant[];
}

/**
 * Someone a chat message mentions: the whole meeting (`@meeting`), or one participant, named as they were when
 * the message was sent.
 */
export type MeetChatMessageMention =
	| {
			/** Every participant of the meeting */
			type: 'meeting';
	  }
	| {
			/** One participant */
			type: 'participant';
			/** Identity of the mentioned participant */
			participantIdentity: string;
			/** Display name of the mentioned participant when the message was sent */
			participantName: string;
	  };

/**
 * The message a chat message replies to.
 */
export interface MeetChatMessageReplyTo {
	/**
	 * `messageId` of the original message.
	 */
	messageId: string;
	/**
	 * Identity of the participant who sent the original message: a `messageId` is unique per sender only.
	 */
	participantIdentity: string;
}

/**
 * A participant who reacted to a chat message.
 */
export interface MeetChatMessageReactionParticipant {
	/**
	 * Identity the participant had in the meeting when they reacted.
	 */
	participantIdentity: string;
	/**
	 * Display name the participant had when they reacted. Absent when they had none.
	 */
	participantName?: string;
}

/**
 * A saved chat message as the meeting's chat history serves it.
 */
export interface MeetChatHistoryMessage extends MeetChatMessage {
	/**
	 * Who sent the message. See {@link MeetChatHistoryMessageParticipant}.
	 */
	participant: MeetChatHistoryMessageParticipant;
}

/**
 * Who sent a served chat message, with whether they still have access to the room.
 */
export interface MeetChatHistoryMessageParticipant extends MeetChatMessageParticipant {
	/**
	 * Present when the sender no longer has access to the room.
	 */
	formerMember?: true;
}
