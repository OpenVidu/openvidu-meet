/**
 * Query parameter that carries the credential of a saving connection: the current room member token of its
 * participant. Internal.
 */
export const MEET_CHAT_SAVE_CREDENTIAL = 'roomMemberToken';

/**
 * Types of the WebSocket messages of a saving connection. Internal, with no compatibility promise.
 */
export enum MeetChatSaveMessageType {
	/** The server accepted the connection: from here on it stores what the client sends. It carries no data */
	READY = 'chat.ready',
	/** The client asks the server to store a message. Its data is a {@link MeetChatSaveRequest} */
	SAVE = 'chat.save',
	/** The server stored the message, or will never store it. Its data is a {@link MeetChatSaveConfirmation} */
	SAVED = 'chat.saved'
}

/**
 * Data of a {@link MeetChatSaveMessageType.SAVE} message. Internal.
 */
export interface MeetChatSaveRequest {
	/** Identifier the sender's client gave the message (a UUID), the one of {@link MeetChatStreamAttribute.MESSAGE_ID} */
	messageId: string;
	/** Text of the message */
	text: string;
}

/**
 * Data of a {@link MeetChatSaveMessageType.SAVED} message. Internal.
 */
export interface MeetChatSaveConfirmation {
	/** Identifier of the message the client no longer has to send */
	messageId: string;
}

/**
 * Attributes OpenVidu Meet sets on the text stream of a chat message.
 */
export enum MeetChatStreamAttribute {
	/**
	 * Identifier the sender's client gives the message (a UUID), kept across resends so the server
	 * stores the message once.
	 */
	MESSAGE_ID = 'meet.messageId',
	/**
	 * Set to `true` on a message its sender delivers again to a participant who joined, or was
	 * granted `chatRead`, while the server had not yet confirmed storing it.
	 */
	FORWARDED = 'meet.forwarded'
}
