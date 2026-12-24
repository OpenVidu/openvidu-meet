import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TextMatchMode } from '@openvidu-meet/typings';
import { httpInterceptor } from '../../../shared/interceptors/http.interceptor';
import { FileDownloadService } from '../../../shared/services/file-download.service';
import { HttpService } from '../../../shared/services/http.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { TokenStorageService } from '../../../shared/services/token-storage.service';
import { AuthInterceptorErrorHandlerService } from '../../auth/interceptor-handlers/auth-error-handler.service';
import { AuthHeaderProviderService } from '../../auth/interceptor-handlers/auth-header-provider.service';
import { AuthService } from '../../auth/services/auth.service';
import { RoomFilesService } from './room-files.service';

describe('RoomFilesService', () => {
	let service: RoomFilesService;
	let http: { getRequest: jasmine.Spy; deleteRequest: jasmine.Spy };
	let server: HttpTestingController;
	let fileDownload: jasmine.SpyObj<Pick<FileDownloadService, 'download' | 'clickLink'>>;
	let accessToken: string;

	const urlOf = (path: string) => new URL(path, 'https://meet.example.com');
	const FILE_URL = '/meet/api/v1/rooms/room-1/chat/files/file-1';
	const settle = () => new Promise((resolve) => setTimeout(resolve));

	beforeEach(() => {
		accessToken = 'access-1';
		fileDownload = jasmine.createSpyObj('FileDownloadService', ['download', 'clickLink']);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				provideHttpClient(withInterceptors([httpInterceptor])),
				provideHttpClientTesting(),
				{ provide: Router, useValue: { url: '/rooms/room-1', currentNavigation: () => null } },
				{ provide: FileDownloadService, useValue: fileDownload },
				{
					provide: RuntimeConfigService,
					useValue: { resolveUrl: (path: string) => `/meet/${path}`, isWebcomponentMode: () => false }
				},
				{
					provide: TokenStorageService,
					useValue: { getAccessToken: () => accessToken, getRefreshToken: () => 'refresh-1' }
				},
				{ provide: AuthService, useValue: { refreshToken: async () => (accessToken = 'access-2') } }
			]
		});
		TestBed.inject(AuthHeaderProviderService).init();
		TestBed.inject(AuthInterceptorErrorHandlerService).init();
		const httpService = TestBed.inject(HttpService);
		http = { getRequest: spyOn(httpService, 'getRequest'), deleteRequest: spyOn(httpService, 'deleteRequest') };
		server = TestBed.inject(HttpTestingController);
		service = TestBed.inject(RoomFilesService);
	});

	it('lists a page of the files of a room with the filters that are set', async () => {
		await service.listFiles('room-1', {
			name: 'ruta',
			nameMatchMode: TextMatchMode.PARTIAL,
			nameCaseInsensitive: true,
			type: undefined,
			channel: 'moderators',
			maxItems: 20,
			nextPageToken: undefined
		});

		const url = urlOf(http.getRequest.calls.mostRecent().args[0]);

		expect(url.pathname).toBe('/api/v1/rooms/room-1/chat/files');
		expect(Object.fromEntries(url.searchParams)).toEqual({
			name: 'ruta',
			nameMatchMode: 'partial',
			nameCaseInsensitive: 'true',
			channel: 'moderators',
			maxItems: '20'
		});
	});

	it('deletes one file by its fileId', async () => {
		await service.deleteFile('room-1', 'file-1');

		expect(http.deleteRequest).toHaveBeenCalledOnceWith('api/v1/rooms/room-1/chat/files/file-1');
	});

	it('deletes several files by their fileIds', async () => {
		await service.bulkDeleteFiles('room-1', ['file-1', 'file-2']);

		const url = urlOf(http.deleteRequest.calls.mostRecent().args[0]);

		expect(url.pathname).toBe('/api/v1/rooms/room-1/chat/files');
		expect(url.searchParams.get('fileIds')).toBe('file-1,file-2');
	});

	it('serves the content of a file with the access token of the user', () => {
		const url = urlOf(service.fileUrl('room-1', 'file-1'));

		expect(url.pathname).toBe('/meet/api/v1/rooms/room-1/chat/files/file-1');
		expect(url.searchParams.get('accessToken')).toBe('access-1');
	});

	it('has the browser save a file under its name', async () => {
		await service.download('room-1', { fileId: 'file-1', name: 'contrato.docx' });

		expect(fileDownload.download).toHaveBeenCalledOnceWith(service.fileUrl('room-1', 'file-1'), 'contrato.docx');
	});

	it('has the browser save several files as files.zip', () => {
		service.downloadAsZip('room-1', ['file-1', 'file-2']);

		const [href, name] = fileDownload.clickLink.calls.mostRecent().args;
		const url = urlOf(href);

		expect(name).toBe('files.zip');
		expect(url.pathname).toBe('/meet/api/v1/rooms/room-1/chat/files/download');
		expect(url.searchParams.get('fileIds')).toBe('file-1,file-2');
		expect(url.searchParams.get('accessToken')).toBe('access-1');
	});

	for (const [status, available] of [
		[206, true],
		[503, true],
		[404, false]
	] as const) {
		it(`says a file is ${available ? 'there' : 'gone'} when the server answers ${status} for its first byte`, async () => {
			const answer = service.isAvailable('room-1', 'file-1');
			const request = server.expectOne(FILE_URL);

			expect(request.request.headers.get('Range')).toBe('bytes=0-0');
			request.flush(new Blob(), { status, statusText: String(status) });

			expect(await answer).toBe(available);
		});
	}

	it('renews an expired access token before the URL of the file carries it', async () => {
		const answer = service.isAvailable('room-1', 'file-1');
		server.expectOne(FILE_URL).flush(new Blob(), { status: 401, statusText: 'Unauthorized' });
		await settle();

		const retried = server.expectOne(FILE_URL);
		expect(retried.request.headers.get('Authorization')).toBe('Bearer access-2');
		retried.flush(new Blob(), { status: 206, statusText: 'Partial Content' });

		expect(await answer).toBeTrue();
		expect(urlOf(service.fileUrl('room-1', 'file-1')).searchParams.get('accessToken')).toBe('access-2');
	});
});
