import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { DraftFile } from '../../../../services/chat/chat-channel-state';
import { ChatAttachmentsComponent } from './chat-attachments.component';

const draft = (name: string, status: DraftFile['status'], extra: Partial<DraftFile> = {}): DraftFile => ({
	id: `id-${name}`,
	file: new File([new Uint8Array(4 * 1024 * 1024)], name),
	status,
	preview: 'none',
	loaded: 0,
	...extra
});

describe('ChatAttachmentsComponent', () => {
	let fixture: ComponentFixture<ChatAttachmentsComponent>;

	const rows = () => [...fixture.nativeElement.querySelectorAll('.attachment')] as HTMLElement[];
	const status = (index: number) => rows()[index].querySelector('.attachment-status > span')!.textContent!.trim();

	const render = async (files: DraftFile[]) => {
		fixture = TestBed.createComponent(ChatAttachmentsComponent);
		fixture.componentRef.setInput('files', files);
		fixture.detectChanges();
		await fixture.whenStable();
	};

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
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

	it('shows the name and the type chip of each file, in the order they are given', async () => {
		await render([draft('slides.pdf', 'uploaded'), draft('panel.png', 'uploaded')]);

		expect(rows().map((row) => row.querySelector('.attachment-name')!.textContent)).toEqual([
			'slides.pdf',
			'panel.png'
		]);
		expect(rows().map((row) => row.querySelector('.file-chip')!.textContent)).toEqual(['PDF', 'PNG']);
	});

	it('shows the progress of a file that uploads, in the bar and in words', async () => {
		await render([draft('slides.pdf', 'uploading', { loaded: 1024 * 1024 })]);

		expect(rows()[0].querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('25');
		expect(status(0)).toBe('PANEL.CHAT.FILE_UPLOADING 1 MB 4 MB');
	});

	it('shows a file that uploaded as ready, with no bar', async () => {
		await render([draft('slides.pdf', 'uploaded', { loaded: 4 * 1024 * 1024 })]);

		expect(rows()[0].querySelector('[role="progressbar"]')).toBeNull();
		expect(status(0)).toBe('PANEL.CHAT.FILE_READY 4 MB');
	});

	it('keeps showing a file as uploading while its preview is being made or uploaded', async () => {
		await render([
			draft('photo.png', 'uploaded', { loaded: 4 * 1024 * 1024, preview: 'making' }),
			draft('plan.pdf', 'uploaded', { loaded: 4 * 1024 * 1024, preview: 'uploading' }),
			draft('slides.pdf', 'uploaded', { loaded: 4 * 1024 * 1024, preview: 'done' })
		]);

		expect(rows().map((row) => row.querySelector('[role="progressbar"]') !== null)).toEqual([true, true, false]);
		expect(rows().map((row) => row.getAttribute('data-status'))).toEqual(['uploading', 'uploading', 'uploaded']);
		expect(status(0)).toBe('PANEL.CHAT.FILE_UPLOADING 4 MB 4 MB');
		expect(status(2)).toBe('PANEL.CHAT.FILE_READY 4 MB');
	});

	it('says what is wrong with each file that was refused, and offers Retry only for one that failed', async () => {
		await render([
			draft('demo.mov', 'refused', {
				reason: { kind: 'too-large', sizeBytes: 180 * 1024 * 1024, limitBytes: 50 * 1024 * 1024 }
			}),
			draft('installer.exe', 'refused', { reason: { kind: 'type' } }),
			draft('empty.pdf', 'refused', { reason: { kind: 'empty' } }),
			draft('fake.pdf', 'refused', { reason: { kind: 'content' } }),
			draft('slides.pdf', 'failed', { reason: { kind: 'failed' } })
		]);

		expect([0, 1, 2, 3, 4].map(status)).toEqual([
			'PANEL.CHAT.FILE_TOO_LARGE 4 MB 50 MB',
			'PANEL.CHAT.FILE_TYPE_NOT_ALLOWED',
			'PANEL.CHAT.FILE_EMPTY',
			'PANEL.CHAT.FILE_CONTENT_MISMATCH',
			'PANEL.CHAT.FILE_UPLOAD_FAILED'
		]);
		expect(rows().map((row) => row.querySelector('.attachment-retry') !== null)).toEqual([
			false,
			false,
			false,
			false,
			true
		]);
	});

	it('asks to retry or remove the file of the row that is used', async () => {
		await render([draft('slides.pdf', 'failed', { reason: { kind: 'failed' } }), draft('panel.png', 'uploaded')]);
		const retried: string[] = [];
		const removed: string[] = [];
		fixture.componentInstance.retried.subscribe((id) => retried.push(id));
		fixture.componentInstance.removed.subscribe((id) => removed.push(id));

		(rows()[0].querySelector('.attachment-retry') as HTMLElement).click();
		(rows()[1].querySelector('.attachment-remove') as HTMLElement).click();

		expect(retried).toEqual(['id-slides.pdf']);
		expect(removed).toEqual(['id-panel.png']);
	});
});
