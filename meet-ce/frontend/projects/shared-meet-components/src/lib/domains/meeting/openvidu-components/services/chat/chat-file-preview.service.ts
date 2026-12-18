import { inject, Service } from '@angular/core';
import { chatFileViewKindOf } from '../../models/chat.model';
import { PdfjsService } from '../file-viewer/pdfjs.service';

/** The longest side of a preview, in pixels. */
const PREVIEW_SIDE = 480;
const PREVIEW_QUALITY = 0.8;

/**
 * Makes the preview of an image or a PDF that is attached to a message: the image reduced, or the first page, as WebP,
 * or as JPEG in the browsers that cannot encode WebP.
 * @internal
 */
@Service()
export class ChatFilePreviewService {
	private readonly pdfjs = inject(PdfjsService);

	/**
	 * The preview of the file, or `undefined` when it cannot be made: a PDF with a password, an image too large to
	 * decode. Aborting `signal` ends the worker that reads a PDF.
	 */
	async make(file: File, signal: AbortSignal): Promise<Blob | undefined> {
		try {
			const canvas =
				chatFileViewKindOf(file) === 'pdf'
					? await this.drawFirstPage(file, signal)
					: await this.drawImage(file);

			return await this.encode(canvas);
		} catch {
			return undefined;
		}
	}

	private async drawImage(file: File): Promise<HTMLCanvasElement> {
		const image = await createImageBitmap(file);

		try {
			const scale = Math.min(1, PREVIEW_SIDE / Math.max(image.width, image.height));
			const canvas = this.canvasOf(image.width * scale, image.height * scale);

			canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);

			return canvas;
		} finally {
			image.close();
		}
	}

	private async drawFirstPage(file: File, signal: AbortSignal): Promise<HTMLCanvasElement> {
		const pdf = await this.pdfjs.open({ data: new Uint8Array(await file.arrayBuffer()) }, signal);

		try {
			const page = await pdf.getPage(1);
			const { width, height } = page.getViewport({ scale: 1 });
			const viewport = page.getViewport({ scale: PREVIEW_SIDE / Math.max(width, height) });
			const canvas = this.canvasOf(viewport.width, viewport.height);

			await page.render({ canvas, viewport }).promise;

			return canvas;
		} finally {
			void pdf.loadingTask.destroy();
		}
	}

	private canvasOf(width: number, height: number): HTMLCanvasElement {
		const canvas = document.createElement('canvas');

		canvas.width = Math.max(1, Math.round(width));
		canvas.height = Math.max(1, Math.round(height));

		return canvas;
	}

	private async encode(canvas: HTMLCanvasElement): Promise<Blob> {
		const webp = await this.toBlob(canvas, 'image/webp');

		return webp?.type === 'image/webp' ? webp : (await this.toBlob(canvas, 'image/jpeg'))!;
	}

	private toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
		return new Promise((resolve) => canvas.toBlob(resolve, type, PREVIEW_QUALITY));
	}
}
