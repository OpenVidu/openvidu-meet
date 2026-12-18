import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatFile } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { ChatMessage } from '../../../../models/chat.model';
import { ChatFilesService } from '../../../../services/chat/chat-files.service';
import { FileViewerService } from '../../../../services/file-viewer/file-viewer.service';
import { ChatFileComponent } from './chat-file.component';

const file = (name: string, mimeType: string, fileId = `id-${name}`): MeetChatFile => ({
	fileId,
	name,
	mimeType,
	sizeBytes: 312 * 1024
});

const contract = file('contract.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
const panel = file('panel.png', 'image/png');
const plan = file('plan.pdf', 'application/pdf');
const demo = file('demo.mp4', 'video/mp4');
const podcast = file('podcast.mp3', 'audio/mpeg');
const notes = file('notes.md', 'text/markdown');

describe('ChatFileComponent', () => {
	let fixture: ComponentFixture<ChatFileComponent>;
	let viewer: jasmine.SpyObj<FileViewerService>;
	let message: ChatMessage;

	const element = <T extends HTMLElement = HTMLElement>(selector: string): T | null =>
		fixture.nativeElement.querySelector(selector);

	const render = async (shown: MeetChatFile, files: MeetChatFile[] = [shown], tabbable = true) => {
		message = { message: '', files } as ChatMessage;
		fixture = TestBed.createComponent(ChatFileComponent);
		fixture.componentRef.setInput('message', message);
		fixture.componentRef.setInput('file', shown);
		fixture.componentRef.setInput('tabbable', tabbable);
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const fail = async (selector: string) => {
		element(selector)!.dispatchEvent(new Event('error'));
		fixture.detectChanges();
		await fixture.whenStable();
	};

	beforeEach(() => {
		viewer = jasmine.createSpyObj<FileViewerService>('FileViewerService', ['open']);
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: ChatFilesService,
					useValue: {
						previewUrl: (fileId: string) => `/files/${fileId}/preview`,
						fileUrl: (fileId: string) => `/files/${fileId}`,
						download: jasmine.createSpy('download')
					}
				},
				{ provide: FileViewerService, useValue: viewer },
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string, params?: Record<string, unknown>) =>
							params ? `${key} ${Object.values(params).join(' ')}` : key,
						translationsLoaded: signal(0),
						locale: 'en'
					}
				}
			]
		});
	});

	describe('an image or a PDF', () => {
		it('shows the preview of an image instead of its card', async () => {
			await render(panel);

			expect(element<HTMLImageElement>('.file-preview img')!.getAttribute('src')).toBe(
				'/files/id-panel.png/preview'
			);
			expect(element('.file-preview img')!.getAttribute('alt')).toBe('panel.png');
			expect(element('ov-chat-file-card')).toBeNull();
		});

		it('shows the preview of a PDF the same way', async () => {
			await render(plan);

			expect(element<HTMLImageElement>('.file-preview img')!.getAttribute('src')).toBe(
				'/files/id-plan.pdf/preview'
			);
		});

		it('opens the viewer at the file when its preview is selected, among the files of its message', async () => {
			await render(panel, [plan, panel]);

			element('.file-preview')!.click();

			expect(viewer.open).toHaveBeenCalledOnceWith(message, 1);
		});

		it('shows the card with Open and the download button when the file has no preview', async () => {
			await render(plan);

			await fail('.file-preview img');

			expect(element('.file-preview')).toBeNull();
			expect(element('.file-name')!.textContent).toBe('plan.pdf');
			expect(element('.file-open')).not.toBeNull();
			expect(element('.file-download')).not.toBeNull();
		});

		it('keeps the preview out of the keyboard stops of a message that does not hold the tab stop', async () => {
			await render(panel, [panel], false);

			expect(element('.file-preview')!.getAttribute('tabindex')).toBe('-1');
		});
	});

	describe('a video or an audio', () => {
		it('plays a video in the message, from the file, asking only for its metadata until it plays', async () => {
			await render(demo);

			const video = element<HTMLVideoElement>('video')!;

			expect(video.getAttribute('src')).toBe('/files/id-demo.mp4');
			expect(video.controls).toBeTrue();
			expect(video.getAttribute('preload')).toBe('metadata');
			expect(element('ov-chat-file-card')).toBeNull();
		});

		it('plays an audio in the message', async () => {
			await render(podcast);

			expect(element<HTMLAudioElement>('audio')!.getAttribute('src')).toBe('/files/id-podcast.mp3');
		});

		it('shows the card with the download button when the browser cannot play the video', async () => {
			await render(file('clip.mov', 'video/quicktime'));

			await fail('video');

			expect(element('video')).toBeNull();
			expect(element('.file-name')!.textContent).toBe('clip.mov');
			expect(element('.file-download')).not.toBeNull();
			expect(element('.file-open')).toBeNull();
		});

		it('shows the card when the browser cannot play the audio', async () => {
			await render(podcast);

			await fail('audio');

			expect(element('audio')).toBeNull();
			expect(element('.file-download')).not.toBeNull();
		});
	});

	describe('any other file', () => {
		it('shows the card of a document with the download button and no Open', async () => {
			await render(contract);

			expect(element('.file-name')!.textContent).toBe('contract.docx');
			expect(element('.file-download')).not.toBeNull();
			expect(element('.file-open')).toBeNull();
		});

		it('shows Open on the card of a type the viewer shows, which opens it', async () => {
			await render(notes, [contract, notes]);

			element('.file-open')!.click();

			expect(viewer.open).toHaveBeenCalledOnceWith(message, 1);
		});
	});
});
