import type {
	MeetChatMessageReaction,
	MeetChatMessageReactionParticipant,
	MeetChatMessageReplyTo,
	MeetParticipantType,
	MeetReaction
} from '@openvidu-meet/typings';

/**
 * @internal
 */
export const MAX_CHAT_MESSAGE_LENGTH = 500;

/**
 * Longest text stream, in characters, a reaction change may have: its two identifiers, the reaction and a flag.
 * @internal
 */
export const MAX_CHAT_REACTION_LENGTH = 1_000;

/**
 * Longest text stream, in characters, an edit may have: an identifier and a text of at most
 * {@link MAX_CHAT_MESSAGE_LENGTH} characters, each of which JSON may spell with up to six.
 * @internal
 */
export const MAX_CHAT_EDIT_LENGTH = 4_000;

/**
 * Longest text stream, in characters, a deletion may have: its two identifiers.
 * @internal
 */
export const MAX_CHAT_DELETE_LENGTH = 1_000;

/**
 * Longest `messageId` or `participantIdentity` of a reply, in characters.
 * @internal
 */
export const MAX_CHAT_REPLY_ID_LENGTH = 256;

/**
 * The text a chat message is typed with: runs of spaces collapse into one.
 * @internal
 */
export const normalizeChatText = (text: string): string => text.replace(/ +(?= )/g, '');

/**
 * Whether a normalized text may be a chat message: not blank and within {@link MAX_CHAT_MESSAGE_LENGTH}.
 * @internal
 */
export const isChatTextValid = (text: string): boolean => text.trim() !== '' && text.length <= MAX_CHAT_MESSAGE_LENGTH;

/**
 * @internal
 */
export interface ChatMessage {
	isLocal: boolean;
	participantName: string;
	message: string;
	/** Milliseconds since epoch: the stored send date of a loaded message, the arrival or send time of a live one. */
	sentAt: number;
	/** Identifier of the message: the sender's client gives it, the server gives it to a system message. */
	messageId?: string;
	/** Identity the sender had in the meeting. */
	identity?: string;
	/** How the sender joined the meeting; absent on a system message and a notice. */
	type?: MeetParticipantType;
	/** Whether the sender no longer has access to the room. */
	formerMember?: boolean;
	/** The meeting a loaded message was sent in; absent for the current meeting's messages. */
	meeting?: ChatMeeting;
	/** The message this one replies to, as it was sent: the quote is resolved against the messages shown. */
	replyTo?: MeetChatMessageReplyTo;
	/** Set on a message the integrator sent through the REST API, which no participant wrote. */
	system?: true;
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
	type?: MeetParticipantType;
	/** Whether the sender holds `chatAdmin` and `chatRead`, as the server last wrote it in their metadata. */
	canAdminChat?: boolean;
}

/**
 * The reactions of a message after one participant adds or removes one of theirs, or `reactions` itself when
 * that changes nothing: adding what they already have and removing what they do not have are no-ops.
 * Reactions keep the order each was first added in, and so do the participants of one.
 *
 * @internal
 */
export function withReaction(
	reactions: readonly MeetChatMessageReaction[],
	reaction: MeetReaction,
	participant: MeetChatMessageReactionParticipant,
	remove: boolean
): readonly MeetChatMessageReaction[] {
	const current = reactions.find((entry) => entry.reaction === reaction);
	const has =
		current?.participants.some(
			({ participantIdentity }) => participantIdentity === participant.participantIdentity
		) ?? false;

	if (has === !remove) return reactions;

	if (!remove) {
		return current
			? reactions.map((entry) =>
					entry === current ? { ...entry, participants: [...entry.participants, participant] } : entry
				)
			: [...reactions, { reaction, participants: [participant] }];
	}

	const participants = current!.participants.filter(
		({ participantIdentity }) => participantIdentity !== participant.participantIdentity
	);

	return participants.length > 0
		? reactions.map((entry) => (entry === current ? { ...entry, participants } : entry))
		: reactions.filter((entry) => entry !== current);
}
