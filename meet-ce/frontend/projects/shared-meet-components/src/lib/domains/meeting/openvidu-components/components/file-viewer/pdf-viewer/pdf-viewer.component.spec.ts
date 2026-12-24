import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { FILE_CONTENT_SOURCE } from '../../../models/file-content-source.model';
import { ChatFilesService, FileReadError } from '../../../services/chat/chat-files.service';
import { PdfjsService } from '../../../services/file-viewer/pdfjs.service';
import { FileViewerProblem } from '../file-renderer';
import { PdfViewerComponent } from './pdf-viewer.component';

interface Annotation {
	subtype: string;
	url?: string;
	rect: number[];
}

describe('PdfViewerComponent', () => {
	let fixture: ComponentFixture<PdfViewerComponent>;
	let pdfjs: jasmine.SpyObj<PdfjsService>;
	let filesEncrypted: WritableSignal<boolean>;
	let pdfRange: jasmine.Spy;
	let init: jasmine.Spy;
	let problems: FileViewerProblem[];
	let destroy: jasmine.Spy;
	let pagesDrawn: number[];

	const flush = async () => {
		for (let round = 0; round < 3; round++) {
			fixture.detectChanges();

			for (let i = 0; i < 20; i++) await Promise.resolve();
		}

		fixture.detectChanges();
	};

	const document_ = (pages: number, annotations: Annotation[] = [], pageSize = { width: 600, height: 800 }) => {
		pagesDrawn = [];
		destroy = jasmine.createSpy('destroy').and.resolveTo();

		return {
			numPages: pages,
			loadingTask: { destroy },
			getPage: async (number: number) => ({
				getViewport: ({ scale }: { scale: number }) => ({
					width: pageSize.width * scale,
					height: pageSize.height * scale,
					convertToViewportPoint: (x: number, y: number) => [x * scale, (pageSize.height - y) * scale]
				}),
				render: () => {
					pagesDrawn.push(number);

					return { promise: Promise.resolve() };
				},
				getAnnotations: async () => annotations
			})
		} as never;
	};

	const render = async () => {
		fixture = TestBed.createComponent(PdfViewerComponent);
		fixture.componentRef.setInput('file', {
			fileId: 'f1',
			name: 'plan.pdf',
			mimeType: 'application/pdf',
			size: 40
		});
		fixture.componentRef.setInput('url', '/files/f1');
		fixture.componentInstance.failed.subscribe((problem) => problems.push(problem));
		fixture.detectChanges();
		await init.calls.mostRecent().returnValue;
		await flush();
	};

	const position = () => fixture.nativeElement.querySelector('.page-position')?.textContent.trim();
	const button = (label: string) =>
		fixture.nativeElement.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement;
	const links = () => [...fixture.nativeElement.querySelectorAll('.page-link')] as HTMLAnchorElement[];

	beforeEach(() => {
		problems = [];
		pdfjs = jasmine.createSpyObj<PdfjsService>('PdfjsService', ['open']);
		filesEncrypted = signal(false);
		pdfRange = jasmine
			.createSpy('pdfRange')
			.and.callFake((_file, onError) => ({ length: 40, read: async () => new Uint8Array(), onError }));
		init = spyOn(PdfViewerComponent.prototype, 'ngOnInit').and.callThrough();
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: PdfjsService, useValue: pdfjs },
				{ provide: FILE_CONTENT_SOURCE, useExisting: ChatFilesService },
				{ provide: ChatFilesService, useValue: { encrypted: filesEncrypted, pdfRange } },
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

	it('opens the PDF from its URL and draws its first page', async () => {
		pdfjs.open.and.resolveTo(document_(3));
		await render();

		expect(pdfjs.open).toHaveBeenCalledOnceWith({ url: '/files/f1' }, jasmine.any(AbortSignal));
		expect(pagesDrawn).toEqual([1]);
		expect(position()).toBe('FILE_VIEWER.PAGE_POSITION 1 3');
		expect(fixture.nativeElement.querySelector('.canvas-host canvas')).not.toBeNull();
		expect(button('FILE_VIEWER.PREVIOUS_PAGE').disabled).toBeTrue();
	});

	it('turns pages one at a time with its buttons and with the page keys, and stops at its ends', async () => {
		pdfjs.open.and.resolveTo(document_(3));
		await render();

		button('FILE_VIEWER.NEXT_PAGE').click();
		await flush();

		expect(pagesDrawn).toEqual([1, 2]);
		expect(position()).toBe('FILE_VIEWER.PAGE_POSITION 2 3');

		fixture.nativeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
		await flush();

		expect(position()).toBe('FILE_VIEWER.PAGE_POSITION 3 3');
		expect(button('FILE_VIEWER.NEXT_PAGE').disabled).toBeTrue();

		fixture.nativeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }));
		await flush();

		expect(pagesDrawn).toEqual([1, 2, 3, 2]);
	});

	it('opens the links of the page to http, https and mailto in a new tab, and none other', async () => {
		pdfjs.open.and.resolveTo(
			document_(1, [
				{ subtype: 'Link', url: 'https://openvidu.io', rect: [10, 700, 110, 720] },
				{ subtype: 'Link', url: 'mailto:me@example.com', rect: [10, 600, 110, 620] },
				{ subtype: 'Link', url: 'javascript:alert(1)', rect: [10, 500, 110, 520] },
				{ subtype: 'Link', url: 'file:///etc/passwd', rect: [10, 400, 110, 420] },
				{ subtype: 'Link', rect: [10, 300, 110, 320] },
				{ subtype: 'Text', url: 'https://example.com', rect: [10, 200, 110, 220] }
			])
		);
		await render();

		expect(links().map((link) => link.getAttribute('href'))).toEqual([
			'https://openvidu.io',
			'mailto:me@example.com'
		]);
		expect(links().every((link) => link.target === '_blank' && link.rel === 'noopener noreferrer')).toBeTrue();
		expect(parseFloat(links()[0].style.width) / parseFloat(links()[0].style.left)).toBeCloseTo(10, 3);
	});

	it('says it cannot show a PDF that needs a password', async () => {
		pdfjs.open.and.rejectWith(Object.assign(new Error('No password given'), { name: 'PasswordException' }));
		await render();

		expect(problems).toEqual(['unreadable']);
	});

	it('says the file is no longer available when the server does not have it', async () => {
		pdfjs.open.and.rejectWith(Object.assign(new Error('Missing PDF'), { name: 'ResponseException', status: 404 }));
		await render();

		expect(problems).toEqual(['unavailable']);
	});

	it('says it cannot show a PDF whose page cannot be drawn', async () => {
		pdfjs.open.and.resolveTo({
			numPages: 1,
			loadingTask: { destroy: jasmine.createSpy('destroy') },
			getPage: () => Promise.reject(new Error('damaged'))
		} as never);
		await render();

		expect(problems).toEqual(['unreadable']);
	});

	it('says it cannot show a PDF whose page is too long or too narrow to draw', async () => {
		pdfjs.open.and.resolveTo(document_(1, [], { width: 10, height: 100_000 }));
		await render();

		expect(problems).toEqual(['unreadable']);
		expect(pagesDrawn).toEqual([]);
		expect(fixture.nativeElement.querySelector('.canvas-host canvas')).toBeNull();
	});

	it('says it cannot show a PDF whose page has no width', async () => {
		pdfjs.open.and.resolveTo(document_(1, [], { width: 0, height: 800 }));
		await render();

		expect(problems).toEqual(['unreadable']);
		expect(pagesDrawn).toEqual([]);
	});

	it('aborts the opening of the document when it goes away', async () => {
		pdfjs.open.and.resolveTo(document_(1));
		await render();

		const signal = pdfjs.open.calls.mostRecent().args[1]!;

		expect(signal.aborted).toBeFalse();

		fixture.destroy();

		expect(signal.aborted).toBeTrue();
	});

	it('says nothing when it goes away before the document opened, whether the opening then fails or not', async () => {
		const emissions: jasmine.Spy[] = [];

		for (const fails of [true, false]) {
			pdfjs.open.and.callFake(
				(_, signal) =>
					new Promise((resolve, reject) =>
						signal!.addEventListener('abort', () =>
							fails ? reject(new Error('Loading aborted')) : resolve(document_(1))
						)
					)
			);
			fixture = TestBed.createComponent(PdfViewerComponent);
			fixture.componentRef.setInput('file', {
				fileId: 'f1',
				name: 'plan.pdf',
				mimeType: 'application/pdf',
				size: 40
			});
			fixture.componentRef.setInput('url', '/files/f1');
			emissions.push(spyOn(fixture.componentInstance.failed, 'emit'));

			fixture.detectChanges();
			fixture.destroy();

			for (let i = 0; i < 20; i++) await Promise.resolve();
		}

		expect(emissions.every((emit) => !emit.calls.any())).toBeTrue();
	});

	describe('in an encrypted meeting', () => {
		beforeEach(() => filesEncrypted.set(true));

		it('opens the PDF from a range source that decrypts the chunks it needs, not from its URL', async () => {
			pdfjs.open.and.resolveTo(document_(2));
			await render();

			const [source] = pdfjs.open.calls.mostRecent().args;

			expect(source).toEqual({ range: jasmine.objectContaining({ length: 40 }) });
			expect(pdfRange).toHaveBeenCalledOnceWith(
				jasmine.objectContaining({ fileId: 'f1' }),
				jasmine.any(Function)
			);
			expect(pagesDrawn).toEqual([1]);
		});

		describe('when a read stops', () => {
			beforeEach(() => {
				pdfjs.open.and.returnValue(new Promise(() => {}));
				fixture = TestBed.createComponent(PdfViewerComponent);
				fixture.componentRef.setInput('file', {
					fileId: 'f1',
					name: 'plan.pdf',
					mimeType: 'application/pdf',
					size: 40
				});
				fixture.componentRef.setInput('url', '/files/f1');
				fixture.componentInstance.failed.subscribe((problem) => problems.push(problem));
				fixture.detectChanges();
			});

			it('says it could not be decrypted when a read finds that, once, and stops reading', () => {
				const onError = pdfRange.calls.mostRecent().args[1];

				onError(new FileReadError('undecryptable'));
				onError(new FileReadError('undecryptable'));

				expect(problems).toEqual(['undecryptable']);
				expect(pdfjs.open.calls.mostRecent().args[1]!.aborted).toBeTrue();
			});

			it('says the file is no longer available when a read finds it gone', () => {
				pdfRange.calls.mostRecent().args[1](new FileReadError('unavailable'));

				expect(problems).toEqual(['unavailable']);
			});

			it('says it cannot show the PDF when a read fails otherwise', () => {
				pdfRange.calls.mostRecent().args[1](new TypeError('Failed to fetch'));

				expect(problems).toEqual(['unreadable']);
			});
		});
	});
});
