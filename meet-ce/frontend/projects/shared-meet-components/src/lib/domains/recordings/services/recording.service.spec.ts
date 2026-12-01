import { computed, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MeetRecordingInfo } from '@openvidu-meet/typings';
import { HttpService } from '../../../shared/services/http.service';
import { LoggerService } from '../../../shared/services/logger.service';
import { NavigationService } from '../../../shared/services/navigation.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { TokenStorageService } from '../../../shared/services/token-storage.service';
import { MeetingContextService } from '../../meeting/services/meeting-context.service';
import { RoomMemberContextService } from '../../room-members/services/room-member-context.service';
import { RecordingService } from './recording.service';

describe('RecordingService', () => {
	let service: RecordingService;
	let navigationService: { openInNewTab: jasmine.Spy };
	let crossOrigin: boolean;
	let roomMemberToken: ReturnType<typeof signal<string | undefined>>;

	const recording = { recordingId: 'rec-1', filename: 'room.mp4' } as MeetRecordingInfo;

	const queryOf = (url: string) => new URL(url, 'http://localhost').searchParams;

	beforeEach(() => {
		crossOrigin = false;
		roomMemberToken = signal<string | undefined>('member-1');
		navigationService = { openInNewTab: jasmine.createSpy('openInNewTab') };

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RecordingService,
				{ provide: HttpService, useValue: {} },
				{ provide: NavigationService, useValue: navigationService },
				{
					provide: RuntimeConfigService,
					useValue: {
						resolveUrl: (path: string) => (crossOrigin ? `https://meet.example.com/${path}` : `/${path}`)
					}
				},
				{ provide: TokenStorageService, useValue: { getAccessToken: () => 'access-1' } },
				{ provide: RoomMemberContextService, useValue: { roomMemberToken } },
				{ provide: MeetingContextService, useValue: { roomSecret: () => 'room-secret' } },
				{ provide: MatDialog, useValue: {} },
				{ provide: LoggerService, useValue: { get: () => ({ e: () => {} }) } }
			]
		});
		service = TestBed.inject(RecordingService);
	});

	describe('getRecordingResourceUrl()', () => {
		it('builds the URL of a resource of the recording with the access parameters', () => {
			const url = service.getRecordingResourceUrl('rec-1', 'files/f%201/media', 'secret-1');
			const query = queryOf(url);

			expect(url).toContain('/api/v1/recordings/rec-1/files/f%201/media?');
			expect(query.get('recordingSecret')).toBe('secret-1');
			expect(query.get('accessToken')).toBe('access-1');
			expect(query.get('roomMemberToken')).toBe('member-1');
		});

		it('builds a URL that keeps its room member token when the token changes later', () => {
			const url = computed(() => service.getRecordingResourceUrl('rec-1', 'media'));
			const first = url();

			roomMemberToken.set('member-2');

			expect(url()).toBe(first);
		});

		it('omits the recording secret when there is none', () => {
			expect(queryOf(service.getRecordingResourceUrl('rec-1', 'media')).has('recordingSecret')).toBeFalse();
		});

		it('is what the media and download URLs are built with', () => {
			expect(service.getRecordingMediaUrl('rec-1', 's')).toContain('/api/v1/recordings/rec-1/media?');
			expect(queryOf(service.getRecordingMediaUrl('rec-1', 's')).get('recordingSecret')).toBe('s');
			expect(service.getRecordingDownloadUrl('rec-1')).toContain('/api/v1/recordings/rec-1/download?');
			expect(queryOf(service.getRecordingDownloadUrl('rec-1')).get('roomMemberToken')).toBe('member-1');
		});
	});

	describe('playRecording()', () => {
		it('opens the recording in a new tab with the room secret and the recording secret', async () => {
			await service.playRecording('rec-1', 'secret-1');

			expect(navigationService.openInNewTab).toHaveBeenCalledOnceWith('/recording/rec-1', {
				secret: 'room-secret',
				recordingSecret: 'secret-1'
			});
		});
	});

	describe('downloadRecording() from another origin', () => {
		const respondWith = (headers: Record<string, string>) =>
			spyOn(window, 'fetch').and.resolveTo(new Response(new Blob(['x']), { status: 200, headers }));

		let downloaded: Promise<string>;

		beforeEach(() => {
			crossOrigin = true;
			downloaded = new Promise((resolve) => {
				spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (this: HTMLAnchorElement) {
					resolve(this.download);
				});
			});
			spyOn(URL, 'createObjectURL').and.returnValue('blob:x');
		});

		it('names the file after the Content-Disposition of the response', async () => {
			respondWith({ 'Content-Disposition': 'attachment; filename="named-by-server.mp4"' });

			service.downloadRecording(recording);

			expect(await downloaded).toBe('named-by-server.mp4');
		});

		it('prefers the UTF-8 name of filename* to the plain filename', async () => {
			respondWith({
				'Content-Disposition': `attachment; filename="r_union.mp4"; filename*=UTF-8''r%C3%A9union.mp4`
			});

			service.downloadRecording(recording);

			expect(await downloaded).toBe('réunion.mp4');
		});

		it('keeps the name of the recording when the response has no Content-Disposition', async () => {
			respondWith({});

			service.downloadRecording(recording);

			expect(await downloaded).toBe('room.mp4');
		});

		it('falls back to the recording id when the recording has no file name', async () => {
			respondWith({});

			service.downloadRecording({ recordingId: 'rec-1' } as MeetRecordingInfo);

			expect(await downloaded).toBe('rec-1.mp4');
		});
	});
});
