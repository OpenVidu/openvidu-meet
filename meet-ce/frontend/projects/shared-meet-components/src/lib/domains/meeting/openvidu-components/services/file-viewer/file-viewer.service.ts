import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MeetChatChannel, MeetChatFile } from '@openvidu-meet/typings';
import { ChatMessage } from '../../models/chat.model';
import { keyOf } from '../chat/chat-channel-state';
import { ChatService } from '../chat/chat.service';
import { channelOf } from '../chat/chat-wire';

/**
 * The files the participant has open in the viewer and which of them it shows: those of the message that opened it, or
 * the one file of the list of shared files, with the key of its message and its chat.
 */
interface OpenFile {
	files: readonly MeetChatFile[];
	index: number;
	message?: ChatMessage;
	listed?: { key: string; channel: MeetChatChannel };
}

/**
 * The file the participant has open in the viewer, for themselves alone. Opened from a message it closes when the message
 * is no longer in a chat the participant reads, or was deleted; opened from the list, which may hold the file of a message
 * the chat has not loaded, when its message is deleted or its chat is no longer read.
 * @internal
 */
@Service()
export class FileViewerService {
	private readonly chat = inject(ChatService);

	private readonly opened = signal<OpenFile | undefined>(undefined);

	/** The files of the message that opened the viewer, or the one file the list opened. */
	readonly files = computed<readonly MeetChatFile[]>(() => this.opened()?.files ?? []);
	/** The position of the file on show among {@link files}. */
	readonly index = computed(() => this.opened()?.index ?? 0);
	/** The file on show, `undefined` while the viewer is closed. */
	readonly file = computed(() => this.files()[this.index()]);

	/** Closes the viewer when the message it shows leaves the chat the participant reads. */
	private readonly messageGoneEffect = effect(() => {
		const { message, listed } = this.opened() ?? {};

		if (message ? !this.isShown(message) : listed && !this.chat.readableChannels().includes(listed.channel)) {
			untracked(() => this.close());
		}
	});

	constructor() {
		this.chat.deletionReceived$.pipe(takeUntilDestroyed()).subscribe(({ key }) => {
			if (this.opened()?.listed?.key === key) this.close();
		});
	}

	open(message: ChatMessage, index: number): void {
		if (message.files?.[index]) this.opened.set({ files: message.files, index, message });
	}

	/** Opens the file of the list of shared files alone, which is held by the message with `key` of the chat `channel`. */
	openListed(file: MeetChatFile, key: string, channel: MeetChatChannel): void {
		this.opened.set({ files: [file], index: 0, listed: { key, channel } });
	}

	/** Whether there is a file `step` places from the one on show: after it when 1, before it when -1. */
	hasFile(step: 1 | -1): boolean {
		const index = this.index() + step;

		return index >= 0 && index < this.files().length;
	}

	/** Moves to the file that follows the one on show, or the one before when `step` is negative; it stops at the ends. */
	move(step: 1 | -1): void {
		if (this.hasFile(step)) this.opened.update((opened) => ({ ...opened!, index: opened!.index + step }));
	}

	close(): void {
		this.opened.set(undefined);
	}

	private isShown(message: ChatMessage): boolean {
		const channel = channelOf(message);
		const key = keyOf(message);

		return (
			this.chat.readableChannels().includes(channel) &&
			!this.chat.isDeleted(message) &&
			!!this.chat
				.stateOf(channel)
				?.messages()
				.some((shown) => shown === message || (key !== undefined && keyOf(shown) === key))
		);
	}
}
