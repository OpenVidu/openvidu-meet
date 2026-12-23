import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetChatFile } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { formatFileSize } from '../../../../../../../shared/utils/format.utils';
import { chatFileKindOf, chatFileViewKindOf } from '../../../../models/chat.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { ChatFilesService, type FileDownloadResult } from '../../../../services/chat/chat-files.service';

/** What a file of the chat could not do: it is gone, it does not decrypt, or the request failed. */
export type ChatFileProblem = Exclude<FileDownloadResult, 'saved'>;

/** What the card and the list of files tell of each problem, by translation key. */
export const CHAT_FILE_PROBLEM_KEYS: Record<ChatFileProblem, string> = {
	unavailable: 'PANEL.CHAT.FILE_UNAVAILABLE',
	undecryptable: 'PANEL.CHAT.FILE_UNDECRYPTABLE',
	failed: 'PANEL.CHAT.FILE_DOWNLOAD_FAILED'
};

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

	/** What stopped reading the file before the card showed. */
	readonly readProblem = input<ChatFileProblem>();

	/** What the last download or read said: the file is no longer there, it cannot be decrypted or the request failed. */
	readonly problem = linkedSignal<ChatFileProblem | undefined>(() => this.readProblem());

	protected readonly problemKeys = CHAT_FILE_PROBLEM_KEYS;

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
