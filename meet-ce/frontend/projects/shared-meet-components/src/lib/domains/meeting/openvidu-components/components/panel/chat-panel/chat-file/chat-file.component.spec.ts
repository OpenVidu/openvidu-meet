import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatFile } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { ChatMessage } from '../../../../models/chat.model';
import { ChatFilesService, FileReadError } from '../../../../services/chat/chat-files.service';
import { FileViewerService } from '../../../../services/file-viewer/file-viewer.service';
import { ChatFileComponent } from './chat-file.component';

const file = (name: string, mimeType: string, fileId = `id-${name}`): MeetChatFile => ({
	fileId,
	name,
	mimeType,
	size: 312 * 1024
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
	let filesEncrypted: WritableSignal<boolean>;
	let decryptedPreview: jasmine.Spy;
	let decryptedBlob: jasmine.Spy;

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

	const settle = async () => {
		await fixture.whenStable();
		fixture.detectChanges();
	};

	const fail = async (selector: string) => {
		element(selector)!.dispatchEvent(new Event('error'));
		fixture.detectChanges();
		await fixture.whenStable();
	};

	beforeEach(() => {
		viewer = jasmine.createSpyObj<FileViewerService>('FileViewerService', ['open']);
		filesEncrypted = signal(false);
		decryptedPreview = jasmine.createSpy('decryptedPreview');
		decryptedBlob = jasmine.createSpy('decryptedBlob');
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: ChatFilesService,
					useValue: {
						previewUrl: (fileId: string) => `/files/${fileId}/preview`,
						fileUrl: (fileId: string) => `/files/${fileId}`,
						download: jasmine.createSpy('download'),
						encrypted: filesEncrypted,
						decryptedPreview,
						decryptedBlob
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

	it('gives way to the card once the file is deleted', async () => {
		await render(panel);

		fixture.componentRef.setInput('file', {
			fileId: panel.fileId,
			name: '',
			mimeType: '',
			size: 0,
			deleteDate: 1
		});
		await settle();

		expect(element('.file-preview')).toBeNull();
		expect(element('ov-chat-file-card')!.textContent).toContain('PANEL.CHAT.FILE_DELETED');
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

		it('shows the PDF icon, the name and the size under the preview of a PDF', async () => {
			await render(plan);

			const footer = element('.file-preview .preview-footer')!;

			expect(footer.querySelector('.file-chip')!.textContent).toBe('PDF');
			expect(footer.querySelector('.footer-name')!.textContent).toBe('plan.pdf');
			expect(footer.querySelector('.footer-size')!.textContent).toBe('312 KB');
		});

		it('shows the preview of an image alone', async () => {
			await render(panel);

			expect(element('.preview-footer')).toBeNull();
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

	describe('in an encrypted meeting', () => {
		const pressPlay = async () => {
			element('.file-play')!.click();
			await fixture.whenStable();
			fixture.detectChanges();
		};

		beforeEach(() => filesEncrypted.set(true));

		describe('a preview', () => {
			it('is decrypted, and shown from an object URL instead of the URL of the preview', async () => {
				decryptedPreview.and.resolveTo(new Blob(['webp']));
				await render(panel);
				await settle();

				expect(element<HTMLImageElement>('.file-preview img')!.getAttribute('src')).toMatch(/^blob:/);
				expect(decryptedPreview).toHaveBeenCalledOnceWith(panel, jasmine.any(AbortSignal));
			});

			it('shows nothing of the image until it is decrypted, and opens the viewer when selected', async () => {
				decryptedPreview.and.returnValue(new Promise(() => {}));
				await render(panel, [plan, panel]);

				expect(element('.file-preview img')!.hasAttribute('src')).toBeFalse();

				element('.file-preview')!.click();

				expect(viewer.open).toHaveBeenCalledOnceWith(message, 1);
			});

			it('gives way to the card when it does not decrypt', async () => {
				decryptedPreview.and.rejectWith(new FileReadError('undecryptable'));
				await render(plan);
				await settle();

				expect(element('.file-preview')).toBeNull();
				expect(element('.file-name')!.textContent).toBe('plan.pdf');
				expect(element('.file-download')).not.toBeNull();
			});

			it('revokes its object URL and stops decrypting when the message goes away', async () => {
				const revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();

				decryptedPreview.and.resolveTo(new Blob(['webp']));
				await render(panel);
				await settle();
				const url = element<HTMLImageElement>('.file-preview img')!.getAttribute('src')!;

				fixture.destroy();

				expect(revoke).toHaveBeenCalledOnceWith(url);
			});
		});

		for (const [name, shown, tag] of [
			['video', demo, 'video'],
			['audio', podcast, 'audio']
		] as const) {
			describe(`a ${name}`, () => {
				it('shows the player with its play button and downloads nothing until it is pressed', async () => {
					await render(shown);

					const player = element<HTMLMediaElement>(tag)!;

					expect(player.hasAttribute('src')).toBeFalse();
					expect(player.controls).toBeFalse();
					expect(element('.file-play')!.getAttribute('aria-label')).toBe(
						`PANEL.CHAT.PLAY_FILE ${shown.name}`
					);
					expect(decryptedBlob).not.toHaveBeenCalled();
					expect(element('ov-chat-file-card')).toBeNull();
				});

				it('downloads and decrypts the whole file when play is pressed, showing the progress, and then plays it', async () => {
					let progress!: (part: number) => void;
					let finish!: (blob: Blob) => void;

					decryptedBlob.and.callFake((_file, onProgress) => {
						progress = onProgress;

						return new Promise<Blob>((done) => (finish = done));
					});
					await render(shown);
					await pressPlay();

					expect(decryptedBlob).toHaveBeenCalledOnceWith(
						shown,
						jasmine.any(Function),
						jasmine.any(AbortSignal)
					);
					expect(element<HTMLButtonElement>('.file-play')!.disabled).toBeTrue();

					progress(0.4);
					fixture.detectChanges();

					expect(element('.file-progress')!.getAttribute('aria-valuenow')).toBe('40');
					expect(element<HTMLElement>('.file-progress span')!.style.width).toBe('40%');
					expect(element(tag)!.hasAttribute('src')).toBeFalse();

					finish(new Blob(['media']));
					await fixture.whenStable();
					fixture.detectChanges();

					const player = element<HTMLMediaElement>(tag)!;

					expect(player.getAttribute('src')).toMatch(/^blob:/);
					expect(player.controls).toBeTrue();
					expect(player.autoplay).toBeTrue();
					expect(element('.file-play')).toBeNull();
					expect(element('.file-progress')).toBeNull();
				});

				it('does not download it twice when play is pressed again meanwhile', async () => {
					decryptedBlob.and.returnValue(new Promise(() => {}));
					await render(shown);
					await pressPlay();
					await pressPlay();

					expect(decryptedBlob).toHaveBeenCalledTimes(1);
				});

				it('cuts the download, and revokes what it made, when the message goes away', async () => {
					decryptedBlob.and.returnValue(new Promise(() => {}));
					await render(shown);
					await pressPlay();
					const signal = decryptedBlob.calls.mostRecent().args[2] as AbortSignal;

					fixture.destroy();

					expect(signal.aborted).toBeTrue();
				});

				it('shows the card, saying it could not be decrypted and without a download, when it does not decrypt', async () => {
					decryptedBlob.and.rejectWith(new FileReadError('undecryptable'));
					await render(shown);
					await pressPlay();

					expect(element(tag)).toBeNull();
					expect(element('.file-name')!.textContent).toBe(shown.name);
					expect(element('.file-problem')!.textContent).toContain('PANEL.CHAT.FILE_UNDECRYPTABLE');
					expect(element('.file-download')).toBeNull();
				});

				it('shows the card with the download button, saying nothing of decrypting, when the browser cannot play it', async () => {
					decryptedBlob.and.resolveTo(new Blob(['media']));
					await render(shown);
					await pressPlay();
					await fail(tag);

					expect(element(tag)).toBeNull();
					expect(element('.file-problem')).toBeNull();
					expect(element('.file-download')).not.toBeNull();
				});

				it('shows the card saying it is no longer available when the server does not have it', async () => {
					decryptedBlob.and.rejectWith(new FileReadError('unavailable'));
					await render(shown);
					await pressPlay();

					expect(element('.file-problem')!.textContent).toContain('PANEL.CHAT.FILE_UNAVAILABLE');
				});

				it('shows the card offering to download again when the request fails', async () => {
					decryptedBlob.and.rejectWith(new TypeError('Failed to fetch'));
					await render(shown);
					await pressPlay();

					expect(element('.file-problem')!.textContent).toContain('PANEL.CHAT.FILE_DOWNLOAD_FAILED');
					expect(element('.file-download')).not.toBeNull();
				});
			});
		}
	});
});
