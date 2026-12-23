import { Component, computed, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '../../../pipes/translate.pipe';
import { TextFileRenderer } from '../file-renderer';
import { parseCsv } from './csv';

/** The most rows of a CSV file, its header apart, that the viewer draws. */
export const MAX_CSV_ROWS = 1000;

/**
 * Shows a CSV file as a table whose header is its first row and whose body is at most {@link MAX_CSV_ROWS} rows, or as
 * text when it is not a table.
 * @internal
 */
@Component({
	selector: 'ov-csv-viewer',
	imports: [MatIconModule, TranslatePipe],
	templateUrl: './csv-viewer.component.html',
	styleUrl: './csv-viewer.component.scss'
})
export class CsvViewerComponent extends TextFileRenderer {
	readonly downloadRequested = output<void>();

	protected readonly table = computed(() => {
		const text = this.text();
		const rows = text === undefined ? undefined : parseCsv(text);

		return (
			rows && {
				header: rows[0],
				body: rows.slice(1, 1 + MAX_CSV_ROWS),
				truncated: rows.length > 1 + MAX_CSV_ROWS
			}
		);
	});
}
