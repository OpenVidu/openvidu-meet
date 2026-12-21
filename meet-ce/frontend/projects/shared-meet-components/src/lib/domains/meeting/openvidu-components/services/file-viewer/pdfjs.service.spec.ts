import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { AssetsService } from '../../../../../shared/services/assets.service';
import { PdfjsService } from './pdfjs.service';

const settle = async () => {
	for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('PdfjsService', () => {
	let service: PdfjsService;
	let destroy: jasmine.Spy;
	let opening: { resolve: (pdf: unknown) => void; reject: (error: unknown) => void };

	beforeEach(() => {
		destroy = jasmine.createSpy('destroy').and.resolveTo();

		const promise = new Promise((resolve, reject) => (opening = { resolve, reject }));
		const library = { getDocument: jasmine.createSpy('getDocument').and.returnValue({ promise, destroy }) };

		TestBed.configureTestingModule({
			providers: [provideZonelessChangeDetection(), { provide: AssetsService, useValue: { pdfWorker: '/w.js' } }]
		});
		service = TestBed.inject(PdfjsService);
		spyOn(service as never, 'load').and.resolveTo(library as never);
	});

	it('gives the document and keeps its worker while it is open', async () => {
		const pdf = {} as PDFDocumentProxy;
		const opened = service.open({ url: '/files/f1' });

		opening.resolve(pdf);

		expect(await opened).toBe(pdf);
		expect(destroy).not.toHaveBeenCalled();
	});

	it('ends the worker of a PDF that cannot be opened, as one with a password', async () => {
		const opened = service.open({ data: new Uint8Array() });

		opening.reject(Object.assign(new Error('No password given'), { name: 'PasswordException' }));

		await expectAsync(opened).toBeRejectedWith(jasmine.objectContaining({ name: 'PasswordException' }));
		expect(destroy).toHaveBeenCalledTimes(1);
	});

	it('ends the worker of a PDF that is aborted while it opens', async () => {
		const abort = new AbortController();

		service.open({ url: '/files/f1' }, abort.signal).catch(() => undefined);
		await settle();
		abort.abort();

		expect(destroy).toHaveBeenCalledTimes(1);
	});

	it('ends the worker of a PDF that is aborted once it opened', async () => {
		const abort = new AbortController();
		const opened = service.open({ url: '/files/f1' }, abort.signal);

		opening.resolve({});
		await opened;
		abort.abort();

		expect(destroy).toHaveBeenCalledTimes(1);
	});

	it('opens nothing for a signal that is already aborted', async () => {
		const abort = new AbortController();

		abort.abort();

		await expectAsync(service.open({ url: '/files/f1' }, abort.signal)).toBeRejected();
		expect(destroy).not.toHaveBeenCalled();
	});
});
