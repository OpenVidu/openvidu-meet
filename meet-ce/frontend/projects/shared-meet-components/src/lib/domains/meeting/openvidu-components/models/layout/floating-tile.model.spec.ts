import { cornerTowards, nearestCorner } from './floating-tile.model';

describe('floating tile corners', () => {
	const area = new DOMRect(100, 50, 1000, 600);

	it('picks the corner nearest to the tile, relative to the area', () => {
		expect(nearestCorner(new DOMRect(110, 60, 200, 100), area)).toBe('top-left');
		expect(nearestCorner(new DOMRect(550, 60, 200, 100), area)).toBe('top-right');
		expect(nearestCorner(new DOMRect(450, 320, 200, 100), area)).toBe('bottom-left');
		expect(nearestCorner(new DOMRect(900, 700, 200, 100), area)).toBe('bottom-right');
	});

	it('moves to the side of the arrow key and stays when it is already there', () => {
		expect(cornerTowards('ArrowLeft', 'bottom-right')).toBe('bottom-left');
		expect(cornerTowards('ArrowRight', 'top-left')).toBe('top-right');
		expect(cornerTowards('ArrowUp', 'bottom-left')).toBe('top-left');
		expect(cornerTowards('ArrowDown', 'top-right')).toBe('bottom-right');
		expect(cornerTowards('ArrowLeft', 'top-left')).toBe('top-left');
		expect(cornerTowards('Enter', 'top-left')).toBeUndefined();
	});
});
