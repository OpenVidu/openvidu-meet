import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MeetChatFilesPage } from '@openvidu-meet/typings';
import { BrowserStorageService } from '../../../../../shared/services/browser-storage.service';
import { HttpService } from '../../../../../shared/services/http.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { ParticipantService } from '../participant/participant.service';
import { ChatHistoryService } from './chat-history.service';

describe('ChatHistoryService', () => {
	let service: ChatHistoryService;
	let getRequest: jasmine.Spy;
	let roomId: ReturnType<typeof signal<string | undefined>>;
	let storage: jasmine.SpyObj<BrowserStorageService>;
	const answer: MeetChatFilesPage = { items: [], pagination: { isTruncated: false, maxItems: 30 } };

	beforeEach(() => {
		getRequest = jasmine.createSpy('getRequest').and.resolveTo(answer);
		roomId = signal<string | undefined>('room1');
		storage = jasmine.createSpyObj<BrowserStorageService>('BrowserStorageService', ['get', 'set']);
		storage.get.and.returnValue(null);
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: HttpService, useValue: { getRequest } },
				{ provide: MeetingContextService, useValue: { roomId } },
				{ provide: MeetingLiveKitService, useValue: { getRoom: () => ({ getSid: async () => 'meeting1' }) } },
				{ provide: ParticipantService, useValue: {} },
				{ provide: BrowserStorageService, useValue: storage },
				{ provide: LoggerService, useValue: { get: () => ({}) } }
			]
		});
		service = TestBed.inject(ChatHistoryService);
	});

	describe('the messages this tab sent', () => {
		it('keeps them in the storage of the tab, so another tab of the browser does not take them as its own', async () => {
			await service.rememberSent('m1', 'dave-1');

			expect(storage.get).toHaveBeenCalledWith('chatSent-room1', 'session');
			expect(storage.set).toHaveBeenCalledOnceWith(
				'chatSent-room1',
				{ meetingId: 'meeting1', sent: [['m1', 'dave-1']] },
				'session'
			);
		});
	});

	describe('the files of a chat', () => {
		it('asks for the first page of the chat with everyone with no parameter, and returns what the server answers', async () => {
			expect(await service.fetchFilesPage('all')).toBe(answer);

			expect(getRequest).toHaveBeenCalledOnceWith('internal-api/v1/meetings/room1/chat/files?', {
				'x-ov-skip-auth-recovery': 'true'
			});
		});

		it('names the chat, the type and the token of the page when it has them', async () => {
			await service.fetchFilesPage('moderators', 'documents', 'token-1');

			expect(getRequest.calls.mostRecent().args[0]).toBe(
				'internal-api/v1/meetings/room1/chat/files?channel=moderators&type=documents&nextPageToken=token-1'
			);
		});

		it('fails when there is no meeting', async () => {
			roomId.set(undefined);

			await expectAsync(service.fetchFilesPage('all')).toBeRejected();
			expect(getRequest).not.toHaveBeenCalled();
		});
	});
});
