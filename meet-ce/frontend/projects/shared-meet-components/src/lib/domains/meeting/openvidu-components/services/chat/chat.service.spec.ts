import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	MeetChatHistory,
	MeetChatHistoryMessage,
	MeetChatMessage,
	MeetChatSaveConfirmation,
	MeetChatSaveTransport,
	MeetParticipantType
} from '@openvidu-meet/typings';
import { Subject } from 'rxjs';
import { HTTP_HEADERS } from '../../../../../shared/constants/http-headers.constants';
import { BrowserStorageService } from '../../../../../shared/services/browser-storage.service';
import { AssetsService } from '../../../../../shared/services/assets.service';
import { HttpService } from '../../../../../shared/services/http.service';
import { NotificationService } from '../../../../../shared/services/notification.service';
import { NavigationService } from '../../../../../shared/services/navigation.service';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import { AuthService } from '../../../../auth/services/auth.service';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { RoomMemberService } from '../../../../room-members/services/room-member.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { ChatSaveWebSocketService, WebSocketStopReason } from '../../../services/websocket.service';
import { ChatMessage, ChatSender } from '../../models/chat.model';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { PanelService } from '../panel/panel.service';
import { DifferentKeyParticipant, ParticipantService } from '../participant/participant.service';
import { ChatService, MAX_FORWARDED_CHAT_MESSAGES } from './chat.service';

const MEETING_START = new Date(2026, 10, 30, 16, 30).getTime();
const roomMetadata = (
	persist: boolean,
	history?: MeetChatHistory,
	{ transport, e2ee = false }: { transport?: MeetChatSaveTransport; e2ee?: boolean } = {}
) =>
	JSON.stringify({
		createdBy: 'openvidu-meet',
		startDate: MEETING_START,
		chatSaveTransport: transport,
		roomOptions: { config: { chat: { enabled: true, persist, history }, e2ee: { enabled: e2ee } } }
	});
const SAVES = roomMetadata(true);
const SAVES_OVER_WEBSOCKET = roomMetadata(true, undefined, { transport: MeetChatSaveTransport.WEBSOCKET });
const SAVES_OVER_PARTICIPANT = roomMetadata(true, undefined, { transport: MeetChatSaveTransport.PARTICIPANT });
const ENCRYPTED_OVER_WEBSOCKET = roomMetadata(true, undefined, {
	transport: MeetChatSaveTransport.WEBSOCKET,
	e2ee: true
});
const SAVES_NO_HISTORY = roomMetadata(true, MeetChatHistory.NONE);
const SAVES_ALL_MEETINGS = roomMetadata(true, MeetChatHistory.ALL_MEETINGS);
const DOES_NOT_SAVE = roomMetadata(false);
const SAVER = 'meet.chatStore';

const alice: ChatSender = { identity: 'alice', name: 'Alice', isAnonymous: false };
const dave: ChatSender = { identity: 'dave-1', name: 'Dave', isAnonymous: true };

/** The connection that has the messages saved, as the server and the network leave it. */
class FakeSaveSocket {
	readonly stopReason = signal<WebSocketStopReason | undefined>(undefined);
	readonly failedAttempts = signal(0);
	readonly isAwaitingAnswer = signal(false);
	readonly sent: { type: string; data: unknown }[] = [];
	readonly connect = jasmine.createSpy('connect').and.callFake(() => this.stopReason.set(undefined));
	readonly disconnect = jasmine.createSpy('disconnect').and.callFake(() => {
		this.isOpen = false;
		this.isAwaitingAnswer.set(false);
	});
	readonly reopen = jasmine.createSpy('reopen').and.callFake(() => {
		this.isOpen = false;
		this.isAwaitingAnswer.set(false);
	});
	readonly answered = jasmine.createSpy('answered');
	isOpen = false;
	private readonly ready = new Subject<void>();
	private readonly saved = new Subject<MeetChatSaveConfirmation>();

	messages$(type: string) {
		return type === 'chat.ready' ? this.ready : this.saved;
	}

	isConnected(): boolean {
		return this.isOpen;
	}

	send(type: string, data?: unknown): boolean {
		if (this.isOpen) this.sent.push({ type, data });

		return this.isOpen;
	}

	endpoint(): string {
		return 'ws://meet.test/meet/internal-api/v1/ws';
	}

	serverAccepts(): void {
		this.stopReason.set(undefined);
		this.isAwaitingAnswer.set(false);
		this.isOpen = true;
		this.ready.next();
	}

	serverConfirms(messageId: string): void {
		this.saved.next({ messageId });
	}

	serverClosesAsForbidden(): void {
		this.isOpen = false;
		this.stopReason.set('forbidden');
	}
}

describe('ChatService', () => {
	const NOTICE_ID = 7;

	const settle = async () => {
		for (let i = 0; i < 20; i++) await Promise.resolve();
	};

	const texts = () => service.chatMessages().map(({ message }) => message);

	let service: ChatService;
	let notificationService: jasmine.SpyObj<NotificationService>;
	let sendText: jasmine.Spy;
	let getRequest: jasmine.Spy;
	let remoteParticipants: { identity: string; canReadChat: boolean }[];
	const differentKey = signal<DifferentKeyParticipant[]>([]);
	let stored: MeetChatHistoryMessage[];
	let metadata: string;
	let meetingSid: string;
	let storage: Map<string, unknown>;
	let myIdentity: string;
	let panelOpened: boolean;
	const chatPanelButton = signal(true);
	const chatInput = signal(true);
	const sessionActive = signal(true);
	const meetingConnected = signal(true);
	const roomMemberToken = signal<string | undefined>('token-1');
	let saveSocket: FakeSaveSocket;
	let refreshToken: jasmine.Spy;
	let updateTokenInMeeting: jasmine.Spy;

	const saved = (
		text: string,
		sender: ChatSender,
		messageId = text,
		meeting: Partial<MeetChatHistoryMessage> = {}
	): MeetChatHistoryMessage => ({
		messageId,
		roomId: 'room1',
		meetingId: meetingSid,
		channel: 'all',
		sendDate: 0,
		meetingStartDate: 0,
		text,
		participant: {
			identity: sender.identity,
			name: sender.name,
			type: sender.isAnonymous ? MeetParticipantType.ANONYMOUS : MeetParticipantType.USER
		},
		...meeting
	});
	const store = (...messages: MeetChatHistoryMessage[]) => stored.push(...messages);
	const systemMessage = (text: string, messageId = text): MeetChatMessage => ({
		messageId,
		roomId: 'room1',
		meetingId: meetingSid,
		channel: 'all',
		sendDate: 0,
		meetingStartDate: 0,
		text,
		participant: { type: 'system' }
	});

	function configure() {
		chatPanelButton.set(true);
		chatInput.set(true);
		sessionActive.set(true);
		meetingConnected.set(true);
		roomMemberToken.set('token-1');
		saveSocket = new FakeSaveSocket();
		refreshToken = jasmine.createSpy('refreshToken').and.callFake(async () => {
			roomMemberToken.set('token-2');
			return 'token-2';
		});
		updateTokenInMeeting = jasmine.createSpy('updateTokenInMeeting');
		notificationService = jasmine.createSpyObj<NotificationService>('NotificationService', [
			'showNotification',
			'dismissNotification'
		]);
		notificationService.showNotification.and.returnValue(NOTICE_ID);
		sendText = jasmine.createSpy('sendText').and.resolveTo();
		remoteParticipants = [];
		differentKey.set([]);
		stored = [];
		meetingSid = 'RM_1';
		myIdentity = 'me';
		panelOpened = false;
		storage = new Map();

		// A history that pages like the server's: newest first, the next page named by a token.
		getRequest = jasmine.createSpy('getRequest').and.callFake(async (path: string) => {
			const offset = Number(new URLSearchParams(path.split('?')[1]).get('nextPageToken') ?? 0);
			const newestFirst = [...stored].reverse();
			const isTruncated = offset + 20 < newestFirst.length;

			return {
				items: newestFirst.slice(offset, offset + 20),
				pagination: { isTruncated, nextPageToken: isTruncated ? String(offset + 20) : undefined, maxItems: 20 }
			};
		});

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: NotificationService, useValue: notificationService },
				{ provide: PanelService, useValue: { isChatPanelOpened: () => panelOpened } },
				{
					provide: MeetingUiConfigService,
					useValue: { chatPanelButtonSignal: chatPanelButton, chatInputEnabledSignal: chatInput }
				},
				{
					provide: ParticipantService,
					useValue: {
						remoteParticipants: () => remoteParticipants,
						differentKeyParticipants: differentKey,
						sendText,
						getMyName: () => 'Me',
						getMyIdentity: () => myIdentity
					}
				},
				{
					provide: MeetingLiveKitService,
					useValue: {
						connectionState: signal('connected'),
						isSessionActive: sessionActive,
						isConnected: meetingConnected,
						isInitialized: () => true,
						getRoom: () => ({ metadata, getSid: () => Promise.resolve(meetingSid) })
					}
				},
				{ provide: MeetingContextService, useValue: { roomId: () => 'room1' } },
				{ provide: HttpService, useValue: { getRequest } },
				{ provide: ChatSaveWebSocketService, useValue: saveSocket },
				{
					provide: RoomMemberContextService,
					useValue: { roomMemberToken, refreshToken, updateTokenInMeeting }
				},
				{
					provide: BrowserStorageService,
					useValue: {
						get: (key: string) => storage.get(key) ?? null,
						set: (key: string, value: unknown) => storage.set(key, value)
					}
				},
				{ provide: AssetsService, useValue: { chatMessageSound: '' } }
			]
		});
	}

	function start(roomMetadataOfTheMeeting: string) {
		metadata = roomMetadataOfTheMeeting;
		service = TestBed.inject(ChatService);
		TestBed.tick();
	}

	afterEach(() => jasmine.clock().uninstall());

	describe('in a meeting that does not save its chat', () => {
		beforeEach(() => {
			configure();
			start(DOES_NOT_SAVE);
		});

		it('forgets the messages and the new-message notice of the meeting it clears', () => {
			service.addRemoteMessage('hello', alice);
			expect(service.chatMessages()).toEqual([
				{
					isLocal: false,
					participantName: 'Alice',
					message: 'hello',
					sentAt: jasmine.any(Number),
					messageId: undefined,
					identity: 'alice',
					anonymous: false
				}
			]);

			service.clear();

			expect(service.chatMessages()).toEqual([]);
			expect(service.newMessageCount()).toBe(0);
			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(NOTICE_ID);
		});

		it('sends a message as a text stream to the participants holding chatRead only', async () => {
			remoteParticipants = [
				{ identity: 'reader', canReadChat: true },
				{ identity: 'non-reader', canReadChat: false }
			];

			await service.sendMessage('hello  there');

			expect(sendText).toHaveBeenCalledOnceWith('hello there', {
				topic: 'chat',
				destinationIdentities: ['reader'],
				attributes: { 'meet.messageId': service.chatMessages()[0].messageId! }
			});
			expect(texts()).toEqual(['hello there']);
			expect(service.chatMessages()[0].isLocal).toBeTrue();
		});

		it('stamps a message from another participant with its arrival time and an own message with its send time', async () => {
			const now = spyOn(Date, 'now');

			now.and.returnValue(1_000);
			service.addRemoteMessage('hello', alice);
			now.and.returnValue(2_000);
			await service.sendMessage('mine');

			expect(service.chatMessages().map(({ sentAt }) => sentAt)).toEqual([1_000, 2_000]);
		});

		['', ' ', '     '].forEach((blank) => {
			it(`does not send a message of ${blank.length} space(s)`, async () => {
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];

				await service.sendMessage(blank);

				expect(sendText).not.toHaveBeenCalled();
				expect(service.chatMessages()).toEqual([]);
			});
		});

		it('sends nothing when no participant holds chatRead, and still shows the own message', async () => {
			remoteParticipants = [{ identity: 'non-reader', canReadChat: false }];

			await service.sendMessage('hello');

			expect(sendText).not.toHaveBeenCalled();
			expect(texts()).toEqual(['hello']);
		});

		it('announces the first message after a clear as new', () => {
			service.addRemoteMessage('hello', alice);
			service.clear();

			service.addRemoteMessage('hi again', { identity: 'bob', name: 'Bob', isAnonymous: false });

			expect(texts()).toEqual(['hi again']);
			expect(notificationService.showNotification).toHaveBeenCalledTimes(2);
			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(NOTICE_ID);
		});

		it('marks the messages of an anonymous participant', () => {
			service.addRemoteMessage('hi', dave);

			expect(service.chatMessages()[0].anonymous).toBeTrue();
		});

		it('forwards nothing to a participant who starts reading the chat', async () => {
			await service.forwardUnconfirmedTo('carol');

			expect(sendText).not.toHaveBeenCalled();
		});

		it('loads no history, never sends to the server and keeps nothing to send again, yet gives each message an id', async () => {
			jasmine.clock().install();
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
			await settle();
			await service.sendMessage('hello');
			await service.sendMessage('again');
			jasmine.clock().tick(20_000);

			expect(getRequest).not.toHaveBeenCalled();
			expect(sendText).toHaveBeenCalledTimes(2);
			expect(sendText.calls.allArgs().map(([, options]) => options.destinationIdentities)).toEqual([
				['reader'],
				['reader']
			]);
			const [first, second] = service.chatMessages().map(({ messageId }) => messageId);
			expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
			expect(second).not.toBe(first);
			expect(storage.size).toBe(0);
		});

		describe('different-key notices', () => {
			const notices = () => service.chatMessages().filter(({ notice }) => notice);

			const joinWithOtherKey = (identity: string, presentAtJoin = false) => {
				differentKey.update((joined) => [...joined, { identity, presentAtJoin }]);
				TestBed.tick();
			};

			it('adds one notice, with its time, after the messages shown when a participant joins with another key', () => {
				const now = spyOn(Date, 'now');

				now.and.returnValue(1_000);
				service.addRemoteMessage('hello', alice);
				now.and.returnValue(2_000);
				joinWithOtherKey('eve');
				now.and.returnValue(3_000);
				service.addRemoteMessage('hi', alice);

				expect(service.chatMessages().map(({ message, notice }) => notice ?? message)).toEqual([
					'hello',
					'different-key',
					'hi'
				]);
				expect(notices()[0].sentAt).toBe(2_000);
				expect(notices()[0].participantName).toBe('');
			});

			it('raises no new-message notice, sound or unread count', () => {
				joinWithOtherKey('eve');

				expect(notices().length).toBe(1);
				expect(service.newMessageCount()).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});

			it('adds a notice for each participant who joins with another key, at each join', () => {
				joinWithOtherKey('eve');
				service.addRemoteMessage('between', alice);
				joinWithOtherKey('mallory');

				expect(service.chatMessages().map(({ message, notice }) => notice ?? message)).toEqual([
					'different-key',
					'between',
					'different-key'
				]);
			});

			it('adds a single notice for the participants who were already there when the local participant joined', () => {
				joinWithOtherKey('eve', true);
				joinWithOtherKey('mallory', true);

				expect(notices().length).toBe(1);
			});

			it('adds no second notice when the same participant is seen again', () => {
				joinWithOtherKey('eve');
				differentKey.set([{ identity: 'eve', presentAtJoin: false }]);
				TestBed.tick();

				expect(notices().length).toBe(1);
			});

			it('forgets the notices of the meeting it clears, and adds them again in the next one', () => {
				joinWithOtherKey('eve');

				service.clear();
				differentKey.set([]);
				TestBed.tick();
				joinWithOtherKey('eve');

				expect(notices().length).toBe(1);
			});
		});

		it('keeps a message that arrives before the chat appears and shows it quietly once it does', () => {
			chatPanelButton.set(false);
			TestBed.tick();

			service.addRemoteMessage('early', alice);
			service.addRemoteMessage('forwarded early', alice, { 'meet.forwarded': 'true', 'meet.messageId': 'f1' });

			expect(service.chatMessages()).toEqual([]);

			chatPanelButton.set(true);
			TestBed.tick();

			expect(texts()).toEqual(['early', 'forwarded early']);
			expect(service.newMessageCount()).toBe(0);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
		});

		it('counts a message that arrives live as new', () => {
			service.addRemoteMessage('hello', alice);

			expect(service.newMessageCount()).toBe(1);
		});

		it('loads nothing when chatRead is revoked and granted again', async () => {
			service.addRemoteMessage('hello', alice);
			chatPanelButton.set(false);
			TestBed.tick();

			chatPanelButton.set(true);
			TestBed.tick();
			await settle();

			expect(getRequest).not.toHaveBeenCalled();
			expect(texts()).toEqual(['hello']);
		});
	});

	describe('in a meeting that saves its chat', () => {
		beforeEach(() => {
			jasmine.clock().install();
			configure();
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
		});

		const sentTo = (call: number) => sendText.calls.argsFor(call)[1].destinationIdentities;
		const idOf = (call: number): string => sendText.calls.argsFor(call)[1].attributes['meet.messageId'];

		describe('sending', () => {
			beforeEach(() => start(SAVES));

			it('sends the message to the readers and the server, with an id', async () => {
				await service.sendMessage('hello');

				expect(sendText).toHaveBeenCalledOnceWith('hello', {
					topic: 'chat',
					destinationIdentities: ['reader', SAVER],
					attributes: { 'meet.messageId': idOf(0) }
				});
				expect(idOf(0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
			});

			it('sends the message to the server even when nobody reads the chat', async () => {
				remoteParticipants = [];

				await service.sendMessage('hello');

				expect(sentTo(0)).toEqual([SAVER]);
			});

			it('sends a message live without the server while an earlier one is unconfirmed, and keeps it in order', async () => {
				await service.sendMessage('one');
				await service.sendMessage('two');

				expect(sentTo(1)).toEqual(['reader']);
				expect(idOf(1)).not.toBe(idOf(0));
				expect(texts()).toEqual(['one', 'two']);
			});

			it('only buffers a message sent while one is unconfirmed and nobody reads the chat', async () => {
				remoteParticipants = [];
				await service.sendMessage('one');

				await service.sendMessage('two');

				expect(sendText).toHaveBeenCalledTimes(1);
				expect(texts()).toEqual(['one', 'two']);
			});

			it('neither shows nor buffers a message whose first send throws', async () => {
				sendText.and.rejectWith(new Error('connection lost'));

				await expectAsync(service.sendMessage('lost')).toBeRejected();
				jasmine.clock().tick(60_000);
				await settle();

				expect(service.chatMessages()).toEqual([]);
				expect(sendText).toHaveBeenCalledTimes(1);
			});

			it('sends only the first of two messages sent in quick succession to the server, the second once the first is confirmed', async () => {
				const first = service.sendMessage('one');
				const second = service.sendMessage('two');
				await Promise.all([first, second]);

				expect(sendText).toHaveBeenCalledTimes(2);
				expect(sentTo(0)).toEqual(['reader', SAVER]);
				expect(sentTo(1)).toEqual(['reader']);
				expect(texts()).toEqual(['one', 'two']);

				service.confirmSaved(idOf(0));
				await settle();

				expect(sendText).toHaveBeenCalledTimes(3);
				expect(sendText.calls.mostRecent().args[0]).toBe('two');
				expect(sentTo(2)).toEqual([SAVER]);
				expect(idOf(2)).toBe(idOf(1));
			});

			it('sends the second of two messages sent in quick succession to the server when the first one throws', async () => {
				sendText.and.rejectWith(new Error('connection lost'));
				const first = service.sendMessage('lost');
				sendText.and.resolveTo();
				const second = service.sendMessage('two');
				await expectAsync(first).toBeRejected();
				await second;
				await settle();

				expect(texts()).toEqual(['two']);
				expect(sendText).toHaveBeenCalledTimes(3);
				expect(sendText.calls.mostRecent().args[0]).toBe('two');
				expect(sentTo(2)).toEqual([SAVER]);

				service.confirmSaved(idOf(2));
				jasmine.clock().tick(60_000);
				await settle();

				expect(sendText).toHaveBeenCalledTimes(3);
			});

			it('shows the message and raises no error while the server never confirms it', async () => {
				await service.sendMessage('hello');
				jasmine.clock().tick(20_000);
				await settle();

				expect(texts()).toEqual(['hello']);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});
		});

		describe('resending', () => {
			beforeEach(() => start(SAVES));

			it('sends the unconfirmed message again to the server only, every 5 seconds', async () => {
				await service.sendMessage('hello');
				sendText.calls.reset();

				jasmine.clock().tick(4_999);
				expect(sendText).not.toHaveBeenCalled();

				jasmine.clock().tick(1);
				await settle();
				jasmine.clock().tick(5_000);
				await settle();

				expect(sendText).toHaveBeenCalledTimes(2);
				expect(sentTo(0)).toEqual([SAVER]);
				expect(sentTo(1)).toEqual([SAVER]);
			});

			it('sends one message at a time, the oldest, and the next as soon as the previous is confirmed', async () => {
				await service.sendMessage('one');
				await service.sendMessage('two');
				await service.sendMessage('three');
				const [one, two, three] = [0, 1, 2].map(idOf);
				sendText.calls.reset();

				jasmine.clock().tick(5_000);
				await settle();
				expect(sendText).toHaveBeenCalledOnceWith(
					'one',
					jasmine.objectContaining({ destinationIdentities: [SAVER] })
				);

				service.confirmSaved(one);
				await settle();
				expect(sendText.calls.mostRecent().args[0]).toBe('two');
				expect(sendText.calls.mostRecent().args[1].attributes['meet.messageId']).toBe(two);

				service.confirmSaved(two);
				await settle();
				expect(sendText.calls.mostRecent().args[0]).toBe('three');
				expect(sendText.calls.mostRecent().args[1].attributes['meet.messageId']).toBe(three);
			});

			it('stops sending once every message is confirmed', async () => {
				await service.sendMessage('hello');
				service.confirmSaved(idOf(0));
				sendText.calls.reset();

				jasmine.clock().tick(60_000);
				await settle();

				expect(sendText).not.toHaveBeenCalled();
			});

			it('keeps trying when a resend fails', async () => {
				await service.sendMessage('hello');
				sendText.and.rejectWith(new Error('connection lost'));

				jasmine.clock().tick(5_000);
				await settle();
				jasmine.clock().tick(5_000);
				await settle();

				expect(sendText).toHaveBeenCalledTimes(3);
			});

			it('forgets the unconfirmed messages when the participant leaves', async () => {
				await service.sendMessage('hello');
				sendText.calls.reset();

				service.clear();
				jasmine.clock().tick(60_000);
				await settle();

				expect(sendText).not.toHaveBeenCalled();
			});

			it('forgets the unconfirmed messages when the participant loses chatWrite', async () => {
				await service.sendMessage('hello');
				sendText.calls.reset();

				chatInput.set(false);
				TestBed.tick();
				jasmine.clock().tick(60_000);
				await settle();

				expect(sendText).not.toHaveBeenCalled();
			});

			it('forgets the unconfirmed messages when the participant loses chatRead', async () => {
				await service.sendMessage('hello');
				sendText.calls.reset();

				chatPanelButton.set(false);
				TestBed.tick();
				jasmine.clock().tick(60_000);
				await settle();

				expect(sendText).not.toHaveBeenCalled();
			});
		});

		describe('messages still being saved reaching those who start reading', () => {
			beforeEach(() => start(SAVES));

			const forwardedTo = (identity: string) =>
				sendText.calls
					.all()
					.filter(({ args }) => args[1].destinationIdentities[0] === identity)
					.map(({ args }) => args[0]);

			it('forwards the unconfirmed messages, in order, to that participant only, marked as forwarded', async () => {
				await service.sendMessage('pending');
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('carol');

				expect(sendText).toHaveBeenCalledOnceWith('pending', {
					topic: 'chat',
					destinationIdentities: ['carol'],
					attributes: { 'meet.messageId': jasmine.any(String), 'meet.forwarded': 'true' }
				});
			});

			it('forwards the 20 newest messages of more than 20 being saved, in order', async () => {
				for (let i = 1; i <= 25; i++) await service.sendMessage(`message-${i}`);

				sendText.calls.reset();

				await service.forwardUnconfirmedTo('carol');

				expect(forwardedTo('carol')).toEqual(
					Array.from({ length: MAX_FORWARDED_CHAT_MESSAGES }, (_, i) => `message-${i + 6}`)
				);
			});

			it('forwards them again to an identity that comes back', async () => {
				await service.sendMessage('pending');
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('bob');
				await service.forwardUnconfirmedTo('bob');

				expect(forwardedTo('bob')).toEqual(['pending', 'pending']);
			});

			it('forwards nothing once the messages are confirmed', async () => {
				await service.sendMessage('pending');
				service.confirmSaved(idOf(0));
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('carol');

				expect(sendText).not.toHaveBeenCalled();
			});

			it('shows a forwarded message quietly, and once when the history loads it too', async () => {
				service.addRemoteMessage('pending', alice, { 'meet.messageId': 'p1', 'meet.forwarded': 'true' });

				expect(texts()).toEqual(['pending']);
				expect(service.newMessageCount()).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();

				store(saved('pending', alice, 'p1'));
				chatPanelButton.set(false);
				TestBed.tick();
				chatPanelButton.set(true);
				TestBed.tick();
				await settle();

				expect(texts()).toEqual(['pending']);
			});

			it('shows a forwarded message and a live one received before the chat appears, once it appears', async () => {
				chatPanelButton.set(false);
				TestBed.tick();

				service.addRemoteMessage('forwarded', alice, { 'meet.messageId': 'p1', 'meet.forwarded': 'true' });
				service.addRemoteMessage('live', alice, { 'meet.messageId': 'p2' });
				expect(texts()).toEqual([]);

				chatPanelButton.set(true);
				TestBed.tick();
				await settle();

				expect(texts()).toEqual(['forwarded', 'live']);
				expect(service.newMessageCount()).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});
		});

		describe('loading the history', () => {
			it('loads the last 20 messages on joining, oldest first, with no notice and no unread count', async () => {
				for (let i = 1; i <= 30; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();

				expect(texts()).toEqual(Array.from({ length: 20 }, (_, i) => `message-${i + 11}`));
				expect(service.newMessageCount()).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(getRequest).toHaveBeenCalledOnceWith(
					'internal-api/v1/meetings/room1/chat/messages?maxItems=20',
					{ 'x-ov-skip-auth-recovery': 'true' }
				);
			});

			it('says a page is loading from the request of the first one until it is shown or fails', async () => {
				let answer!: (page: unknown) => void;
				getRequest.and.returnValue(new Promise((resolve) => (answer = resolve)));

				start(SAVES);
				expect(service.loadingHistory()).toBeTrue();

				answer({ items: [], pagination: { isTruncated: false, maxItems: 20 } });
				await settle();
				expect(service.loadingHistory()).toBeFalse();
			});

			it('stops saying a page is loading when it fails', async () => {
				getRequest.and.rejectWith(new HttpErrorResponse({ status: 500 }));

				start(SAVES);
				expect(service.loadingHistory()).toBeTrue();

				await settle();
				expect(service.loadingHistory()).toBeFalse();
			});

			it('stops saying a page of earlier messages is loading when it cannot be loaded', async () => {
				for (let i = 1; i <= 30; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();
				getRequest.and.rejectWith(new HttpErrorResponse({ status: 500 }));

				const loading = service.loadEarlier();
				expect(service.loadingHistory()).toBeTrue();

				await loading;
				expect(service.loadingHistory()).toBeFalse();
				expect(texts().length).toBe(20);
			});

			it('says a page of earlier messages is loading until it is shown', async () => {
				for (let i = 1; i <= 30; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();

				const loading = service.loadEarlier();
				expect(service.loadingHistory()).toBeTrue();

				await loading;
				expect(service.loadingHistory()).toBeFalse();
			});

			it('loads earlier messages above the ones shown, 20 at a time, until the history ends', async () => {
				for (let i = 1; i <= 50; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();
				expect(service.hasEarlierMessages()).toBeTrue();

				await service.loadEarlier();
				expect(texts()[0]).toBe('message-11');
				expect(texts().length).toBe(40);
				expect(service.hasEarlierMessages()).toBeTrue();

				await service.loadEarlier();
				expect(texts()).toEqual(Array.from({ length: 50 }, (_, i) => `message-${i + 1}`));
				expect(service.hasEarlierMessages()).toBeFalse();
				expect(getRequest.calls.mostRecent().args[0]).toContain('nextPageToken=40');
			});

			it('stamps a loaded message with the date the server stored it', async () => {
				store({ ...saved('old', alice), sendDate: 1_700_000_000_000 });
				start(SAVES);
				await settle();

				expect(service.chatMessages()[0].sentAt).toBe(1_700_000_000_000);
			});

			it('shows the loaded messages before a live one that arrived while loading, and once when both carry the same id', async () => {
				store(saved('old', alice), saved('both', alice, 'b1'));
				start(SAVES);
				service.addRemoteMessage('both', alice, { 'meet.messageId': 'b1' });
				service.addRemoteMessage('newest', alice, { 'meet.messageId': 'n1' });
				await settle();

				expect(texts()).toEqual(['old', 'both', 'newest']);
			});

			it('shows no error and keeps the live messages when the history cannot be loaded', async () => {
				getRequest.and.rejectWith(new HttpErrorResponse({ status: 401 }));
				start(SAVES);
				await settle();

				service.addRemoteMessage('hello', alice);

				expect(texts()).toEqual(['hello']);
				expect(getRequest.calls.mostRecent().args[1]).toEqual({ 'x-ov-skip-auth-recovery': 'true' });
			});

			it('discards a page answered after the participant left', async () => {
				store(saved('old', alice));
				start(SAVES);

				service.clear();
				await settle();

				expect(texts()).toEqual([]);
			});

			it('loads the history when the participant is granted chatRead, once its token allows it', async () => {
				chatPanelButton.set(false);
				store(saved('hello', alice));
				start(SAVES);
				await settle();
				expect(getRequest).not.toHaveBeenCalled();

				chatPanelButton.set(true);
				TestBed.tick();
				await settle();

				expect(texts()).toEqual(['hello']);
			});

			describe('after chatRead was revoked and granted again', () => {
				const revokeReading = async () => {
					chatPanelButton.set(false);
					TestBed.tick();
					await settle();
				};

				const grantReading = async () => {
					chatPanelButton.set(true);
					TestBed.tick();
					await settle();
				};

				beforeEach(async () => {
					store(saved('before-1', alice), saved('before-2', alice));
					start(SAVES);
					await settle();
				});

				it('shows the earlier messages, then the ones sent meanwhile, once and without notice', async () => {
					await revokeReading();
					const meanwhile = Array.from({ length: 25 }, (_, i) => `meanwhile-${i + 1}`);
					store(...meanwhile.map((text) => saved(text, alice)));

					await grantReading();

					expect(texts()).toEqual(['before-1', 'before-2', ...meanwhile]);
					expect(service.newMessageCount()).toBe(0);
					expect(notificationService.showNotification).not.toHaveBeenCalled();
				});

				it('puts the messages sent meanwhile before the ones received once the grant is back', async () => {
					await revokeReading();
					store(saved('meanwhile', alice), saved('newer', alice));
					chatPanelButton.set(true);
					TestBed.tick();
					service.addRemoteMessage('newer', alice, { 'meet.messageId': 'newer' });
					await settle();

					expect(texts()).toEqual(['before-1', 'before-2', 'meanwhile', 'newer']);
					expect(service.newMessageCount()).toBe(0);
				});

				it('keeps its place when the connection comes back while the participant cannot read', async () => {
					await revokeReading();
					store(saved('meanwhile', alice));

					service.connectionLost();
					await service.connectionRestored();
					await grantReading();

					expect(texts()).toEqual(['before-1', 'before-2', 'meanwhile']);
				});
			});

			it('shows a stored message of an anonymous participant labelled as such', async () => {
				store(saved('hello', dave));
				start(SAVES);
				await settle();

				expect(service.chatMessages()[0].anonymous).toBeTrue();
				expect(service.chatMessages()[0].participantName).toBe('Dave');
			});

			it('shows as the own the messages sent under the own identity', async () => {
				store(saved('mine', { identity: 'me', name: 'Me', isAnonymous: false }));
				start(SAVES);
				await settle();

				expect(service.chatMessages()[0].isLocal).toBeTrue();
			});

			it('recognizes the own messages of an anonymous participant after a reload, only by id and identity together', async () => {
				const previousIdentity: ChatSender = { identity: 'dave-old', name: 'Dave', isAnonymous: true };
				const other: ChatSender = { identity: 'mallory', name: 'Mallory', isAnonymous: true };

				myIdentity = 'dave-old';
				start(SAVES);
				await service.sendMessage('hello');
				const sentId = idOf(0);
				const storageOfThePage = storage;

				TestBed.resetTestingModule();
				configure();
				storage = storageOfThePage;
				store(saved('hello', previousIdentity, sentId), saved('copied id', other, sentId));
				myIdentity = 'dave-new';
				start(SAVES);
				await settle();

				expect(service.chatMessages().map(({ isLocal }) => isLocal)).toEqual([true, false]);
			});
		});

		it('does not recognize as the own a message sent in an earlier meeting of the room', async () => {
			storage.set('chatSent-room1', { meetingId: 'RM_0', sent: [['copied', 'dave-old']] });
			store(saved('hello', { identity: 'dave-old', name: 'Dave', isAnonymous: true }, 'copied'));
			start(SAVES);
			await settle();

			expect(service.chatMessages()[0].isLocal).toBeFalse();
		});

		describe('after the connection was lost', () => {
			const startShowing = async (...before: string[]) => {
				for (const text of before) store(saved(text, alice));

				start(SAVES);
				await settle();
			};

			it('puts the 25 missed messages between the ones before the drop and the one received after it', async () => {
				await startShowing('before-1', 'before-2');
				service.connectionLost();
				const missed = Array.from({ length: 25 }, (_, i) => `missed-${i + 1}`);
				store(...missed.map((text) => saved(text, alice)));
				store(saved('after', alice));
				service.addRemoteMessage('after', alice, { 'meet.messageId': 'after' });

				await service.connectionRestored();

				expect(texts()).toEqual(['before-1', 'before-2', ...missed, 'after']);
				expect(service.newMessageCount()).toBe(0);
			});

			it('does not stop at an own message that was unconfirmed when the connection was lost and stored after the missed ones', async () => {
				await startShowing('before-1', 'before-2');
				await service.sendMessage('mine');
				service.connectionLost();
				store(
					saved('missed-1', alice),
					saved('missed-2', alice),
					saved('mine', { identity: 'me', isAnonymous: false }, idOf(0))
				);

				await service.connectionRestored();

				expect(texts()).toEqual(['before-1', 'before-2', 'mine', 'missed-1', 'missed-2']);
			});

			it('loads only the first page when nothing was shown', async () => {
				await startShowing();
				service.connectionLost();

				for (let i = 1; i <= 50; i++) store(saved(`message-${i}`, alice));

				getRequest.calls.reset();

				await service.connectionRestored();

				expect(getRequest).toHaveBeenCalledTimes(1);
				expect(texts().length).toBe(20);
			});

			it('raises no notice for a message received while the connection was lost or until the history loads', async () => {
				await startShowing('before');
				service.connectionLost();

				service.addRemoteMessage('meanwhile', alice, { 'meet.messageId': 'm1' });
				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(service.newMessageCount()).toBe(0);

				await service.connectionRestored();
				service.addRemoteMessage('later', alice, { 'meet.messageId': 'm2' });

				expect(notificationService.showNotification).toHaveBeenCalledTimes(1);
				expect(service.newMessageCount()).toBe(1);
			});

			it('keeps the live messages when the history cannot be loaded, and raises notices again', async () => {
				await startShowing('before');
				service.connectionLost();
				getRequest.and.rejectWith(new Error('offline'));

				await service.connectionRestored();
				service.addRemoteMessage('later', alice, { 'meet.messageId': 'm2' });

				expect(texts()).toEqual(['before', 'later']);
				expect(notificationService.showNotification).toHaveBeenCalledTimes(1);
			});
		});
	});

	describe('in a meeting that saves its chat over the websocket transport', () => {
		const SKIP_AUTH_RECOVERY = { [HTTP_HEADERS.SKIP_AUTH_RECOVERY]: 'true' };

		beforeEach(() => {
			jasmine.clock().install();
			configure();
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
		});

		const sentToTheServer = () => saveSocket.sent.map(({ data }) => data);
		const streamedIds = () => sendText.calls.allArgs().map(([, options]) => options.attributes['meet.messageId']);

		describe('the saving connection', () => {
			const sendFirstMessage = async () => {
				await service.sendMessage('first');
				TestBed.tick();
			};

			const OPENED_WITH_TOKEN = (value: string) =>
				[{ name: 'roomMemberToken', value }, { openedBy: 'chat.ready' }] as const;

			it('stays closed for a participant who only reads, whatever arrives', () => {
				start(SAVES_OVER_WEBSOCKET);
				service.addRemoteMessage('hello', alice);
				TestBed.tick();

				expect(saveSocket.connect).not.toHaveBeenCalled();
			});

			it('opens with the room member token at the first message, asks to be told when the server accepts it, and sends the message when it does', async () => {
				start(SAVES_OVER_WEBSOCKET);

				await sendFirstMessage();

				expect(saveSocket.connect).toHaveBeenCalledOnceWith(...OPENED_WITH_TOKEN('token-1'));
				expect(saveSocket.sent).toEqual([]);

				saveSocket.serverAccepts();

				expect(sentToTheServer()).toEqual([{ messageId: streamedIds()[0], text: 'first' }]);
			});

			it('stays the same connection for the next messages', async () => {
				start(SAVES_OVER_WEBSOCKET);
				await sendFirstMessage();
				saveSocket.serverAccepts();
				saveSocket.disconnect.calls.reset();

				await service.sendMessage('second');
				TestBed.tick();

				expect(saveSocket.connect).toHaveBeenCalledTimes(1);
				expect(saveSocket.disconnect).not.toHaveBeenCalled();
			});

			it('stays closed in a meeting that does not save its chat, is encrypted or saves through the participant', async () => {
				for (const metadata of [
					roomMetadata(false, undefined, { transport: MeetChatSaveTransport.WEBSOCKET }),
					ENCRYPTED_OVER_WEBSOCKET,
					SAVES_OVER_PARTICIPANT,
					SAVES
				]) {
					TestBed.resetTestingModule();
					configure();
					start(metadata);

					await sendFirstMessage();

					expect(saveSocket.connect).not.toHaveBeenCalled();
				}
			});

			it('stays closed while the participant cannot send, and opens at their first message once they can', async () => {
				chatInput.set(false);
				start(SAVES_OVER_WEBSOCKET);
				expect(saveSocket.connect).not.toHaveBeenCalled();

				chatInput.set(true);
				TestBed.tick();
				expect(saveSocket.connect).not.toHaveBeenCalled();

				await sendFirstMessage();

				expect(saveSocket.connect).toHaveBeenCalledTimes(1);
			});

			it('closes when the participant loses chatWrite or chatRead, and when they leave the meeting', async () => {
				start(SAVES_OVER_WEBSOCKET);
				await sendFirstMessage();
				saveSocket.disconnect.calls.reset();

				chatInput.set(false);
				TestBed.tick();
				expect(saveSocket.disconnect).toHaveBeenCalledTimes(1);

				chatInput.set(true);
				TestBed.tick();
				await sendFirstMessage();
				saveSocket.disconnect.calls.reset();
				chatPanelButton.set(false);
				TestBed.tick();
				expect(saveSocket.disconnect).toHaveBeenCalledTimes(1);

				chatPanelButton.set(true);
				TestBed.tick();
				await sendFirstMessage();
				saveSocket.disconnect.calls.reset();
				service.clear();
				expect(saveSocket.disconnect).toHaveBeenCalled();
			});

			it('stays closed after chatWrite is given back until the participant sends again', async () => {
				start(SAVES_OVER_WEBSOCKET);
				await sendFirstMessage();
				chatInput.set(false);
				TestBed.tick();
				saveSocket.connect.calls.reset();

				chatInput.set(true);
				TestBed.tick();
				expect(saveSocket.connect).not.toHaveBeenCalled();

				await sendFirstMessage();

				expect(saveSocket.connect).toHaveBeenCalledOnceWith(...OPENED_WITH_TOKEN('token-1'));
			});

			it('stays closed in the next meeting until the participant sends there', async () => {
				start(SAVES_OVER_WEBSOCKET);
				await sendFirstMessage();
				service.clear();
				TestBed.tick();
				saveSocket.connect.calls.reset();

				meetingConnected.set(false);
				TestBed.tick();
				meetingConnected.set(true);
				TestBed.tick();

				expect(saveSocket.connect).not.toHaveBeenCalled();
			});

			it('opens another one with the new token when the token is renewed', async () => {
				start(SAVES_OVER_WEBSOCKET);
				await sendFirstMessage();

				roomMemberToken.set('token-3');
				TestBed.tick();

				expect(saveSocket.connect).toHaveBeenCalledTimes(2);
				expect(saveSocket.connect.calls.mostRecent().args[0]).toEqual({
					name: 'roomMemberToken',
					value: 'token-3'
				});
			});

			it('stays closed while the connection to the meeting is being restored, and opens with the current token when it is back', async () => {
				start(SAVES_OVER_WEBSOCKET);
				await sendFirstMessage();
				saveSocket.connect.calls.reset();

				meetingConnected.set(false);
				TestBed.tick();
				expect(saveSocket.disconnect).toHaveBeenCalled();

				saveSocket.serverClosesAsForbidden();
				roomMemberToken.set('token-3');
				TestBed.tick();
				expect(saveSocket.connect).not.toHaveBeenCalled();
				expect(refreshToken).not.toHaveBeenCalled();

				meetingConnected.set(true);
				TestBed.tick();

				expect(saveSocket.connect).toHaveBeenCalledOnceWith(...OPENED_WITH_TOKEN('token-3'));
				expect(refreshToken).not.toHaveBeenCalled();
			});
		});

		describe('a connection that does not answer', () => {
			beforeEach(async () => {
				start(SAVES_OVER_WEBSOCKET);
				await service.sendMessage('hello');
				TestBed.tick();
			});

			it('is opened again when the server has not announced it ready 5 seconds after the browser opened it', () => {
				saveSocket.isAwaitingAnswer.set(true);
				TestBed.tick();

				jasmine.clock().tick(4_999);
				expect(saveSocket.reopen).not.toHaveBeenCalled();

				jasmine.clock().tick(1);
				expect(saveSocket.reopen).toHaveBeenCalledTimes(1);
			});

			it('is left alone when the server announces it ready in time', () => {
				saveSocket.isAwaitingAnswer.set(true);
				TestBed.tick();

				jasmine.clock().tick(4_000);
				saveSocket.serverAccepts();
				TestBed.tick();
				jasmine.clock().tick(1_000);

				expect(saveSocket.reopen).not.toHaveBeenCalled();
			});

			it('is opened again when a message stays unconfirmed for 5 seconds on it, and the message is sent when it opens', async () => {
				saveSocket.serverAccepts();
				await settle();
				jasmine.clock().tick(4_999);
				expect(saveSocket.reopen).not.toHaveBeenCalled();

				jasmine.clock().tick(1);
				await settle();
				expect(saveSocket.reopen).toHaveBeenCalledTimes(1);
				expect(saveSocket.sent.length).toBe(1);

				saveSocket.serverAccepts();

				expect(sentToTheServer()).toEqual(Array(2).fill({ messageId: streamedIds()[0], text: 'hello' }));
			});

			it('is not opened again for a message that was confirmed', async () => {
				saveSocket.serverAccepts();
				saveSocket.serverConfirms(streamedIds()[0]);
				await settle();
				jasmine.clock().tick(60_000);

				expect(saveSocket.reopen).not.toHaveBeenCalled();
			});

			it('reports an answer on each confirmation, and on a ready with nothing unconfirmed only', async () => {
				saveSocket.serverAccepts();
				expect(saveSocket.answered).not.toHaveBeenCalled();

				saveSocket.serverConfirms(streamedIds()[0]);
				await settle();
				expect(saveSocket.answered).toHaveBeenCalledTimes(1);

				saveSocket.serverAccepts();
				expect(saveSocket.answered).toHaveBeenCalledTimes(2);
			});
		});

		describe('sending', () => {
			beforeEach(() => start(SAVES_OVER_WEBSOCKET));

			it('sends the text stream to the readers only, never to the hidden participant, and the copy on the saving connection', async () => {
				saveSocket.serverAccepts();

				await service.sendMessage('hello');

				expect(sendText).toHaveBeenCalledOnceWith('hello', {
					topic: 'chat',
					destinationIdentities: ['reader'],
					attributes: { 'meet.messageId': streamedIds()[0] }
				});
				expect(saveSocket.sent).toEqual([
					{ type: 'chat.save', data: { messageId: streamedIds()[0], text: 'hello' } }
				]);
			});

			it('sends no text stream when nobody reads the chat, and still the copy', async () => {
				remoteParticipants = [];
				saveSocket.serverAccepts();

				await service.sendMessage('hello');

				expect(sendText).not.toHaveBeenCalled();
				expect(sentToTheServer()).toEqual([{ messageId: jasmine.any(String), text: 'hello' }]);
				expect(texts()).toEqual(['hello']);
			});

			it('sends nothing to the server before the server accepts the connection, then the message at once', async () => {
				await service.sendMessage('hello');
				jasmine.clock().tick(4_000);
				expect(saveSocket.sent).toEqual([]);

				saveSocket.serverAccepts();

				expect(sentToTheServer()).toEqual([{ messageId: streamedIds()[0], text: 'hello' }]);
				expect(texts()).toEqual(['hello']);
			});

			it('stops sending a message once the server confirms it, so it is stored once', async () => {
				saveSocket.serverAccepts();
				await service.sendMessage('hello');

				saveSocket.serverConfirms(streamedIds()[0]);
				jasmine.clock().tick(60_000);
				await settle();

				expect(saveSocket.sent.length).toBe(1);
			});

			it('sends the copy again every 5 seconds while the server does not confirm it, on a connection opened again', async () => {
				saveSocket.serverAccepts();
				await service.sendMessage('hello');

				for (let attempt = 0; attempt < 2; attempt++) {
					jasmine.clock().tick(5_000);
					await settle();
					saveSocket.serverAccepts();
				}

				expect(saveSocket.reopen).toHaveBeenCalledTimes(2);
				expect(sentToTheServer()).toEqual(Array(3).fill({ messageId: streamedIds()[0], text: 'hello' }));
				expect(sendText).toHaveBeenCalledTimes(1);
			});

			it('sends one message at a time, in order, the next once the previous is confirmed', async () => {
				saveSocket.serverAccepts();
				await service.sendMessage('one');
				await service.sendMessage('two');
				await service.sendMessage('three');
				const [one, two, three] = streamedIds();
				expect(sentToTheServer()).toEqual([{ messageId: one, text: 'one' }]);

				saveSocket.serverConfirms(one);
				await settle();
				expect(sentToTheServer().at(-1)).toEqual({ messageId: two, text: 'two' });

				saveSocket.serverConfirms(two);
				await settle();
				expect(sentToTheServer().at(-1)).toEqual({ messageId: three, text: 'three' });
				expect(sendText.calls.allArgs().map(([, { destinationIdentities }]) => destinationIdentities)).toEqual([
					['reader'],
					['reader'],
					['reader']
				]);
			});

			it('sends the oldest unconfirmed message again when the connection is lost and opens again', async () => {
				saveSocket.serverAccepts();
				await service.sendMessage('one');
				await service.sendMessage('two');
				saveSocket.isOpen = false;
				jasmine.clock().tick(5_000);
				await settle();
				expect(saveSocket.sent.length).toBe(1);

				saveSocket.serverAccepts();

				expect(sentToTheServer()).toEqual([
					{ messageId: streamedIds()[0], text: 'one' },
					{ messageId: streamedIds()[0], text: 'one' }
				]);
			});

			it('forgets the unconfirmed messages when the participant leaves', async () => {
				saveSocket.serverAccepts();
				await service.sendMessage('hello');

				service.clear();
				saveSocket.serverAccepts();
				jasmine.clock().tick(60_000);
				await settle();

				expect(saveSocket.sent.length).toBe(1);
			});
		});

		describe('after the server closes the connection as forbidden', () => {
			beforeEach(async () => {
				start(SAVES_OVER_WEBSOCKET);
				await service.sendMessage('hello');
				TestBed.tick();
				saveSocket.serverAccepts();
			});

			it('renews the token once through refreshToken, never through updateTokenInMeeting, and opens another connection with it', async () => {
				saveSocket.connect.calls.reset();

				saveSocket.serverClosesAsForbidden();
				TestBed.tick();
				await settle();
				TestBed.tick();

				expect(refreshToken).toHaveBeenCalledOnceWith('room1', SKIP_AUTH_RECOVERY);
				expect(updateTokenInMeeting).not.toHaveBeenCalled();
				expect(saveSocket.connect).toHaveBeenCalledOnceWith(
					{ name: 'roomMemberToken', value: 'token-2' },
					{ openedBy: 'chat.ready' }
				);
			});

			it('does not renew it again while the new connection is forbidden too, but does once one has opened', async () => {
				saveSocket.serverClosesAsForbidden();
				TestBed.tick();
				await settle();
				TestBed.tick();
				saveSocket.serverClosesAsForbidden();
				TestBed.tick();
				await settle();
				TestBed.tick();
				expect(refreshToken).toHaveBeenCalledTimes(1);

				saveSocket.serverAccepts();
				saveSocket.serverClosesAsForbidden();
				TestBed.tick();
				await settle();

				expect(refreshToken).toHaveBeenCalledTimes(2);
			});

			it('keeps the participant in the meeting with the connection closed when the renewal is refused, and chatting goes on', async () => {
				refreshToken.and.rejectWith(new HttpErrorResponse({ status: 404 }));
				saveSocket.connect.calls.reset();

				saveSocket.serverClosesAsForbidden();
				TestBed.tick();
				await settle();
				TestBed.tick();

				expect(refreshToken).toHaveBeenCalledTimes(1);
				expect(updateTokenInMeeting).not.toHaveBeenCalled();
				expect(saveSocket.connect).not.toHaveBeenCalled();

				await service.sendMessage('still here');
				expect(texts()).toEqual(['hello', 'still here']);
			});

			it('does not renew the token when the participant can no longer send', async () => {
				chatInput.set(false);
				TestBed.tick();

				saveSocket.serverClosesAsForbidden();
				TestBed.tick();
				await settle();

				expect(refreshToken).not.toHaveBeenCalled();
			});
		});

		describe('after the server closes the connection of a participant who was kicked, with the real token service', () => {
			const base64Url = (value: string) => btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
			const joinToken = `${base64Url('{"alg":"HS256"}')}.${base64Url(
				JSON.stringify({ metadata: JSON.stringify({ roomId: 'room1' }) })
			)}.signature`;
			let redirectToErrorPage: jasmine.Spy;
			let requestJoinToken: jasmine.Spy;
			let logOut: jasmine.Spy;

			beforeEach(async () => {
				redirectToErrorPage = jasmine.createSpy('redirectToErrorPage').and.resolveTo(undefined);
				requestJoinToken = jasmine
					.createSpy('requestJoinToken')
					.and.callFake(() => Promise.reject(new HttpErrorResponse({ status: 401 })));
				logOut = jasmine.createSpy('logout');
				TestBed.configureTestingModule({
					providers: [
						RoomMemberContextService,
						{
							provide: RoomMemberService,
							useValue: {
								requestJoinToken,
								refreshRoomMemberToken: () => Promise.reject(new HttpErrorResponse({ status: 401 }))
							}
						},
						{ provide: NavigationService, useValue: { redirectToErrorPage } },
						{ provide: AuthService, useValue: { logout: logOut } },
						{ provide: MeetStorageService, useValue: {} }
					]
				});
				requestJoinToken.and.resolveTo({ token: joinToken });
				await TestBed.inject(RoomMemberContextService).generateToken('room1', { joinMeeting: true });
				requestJoinToken.calls.reset();
				requestJoinToken.and.callFake(() => Promise.reject(new HttpErrorResponse({ status: 401 })));
				start(SAVES_OVER_WEBSOCKET);
				await service.sendMessage('hello');
				TestBed.tick();
				saveSocket.serverAccepts();
				saveSocket.connect.calls.reset();
			});

			it('asks for the token again without the sign-in recovery, and neither logs out nor navigates when both are refused', async () => {
				saveSocket.serverClosesAsForbidden();
				TestBed.tick();
				await settle();
				TestBed.tick();

				expect(requestJoinToken).toHaveBeenCalledOnceWith(
					'room1',
					{ secret: undefined, joinMeeting: true },
					SKIP_AUTH_RECOVERY
				);
				expect(redirectToErrorPage).not.toHaveBeenCalled();
				expect(logOut).not.toHaveBeenCalled();
				expect(saveSocket.connect).not.toHaveBeenCalled();
			});
		});

		describe('when the connection cannot be opened', () => {
			beforeEach(() => {
				start(SAVES_OVER_WEBSOCKET);
				spyOn(console, 'warn');
			});

			it('shows the message at once to the others, with no error to the sender, and keeps it to be stored', async () => {
				await service.sendMessage('hello');
				jasmine.clock().tick(20_000);
				await settle();

				expect(sendText).toHaveBeenCalledTimes(1);
				expect(texts()).toEqual(['hello']);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(saveSocket.sent).toEqual([]);

				saveSocket.serverAccepts();

				expect(sentToTheServer()).toEqual([{ messageId: streamedIds()[0], text: 'hello' }]);
			});

			it('warns once per meeting in the console, naming the address, after three failed attempts in a row', () => {
				saveSocket.failedAttempts.set(2);
				TestBed.tick();
				expect(console.warn).not.toHaveBeenCalled();

				saveSocket.failedAttempts.set(3);
				TestBed.tick();
				saveSocket.failedAttempts.set(4);
				TestBed.tick();

				expect(console.warn).toHaveBeenCalledTimes(1);
				expect((console.warn as jasmine.Spy).calls.mostRecent().args[0]).toContain(
					'ws://meet.test/meet/internal-api/v1/ws'
				);

				service.clear();
				saveSocket.failedAttempts.set(0);
				TestBed.tick();
				saveSocket.failedAttempts.set(3);
				TestBed.tick();

				expect(console.warn).toHaveBeenCalledTimes(2);
			});
		});
	});

	describe('in a meeting that saves its chat with no earlier messages', () => {
		beforeEach(() => {
			jasmine.clock().install();
			configure();
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
		});

		it('loads no history on joining or reloading, and shows no stored message, the own ones included', async () => {
			storage.set('chatSent-room1', { meetingId: 'RM_1', sent: [['mine', 'me']] });
			store(saved('hello', alice), saved('mine', { identity: 'me', name: 'Me', isAnonymous: false }));

			start(SAVES_NO_HISTORY);
			await settle();

			expect(getRequest).not.toHaveBeenCalled();
			expect(texts()).toEqual([]);
			expect(service.hasEarlierMessages()).toBeFalse();
		});

		it('loads no history when chatRead is revoked and granted again', async () => {
			start(SAVES_NO_HISTORY);
			chatPanelButton.set(false);
			TestBed.tick();

			chatPanelButton.set(true);
			TestBed.tick();
			await settle();

			expect(getRequest).not.toHaveBeenCalled();
		});

		it('still sends each message to the saver, with an id, until it is confirmed, and still saves', async () => {
			start(SAVES_NO_HISTORY);

			await service.sendMessage('hello');
			const [, { destinationIdentities, attributes }] = sendText.calls.argsFor(0);
			sendText.calls.reset();
			jasmine.clock().tick(5_000);
			await settle();

			expect(service.savesChat()).toBeTrue();
			expect(destinationIdentities).toEqual(['reader', SAVER]);
			expect(attributes['meet.messageId']).toEqual(jasmine.any(String));
			expect(sendText).toHaveBeenCalledOnceWith('hello', {
				topic: 'chat',
				destinationIdentities: [SAVER],
				attributes
			});
		});

		it('forwards no unconfirmed message to a participant who starts reading the chat', async () => {
			start(SAVES_NO_HISTORY);
			await service.sendMessage('pending');
			sendText.calls.reset();

			await service.forwardUnconfirmedTo('carol');

			expect(sendText).not.toHaveBeenCalled();
		});

		it('notifies a message received after a reconnection, once, loading nothing', async () => {
			start(SAVES_NO_HISTORY);
			service.connectionLost();

			service.addRemoteMessage('missed you', alice, { 'meet.messageId': 'm1' });
			await service.connectionRestored();

			expect(getRequest).not.toHaveBeenCalled();
			expect(texts()).toEqual(['missed you']);
			expect(service.newMessageCount()).toBe(1);
			expect(notificationService.showNotification).toHaveBeenCalledTimes(1);
		});
	});

	describe('in a meeting that saves its chat with earlier meetings', () => {
		const EARLIER_START = new Date(2026, 10, 11, 10, 0).getTime();
		const earlier = { meetingId: 'RM_0', meetingStartDate: EARLIER_START };

		beforeEach(() => {
			jasmine.clock().install();
			configure();
		});

		it('tells the messages of an earlier meeting by the meeting, and not the ones of the current meeting', async () => {
			store(saved('old', alice, 'old', earlier), saved('new', alice));

			start(SAVES_ALL_MEETINGS);
			await settle();

			expect(service.chatMessages().map(({ message, meeting }) => [message, meeting])).toEqual([
				['old', { id: 'RM_0', startDate: EARLIER_START }],
				['new', undefined]
			]);
			expect(service.meetingStartDate()).toBe(MEETING_START);
		});

		it('loads earlier pages across the meetings until the first saved message', async () => {
			for (let i = 1; i <= 15; i++) store(saved(`old-${i}`, alice, `old-${i}`, earlier));

			for (let i = 1; i <= 10; i++) store(saved(`new-${i}`, alice));

			start(SAVES_ALL_MEETINGS);
			await settle();

			expect(texts().length).toBe(20);
			expect(service.hasEarlierMessages()).toBeTrue();

			await service.loadEarlier();

			expect(texts()).toEqual([
				...Array.from({ length: 15 }, (_, i) => `old-${i + 1}`),
				...Array.from({ length: 10 }, (_, i) => `new-${i + 1}`)
			]);
			expect(service.hasEarlierMessages()).toBeFalse();
		});

		it('shows as the own the messages a member sent in an earlier meeting', async () => {
			store(saved('hello', { identity: 'me', name: 'Me', isAnonymous: false }, 'hello', earlier));

			start(SAVES_ALL_MEETINGS);
			await settle();

			expect(service.chatMessages()[0].isLocal).toBeTrue();
		});

		it("shows the messages an anonymous participant sent in an earlier meeting as another participant's", async () => {
			store(saved('hello', dave, 'hello', earlier));

			start(SAVES_ALL_MEETINGS);
			await settle();

			expect(service.chatMessages()[0]).toEqual(jasmine.objectContaining({ isLocal: false, anonymous: true }));
		});

		it('marks the messages of a sender who no longer has access to the room, in any history', async () => {
			const diego: ChatSender = { identity: 'diego', name: 'Diego', isAnonymous: false };
			store(
				saved('see you', diego, 'see you', {
					participant: {
						identity: 'diego',
						name: 'Diego',
						type: MeetParticipantType.IDENTIFIED_GUEST,
						formerMember: true
					}
				}),
				saved('welcome', alice)
			);

			start(SAVES);
			await settle();

			expect(service.chatMessages().map(({ message, formerMember }) => [message, formerMember])).toEqual([
				['see you', true],
				['welcome', undefined]
			]);
		});
	});
	describe('system messages', () => {
		beforeEach(() => {
			configure();
			start(SAVES);
		});

		const announcement = () => notificationService.showNotification.calls.mostRecent().args[0];

		it('shows a live one as a message without sender, counted as new', () => {
			service.addSystemMessage(systemMessage('The session ends in 5 minutes', 's1'));

			expect(service.chatMessages()).toEqual([
				{
					isLocal: false,
					participantName: '',
					message: 'The session ends in 5 minutes',
					sentAt: jasmine.any(Number),
					messageId: 's1',
					system: true
				}
			]);
			expect(service.newMessageCount()).toBe(1);
		});

		it('shows it once however many times it arrives', () => {
			service.addSystemMessage(systemMessage('hello', 's1'));
			service.addSystemMessage(systemMessage('hello', 's1'));

			expect(texts()).toEqual(['hello']);
			expect(service.newMessageCount()).toBe(1);
			expect(notificationService.showNotification).toHaveBeenCalledTimes(1);
		});

		it('shows it once when the history brings what arrived live', async () => {
			service.addSystemMessage(systemMessage('hello', 's1'));
			store(systemMessage('hello', 's1'));

			service.connectionLost();
			await service.connectionRestored();

			expect(texts()).toEqual(['hello']);
		});

		it('shows one from the history as a message without sender, in its place, and raises nothing for it', async () => {
			TestBed.resetTestingModule();
			configure();
			store(saved('before', alice), systemMessage('Recording will start shortly', 's1'), saved('after', alice));
			start(SAVES);
			await settle();

			expect(
				service.chatMessages().map(({ message, system, participantName }) => [message, system, participantName])
			).toEqual([
				['before', undefined, 'Alice'],
				['Recording will start shortly', true, ''],
				['after', undefined, 'Alice']
			]);
			expect(service.chatMessages()[1].isLocal).toBeFalse();
			expect(service.newMessageCount()).toBe(0);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
		});

		it('raises, with the panel closed, a notification titled Notice that previews its text in the bottom-right corner', () => {
			service.addSystemMessage(systemMessage('The session ends in 5 minutes', 's1'));

			expect(announcement()).toEqual(
				jasmine.objectContaining({
					kind: 'chat-message',
					title: { key: 'PANEL.CHAT.SYSTEM_MESSAGE_TITLE' },
					message: 'The session ends in 5 minutes',
					preview: true,
					placement: 'bottom-corner',
					action: jasmine.objectContaining({ label: { key: 'PANEL.CHAT.OPEN_CHAT' } })
				})
			);
		});

		it('announces a participant message in the default corner, without title or preview', () => {
			service.addRemoteMessage('hello', alice);

			expect(announcement().title).toBeUndefined();
			expect(announcement().preview).toBeUndefined();
			expect(announcement().placement).toBeUndefined();
		});

		it('replaces the notification on screen like a newer message does', () => {
			service.addRemoteMessage('hello', alice);
			service.addSystemMessage(systemMessage('Notice', 's1'));

			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(NOTICE_ID);
			expect(notificationService.showNotification).toHaveBeenCalledTimes(2);
		});

		it('raises no notification with the panel open, and still shows the message', () => {
			panelOpened = true;

			service.addSystemMessage(systemMessage('hello', 's1'));

			expect(texts()).toEqual(['hello']);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
		});

		it('keeps one that arrives before the chat appears and shows it quietly once it does', () => {
			chatPanelButton.set(false);
			TestBed.tick();

			service.addSystemMessage(systemMessage('early', 's1'));
			expect(service.chatMessages()).toEqual([]);

			chatPanelButton.set(true);
			TestBed.tick();

			expect(texts()).toEqual(['early']);
			expect(service.newMessageCount()).toBe(0);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
		});

		it('raises no notice while the connection is lost', () => {
			service.connectionLost();

			service.addSystemMessage(systemMessage('meanwhile', 's1'));

			expect(texts()).toEqual(['meanwhile']);
			expect(service.newMessageCount()).toBe(0);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
		});
	});

	describe('new messages', () => {
		let received: ChatMessage[];

		beforeEach(() => {
			configure();
			received = [];
			start(SAVES);
			service.newMessage$.subscribe((message) => received.push(message));
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
		});

		const receivedTexts = () => received.map(({ message }) => message);

		it('are the ones from another participant, the own ones when sent and the system ones', async () => {
			service.addRemoteMessage('from alice', alice, { 'meet.messageId': 'a1' });
			await service.sendMessage('mine');
			service.addSystemMessage(systemMessage('notice', 's1'));

			expect(receivedTexts()).toEqual(['from alice', 'mine', 'notice']);
			expect(received[1]).toEqual(jasmine.objectContaining({ isLocal: true, identity: 'me' }));
		});

		it('never include the ones loaded from the history', async () => {
			TestBed.resetTestingModule();
			configure();
			store(saved('old', alice));
			start(SAVES);
			service.newMessage$.subscribe((message) => received.push(message));
			await settle();

			expect(texts()).toEqual(['old']);
			expect(received).toEqual([]);
		});

		it('never include a forwarded one', () => {
			service.addRemoteMessage('forwarded', alice, { 'meet.messageId': 'f1', 'meet.forwarded': 'true' });

			expect(received).toEqual([]);
		});

		it('never include one held until the chat appears', () => {
			chatPanelButton.set(false);
			TestBed.tick();
			service.addRemoteMessage('early', alice, { 'meet.messageId': 'e1' });
			service.addSystemMessage(systemMessage('early notice', 's1'));

			chatPanelButton.set(true);
			TestBed.tick();

			expect(texts()).toEqual(['early', 'early notice']);
			expect(received).toEqual([]);
		});

		it('never include the ones received or recovered after a connection loss', async () => {
			service.connectionLost();
			service.addRemoteMessage('meanwhile', alice, { 'meet.messageId': 'm1' });
			store(saved('missed', alice, 'm2'));

			await service.connectionRestored();

			expect(texts()).toEqual(['missed', 'meanwhile']);
			expect(received).toEqual([]);
		});

		it('include a message shown once only', () => {
			service.addRemoteMessage('hello', alice, { 'meet.messageId': 'a1' });
			service.addRemoteMessage('hello', alice, { 'meet.messageId': 'a1' });

			expect(receivedTexts()).toEqual(['hello']);
		});

		it('carry the id of a message sent in a meeting that does not save its chat', async () => {
			TestBed.resetTestingModule();
			configure();
			start(DOES_NOT_SAVE);
			service.newMessage$.subscribe((message) => received.push(message));

			await service.sendMessage('hello');

			expect(received[0].messageId).toMatch(/^[0-9a-f]{8}-/);
		});
	});
});
