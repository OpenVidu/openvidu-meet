import { DatePipe } from '@angular/common';
import { Component, computed, inject, linkedSignal, resource, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogClose, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetChatFileEntry } from '@openvidu-meet/typings';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { formatFileSize } from '../../../../shared/utils/format.utils';
import { FileContentComponent } from '../../../meeting/openvidu-components/components/file-viewer/file-content/file-content.component';
import type { FileViewerProblem } from '../../../meeting/openvidu-components/components/file-viewer/file-renderer';
import {
	chatFileKindOf,
	chatFilePlayerOf,
	chatFileViewKindOf
} from '../../../meeting/openvidu-components/models/chat.model';
import {
	FILE_CONTENT_SOURCE,
	FileContentSource
} from '../../../meeting/openvidu-components/models/file-content-source.model';
import { RoomFilesService } from '../../services/room-files.service';

export interface RoomFilePreviewData {
	roomId: string;
	/** The listed files that can be previewed, in the order of the list. */
	entries: MeetChatFileEntry[];
	/** The file shown first. */
	fileId: string;
	download: (entry: MeetChatFileEntry) => void;
	/** Asks to confirm the deletion of a file and calls `onDeleted` once it is deleted. */
	delete: (entry: MeetChatFileEntry, onDeleted: () => void) => void;
}

/** The renderers read the files of the room by their URL: no room that saves its chat encrypts them. */
const roomFileContentSource = (): FileContentSource => {
	const roomFiles = inject(RoomFilesService);
	const { roomId } = inject<RoomFilePreviewData>(MAT_DIALOG_DATA);

	const neverEncrypted = (): never => {
		throw new Error('The files of a saved chat are not encrypted');
	};

	return {
		encrypted: signal(false),
		decryptedBlob: neverEncrypted,
		pdfRange: neverEncrypted,
		isAvailable: (fileId) => roomFiles.isAvailable(roomId, fileId)
	};
};

/** Shows the files of a room one at a time over the room detail page. */
@Component({
	selector: 'ov-room-file-preview-dialog',
	imports: [
		DatePipe,
		MatButtonModule,
		MatDialogClose,
		MatIconModule,
		MatTooltipModule,
		TranslatePipe,
		FileContentComponent
	],
	templateUrl: './room-file-preview-dialog.component.html',
	styleUrl: './room-file-preview-dialog.component.scss',
	providers: [{ provide: FILE_CONTENT_SOURCE, useFactory: roomFileContentSource }],
	host: { '(keydown)': 'onKeydown($event)' }
})
export class RoomFilePreviewDialogComponent {
	protected readonly data = inject<RoomFilePreviewData>(MAT_DIALOG_DATA);
	private readonly dialogRef = inject(MatDialogRef<RoomFilePreviewDialogComponent>);
	private readonly roomFiles = inject(RoomFilesService);
	private readonly translateService = inject(TranslateService);

	protected readonly index = signal(this.data.entries.findIndex(({ file }) => file.fileId === this.data.fileId));
	protected readonly entry = computed(() => this.data.entries[this.index()]);
	/** The file on show in a list of one, so that each file gets content of its own. */
	protected readonly shown = computed(() => [this.entry()]);
	protected readonly kind = computed(() => chatFileKindOf(this.entry().file));
	protected readonly player = computed(() => chatFilePlayerOf(this.entry().file));
	protected readonly problem = linkedSignal<MeetChatFileEntry, FileViewerProblem | undefined>({
		source: this.entry,
		computation: () => undefined
	});
	/** How the file is laid out: a player, a sheet for text, a wider one for a table, or the whole space. */
	protected readonly layout = computed(() => {
		if (this.problem()) return 'fill';

		const viewKind = chatFileViewKindOf(this.entry().file);

		if (viewKind === 'image' || viewKind === 'pdf') return 'fill';

		return this.player() ?? (viewKind === 'csv' ? 'table' : 'sheet');
	});
	/** Built once the server has answered for the file, which renews an expired access token. */
	protected readonly url = resource({
		params: () => this.entry().file.fileId,
		loader: async ({ params: fileId, abortSignal }) => {
			const available = await this.roomFiles.isAvailable(this.data.roomId, fileId);

			if (!available && !abortSignal.aborted) this.problem.set('unavailable');

			return this.roomFiles.fileUrl(this.data.roomId, fileId);
		}
	});

	protected size(): string {
		return formatFileSize(this.entry().file.size, this.translateService.locale);
	}

	protected move(step: 1 | -1): void {
		this.index.update((index) => Math.min(Math.max(index + step, 0), this.data.entries.length - 1));
	}

	/** The arrow keys move between the files, except in a player, where they move through it. */
	protected onKeydown(event: KeyboardEvent): void {
		const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : undefined;

		if (!step || (event.target as HTMLElement).closest('video, audio')) return;

		this.move(step);
		event.preventDefault();
	}

	protected delete(): void {
		this.data.delete(this.entry(), () => this.dialogRef.close());
	}

	/** A player cannot say why it did not play, so the server is asked whether the file is still there. */
	protected async onPlayerError(): Promise<void> {
		const { fileId } = this.entry().file;

		this.problem.set((await this.roomFiles.isAvailable(this.data.roomId, fileId)) ? 'unreadable' : 'unavailable');
	}
}
