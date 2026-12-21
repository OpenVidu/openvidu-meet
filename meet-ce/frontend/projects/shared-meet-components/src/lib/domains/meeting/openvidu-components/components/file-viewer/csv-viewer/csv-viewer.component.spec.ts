import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TextFileRenderer } from '../file-renderer';
import { CsvViewerComponent } from './csv-viewer.component';

describe('CsvViewerComponent', () => {
	let fixture: ComponentFixture<CsvViewerComponent>;
	let init: jasmine.Spy;

	const render = async (csv: string) => {
		spyOn(window, 'fetch').and.resolveTo(new Response(csv));
		fixture = TestBed.createComponent(CsvViewerComponent);
		fixture.componentRef.setInput('file', {
			fileId: 'f1',
			name: 'sales.csv',
			mimeType: 'text/csv',
			sizeBytes: csv.length
		});
		fixture.componentRef.setInput('url', '/files/f1');
		fixture.detectChanges();
		await init.calls.mostRecent().returnValue;
		fixture.detectChanges();
	};

	const cells = (selector: string) =>
		[...fixture.nativeElement.querySelectorAll(selector)].map((cell) => (cell as HTMLElement).textContent);

	beforeEach(() => {
		init = spyOn(TextFileRenderer.prototype, 'ngOnInit').and.callThrough();
		TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
	});

	it('shows a table whose header is the first row of the file', async () => {
		await render('region,total\nnorth,10\n"south, east",20');

		expect(cells('thead th')).toEqual(['region', 'total']);
		expect(cells('tbody tr:nth-child(1) td')).toEqual(['north', '10']);
		expect(cells('tbody tr:nth-child(2) td')).toEqual(['south, east', '20']);
		expect(fixture.nativeElement.querySelector('pre')).toBeNull();
	});

	it('shows the file as text when its rows do not all have the same number of fields', async () => {
		await render('region,total\nnorth\nsouth,20,extra');

		expect(fixture.nativeElement.querySelector('table')).toBeNull();
		expect(fixture.nativeElement.querySelector('pre').textContent).toBe('region,total\nnorth\nsouth,20,extra');
	});

	it('does not run the HTML a cell holds', async () => {
		await render('a,b\n<img src=x onerror=alert(1)>,<b>bold</b>');

		expect(fixture.nativeElement.querySelector('td img, td b')).toBeNull();
		expect(cells('tbody td')).toEqual(['<img src=x onerror=alert(1)>', '<b>bold</b>']);
	});
});
