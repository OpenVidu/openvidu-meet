import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MEET_FILE_NAME_HEADER, MeetChatFile } from '@openvidu-meet/typings';
import { FileDownloadService } from '../../../../../shared/services/file-download.service';
import { HttpService } from '../../../../../shared/services/http.service';
import { RuntimeConfigService } from '../../../../../shared/services/runtime-config.service';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { ChatFilesService } from './chat-files.service';

const FILES = 'internal-api/v1/rooms/room1/files';
const slides: MeetChatFile = { fileId: 'f1', name: 'slides.pdf', mimeType: 'application/pdf', sizeBytes: 2048 };

describe('ChatFilesService', () => {
	let service: ChatFilesService;
	let http: HttpTestingController;
	let httpService: jasmine.SpyObj<HttpService>;
	let fileDownload: jasmine.SpyObj<FileDownloadService>;
	let fetchSpy: jasmine.Spy;

	beforeEach(() => {
		httpService = jasmine.createSpyObj<HttpService>('HttpService', ['getRequest', 'postRequest', 'deleteRequest']);
		fileDownload = jasmine.createSpyObj<FileDownloadService>('FileDownloadService', ['download']);
		fetchSpy = spyOn(window, 'fetch');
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
				{ provide: FileDownloadService, useValue: fileDownload }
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
			const uploaded = service.uploadPreview('f1', preview, new AbortController().signal);
			const request = http.expectOne(`/meet/${FILES}/f1/preview`);

			expect(request.request.method).toBe('PUT');
			expect(request.request.body).toBe(preview);
			expect(request.request.headers.get('Content-Type')).toBe('application/octet-stream');

			request.flush(null);

			await expectAsync(uploaded).toBeResolved();
		});

		it('rejects with the answer of the server when it refuses the preview', async () => {
			const uploaded = service.uploadPreview(
				'f1',
				new Blob(['x'], { type: 'image/webp' }),
				new AbortController().signal
			);

			http.expectOne(`/meet/${FILES}/f1/preview`).flush(null, { status: 409, statusText: 'Conflict' });

			await expectAsync(uploaded).toBeRejectedWith(jasmine.objectContaining({ status: 409 }));
		});

		it('cuts the request of a preview that is aborted and rejects, so that it is not taken as uploaded', async () => {
			const abort = new AbortController();
			const uploaded = service.uploadPreview('f1', new Blob(['x'], { type: 'image/webp' }), abort.signal);
			const request = http.expectOne(`/meet/${FILES}/f1/preview`);

			abort.abort();

			await expectAsync(uploaded).toBeRejectedWith(jasmine.objectContaining({ name: 'AbortError' }));
			expect(request.cancelled).toBeTrue();
		});

		it('does not send a preview for a signal that is already aborted', async () => {
			const abort = new AbortController();

			abort.abort();

			await expectAsync(service.uploadPreview('f1', new Blob(['x']), abort.signal)).toBeRejected();
			http.expectNone(`/meet/${FILES}/f1/preview`);
		});

		it('serves the preview and the file from URLs that carry the token of the participant', () => {
			expect(service.previewUrl('f1')).toBe(
				'/meet/internal-api/v1/rooms/room1/files/f1/preview?roomMemberToken=member-1'
			);
			expect(service.fileUrl('f1')).toBe('/meet/api/v1/rooms/room1/files/f1?roomMemberToken=member-1');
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

			const url = '/meet/api/v1/rooms/room1/files/f1?roomMemberToken=member-1';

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
});
