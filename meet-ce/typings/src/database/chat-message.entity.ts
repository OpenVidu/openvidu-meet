import { MeetReaction } from '../reaction.js';
import { MeetParticipantType } from '../response/participant-response.js';

/**
 * A chat of the meeting: `all`, the one everyone in the meeting shares, or `moderators`, which only its moderators
 * read and write. More values may be added.
 */
export type MeetChatChannel = 'all' | 'moderators';

/**
 * Who sent a chat message, or who deleted one.
 */
export interface MeetChatMessageSender {
	/**
	 * Identity the sender had in the meeting. Absent for a message no participant sent.
	 */
	participantIdentity?: string;
	/**
	 * Display name the sender had when the message was sent. Absent for a message no participant sent.
	 */
	participantName?: string;
	/**
	 * How the sender joined the meeting, or `system` for a message no participant sent and a deletion made through
	 * the `chatDeleteMessage` REST operation. See {@link MeetParticipantType}.
	 */
	type: MeetParticipantType | 'system';
}

/**
 * A chat message of a meeting, saved or not, as integrators receive it: in the responses of the
 * `chatSendSystemMessage`, `chatListMessages` and `chatDeleteMessage` REST operations, and in the chat webhooks
 * and embedded events. The server saves it when the room's `config.chat.persist` is on.
 */
export interface MeetChatMessage {
	/**
	 * Identifier of the message, unique within its room: the `participantIdentity` of its sender, a colon and a
	 * UUID, or a UUID alone for a system message. It ties the webhook and the embedded event of a message.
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
	 * The chat the message was sent to. A `moderators` message reaches only the moderators of the meeting: filter by
	 * this field before showing messages to everyone. See {@link MeetChatChannel}.
	 */
	channel: MeetChatChannel;
	/**
	 * Timestamp of the message (milliseconds since epoch): the time the sender's browser stamped when it sent
	 * it, kept when the message is delivered again, and the same in the REST response, the webhook and the
	 * embedded event when the sender's clock is right. Otherwise each surface bounds it on its own between the
	 * meeting's start and the server's time (an embedded event may carry up to 5 seconds past it), so a sender's
	 * clock ahead or behind does not move it outside the meeting. A system message carries the server's time. Saved
	 * messages are listed in the order the server stored them, which this date can differ from.
	 */
	sendDate: number;
	/**
	 * Timestamp of the last edit of the text (milliseconds since epoch), absent when the message was never
	 * edited: the time the editing browser stamped, bounded like `sendDate` but from the message's `sendDate`.
	 */
	editDate?: number;
	/**
	 * Timestamp of the deletion (milliseconds since epoch), absent while the message is not deleted: the time the
	 * deleting browser stamped, bounded like `sendDate` but from the message's `sendDate`, or the server's time for a
	 * deletion through the `chatDeleteMessage` REST operation. A deleted message has
	 * `text` `""` and no `reactions`, `files` or `editDate`.
	 */
	deleteDate?: number;
	/**
	 * Who deleted the message: its sender, a participant holding `chatAdmin`, or `{ type: 'system' }` for a deletion
	 * through the `chatDeleteMessage` REST operation; present only when it is deleted.
	 * See {@link MeetChatMessageSender}.
	 */
	deletedBy?: MeetChatMessageSender;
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
	 * Text of the message, `""` when it carries only `files` and once it is deleted.
	 */
	text: string;
	/**
	 * Who sent the message. See {@link MeetChatMessageSender}.
	 */
	sender: MeetChatMessageSender;
	/**
	 * Reactions of the participants to the message, one entry per reaction in the order each was first
	 * added. Absent when the message has none. See {@link MeetChatMessageReaction}.
	 */
	reactions?: MeetChatMessageReaction[];
	/**
	 * Files the message carries, in the order the sender attached them, those deleted on their own included. Absent
	 * when it carries none and once the message is deleted. See {@link MeetChatFile}.
	 */
	files?: MeetChatFile[];
}

/**
 * A file shared in a chat message. Its content is served by the `fileDownload` REST operation.
 */
export interface MeetChatFile {
	/**
	 * Identifier of the file, a UUID.
	 */
	fileId: string;
	/**
	 * Name of the file, with its extension.
	 */
	name: string;
	/**
	 * MIME type of the file, the one its extension names, or `application/octet-stream` when OpenVidu Meet does not
	 * know the extension.
	 */
	mimeType: string;
	/**
	 * Size of the file in bytes.
	 */
	size: number;
	/**
	 * When the file was deleted on its own with the `chatDeleteFile` or `chatBulkDeleteFiles` REST operations, in
	 * milliseconds since epoch by the server's clock. Absent otherwise. A deleted file keeps its `fileId` and has
	 * an empty `name` and `mimeType` and a `size` of 0.
	 */
	deleteDate?: number;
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
 * Someone a chat message mentions: everyone in its chat (`@all`), or one participant, named as they were when the
 * message was sent.
 */
export type MeetChatMessageMention =
	| {
			/** Everyone in the message's chat */
			type: 'all';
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
	 * Identity of the participant who sent the original message, which says who is answered when the original is not
	 * at hand.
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
	 * Who sent the message. See {@link MeetChatHistoryMessageSender}.
	 */
	sender: MeetChatHistoryMessageSender;
}

/**
 * Who sent a served chat message, with whether they still have access to the room.
 */
export interface MeetChatHistoryMessageSender extends MeetChatMessageSender {
	/**
	 * Present when the sender no longer has access to the room.
	 */
	formerMember?: true;
}
