import {
	afterNextRender,
	Component,
	DestroyRef,
	effect,
	ElementRef,
	inject,
	OnInit,
	signal,
	viewChild
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { TranslatePipe } from '../../../pipes/translate.pipe';
import { PdfjsService, type PdfSource } from '../../../services/file-viewer/pdfjs.service';
import { FileRenderer, FileViewerProblem } from '../file-renderer';

/** A link of the page, as the box it covers over the page in CSS pixels. */
interface PdfLink {
	href: string;
	left: number;
	top: number;
	width: number;
	height: number;
}

const OPENED_LINK = /^(?:https?|mailto):/i;

/** The limits of a canvas in the strictest browser supported, iOS Safari. */
const MAX_CANVAS_SIDE = 32_767;
const MAX_CANVAS_AREA = 16_777_216;

const canDraw = (width: number, height: number): boolean =>
	width >= 1 &&
	height >= 1 &&
	width <= MAX_CANVAS_SIDE &&
	height <= MAX_CANVAS_SIDE &&
	width * height <= MAX_CANVAS_AREA;

/**
 * Shows a PDF one page at a time, asking the server only for the parts the page needs. Its links open in a new tab when
 * they go to `http`, `https` or `mailto`.
 * @internal
 */
@Component({
	selector: 'ov-pdf-viewer',
	imports: [MatIconModule, MatTooltipModule, TranslatePipe],
	templateUrl: './pdf-viewer.component.html',
	styleUrl: './pdf-viewer.component.scss',
	host: { tabindex: '0', '(keydown)': 'onKeydown($event)' }
})
export class PdfViewerComponent extends FileRenderer implements OnInit {
	private readonly pdfjs = inject(PdfjsService);
	private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
	private readonly canvasHost = viewChild.required<ElementRef<HTMLElement>>('canvasHost');

	private readonly pdf = signal<PDFDocumentProxy | undefined>(undefined);
	protected readonly pages = signal(0);
	protected readonly page = signal(1);
	protected readonly links = signal<PdfLink[]>([]);
	protected readonly size = signal({ width: 0, height: 0 });
	private readonly width = signal(0);
	private readonly closed = new AbortController();

	constructor() {
		super();

		const destroyed = inject(DestroyRef);
		const observer = new ResizeObserver(([entry]) => this.width.set(Math.floor(entry.contentRect.width)));

		afterNextRender(() => {
			this.width.set(this.stage().nativeElement.clientWidth);
			observer.observe(this.stage().nativeElement);
		});
		destroyed.onDestroy(() => {
			observer.disconnect();
			this.closed.abort();
		});

		effect((onCleanup) => {
			const pdf = this.pdf();
			const page = this.page();
			const width = this.width();
			let cancelled = false;

			onCleanup(() => (cancelled = true));

			if (pdf && width > 0) void this.draw(pdf, page, width, () => cancelled);
		});
	}

	async ngOnInit(): Promise<void> {
		try {
			const pdf = await this.pdfjs.open(this.source(), this.closed.signal);

			if (this.closed.signal.aborted) return;

			this.pages.set(pdf.numPages);
			this.pdf.set(pdf);
		} catch (error) {
			this.fail(this.problemOf(error));
		}
	}

	/** Where pdf.js reads the PDF from: its URL, or in an encrypted meeting the chunks it decrypts as it needs them. */
	private source(): PdfSource {
		return this.contentSource.encrypted()
			? { range: this.contentSource.pdfRange(this.file(), (error) => this.fail(this.problemOf(error))) }
			: { url: this.url() };
	}

	private fail(problem: FileViewerProblem): void {
		if (this.closed.signal.aborted) return;

		this.closed.abort();
		this.failed.emit(problem);
	}

	protected go(step: 1 | -1): void {
		this.page.update((page) => Math.min(this.pages(), Math.max(1, page + step)));
		this.stage().nativeElement.scrollTop = 0;
	}

	protected onKeydown(event: KeyboardEvent): void {
		if (event.key === 'PageDown') this.go(1);
		else if (event.key === 'PageUp') this.go(-1);
		else return;

		event.preventDefault();
	}

	private async draw(pdf: PDFDocumentProxy, number: number, width: number, cancelled: () => boolean): Promise<void> {
		try {
			const page = await pdf.getPage(number);
			const scale = width / page.getViewport({ scale: 1 }).width;
			const viewport = page.getViewport({ scale });
			const ratio = window.devicePixelRatio || 1;
			const canvas = document.createElement('canvas');
			const canvasWidth = Math.floor(viewport.width * ratio);
			const canvasHeight = Math.floor(viewport.height * ratio);

			if (!canDraw(canvasWidth, canvasHeight)) {
				if (!cancelled()) this.fail('unreadable');

				return;
			}

			canvas.width = canvasWidth;
			canvas.height = canvasHeight;
			canvas.style.width = `${viewport.width}px`;
			canvas.style.height = `${viewport.height}px`;

			await page.render({ canvas, viewport: page.getViewport({ scale: scale * ratio }) }).promise;

			const annotations = await page.getAnnotations();

			if (cancelled()) return;

			this.canvasHost().nativeElement.replaceChildren(canvas);
			this.size.set({ width: viewport.width, height: viewport.height });
			this.links.set(
				annotations.flatMap((annotation) => {
					if (annotation.subtype !== 'Link' || !OPENED_LINK.test(annotation.url ?? '')) return [];

					const [x1, y1] = viewport.convertToViewportPoint(annotation.rect[0], annotation.rect[1]);
					const [x2, y2] = viewport.convertToViewportPoint(annotation.rect[2], annotation.rect[3]);

					return [
						{
							href: annotation.url,
							left: Math.min(x1, x2),
							top: Math.min(y1, y2),
							width: Math.abs(x2 - x1),
							height: Math.abs(y2 - y1)
						}
					];
				})
			);
		} catch (error) {
			if (!cancelled() && (error as Error).name !== 'RenderingCancelledException') this.fail('unreadable');
		}
	}
}
