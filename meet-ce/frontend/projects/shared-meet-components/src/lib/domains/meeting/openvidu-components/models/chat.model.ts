import {
	fileExtensionOf,
	MEET_CHAT_MAX_FILES,
	type MeetChatChannel,
	type MeetChatFile,
	type MeetChatMessageMention,
	type MeetChatMessageReaction,
	type MeetChatMessageReactionParticipant,
	type MeetChatMessageReplyTo,
	type MeetParticipantType,
	type MeetReaction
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
 * Longest participant identity or participant name a reply or a mention names, in characters.
 * @internal
 */
export const MAX_CHAT_PARTICIPANT_FIELD_LENGTH = 256;

/**
 * Most mentions a message may carry.
 * @internal
 */
export const MAX_CHAT_MENTIONS = 50;

/**
 * Largest list of mentions a message may carry, in bytes of UTF-8 JSON: about half the 15,000 bytes of the header of a
 * LiveKit text stream, which also holds the rest of the message's attributes and one identity per reader.
 * @internal
 */
export const MAX_CHAT_MENTIONS_BYTES = 8_192;

/**
 * Longest text stream, in characters, an edit may have: an identifier, a text of at most
 * {@link MAX_CHAT_MESSAGE_LENGTH} characters, each of which JSON may spell with up to six, and its mentions.
 * @internal
 */
export const MAX_CHAT_EDIT_LENGTH = 4_000 + MAX_CHAT_MENTIONS_BYTES;

/**
 * Longest text stream, in characters, a deletion may have: its two identifiers.
 * @internal
 */
export const MAX_CHAT_DELETE_LENGTH = 1_000;

/**
 * Longest text stream, in characters, a typing change may have: `{"typing":false}`.
 * @internal
 */
export const MAX_CHAT_TYPING_LENGTH = 100;

/** How often a participant who is typing says so again, so who joins meanwhile sees it and a lost connection ends it. */
export const TYPING_RENEWAL_MS = 2_500;

/** How long the participant leaves the input untouched before they no longer count as typing. */
export const TYPING_PAUSE_MS = 5_000;

/** How long after its last renewal a participant stops counting as typing for those who read the chat. */
export const TYPING_EXPIRY_MS = 6_000;

/** The translation key and parameters of what says who is typing, for the names in the order they started. */
export const typingNoticeOf = (
	names: readonly string[]
): { key: string; params?: Record<string, string> } | undefined => {
	if (names.length === 0) return undefined;

	if (names.length === 1) return { key: 'PANEL.CHAT.TYPING_ONE', params: { name: names[0] } };

	if (names.length === 2) return { key: 'PANEL.CHAT.TYPING_TWO', params: { first: names[0], second: names[1] } };

	return { key: 'PANEL.CHAT.TYPING_SEVERAL' };
};

/**
 * The text a chat message is typed with: runs of spaces collapse into one and the edges are trimmed.
 * @internal
 */
export const normalizeChatText = (text: string): string => text.trim().replace(/ +(?= )/g, '');

/**
 * Whether a normalized text may be a chat message: not blank and within {@link MAX_CHAT_MESSAGE_LENGTH}.
 * @internal
 */
export const isChatTextValid = (text: string): boolean => text.trim() !== '' && text.length <= MAX_CHAT_MESSAGE_LENGTH;

const MAX_BIG_EMOJI = 3;
let emojiTools: { segmenter: Intl.Segmenter; emoji: RegExp } | null | undefined;

const getEmojiTools = () => {
	if (emojiTools === undefined) {
		try {
			emojiTools = { segmenter: new Intl.Segmenter(), emoji: new RegExp('^\\p{RGI_Emoji}$', 'v') };
		} catch {
			emojiTools = null;
		}
	}

	return emojiTools;
};

/**
 * Whether the text is one to three emoji and nothing else, spaces aside, which a message shows at double size. A flag,
 * a keycap, a family and a skin tone are one emoji each; a text-style `©` is not an emoji. Always false in a browser
 * that cannot tell graphemes or emoji apart.
 * @internal
 */
export const isOnlyEmoji = (text: string): boolean => {
	const tools = getEmojiTools();

	if (!tools) return false;

	let count = 0;

	for (const { segment } of tools.segmenter.segment(text.replace(/\s/g, ''))) {
		if (++count > MAX_BIG_EMOJI || !tools.emoji.test(segment)) return false;
	}

	return count > 0;
};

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
	/** The chat the message belongs to, `all` when absent. */
	channel?: MeetChatChannel;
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
	/** Who the message mentions as it was sent: an edit replaces them. */
	mentions?: MeetChatMessageMention[];
	/** The files the message carries, in order. */
	files?: MeetChatFile[];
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

/** The `@` and the name a mention is written with in a text. */
const mentionTextOf = (mention: MeetChatMessageMention): string =>
	mention.type === 'all' ? '@all' : `@${mention.participantName}`;

/** Letters, digits and the underscore, which a mention may not touch in a text. */
const WORD_CHARACTER = '[\\p{L}\\p{N}_]';

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The expression that finds each of the `@name` texts, whole, in a text. */
const mentionPattern = (names: string[]): RegExp =>
	new RegExp(
		`(?<!${WORD_CHARACTER})(${names
			.map(escapeRegExp)
			.sort((a, b) => b.length - a.length)
			.join('|')})(?!${WORD_CHARACTER})`,
		'gu'
	);

/**
 * Whether the text holds the `@name` of the mention, as a word of its own: not the start of a longer name or the end
 * of an address.
 * @internal
 */
export const textHoldsMention = (text: string, mention: MeetChatMessageMention): boolean =>
	mentionPattern([mentionTextOf(mention)]).test(text);

/**
 * Whether the value is a non-empty string of at most {@link MAX_CHAT_PARTICIPANT_FIELD_LENGTH} characters, as an identity or a
 * name a reply or a mention names is.
 * @internal
 */
export const isBoundedString = (value: unknown): value is string =>
	typeof value === 'string' && value !== '' && value.length <= MAX_CHAT_PARTICIPANT_FIELD_LENGTH;

/**
 * Whether the value is a mention as a message may carry it: everyone in its chat, or a participant with their identity and
 * a name of at most {@link MAX_CHAT_PARTICIPANT_FIELD_LENGTH} characters each.
 * @internal
 */
export const isChatMention = (value: unknown): value is MeetChatMessageMention => {
	const { type, participantIdentity, participantName } = (value ?? {}) as Record<string, unknown>;

	return (
		type === 'all' ||
		(type === 'participant' && isBoundedString(participantIdentity) && isBoundedString(participantName))
	);
};

const withinMentionBudget = (mentions: readonly MeetChatMessageMention[]): boolean =>
	new TextEncoder().encode(JSON.stringify(mentions)).length <= MAX_CHAT_MENTIONS_BYTES;

/**
 * Whether the value is a list of at most {@link MAX_CHAT_MENTIONS} mentions, each well formed, within
 * {@link MAX_CHAT_MENTIONS_BYTES} once normalized.
 * @internal
 */
export const isChatMentionList = (value: unknown): value is MeetChatMessageMention[] =>
	Array.isArray(value) &&
	value.length <= MAX_CHAT_MENTIONS &&
	value.every(isChatMention) &&
	withinMentionBudget(normalizeMentions(value));

/**
 * The mentions with duplicates collapsed and each entry in the field order of the wire.
 * @internal
 */
export const normalizeMentions = (mentions: readonly MeetChatMessageMention[] = []): MeetChatMessageMention[] => {
	const unique = new Map<string, MeetChatMessageMention>();

	for (const mention of mentions) {
		const ordered: MeetChatMessageMention =
			mention.type === 'all'
				? { type: 'all' }
				: {
						type: 'participant',
						participantIdentity: mention.participantIdentity,
						participantName: mention.participantName
					};

		unique.set(JSON.stringify(ordered), ordered);
	}

	return [...unique.values()];
};

/**
 * Whether two lists of mentions are the same once normalized, a missing list being an empty one.
 * @internal
 */
export const sameMentions = (
	a: readonly MeetChatMessageMention[] | undefined,
	b: readonly MeetChatMessageMention[] | undefined
): boolean => JSON.stringify(normalizeMentions(a)) === JSON.stringify(normalizeMentions(b));

/**
 * The mentions a participant sent: the well-formed entries, normalized, of a list of at most
 * {@link MAX_CHAT_MENTIONS} within {@link MAX_CHAT_MENTIONS_BYTES}; `undefined` for anything else, a larger list or
 * one that holds none.
 * @internal
 */
export const mentionsFrom = (value: unknown): MeetChatMessageMention[] | undefined => {
	if (!Array.isArray(value) || value.length > MAX_CHAT_MENTIONS) return undefined;

	const mentions = normalizeMentions(value.filter(isChatMention));

	return mentions.length > 0 && withinMentionBudget(mentions) ? mentions : undefined;
};

/**
 * The remote participants a text of a chat may mention: those who read it and have a name and an identity a mention
 * can carry.
 * @internal
 */
export const mentionableReaders = <
	T extends { identity: string; name?: string; chatAccessIn(channel: MeetChatChannel): { read: boolean } }
>(
	participants: readonly T[],
	channel: MeetChatChannel
): T[] =>
	participants.filter(
		(reader) =>
			reader.chatAccessIn(channel).read && isBoundedString(reader.name) && isBoundedString(reader.identity)
	);

/** An `@` that touches no word before it, followed by the run of characters an identity holds. */
const WRITTEN_MENTION = new RegExp(`(?<!${WORD_CHARACTER})@([a-z0-9_-]+)`, 'gu');

/**
 * A text the identities after `@` of which are written as the names of the readers they belong to, with the mentions
 * the text holds: `@all` mentions everyone in the chat and stays as written; an `@` that names no reader stays too.
 * @internal
 */
export const writeMentions = (
	text: string,
	readers: readonly { identity: string; name?: string }[]
): { text: string; mentions: MeetChatMessageMention[] } => {
	const nameOf = new Map(readers.map(({ identity, name }) => [identity, name]));
	const mentions: MeetChatMessageMention[] = [];
	const written = text.replace(WRITTEN_MENTION, (mentioned, identity: string) => {
		if (identity === 'all') {
			mentions.push({ type: 'all' });

			return mentioned;
		}

		const name = nameOf.get(identity);

		if (name === undefined) return mentioned;

		mentions.push({ type: 'participant', participantIdentity: identity, participantName: name });

		return `@${name}`;
	});

	return { text: written, mentions: normalizeMentions(mentions) };
};

/**
 * The text, as HTML the links of which are found, with the `@name` of each mention wrapped in a `mention` span, but
 * inside a link.
 * @internal
 */
export const highlightMentions = (html: string, mentions: readonly MeetChatMessageMention[] | undefined): string => {
	if (!html || !mentions?.length) return html;

	const pattern = mentionPattern(mentions.map((mention) => escapeHtml(mentionTextOf(mention))));

	return html
		.split(/(<a\b.*?<\/a>)/s)
		.map((part, index) => (index % 2 ? part : part.replace(pattern, '<span class="mention">$1</span>')))
		.join('');
};

/**
 * A plain text, as HTML, with the `@name` of each mention wrapped in a `mention` span.
 * @internal
 */
export const highlightMentionsInText = (
	text: string,
	mentions: readonly MeetChatMessageMention[] | undefined
): string => highlightMentions(escapeHtml(text), mentions);

/**
 * Whether the value is a file of a message as the wire carries it: its identifier, its name, its type and its size.
 * @internal
 */
export const isChatFile = (value: unknown): value is MeetChatFile => {
	const { fileId, name, mimeType, size } = (value ?? {}) as Record<string, unknown>;

	return (
		isBoundedString(fileId) &&
		isBoundedString(name) &&
		isBoundedString(mimeType) &&
		typeof size === 'number' &&
		Number.isSafeInteger(size) &&
		size >= 0
	);
};

/**
 * The files a message shows: the well-formed entries of the first {@link MEET_CHAT_MAX_FILES}; `undefined` for anything
 * else or when none is.
 * @internal
 */
export const chatFilesFrom = (value: unknown): MeetChatFile[] | undefined => {
	const files = Array.isArray(value) ? value.filter(isChatFile).slice(0, MEET_CHAT_MAX_FILES) : [];

	return files.length > 0 ? files : undefined;
};

/** How a type of file looks in a card: the letters of its chip, its color and how it is called. */
export interface ChatFileKind {
	/** What the chip holds: the extension in capitals. */
	chip: string;
	tone: 'pdf' | 'word' | 'sheet' | 'slides' | 'media' | 'plain';
	/** The name of the type as it is written in every language, or the translation key of it. */
	label: { text: string } | { key: string };
}

const KIND_OF_EXTENSION: Record<string, Pick<ChatFileKind, 'tone' | 'label'>> = {
	pdf: { tone: 'pdf', label: { text: 'PDF' } },
	docx: { tone: 'word', label: { text: 'Word' } },
	odt: { tone: 'word', label: { text: 'OpenDocument' } },
	xlsx: { tone: 'sheet', label: { text: 'Excel' } },
	ods: { tone: 'sheet', label: { text: 'OpenDocument' } },
	csv: { tone: 'sheet', label: { text: 'CSV' } },
	pptx: { tone: 'slides', label: { text: 'PowerPoint' } },
	odp: { tone: 'slides', label: { text: 'OpenDocument' } },
	md: { tone: 'plain', label: { text: 'Markdown' } },
	txt: { tone: 'plain', label: { key: 'PANEL.CHAT.FILE_KIND_TEXT' } },
	zip: { tone: 'plain', label: { text: 'ZIP' } }
};

const KIND_OF_MIME_PREFIX: [string, Pick<ChatFileKind, 'tone' | 'label'>][] = [
	['image/', { tone: 'media', label: { key: 'PANEL.CHAT.FILE_KIND_IMAGE' } }],
	['video/', { tone: 'media', label: { key: 'PANEL.CHAT.FILE_KIND_VIDEO' } }],
	['audio/', { tone: 'media', label: { key: 'PANEL.CHAT.FILE_KIND_AUDIO' } }]
];

/**
 * The kind a file of a message shows as, by its extension and then by the start of its type.
 * @internal
 */
export const chatFileKindOf = ({ name, mimeType }: Pick<MeetChatFile, 'name' | 'mimeType'>): ChatFileKind => {
	const extension = fileExtensionOf(name);
	const known =
		KIND_OF_EXTENSION[extension] ?? KIND_OF_MIME_PREFIX.find(([prefix]) => mimeType.startsWith(prefix))?.[1];

	return {
		chip: extension.slice(0, 4).toUpperCase() || 'FILE',
		...(known ?? { tone: 'plain', label: { key: 'PANEL.CHAT.FILE_KIND_FILE' } })
	};
};

/** What the viewer shows a file as. */
export type ChatFileViewKind = 'image' | 'pdf' | 'markdown' | 'text' | 'csv';

const VIEW_KIND_OF_EXTENSION: Record<string, ChatFileViewKind> = {
	png: 'image',
	jpg: 'image',
	jpeg: 'image',
	gif: 'image',
	webp: 'image',
	pdf: 'pdf',
	md: 'markdown',
	txt: 'text',
	csv: 'csv'
};

/**
 * What the viewer shows a file as, by its extension; `undefined` for the types it does not show.
 * @internal
 */
export const chatFileViewKindOf = ({ name }: Pick<MeetChatFile, 'name'>): ChatFileViewKind | undefined =>
	VIEW_KIND_OF_EXTENSION[fileExtensionOf(name)];

/**
 * Whether a file has a preview made when it is attached: the images and the PDF the viewer shows.
 * @internal
 */
export const hasChatFilePreview = (file: Pick<MeetChatFile, 'name'>): boolean => {
	const kind = chatFileViewKindOf(file);

	return kind === 'image' || kind === 'pdf';
};

/**
 * The player a file of a message has, by the start of its type; `undefined` when it has none.
 * @internal
 */
export const chatFilePlayerOf = ({ mimeType }: Pick<MeetChatFile, 'mimeType'>): 'video' | 'audio' | undefined =>
	mimeType.startsWith('video/') ? 'video' : mimeType.startsWith('audio/') ? 'audio' : undefined;

/**
 * The files of a message that are still there: those not deleted on their own.
 * @internal
 */
export const presentFilesOf = (files: readonly MeetChatFile[] | undefined): MeetChatFile[] =>
	(files ?? []).filter(({ deleteDate }) => deleteDate === undefined);

/**
 * What stands for a message with no text where its text does: the name of the first file it still has and how many more,
 * or that the file was deleted when it has none left; empty when it never had a file.
 * @internal
 */
export const filesSummaryOf = (
	files: readonly MeetChatFile[] | undefined,
	translate: (key: string, params?: Record<string, string | number>) => string
): string => {
	if (!files?.length) return '';

	const [first, ...others] = presentFilesOf(files);

	if (!first) return translate('PANEL.CHAT.FILE_DELETED');

	return others.length === 0
		? first.name
		: translate('PANEL.CHAT.FILES_SUMMARY', { name: first.name, count: others.length });
};
