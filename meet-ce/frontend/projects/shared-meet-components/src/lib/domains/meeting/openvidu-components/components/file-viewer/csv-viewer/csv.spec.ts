import { parseCsv } from './csv';

describe('parseCsv', () => {
	it('reads rows of fields separated by commas, in lines ended by LF or CRLF', () => {
		expect(parseCsv('a,b,c\n1,2,3\r\n4,5,6')).toEqual([
			['a', 'b', 'c'],
			['1', '2', '3'],
			['4', '5', '6']
		]);
	});

	it('reads quoted fields with commas, line breaks and doubled quotes', () => {
		expect(parseCsv('name,note\n"Smith, Ann","line 1\nline 2"\n"say ""hi""",x')).toEqual([
			['name', 'note'],
			['Smith, Ann', 'line 1\nline 2'],
			['say "hi"', 'x']
		]);
	});

	it('keeps empty fields, and ignores the byte order mark and the blank lines', () => {
		expect(parseCsv('﻿a,b,c\n\n1,,3\n')).toEqual([
			['a', 'b', 'c'],
			['1', '', '3']
		]);
	});

	it('reads a quote inside an unquoted field as it is', () => {
		expect(parseCsv('size,item\n5" pipe,x')).toEqual([
			['size', 'item'],
			['5" pipe', 'x']
		]);
	});

	it('is not a table when the rows have different numbers of fields', () => {
		expect(parseCsv('a,b,c\n1,2')).toBeUndefined();
	});

	it('is not a table when a quote is left open', () => {
		expect(parseCsv('a,b\n"1,2')).toBeUndefined();
	});

	it('is not a table when it is empty', () => {
		expect(parseCsv('')).toBeUndefined();
		expect(parseCsv('\n\n')).toBeUndefined();
	});

	it('reads a file of one column as a table', () => {
		expect(parseCsv('name\nAnn\nBob')).toEqual([['name'], ['Ann'], ['Bob']]);
	});
});
