import { Component, computed, inject, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { formatFileSize } from '../../../../../../../shared/utils/format.utils';
import { chatFileKindOf } from '../../../../models/chat.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { DraftFile, isDraftFileBusy } from '../../../../services/chat/chat-channel-state';

/** A file of the message being written, as a row shows it. */
interface AttachmentRow {
	file: DraftFile;
	chip: string;
	tone: string;
	/** How much of the file the server has received, in whole percent. */
	percent: number;
	/** Whether the file or its preview is still on its way, which keeps the message from going. */
	busy: boolean;
	/** What the row says under the name. */
	status: string;
}

/**
 * The files attached to the message being written: each with its upload progress, or the reason it is kept out of the
 * message, and the buttons to retry or remove it.
 * @internal
 */
@Component({
	selector: 'ov-chat-attachments',
	imports: [MatIconModule, MatTooltipModule, TranslatePipe],
	templateUrl: './chat-attachments.component.html',
	styleUrl: './chat-attachments.component.scss'
})
export class ChatAttachmentsComponent {
	readonly files = input.required<readonly DraftFile[]>();
	/** Whether the files cannot be changed now, because the message is being sent. */
	readonly disabled = input(false);
	readonly retried = output<string>();
	readonly removed = output<string>();

	private readonly translate = inject(TranslateService);

	readonly rows = computed<AttachmentRow[]>(() => {
		this.translate.translationsLoaded();

		return this.files().map((file) => {
			const { chip, tone } = chatFileKindOf({ name: file.file.name, mimeType: file.file.type });

			const busy = isDraftFileBusy(file);

			return {
				file,
				chip,
				tone,
				percent: file.file.size > 0 ? Math.floor((file.loaded / file.file.size) * 100) : 0,
				busy,
				status: this.statusOf(file, busy)
			};
		});
	});

	private statusOf({ status, file, loaded, reason }: DraftFile, busy: boolean): string {
		const locale = this.translate.locale;
		const size = formatFileSize(file.size, locale);

		if (busy) {
			return this.translate.translate('PANEL.CHAT.FILE_UPLOADING', {
				loaded: formatFileSize(loaded, locale),
				total: size
			});
		}

		if (status === 'uploaded') return this.translate.translate('PANEL.CHAT.FILE_READY', { size });

		switch (reason?.kind) {
			case 'too-large':
				return reason.limitBytes === undefined
					? this.translate.translate('PANEL.CHAT.FILE_TOO_LARGE_SHORT', { size })
					: this.translate.translate('PANEL.CHAT.FILE_TOO_LARGE', {
							size,
							limit: formatFileSize(reason.limitBytes, locale)
						});
			case 'type':
				return this.translate.translate('PANEL.CHAT.FILE_TYPE_NOT_ALLOWED');
			case 'empty':
				return this.translate.translate('PANEL.CHAT.FILE_EMPTY');
			case 'content':
				return this.translate.translate('PANEL.CHAT.FILE_CONTENT_MISMATCH');
			default:
				return this.translate.translate('PANEL.CHAT.FILE_UPLOAD_FAILED');
		}
	}
}
