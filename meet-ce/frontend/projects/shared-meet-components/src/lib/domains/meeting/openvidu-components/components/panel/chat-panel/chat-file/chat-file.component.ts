import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MeetChatFile } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { formatFileSize } from '../../../../../../../shared/utils/format.utils';
import {
	ChatMessage,
	chatFileKindOf,
	chatFilePlayerOf,
	chatFileViewKindOf,
	hasChatFilePreview
} from '../../../../models/chat.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { ChatFilesService, fileReadProblemOf } from '../../../../services/chat/chat-files.service';
import { FileViewerService } from '../../../../services/file-viewer/file-viewer.service';
import { objectUrls } from '../../../../utils/object-urls';
import { ChatFileCardComponent, type ChatFileProblem } from '../chat-file-card/chat-file-card.component';

/**
 * A file of a chat message as it shows by its type: the preview of an image or a PDF, which opens the viewer, the player of
 * a video or an audio, or its card. A preview or a player that fails gives way to the card. In an encrypted meeting the
 * preview is decrypted to show it and a player downloads and decrypts the file when its play button is pressed.
 * @internal
 */
@Component({
	selector: 'ov-chat-file',
	imports: [ChatFileCardComponent, MatIconModule, NgTemplateOutlet, TranslatePipe],
	templateUrl: './chat-file.component.html',
	styleUrl: './chat-file.component.scss'
})
export class ChatFileComponent {
	readonly message = input.required<ChatMessage>();
	readonly file = input.required<MeetChatFile>();
	/** Whether the focus may reach the buttons of the file: only the message the list's tab stop is on. */
	readonly tabbable = input(true);

	private readonly chatFiles = inject(ChatFilesService);
	private readonly viewer = inject(FileViewerService);
	private readonly translate = inject(TranslateService);
	private readonly objectUrl = objectUrls();

	protected readonly encrypted = this.chatFiles.encrypted;
	private readonly failed = signal(false);
	/** What made the card replace the file, when it is something the card says. */
	protected readonly problem = signal<ChatFileProblem | undefined>(undefined);
	private readonly decryptedPreview = signal<string | undefined>(undefined);
	/** How much of an encrypted file has downloaded while its play button waits for it; `undefined` when it does not. */
	protected readonly downloaded = signal<number | undefined>(undefined);
	protected readonly percent = computed(() => Math.round((this.downloaded() ?? 0) * 100));
	/** The encrypted file, decrypted, that the player plays. */
	protected readonly playable = signal<string | undefined>(undefined);
	private download?: AbortController;

	/** What stands for the file in the message, once the preview or the player of its type has not failed. */
	readonly shape = computed<'preview' | 'video' | 'audio' | 'card'>(() => {
		if (this.failed() || this.file().deleteDate !== undefined) return 'card';

		return hasChatFilePreview(this.file()) ? 'preview' : (chatFilePlayerOf(this.file()) ?? 'card');
	});
	/** The preview of a PDF has a footer under the page, with its type, name and size, as the card has. */
	protected readonly isPdf = computed(() => chatFileViewKindOf(this.file()) === 'pdf');
	protected readonly kind = computed(() => chatFileKindOf(this.file()));
	protected readonly size = computed(() => {
		this.translate.translationsLoaded();

		return formatFileSize(this.file().size, this.translate.locale);
	});
	readonly previewUrl = computed(() =>
		this.encrypted() ? this.decryptedPreview() : this.chatFiles.previewUrl(this.file().fileId)
	);
	readonly fileUrl = computed(() =>
		this.encrypted() ? this.playable() : this.chatFiles.fileUrl(this.file().fileId)
	);

	constructor() {
		inject(DestroyRef).onDestroy(() => this.download?.abort());

		effect((onCleanup) => {
			if (!this.encrypted() || this.shape() !== 'preview') return;

			const abort = new AbortController();

			onCleanup(() => abort.abort());
			this.chatFiles.decryptedPreview(this.file(), abort.signal).then(
				(blob) => this.decryptedPreview.set(this.objectUrl(blob)),
				() => {
					if (!abort.signal.aborted) this.fail();
				}
			);
		});
	}

	open(): void {
		this.viewer.open(this.message(), this.message().files!.indexOf(this.file()));
	}

	fail(problem?: ChatFileProblem): void {
		this.problem.set(problem);
		this.failed.set(true);
	}

	/** Downloads and decrypts an encrypted file, which then plays. */
	async play(): Promise<void> {
		if (this.download) return;

		const abort = (this.download = new AbortController());

		this.downloaded.set(0);

		try {
			this.playable.set(
				this.objectUrl(
					await this.chatFiles.decryptedBlob(this.file(), (part) => this.downloaded.set(part), abort.signal)
				)
			);
		} catch (error) {
			if (!abort.signal.aborted) this.fail(fileReadProblemOf(error) ?? 'failed');
		} finally {
			this.downloaded.set(undefined);
			this.download = undefined;
		}
	}
}
