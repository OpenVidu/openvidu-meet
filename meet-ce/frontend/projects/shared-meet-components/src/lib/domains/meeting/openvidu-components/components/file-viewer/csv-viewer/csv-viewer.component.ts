import { Component, computed } from '@angular/core';
import { TextFileRenderer } from '../file-renderer';
import { parseCsv } from './csv';

/**
 * Shows a CSV file as a table whose header is its first row, or as text when it is not a table.
 * @internal
 */
@Component({
	selector: 'ov-csv-viewer',
	templateUrl: './csv-viewer.component.html',
	styleUrl: './csv-viewer.component.scss'
})
export class CsvViewerComponent extends TextFileRenderer {
	protected readonly table = computed(() => {
		const text = this.text();
		const rows = text === undefined ? undefined : parseCsv(text);

		return rows && { header: rows[0], body: rows.slice(1) };
	});
}
