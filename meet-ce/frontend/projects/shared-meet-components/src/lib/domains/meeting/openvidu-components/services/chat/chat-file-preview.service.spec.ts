import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PdfjsService } from '../file-viewer/pdfjs.service';
import { ChatFilePreviewService } from './chat-file-preview.service';

/** A GIF of two frames of one pixel each, the first red and the second blue. */
const ANIMATED_GIF = Uint8Array.from(
	atob(
		'R0lGODlhAQABAIEAAP8AAAAA/wAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAQABAAACAkQBACH5BAAKAAAALAAAAAABAAEAAAICTAEAOw=='
	),
	(char) => char.charCodeAt(0)
);

const canvasOf = async (width: number, height: number): Promise<Blob> => {
	const canvas = document.createElement('canvas');

	canvas.width = width;
	canvas.height = height;

	const context = canvas.getContext('2d')!;

	context.fillStyle = '#2060c0';
	context.fillRect(0, 0, width, height);

	return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'));
};

const sizeOf = async (blob: Blob): Promise<{ width: number; height: number }> => {
	const { width, height } = await createImageBitmap(blob);

	return { width, height };
};

describe('ChatFilePreviewService', () => {
	let service: ChatFilePreviewService;
	let pdfjs: jasmine.SpyObj<PdfjsService>;
	let signal: AbortSignal;

	beforeEach(() => {
		signal = new AbortController().signal;
		pdfjs = jasmine.createSpyObj<PdfjsService>('PdfjsService', ['open']);
		TestBed.configureTestingModule({
			providers: [provideZonelessChangeDetection(), { provide: PdfjsService, useValue: pdfjs }]
		});
		service = TestBed.inject(ChatFilePreviewService);
	});

	describe('an image', () => {
		it('is reduced to 480 pixels on its longest side and encoded as WebP', async () => {
			const preview = await service.make(new File([await canvasOf(1920, 1080)], 'panel.png'), signal);

			expect(preview!.type).toBe('image/webp');
			expect(await sizeOf(preview!)).toEqual({ width: 480, height: 270 });
		});

		it('is not enlarged when it is smaller', async () => {
			const preview = await service.make(new File([await canvasOf(120, 60)], 'icon.png'), signal);

			expect(await sizeOf(preview!)).toEqual({ width: 120, height: 60 });
		});

		it('is encoded as JPEG in a browser that cannot encode WebP', async () => {
			const toBlob = HTMLCanvasElement.prototype.toBlob;

			spyOn(HTMLCanvasElement.prototype, 'toBlob').and.callFake(function (
				this: HTMLCanvasElement,
				callback: BlobCallback,
				type?: string,
				quality?: number
			) {
				toBlob.call(this, callback, type === 'image/webp' ? 'image/png' : type, quality);
			});

			const preview = await service.make(new File([await canvasOf(600, 600)], 'panel.png'), signal);

			expect(preview!.type).toBe('image/jpeg');
		});

		it('is the first frame of an animated GIF', async () => {
			const preview = await service.make(new File([ANIMATED_GIF], 'party.gif'), signal);
			const frame = await createImageBitmap(preview!);
			const canvas = document.createElement('canvas');

			canvas.width = canvas.height = 1;
			canvas.getContext('2d')!.drawImage(frame, 0, 0);

			const [red, , blue] = canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data;

			expect(red).toBeGreaterThan(200);
			expect(blue).toBeLessThan(60);
		});

		it('is not made for bytes that are not an image', async () => {
			expect(await service.make(new File(['not an image'], 'panel.png'), signal)).toBeUndefined();
		});
	});

	describe('a PDF', () => {
		const pdfOf = (page: { width: number; height: number }) => {
			const drawn: { width: number; height: number }[] = [];
			const destroy = jasmine.createSpy('destroy').and.resolveTo();

			pdfjs.open.and.resolveTo({
				loadingTask: { destroy },
				getPage: async () => ({
					getViewport: ({ scale }: { scale: number }) => ({
						width: page.width * scale,
						height: page.height * scale
					}),
					render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
						canvas.getContext('2d')!.fillRect(0, 0, canvas.width, canvas.height);
						drawn.push({ width: canvas.width, height: canvas.height });

						return { promise: Promise.resolve() };
					}
				})
			} as never);

			return { drawn, destroy };
		};

		it('is its first page, drawn to 480 pixels on its longest side', async () => {
			const { drawn, destroy } = pdfOf({ width: 600, height: 800 });
			const preview = await service.make(new File(['%PDF'], 'plan.pdf'), signal);

			expect(pdfjs.open).toHaveBeenCalledOnceWith({ data: jasmine.any(Uint8Array) }, signal);
			expect(drawn).toEqual([{ width: 360, height: 480 }]);
			expect(preview!.type).toBe('image/webp');
			expect(await sizeOf(preview!)).toEqual({ width: 360, height: 480 });
			expect(destroy).toHaveBeenCalled();
		});

		it('is not made when it needs a password', async () => {
			pdfjs.open.and.rejectWith(Object.assign(new Error('No password given'), { name: 'PasswordException' }));

			expect(await service.make(new File(['%PDF'], 'secret.pdf'), signal)).toBeUndefined();
		});

		it('is not made when drawing its page fails, and the document is released', async () => {
			const destroy = jasmine.createSpy('destroy').and.resolveTo();

			pdfjs.open.and.resolveTo({
				loadingTask: { destroy },
				getPage: () => Promise.reject(new Error('broken'))
			} as never);

			expect(await service.make(new File(['%PDF'], 'broken.pdf'), signal)).toBeUndefined();
			expect(destroy).toHaveBeenCalled();
		});
	});
});
