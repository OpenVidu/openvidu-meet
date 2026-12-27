export type FloatingTileCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** Where the participant's own floating video rests and the width they gave it, in pixels. */
export interface FloatingTilePlacement {
	corner: FloatingTileCorner;
	width?: number;
}

const ARROW_SIDES: Record<string, [from: string, to: string]> = {
	ArrowLeft: ['right', 'left'],
	ArrowRight: ['left', 'right'],
	ArrowUp: ['bottom', 'top'],
	ArrowDown: ['top', 'bottom']
};

/** The corner of the area nearest to the tile. */
export function nearestCorner(tile: DOMRect, area: DOMRect): FloatingTileCorner {
	const vertical = tile.top + tile.bottom < area.top + area.bottom ? 'top' : 'bottom';
	const horizontal = tile.left + tile.right < area.left + area.right ? 'left' : 'right';

	return `${vertical}-${horizontal}`;
}

/** The corner an arrow key leads to, or nothing for any other key. */
export function cornerTowards(key: string, corner: FloatingTileCorner): FloatingTileCorner | undefined {
	const sides = ARROW_SIDES[key];

	return sides && (corner.replace(...sides) as FloatingTileCorner);
}
