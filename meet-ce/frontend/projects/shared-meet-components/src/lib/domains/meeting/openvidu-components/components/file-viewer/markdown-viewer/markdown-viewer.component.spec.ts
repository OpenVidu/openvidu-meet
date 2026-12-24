import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FileViewerProblem, TextFileRenderer } from '../file-renderer';
import { FILE_CONTENT_SOURCE } from '../../../models/file-content-source.model';
import { ChatFilesService } from '../../../services/chat/chat-files.service';
import { MarkdownViewerComponent } from './markdown-viewer.component';

describe('MarkdownViewerComponent', () => {
	let fixture: ComponentFixture<MarkdownViewerComponent>;
	let init: jasmine.Spy;
	let chatFiles: { encrypted: ReturnType<typeof signal<boolean>>; decryptedBlob: jasmine.Spy };
	let fetchSpy: jasmine.Spy;
	let problems: FileViewerProblem[];

	const render = async (markdown: string, size = markdown.length) => {
		fetchSpy.and.resolveTo(new Response(markdown));
		fixture = TestBed.createComponent(MarkdownViewerComponent);
		fixture.componentRef.setInput('file', { fileId: 'f1', name: 'notes.md', mimeType: 'text/markdown', size });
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

	it('shows the heading of a Markdown file that holds a script, and runs nothing', async () => {
		await render('# Release notes\n\n<script>document.title = "hacked"</script>');

		expect(fixture.nativeElement.querySelector('h1').textContent).toBe('Release notes');
		expect(fixture.nativeElement.querySelector('script')).toBeNull();
		expect(document.title).not.toBe('hacked');
	});

	it('shows the alternative text of an image from another site, which is not asked for', async () => {
		await render('![logo](https://example.com/logo.png)');

		expect(fixture.nativeElement.textContent).toContain('logo');
		expect(fixture.nativeElement.querySelector('img')).toBeNull();
	});

	it('opens a link in a new tab', async () => {
		await render('[OpenVidu](https://openvidu.io)');

		const link: HTMLAnchorElement = fixture.nativeElement.querySelector('a');

		expect(link.href).toBe('https://openvidu.io/');
		expect(link.target).toBe('_blank');
	});

	it('says it cannot show a Markdown file nested deeper than the renderer can follow', async () => {
		await render('> '.repeat(5000) + 'text');

		expect(problems).toEqual(['unreadable']);
		expect(fixture.nativeElement.textContent).toBe('');
	});

	it('says a Markdown file of more than 2 MB is too large without reading it', async () => {
		await render('# big', 3 * 1024 * 1024);

		expect(fetchSpy).not.toHaveBeenCalled();
		expect(problems).toEqual(['too-large']);
	});

	it('shows the heading of an encrypted Markdown file that holds a script, and runs nothing', async () => {
		chatFiles.encrypted.set(true);
		chatFiles.decryptedBlob.and.resolveTo(
			new Blob(['# Release notes\n\n<script>document.title = "hacked"</script>'])
		);
		await render('x');

		expect(fixture.nativeElement.querySelector('h1').textContent).toBe('Release notes');
		expect(fixture.nativeElement.querySelector('script')).toBeNull();
		expect(document.title).not.toBe('hacked');
		expect(fetchSpy).not.toHaveBeenCalled();
	});
});
