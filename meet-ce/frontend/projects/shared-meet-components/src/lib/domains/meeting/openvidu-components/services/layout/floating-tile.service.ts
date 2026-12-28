import { inject, Service, signal } from '@angular/core';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import { FloatingTileCorner, FloatingTilePlacement } from '../../models/layout/floating-tile.model';

const DEFAULT_PLACEMENT: FloatingTilePlacement = { corner: 'bottom-right' };

/** Corner and size of the participant's own floating video, remembered in the browser. */
@Service()
export class FloatingTileService {
	private readonly storage = inject(MeetStorageService);
	private readonly _placement = signal(this.storage.getFloatingTilePlacement() ?? DEFAULT_PLACEMENT);

	readonly placement = this._placement.asReadonly();

	moveTo(corner: FloatingTileCorner): void {
		this.save({ ...this._placement(), corner });
	}

	resizeTo(width: number): void {
		this.save({ ...this._placement(), width });
	}

	reset(): void {
		this.save(DEFAULT_PLACEMENT);
	}

	private save(placement: FloatingTilePlacement): void {
		this._placement.set(placement);
		this.storage.setFloatingTilePlacement(placement);
	}
}
