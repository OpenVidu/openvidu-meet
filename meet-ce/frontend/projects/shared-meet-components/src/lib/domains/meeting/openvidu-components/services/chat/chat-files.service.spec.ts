import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	encryptedFileSize,
	MEET_ENCRYPTED_FILE_CHUNK_BYTES,
	MEET_FILE_NAME_HEADER,
	MeetChatFile
} from '@openvidu-meet/typings';
import { FileDownloadService } from '../../../../../shared/services/file-download.service';
import { HttpService } from '../../../../../shared/services/http.service';
import { RuntimeConfigService } from '../../../../../shared/services/runtime-config.service';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';
import { ChatFileCryptoService, encryptedChunkOffset } from './chat-file-crypto.service';
import { ChatFilesService, FileReadError } from './chat-files.service';

const FILES = 'internal-api/v1/meetings/room1/chat/files';
const slides: MeetChatFile = { fileId: 'f1', name: 'slides.pdf', mimeType: 'application/pdf', size: 2048 };

describe('ChatFilesService', () => {
	let service: ChatFilesService;
	let http: HttpTestingController;
	let httpService: jasmine.SpyObj<HttpService>;
	let fileDownload: jasmine.SpyObj<FileDownloadService>;
	let fetchSpy: jasmine.Spy;
	let passphrase: WritableSignal<string | undefined>;

	beforeEach(() => {
		httpService = jasmine.createSpyObj<HttpService>('HttpService', ['getRequest', 'postRequest', 'deleteRequest']);
		fileDownload = jasmine.createSpyObj<FileDownloadService>('FileDownloadService', ['download', 'save']);
		fetchSpy = spyOn(window, 'fetch');
		passphrase = signal<string | undefined>(undefined);
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				provideHttpClient(),
				provideHttpClientTesting(),
				ChatFilesService,
				{
					provide: HttpService,
					useFactory: () => Object.assign(httpService, { http: TestBed.inject(HttpClient) })
				},
				{ provide: RuntimeConfigService, useValue: { resolveUrl: (path: string) => `/meet/${path}` } },
				{ provide: MeetingContextService, useValue: { roomId: signal('room1') } },
				{ provide: RoomMemberContextService, useValue: { roomMemberToken: signal('member-1') } },
				{ provide: FileDownloadService, useValue: fileDownload },
				{ provide: MeetingUiConfigService, useValue: { e2eeKeySignal: passphrase } }
			]
		});
		service = TestBed.inject(ChatFilesService);
		http = TestBed.inject(HttpTestingController);
	});

	afterEach(() => http.verify());

	describe('limits', () => {
		it('asks the deployment once and answers the same limits afterwards', async () => {
			const limits = { maxSizeBytes: 50 * 1024 * 1024, allowedTypes: ['pdf', 'png'] };
			httpService.getRequest.and.resolveTo(limits);

			expect(await service.limits()).toEqual(limits);
			expect(await service.limits()).toEqual(limits);
			expect(httpService.getRequest).toHaveBeenCalledOnceWith('internal-api/v1/config/files');
		});

		it('asks again after a request that failed', async () => {
			httpService.getRequest.and.rejectWith(new Error('offline'));

			await expectAsync(service.limits()).toBeRejected();

			httpService.getRequest.and.resolveTo({ maxSizeBytes: 1, allowedTypes: [] });

			await expectAsync(service.limits()).toBeResolved();
			expect(httpService.getRequest).toHaveBeenCalledTimes(2);
		});
	});

	describe('upload', () => {
		it('sends the file as the raw body under its percent-encoded name and tells the progress', async () => {
			const progress: number[] = [];
			const file = new File(['content'], 'plan año.pdf');
			const uploaded = service.upload(file, (loaded) => progress.push(loaded), new AbortController().signal);
			const request = http.expectOne(`/meet/${FILES}`);

			expect(request.request.method).toBe('POST');
			expect(request.request.body).toBe(file);
			expect(request.request.headers.get('Content-Type')).toBe('application/octet-stream');
			expect(request.request.headers.get(MEET_FILE_NAME_HEADER)).toBe('plan%20a%C3%B1o.pdf');

			request.event({ type: 1, loaded: 3, total: 7 });
			request.flush(slides);

			expect(await uploaded).toEqual(slides);
			expect(progress).toEqual([3]);
		});

		it('rejects with the answer of the server when it refuses the file', async () => {
			const uploaded = service.upload(new File(['x'], 'a.pdf'), () => {}, new AbortController().signal);

			http.expectOne(`/meet/${FILES}`).flush(
				{ error: 'payload_too_large' },
				{ status: 413, statusText: 'Too Large' }
			);

			await expectAsync(uploaded).toBeRejectedWith(jasmine.objectContaining({ status: 413 }));
		});

		it('cuts the request and rejects with an AbortError when it is aborted', async () => {
			const abort = new AbortController();
			const uploaded = service.upload(new File(['x'], 'a.pdf'), () => {}, abort.signal);
			const request = http.expectOne(`/meet/${FILES}`);

			abort.abort();

			await expectAsync(uploaded).toBeRejectedWith(jasmine.objectContaining({ name: 'AbortError' }));
			expect(request.cancelled).toBeTrue();
		});
	});

	describe('the files of a message', () => {
		it('gives the uploaded files to the message and answers them as the server knows them', async () => {
			httpService.postRequest.and.resolveTo({ files: [slides] });

			const files = await service.send({ messageId: 'me:1', channel: 'all', fileIds: ['f1'] });

			expect(files).toEqual([slides]);
			expect(httpService.postRequest).toHaveBeenCalledOnceWith(`${FILES}/send`, {
				messageId: 'me:1',
				channel: 'all',
				fileIds: ['f1']
			});
		});

		it('discards one file, all the files left unsent, and the files of a message with its id percent-encoded', async () => {
			httpService.deleteRequest.and.resolveTo(undefined);

			await service.discard('f1');
			await service.discardAll();
			await service.deleteOfMessage('me:uuid');

			expect(httpService.deleteRequest.calls.allArgs()).toEqual([
				[`${FILES}/f1`],
				[FILES],
				[`${FILES}/messages/me%3Auuid`]
			]);
		});
	});

	describe('previews', () => {
		it('uploads the preview of a file as the raw body, as an octet stream, as the server wants', async () => {
			const preview = new Blob(['preview'], { type: 'image/webp' });
			const uploaded = service.uploadPreview(slides, preview, new AbortController().signal);
			const request = http.expectOne(`/meet/${FILES}/f1/preview`);

			expect(request.request.method).toBe('PUT');
			expect(request.request.body).toBe(preview);
			expect(request.request.headers.get('Content-Type')).toBe('application/octet-stream');

			request.flush(null);

			await expectAsync(uploaded).toBeResolved();
		});

		it('rejects with the answer of the server when it refuses the preview', async () => {
			const uploaded = service.uploadPreview(
				slides,
				new Blob(['x'], { type: 'image/webp' }),
				new AbortController().signal
			);

			http.expectOne(`/meet/${FILES}/f1/preview`).flush(null, { status: 409, statusText: 'Conflict' });

			await expectAsync(uploaded).toBeRejectedWith(jasmine.objectContaining({ status: 409 }));
		});

		it('cuts the request of a preview that is aborted and rejects, so that it is not taken as uploaded', async () => {
			const abort = new AbortController();
			const uploaded = service.uploadPreview(slides, new Blob(['x'], { type: 'image/webp' }), abort.signal);
			const request = http.expectOne(`/meet/${FILES}/f1/preview`);

			abort.abort();

			await expectAsync(uploaded).toBeRejectedWith(jasmine.objectContaining({ name: 'AbortError' }));
			expect(request.cancelled).toBeTrue();
		});

		it('does not send a preview for a signal that is already aborted', async () => {
			const abort = new AbortController();

			abort.abort();

			await expectAsync(service.uploadPreview(slides, new Blob(['x']), abort.signal)).toBeRejected();
			http.expectNone(`/meet/${FILES}/f1/preview`);
		});

		it('serves the preview and the file from URLs that carry the token of the participant', () => {
			expect(service.previewUrl('f1')).toBe(
				'/meet/internal-api/v1/meetings/room1/chat/files/f1/preview?roomMemberToken=member-1'
			);
			expect(service.fileUrl('f1')).toBe('/meet/api/v1/rooms/room1/chat/files/f1?roomMemberToken=member-1');
		});

		it('keeps the id of a file a modified client of another participant sent as one path segment', () => {
			const forged = '../../../../recordings/r1/media?x=1#';
			const urls = [service.fileUrl(forged), service.previewUrl(forged)].map(
				(url) => new URL(url, 'http://meet')
			);

			for (const url of urls) {
				expect(url.pathname).toMatch(
					/^\/meet\/(api\/v1\/rooms\/room1|internal-api\/v1\/meetings\/room1)\/chat\/files\/[^/]+(\/preview)?$/
				);
				expect(url.searchParams.get('roomMemberToken')).toBe('member-1');
			}
		});
	});

	describe('isAvailable', () => {
		it('says the file is gone when the server answers 404 and there otherwise', async () => {
			fetchSpy.and.resolveTo(new Response(null, { status: 404 }));

			expect(await service.isAvailable('f1')).toBeFalse();

			fetchSpy.and.resolveTo(new Response(null, { status: 206 }));

			expect(await service.isAvailable('f1')).toBeTrue();
		});

		it('says the file is there when the server cannot be reached, which does not say it is gone', async () => {
			fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));

			expect(await service.isAvailable('f1')).toBeTrue();
		});
	});

	describe('download', () => {
		const answer = (status: number) => fetchSpy.and.resolveTo(new Response(null, { status }));

		it('saves the file under its name from a URL that carries the token of the participant', async () => {
			answer(206);

			expect(await service.download(slides)).toBe('saved');

			const url = '/meet/api/v1/rooms/room1/chat/files/f1?roomMemberToken=member-1';

			expect(fetchSpy).toHaveBeenCalledOnceWith(url, { headers: { Range: 'bytes=0-0' } });
			expect(fileDownload.download).toHaveBeenCalledOnceWith(url, 'slides.pdf');
		});

		it('says the file is no longer available when the server does not have it, and saves nothing', async () => {
			answer(404);

			expect(await service.download(slides)).toBe('unavailable');
			expect(fileDownload.download).not.toHaveBeenCalled();
		});

		it('says it failed for any other answer or when the server cannot be reached', async () => {
			answer(503);

			expect(await service.download(slides)).toBe('failed');

			fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));

			expect(await service.download(slides)).toBe('failed');
			expect(fileDownload.download).not.toHaveBeenCalled();
		});
	});
	describe('in an encrypted meeting', () => {
		const CHUNK = MEET_ENCRYPTED_FILE_CHUNK_BYTES;
		const bytes = new Uint8Array(3 * CHUNK + 10).map((_, i) => (i * 7) % 251);
		const plan: MeetChatFile = {
			fileId: 'f2',
			name: 'plan.pdf',
			mimeType: 'application/pdf',
			size: bytes.length
		};
		let fileCrypto: ChatFileCryptoService;
		let stored: Uint8Array<ArrayBuffer>;

		const seal = async (content: Uint8Array<ArrayBuffer>, file = plan, kind: 'file' | 'preview' = 'file') =>
			new Uint8Array(await (await fileCrypto.encrypt(new Blob([content]), file, kind)).arrayBuffer());
		const serve = (body: Uint8Array<ArrayBuffer>, totalBytes = body.length) =>
			fetchSpy.and.callFake(async (_url: string, init?: RequestInit) => {
				const range = (init?.headers as Record<string, string> | undefined)?.['Range']?.match(
					/bytes=(\d+)-(\d+)/
				);

				if (!range) return new Response(body);

				const [from, to] = [Number(range[1]), Math.min(Number(range[2]), body.length - 1)];

				return new Response(body.slice(from, to + 1), {
					status: 206,
					headers: { 'Content-Range': `bytes ${from}-${to}/${totalBytes}` }
				});
			});

		const requestTo = async (url: string) => {
			for (;;) {
				const [request] = http.match(url);

				if (request) return request;

				await new Promise((resolve) => setTimeout(resolve));
			}
		};

		const rangesAsked = () =>
			fetchSpy.calls.allArgs().map(([, init]) => (init?.headers as Record<string, string>)?.['Range']);

		beforeEach(async () => {
			passphrase.set('correct horse');
			fileCrypto = TestBed.inject(ChatFileCryptoService);
			stored = await seal(bytes);
		});

		describe('uploading', () => {
			it('uploads the encrypted file without its name, and answers the name, type and size of the message', async () => {
				const file = new File([bytes], 'ventas 2026.CSV');
				const uploaded = service.upload(file, () => {}, new AbortController().signal);

				const request = await requestTo(`/meet/${FILES}`);

				expect((request.request.body as Blob).size).toBe(encryptedFileSize(bytes.length));
				expect(request.request.headers.has(MEET_FILE_NAME_HEADER)).toBeFalse();
				expect(request.request.headers.get('Content-Type')).toBe('application/octet-stream');

				request.flush({ fileId: 'f9', name: 'f9', mimeType: 'application/octet-stream', size: 99 });

				expect(await uploaded).toEqual({
					fileId: 'f9',
					name: 'ventas 2026.CSV',
					mimeType: 'text/csv',
					size: bytes.length
				});
			});

			it('gives the type its extension names whatever the system reports', async () => {
				const file = new File([bytes], 'sales.csv', { type: 'application/vnd.ms-excel' });
				const uploaded = service.upload(file, () => {}, new AbortController().signal);

				(await requestTo(`/meet/${FILES}`)).flush({ fileId: 'f9', name: 'f9', mimeType: 'x', size: 1 });

				expect((await uploaded).mimeType).toBe('text/csv');
			});

			it('stops before uploading when it is aborted while it encrypts', async () => {
				const abort = new AbortController();
				const uploaded = service.upload(new File([bytes], 'a.pdf'), () => {}, abort.signal);

				abort.abort();

				await expectAsync(uploaded).toBeRejected();
				http.expectNone(`/meet/${FILES}`);
			});

			it('uploads the preview encrypted as a preview of its file', async () => {
				const preview = new Blob(['preview of the first page']);
				const uploaded = service.uploadPreview(plan, preview, new AbortController().signal);

				const request = await requestTo(`/meet/${FILES}/f2/preview`);
				const body = new Uint8Array(await (request.request.body as Blob).arrayBuffer());

				expect(body.length).toBe(encryptedFileSize(preview.size));

				request.flush(null);
				await uploaded;

				expect(await (await fileCrypto.decrypt(body, plan, '', 'preview')).text()).toBe(
					'preview of the first page'
				);
			});
		});

		describe('decryptedBlob', () => {
			it('downloads the whole file, telling how far it got, and gives its content typed by its extension', async () => {
				serve(stored);
				const progress: number[] = [];

				const blob = await service.decryptedBlob(plan, (fraction) => progress.push(fraction));

				expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
				expect(blob.type).toBe('application/pdf');
				expect(progress.length).toBeGreaterThan(0);
				expect(progress.at(-1)).toBe(1);
				expect(fetchSpy.calls.mostRecent().args[0]).toBe(
					'/meet/api/v1/rooms/room1/chat/files/f2?roomMemberToken=member-1'
				);
			});

			it('rejects as undecryptable when the length is not the one its message says', async () => {
				serve(stored.slice(0, stored.length - 1));

				await expectAsync(service.decryptedBlob(plan)).toBeRejectedWith(
					jasmine.objectContaining({ problem: 'undecryptable' })
				);

				serve(new Uint8Array([...stored, 0]));

				await expectAsync(service.decryptedBlob(plan)).toBeRejectedWith(
					jasmine.objectContaining({ problem: 'undecryptable' })
				);
			});

			it('rejects as undecryptable when a chunk was altered', async () => {
				const altered = stored.slice();

				altered[encryptedChunkOffset(2) + 3] ^= 1;
				serve(altered);

				await expectAsync(service.decryptedBlob(plan)).toBeRejectedWith(jasmine.any(FileReadError));
			});

			it('rejects as unavailable when the file is gone, and as a plain failure when the server fails', async () => {
				fetchSpy.and.resolveTo(new Response(null, { status: 404 }));

				await expectAsync(service.decryptedBlob(plan)).toBeRejectedWith(
					jasmine.objectContaining({ problem: 'unavailable' })
				);

				fetchSpy.and.resolveTo(new Response(null, { status: 503 }));

				await expectAsync(service.decryptedBlob(plan)).toBeRejected();
				await expectAsync(service.decryptedBlob(plan)).not.toBeRejectedWith(jasmine.any(FileReadError));
			});

			it('gives the preview decrypted from its own URL, whose length is whatever the server answers', async () => {
				serve(await seal(new Uint8Array([1, 2, 3]), plan, 'preview'));

				const preview = await service.decryptedPreview(plan);

				expect(new Uint8Array(await preview.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
				expect(fetchSpy.calls.mostRecent().args[0]).toContain(
					'/internal-api/v1/meetings/room1/chat/files/f2/preview'
				);
			});

			it('does not open a file served as the preview of its own, nor the reverse', async () => {
				serve(stored);

				await expectAsync(service.decryptedPreview(plan)).toBeRejectedWith(jasmine.any(FileReadError));
			});
		});

		describe('download', () => {
			it('saves the decrypted content under the name of the message', async () => {
				serve(stored);

				expect(await service.download(plan)).toBe('saved');

				const [saved, name] = fileDownload.save.calls.mostRecent().args;

				expect(name).toBe('plan.pdf');
				expect(new Uint8Array(await saved.arrayBuffer())).toEqual(bytes);
				expect(fileDownload.download).not.toHaveBeenCalled();
			});

			it('says it could not be decrypted, saving nothing, when what the server stores was altered', async () => {
				const altered = stored.slice();

				altered[40] ^= 1;
				serve(altered);

				expect(await service.download(plan)).toBe('undecryptable');
				expect(fileDownload.save).not.toHaveBeenCalled();
			});

			it('says the file is no longer available on a 404 and that it failed otherwise', async () => {
				fetchSpy.and.resolveTo(new Response(null, { status: 404 }));

				expect(await service.download(plan)).toBe('unavailable');

				fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));

				expect(await service.download(plan)).toBe('failed');
				expect(fileDownload.save).not.toHaveBeenCalled();
			});
		});

		describe('pdfRange', () => {
			let read: ReturnType<ChatFilesService['pdfRange']>['read'];
			let onError: jasmine.Spy;
			const signal = new AbortController().signal;

			beforeEach(() => {
				onError = jasmine.createSpy('onError');
				serve(stored);
				({ read } = service.pdfRange(plan, onError));
			});

			it('says the size of the PDF the message names', () => {
				expect(service.pdfRange(plan, onError).length).toBe(bytes.length);
			});

			it('reads a range across two chunks fetching only those two, after the header', async () => {
				const plain = await read(CHUNK - 100, CHUNK + 100, signal);

				expect(plain).toEqual(bytes.subarray(CHUNK - 100, CHUNK + 100));
				expect(rangesAsked()).toEqual([
					'bytes=0-31',
					`bytes=${encryptedChunkOffset(0)}-${encryptedChunkOffset(2) - 1}`
				]);
			});

			it('reads the last chunk, which is shorter, and a range inside one chunk', async () => {
				expect(await read(3 * CHUNK, bytes.length, signal)).toEqual(bytes.subarray(3 * CHUNK));
				expect(await read(5, 15, signal)).toEqual(bytes.subarray(5, 15));
				expect(rangesAsked()).toEqual([
					'bytes=0-31',
					`bytes=${encryptedChunkOffset(3)}-${encryptedFileSize(bytes.length) - 1}`,
					`bytes=${encryptedChunkOffset(0)}-${encryptedChunkOffset(1) - 1}`
				]);
			});

			it('rejects when the server holds a file of a length that differs from the message', async () => {
				serve(stored, stored.length + 100);

				await expectAsync(read(0, 10, signal)).toBeRejectedWith(
					jasmine.objectContaining({ problem: 'undecryptable' })
				);
			});

			it('rejects when a chunk was altered, and the next read of an intact one still works', async () => {
				const altered = stored.slice();

				altered[encryptedChunkOffset(1) + 2] ^= 1;
				serve(altered);

				await expectAsync(read(CHUNK, CHUNK + 10, signal)).toBeRejectedWith(jasmine.any(FileReadError));
				await expectAsync(read(0, 10, signal)).toBeResolved();
			});

			it('rejects as unavailable when the file is gone', async () => {
				fetchSpy.and.resolveTo(new Response(null, { status: 404 }));

				await expectAsync(read(0, 10, signal)).toBeRejectedWith(
					jasmine.objectContaining({ problem: 'unavailable' })
				);
			});

			it('stops the request of a read that is aborted', async () => {
				const abort = new AbortController();

				abort.abort();
				fetchSpy.and.callFake(async (_url: string, init: RequestInit) => {
					init.signal?.throwIfAborted();

					return new Response(stored);
				});

				await expectAsync(read(0, 10, abort.signal)).toBeRejected();
			});
		});
	});
});
