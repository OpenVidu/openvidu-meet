import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, model, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MeetChatFile } from '@openvidu-meet/typings';
import { chatFileViewKindOf } from '../../../models/chat.model';
import { TranslatePipe } from '../../../pipes/translate.pipe';
import { CsvViewerComponent } from '../csv-viewer/csv-viewer.component';
import { FileViewerProblem } from '../file-renderer';
import { ImageViewerComponent } from '../image-viewer/image-viewer.component';
import { MarkdownViewerComponent } from '../markdown-viewer/markdown-viewer.component';
import { PdfViewerComponent } from '../pdf-viewer/pdf-viewer.component';
import { TextViewerComponent } from '../text-viewer/text-viewer.component';

/** What is told of each problem, by translation key. */
const PROBLEM_KEYS: Record<FileViewerProblem, string> = {
	unavailable: 'PANEL.CHAT.FILE_UNAVAILABLE',
	'too-large': 'FILE_VIEWER.TOO_LARGE',
	unreadable: 'FILE_VIEWER.CANNOT_SHOW',
	undecryptable: 'PANEL.CHAT.FILE_UNDECRYPTABLE'
};

/**
 * The content of one file as its renderer shows it, or why it cannot be shown. Each renderer is loaded the first time a
 * file of its type is shown, and reads the file from the {@link FILE_CONTENT_SOURCE} above this component. A component
 * serves one file: whoever places it creates another for the next one.
 * @internal
 */
@Component({
	selector: 'ov-file-content',
	imports: [
		MatIconModule,
		NgTemplateOutlet,
		TranslatePipe,
		CsvViewerComponent,
		ImageViewerComponent,
		MarkdownViewerComponent,
		PdfViewerComponent,
		TextViewerComponent
	],
	templateUrl: './file-content.component.html',
	styleUrl: './file-content.component.scss'
})
export class FileContentComponent {
	readonly file = input.required<MeetChatFile>();
	readonly url = input.required<string>();
	/** What keeps the file from being shown, which whoever places the component may also set. */
	readonly problem = model<FileViewerProblem>();
	readonly downloadRequested = output<void>();

	protected readonly kind = computed(() => chatFileViewKindOf(this.file()));
	protected readonly problemKeys = PROBLEM_KEYS;
	protected readonly unreadable = { $implicit: PROBLEM_KEYS.unreadable };
}
