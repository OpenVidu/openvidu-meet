import { inject, Service } from '@angular/core';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { AssetsService } from '../../../../../shared/services/assets.service';

/** A PDF that pdf.js reads in parts through a function of Meet's own, as when the file is encrypted. */
export interface PdfRangeSource {
	/** Size of the PDF in bytes. */
	length: number;
	/** The bytes `begin` to `end` (exclusive); aborting `signal` stops the read. */
	read(begin: number, end: number, signal: AbortSignal): Promise<Uint8Array>;
	/** Hears what stopped a read, whose part pdf.js then never gets. */
	onError(error: unknown): void;
}

/**
 * What a PDF is opened from: its URL, from which pdf.js asks only for the parts it draws, its bytes, or a function that
 * reads the parts it asks for.
 */
export type PdfSource = { url: string } | { data: Uint8Array } | { range: PdfRangeSource };

const ONLY_THE_PARTS_DRAWN = { disableStream: true, disableAutoFetch: true };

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

		const task =
			'range' in source
				? this.openRange(pdfjs, source.range, signal)
				: pdfjs.getDocument({ ...source, ...ONLY_THE_PARTS_DRAWN });

		signal?.addEventListener('abort', () => void task.destroy(), { once: true });

		try {
			return await task.promise;
		} catch (error) {
			void task.destroy();
			throw error;
		}
	}

	/** Opens a PDF whose ranges pdf.js asks of the source, until the task is destroyed. */
	private openRange(
		pdfjs: typeof import('pdfjs-dist'),
		{ length, read, onError }: PdfRangeSource,
		signal = new AbortController().signal
	): PDFDocumentLoadingTask {
		const transport = new pdfjs.PDFDataRangeTransport(length, null);
		const task = pdfjs.getDocument({ range: transport, ...ONLY_THE_PARTS_DRAWN });

		transport.requestDataRange = (begin, end) => {
			if (task.destroyed) return;

			read(begin, Math.min(end, length), signal)
				.then((bytes) => {
					if (!task.destroyed) transport.onDataRange(begin, bytes);
				})
				.catch(onError);
		};

		transport.transportReady(undefined);

		return task;
	}

	private load(): Promise<typeof import('pdfjs-dist')> {
		this.library ??= import('pdfjs-dist').then((pdfjs) => {
			pdfjs.GlobalWorkerOptions.workerSrc = this.assets.pdfWorker;

			return pdfjs;
		});

		return this.library;
	}
}
