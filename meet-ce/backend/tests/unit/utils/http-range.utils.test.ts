import { describe, expect, it } from '@jest/globals';
import { DEFAULT_RANGE_CHUNK_SIZE, parseRangeHeader } from '../../../src/utils/http-range.utils.js';

describe('parseRangeHeader', () => {
	it('keeps a closed range', () => {
		expect(parseRangeHeader('bytes=1000-1999')).toEqual({ start: 1000, end: 1999 });
	});

	it('cuts a range without an end to the default chunk', () => {
		expect(parseRangeHeader('bytes=1000-')).toEqual({ start: 1000, end: 1000 + DEFAULT_RANGE_CHUNK_SIZE - 1 });
		expect(DEFAULT_RANGE_CHUNK_SIZE).toBe(5 * 1024 * 1024);
	});

	it.each(['bytes=-500', 'bytes=0-9,20-29', 'items=0-9', 'bytes=a-b', ''])('gives undefined for %j', (header) => {
		expect(parseRangeHeader(header)).toBeUndefined();
	});
});
