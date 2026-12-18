/**
 * The rows of a CSV file (RFC 4180, comma separated), or `undefined` when it is not a table: a quote left open, or rows
 * with different numbers of fields.
 */
export const parseCsv = (csv: string): string[][] | undefined => {
	const text = csv.startsWith('﻿') ? csv.slice(1) : csv;
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let quoted = false;

	for (let i = 0; i < text.length; i++) {
		const char = text[i];

		if (quoted) {
			if (char !== '"') {
				field += char;
			} else if (text[i + 1] === '"') {
				field += char;
				i++;
			} else {
				quoted = false;
			}
		} else if (char === '"' && field === '') {
			quoted = true;
		} else if (char === ',') {
			row.push(field);
			field = '';
		} else if (char === '\n' || char === '\r') {
			if (char === '\r' && text[i + 1] === '\n') i++;

			row.push(field);
			rows.push(row);
			row = [];
			field = '';
		} else {
			field += char;
		}
	}

	if (quoted) return undefined;

	if (field !== '' || row.length > 0) rows.push([...row, field]);

	const table = rows.filter((fields) => fields.length > 1 || fields[0] !== '');

	return table.length > 0 && table.every((fields) => fields.length === table[0].length) ? table : undefined;
};
