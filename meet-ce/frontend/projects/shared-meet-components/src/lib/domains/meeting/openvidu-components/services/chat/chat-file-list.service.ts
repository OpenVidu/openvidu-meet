import { computed, inject, Service, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
	MEET_CHAT_FILE_TYPE_MIME_TYPES,
	MeetChatChannel,
	MeetChatFileEntry,
	MeetChatFileType
} from '@openvidu-meet/typings';
import type { ILogger } from '../../../../../shared/models/logger.model';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { ChatMessage } from '../../models/chat.model';
import { messageKey } from './chat-channel-state';
import { channelOf } from './chat-wire';
import { ChatHistoryService } from './chat-history.service';
import { ChatService } from './chat.service';

/** The `messageKey` of the message that carries the file of an entry. */
export const fileEntryKeyOf = ({ participantIdentity, messageId }: MeetChatFileEntry): string =>
	messageKey(participantIdentity, messageId);

const entriesOf = (message: ChatMessage): MeetChatFileEntry[] =>
	(message.files ?? []).map((file) => ({
		file,
		messageId: message.messageId!,
		participantIdentity: message.identity ?? '',
		participantName: message.participantName,
		sendDate: message.sentAt
	}));

/**
 * The files of the chat whose list the participant has open, newest first, of the type they chose. Where the chat
 * is saved and shows its history they come from the server, a page at a time, with the ones the chat received since
 * on top; elsewhere they are those of the messages the participant received, decrypted in an encrypted meeting.
 * @internal
 */
@Service()
export class ChatFileListService {
	private readonly chat = inject(ChatService);
	private readonly history = inject(ChatHistoryService);
	private readonly log: ILogger = inject(LoggerService).get('ChatFileListService');

	private readonly channelOpen = signal<MeetChatChannel | undefined>(undefined);
	private readonly typeChosen = signal<MeetChatFileType | undefined>(undefined);
	private readonly fromServer = signal(false);
	private readonly stored = signal<readonly MeetChatFileEntry[]>([]);
	private readonly nextToken = signal<string | undefined>(undefined);
	private readonly firstPageLoaded = signal(false);
	private readonly loadingPage = signal(false);
	private readonly loadFailed = signal(false);
	private readonly deleted = signal<ReadonlySet<string>>(new Set());
	private readonly arrived = signal<ReadonlySet<string>>(new Set());
	/** Changes each time the list is opened or its filter changes, so an answer that arrives later is discarded. */
	private generation = 0;

	/** The chat whose list is open, `undefined` while none is. */
	readonly channel = this.channelOpen.asReadonly();
	/** The type the list is filtered by, `undefined` for all. */
	readonly type = this.typeChosen.asReadonly();
	/** Whether a page is loading from the server. */
	readonly loading = this.loadingPage.asReadonly();
	/** Whether the last page could not be loaded. */
	readonly failed = this.loadFailed.asReadonly();
	/** Whether the server holds more files than the list shows. */
	readonly hasMore = computed(() => this.nextToken() !== undefined);

	/** The files of the list, newest first. */
	readonly entries = computed<readonly MeetChatFileEntry[]>(() => {
		const channel = this.channelOpen();

		if (!channel || (this.fromServer() && !this.firstPageLoaded())) return [];

		const type = this.typeChosen();
		const state = this.chat.stateOf(channel);
		const stored = this.stored();
		const storedIds = new Set(stored.map(({ file }) => file.fileId));
		const newest = stored[0]?.sendDate ?? -Infinity;
		const arrived = this.arrived();
		const received = [...(state?.messages() ?? [])]
			.reverse()
			.filter((message) => !message.notice && message.messageId !== undefined && !state?.isDeleted(message))
			.flatMap(entriesOf)
			.filter(
				(entry) =>
					(entry.sendDate >= newest || arrived.has(fileEntryKeyOf(entry))) &&
					!storedIds.has(entry.file.fileId) &&
					(!type || MEET_CHAT_FILE_TYPE_MIME_TYPES[type].includes(entry.file.mimeType))
			);
		const deleted = this.deleted();

		return [...received, ...stored].filter((entry) => !deleted.has(fileEntryKeyOf(entry)));
	});

	constructor() {
		this.chat.deletionReceived$.pipe(takeUntilDestroyed()).subscribe(({ channel, key }) => {
			if (channel === this.channelOpen()) this.deleted.update((keys) => new Set(keys).add(key));
		});
		this.chat.newMessage$.pipe(takeUntilDestroyed()).subscribe((message) => {
			if (channelOf(message) === this.channelOpen() && message.files?.length && message.messageId !== undefined)
				this.arrived.update((keys) =>
					new Set(keys).add(messageKey(message.identity ?? '', message.messageId!))
				);
		});
	}

	/** Opens the list of a chat, with every type of file. */
	open(channel: MeetChatChannel): void {
		this.deleted.set(new Set());
		this.arrived.set(new Set());
		this.channelOpen.set(channel);
		this.fromServer.set(this.chat.showsHistory());
		this.filterBy(undefined);
	}

	close(): void {
		this.generation++;
		this.channelOpen.set(undefined);
		this.stored.set([]);
	}

	/** Shows the files of one type, or every file when `type` is absent, from the first page. */
	filterBy(type: MeetChatFileType | undefined): void {
		this.generation++;
		this.typeChosen.set(type);
		this.stored.set([]);
		this.nextToken.set(undefined);
		this.firstPageLoaded.set(false);
		this.loadingPage.set(false);
		this.loadFailed.set(false);

		if (this.fromServer()) void this.loadNext();
	}

	/** Loads the next page, when the server holds one and none is loading or failed. */
	loadMore(): void {
		if (this.fromServer() && this.hasMore() && !this.loadingPage() && !this.loadFailed()) void this.loadNext();
	}

	/** Loads again the page that could not be loaded. */
	retry(): void {
		if (this.loadFailed()) void this.loadNext();
	}

	private async loadNext(): Promise<void> {
		const generation = this.generation;

		this.loadingPage.set(true);
		this.loadFailed.set(false);

		try {
			const { items, pagination } = await this.history.fetchFilesPage(
				this.channelOpen()!,
				this.typeChosen(),
				this.nextToken()
			);

			if (generation !== this.generation) return;

			this.stored.update((stored) => [...stored, ...items]);
			this.nextToken.set(pagination.isTruncated ? pagination.nextPageToken : undefined);
			this.firstPageLoaded.set(true);
		} catch (error) {
			if (generation !== this.generation) return;

			this.log.w('Could not load the files of the chat:', error);
			this.loadFailed.set(true);
		}

		this.loadingPage.set(false);
	}
}
