import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { ChatFilesService } from '../../../services/chat/chat-files.service';
import { FileViewerProblem } from '../file-renderer';
import { ImageViewerComponent } from './image-viewer.component';

describe('ImageViewerComponent', () => {
	let fixture: ComponentFixture<ImageViewerComponent>;
	let isAvailable: jasmine.Spy;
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
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: ChatFilesService, useValue: { isAvailable } },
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
			sizeBytes: 10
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
});
