import {
	afterRenderEffect,
	Component,
	computed,
	DestroyRef,
	effect,
	ElementRef,
	inject,
	input,
	signal,
	untracked,
	viewChild
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetChatChannel, MeetChatFileType } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import {
	daysUntil,
	formatFileSize,
	formatShortDate,
	formatTimeOfDay
} from '../../../../../../../shared/utils/format.utils';
import { chatFileKindOf, chatFileViewKindOf } from '../../../../models/chat.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import {
	ChatFileListService,
	fileEntryKeyOf,
	type ListedChatFile
} from '../../../../services/chat/chat-file-list.service';
import { ChatFilesService } from '../../../../services/chat/chat-files.service';
import { ChatService } from '../../../../services/chat/chat.service';
import { FileViewerService } from '../../../../services/file-viewer/file-viewer.service';
import { CHAT_FILE_PROBLEM_KEYS, type ChatFileProblem } from '../chat-file-card/chat-file-card.component';

/** The distance from the end of the list, in pixels, at which the next page is asked for. */
const LOAD_MORE_DISTANCE_PX = 120;

/** The filters of the list, by the translation key of each. */
const FILTERS: { type?: MeetChatFileType; key: string }[] = [
	{ key: 'PANEL.CHAT.FILES_FILTER_ALL' },
	{ type: 'documents', key: 'PANEL.CHAT.FILES_FILTER_DOCUMENTS' },
	{ type: 'images', key: 'PANEL.CHAT.FILES_FILTER_IMAGES' },
	{ type: 'multimedia', key: 'PANEL.CHAT.FILES_FILTER_MULTIMEDIA' }
];

/**
 * The list of the files shared in a chat, newest first, which the participant filters by type, opens in the viewer when it
 * can show them and downloads.
 * @internal
 */
@Component({
	selector: 'ov-chat-file-list',
	imports: [MatIconModule, MatProgressSpinnerModule, MatTooltipModule, TranslatePipe],
	templateUrl: './chat-file-list.component.html',
	styleUrl: './chat-file-list.component.scss'
})
export class ChatFileListComponent {
	readonly channel = input.required<MeetChatChannel>();

	protected readonly list = inject(ChatFileListService);
	protected readonly savesChat = inject(ChatService).savesChat;
	private readonly chatFiles = inject(ChatFilesService);
	private readonly viewer = inject(FileViewerService);
	private readonly translate = inject(TranslateService);
	private readonly scroll = viewChild<ElementRef<HTMLElement>>('scroll');

	protected readonly filters = FILTERS;
	protected readonly problemKeys = CHAT_FILE_PROBLEM_KEYS;
	/** What the last download of each file, by `fileId`, said, when it did not save it. */
	protected readonly problems = signal<ReadonlyMap<string, ChatFileProblem>>(new Map());

	protected readonly rows = computed(() => {
		this.translate.translationsLoaded();

		return this.list.entries().map((entry) => ({
			entry,
			kind: chatFileKindOf(entry.file),
			canOpen: chatFileViewKindOf(entry.file) !== undefined,
			details: `${entry.sender.participantName ?? ''} · ${this.whenOf(entry.sendDate)} · ${formatFileSize(entry.file.size, this.translate.locale)}`
		}));
	});

	constructor() {
		effect(() => {
			const channel = this.channel();

			untracked(() => this.list.open(channel));
		});
		inject(DestroyRef).onDestroy(() => this.list.close());
		afterRenderEffect(() => {
			this.list.entries();

			const scroll = this.scroll()?.nativeElement;

			if (scroll && scroll.scrollHeight <= scroll.clientHeight) this.list.loadMore();
		});
	}

	protected onScroll(): void {
		const { scrollHeight, scrollTop, clientHeight } = this.scroll()!.nativeElement;

		if (scrollHeight - scrollTop - clientHeight <= LOAD_MORE_DISTANCE_PX) this.list.loadMore();
	}

	protected open(entry: ListedChatFile): void {
		this.viewer.openListed(entry.file, fileEntryKeyOf(entry), this.channel());
	}

	protected async download({ file }: ListedChatFile): Promise<void> {
		this.problems.update((problems) => new Map([...problems].filter(([fileId]) => fileId !== file.fileId)));

		const result = await this.chatFiles.download(file);

		if (result !== 'saved') this.problems.update((problems) => new Map(problems).set(file.fileId, result));
	}

	/** The time of a message of today, and the date and time of any other. */
	private whenOf(sendDate: number): string {
		const locale = this.translate.locale;
		const now = new Date();
		const time = formatTimeOfDay(sendDate, locale);

		return daysUntil(sendDate, now) === 0 ? time : `${formatShortDate(sendDate, now, locale)}, ${time}`;
	}
}
