import {
	Component,
	CUSTOM_ELEMENTS_SCHEMA,
	provideZonelessChangeDetection,
	signal,
	WritableSignal
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatFile } from '@openvidu-meet/typings';
import { EMPTY } from 'rxjs';
import { TranslateService } from '../../../../../shared/services/i18n/translate.service';
import { ChatMessage } from '../../models/chat.model';
import { ChatFilesService, FileDownloadResult, FileReadError } from '../../services/chat/chat-files.service';
import { ChatService } from '../../services/chat/chat.service';
import { FileViewerService } from '../../services/file-viewer/file-viewer.service';
import { PdfjsService } from '../../services/file-viewer/pdfjs.service';
import { FileViewerComponent } from './file-viewer.component';

/** The stage of the meeting with the stylesheet of the meeting view, around the viewer, the videos and the captions. */
@Component({
	selector: 'ov-stage-host',
	imports: [FileViewerComponent],
	schemas: [CUSTOM_ELEMENTS_SCHEMA],
	styleUrl: '../meeting-view/meeting-view.component.scss',
	template: `
		<div id="meeting-stage" style="width: 1000px; height: 600px" [class.viewer-beside]="beside()">
			<div id="layout-container"></div>
			@if (captions()) {
				<ov-meeting-captions></ov-meeting-captions>
			}
			<div id="band" style="height: var(--ov-footer-height)"></div>
			<ov-file-viewer />
		</div>
	`
})
class StageHostComponent {
	readonly beside = signal(false);
	readonly captions = signal(false);
}

const MB = 1024 * 1024;
const file = (name: string, size = 100): MeetChatFile => ({
	fileId: `id-${name}`,
	name,
	mimeType: 'application/octet-stream',
	size
});

describe('FileViewerComponent', () => {
	let fixture: ComponentFixture<FileViewerComponent>;
	let viewer: FileViewerService;
	let download: jasmine.Spy<(file: MeetChatFile) => Promise<FileDownloadResult>>;
	let pdfjs: jasmine.SpyObj<PdfjsService>;
	let fetchSpy: jasmine.Spy;
	let filesEncrypted: WritableSignal<boolean>;
	let decryptedBlob: jasmine.Spy;
	let opener: HTMLButtonElement;
	let shown: ReturnType<typeof signal<ChatMessage[]>>;

	const element = <T extends HTMLElement = HTMLElement>(selector: string) =>
		fixture.nativeElement.querySelector(selector) as T | null;
	const text = (selector: string) => element(selector)?.textContent?.trim();
	const press = (key: string, target: HTMLElement = element('.viewer')!) =>
		target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

	const flush = async () => {
		for (let round = 0; round < 3; round++) {
			fixture.detectChanges();

			for (let i = 0; i < 30; i++) await Promise.resolve();
		}

		await fixture.whenStable();
		fixture.detectChanges();
	};

	const open = async (files: MeetChatFile[], index = 0) => {
		const message = { messageId: 'm1', identity: 'alice', message: '', files } as ChatMessage;

		shown.set([message]);
		viewer.open(message, index);
		await flush();
	};

	beforeEach(() => {
		download = jasmine.createSpy('download').and.resolveTo('saved');
		pdfjs = jasmine.createSpyObj<PdfjsService>('PdfjsService', ['open']);
		filesEncrypted = signal(false);
		decryptedBlob = jasmine.createSpy('decryptedBlob');
		fetchSpy = spyOn(window, 'fetch').and.callFake(async () => new Response('# Notes'));
		shown = signal<ChatMessage[]>([]);
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: ChatService,
					useValue: {
						deletionReceived$: EMPTY,
						fileDeletionReceived$: EMPTY,
						filesOf: ({ files }: ChatMessage) => files,
						readableChannels: signal(['all']),
						stateOf: () => ({ messages: shown }),
						isDeleted: () => false
					}
				},
				{
					provide: ChatFilesService,
					useValue: {
						fileUrl: (fileId: string) => `/files/${fileId}`,
						download,
						encrypted: filesEncrypted,
						decryptedBlob,
						pdfRange: (_file: MeetChatFile, onError: (error: unknown) => void) => ({
							length: 0,
							read: async () => new Uint8Array(),
							onError
						}),
						isAvailable: async () => true
					}
				},
				{ provide: PdfjsService, useValue: pdfjs },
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
		viewer = TestBed.inject(FileViewerService);
		// The viewer takes whatever has the focus when it opens, as the button of the chat does.
		opener = document.createElement('button');
		document.body.append(opener);
		opener.focus();
		fixture = TestBed.createComponent(FileViewerComponent);
		fixture.detectChanges();
	});

	afterEach(() => opener.remove());

	it('shows nothing while no file is open', () => {
		expect(element('.viewer')).toBeNull();
	});

	describe('moving between the files of a message', () => {
		const message = [file('slides.pdf'), file('panel.png'), file('notes.md')];

		it('shows the name of the file and its place among the files of the message', async () => {
			await open(message, 1);

			expect(text('.viewer-name')).toBe('panel.png');
			expect(text('.viewer-position')).toBe('FILE_VIEWER.POSITION 2 3');
		});

		it('shows the next file with the right arrow of the keyboard and the one before with the left', async () => {
			await open(message, 1);

			press('ArrowRight');
			await flush();

			expect(text('.viewer-name')).toBe('notes.md');
			expect(text('.viewer-position')).toBe('FILE_VIEWER.POSITION 3 3');

			press('ArrowLeft');
			press('ArrowLeft');
			await flush();

			expect(text('.viewer-name')).toBe('slides.pdf');
			expect(text('.viewer-position')).toBe('FILE_VIEWER.POSITION 1 3');
		});

		it('leaves an arrow with no file in its direction to the page, so that it scrolls the content', async () => {
			await open(message, 0);

			const left = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
			element('.viewer')!.dispatchEvent(left);

			expect(left.defaultPrevented).toBeFalse();
			expect(text('.viewer-name')).toBe('slides.pdf');

			const right = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
			element('.viewer')!.dispatchEvent(right);

			expect(right.defaultPrevented).toBeTrue();
		});

		it('leaves the arrows to the page when the message has one file', async () => {
			await open([file('sales.csv')]);

			const keys = ['ArrowLeft', 'ArrowRight'].map(
				(key) => new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
			);

			keys.forEach((key) => element('.viewer')!.dispatchEvent(key));

			expect(keys.map(({ defaultPrevented }) => defaultPrevented)).toEqual([false, false]);
		});

		it('gives the focus to the renderer of the file, which scrolls with the arrows, and keeps the arrows working', async () => {
			await open([file('notes.md'), file('log.txt'), file('sales.csv')]);

			expect(document.activeElement).toBe(element('ov-markdown-viewer'));
			expect(element('ov-markdown-viewer')!.getAttribute('tabindex')).toBe('0');

			press('ArrowRight', document.activeElement as HTMLElement);
			await flush();

			expect(document.activeElement).toBe(element('ov-text-viewer'));
			expect(element('ov-text-viewer')!.getAttribute('tabindex')).toBe('0');

			press('ArrowRight', document.activeElement as HTMLElement);
			await flush();

			expect(document.activeElement).toBe(element('ov-csv-viewer'));
			expect(element('ov-csv-viewer')!.getAttribute('tabindex')).toBe('0');
		});

		it('keeps the focus in the viewer when it moves to a file it cannot show', async () => {
			await open([file('notes.md'), file('log.txt', 3 * MB)]);

			press('ArrowRight', document.activeElement as HTMLElement);
			await flush();

			expect(element('.viewer-problem')).not.toBeNull();
			expect(document.activeElement).toBe(element('.viewer'));
		});

		it('leaves the focus where the participant moved it out of the viewer', async () => {
			await open([file('notes.md'), file('log.txt', 3 * MB)]);

			const chatInput = document.body.appendChild(document.createElement('input'));

			chatInput.focus();
			press('ArrowRight', element('.viewer')!);
			await flush();

			expect(element('.viewer-problem')).not.toBeNull();
			expect(document.activeElement).toBe(chatInput);
			chatInput.remove();
		});

		it('moves with the arrows on screen, which stop at the ends', async () => {
			await open(message, 0);

			const previous = element<HTMLButtonElement>('[aria-label="FILE_VIEWER.PREVIOUS"]')!;
			const next = element<HTMLButtonElement>('[aria-label="FILE_VIEWER.NEXT"]')!;

			expect(previous.disabled).toBeTrue();

			next.click();
			next.click();
			await flush();

			expect(text('.viewer-name')).toBe('notes.md');
			expect(next.disabled).toBeTrue();
		});

		it('shows no arrows and no place for a message with one file', async () => {
			await open([file('slides.pdf')]);

			expect(element('.viewer-position')).toBeNull();
			expect(element('[aria-label="FILE_VIEWER.NEXT"]')).toBeNull();
		});
	});

	describe('closing', () => {
		it('closes with its button and with Escape', async () => {
			await open([file('notes.md')]);
			element('.close')!.click();
			await flush();

			expect(element('.viewer')).toBeNull();

			await open([file('notes.md')]);
			press('Escape');
			await flush();

			expect(element('.viewer')).toBeNull();
		});

		it('has an arrow that goes back to the chat, for the phone, which closes it too', async () => {
			await open([file('notes.md')]);

			element('.back')!.click();
			await flush();

			expect(element('.viewer')).toBeNull();
		});

		it('gives the focus back to what had it when it opened', async () => {
			await open([file('notes.md')]);

			expect(document.activeElement).toBe(element('ov-markdown-viewer'));

			viewer.close();
			await flush();

			expect(document.activeElement).toBe(opener);
		});

		it('closes when the participant leaves the meeting, which takes the viewer away', async () => {
			await open([file('notes.md')]);

			fixture.destroy();

			expect(viewer.file()).toBeUndefined();
		});
	});

	describe('downloading', () => {
		it('downloads the file on show', async () => {
			await open([file('notes.md')]);
			element('[aria-label="PANEL.CHAT.DOWNLOAD_FILE notes.md"]')!.click();
			await flush();

			expect(download).toHaveBeenCalledOnceWith(file('notes.md'));
			expect(element('.viewer-note')).toBeNull();
		});

		it('says the download failed', async () => {
			download.and.resolveTo('failed');
			await open([file('notes.md')]);
			element('[aria-label="PANEL.CHAT.DOWNLOAD_FILE notes.md"]')!.click();
			await flush();

			expect(text('.viewer-note')).toBe('PANEL.CHAT.FILE_DOWNLOAD_FAILED');
		});
	});

	describe('what it cannot show', () => {
		it('says a text file of 3 MB is too large to show and offers its download', async () => {
			await open([file('log.txt', 3 * MB)]);

			expect(text('.viewer-problem p')).toBe('FILE_VIEWER.TOO_LARGE');
			expect(element('.problem-download')).not.toBeNull();
			expect(fetchSpy).not.toHaveBeenCalled();

			element('.problem-download')!.click();
			await flush();

			expect(download).toHaveBeenCalledOnceWith(file('log.txt', 3 * MB));
		});

		it('says it cannot show a PDF that needs a password and offers its download', async () => {
			pdfjs.open.and.rejectWith(Object.assign(new Error('No password given'), { name: 'PasswordException' }));
			await open([file('secret.pdf')]);

			expect(text('.viewer-problem p')).toBe('FILE_VIEWER.CANNOT_SHOW');
			expect(element('.problem-download')).not.toBeNull();
		});

		it('says the file is no longer available, without a download, when the server does not have it', async () => {
			fetchSpy.and.resolveTo(new Response(null, { status: 404 }));
			await open([file('notes.md')]);

			expect(text('.viewer-problem p')).toBe('PANEL.CHAT.FILE_UNAVAILABLE');
			expect(element('.problem-download')).toBeNull();
		});

		it('says the file is no longer available when the download finds it gone', async () => {
			download.and.resolveTo('unavailable');
			await open([file('notes.md')]);
			element('[aria-label="PANEL.CHAT.DOWNLOAD_FILE notes.md"]')!.click();
			await flush();

			expect(text('.viewer-problem p')).toBe('PANEL.CHAT.FILE_UNAVAILABLE');
		});

		it('forgets what happened to a file when the next one is shown', async () => {
			await open([file('log.txt', 3 * MB), file('notes.md')]);

			expect(element('.viewer-problem')).not.toBeNull();

			press('ArrowRight');
			await flush();

			expect(element('.viewer-problem')).toBeNull();
			expect(element('ov-markdown-viewer')).not.toBeNull();
		});
	});

	describe('in an encrypted meeting', () => {
		beforeEach(() => filesEncrypted.set(true));

		it('shows the decrypted content of the files, which the URL of the file would not give', async () => {
			decryptedBlob.and.resolveTo(new Blob(['# Heading']));
			await open([file('notes.md')]);

			while (!element('ov-markdown-viewer h1')) {
				await new Promise((resolve) => setTimeout(resolve));
				fixture.detectChanges();
			}

			expect(element('ov-markdown-viewer h1')!.textContent).toBe('Heading');
			expect(fetchSpy).not.toHaveBeenCalled();
		});

		it('says the file could not be decrypted, without a download, when it does not decrypt', async () => {
			decryptedBlob.and.rejectWith(new FileReadError('undecryptable'));
			await open([file('notes.md')]);

			expect(text('.viewer-problem p')).toBe('PANEL.CHAT.FILE_UNDECRYPTABLE');
			expect(element('.problem-download')).toBeNull();
		});

		it('says the same when the download finds that it does not decrypt', async () => {
			download.and.resolveTo('undecryptable');
			decryptedBlob.and.resolveTo(new Blob(['# Heading']));
			await open([file('notes.md')]);
			element('[aria-label="PANEL.CHAT.DOWNLOAD_FILE notes.md"]')!.click();
			await flush();

			expect(text('.viewer-problem p')).toBe('PANEL.CHAT.FILE_UNDECRYPTABLE');
			expect(element('.problem-download')).toBeNull();
		});
	});

	it('shows each type of file with the renderer of its type', async () => {
		pdfjs.open.and.resolveTo({
			numPages: 1,
			loadingTask: { destroy: async () => {} },
			getPage: () => new Promise(() => {})
		} as never);
		await open([file('plan.pdf'), file('panel.png'), file('notes.md'), file('log.txt'), file('sales.csv')]);

		const shown = async () => {
			await flush();

			return ['pdf', 'image', 'markdown', 'text', 'csv'].find((kind) => element(`ov-${kind}-viewer`));
		};

		const kinds = [await shown()];

		for (let i = 0; i < 4; i++) {
			press('ArrowRight');
			kinds.push(await shown());
		}

		expect(kinds).toEqual(['pdf', 'image', 'markdown', 'text', 'csv']);
	});

	describe('beside the videos', () => {
		let stage: ComponentFixture<StageHostComponent>;

		const box = (selector: string) =>
			stage.nativeElement.querySelector(selector).getBoundingClientRect() as DOMRect;

		const place = async (beside: boolean, captions: boolean) => {
			stage.componentInstance.beside.set(beside);
			stage.componentInstance.captions.set(captions);
			stage.nativeElement
				.querySelector('#meeting-stage')
				.style.setProperty('--ov-viewer-column-width', beside ? '200px' : '');
			stage.detectChanges();
			await stage.whenStable();
		};

		beforeEach(async () => {
			stage = TestBed.createComponent(StageHostComponent);
			await place(false, false);
		});

		it('takes the area from the column of videos to the toolbar, and the whole area where it covers them', async () => {
			expect(box('ov-file-viewer').left).toBe(box('#meeting-stage').left);

			await place(true, false);

			expect(box('ov-file-viewer').left).toBe(box('#meeting-stage').left + 200);
			expect(box('#meeting-stage').bottom - box('ov-file-viewer').bottom).toBe(70);
		});

		it('gives up the height of the captions band, so the band shows under the viewer and the column', async () => {
			await place(true, true);

			expect(box('#meeting-stage').bottom - box('ov-file-viewer').bottom).toBe(70 + box('#band').height);
			expect(box('#band').height).toBeGreaterThan(0);
		});

		it('leaves the captions to the viewer where it covers the videos', async () => {
			await place(false, true);

			expect(box('#meeting-stage').bottom - box('ov-file-viewer').bottom).toBe(70);
		});
	});
});
