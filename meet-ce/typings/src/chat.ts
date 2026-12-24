import type {
	MeetChatChannel,
	MeetChatFile,
	MeetChatHistoryMessageSender,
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
import type { TextMatchMode } from './response/text-match.js';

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

/**
 * How many bytes of a file's start its content is checked against.
 * @internal
 */
export const FILE_HEAD_BYTES = 4096;

const OCTET_STREAM = 'application/octet-stream';

type HeadCheck = (head: Uint8Array) => boolean;

const bytesOf = (signature: string | number[]): number[] =>
	typeof signature === 'string' ? Array.from(signature, (char) => char.charCodeAt(0)) : signature;

const startsWith =
	(signature: string | number[], offset = 0): HeadCheck =>
	(head) => {
		const bytes = bytesOf(signature);
		return head.length >= offset + bytes.length && bytes.every((byte, i) => head[offset + i] === byte);
	};

const anyOf =
	(...checks: HeadCheck[]): HeadCheck =>
	(head) =>
		checks.some((check) => check(head));

const allOf =
	(...checks: HeadCheck[]): HeadCheck =>
	(head) =>
		checks.every((check) => check(head));

const zip = startsWith('PK');
const riff = (form: string) => allOf(startsWith('RIFF'), startsWith(form, 8));
const isoMedia = anyOf(...['ftyp', 'moov', 'mdat', 'wide', 'free'].map((box) => startsWith(box, 4)));
const utf16Mark = anyOf(startsWith([0xff, 0xfe]), startsWith([0xfe, 0xff]));
const text: HeadCheck = (head) => utf16Mark(head) || !head.includes(0);
const mp3: HeadCheck = anyOf(
	startsWith('ID3'),
	(head) => head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0
);

const zipped = (mimeType: string) => ({ mimeType, matches: zip });

const KNOWN_FILE_TYPES: Record<string, { mimeType: string; matches: HeadCheck }> = {
	pdf: { mimeType: 'application/pdf', matches: startsWith('%PDF-') },
	txt: { mimeType: 'text/plain', matches: text },
	md: { mimeType: 'text/markdown', matches: text },
	csv: { mimeType: 'text/csv', matches: text },
	docx: zipped('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
	xlsx: zipped('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
	pptx: zipped('application/vnd.openxmlformats-officedocument.presentationml.presentation'),
	odt: zipped('application/vnd.oasis.opendocument.text'),
	ods: zipped('application/vnd.oasis.opendocument.spreadsheet'),
	odp: zipped('application/vnd.oasis.opendocument.presentation'),
	zip: zipped('application/zip'),
	png: { mimeType: 'image/png', matches: startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
	jpg: { mimeType: 'image/jpeg', matches: startsWith([0xff, 0xd8, 0xff]) },
	jpeg: { mimeType: 'image/jpeg', matches: startsWith([0xff, 0xd8, 0xff]) },
	gif: { mimeType: 'image/gif', matches: anyOf(startsWith('GIF87a'), startsWith('GIF89a')) },
	webp: { mimeType: 'image/webp', matches: riff('WEBP') },
	mp4: { mimeType: 'video/mp4', matches: isoMedia },
	mov: { mimeType: 'video/quicktime', matches: isoMedia },
	m4a: { mimeType: 'audio/mp4', matches: isoMedia },
	webm: { mimeType: 'video/webm', matches: startsWith([0x1a, 0x45, 0xdf, 0xa3]) },
	ogg: { mimeType: 'audio/ogg', matches: startsWith('OggS') },
	wav: { mimeType: 'audio/wav', matches: riff('WAVE') },
	mp3: { mimeType: 'audio/mpeg', matches: mp3 }
};

/**
 * The extension of a file name in lower case and without the dot, empty when it has none.
 * @internal
 */
export const fileExtensionOf = (name: string): string => {
	const dot = name.lastIndexOf('.');
	return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
};

/**
 * The MIME type of an extension, `application/octet-stream` when Meet does not know it.
 * @internal
 */
export const mimeTypeOfExtension = (extension: string): string => KNOWN_FILE_TYPES[extension]?.mimeType ?? OCTET_STREAM;

/**
 * Whether the start of a file's content is what its extension says; an extension Meet does not know has no check.
 * @internal
 */
export const headMatchesExtension = (extension: string, head: Uint8Array): boolean =>
	KNOWN_FILE_TYPES[extension]?.matches(head) ?? true;

const MAX_FILE_NAME_BYTES = 255;
const utf8Length = (value: string): number => new TextEncoder().encode(value).length;

/**
 * The name a client sent, percent-decoded, without control characters, the characters that change the direction of
 * text or the folder it came from, and shortened to 255 bytes keeping its extension.
 * @internal
 */
export const normalizeFileName = (encodedName: string): string => {
	let decoded: string;

	try {
		decoded = decodeURIComponent(encodedName);
	} catch {
		decoded = encodedName;
	}

	const name = decoded
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
		.split(/[\\/]/)
		.pop()!
		.trim();

	if (utf8Length(name) <= MAX_FILE_NAME_BYTES) return name;

	const dot = name.lastIndexOf('.');
	const extension = dot > 0 ? name.slice(dot) : '';
	const stem = Array.from(dot > 0 ? name.slice(0, dot) : name);

	while (utf8Length(stem.join('') + extension) > MAX_FILE_NAME_BYTES) {
		stem.pop();
	}

	return stem.join('') + extension;
};

/**
 * Bytes of the header of a file encrypted in the browser of an encrypted meeting.
 * @internal
 */
export const MEET_ENCRYPTED_FILE_HEADER_BYTES = 32;

/**
 * Bytes of content each encrypted chunk of a file holds; the last one holds what remains.
 * @internal
 */
export const MEET_ENCRYPTED_FILE_CHUNK_BYTES = 65536;

/**
 * Bytes of the authentication tag that seals each encrypted chunk of a file.
 * @internal
 */
export const MEET_ENCRYPTED_FILE_TAG_BYTES = 16;

/**
 * Size of a file of `size` bytes once encrypted: its header, its content and an authentication tag per chunk.
 * @internal
 */
export const encryptedFileSize = (size: number): number =>
	MEET_ENCRYPTED_FILE_HEADER_BYTES +
	size +
	MEET_ENCRYPTED_FILE_TAG_BYTES * Math.ceil(size / MEET_ENCRYPTED_FILE_CHUNK_BYTES);

/**
 * The groups a list of chat files filters by.
 */
export type MeetChatFileType = 'documents' | 'images' | 'multimedia';

/**
 * The `mimeType`s of each {@link MeetChatFileType}; a file of any other `mimeType` belongs to no group.
 * @internal
 */
export const MEET_CHAT_FILE_TYPE_MIME_TYPES: Record<MeetChatFileType, readonly string[]> = {
	documents: [
		'application/pdf',
		'text/markdown',
		'text/plain',
		'text/csv',
		'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		'application/vnd.openxmlformats-officedocument.presentationml.presentation',
		'application/vnd.oasis.opendocument.text',
		'application/vnd.oasis.opendocument.spreadsheet',
		'application/vnd.oasis.opendocument.presentation'
	],
	images: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
	multimedia: ['video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav']
};

/**
 * A file of a list of chat files: the file and the message that carries it.
 */
export interface MeetChatFileEntry {
	/** The file */
	file: MeetChatFile;
	/** `messageId` of the message that carries the file */
	messageId: string;
	/** Identifier of the meeting the message was sent in */
	meetingId: string;
	/** The chat the message belongs to */
	channel: MeetChatChannel;
	/** When the sender's browser sent the message, in milliseconds since epoch */
	sendDate: number;
	/** Who sent the message. See {@link MeetChatHistoryMessageSender}. */
	sender: MeetChatHistoryMessageSender;
}

/**
 * A page of a list of chat files, newest message first and the files of a message in its order.
 */
export interface MeetChatFilesPage {
	/** The files of the page */
	items: MeetChatFileEntry[];
	/** Whether more pages follow, and the token of the next one */
	pagination: { isTruncated: boolean; nextPageToken?: string; maxItems: number };
}

/**
 * Filters and page of the `chatListFiles` REST operation.
 */
export interface MeetChatFileFilters {
	/** Keeps the files whose name matches this text */
	name?: string;
	/** How `name` is matched. Defaults to `exact`. */
	nameMatchMode?: TextMatchMode;
	/** Whether matching `name` ignores case. Defaults to false. */
	nameCaseInsensitive?: boolean;
	/** Keeps the files of this group */
	type?: MeetChatFileType;
	/** Keeps the files of this chat. Both chats when absent. */
	channel?: MeetChatChannel;
	/** Most files in the page, from 1 to 100. Defaults to 10. */
	maxItems?: number;
	/** Token of the page to continue from */
	nextPageToken?: string;
}

/**
 * Answer of `chatBulkDeleteFiles`: `200` when all were deleted, `400` when any was not.
 */
export interface MeetChatFilesBulkDeleteResponse {
	/** Summary of the outcome */
	message: string;
	/** Identifiers of the files deleted */
	deleted: string[];
	/** The files not deleted */
	failed: {
		/** Identifier of the file not deleted */
		fileId: string;
		/** Why the file was not deleted */
		error: string;
	}[];
}

/**
 * Most `fileIds` the `chatBulkDeleteFiles` and `chatBulkDownloadFiles` REST operations accept.
 * @internal
 */
export const MEET_CHAT_FILES_BULK_MAX = 100;
