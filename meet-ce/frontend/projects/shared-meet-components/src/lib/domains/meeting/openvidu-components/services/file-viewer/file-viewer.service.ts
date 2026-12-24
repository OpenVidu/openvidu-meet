import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MeetChatChannel, MeetChatFile } from '@openvidu-meet/typings';
import { ChatMessage, presentFilesOf } from '../../models/chat.model';
import { keyOf } from '../chat/chat-channel-state';
import { ChatService } from '../chat/chat.service';
import { channelOf } from '../chat/chat-wire';
import { PanelService } from '../panel/panel.service';

/** The narrowest the viewer may be beside the column of videos; the area that cannot leave it this much is covered. */
const MIN_VIEWER_WIDTH = 480;
const MIN_COLUMN_WIDTH = 180;
const MAX_COLUMN_WIDTH = 280;

/**
 * The file the participant has open in the viewer, and where it was opened from: its message, whose other files the viewer
 * moves between, or the list of shared files, with the key of its message and its chat.
 */
type OpenFile = { fileId: string } & (
	| { message: ChatMessage; listed?: never }
	| { message?: never; listed: { file: MeetChatFile; key: string; channel: MeetChatChannel } }
);

/**
 * The file the participant has open in the viewer, for themselves alone. Opened from a message it closes when the message
 * is no longer in a chat the participant reads, or was deleted; opened from the list, which may hold the file of a message
 * the chat has not loaded, when its message is deleted or its chat is no longer read.
 * @internal
 */
@Service()
export class FileViewerService {
	private readonly chat = inject(ChatService);
	private readonly panel = inject(PanelService);

	private readonly opened = signal<OpenFile | undefined>(undefined);

	/** The files still there of the message that opened the viewer, or the one file the list opened. */
	readonly files = computed<readonly MeetChatFile[]>(() => {
		const { message, listed } = this.opened() ?? {};

		return message ? presentFilesOf(this.chat.filesOf(message)) : listed ? [listed.file] : [];
	});
	/** The position of the file on show among {@link files}. */
	readonly index = computed(() =>
		Math.max(
			this.files().findIndex(({ fileId }) => fileId === this.opened()?.fileId),
			0
		)
	);
	/** The file on show, `undefined` while the viewer is closed. */
	readonly file = computed(() => this.files()[this.index()]);

	/** Width in px of the area of the meeting video next to the side panel, which the meeting view measures. */
	readonly areaWidth = signal(0);
	/** Width in px of the column the videos are left in beside the viewer: a fifth of the area, within limits. */
	readonly columnWidth = computed(() =>
		Math.min(Math.max(Math.round(this.areaWidth() / 5), MIN_COLUMN_WIDTH), MAX_COLUMN_WIDTH)
	);
	/**
	 * Whether the open viewer sits beside the videos, which stay in a column on its left, instead of covering them: only
	 * where the side panel does not cover the meeting and the viewer keeps room for its content.
	 */
	readonly besideVideos = computed(
		() =>
			this.file() !== undefined &&
			!this.panel.coversMeeting() &&
			this.areaWidth() - this.columnWidth() >= MIN_VIEWER_WIDTH
	);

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
		this.chat.fileDeletionReceived$.pipe(takeUntilDestroyed()).subscribe(({ fileId }) => {
			if (this.opened()?.fileId === fileId) this.close();
		});
	}

	/** Opens the file of the message at that position among all it carries. */
	open(message: ChatMessage, index: number): void {
		const fileId = message.files?.[index]?.fileId;

		if (fileId) this.opened.set({ fileId, message });
	}

	/** Opens the file of the list of shared files alone, which is held by the message with `key` of the chat `channel`. */
	openListed(file: MeetChatFile, key: string, channel: MeetChatChannel): void {
		this.opened.set({ fileId: file.fileId, listed: { file, key, channel } });
	}

	/** Whether there is a file `step` places from the one on show: after it when 1, before it when -1. */
	hasFile(step: 1 | -1): boolean {
		const index = this.index() + step;

		return index >= 0 && index < this.files().length;
	}

	/** Moves to the file that follows the one on show, or the one before when `step` is negative; it stops at the ends. */
	move(step: 1 | -1): void {
		if (!this.hasFile(step)) return;

		const { fileId } = this.files()[this.index() + step];

		this.opened.update((opened) => ({ ...opened!, fileId }));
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
