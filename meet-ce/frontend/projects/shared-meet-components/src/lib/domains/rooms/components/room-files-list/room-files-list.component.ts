import { Clipboard } from '@angular/cdk/clipboard';
import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
	MEET_CHAT_FILES_BULK_MAX,
	MeetChatChannel,
	MeetChatFileEntry,
	MeetChatFileType,
	MeetRoomConfig
} from '@openvidu-meet/typings';
import { SkeletonRowsComponent } from '../../../../shared/components/skeleton-rows/skeleton-rows.component';
import { ListSelection } from '../../../../shared/models/list-selection';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { DialogService } from '../../../../shared/services/dialog.service';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { LoggerService } from '../../../../shared/services/logger.service';
import { NotificationService } from '../../../../shared/services/notification.service';
import { parseBulkDeleteError } from '../../../../shared/utils/bulk-delete.utils';
import { formatFileSize } from '../../../../shared/utils/format.utils';
import {
	chatFileKindOf,
	chatFilePlayerOf,
	chatFileViewKindOf
} from '../../../meeting/openvidu-components/models/chat.model';
import { UsersUiUtils } from '../../../users/utils/ui';
import { RoomsMaterialSymbol } from '../../icons/rooms-material-symbols';
import { RoomFilesService } from '../../services/room-files.service';
import { deleteRoomFilesDialogPreset } from '../../utils/dialog-presets';
import type { RoomFilePreviewData } from '../room-file-preview-dialog/room-file-preview-dialog.component';

/** What narrows the list of files of a room; `''` narrows nothing. */
export interface RoomFilesFilter {
	name: string;
	type: MeetChatFileType | '';
	channel: MeetChatChannel | '';
}

export const NO_ROOM_FILES_FILTER: RoomFilesFilter = { name: '', type: '', channel: '' };

interface EmptyState {
	icon: RoomsMaterialSymbol;
	title: string;
	subtitle: string;
	hint?: string;
	editRoom?: boolean;
}

/**
 * The files of the saved chat of a room, with what whoever manages the room does with them: find, preview, download and
 * delete them. The page that places it holds the files and loads them.
 */
@Component({
	selector: 'ov-room-files-list',
	imports: [
		DatePipe,
		MatButtonModule,
		MatButtonToggleModule,
		MatCheckboxModule,
		MatFormFieldModule,
		MatIconModule,
		MatInputModule,
		MatMenuModule,
		MatTableModule,
		MatTooltipModule,
		SkeletonRowsComponent,
		TranslatePipe
	],
	templateUrl: './room-files-list.component.html',
	styleUrl: './room-files-list.component.scss'
})
export class RoomFilesListComponent {
	private readonly roomFiles = inject(RoomFilesService);
	private readonly dialogService = inject(DialogService);
	private readonly notificationService = inject(NotificationService);
	private readonly translateService = inject(TranslateService);
	private readonly clipboard = inject(Clipboard);
	private readonly dialog = inject(MatDialog);
	private readonly log = inject(LoggerService).get('OpenVidu Meet - RoomFilesListComponent');

	readonly roomId = input.required<string>();
	readonly files = input.required<MeetChatFileEntry[]>();
	readonly filters = input<RoomFilesFilter>(NO_ROOM_FILES_FILTER);
	/** The settings of the room, which say why it has no files. */
	readonly config = input<MeetRoomConfig>();
	readonly loading = input(false);
	readonly showLoadMore = input(false);
	readonly canEditRoom = input(true);

	readonly filtersChange = output<RoomFilesFilter>();
	readonly loadMore = output<void>();
	readonly refresh = output<void>();
	/** The `fileId`s of the files that were deleted. */
	readonly deleted = output<string[]>();
	readonly editRoom = output<void>();

	/** What is in the search box, applied with Enter or the search button. */
	protected readonly search = linkedSignal(() => this.filters().name);
	protected readonly filtered = computed(() => Object.values(this.filters()).some(Boolean));
	protected readonly emptyState = computed((): EmptyState => {
		const config = this.config();

		if (config && (!config.chat.enabled || !config.chat.persist || config.e2ee.enabled)) {
			return {
				icon: 'history_toggle_off',
				title: 'ROOMS.FILES.EMPTY_NOT_KEPT_TITLE',
				subtitle: 'ROOMS.FILES.EMPTY_NOT_KEPT_SUBTITLE',
				hint: config.e2ee.enabled ? undefined : 'ROOMS.FILES.EMPTY_NOT_KEPT_HINT',
				editRoom: true
			};
		}

		if (config && !config.file.enabled) {
			return {
				icon: 'block',
				title: 'ROOMS.FILES.EMPTY_SHARING_OFF_TITLE',
				subtitle: 'ROOMS.FILES.EMPTY_SHARING_OFF_SUBTITLE',
				editRoom: true
			};
		}

		return { icon: 'attach_file', title: 'ROOMS.FILES.EMPTY_TITLE', subtitle: 'ROOMS.FILES.EMPTY_SUBTITLE' };
	});

	protected readonly selection = new ListSelection({
		items: this.files,
		idOf: ({ file }) => file.fileId
	});
	protected readonly selectedSize = computed(() =>
		this.sizeOf(this.selection.selected().reduce((total, { file }) => total + file.size, 0))
	);
	protected readonly overBulkLimit = computed(() => this.selection.count() > MEET_CHAT_FILES_BULK_MAX);

	protected readonly columns = ['select', 'file', 'sender', 'chat', 'sent', 'actions'];
	protected readonly typeOptions: { value: MeetChatFileType | ''; label: string }[] = [
		{ value: '', label: 'ROOMS.FILES.TYPE_ALL' },
		{ value: 'documents', label: 'ROOMS.FILES.TYPE_DOCUMENTS' },
		{ value: 'images', label: 'ROOMS.FILES.TYPE_IMAGES' },
		{ value: 'multimedia', label: 'ROOMS.FILES.TYPE_MULTIMEDIA' }
	];
	protected readonly channelOptions: { value: MeetChatChannel | ''; label: string }[] = [
		{ value: '', label: 'ROOMS.FILES.CHAT_ALL' },
		{ value: 'all', label: 'ROOMS.FILES.CHAT_EVERYONE' },
		{ value: 'moderators', label: 'ROOMS.FILES.CHAT_MODERATORS' }
	];
	protected readonly bulkMax = MEET_CHAT_FILES_BULK_MAX;
	protected readonly kindOf = chatFileKindOf;
	protected readonly initialsOf = UsersUiUtils.getInitials;

	protected channelLabel(channel: MeetChatChannel | ''): string {
		return this.channelOptions.find(({ value }) => value === channel)!.label;
	}

	protected sizeOf(bytes: number): string {
		return formatFileSize(bytes, this.translateService.locale);
	}

	protected applyFilters(change: Partial<RoomFilesFilter>): void {
		this.filtersChange.emit({ ...this.filters(), name: this.search().trim(), ...change });
	}

	protected onSearchInput(value: string): void {
		this.search.set(value);

		if (!value && this.filters().name) this.applyFilters({ name: '' });
	}

	protected clearFilters(): void {
		this.search.set('');
		this.filtersChange.emit(NO_ROOM_FILES_FILTER);
	}

	protected isPreviewable({ file }: MeetChatFileEntry): boolean {
		return chatFileViewKindOf(file) !== undefined || chatFilePlayerOf(file) !== undefined;
	}

	protected async preview({ file }: MeetChatFileEntry): Promise<void> {
		const { RoomFilePreviewDialogComponent } =
			await import('../room-file-preview-dialog/room-file-preview-dialog.component');
		const data: RoomFilePreviewData = {
			roomId: this.roomId(),
			entries: this.files().filter((entry) => this.isPreviewable(entry)),
			fileId: file.fileId,
			download: (entry) => void this.download(entry),
			delete: (entry, onDeleted) => this.deleteFile(entry, onDeleted)
		};

		this.dialog.open(RoomFilePreviewDialogComponent, {
			data,
			width: '960px',
			maxWidth: '95vw',
			height: '90vh',
			ariaLabelledBy: 'room-file-preview-name'
		});
	}

	protected async download({ file }: MeetChatFileEntry): Promise<void> {
		try {
			if (!(await this.roomFiles.isAvailable(this.roomId(), file.fileId))) {
				this.notify('PANEL.CHAT.FILE_UNAVAILABLE');
				return;
			}

			await this.roomFiles.download(this.roomId(), file);
		} catch (error) {
			this.log.e('Error downloading a file:', error);
			this.notify('PANEL.CHAT.FILE_DOWNLOAD_FAILED');
		}
	}

	protected downloadSelected(): void {
		this.roomFiles.downloadAsZip(
			this.roomId(),
			this.selection.selected().map(({ file }) => file.fileId)
		);
	}

	protected copyFileId({ file }: MeetChatFileEntry): void {
		this.clipboard.copy(file.fileId);
		this.notify('ROOMS.FILES.ID_COPIED');
	}

	protected deleteFile(entry: MeetChatFileEntry, onDeleted?: () => void): void {
		const { fileId } = entry.file;

		this.confirmDeletion(
			[entry],
			async () => {
				await this.roomFiles.deleteFile(this.roomId(), fileId);

				return [fileId];
			},
			onDeleted
		);
	}

	protected deleteSelected(): void {
		const entries = this.selection.selected();

		this.confirmDeletion(entries, async () => {
			const fileIds = entries.map(({ file }) => file.fileId);

			return (await this.roomFiles.bulkDeleteFiles(this.roomId(), fileIds)).deleted;
		});
	}

	private confirmDeletion(
		entries: MeetChatFileEntry[],
		request: () => Promise<string[]>,
		onDeleted?: () => void
	): void {
		const names = entries.map(({ file }) => file.name);

		this.dialogService.showDialog({
			...deleteRoomFilesDialogPreset(this.translateService, this.translateService.locale, names),
			confirmCallback: async () => {
				let deleted: string[];

				try {
					deleted = await request();
				} catch (error) {
					this.log.e('Error deleting files:', error);
					deleted = parseBulkDeleteError(error).deleted;
				}

				if (deleted.length > 0) {
					this.deleted.emit(deleted);
					onDeleted?.();
				}

				this.notifyDeletion(deleted.length, entries.length - deleted.length);
			}
		});
	}

	private notifyDeletion(deleted: number, failed: number): void {
		const parts = [
			deleted > 0 && this.translateService.translate('ROOMS.FILES.DELETED', { count: deleted }),
			failed > 0 && this.translateService.translate('ROOMS.FILES.NOT_DELETED', { count: failed })
		];

		this.notificationService.showMessage(parts.filter(Boolean).join('. '));
	}

	private notify(key: string): void {
		this.notificationService.showMessage(this.translateService.translate(key));
	}
}
