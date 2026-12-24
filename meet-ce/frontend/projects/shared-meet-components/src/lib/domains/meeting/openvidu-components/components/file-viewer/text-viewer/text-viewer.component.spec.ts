import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatFile } from '@openvidu-meet/typings';
import { FileViewerProblem, MAX_VIEWED_TEXT_BYTES, TextFileRenderer } from '../file-renderer';
import { FILE_CONTENT_SOURCE } from '../../../models/file-content-source.model';
import { ChatFilesService, FileReadError } from '../../../services/chat/chat-files.service';
import { TextViewerComponent } from './text-viewer.component';

const MB = 1024 * 1024;
const log = (size: number): MeetChatFile => ({ fileId: 'f1', name: 'log.txt', mimeType: 'text/plain', size });

describe('TextViewerComponent', () => {
	let fixture: ComponentFixture<TextViewerComponent>;
	let fetchSpy: jasmine.Spy;
	let init: jasmine.Spy;
	let chatFiles: { encrypted: ReturnType<typeof signal<boolean>>; decryptedBlob: jasmine.Spy };
	let problems: FileViewerProblem[];

	const render = async (file: MeetChatFile) => {
		fixture = TestBed.createComponent(TextViewerComponent);
		fixture.componentRef.setInput('file', file);
		fixture.componentRef.setInput('url', '/files/f1');
		fixture.componentInstance.failed.subscribe((problem) => problems.push(problem));
		fixture.detectChanges();
		await init.calls.mostRecent().returnValue;
		fixture.detectChanges();
	};

	beforeEach(() => {
		problems = [];
		fetchSpy = spyOn(window, 'fetch');
		init = spyOn(TextFileRenderer.prototype, 'ngOnInit').and.callThrough();
		chatFiles = { encrypted: signal(false), decryptedBlob: jasmine.createSpy('decryptedBlob') };
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: ChatFilesService, useValue: chatFiles },
				{ provide: FILE_CONTENT_SOURCE, useExisting: ChatFilesService }
			]
		});
	});

	it('shows the text of the file as it is, with its line breaks', async () => {
		fetchSpy.and.resolveTo(new Response('first line\n  second <b>line</b>'));
		await render(log(30));

		expect(fixture.nativeElement.querySelector('pre').textContent).toBe('first line\n  second <b>line</b>');
		expect(fetchSpy.calls.mostRecent().args[0]).toBe('/files/f1');
		expect(problems).toEqual([]);
	});

	it('decodes UTF-8 whose characters are split between chunks', async () => {
		const bytes = new TextEncoder().encode('año 日本語');
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(bytes.slice(0, 2));
				controller.enqueue(bytes.slice(2));
				controller.close();
			}
		});

		fetchSpy.and.resolveTo(new Response(body));
		await render(log(bytes.length));

		expect(fixture.nativeElement.querySelector('pre').textContent).toBe('año 日本語');
	});

	it('does not read a file of more than 2 MB, and says it is too large', async () => {
		await render(log(3 * MB));

		expect(fetchSpy).not.toHaveBeenCalled();
		expect(problems).toEqual(['too-large']);
	});

	it('stops reading at 2 MB whatever size the message says, which the sender could have changed', async () => {
		fetchSpy.and.resolveTo(new Response(new Blob([new Uint8Array(3 * MB)])));
		await render(log(1024));

		expect(problems).toEqual(['too-large']);
		expect(fixture.nativeElement.querySelector('pre').textContent).toBe('');
	});

	it('shows a file of exactly 2 MB', async () => {
		fetchSpy.and.resolveTo(new Response(new Blob(['a'.repeat(MAX_VIEWED_TEXT_BYTES)])));
		await render(log(MAX_VIEWED_TEXT_BYTES));

		expect(problems).toEqual([]);
		expect(fixture.nativeElement.querySelector('pre').textContent!.length).toBe(MAX_VIEWED_TEXT_BYTES);
	});

	it('says the file is no longer available when the server does not have it', async () => {
		fetchSpy.and.resolveTo(new Response(null, { status: 404 }));
		await render(log(30));

		expect(problems).toEqual(['unavailable']);
	});

	it('says it cannot show the file when the server fails or cannot be reached', async () => {
		fetchSpy.and.resolveTo(new Response(null, { status: 503 }));
		await render(log(30));

		expect(problems).toEqual(['unreadable']);

		fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));
		await render(log(30));

		expect(problems).toEqual(['unreadable', 'unreadable']);
	});

	describe('in an encrypted meeting', () => {
		beforeEach(() => chatFiles.encrypted.set(true));

		it('shows the text of the decrypted file and does not ask the server for the URL of the file', async () => {
			chatFiles.decryptedBlob.and.resolveTo(new Blob(['año\n  <b>secret</b>']));
			await render(log(20));

			expect(fixture.nativeElement.querySelector('pre').textContent).toBe('año\n  <b>secret</b>');
			expect(chatFiles.decryptedBlob).toHaveBeenCalledOnceWith(log(20), undefined, jasmine.any(AbortSignal));
			expect(fetchSpy).not.toHaveBeenCalled();
			expect(problems).toEqual([]);
		});

		it('says it could not be decrypted when what the server stores does not decrypt', async () => {
			chatFiles.decryptedBlob.and.rejectWith(new FileReadError('undecryptable'));
			await render(log(20));

			expect(problems).toEqual(['undecryptable']);
		});

		it('says the file is no longer available when the server does not have it, and cannot be read when a request fails', async () => {
			chatFiles.decryptedBlob.and.rejectWith(new FileReadError('unavailable'));
			await render(log(20));
			chatFiles.decryptedBlob.and.rejectWith(new TypeError('Failed to fetch'));
			await render(log(20));

			expect(problems).toEqual(['unavailable', 'unreadable']);
		});

		it('does not download a file whose message says it is over 2 MB', async () => {
			await render(log(3 * MB));

			expect(problems).toEqual(['too-large']);
			expect(chatFiles.decryptedBlob).not.toHaveBeenCalled();
		});
	});
});
