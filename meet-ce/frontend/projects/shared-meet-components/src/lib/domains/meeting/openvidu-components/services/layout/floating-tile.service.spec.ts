import { TestBed } from '@angular/core/testing';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import { FloatingTilePlacement } from '../../models/layout/floating-tile.model';
import { FloatingTileService } from './floating-tile.service';

describe('FloatingTileService', () => {
	let stored: FloatingTilePlacement | null;

	/** The service of another meeting in the same browser. */
	const join = () => {
		TestBed.resetTestingModule();
		TestBed.configureTestingModule({
			providers: [
				{
					provide: MeetStorageService,
					useValue: {
						getFloatingTilePlacement: () => stored,
						setFloatingTilePlacement: (placement: FloatingTilePlacement) => (stored = placement)
					}
				}
			]
		});

		return TestBed.inject(FloatingTileService);
	};

	beforeEach(() => (stored = null));

	it('starts at the bottom-right corner with no size of its own', () => {
		expect(join().placement()).toEqual({ corner: 'bottom-right' });
	});

	it('remembers the corner and the size for the next meeting', () => {
		const tile = join();
		tile.moveTo('top-left');
		tile.resizeTo(320);

		expect(join().placement()).toEqual({ corner: 'top-left', width: 320 });
	});

	it('forgets both when reset', () => {
		const tile = join();
		tile.moveTo('top-left');
		tile.resizeTo(320);
		tile.reset();

		expect(tile.placement()).toEqual({ corner: 'bottom-right' });
		expect(join().placement()).toEqual({ corner: 'bottom-right' });
	});
});
