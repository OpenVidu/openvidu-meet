/**
 * @internal
 */
export const MAX_CHAT_MESSAGE_LENGTH = 500;

/**
 * @internal
 */
export interface ChatMessage {
	isLocal: boolean;
	participantName: string;
	message: string;
	/** Milliseconds since epoch: the stored send date of a loaded message, the arrival or send time of a live one. */
	sentAt: number;
	/** Identifier the sender's client gave the message, present in meetings that save their chat. */
	messageId?: string;
	/** Identity the sender had in the meeting. */
	identity?: string;
	/** Whether the sender joined with a shared link of the room. */
	anonymous?: boolean;
	/** Whether the sender no longer has access to the room. */
	formerMember?: boolean;
	/** The meeting a loaded message was sent in; absent for the current meeting's messages. */
	meeting?: ChatMeeting;
	/** Set on a notice the meeting adds among the messages, which has no sender and no text of its own. */
	notice?: ChatNotice;
}

/**
 * @internal
 */
export type ChatNotice = 'different-key';

/**
 * @internal
 */
export interface ChatMeeting {
	id: string;
	/** Milliseconds since epoch. */
	startDate: number;
}

/**
 * The remote participant a chat message came from.
 * @internal
 */
export interface ChatSender {
	identity: string;
	name?: string;
	isAnonymous: boolean;
}
