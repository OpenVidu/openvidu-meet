/** Length given to a range that names no end: `bytes=<start>-`. */
export const DEFAULT_RANGE_CHUNK_SIZE = 5 * 1024 * 1024;

/**
 * Parses a `Range` header of the form `bytes=<start>-[<end>]`. A range without an end is cut to
 * {@link DEFAULT_RANGE_CHUNK_SIZE} bytes. Any other header gives `undefined`.
 */
export const parseRangeHeader = (rangeHeader: string): { start: number; end: number } | undefined => {
	const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);

	if (!match) return undefined;

	const start = parseInt(match[1], 10);
	const end = match[2] ? parseInt(match[2], 10) : start + DEFAULT_RANGE_CHUNK_SIZE - 1;
	return { start, end };
};
