import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatFile } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { ChatFilesService, FileDownloadResult } from '../../../../services/chat/chat-files.service';
import { ChatFileCardComponent } from './chat-file-card.component';

const contract: MeetChatFile = {
	fileId: 'f1',
	name: 'contract.docx',
	mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	size: 312 * 1024
};

describe('ChatFileCardComponent', () => {
	let fixture: ComponentFixture<ChatFileCardComponent>;
	let download: jasmine.Spy<(file: MeetChatFile) => Promise<FileDownloadResult>>;

	const element = (selector: string): HTMLElement | null => fixture.nativeElement.querySelector(selector);

	const render = async (file: MeetChatFile = contract) => {
		fixture = TestBed.createComponent(ChatFileCardComponent);
		fixture.componentRef.setInput('file', file);
		fixture.detectChanges();
		await fixture.whenStable();
	};

	beforeEach(() => {
		download = jasmine.createSpy('download').and.resolveTo('saved');
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: ChatFilesService, useValue: { download } },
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

	it('shows the name, the type and the size of a document, with its download button', async () => {
		await render();

		expect(element('.file-name')!.textContent).toBe('contract.docx');
		expect(element('.file-details')!.textContent).toBe('Word · 312 KB');
		expect(element('.file-chip')!.textContent).toBe('DOCX');
		expect(element('.file-download')).not.toBeNull();
	});

	it('says the file was deleted, with nothing to open or download', async () => {
		await render({ fileId: 'f1', name: '', mimeType: '', size: 0, deleteDate: 1 });

		expect(element('.file-card')!.textContent).toContain('PANEL.CHAT.FILE_DELETED');
		expect(element('button')).toBeNull();
		expect(element('.file-name')).toBeNull();
	});

	it('has no Open for a type the viewer does not show', async () => {
		await render();

		expect(element('.file-open')).toBeNull();
	});

	it('has Open for a type the viewer shows, which tells the card was asked to open it', async () => {
		await render({ fileId: 'f3', name: 'plan.pdf', mimeType: 'application/pdf', size: 2048 });
		const opened = jasmine.createSpy('opened');

		fixture.componentInstance.opened.subscribe(opened);
		element('.file-open')!.click();

		expect(element('.file-open')!.getAttribute('aria-label')).toBe('PANEL.CHAT.OPEN_FILE plan.pdf');
		expect(opened).toHaveBeenCalledTimes(1);
	});

	it('names the type of an image by its translation', async () => {
		await render({ fileId: 'f2', name: 'panel.png', mimeType: 'image/png', size: 4 * 1024 * 1024 });

		expect(element('.file-details')!.textContent).toBe('PANEL.CHAT.FILE_KIND_IMAGE · 4 MB');
	});

	it('names the file to the one who downloads it with a screen reader', async () => {
		await render();

		expect(element('.file-download')!.getAttribute('aria-label')).toBe('PANEL.CHAT.DOWNLOAD_FILE contract.docx');
	});

	it('is a stop of the keyboard only for the message the list has the tab stop on', async () => {
		await render();
		expect(element('.file-download')!.hasAttribute('tabindex')).toBeFalse();

		fixture.componentRef.setInput('tabbable', false);
		fixture.detectChanges();

		expect(element('.file-download')!.getAttribute('tabindex')).toBe('-1');
	});

	it('downloads the file when its button is used, and says nothing when it is saved', async () => {
		await render();

		element('.file-download')!.click();
		await fixture.whenStable();
		fixture.detectChanges();

		expect(download).toHaveBeenCalledOnceWith(contract);
		expect(element('.file-problem')).toBeNull();
	});

	it('says the file is no longer available when the server does not have it', async () => {
		download.and.resolveTo('unavailable');
		await render();

		element('.file-download')!.click();
		await fixture.whenStable();
		fixture.detectChanges();

		expect(element('.file-problem')!.textContent).toContain('PANEL.CHAT.FILE_UNAVAILABLE');
	});

	it('says the download failed when it did, and forgets it at the next try', async () => {
		download.and.resolveTo('failed');
		await render();
		element('.file-download')!.click();
		await fixture.whenStable();
		fixture.detectChanges();

		expect(element('.file-problem')!.textContent).toContain('PANEL.CHAT.FILE_DOWNLOAD_FAILED');

		download.and.resolveTo('saved');
		element('.file-download')!.click();
		await fixture.whenStable();
		fixture.detectChanges();

		expect(element('.file-problem')).toBeNull();
	});

	it('says the file could not be decrypted, and takes its download away, when the download finds that', async () => {
		download.and.resolveTo('undecryptable');
		await render();

		element('.file-download')!.click();
		await fixture.whenStable();
		fixture.detectChanges();

		expect(element('.file-problem')!.textContent).toContain('PANEL.CHAT.FILE_UNDECRYPTABLE');
		expect(element('.file-download')).toBeNull();
	});

	it('says what stopped reading the file before it showed, as when it could not be decrypted', async () => {
		fixture = TestBed.createComponent(ChatFileCardComponent);
		fixture.componentRef.setInput('file', contract);
		fixture.componentRef.setInput('readProblem', 'undecryptable');
		fixture.detectChanges();
		await fixture.whenStable();

		expect(element('.file-problem')!.textContent).toContain('PANEL.CHAT.FILE_UNDECRYPTABLE');
		expect(element('.file-download')).toBeNull();
	});
});
