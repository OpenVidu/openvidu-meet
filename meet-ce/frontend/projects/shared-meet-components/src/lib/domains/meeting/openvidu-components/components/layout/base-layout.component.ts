import { CdkDrag, CdkDragEnd } from '@angular/cdk/drag-drop';
import { NgTemplateOutlet } from '@angular/common';
import {
	afterNextRender,
	AfterViewInit,
	Component,
	computed,
	contentChild,
	contentChildren,
	effect,
	inject,
	Injector,
	input,
	OnDestroy,
	TemplateRef,
	untracked,
	viewChild,
	ViewContainerRef
} from '@angular/core';
import { LayoutAdditionalElementsDirective } from '../../directives/template/internals.directive';
import { cornerTowards, FloatingTileCorner, nearestCorner } from '../../models/layout/floating-tile.model';
import { ParticipantStream } from '../../models/participant.model';
import { MeetingUiConfigService } from '../../services/config/meeting-ui-config.service';
import { FileViewerService } from '../../services/file-viewer/file-viewer.service';
import { FloatingTileService } from '../../services/layout/floating-tile.service';
import { SmartLayoutService } from '../../services/layout/smart-layout.service';
import { ParticipantService } from '../../services/participant/participant.service';
import { TemplateRegistryService } from '../../services/template/template-registry.service';
import { StreamComponent } from '../stream/stream.component';

type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

/** Gap between the floating tile and the edges of the layout; `base-layout.component.scss` holds the same. */
const FLOATING_MARGIN = 12;
const GLIDE: KeyframeAnimationOptions = { duration: 250, easing: 'cubic-bezier(0.2, 0, 0, 1)' };

/**
 *
 * The **BaseLayoutComponent** is hosted inside of the {@link MeetingViewComponent}.
 * It is in charge of displaying the participants streams layout.
 */
@Component({
	selector: 'ov-base-layout',
	imports: [CdkDrag, StreamComponent, NgTemplateOutlet],
	templateUrl: './base-layout.component.html',
	styleUrls: ['./base-layout.component.scss']
})
export class BaseLayoutComponent implements OnDestroy, AfterViewInit {
	private readonly layoutService = inject(SmartLayoutService);
	private readonly participantService = inject(ParticipantService);
	private readonly directiveService = inject(MeetingUiConfigService);
	private readonly templateRegistry = inject(TemplateRegistryService);
	private readonly fileViewer = inject(FileViewerService);
	private readonly floatingTile = inject(FloatingTileService);
	private readonly injector = inject(Injector);

	// ── View queries ─────────────────────────────────────────────────────────────

	/** @ignore */
	readonly streamTemplateQuery = contentChild('stream', { read: TemplateRef });
	/** @ignore */
	readonly layoutAdditionalElementsDirectives = contentChildren(LayoutAdditionalElementsDirective);
	/** @ignore */
	readonly layoutContainer = viewChild('layout', { read: ViewContainerRef });
	/** @ignore */
	readonly defaultStreamTemplate = viewChild<TemplateRef<any>>('defaultStream');

	// ── Inputs ───────────────────────────────────────────────────────────────────

	/**
	 * Additional elements passed by a parent orchestrator (e.g. {@link SmartLayoutComponent}).
	 * Merged with content-projected `*ovLayoutAdditionalElements` directives.
	 */
	readonly externalAdditionalElements = input<readonly LayoutAdditionalElementsDirective[]>([]);

	// ── Computed streams ─────────────────────────────────────────────────────────

	readonly streamTemplate = computed(
		() => this.templateRegistry.stream() ?? this.streamTemplateQuery() ?? this.defaultStreamTemplate()
	);

	private readonly allAdditionalElements = computed(() => [
		...this.layoutAdditionalElementsDirectives(),
		...this.externalAdditionalElements()
	]);

	readonly layoutAdditionalElementsTopTemplates = computed(() =>
		this.allAdditionalElements()
			.filter((d) => d.slot() === 'top')
			.map((d) => d.template)
	);
	readonly layoutAdditionalElementsDefaultTemplates = computed(() => {
		const templates = this.allAdditionalElements()
			.filter((d) => d.slot() === 'default')
			.map((d) => d.template);
		const fallbackTemplate = this.templateRegistry.layoutAdditionalElements();
		return templates.length > 0 ? templates : fallbackTemplate ? [fallbackTemplate] : [];
	});
	readonly layoutAdditionalElementsBottomTemplates = computed(() =>
		this.allAdditionalElements()
			.filter((d) => d.slot() === 'bottom')
			.map((d) => d.template)
	);

	readonly localParticipant = this.participantService.localParticipant;

	readonly remoteParticipants = computed(() => {
		const directiveParticipants = this.directiveService.layoutRemoteParticipantsSignal();
		return directiveParticipants !== undefined
			? directiveParticipants
			: this.participantService.remoteParticipants();
	});

	/** Pre-computed stream list injected by a parent (e.g. {@link SmartLayoutComponent}). */
	readonly remoteStreamsOverride = input<ParticipantStream[] | undefined>(undefined, { alias: 'ovRemoteStreams' });

	readonly remoteStreams = computed(
		() => this.remoteStreamsOverride() ?? this.remoteParticipants().flatMap((p) => p.streams())
	);

	readonly remoteCameraStreams = computed(() => this.remoteStreams().filter((s) => !s.isScreenStream));
	readonly remoteScreenStreams = computed(() => this.remoteStreams().filter((s) => s.isScreenStream));

	// ── Floating tile ────────────────────────────────────────────────────────────

	protected readonly floatingPlacement = this.floatingTile.placement;
	protected readonly resizeHandles: ResizeHandle[] = ['nw', 'ne', 'sw', 'se'];

	private wasLocalFloating = false;
	private resizing:
		{ handle: ResizeHandle; tile: HTMLElement; startX: number; start: DOMRect; width?: number } | undefined;
	private gliding: Animation | undefined;

	// ── Private observer / timeout state ─────────────────────────────────────────

	private resizeObserver: ResizeObserver | undefined;
	private resizeTimeout: ReturnType<typeof setTimeout> | undefined;
	private mutationObserver: MutationObserver | undefined;
	private mutationTimeout: ReturnType<typeof setTimeout> | undefined;

	// ── Reactive effect ───────────────────────────────────────────────────────────

	private readonly localStreams = computed(() => this.localParticipant()?.streams() ?? []);

	private readonly isLocalFloating = computed(() => this.localStreams().some((stream) => stream.isFloating));

	/**
	 * Whether a floating stream floats over the layout: beside the file viewer it is one more tile of the column of
	 * videos, keeping its float choice, position and size for when the viewer closes.
	 */
	protected floatsOverLayout(stream: ParticipantStream): boolean {
		return stream.isFloating && !this.fileViewer.besideVideos();
	}

	/**
	 * Everything about the streams on screen that can move a tile: which tiles exist, and which of
	 * them floats or is pinned. The layout tracks this rather than the stream arrays themselves,
	 * whose identity also changes when participant state the layout cannot act on churns — speaker
	 * priority alone rebuilt them about twice a second while anyone talked.
	 */
	private readonly layoutShape = computed(() => {
		const describe = (stream: ParticipantStream) =>
			[
				stream.streamId,
				// A tile showing video and the same tile showing the avatar are laid out from
				// different aspect ratios, so this belongs to the shape.
				stream.isVideoLive ? 'video' : 'poster',
				this.floatsOverLayout(stream) ? 'floating' : '',
				stream.isPinned ? 'pinned' : ''
			].join(':');

		return [...this.localStreams(), ...this.remoteStreams()].map(describe).join('|');
	});

	private readonly reactiveStateEffect = effect(() => {
		this.layoutShape();
		const isLocalFloating = this.isLocalFloating();

		untracked(() => this.applyFloatingTransition(isLocalFloating));
	});

	/**
	 * Re-runs the layout, and glides the tile that starts floating from its place in the grid to its corner. Called
	 * with no reactive context: the DOM reads and the layout options below would otherwise subscribe this
	 * component's effect to signals that say nothing about where the tiles go.
	 */
	private applyFloatingTransition(isLocalFloating: boolean): void {
		if (isLocalFloating && !this.wasLocalFloating) {
			const tile = this.layoutElement()?.querySelector<HTMLElement>('.local_participant:not(.OV_screen)');

			if (tile) this.glideAfterRender(tile);
		}

		// The handle that would end the gesture is gone with the floating tile.
		if (!this.localStreams().some((stream) => this.floatsOverLayout(stream))) this.finishResize();

		this.wasLocalFloating = isLocalFloating;
		this.layoutService.update();
	}

	// ── Lifecycle ─────────────────────────────────────────────────────────────────

	ngAfterViewInit(): void {
		const container = this.layoutElement();

		if (!container) return;

		this.layoutService.initialize(container);
		this.listenToLayoutDomChanges(container);
		this.listenToResizeLayout(container);
	}

	ngOnDestroy(): void {
		this.resizeObserver?.disconnect();
		this.mutationObserver?.disconnect();
		clearTimeout(this.resizeTimeout);
		clearTimeout(this.mutationTimeout);
		this.layoutService.clear();
	}

	// ── Public helpers ────────────────────────────────────────────────────────────

	/**
	 * Track-by function for `@for` loops over {@link ParticipantStream} items.
	 * Using a stable `identity-streamId` key ensures the `StreamComponent` instance is
	 * reused across track subscription cycles, preventing flicker from DOM recreation.
	 */
	trackParticipantElement(_: number, stream: ParticipantStream): string {
		return `${stream.participant.identity}-${stream.streamId}`;
	}

	/** Takes the tile the participant released to the nearest corner. */
	protected onDragEnded({ source }: CdkDragEnd): void {
		const tile = source.element.nativeElement as HTMLElement;
		const layout = this.layoutElement();

		// It can stop floating while it is being dragged, when everyone else leaves.
		if (source.disabled || !layout) {
			source.reset();
			return;
		}

		this.moveToCorner(tile, nearestCorner(tile.getBoundingClientRect(), layout.getBoundingClientRect()), source);
	}

	/** Takes the floating tile to the corner on the side of the arrow key pressed on it. */
	protected onFloatingKeydown(event: KeyboardEvent, floating: boolean): void {
		if (!floating || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

		const corner = cornerTowards(event.key, this.floatingPlacement().corner);

		if (!corner) return;

		event.preventDefault();
		this.moveToCorner(event.currentTarget as HTMLElement, corner);
	}

	protected onResizeStart(event: PointerEvent, handle: ResizeHandle, tile: HTMLElement): void {
		event.preventDefault();
		(event.target as HTMLElement).setPointerCapture(event.pointerId);
		this.stopGlide();
		this.resizing = { handle, tile, startX: event.clientX, start: tile.getBoundingClientRect() };
	}

	/**
	 * Sizes the tile with the pointer. The tile grows away from its corner, so a handle on the side of that corner
	 * also shifts it, which keeps the handle under the pointer until it reaches the edge of the layout.
	 */
	protected onResizeMove(event: PointerEvent): void {
		if (!this.resizing) return;

		const { handle, tile, startX, start } = this.resizing;
		const corner = this.floatingPlacement().corner;
		const outwards = handle.includes('e') ? event.clientX - startX : startX - event.clientX;

		tile.style.setProperty('--ov-floating-width', `${start.width + outwards}px`);

		const shift = (growth: number, handleAtEnd: boolean, cornerAtEnd: boolean) =>
			handleAtEnd === cornerAtEnd ? Math.min(growth, FLOATING_MARGIN) * (cornerAtEnd ? 1 : -1) : 0;
		this.resizing.width = tile.offsetWidth === Math.round(start.width) ? undefined : tile.offsetWidth;

		const x = shift(tile.offsetWidth - start.width, handle.includes('e'), corner.includes('right'));
		const y = shift(tile.offsetHeight - start.height, handle.includes('s'), corner.includes('bottom'));

		tile.style.transform = `translate(${x}px, ${y}px)`;
	}

	/** Keeps the size and returns the tile to its corner. */
	protected onResizeEnd(): void {
		if (!this.resizing) return;

		const { tile, width } = this.resizing;
		const from = tile.getBoundingClientRect();

		if (width) this.floatingTile.resizeTo(width);

		this.finishResize();
		this.glide(tile, from);
	}

	protected stopGlide(): void {
		this.gliding?.cancel();
	}

	// ── Private: floating tile ───────────────────────────────────────────────────

	private layoutElement(): HTMLElement | undefined {
		return this.layoutContainer()?.element.nativeElement;
	}

	/** Leaves the tile at its corner with its remembered size. */
	private finishResize(): void {
		if (!this.resizing) return;

		const { style } = this.resizing.tile;
		const { width } = this.floatingPlacement();

		this.resizing = undefined;
		style.transform = '';
		style.setProperty('--ov-floating-width', width ? `${width}px` : null);
	}

	private moveToCorner(tile: HTMLElement, corner: FloatingTileCorner, drag?: CdkDrag): void {
		this.glideAfterRender(tile, () => drag?.reset());
		this.floatingTile.moveTo(corner);
	}

	/** Glides the tile from where it is now to where the next render leaves it. */
	private glideAfterRender(tile: HTMLElement, beforeGlide?: () => void): void {
		const from = tile.getBoundingClientRect();

		afterNextRender(
			() => {
				beforeGlide?.();
				this.glide(tile, from);
			},
			{ injector: this.injector }
		);
	}

	private glide(tile: HTMLElement, from: DOMRect): void {
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

		this.stopGlide();
		const to = tile.getBoundingClientRect();
		const x = (from.left + from.right - to.left - to.right) / 2;
		const y = (from.top + from.bottom - to.top - to.bottom) / 2;

		this.gliding = tile.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], GLIDE);
	}

	// ── Private: layout observer setup ───────────────────────────────────────────

	private listenToLayoutDomChanges(container: HTMLElement): void {
		this.mutationObserver = new MutationObserver((mutations) => {
			const hasStructuralChanges = mutations.some((m) => m.addedNodes.length > 0 || m.removedNodes.length > 0);

			if (!hasStructuralChanges) return;

			clearTimeout(this.mutationTimeout);
			this.mutationTimeout = setTimeout(() => this.layoutService.update(), 0);
		});

		// Direct children only: those are the tiles the layout positions, so nodes coming and going
		// inside a tile (the audio wave of whoever is talking, a badge) are not a layout change.
		this.mutationObserver.observe(container, { childList: true });
	}

	/** Re-runs the layout when its area changes size, debounced to avoid excessive passes during rapid changes. */
	private listenToResizeLayout(container: HTMLElement): void {
		this.resizeObserver = new ResizeObserver(() => {
			clearTimeout(this.resizeTimeout);
			this.resizeTimeout = setTimeout(() => this.layoutService.update(), 100);
		});

		this.resizeObserver.observe(container);
	}
}
