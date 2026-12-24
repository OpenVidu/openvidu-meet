import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatFile, MeetChatFileEntry, MeetChatFileType, MeetParticipantType } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { ChatFileListService } from '../../../../services/chat/chat-file-list.service';
import { ChatFilesService, FileDownloadResult } from '../../../../services/chat/chat-files.service';
import { ChatService } from '../../../../services/chat/chat.service';
import { FileViewerService } from '../../../../services/file-viewer/file-viewer.service';
import { ChatFileListComponent } from './chat-file-list.component';

const file = (name: string, mimeType = 'application/pdf', size = 2_048): MeetChatFile => ({
	fileId: `id-${name}`,
	name,
	mimeType,
	size
});

const todayAt = (hour: number, minute: number) => {
	const date = new Date();

	date.setHours(hour, minute, 0, 0);

	return date.getTime();
};

const entry = (
	chatFile: MeetChatFile,
	sendDate = todayAt(10, 15),
	participantName = 'Diego',
	messageId = `m-${chatFile.name}`
): MeetChatFileEntry => ({
	file: chatFile,
	messageId,
	meetingId: 'meeting-1',
	channel: 'all',
	sendDate,
	sender: { participantIdentity: 'diego', participantName, type: MeetParticipantType.ANONYMOUS }
});

describe('ChatFileListComponent', () => {
	let fixture: ComponentFixture<ChatFileListComponent>;
	let entries: WritableSignal<MeetChatFileEntry[]>;
	let type: WritableSignal<MeetChatFileType | undefined>;
	let loading: WritableSignal<boolean>;
	let failed: WritableSignal<boolean>;
	let savesChat: WritableSignal<boolean>;
	let list: jasmine.SpyObj<ChatFileListService>;
	let download: jasmine.Spy<(file: MeetChatFile) => Promise<FileDownloadResult>>;
	let openListed: jasmine.Spy;

	const element = <T extends HTMLElement = HTMLElement>(selector: string) =>
		fixture.nativeElement.querySelector(selector) as T | null;
	const elements = (selector: string): HTMLElement[] => [...fixture.nativeElement.querySelectorAll(selector)];
	const text = (selector: string) => element(selector)?.textContent?.replace(/\s+/g, ' ').trim();
	const names = () => elements('.file-name').map((name) => name.textContent!.trim());

	const update = async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();

		fixture.detectChanges();
		await fixture.whenStable();
	};

	const render = async (channel: 'all' | 'moderators' = 'all') => {
		fixture = TestBed.createComponent(ChatFileListComponent);
		fixture.componentRef.setInput('channel', channel);
		await update();
	};

	beforeEach(() => {
		entries = signal<MeetChatFileEntry[]>([]);
		type = signal<MeetChatFileType | undefined>(undefined);
		loading = signal(false);
		failed = signal(false);
		savesChat = signal(true);
		download = jasmine.createSpy('download').and.resolveTo('saved');
		openListed = jasmine.createSpy('openListed');
		list = jasmine.createSpyObj<ChatFileListService>('ChatFileListService', [
			'open',
			'close',
			'filterBy',
			'loadMore',
			'retry'
		]);
		Object.assign(list, { entries, type, loading, failed, hasMore: signal(false) });
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: ChatFileListService, useValue: list },
				{ provide: ChatService, useValue: { savesChat } },
				{ provide: ChatFilesService, useValue: { download } },
				{ provide: FileViewerService, useValue: { openListed } },
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string, params?: Record<string, unknown>) =>
							params ? `${key} ${Object.values(params).join(' ')}` : key,
						translationsLoaded: signal(0),
						locale: 'en'
					}
				}
			]
		});
	});

	describe('List of shared files', () => {
		it('opens the list of its chat, and closes it when it goes away', async () => {
			await render('moderators');

			expect(list.open).toHaveBeenCalledOnceWith('moderators');

			fixture.destroy();

			expect(list.close).toHaveBeenCalledTimes(1);
		});

		it('shows each file with its type, name, sender, time, size and download button, in the order it is given', async () => {
			entries.set([
				entry(file('contrato.docx', 'application/msword', 312 * 1024), todayAt(10, 15)),
				entry(file('boceto.png', 'image/png'), todayAt(10, 5), 'Marcos')
			]);
			await render();

			expect(names()).toEqual(['contrato.docx', 'boceto.png']);

			const [contract, sketch] = elements('.file-item');

			expect(contract.querySelector('.file-chip')!.textContent).toBe('DOCX');
			expect(contract.querySelector('.file-details')!.textContent).toBe('Diego · 10:15 · 312 KB');
			expect(sketch.querySelector('.file-details')!.textContent).toBe('Marcos · 10:05 · 2 KB');
			expect(contract.querySelector('.file-download')).not.toBeNull();
		});

		it('adds the date to the time of a message that is not of today, and the year when it is of another one', async () => {
			const yesterday = new Date();
			const lastYear = new Date(2020, 2, 3, 9, 30);

			yesterday.setDate(yesterday.getDate() - 1);
			yesterday.setHours(18, 45, 0, 0);
			entries.set([entry(file('a.pdf'), yesterday.getTime()), entry(file('b.pdf'), lastYear.getTime())]);
			await render();

			const [recent, old] = elements('.file-details').map((details) => details.textContent!);
			const day = new Intl.DateTimeFormat('en', {
				day: 'numeric',
				month: 'short',
				...(yesterday.getFullYear() !== new Date().getFullYear() && { year: 'numeric' })
			}).format(yesterday);

			expect(recent).toBe(`Diego · ${day}, 18:45 · 2 KB`);
			expect(old).toBe('Diego · Mar 3, 2020, 09:30 · 2 KB');
		});

		it('shows the viewer for a file it can show when its item is selected', async () => {
			const plan = entry(file('hoja-de-ruta.pdf'), todayAt(9, 0), 'Diego', 'm-plan');

			entries.set([plan]);
			await render('moderators');

			element('.file-main')!.click();

			expect(openListed).toHaveBeenCalledOnceWith(plan.file, 'diego|m-plan', 'moderators');
		});

		it('opens no viewer for a file it cannot show, and its download button saves it', async () => {
			const contract = entry(file('contrato.docx', 'application/msword'));

			entries.set([contract]);
			await render();

			const main = element<HTMLButtonElement>('.file-main')!;

			expect(main.disabled).toBeTrue();

			main.click();
			element('.file-download')!.click();

			expect(openListed).not.toHaveBeenCalled();
			expect(download).toHaveBeenCalledOnceWith(contract.file);
		});

		it('says when a download did not save the file, and takes the button away when it cannot be decrypted', async () => {
			entries.set([entry(file('demo.mp4', 'video/mp4'))]);
			download.and.resolveTo('unavailable');
			await render();

			element('.file-download')!.click();
			await update();

			expect(text('.file-problem')).toBe('PANEL.CHAT.FILE_UNAVAILABLE');
			expect(element('.file-download')).not.toBeNull();

			download.and.resolveTo('undecryptable');
			element('.file-download')!.click();
			await update();

			expect(text('.file-problem')).toBe('PANEL.CHAT.FILE_UNDECRYPTABLE');
			expect(element('.file-download')).toBeNull();
		});

		it('says no files have been shared when the chat has none', async () => {
			await render();

			expect(text('.empty-title')).toBe('PANEL.CHAT.FILES_EMPTY');
			expect(element('.file-item')).toBeNull();
		});

		it('says it is loading, and not that there are no files, while the first page loads', async () => {
			loading.set(true);
			await render();

			expect(text('.files-status')).toBe('PANEL.CHAT.FILES_LOADING');
			expect(element('.empty-state')).toBeNull();
		});

		it('says it cannot load the files, with a way to try again', async () => {
			failed.set(true);
			await render();

			expect(text('.files-failed')).toContain('PANEL.CHAT.FILES_LOAD_FAILED');
			expect(element('.empty-state')).toBeNull();

			element('.files-retry')!.click();

			expect(list.retry).toHaveBeenCalledTimes(1);
		});

		it('keeps the files it has below which it says the next page could not be loaded', async () => {
			entries.set([entry(file('plan.pdf'))]);
			failed.set(true);
			await render();

			expect(element('.file-item')).not.toBeNull();
			expect(element('.files-failed')).not.toBeNull();
		});

		it('says the files are kept where the chat is saved and deleted when the meeting ends where it is not', async () => {
			await render();

			expect(text('.files-foot')).toContain('PANEL.CHAT.FILES_KEPT');

			savesChat.set(false);
			await update();

			expect(text('.files-foot')).toContain('PANEL.CHAT.FILES_DELETED_AT_END');
		});

		it('asks for the next page when it is scrolled to its end, and not before', async () => {
			entries.set(Array.from({ length: 30 }, (_, index) => entry(file(`file-${index}.pdf`))));
			await render();
			list.loadMore.calls.reset();

			const scroll = element('.files-scroll')!;

			scroll.style.cssText = 'flex: none; height: 200px';
			scroll.scrollTop = 0;
			scroll.dispatchEvent(new Event('scroll'));

			expect(list.loadMore).not.toHaveBeenCalled();

			scroll.scrollTop = scroll.scrollHeight;
			scroll.dispatchEvent(new Event('scroll'));

			expect(list.loadMore).toHaveBeenCalledTimes(1);
		});

		it('asks for the next page when the files it has do not fill the list', async () => {
			entries.set([entry(file('plan.pdf'))]);
			await render();

			expect(list.loadMore).toHaveBeenCalled();
		});
	});

	describe('Filters of the list', () => {
		it('offers All, Documents, Images and Multimedia, with All pressed', async () => {
			await render();

			expect(elements('.filter').map((filter) => filter.textContent!.trim())).toEqual([
				'PANEL.CHAT.FILES_FILTER_ALL',
				'PANEL.CHAT.FILES_FILTER_DOCUMENTS',
				'PANEL.CHAT.FILES_FILTER_IMAGES',
				'PANEL.CHAT.FILES_FILTER_MULTIMEDIA'
			]);
			expect(elements('.filter').map((filter) => filter.getAttribute('aria-pressed'))).toEqual([
				'true',
				'false',
				'false',
				'false'
			]);
		});

		it('filters by the type chosen, and goes back to all with All', async () => {
			await render();

			element('.filter:nth-child(2)')!.click();

			expect(list.filterBy).toHaveBeenCalledWith('documents');

			type.set('documents');
			await update();

			expect(element('.filter:nth-child(2)')!.getAttribute('aria-pressed')).toBe('true');
			expect(element('.filter:nth-child(1)')!.getAttribute('aria-pressed')).toBe('false');

			element('.filter:nth-child(1)')!.click();

			expect(list.filterBy).toHaveBeenCalledWith(undefined);
		});

		it('says there are no files of the type when the filter shows none', async () => {
			type.set('multimedia');
			await render();

			expect(text('.empty-title')).toBe('PANEL.CHAT.FILES_EMPTY_TYPE');
		});
	});
});
