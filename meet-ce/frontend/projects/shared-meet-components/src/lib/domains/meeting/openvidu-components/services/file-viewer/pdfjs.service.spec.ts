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

describe('PdfjsService (a PDF read in ranges)', () => {
	class FakeTransport {
		static last: FakeTransport;

		readonly onDataRange = jasmine.createSpy('onDataRange');
		readonly transportReady = jasmine.createSpy('transportReady');

		constructor(
			readonly length: number,
			readonly initialData: Uint8Array | null
		) {
			FakeTransport.last = this;
		}

		requestDataRange(_begin: number, _end: number): void {}
	}

	let service: PdfjsService;
	let task: { promise: Promise<unknown>; destroy: jasmine.Spy; destroyed: boolean };
	let getDocument: jasmine.Spy;
	let read: jasmine.Spy;
	let onError: jasmine.Spy;
	let abort: AbortController;

	const ask = (begin: number, end: number) => FakeTransport.last.requestDataRange(begin, end);

	const settle = async () => {
		for (let i = 0; i < 10; i++) await Promise.resolve();
	};

	beforeEach(() => {
		task = {
			promise: new Promise(() => {}),
			destroy: jasmine.createSpy('destroy').and.resolveTo(),
			destroyed: false
		};
		getDocument = jasmine.createSpy('getDocument').and.returnValue(task);
		read = jasmine.createSpy('read').and.resolveTo(new Uint8Array([1, 2, 3]));
		onError = jasmine.createSpy('onError');
		abort = new AbortController();
		TestBed.configureTestingModule({
			providers: [provideZonelessChangeDetection(), { provide: AssetsService, useValue: { pdfWorker: '/w.js' } }]
		});
		service = TestBed.inject(PdfjsService);
		spyOn(service as never, 'load').and.resolveTo({ getDocument, PDFDataRangeTransport: FakeTransport } as never);
		service.open({ range: { length: 100, read, onError } }, abort.signal).catch(() => undefined);
	});

	it('opens the document from a transport of the size of the PDF, reading only the parts it draws', async () => {
		await settle();

		expect(FakeTransport.last.length).toBe(100);
		expect(FakeTransport.last.initialData).toBeNull();
		expect(getDocument).toHaveBeenCalledOnceWith({
			range: FakeTransport.last,
			disableStream: true,
			disableAutoFetch: true
		});
		expect(FakeTransport.last.transportReady).toHaveBeenCalled();
	});

	it('answers each range pdf.js asks for with what the source reads', async () => {
		await settle();
		ask(10, 40);
		await settle();

		expect(read).toHaveBeenCalledOnceWith(10, 40, abort.signal);
		expect(FakeTransport.last.onDataRange).toHaveBeenCalledOnceWith(10, new Uint8Array([1, 2, 3]));
	});

	it('does not ask past the end of the PDF', async () => {
		await settle();
		ask(90, 200);

		expect(read).toHaveBeenCalledOnceWith(90, 100, abort.signal);
	});

	it('reads nothing once the task is destroyed, and drops what was being read', async () => {
		await settle();
		ask(0, 10);
		task.destroyed = true;
		await settle();

		expect(FakeTransport.last.onDataRange).not.toHaveBeenCalled();

		ask(10, 20);

		expect(read).toHaveBeenCalledTimes(1);
	});

	it('tells the source what stopped a read, whose range pdf.js never gets', async () => {
		const failure = new Error('gone');

		read.and.rejectWith(failure);
		await settle();
		ask(0, 10);
		await settle();

		expect(onError).toHaveBeenCalledOnceWith(failure);
		expect(FakeTransport.last.onDataRange).not.toHaveBeenCalled();
	});

	it('ends the worker when it is aborted', async () => {
		await settle();
		abort.abort();

		expect(task.destroy).toHaveBeenCalledTimes(1);
	});
});
