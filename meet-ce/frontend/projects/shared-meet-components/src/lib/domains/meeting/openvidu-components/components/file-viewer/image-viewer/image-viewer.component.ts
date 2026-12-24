import { Component, computed, effect, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '../../../pipes/translate.pipe';
import { objectUrls } from '../../../utils/object-urls';
import { FileRenderer } from '../file-renderer';

const MAX_ZOOM = 8;
const ZOOM_STEP = 1.25;

/**
 * Shows an image, which zooms with its buttons, the wheel and two fingers and moves around with the pointer.
 * @internal
 */
@Component({
	selector: 'ov-image-viewer',
	imports: [MatIconModule, MatTooltipModule, TranslatePipe],
	templateUrl: './image-viewer.component.html',
	styleUrl: './image-viewer.component.scss'
})
export class ImageViewerComponent extends FileRenderer {
	private readonly objectUrl = objectUrls();
	/** What the image is drawn from: the URL of the file, or the decrypted file in an encrypted meeting. */
	protected readonly src = signal<string | undefined>(undefined);
	protected readonly zoom = signal(1);
	private readonly offset = signal({ x: 0, y: 0 });
	protected readonly transform = computed(() => {
		const { x, y } = this.offset();

		return `translate(${x}px, ${y}px) scale(${this.zoom()})`;
	});

	private readonly pointers = new Map<number, { x: number; y: number }>();
	private pinchDistance = 0;

	constructor() {
		super();

		effect((onCleanup) => {
			if (!this.contentSource.encrypted()) {
				this.src.set(this.url());
				return;
			}

			const abort = new AbortController();

			onCleanup(() => abort.abort());
			this.contentSource.decryptedBlob(this.file(), undefined, abort.signal).then(
				(blob) => this.src.set(this.objectUrl(blob)),
				(error) => {
					if (!abort.signal.aborted) this.failed.emit(this.problemOf(error));
				}
			);
		});
	}

	protected zoomBy(factor: number): void {
		const zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom() * factor));

		this.zoom.set(zoom);

		if (zoom === 1) this.offset.set({ x: 0, y: 0 });
	}

	protected step(direction: 1 | -1): void {
		this.zoomBy(direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
	}

	protected fit(): void {
		this.zoomBy(1 / this.zoom());
	}

	protected onWheel(event: WheelEvent): void {
		event.preventDefault();
		this.step(event.deltaY < 0 ? 1 : -1);
	}

	protected onPointerDown(event: PointerEvent): void {
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		this.pinchDistance = 0;
	}

	protected onPointerMove(event: PointerEvent): void {
		const previous = this.pointers.get(event.pointerId);

		if (!previous) return;

		const current = { x: event.clientX, y: event.clientY };

		this.pointers.set(event.pointerId, current);

		if (this.pointers.size === 2) {
			const [a, b] = [...this.pointers.values()];
			const distance = Math.hypot(a.x - b.x, a.y - b.y);

			if (this.pinchDistance > 0) this.zoomBy(distance / this.pinchDistance);

			this.pinchDistance = distance;
		} else if (this.zoom() > 1) {
			this.offset.update(({ x, y }) => ({ x: x + current.x - previous.x, y: y + current.y - previous.y }));
		}
	}

	protected onPointerUp(event: PointerEvent): void {
		this.pointers.delete(event.pointerId);
		this.pinchDistance = 0;
	}

	/** The browser cannot say why it did not draw the image, so the server is asked whether the file is still there. */
	protected async onError(): Promise<void> {
		this.failed.emit((await this.contentSource.isAvailable(this.file().fileId)) ? 'unreadable' : 'unavailable');
	}
}
