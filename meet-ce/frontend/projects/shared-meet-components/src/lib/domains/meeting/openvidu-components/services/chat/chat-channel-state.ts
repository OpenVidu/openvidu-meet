import { computed, signal } from '@angular/core';
import type {
	MeetChatChannel,
	MeetChatFile,
	MeetChatMessageMention,
	MeetChatMessageSender,
	MeetChatMessageReaction
} from '@openvidu-meet/typings';
import { TYPING_EXPIRY_MS, type ChatMessage } from '../../models/chat.model';

/** The reactions the server serves, by `messageKey` of the message that has them. */
type ServedReactions = ReadonlyMap<string, readonly MeetChatMessageReaction[]>;

/** The text and mentions of a message that was edited, and when. */
export interface MessageEdit {
	text: string;
	mentions?: MeetChatMessageMention[];
	editedAt: number;
}

/** The edits the server serves, by `messageKey` of the message that has one. */
type ServedEdits = ReadonlyMap<string, MessageEdit>;

/** When a message was deleted, and by whom. */
export interface MessageDeletion {
	deletedAt: number;
	deletedBy: MeetChatMessageSender;
}

/** The deletions the server serves, by `messageKey` of the message that was deleted. */
type ServedDeletions = ReadonlyMap<string, MessageDeletion>;

/** When each file that was deleted on its own was, by `fileId`. */
type ServedFileDeletions = ReadonlyMap<string, number>;

/** What the server serves for the messages of a page of the history. */
export interface Served {
	reactions: ServedReactions;
	edits: ServedEdits;
	deletions: ServedDeletions;
	fileDeletions: ServedFileDeletions;
}

/** Why a file attached to a message is not going with it. */
export type DraftFileReason =
	| { kind: 'too-large'; size: number; limitBytes?: number }
	| { kind: 'type' }
	| { kind: 'empty' }
	| { kind: 'content' }
	| { kind: 'failed' };

/** A file that cannot go in a message, for `reason`. */
export class FileRefusedError extends Error {
	constructor(readonly reason: DraftFileReason) {
		super(`The file is refused: ${reason.kind}`);
	}
}

/**
 * Where the preview of an attached file is: being made in the browser, uploading, uploaded, or not going with the file
 * (it has none, it could not be made or it failed to upload).
 */
export type DraftFilePreview = 'making' | 'uploading' | 'done' | 'none';

/** A file attached to the message being written: still uploading, uploaded, or kept out of the message by `reason`. */
export interface DraftFile {
	id: string;
	file: File;
	/** `refused` can never go with the message, `failed` can go again after trying to upload it once more. */
	status: 'uploading' | 'uploaded' | 'failed' | 'refused';
	preview: DraftFilePreview;
	/** How many bytes the server has received while it uploads. */
	loaded: number;
	reason?: DraftFileReason;
	/** The file as the server holds it, once uploaded. */
	uploaded?: MeetChatFile;
}

/** Whether a file of the message is still on its way: it or its preview uploads, or the preview is being made. */
export const isDraftFileBusy = ({ status, preview }: DraftFile): boolean =>
	status === 'uploading' || preview === 'making' || preview === 'uploading';

/** What the panel showed when the connection was lost: where the messages missed meanwhile go, and what to look for. */
export interface ConnectionGap {
	after?: ChatMessage;
	shown: Set<string>;
}

export const messageKey = (identity: string | undefined, messageId: string): string => `${identity}|${messageId}`;

export const keyOf = (message: ChatMessage): string | undefined =>
	message.messageId === undefined ? undefined : messageKey(message.identity, message.messageId);

const NO_REACTIONS: readonly MeetChatMessageReaction[] = [];

/** A copy of the map where each key holds what `served` holds for it, or nothing when it holds nothing. */
const withServed = <T>(map: ReadonlyMap<string, T>, keys: string[], served: ReadonlyMap<string, T>) => {
	const next = new Map(map);

	for (const key of keys) {
		const value = served.get(key);

		if (value) next.set(key, value);
		else next.delete(key);
	}

	return next;
};

/** A copy of the map without the key. */
const without = <T>(map: ReadonlyMap<string, T>, key: string) => new Map([...map].filter(([entry]) => entry !== key));

/**
 * What the browser holds of one chat: its messages with their reactions, edits and deletions, the pages of its history,
 * what the participant has not read, and what waits for the history to be in place.
 */
export class ChatChannelState {
	private readonly shown = signal<ChatMessage[]>([]);
	private readonly reactionMap = signal<ServedReactions>(new Map());
	private readonly editMap = signal<ServedEdits>(new Map());
	private readonly deleteMap = signal<ServedDeletions>(new Map());
	private readonly fileDeleteMap = signal<ServedFileDeletions>(new Map());
	private readonly pageToken = signal<string | undefined>(undefined);
	private readonly loadingPage = signal(false);
	private readonly firstLoaded = signal(false);
	private readonly arrivedWhileClosed = signal<readonly ChatMessage[]>([]);
	private readonly mentionsWhileClosed = signal<readonly ChatMessage[]>([]);
	private readonly typingIdentities = signal<readonly string[]>([]);
	private readonly typingExpiry = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly draftFiles = signal<readonly DraftFile[]>([]);
	private readonly sendingDraft = signal(false);
	private readonly sendFailure = signal(false);

	/** The messages shown, by sender and id. */
	private readonly byKey = computed(() => {
		const index = new Map<string, ChatMessage>();

		for (const message of this.shown()) {
			const key = keyOf(message);

			if (key !== undefined && !index.has(key)) index.set(key, message);
		}

		return index;
	});

	/** The messages of the chat, in the order they are shown. */
	readonly messages = this.shown.asReadonly();
	/** The reactions of the messages shown, by message: read them through {@link reactionsOf}. */
	readonly reactions = this.reactionMap.asReadonly();
	/** Whether a page of the history is loading, the first one included. */
	readonly loading = this.loadingPage.asReadonly();
	/** Whether the first page of the history was loaded, or its loading failed. */
	readonly firstPageLoaded = this.firstLoaded.asReadonly();
	/** The token of the next older page of the history, none when the history holds no more. */
	readonly nextPageToken = this.pageToken.asReadonly();
	/** Whether the history holds messages older than the ones shown. */
	readonly hasEarlierMessages = computed(() => this.pageToken() !== undefined);
	/** How many messages of other participants arrived live while the chat was closed, deleted ones not counted. */
	readonly unreadCount = computed(
		() => this.arrivedWhileClosed().filter((message) => !this.isDeleted(message)).length
	);
	/** Whether an unread message, one that is not deleted, mentions the participant. */
	readonly hasUnreadMention = computed(() => this.mentionsWhileClosed().some((message) => !this.isDeleted(message)));

	/** The files attached to the message being written, in the order they were attached. */
	readonly files = this.draftFiles.asReadonly();
	/** Whether the message with files is being sent, while which the draft of the chat cannot be changed. */
	readonly sending = this.sendingDraft.asReadonly();
	/** Whether the last message sent from the draft did not go, and its text and files were kept. */
	readonly sendFailed = this.sendFailure.asReadonly();
	/**
	 * Whether the draft may be sent: none is being sent and every file that goes with it has uploaded, with its preview
	 * when it has one, or was refused.
	 */
	readonly readyToSend = computed(
		() =>
			!this.sendingDraft() && !this.draftFiles().some((file) => file.status === 'failed' || isDraftFileBusy(file))
	);

	/** Who is typing in the chat, by identity, in the order they started. */
	readonly typing = this.typingIdentities.asReadonly();

	/** Changes received before the history they may belong to is in place, applied quietly once it is. */
	waiting: ((quiet: boolean) => unknown)[] = [];
	gap?: ConnectionGap;
	/** What the participant typed in the input of this chat and did not send, and whom it mentions by identity. */
	draft = '';
	draftMentions = new Map<string, MeetChatMessageMention>();
	/** The identifier the message being written will carry, given when its first file is attached. */
	draftMessageId?: string;
	noticedDifferentKeys = new Set<string>();
	joinNoticed = false;

	constructor(readonly channel: MeetChatChannel) {}

	/** The message of the sender the chat shows with that id. */
	messageOf(messageId: string, sender: string | undefined): ChatMessage | undefined {
		const message = this.byKey().get(messageKey(sender, messageId));

		return message?.identity === sender ? message : undefined;
	}

	/** Whether the chat shows a message with the sender and id of this one. */
	shows(message: ChatMessage): boolean {
		const key = keyOf(message);

		return key !== undefined && this.byKey().has(key);
	}

	/** The reactions of a message, in the order each was first added. */
	reactionsOf(message: ChatMessage): readonly MeetChatMessageReaction[] {
		const key = keyOf(message);

		return (key !== undefined && this.reactionMap().get(key)) || NO_REACTIONS;
	}

	/** The text of a message: the one it was sent with, or the one of its last edit; none once it is deleted. */
	textOf(message: ChatMessage): string {
		if (this.isDeleted(message)) return '';

		const key = keyOf(message);

		return (key !== undefined && this.editMap().get(key)?.text) || message.message;
	}

	/** Who the message mentions: the ones it was sent with, or the ones of its last edit; none once it is deleted. */
	mentionsOf(message: ChatMessage): readonly MeetChatMessageMention[] | undefined {
		if (this.isDeleted(message)) return undefined;

		const key = keyOf(message);
		const edit = key === undefined ? undefined : this.editMap().get(key);

		return edit ? edit.mentions : message.mentions;
	}

	/** When the message was last edited, in milliseconds since epoch, or `undefined` when it never was. */
	editedAtOf(message: ChatMessage): number | undefined {
		const key = keyOf(message);

		return key === undefined ? undefined : this.editMap().get(key)?.editedAt;
	}

	/** When and by whom the message was deleted, or `undefined` when it was not. */
	deletionOf(message: ChatMessage): MessageDeletion | undefined {
		const key = keyOf(message);

		return key === undefined ? undefined : this.deleteMap().get(key);
	}

	isDeleted(message: ChatMessage): boolean {
		return this.deletionOf(message) !== undefined;
	}

	/** The files the message carries, in order, those deleted on their own as deleted entries. */
	filesOf(message: ChatMessage): MeetChatFile[] | undefined {
		const deletions = this.fileDeleteMap();

		return message.files?.map((file) => {
			const deleteDate = deletions.get(file.fileId);

			return deleteDate === undefined
				? file
				: { fileId: file.fileId, name: '', mimeType: '', size: 0, deleteDate };
		});
	}

	append(message: ChatMessage): void {
		this.shown.update((messages) => [...messages, message]);
	}

	/** Sets the reactions of a message, or removes them when it has none. */
	setReactions(key: string, reactions: readonly MeetChatMessageReaction[]): void {
		this.reactionMap.update((map) => {
			const next = new Map(map);

			if (reactions.length > 0) next.set(key, reactions);
			else next.delete(key);

			return next;
		});
	}

	setEdit(key: string, edit: MessageEdit): void {
		this.editMap.update((map) => new Map(map).set(key, edit));
	}

	/** A deleted message loses its reactions and its edit. */
	setDeletion(key: string, deletion: MessageDeletion): void {
		this.deleteMap.update((map) => new Map(map).set(key, deletion));
		this.reactionMap.update((map) => without(map, key));
		this.editMap.update((map) => without(map, key));
	}

	setFileDeletion(fileId: string, deleteDate: number): void {
		this.fileDeleteMap.update((map) => new Map(map).set(fileId, deleteDate));
	}

	/**
	 * Puts a page of the history, newest first, above the messages shown, which it does not repeat, and gives each message
	 * of the page, shown or not, what the server serves for it.
	 */
	prepend(page: ChatMessage[], served: Served, nextPageToken: string | undefined): void {
		const earlier = this.notShown(page);

		this.pageToken.set(nextPageToken);
		this.shown.update((messages) => [...earlier, ...messages]);
		this.serve(page, served);
	}

	/** Puts the messages stored since `gap` began, newest first, where it began, and what the server serves for `fetched`. */
	fill(gap: ConnectionGap, missed: ChatMessage[], fetched: ChatMessage[], served: Served): void {
		this.shown.update((messages) => {
			const at = gap.after ? messages.indexOf(gap.after) + 1 : 0;

			return [...messages.slice(0, at), ...this.notShown(missed, messages), ...messages.slice(at)];
		});
		this.serve(fetched, served);
	}

	/** Gives each message the reactions, the edit and the deletion the server serves for it, none when it serves none. */
	serve(messages: ChatMessage[], { reactions, edits, deletions, fileDeletions }: Served): void {
		const keys = messages.map(keyOf) as string[];

		this.fileDeleteMap.update((map) => new Map([...map, ...fileDeletions]));

		this.reactionMap.update((map) => withServed(map, keys, reactions));
		this.editMap.update((map) => withServed(map, keys, edits));
		this.deleteMap.update((map) => withServed(map, keys, deletions));
	}

	addFile(file: DraftFile): void {
		this.draftFiles.update((files) => [...files, file]);
	}

	fileOf(id: string): DraftFile | undefined {
		return this.draftFiles().find((file) => file.id === id);
	}

	/** Changes an attached file; a file already removed stays removed. */
	updateFile(id: string, changes: Partial<DraftFile>): void {
		this.draftFiles.update((files) => files.map((file) => (file.id === id ? { ...file, ...changes } : file)));
	}

	removeFile(id: string): void {
		this.draftFiles.update((files) => files.filter((file) => file.id !== id));

		if (this.draftFiles().length === 0) this.draftMessageId = undefined;
	}

	setSending(sending: boolean): void {
		this.sendingDraft.set(sending);
	}

	setSendFailed(failed: boolean): void {
		this.sendFailure.set(failed);
	}

	clearFiles(): void {
		this.draftFiles.set([]);
		this.draftMessageId = undefined;
	}

	setLoading(loading: boolean): void {
		this.loadingPage.set(loading);
	}

	setFirstPageLoaded(): void {
		this.firstLoaded.set(true);
	}

	/** Notes where the panel stands, with the messages shown that the server has: those unconfirmed are not. */
	startGap(unconfirmed: ReadonlySet<string>): void {
		const messages = this.shown();

		this.gap = {
			after: messages.at(-1),
			shown: new Set(
				messages.map(keyOf).filter((key): key is string => key !== undefined && !unconfirmed.has(key))
			)
		};
	}

	markUnread(message: ChatMessage): void {
		this.arrivedWhileClosed.update((arrived) => [...arrived, message]);
	}

	markRead(message: ChatMessage): void {
		const key = keyOf(message);
		this.arrivedWhileClosed.update((arrived) => arrived.filter((unread) => keyOf(unread) !== key));
	}

	clearUnread(): void {
		this.arrivedWhileClosed.set([]);
	}

	markUnreadMention(message: ChatMessage): void {
		this.mentionsWhileClosed.update((unread) => [...unread, message]);
	}

	clearUnreadMentions(): void {
		this.mentionsWhileClosed.set([]);
	}

	/** A participant is typing until they say they stopped or {@link TYPING_EXPIRY_MS} pass without their saying it again. */
	setTyping(identity: string, typing: boolean): void {
		clearTimeout(this.typingExpiry.get(identity));
		this.typingExpiry.delete(identity);

		if (typing) {
			this.typingExpiry.set(
				identity,
				setTimeout(() => this.setTyping(identity, false), TYPING_EXPIRY_MS)
			);
		}

		this.typingIdentities.update((identities) =>
			typing
				? identities.includes(identity)
					? identities
					: [...identities, identity]
				: identities.filter((typist) => typist !== identity)
		);
	}

	clearTyping(): void {
		this.typingExpiry.forEach(clearTimeout);
		this.typingExpiry.clear();
		this.typingIdentities.set([]);
	}

	/** Forgets the meeting's messages and what depends on them, so the next meeting starts with an empty chat. */
	reset(): void {
		this.shown.set([]);
		this.reactionMap.set(new Map());
		this.editMap.set(new Map());
		this.deleteMap.set(new Map());
		this.fileDeleteMap.set(new Map());
		this.pageToken.set(undefined);
		this.loadingPage.set(false);
		this.firstLoaded.set(false);
		this.clearUnread();
		this.clearUnreadMentions();
		this.clearTyping();
		this.waiting = [];
		this.gap = undefined;
		this.draft = '';
		this.draftMentions = new Map();
		this.clearFiles();
		this.sendingDraft.set(false);
		this.sendFailure.set(false);
		this.noticedDifferentKeys.clear();
		this.joinNoticed = false;
	}

	/** Of messages from the history, newest first, the ones `shown` does not hold yet, oldest first. */
	private notShown(messages: ChatMessage[], shown = this.shown()): ChatMessage[] {
		const keys = new Set(shown.map(keyOf));

		return messages.filter((message) => !keys.has(keyOf(message)!)).reverse();
	}
}
