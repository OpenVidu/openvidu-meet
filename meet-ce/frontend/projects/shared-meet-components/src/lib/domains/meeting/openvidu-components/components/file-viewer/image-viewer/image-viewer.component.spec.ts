import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { FILE_CONTENT_SOURCE } from '../../../models/file-content-source.model';
import { ChatFilesService, FileReadError } from '../../../services/chat/chat-files.service';
import { FileViewerProblem } from '../file-renderer';
import { ImageViewerComponent } from './image-viewer.component';

describe('ImageViewerComponent', () => {
	let fixture: ComponentFixture<ImageViewerComponent>;
	let isAvailable: jasmine.Spy;
	let chatFiles: { isAvailable: jasmine.Spy; encrypted: WritableSignal<boolean>; decryptedBlob: jasmine.Spy };
	let problems: FileViewerProblem[];

	const image = () => fixture.nativeElement.querySelector('img') as HTMLImageElement;
	const stage = () => fixture.nativeElement.querySelector('.stage') as HTMLElement;
	const button = (label: string) =>
		fixture.nativeElement.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement;
	const scale = () => Number(/scale\(([\d.]+)\)/.exec(image().style.transform)![1]);

	const translation = () => {
		const [, x, y] = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(image().style.transform)!;

		return { x: Number(x), y: Number(y) };
	};

	const pointer = (type: string, id: number, x: number, y: number) =>
		stage().dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true }));

	beforeEach(async () => {
		problems = [];
		isAvailable = jasmine.createSpy('isAvailable').and.resolveTo(true);
		chatFiles = { isAvailable, encrypted: signal(false), decryptedBlob: jasmine.createSpy('decryptedBlob') };
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: FILE_CONTENT_SOURCE, useExisting: ChatFilesService },
				{ provide: ChatFilesService, useValue: chatFiles },
				{
					provide: TranslateService,
					useValue: { translate: (key: string) => key, translationsLoaded: signal(0), locale: 'en' }
				}
			]
		});
		fixture = TestBed.createComponent(ImageViewerComponent);
		fixture.componentRef.setInput('file', {
			fileId: 'f1',
			name: 'panel.png',
			mimeType: 'image/png',
			size: 10
		});
		fixture.componentRef.setInput('url', '/files/f1');
		fixture.componentInstance.failed.subscribe((problem) => problems.push(problem));
		fixture.detectChanges();
		spyOn(stage(), 'setPointerCapture');
	});

	it('shows the file itself, fitted to the viewer', () => {
		expect(image().getAttribute('src')).toBe('/files/f1');
		expect(image().alt).toBe('panel.png');
		expect(scale()).toBe(1);
		expect(button('FILE_VIEWER.ZOOM_OUT').disabled).toBeTrue();
	});

	it('grows when zoomed in, up to a limit, and goes back to fit with its button', () => {
		button('FILE_VIEWER.ZOOM_IN').click();
		fixture.detectChanges();

		expect(scale()).toBe(1.25);
		expect(button('FILE_VIEWER.ZOOM_OUT').disabled).toBeFalse();

		for (let i = 0; i < 20; i++) button('FILE_VIEWER.ZOOM_IN').click();

		fixture.detectChanges();

		expect(scale()).toBe(8);

		button('FILE_VIEWER.ZOOM_FIT').click();
		fixture.detectChanges();

		expect(scale()).toBe(1);
	});

	it('zooms with the wheel, without scrolling the page', () => {
		const zoomIn = new WheelEvent('wheel', { deltaY: -100, cancelable: true, bubbles: true });

		stage().dispatchEvent(zoomIn);
		fixture.detectChanges();

		expect(zoomIn.defaultPrevented).toBeTrue();
		expect(scale()).toBe(1.25);

		stage().dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));
		fixture.detectChanges();

		expect(scale()).toBe(1);
	});

	it('moves around when it is zoomed in and dragged, and does not move when it fits', () => {
		pointer('pointerdown', 1, 100, 100);
		pointer('pointermove', 1, 130, 90);
		fixture.detectChanges();

		expect(translation()).toEqual({ x: 0, y: 0 });

		button('FILE_VIEWER.ZOOM_IN').click();
		pointer('pointerdown', 1, 100, 100);
		pointer('pointermove', 1, 130, 90);
		pointer('pointerup', 1, 130, 90);
		pointer('pointermove', 1, 400, 400);
		fixture.detectChanges();

		expect(translation()).toEqual({ x: 30, y: -10 });
	});

	it('zooms with two fingers, by how much farther apart they get', () => {
		pointer('pointerdown', 1, 100, 100);
		pointer('pointerdown', 2, 200, 100);
		pointer('pointermove', 2, 300, 100);
		pointer('pointermove', 2, 400, 100);
		fixture.detectChanges();

		expect(scale()).toBeCloseTo(300 / 200, 5);
	});

	it('says the file is no longer available when it cannot be drawn and the server does not have it', async () => {
		isAvailable.and.resolveTo(false);

		await fixture.componentInstance['onError']();

		expect(isAvailable).toHaveBeenCalledOnceWith('f1');
		expect(problems).toEqual(['unavailable']);
	});

	it('says it cannot show a file that cannot be drawn and is there', async () => {
		image().dispatchEvent(new Event('error'));
		await isAvailable.calls.mostRecent().returnValue;

		expect(problems).toEqual(['unreadable']);
	});

	describe('in an encrypted meeting', () => {
		const open = async () => {
			fixture = TestBed.createComponent(ImageViewerComponent);
			fixture.componentRef.setInput('file', {
				fileId: 'f1',
				name: 'panel.png',
				mimeType: 'image/png',
				size: 10
			});
			fixture.componentRef.setInput('url', '/files/f1');
			fixture.componentInstance.failed.subscribe((problem) => problems.push(problem));
			fixture.detectChanges();
			await fixture.whenStable();
			fixture.detectChanges();
		};

		beforeEach(() => {
			fixture.destroy();
			problems = [];
			chatFiles.encrypted.set(true);
		});

		it('draws the decrypted file from an object URL instead of the URL of the file', async () => {
			chatFiles.decryptedBlob.and.resolveTo(new Blob(['png'], { type: 'image/png' }));
			await open();

			expect(image().getAttribute('src')).toMatch(/^blob:/);
			expect(chatFiles.decryptedBlob).toHaveBeenCalledOnceWith(
				jasmine.objectContaining({ fileId: 'f1' }),
				undefined,
				jasmine.any(AbortSignal)
			);
			expect(problems).toEqual([]);
		});

		it('draws nothing while the file downloads, and revokes the object URL when it is destroyed', async () => {
			let resolve!: (blob: Blob) => void;

			chatFiles.decryptedBlob.and.returnValue(new Promise<Blob>((done) => (resolve = done)));
			await open();

			expect(image().hasAttribute('src')).toBeFalse();

			const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();

			resolve(new Blob(['png']));
			await fixture.whenStable();
			fixture.detectChanges();

			const url = image().getAttribute('src')!;

			fixture.destroy();

			expect(revoke).toHaveBeenCalledOnceWith(url);
		});

		it('says it could not be decrypted when the file does not decrypt', async () => {
			chatFiles.decryptedBlob.and.rejectWith(new FileReadError('undecryptable'));
			await open();

			expect(problems).toEqual(['undecryptable']);
		});

		it('says the file is no longer available when the server does not have it', async () => {
			chatFiles.decryptedBlob.and.rejectWith(new FileReadError('unavailable'));
			await open();

			expect(problems).toEqual(['unavailable']);
		});

		it('stops downloading the file when it is destroyed', async () => {
			chatFiles.decryptedBlob.and.returnValue(new Promise(() => {}));
			await open();
			const signal = chatFiles.decryptedBlob.calls.mostRecent().args[2] as AbortSignal;

			fixture.destroy();
			await Promise.resolve();

			expect(signal.aborted).toBeTrue();
			expect(problems).toEqual([]);
		});
	});
});
