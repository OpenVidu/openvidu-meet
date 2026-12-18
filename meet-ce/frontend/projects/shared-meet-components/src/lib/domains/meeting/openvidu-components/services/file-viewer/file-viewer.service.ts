import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { MeetChatFile } from '@openvidu-meet/typings';
import { ChatMessage } from '../../models/chat.model';
import { keyOf } from '../chat/chat-channel-state';
import { ChatService } from '../chat/chat.service';
import { channelOf } from '../chat/chat-wire';

/** The file of a message the participant has open, among the files of that message. */
interface OpenFile {
	message: ChatMessage;
	index: number;
}

/**
 * The file the participant has open in the viewer, for themselves alone: the files of the message that opened it, and
 * which of them it shows. It closes when the message is no longer in a chat the participant reads, or was deleted.
 * @internal
 */
@Service()
export class FileViewerService {
	private readonly chat = inject(ChatService);

	private readonly opened = signal<OpenFile | undefined>(undefined);

	/** The files of the message that opened the viewer. */
	readonly files = computed<readonly MeetChatFile[]>(() => this.opened()?.message.files ?? []);
	/** The position of the file on show among {@link files}. */
	readonly index = computed(() => this.opened()?.index ?? 0);
	/** The file on show, `undefined` while the viewer is closed. */
	readonly file = computed(() => this.files()[this.index()]);

	/** Closes the viewer when the message it shows leaves the chat the participant reads. */
	private readonly messageGoneEffect = effect(() => {
		const message = this.opened()?.message;

		if (message && !this.isShown(message)) untracked(() => this.close());
	});

	open(message: ChatMessage, index: number): void {
		if (message.files?.[index]) this.opened.set({ message, index });
	}

	/** Moves to the file that follows the one on show, or the one before when `step` is negative; it stops at the ends. */
	move(step: 1 | -1): void {
		this.opened.update((opened) => {
			const index = opened ? opened.index + step : 0;

			return opened && index >= 0 && index < this.files().length ? { ...opened, index } : opened;
		});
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
