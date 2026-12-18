import { Component, computed, inject, input, signal } from '@angular/core';
import { MeetChatFile } from '@openvidu-meet/typings';
import { ChatMessage, chatFilePlayerOf, hasChatFilePreview } from '../../../../models/chat.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { ChatFilesService } from '../../../../services/chat/chat-files.service';
import { FileViewerService } from '../../../../services/file-viewer/file-viewer.service';
import { ChatFileCardComponent } from '../chat-file-card/chat-file-card.component';

/**
 * A file of a chat message as it shows by its type: the preview of an image or a PDF, which opens the viewer, the player of
 * a video or an audio, or its card. A preview or a player that fails gives way to the card.
 * @internal
 */
@Component({
	selector: 'ov-chat-file',
	imports: [ChatFileCardComponent, TranslatePipe],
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

	private readonly failed = signal(false);

	/** What stands for the file in the message, once the preview or the player of its type has not failed. */
	readonly shape = computed<'preview' | 'video' | 'audio' | 'card'>(() => {
		if (this.failed()) return 'card';

		return hasChatFilePreview(this.file()) ? 'preview' : (chatFilePlayerOf(this.file()) ?? 'card');
	});
	readonly previewUrl = computed(() => this.chatFiles.previewUrl(this.file().fileId));
	readonly fileUrl = computed(() => this.chatFiles.fileUrl(this.file().fileId));

	open(): void {
		this.viewer.open(this.message(), this.message().files!.indexOf(this.file()));
	}

	fail(): void {
		this.failed.set(true);
	}
}
