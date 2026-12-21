import { Component, computed, inject, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetChatFile } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { formatFileSize } from '../../../../../../../shared/utils/format.utils';
import { chatFileKindOf, chatFileViewKindOf } from '../../../../models/chat.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { ChatFilesService } from '../../../../services/chat/chat-files.service';

/**
 * A file of a chat message: its type, name and size, and the buttons that open it, when the viewer shows its type, and
 * download it.
 * @internal
 */
@Component({
	selector: 'ov-chat-file-card',
	imports: [MatIconModule, MatTooltipModule, TranslatePipe],
	templateUrl: './chat-file-card.component.html',
	styleUrl: './chat-file-card.component.scss'
})
export class ChatFileCardComponent {
	readonly file = input.required<MeetChatFile>();
	/** Whether the focus may reach the download button: only the message the list's tab stop is on. */
	readonly tabbable = input(true);
	/** The participant asked to open the file in the viewer. */
	readonly opened = output<void>();

	/** What the last download said: the file is no longer there, or the request failed. */
	readonly problem = signal<'unavailable' | 'failed' | undefined>(undefined);

	private readonly chatFiles = inject(ChatFilesService);
	private readonly translate = inject(TranslateService);

	readonly kind = computed(() => chatFileKindOf(this.file()));
	readonly canOpen = computed(() => chatFileViewKindOf(this.file()) !== undefined);
	/** What the card says of the file under its name: its type and its size. */
	readonly details = computed(() => {
		this.translate.translationsLoaded();

		const { label } = this.kind();
		const type = 'text' in label ? label.text : this.translate.translate(label.key);

		return `${type} · ${formatFileSize(this.file().sizeBytes, this.translate.locale)}`;
	});

	async download(): Promise<void> {
		this.problem.set(undefined);

		const result = await this.chatFiles.download(this.file());

		if (result !== 'saved') this.problem.set(result);
	}
}
