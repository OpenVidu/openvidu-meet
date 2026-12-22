import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, ElementRef, inject, linkedSignal, OnDestroy, viewChild } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetChatFile } from '@openvidu-meet/typings';
import { chatFileViewKindOf } from '../../models/chat.model';
import { TranslatePipe } from '../../pipes/translate.pipe';
import { ChatFilesService } from '../../services/chat/chat-files.service';
import { FileViewerService } from '../../services/file-viewer/file-viewer.service';
import { FileViewerProblem, focusUnlessElsewhere } from './file-renderer';
import { CsvViewerComponent } from './csv-viewer/csv-viewer.component';
import { ImageViewerComponent } from './image-viewer/image-viewer.component';
import { MarkdownViewerComponent } from './markdown-viewer/markdown-viewer.component';
import { PdfViewerComponent } from './pdf-viewer/pdf-viewer.component';
import { TextViewerComponent } from './text-viewer/text-viewer.component';

/** What the viewer tells of each problem, by translation key. */
const PROBLEM_KEYS: Record<FileViewerProblem, string> = {
	unavailable: 'PANEL.CHAT.FILE_UNAVAILABLE',
	'too-large': 'FILE_VIEWER.TOO_LARGE',
	unreadable: 'FILE_VIEWER.CANNOT_SHOW',
	undecryptable: 'PANEL.CHAT.FILE_UNDECRYPTABLE'
};

/**
 * The viewer of the files of the chat, in the area of the video of the meeting (beside the column the videos are left in,
 * or over them) and for the participant who opened it alone. Each renderer is loaded the first time a file of its type is
 * shown.
 * @internal
 */
@Component({
	selector: 'ov-file-viewer',
	imports: [
		MatIconModule,
		MatTooltipModule,
		NgTemplateOutlet,
		TranslatePipe,
		CsvViewerComponent,
		ImageViewerComponent,
		MarkdownViewerComponent,
		PdfViewerComponent,
		TextViewerComponent
	],
	templateUrl: './file-viewer.component.html',
	styleUrl: './file-viewer.component.scss'
})
export class FileViewerComponent implements OnDestroy {
	protected readonly viewer = inject(FileViewerService);
	private readonly chatFiles = inject(ChatFilesService);
	private readonly root = viewChild<ElementRef<HTMLElement>>('root');

	protected readonly file = this.viewer.file;
	protected readonly position = computed(() => ({
		index: this.viewer.index() + 1,
		total: this.viewer.files().length
	}));
	/** The file on show in a list of one, so that each file gets a renderer of its own. */
	protected readonly shown = computed(() => {
		const file = this.file();

		return file ? [file] : [];
	});
	protected readonly kind = computed(() => (this.file() ? chatFileViewKindOf(this.file()!) : undefined));
	/** What kept the file on show from being shown; forgotten when another file is shown. */
	protected readonly problem = linkedSignal<MeetChatFile | undefined, FileViewerProblem | undefined>({
		source: this.file,
		computation: () => undefined
	});
	protected readonly problemKeys = PROBLEM_KEYS;
	protected readonly unreadable = { $implicit: PROBLEM_KEYS.unreadable };
	protected readonly downloadFailed = linkedSignal<MeetChatFile | undefined, boolean>({
		source: this.file,
		computation: () => false
	});

	constructor() {
		effect((onCleanup) => {
			const root = this.root()?.nativeElement;

			if (!root) return;

			const opener = (root.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;

			root.focus();
			onCleanup(() => {
				if (opener?.isConnected) opener.focus();
			});
		});

		effect(() => {
			this.file();
			this.problem();

			const root = this.root()?.nativeElement;

			if (root) focusUnlessElsewhere(root);
		});
	}

	ngOnDestroy(): void {
		this.viewer.close();
	}

	protected url(file: MeetChatFile): string {
		return this.chatFiles.fileUrl(file.fileId);
	}

	protected async download(file: MeetChatFile): Promise<void> {
		this.downloadFailed.set(false);

		const result = await this.chatFiles.download(file);

		if (result === 'unavailable' || result === 'undecryptable') this.problem.set(result);
		else this.downloadFailed.set(result === 'failed');
	}

	/** An arrow with no file in its direction is left to the page, which scrolls the content. */
	protected onKeydown(event: KeyboardEvent): void {
		const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : undefined;

		if (event.key === 'Escape') this.viewer.close();
		else if (step && this.viewer.hasFile(step)) this.viewer.move(step);
		else return;

		event.preventDefault();
	}
}
