import { inject, Service } from '@angular/core';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { AssetsService } from '../../../../../shared/services/assets.service';

/** What a PDF is opened from: its URL, from which pdf.js asks only for the parts it draws, or its bytes. */
export type PdfSource = { url: string } | { data: Uint8Array };

/**
 * pdf.js, which is downloaded the first time a PDF is drawn, with its worker served by the Meet server.
 * @internal
 */
@Service()
export class PdfjsService {
	private readonly assets = inject(AssetsService);

	private library?: Promise<typeof import('pdfjs-dist')>;

	/**
	 * Opens a PDF; rejects with the error of pdf.js, whose `name` says why it could not be opened. The worker of a PDF
	 * that cannot be opened ends with it, and aborting `signal` ends the worker of the PDF whether it opened or not.
	 */
	async open(source: PdfSource, signal?: AbortSignal): Promise<PDFDocumentProxy> {
		const pdfjs = await this.load();

		signal?.throwIfAborted();

		const task = pdfjs.getDocument({
			...source,
			disableStream: true,
			disableAutoFetch: true
		});

		signal?.addEventListener('abort', () => void task.destroy(), { once: true });

		try {
			return await task.promise;
		} catch (error) {
			void task.destroy();
			throw error;
		}
	}

	private load(): Promise<typeof import('pdfjs-dist')> {
		this.library ??= import('pdfjs-dist').then((pdfjs) => {
			pdfjs.GlobalWorkerOptions.workerSrc = this.assets.pdfWorker;

			return pdfjs;
		});

		return this.library;
	}
}
