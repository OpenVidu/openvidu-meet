import type {
	MeetChatChannel,
	MeetChatFile,
	MeetChatMessage,
	MeetChatMessageMention,
	MeetChatMessageReplyTo
} from './database/chat-message.entity.js';
import type { MeetRoomMemberPermissions } from './database/room-member-permissions.js';
import { MeetRoomMemberRole } from './database/room-member.entity.js';
import { MeetDataTopicPrefix } from './frontend-signal.js';
import { MeetReaction } from './reaction.js';
import { participantRoleOf } from './response/participant-response.js';
import type { MeetRoomMemberUIBadge } from './response/room-member-response.js';

/**
 * Every {@link MeetChatChannel}, in the order the list of chats shows them.
 * @internal
 */
export const MEET_CHAT_CHANNELS = ['all', 'moderators'] as const satisfies readonly MeetChatChannel[];

/**
 * The prefix of the data topics of each chat.
 * @internal
 */
export const MEET_CHAT_TOPIC_PREFIXES: Record<MeetChatChannel, MeetDataTopicPrefix> = {
	all: MeetDataTopicPrefix.CHAT,
	moderators: MeetDataTopicPrefix.CHAT_MODERATORS
};

/**
 * Whether a participant reads and writes a chat of a room whose chat is enabled, from what their LiveKit metadata or
 * their token says of them: `chatRead` reads, `chatWrite` with it writes, and `moderators` also takes the moderator role.
 * @internal
 */
export const chatAccessOf = (
	channel: MeetChatChannel,
	{
		badge,
		permissions
	}: { badge?: MeetRoomMemberUIBadge; permissions?: Pick<MeetRoomMemberPermissions, 'chatRead' | 'chatWrite'> }
): { read: boolean; write: boolean } => {
	const read =
		permissions?.chatRead === true &&
		(channel === 'all' || participantRoleOf(badge) === MeetRoomMemberRole.MODERATOR);

	return { read, write: read && permissions?.chatWrite === true };
};

/**
 * Query parameter that carries the credential of a saving connection: the current room member token of its
 * participant. Internal.
 */
export const MEET_CHAT_SAVE_CREDENTIAL = 'roomMemberToken';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The {@link MeetChatMessage.messageId} of a message a participant sends: their identity, a colon and a UUID.
 * @internal
 */
export const chatMessageIdOf = (participantIdentity: string, uuid: string): string => `${participantIdentity}:${uuid}`;

/**
 * Whether a `messageId` is a UUID alone, which names no sender: the one of a system message, or of a message stored
 * before participants' ids carried their identity.
 * @internal
 */
export const isSenderlessChatMessageId = (messageId: string): boolean => UUID_PATTERN.test(messageId);

/**
 * Whether a `messageId` is one {@link chatMessageIdOf} gives a message of that participant.
 * @internal
 */
export const isChatMessageIdOf = (messageId: string, participantIdentity: string): boolean =>
	messageId.startsWith(chatMessageIdOf(participantIdentity, '')) &&
	isSenderlessChatMessageId(messageId.slice(participantIdentity.length + 1));

/**
 * Types of the WebSocket messages of a saving connection. Internal, with no compatibility promise.
 */
export enum MeetChatSaveMessageType {
	/** The server accepted the connection: from here on it stores what the client sends. It carries no data */
	READY = 'chat.ready',
	/** The client asks the server to store a message. Its data is a {@link MeetChatSaveRequest} */
	SAVE = 'chat.save',
	/** The server stored the message or the change, or will never store it. Its data is a {@link MeetChatSaveConfirmation} */
	SAVED = 'chat.saved',
	/** The client asks the server to store a reaction change. Its data is a {@link MeetChatReactionChange} */
	REACT = 'chat.react',
	/** The client asks the server to store an edit of one of its messages. Its data is a {@link MeetChatEditChange} */
	EDIT = 'chat.edit',
	/** The client asks the server to store the deletion of a message. Its data is a {@link MeetChatDeleteChange} */
	DELETE = 'chat.delete',
	/**
	 * The server has not stored the message a change names: the client sends the change again later. Its data is a
	 * {@link MeetChatChangeMissing}
	 */
	MISSING = 'chat.missing'
}

/**
 * Data of a {@link MeetChatSaveMessageType.SAVE} message. Internal.
 */
export interface MeetChatSaveRequest {
	/** Identifier the sender's client gave the message, the one of {@link MeetChatStreamAttribute.MESSAGE_ID} */
	messageId: string;
	/** The chat of the message, `all` when absent. Only on the saving connection: a text stream is on the topic of its chat */
	channel?: MeetChatChannel;
	/** Text of the message, `""` when it carries only files */
	text: string;
	/** `fileId` of the files it carries, in order, given before to the message with a {@link MeetChatFilesSendRequest} */
	fileIds?: string[];
	/**
	 * The message it replies to, as {@link MeetChatStreamAttribute.REPLY_TO_MESSAGE_ID} and
	 * {@link MeetChatStreamAttribute.REPLY_TO_PARTICIPANT_IDENTITY} name it
	 */
	replyTo?: MeetChatMessageReplyTo;
	/** Who it mentions, as {@link MeetChatStreamAttribute.MENTIONS} carries it */
	mentions?: MeetChatMessageMention[];
	/**
	 * Time the sender's browser stamped when it sent the message (milliseconds since epoch), the one of
	 * {@link MeetChatStreamAttribute.SEND_DATE}; without it the server stores its own time
	 */
	sendDate?: number;
}

/**
 * A participant adds or removes one of their reactions to a chat message: the data of a
 * {@link MeetChatSaveMessageType.REACT} message, and the body of a reaction text stream between browsers
 * (without `changeId`). Internal.
 */
export interface MeetChatReactionChange {
	/** Identifier the reacting client gave the change (a UUID), kept across resends. Only on the saving connection */
	changeId?: string;
	/** `messageId` of the message reacted to */
	messageId: string;
	/** Identity of the participant who sent the message reacted to */
	sender: string;
	/** The chat of the message, `all` when absent. Only on the saving connection: a text stream is on the topic of its chat */
	channel?: MeetChatChannel;
	/** The reaction */
	reaction: MeetReaction;
	/** Whether the change removes the reaction instead of adding it */
	remove: boolean;
}

/**
 * A participant replaces the text of one of their own chat messages: the data of a {@link MeetChatSaveMessageType.EDIT}
 * message, and the body of an edit text stream between browsers (without `changeId`). Internal.
 */
export interface MeetChatEditChange {
	/** Identifier the editing client gave the edit (a UUID), kept across resends. Only on the saving connection */
	changeId?: string;
	/** `messageId` of the edited message, one the editing participant sent */
	messageId: string;
	/** The chat of the message, `all` when absent. Only on the saving connection: a text stream is on the topic of its chat */
	channel?: MeetChatChannel;
	/** The new text of the message */
	text: string;
	/** Who the message mentions after the edit, the whole list; absent or empty when it mentions nobody */
	mentions?: MeetChatMessageMention[];
	/** Time the editing browser stamped (milliseconds since epoch); without it the server stores its own time */
	editDate?: number;
}

/**
 * A participant deletes a chat message, one of their own or, holding `chatAdmin`, another participant's: the data of
 * a {@link MeetChatSaveMessageType.DELETE} message, and the body of a deletion text stream between browsers (without
 * `changeId`). Internal.
 */
export interface MeetChatDeleteChange {
	/** Identifier the deleting client gave the deletion (a UUID), kept across resends. Only on the saving connection */
	changeId?: string;
	/** `messageId` of the deleted message */
	messageId: string;
	/** Identity of the participant who sent the deleted message */
	sender: string;
	/** The chat of the message, `all` when absent. Only on the saving connection: a text stream is on the topic of its chat */
	channel?: MeetChatChannel;
	/** Time the deleting browser stamped (milliseconds since epoch); without it the server stores its own time */
	deleteDate?: number;
}

/**
 * Data of a {@link MeetChatSaveMessageType.SAVED} message: the message, or the change, the client no longer has to
 * send. Internal.
 */
export type MeetChatSaveConfirmation = { messageId: string } | { changeId: string };

/**
 * Data of a {@link MeetChatSaveMessageType.MISSING} message. Internal.
 */
export interface MeetChatChangeMissing {
	/** Identifier of the change (a reaction change, an edit or a deletion) whose message the server has not stored */
	changeId: string;
}

/**
 * Attributes OpenVidu Meet sets on the text stream of a chat message.
 */
export enum MeetChatStreamAttribute {
	/**
	 * Identifier the sender's client gives the message, as {@link MeetChatMessage.messageId}, kept across resends so
	 * the server stores the message once. One that does not carry the sender's identity is discarded.
	 */
	MESSAGE_ID = 'meet.messageId',
	/**
	 * Set to `true` on a message its sender delivers again to a participant who joined, or was
	 * granted `chatRead`, while the server had not yet confirmed storing it.
	 */
	FORWARDED = 'meet.forwarded',
	/** `messageId` of the message this one replies to. Set together with {@link REPLY_TO_PARTICIPANT_IDENTITY} */
	REPLY_TO_MESSAGE_ID = 'meet.replyToMessageId',
	/** Identity of the sender of the message this one replies to. Set together with {@link REPLY_TO_MESSAGE_ID} */
	REPLY_TO_PARTICIPANT_IDENTITY = 'meet.replyToParticipantIdentity',
	/** Who the message mentions, a JSON array of {@link MeetChatMessageMention} */
	MENTIONS = 'meet.mentions',
	/**
	 * Time the sender's browser stamped when it sent the message (milliseconds since epoch, as a decimal string),
	 * the same on every delivery of the message
	 */
	SEND_DATE = 'meet.sendDate',
	/** The files the message carries, a JSON array of {@link MeetChatFile} */
	FILES = 'meet.files'
}

/**
 * Most files a chat message carries, and most files a participant holds uploaded and not sent.
 * @internal
 */
export const MEET_CHAT_MAX_FILES = 10;

/**
 * Request header that carries the percent-encoded name of an uploaded file, whose content is the whole body.
 * @internal
 */
export const MEET_FILE_NAME_HEADER = 'X-File-Name';

/**
 * Asks the server to give uploaded files to a message before it is sent. The server answers with a
 * {@link MeetChatFilesSendResponse}. Internal.
 */
export interface MeetChatFilesSendRequest {
	/** Identifier of the message that will carry the files, the one of {@link MeetChatStreamAttribute.MESSAGE_ID} */
	messageId: string;
	/** The chat of the message */
	channel: MeetChatChannel;
	/** `fileId` of each file, in the order the message carries them */
	fileIds: string[];
}

/**
 * The files given to a message, as the server knows them and in the order of the request. Internal.
 */
export interface MeetChatFilesSendResponse {
	/** The files of the message */
	files: MeetChatFile[];
}

/**
 * Limits of the deployment for the files shared in the chat. Internal.
 */
export interface MeetFileLimits {
	/** Largest size of a file, in bytes */
	maxSizeBytes: number;
	/** Accepted extensions, in lower case and without the dot */
	allowedTypes: string[];
}
