import {
	isChatMessageIdOf,
	isSenderlessChatMessageId,
	MeetChatChannel,
	MeetChatDeleteChange,
	MeetChatEditChange,
	MeetChatFile,
	MeetChatMessageMention,
	MeetChatMessageParticipant,
	MeetChatMessageReactionParticipant,
	MeetChatMessageReplyTo,
	MeetChatReactionChange,
	MeetChatSaveMessageType,
	MeetChatSaveRequest,
	MeetChatStreamAttribute,
	MeetParticipantType,
	MeetReaction
} from '@openvidu-meet/typings';
import { chatFilesFrom, isBoundedString, isChatTextValid, mentionsFrom } from '../../models/chat.model';
import { ChatTopicKind } from '../../models/data-topic.model';
import { safeJsonParse } from '../../utils/utils';

/** A message this participant sent that the server has not confirmed storing, in the chat `channel` names, `all` when absent. */
export interface UnconfirmedMessage {
	messageId: string;
	channel?: MeetChatChannel;
	text: string;
	sendDate: number;
	replyTo?: MeetChatMessageReplyTo;
	mentions?: MeetChatMessageMention[];
	/** The files the server gave to the message, in order. */
	files?: MeetChatFile[];
}

/** A reaction change this participant made that the server has not confirmed storing. */
export type PendingReaction = MeetChatReactionChange & { changeId: string };

/** A change with every field but `channel`, which is `all` when absent. */
type Complete<T extends { channel?: MeetChatChannel }> = Required<Omit<T, 'channel'>> & Pick<T, 'channel'>;

/** An edit this participant made that the server has not confirmed storing, of the message `sender` sent. */
export type PendingEdit = Complete<MeetChatEditChange> & { sender: string };

/** A deletion this participant made that the server has not confirmed storing, of the message `sender` sent. */
export type PendingDeletion = Complete<MeetChatDeleteChange>;

/** A change to a message this participant made that the server has not confirmed storing. */
export type PendingChange = PendingReaction | PendingEdit | PendingDeletion;

/** What the server has not confirmed storing, in the order it was made. */
export type Unconfirmed = UnconfirmedMessage | PendingChange;

/** The chat an item belongs to, `all` when it names none. */
export const channelOf = ({ channel }: { channel?: MeetChatChannel }): MeetChatChannel => channel ?? 'all';

/** What names a chat in an item: nothing for `all`, which is the default of the wire. */
export const withChannel = (channel: MeetChatChannel): { channel?: MeetChatChannel } =>
	channel === 'all' ? {} : { channel };

export const isPendingChange = (item: Unconfirmed): item is PendingChange => 'changeId' in item;

export const isReaction = (change: PendingChange): change is PendingReaction => 'reaction' in change;

export const isEdit = (change: PendingChange): change is PendingEdit => 'text' in change;

export const idOf = (item: Unconfirmed): string => (isPendingChange(item) ? item.changeId : item.messageId);

export const sameTarget = (a: PendingChange, b: PendingChange): boolean =>
	a.messageId === b.messageId && a.sender === b.sender;

export const reactionParticipant = (
	participantIdentity: string,
	participantName?: string
): MeetChatMessageReactionParticipant =>
	participantName ? { participantIdentity, participantName } : { participantIdentity };

export const participantInfo = (
	participantIdentity: string,
	participantName?: string,
	type: MeetParticipantType = MeetParticipantType.ANONYMOUS
): MeetChatMessageParticipant => ({
	participantIdentity,
	...(participantName && { participantName }),
	type
});

const replyAttributesOf = ({ messageId, participantIdentity }: MeetChatMessageReplyTo): Record<string, string> => ({
	[MeetChatStreamAttribute.REPLY_TO_MESSAGE_ID]: messageId,
	[MeetChatStreamAttribute.REPLY_TO_PARTICIPANT_IDENTITY]: participantIdentity
});

/** The attributes of the text stream a message travels in. */
export const attributesOf = ({
	messageId,
	sendDate,
	replyTo,
	mentions,
	files
}: UnconfirmedMessage): Record<string, string> => ({
	[MeetChatStreamAttribute.MESSAGE_ID]: messageId,
	[MeetChatStreamAttribute.SEND_DATE]: String(sendDate),
	...(replyTo && replyAttributesOf(replyTo)),
	...(mentions?.length ? { [MeetChatStreamAttribute.MENTIONS]: JSON.stringify(mentions) } : {}),
	...(files?.length ? { [MeetChatStreamAttribute.FILES]: JSON.stringify(files) } : {})
});

/** The files a text stream carries, when its attributes hold a well-formed list of them. */
export const filesOfAttributes = (attributes: Record<string, string>): MeetChatFile[] | undefined =>
	chatFilesFrom(safeJsonParse(attributes[MeetChatStreamAttribute.FILES]));

/** The bytes of the header of the text stream a message travels in to the readers: its attributes and their identities. */
export const streamHeaderBytes = (attributes: Record<string, string>, readers: readonly string[]): number => {
	const encoder = new TextEncoder();

	return [...Object.entries(attributes).flat(), ...readers].reduce(
		(bytes, text) => bytes + encoder.encode(text).length,
		0
	);
};

/** The message a text stream replies to, when its attributes name one well. */
export const replyToOf = (attributes: Record<string, string>): MeetChatMessageReplyTo | undefined => {
	const messageId = attributes[MeetChatStreamAttribute.REPLY_TO_MESSAGE_ID];
	const participantIdentity = attributes[MeetChatStreamAttribute.REPLY_TO_PARTICIPANT_IDENTITY];

	return isBoundedString(participantIdentity) &&
		typeof messageId === 'string' &&
		(isChatMessageIdOf(messageId, participantIdentity) || isSenderlessChatMessageId(messageId))
		? { messageId, participantIdentity }
		: undefined;
};

/** The mentions a text stream carries, when its attributes hold a well-formed list of them. */
export const mentionsOfAttributes = (attributes: Record<string, string>): MeetChatMessageMention[] | undefined =>
	mentionsFrom(safeJsonParse(attributes[MeetChatStreamAttribute.MENTIONS]));

/** A date a stream or a change carries, as a number or a decimal string, or `fallback` when it holds none. */
export const dateOf = (value: unknown, fallback: number): number =>
	(typeof value === 'number' || typeof value === 'string') && value !== '' && Number.isFinite(Number(value))
		? Number(value)
		: fallback;

export const isReactionChange = (change: unknown): change is MeetChatReactionChange => {
	const { messageId, sender, reaction, remove } = (change ?? {}) as Partial<MeetChatReactionChange>;

	return (
		typeof messageId === 'string' &&
		typeof sender === 'string' &&
		typeof remove === 'boolean' &&
		Object.values(MeetReaction).includes(reaction as MeetReaction)
	);
};

export const isEditChange = (change: unknown): change is MeetChatEditChange => {
	const { messageId, text } = (change ?? {}) as Partial<MeetChatEditChange>;

	return typeof messageId === 'string' && typeof text === 'string' && isChatTextValid(text);
};

export const isDeleteChange = (change: unknown): change is MeetChatDeleteChange => {
	const { messageId, sender } = (change ?? {}) as Partial<MeetChatDeleteChange>;

	return typeof messageId === 'string' && typeof sender === 'string';
};

/** The body of the text stream that says whether the participant is typing. */
export const typingBody = (typing: boolean): string => JSON.stringify({ typing });

export const isTypingChange = (change: unknown): change is { typing: boolean } =>
	typeof (change as { typing?: unknown } | null)?.typing === 'boolean';

/** The kind of topic and the body of the text stream a change travels in. */
export const streamOfChange = (change: PendingChange): [ChatTopicKind, string] => {
	if (isReaction(change)) {
		const { messageId, sender, reaction, remove } = change;

		return [
			ChatTopicKind.REACTION,
			JSON.stringify({ messageId, sender, reaction, remove } satisfies MeetChatReactionChange)
		];
	}

	if (isEdit(change)) {
		const { messageId, text, mentions, editDate } = change;

		return [
			ChatTopicKind.EDIT,
			JSON.stringify({ messageId, text, mentions, editDate } satisfies MeetChatEditChange)
		];
	}

	const { messageId, sender, deleteDate } = change;

	return [ChatTopicKind.DELETE, JSON.stringify({ messageId, sender, deleteDate } satisfies MeetChatDeleteChange)];
};

/** The type and the body of the frame that has the server store a message or a change. */
export const savingFrameOf = (item: Unconfirmed): [MeetChatSaveMessageType, unknown] => {
	if (!isPendingChange(item)) {
		const { files, ...message } = item;

		return [
			MeetChatSaveMessageType.SAVE,
			{ ...message, ...(files && { fileIds: files.map(({ fileId }) => fileId) }) } satisfies MeetChatSaveRequest
		];
	}

	if (isReaction(item)) return [MeetChatSaveMessageType.REACT, item satisfies MeetChatReactionChange];

	if (isEdit(item)) {
		const { changeId, messageId, channel, text, mentions, editDate } = item;

		return [
			MeetChatSaveMessageType.EDIT,
			{ changeId, messageId, ...(channel && { channel }), text, mentions, editDate } satisfies MeetChatEditChange
		];
	}

	return [MeetChatSaveMessageType.DELETE, item satisfies MeetChatDeleteChange];
};
