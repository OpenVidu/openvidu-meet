import { Clipboard } from '@angular/cdk/clipboard';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MeetChatFileEntry, MeetParticipantType, MeetRoomConfig } from '@openvidu-meet/typings';
import { DialogOptions } from '../../../../shared/models/notification.model';
import { DialogService } from '../../../../shared/services/dialog.service';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { LoggerService } from '../../../../shared/services/logger.service';
import { NotificationService } from '../../../../shared/services/notification.service';
import type { RoomFilePreviewData } from '../room-file-preview-dialog/room-file-preview-dialog.component';
import { RoomFilesService } from '../../services/room-files.service';
import { NO_ROOM_FILES_FILTER, RoomFilesFilter, RoomFilesListComponent } from './room-files-list.component';

describe('RoomFilesListComponent', () => {
	let fixture: ComponentFixture<RoomFilesListComponent>;
	let roomFiles: jasmine.SpyObj<RoomFilesService>;
	let dialogService: jasmine.SpyObj<DialogService>;
	let dialog: jasmine.SpyObj<MatDialog>;
	let notifications: jasmine.SpyObj<NotificationService>;
	let clipboard: jasmine.SpyObj<Clipboard>;
	let deleted: string[][];
	let filterChanges: RoomFilesFilter[];

	const entry = (name: string, overrides: Partial<MeetChatFileEntry> = {}, size = 1024): MeetChatFileEntry => ({
		file: { fileId: `id-${name}`, name, mimeType: mimeTypeOf(name), size },
		messageId: `message-${name}`,
		meetingId: 'meeting-1',
		channel: 'all',
		sendDate: Date.UTC(2026, 11, 22, 10, 12),
		sender: { participantIdentity: 'marcos', participantName: 'Marcos Ruiz', type: MeetParticipantType.USER },
		...overrides
	});
	const mimeTypeOf = (name: string) =>
		name.endsWith('.mp4') ? 'video/mp4' : name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream';
	const config = ({ chat = true, persist = true, e2ee = false, file = true } = {}) =>
		({ chat: { enabled: chat, persist }, e2ee: { enabled: e2ee }, file: { enabled: file } }) as MeetRoomConfig;

	const render = async (inputs: Record<string, unknown> = {}) => {
		fixture = TestBed.createComponent(RoomFilesListComponent);

		for (const [name, value] of Object.entries({ roomId: 'room-1', files: [], config: config(), ...inputs })) {
			fixture.componentRef.setInput(name, value);
		}

		fixture.componentInstance.deleted.subscribe((fileIds) => deleted.push(fileIds));
		fixture.componentInstance.filtersChange.subscribe((filters) => filterChanges.push(filters));
		await fixture.whenStable();
	};

	const element = <T extends HTMLElement>(id: string) =>
		(fixture.nativeElement.querySelector(`#${CSS.escape(id)}`) ?? document.getElementById(id)) as T | null;

	const click = async (id: string) => {
		element(id)!.click();
		await fixture.whenStable();
	};

	const clickBox = async (id: string) => {
		element(id)!.querySelector('input')!.click();
		await fixture.whenStable();
	};

	const chooseInMenu = async (fileName: string, itemId: string) => {
		await click(`more-file-actions-btn-id-${fileName}`);
		await click(`${itemId}-id-${fileName}`);
	};

	const confirmDeletion = async (): Promise<DialogOptions> => {
		const options = dialogService.showDialog.calls.mostRecent().args[0];

		await options.confirmCallback!();
		await fixture.whenStable();

		return options;
	};

	const rowText = (fileName: string) => element(`file-row-id-${fileName}`)!.textContent!;
	const notices = () => notifications.showMessage.calls.allArgs().map(([message]) => message);

	beforeEach(() => {
		deleted = [];
		filterChanges = [];
		roomFiles = jasmine.createSpyObj<RoomFilesService>('RoomFilesService', [
			'isAvailable',
			'download',
			'downloadAsZip',
			'deleteFile',
			'bulkDeleteFiles'
		]);
		roomFiles.isAvailable.and.resolveTo(true);
		dialogService = jasmine.createSpyObj<DialogService>('DialogService', ['showDialog']);
		dialog = jasmine.createSpyObj<MatDialog>('MatDialog', ['open']);
		notifications = jasmine.createSpyObj<NotificationService>('NotificationService', ['showMessage']);
		clipboard = jasmine.createSpyObj<Clipboard>('Clipboard', ['copy']);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: RoomFilesService, useValue: roomFiles },
				{ provide: DialogService, useValue: dialogService },
				{ provide: MatDialog, useValue: dialog },
				{ provide: NotificationService, useValue: notifications },
				{ provide: Clipboard, useValue: clipboard },
				{ provide: LoggerService, useValue: { get: () => ({ e: () => {} }) } },
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string, params?: object) =>
							params ? `${key} ${JSON.stringify(params)}` : key,
						translationsLoaded: () => 0,
						locale: 'en'
					}
				}
			]
		});
	});

	it('shows each file with its sender, chat and size', async () => {
		await render({
			files: [
				entry('presupuesto.xlsx', { channel: 'moderators' }),
				entry('hoja-de-ruta.pdf', {}, 2.4 * 1024 * 1024)
			]
		});

		expect(rowText('presupuesto.xlsx')).toContain('ROOMS.FILES.CHAT_MODERATORS');
		expect(rowText('hoja-de-ruta.pdf')).toContain('Marcos Ruiz');
		expect(rowText('hoja-de-ruta.pdf')).toContain('ROOMS.FILES.CHAT_EVERYONE');
		expect(rowText('hoja-de-ruta.pdf')).toContain('2.4 MB');
	});

	it('labels a sender who is no longer a member as former member', async () => {
		const sender = { participantName: 'Gone Person', formerMember: true } as MeetChatFileEntry['sender'];

		await render({ files: [entry('old.pdf', { sender })] });

		expect(rowText('old.pdf')).toContain('ROOMS.FILES.FORMER_MEMBER');
		expect(rowText('old.pdf')).not.toContain('Gone Person');
	});

	it('offers a preview for the files the viewer shows and for video, and none for the others', async () => {
		await render({ files: [entry('plan.pdf'), entry('demo.mp4'), entry('contrato.docx')] });

		expect(element('preview-file-btn-id-plan.pdf')).not.toBeNull();
		expect(element('preview-file-btn-id-demo.mp4')).not.toBeNull();
		expect(element('preview-file-btn-id-contrato.docx')).toBeNull();
		expect(element('download-file-btn-id-contrato.docx')).not.toBeNull();
	});

	it('previews over the page the listed files that can be previewed, from the one chosen', async () => {
		await render({ files: [entry('plan.pdf'), entry('contrato.docx'), entry('boceto.png')] });

		await click('preview-file-btn-id-boceto.png');
		await fixture.whenStable();

		const data = dialog.open.calls.mostRecent().args[1]!.data as RoomFilePreviewData;
		expect(data.entries.map(({ file }) => file.name)).toEqual(['plan.pdf', 'boceto.png']);
		expect(data.fileId).toBe('id-boceto.png');
	});

	it('previews a file from its name too, when it can be previewed', async () => {
		await render({ files: [entry('plan.pdf'), entry('contrato.docx')] });
		const nameOf = (fileName: string) =>
			element(`file-row-id-${fileName}`)!.querySelector<HTMLElement>('.file-name')!;

		nameOf('contrato.docx').click();
		await fixture.whenStable();
		expect(dialog.open).not.toHaveBeenCalled();

		nameOf('plan.pdf').click();
		await fixture.whenStable();
		await fixture.whenStable();

		expect((dialog.open.calls.mostRecent().args[1]!.data as RoomFilePreviewData).fileId).toBe('id-plan.pdf');
	});

	describe('download', () => {
		it('saves one file', async () => {
			await render({ files: [entry('contrato.docx')] });

			await click('download-file-btn-id-contrato.docx');

			expect(roomFiles.download).toHaveBeenCalledOnceWith(
				'room-1',
				jasmine.objectContaining({ name: 'contrato.docx' })
			);
		});

		it('says a file that was deleted meanwhile is no longer available instead of saving the answer', async () => {
			roomFiles.isAvailable.and.resolveTo(false);
			await render({ files: [entry('contrato.docx')] });

			await click('download-file-btn-id-contrato.docx');

			expect(roomFiles.download).not.toHaveBeenCalled();
			expect(notices()).toEqual(['PANEL.CHAT.FILE_UNAVAILABLE']);
		});

		it('saves the selected files as one ZIP', async () => {
			await render({ files: [entry('a.pdf'), entry('b.png'), entry('c.xlsx')] });

			await clickBox('select-file-id-a.pdf');
			await clickBox('select-file-id-c.xlsx');
			await click('files-bulk-download-btn');

			expect(roomFiles.downloadAsZip).toHaveBeenCalledOnceWith('room-1', ['id-a.pdf', 'id-c.xlsx']);
		});

		it('disables download and delete with an explanation above 100 selected files', async () => {
			await render({ files: Array.from({ length: 101 }, (_, index) => entry(`${index}.pdf`)) });

			await clickBox('files-select-all-checkbox');

			expect(element<HTMLButtonElement>('files-bulk-download-btn')!.disabled).toBeTrue();
			expect(element<HTMLButtonElement>('files-bulk-delete-btn')!.disabled).toBeTrue();
			expect(element('files-selection-limit')!.textContent).toContain('ROOMS.FILES.BULK_LIMIT {"max":100}');
		});

		it('copies the fileId of a file', async () => {
			await render({ files: [entry('plan.pdf')] });

			await chooseInMenu('plan.pdf', 'copy-file-id-btn');

			expect(clipboard.copy).toHaveBeenCalledOnceWith('id-plan.pdf');
		});
	});

	describe('delete', () => {
		it('asks first, naming the file, and keeps it when the confirmation is cancelled', async () => {
			await render({ files: [entry('<plan>.pdf')] });

			await chooseInMenu('<plan>.pdf', 'delete-file-btn');

			expect(dialogService.showDialog.calls.mostRecent().args[0].message).toContain('&lt;plan&gt;.pdf');
			expect(roomFiles.deleteFile).not.toHaveBeenCalled();
			expect(deleted).toEqual([]);
		});

		it('deletes one file once confirmed and says so', async () => {
			roomFiles.deleteFile.and.resolveTo();
			await render({ files: [entry('plan.pdf')] });

			await chooseInMenu('plan.pdf', 'delete-file-btn');
			await confirmDeletion();

			expect(roomFiles.deleteFile).toHaveBeenCalledOnceWith('room-1', 'id-plan.pdf');
			expect(deleted).toEqual([['id-plan.pdf']]);
			expect(notices()).toEqual(['ROOMS.FILES.DELETED {"count":1}']);
		});

		it('deletes the selected files at once', async () => {
			roomFiles.bulkDeleteFiles.and.resolveTo({
				message: 'ok',
				deleted: ['id-a.pdf', 'id-b.pdf'],
				failed: []
			});
			await render({ files: [entry('a.pdf'), entry('b.pdf')] });

			await clickBox('files-select-all-checkbox');
			await click('files-bulk-delete-btn');
			const { title, message } = await confirmDeletion();

			expect(title).toBe('ROOMS.DIALOGS.DELETE_FILES_TITLE {"count":2}');
			expect(message).toContain('a.pdf and b.pdf');
			expect(roomFiles.bulkDeleteFiles).toHaveBeenCalledOnceWith('room-1', ['id-a.pdf', 'id-b.pdf']);
			expect(deleted).toEqual([['id-a.pdf', 'id-b.pdf']]);
		});

		it('takes out the deleted files and says how many could not be deleted', async () => {
			roomFiles.bulkDeleteFiles.and.rejectWith({
				error: { deleted: ['id-a.pdf'], failed: [{ fileId: 'id-b.pdf', error: 'storage' }] }
			});
			await render({ files: [entry('a.pdf'), entry('b.pdf')] });

			await clickBox('files-select-all-checkbox');
			await click('files-bulk-delete-btn');
			await confirmDeletion();

			expect(deleted).toEqual([['id-a.pdf']]);
			expect(notices()).toEqual(['ROOMS.FILES.DELETED {"count":1}. ROOMS.FILES.NOT_DELETED {"count":1}']);
		});

		it('says nothing was deleted when the request fails', async () => {
			roomFiles.deleteFile.and.rejectWith(new Error('offline'));
			await render({ files: [entry('plan.pdf')] });

			await chooseInMenu('plan.pdf', 'delete-file-btn');
			await confirmDeletion();

			expect(deleted).toEqual([]);
			expect(notices()).toEqual(['ROOMS.FILES.NOT_DELETED {"count":1}']);
		});
	});

	describe('filters', () => {
		it('searches with Enter and keeps the chosen type and chat', async () => {
			await render({
				files: [entry('plan.pdf')],
				filters: { name: '', type: 'images', channel: 'moderators' }
			});
			const input = element<HTMLInputElement>('files-search-input')!;

			input.value = 'ruta';
			input.dispatchEvent(new Event('input'));
			input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

			expect(filterChanges).toEqual([{ name: 'ruta', type: 'images', channel: 'moderators' }]);
		});

		it('says no files match a search and clears it', async () => {
			await render({ filters: { name: 'nothing', type: '', channel: '' } });

			expect(element('files-no-match-state')).not.toBeNull();
			await click('files-clear-filters-btn');

			expect(filterChanges).toEqual([NO_ROOM_FILES_FILTER]);
		});
	});

	describe('empty states', () => {
		const title = () => fixture.nativeElement.querySelector('#files-empty-state h3')!.textContent.trim();

		it('says no files have been shared yet, with a refresh', async () => {
			await render();

			expect(title()).toBe('ROOMS.FILES.EMPTY_TITLE');
			expect(element('files-refresh-btn')).not.toBeNull();
			expect(element('files-edit-room-btn')).toBeNull();
		});

		it('says a room that does not save its chat does not keep its files, and offers to edit it', async () => {
			await render({ config: config({ persist: false, file: false }) });

			expect(title()).toBe('ROOMS.FILES.EMPTY_NOT_KEPT_TITLE');
			expect(fixture.nativeElement.textContent).toContain('ROOMS.FILES.EMPTY_NOT_KEPT_HINT');
			expect(element('files-edit-room-btn')).not.toBeNull();
		});

		it('says a room with its chat off does not keep its files', async () => {
			await render({ config: config({ chat: false }) });

			expect(title()).toBe('ROOMS.FILES.EMPTY_NOT_KEPT_TITLE');
		});

		it('says an encrypted room does not keep its files', async () => {
			await render({ config: config({ e2ee: true }) });

			expect(title()).toBe('ROOMS.FILES.EMPTY_NOT_KEPT_TITLE');
			expect(fixture.nativeElement.textContent).not.toContain('ROOMS.FILES.EMPTY_NOT_KEPT_HINT');
		});

		it('says file sharing is off', async () => {
			await render({ config: config({ file: false }) });

			expect(title()).toBe('ROOMS.FILES.EMPTY_SHARING_OFF_TITLE');
			expect(element('files-edit-room-btn')).not.toBeNull();
		});

		it('lists the files shared before sharing was turned off', async () => {
			await render({ config: config({ file: false }), files: [entry('plan.pdf')] });

			expect(element('files-empty-state')).toBeNull();
			expect(rowText('plan.pdf')).toContain('plan.pdf');
		});
	});
});
