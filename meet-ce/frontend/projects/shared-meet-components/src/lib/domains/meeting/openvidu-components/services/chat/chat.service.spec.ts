import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	chatAccessOf,
	chatMessageIdOf,
	MeetChatChannel,
	MeetChatDeleteChange,
	MeetChatFile,
	MeetChatEditChange,
	MeetChatHistory,
	MeetChatHistoryMessage,
	MeetChatMessage,
	MeetChatMessageMention,
	MeetChatReactionChange,
	MeetChatChangeMissing,
	MeetChatSaveConfirmation,
	MeetParticipantType,
	MeetReaction,
	MeetRoomMemberPermissions,
	MeetRoomMemberUIBadge
} from '@openvidu-meet/typings';
import { Subject } from 'rxjs';
import { HTTP_HEADERS } from '../../../../../shared/constants/http-headers.constants';
import { ILogger } from '../../../../../shared/models/logger.model';
import { BrowserStorageService } from '../../../../../shared/services/browser-storage.service';
import { AssetsService } from '../../../../../shared/services/assets.service';
import { HttpService } from '../../../../../shared/services/http.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { NotificationService } from '../../../../../shared/services/notification.service';
import { NavigationService } from '../../../../../shared/services/navigation.service';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import { AuthService } from '../../../../auth/services/auth.service';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { RoomMemberService } from '../../../../room-members/services/room-member.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { ChatSaveWebSocketService, WebSocketStopReason } from '../../../services/websocket.service';
import { ChatMessage, ChatSender } from '../../models/chat.model';
import { TranslateService } from '../../../../../shared/services/i18n/translate.service';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { PanelService } from '../panel/panel.service';
import { DifferentKeyParticipant, ParticipantService } from '../participant/participant.service';
import { ChatMessageDeleted, ChatMessageChanged, ChatService, MAX_FORWARDED_CHAT_MESSAGES } from './chat.service';
import { ChatFilePreviewService } from './chat-file-preview.service';
import { ChatFilesService } from './chat-files.service';

/** The id the browser of `identity` gives a message: their identity, a colon and a UUID, here numbered. */
const idFor = (identity: string, n: number): string =>
	chatMessageIdOf(identity, `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
const [M0, M1, M2, M3] = [0, 1, 2, 3].map((n) => idFor('alice', n));

const namedIds = new Map<string, string>();

/** The id of a live message of `alice` that a test names, a UUID the same each time. */
const namedIdOf = (name: string): string => {
	if (!namedIds.has(name)) {
		namedIds.set(
			name,
			chatMessageIdOf('alice', `00000000-0000-4000-9000-${String(namedIds.size).padStart(12, '0')}`)
		);
	}

	return namedIds.get(name)!;
};

/** The id the browser of `sender` gives a message, a new one each time. */
const newIdOf = ({ identity }: ChatSender): string => chatMessageIdOf(identity, crypto.randomUUID());
const MEETING_START = new Date(2026, 10, 30, 16, 30).getTime();
/** A time within the meeting that a test stamps its own sends, edits and deletions with. */
const STAMPED = MEETING_START + 60_000;
const roomMetadata = (persist: boolean, history?: MeetChatHistory, { e2ee = false }: { e2ee?: boolean } = {}) =>
	JSON.stringify({
		createdBy: 'openvidu-meet',
		startDate: MEETING_START,
		roomOptions: { config: { chat: { enabled: true, persist, history }, e2ee: { enabled: e2ee } } }
	});
const SAVES = roomMetadata(true);
const ENCRYPTED = roomMetadata(true, undefined, { e2ee: true });
const SAVES_NO_HISTORY = roomMetadata(true, MeetChatHistory.NONE);
const SAVES_ALL_MEETINGS = roomMetadata(true, MeetChatHistory.ALL_MEETINGS);
const DOES_NOT_SAVE = roomMetadata(false);

const alice: ChatSender = { identity: 'alice', name: 'Alice', type: MeetParticipantType.USER };
const dave: ChatSender = { identity: 'dave-1', name: 'Dave', type: MeetParticipantType.ANONYMOUS };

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
	private readonly missing = new Subject<MeetChatChangeMissing>();

	messages$(type: string) {
		return type === 'chat.ready' ? this.ready : type === 'chat.missing' ? this.missing : this.saved;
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

	serverConfirmsChange(changeId: string): void {
		this.saved.next({ changeId });
	}

	serverHasNotStored(changeId: string): void {
		this.missing.next({ changeId });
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

	const state = () => service.stateOf('all')!;
	const chatMessages = () => state().messages();
	const texts = () => chatMessages().map(({ message }) => message);

	let service: ChatService;
	let notificationService: jasmine.SpyObj<NotificationService>;
	let sendText: jasmine.Spy;
	let sharesFiles: WritableSignal<boolean>;
	let chatFiles: jasmine.SpyObj<ChatFilesService>;
	let filesEncrypted: WritableSignal<boolean>;
	let filePreviews: jasmine.SpyObj<ChatFilePreviewService>;
	let getRequest: jasmine.Spy;
	/** A remote participant as the media server's metadata describes them; `canReadChat` also gives `chatWrite`. */
	type RemoteStub = {
		identity: string;
		canReadChat: boolean;
		canWriteChat?: boolean;
		badge?: MeetRoomMemberUIBadge;
		name?: string;
		colorProfile?: string;
	};
	let remoteParticipants: RemoteStub[];
	let log: jasmine.SpyObj<ILogger>;
	const differentKey = signal<DifferentKeyParticipant[]>([]);
	let stored: MeetChatHistoryMessage[];
	let metadata: string;
	let meetingSid: string;
	let storage: Map<string, unknown>;
	let myIdentity: string;
	let myName: string | undefined;
	const panelOpened = signal(false);
	/** What the notification service shows, by id: the new-message notice is always `NOTICE_ID`. */
	const onScreen = signal<{ id: number; kind: string }[]>([]);
	let mentionNoticeIds: number;
	const chatPanelButton = signal(true);
	const chatInput = signal(true);
	const sessionActive = signal(true);
	const meetingConnected = signal(true);
	const roomMemberToken = signal<string | undefined>('token-1');
	const permissions = signal<Partial<MeetRoomMemberPermissions>>({});
	/** The badge of the member token the participant holds, which changes only when the token is renewed. */
	const badge = signal<MeetRoomMemberUIBadge | undefined>(undefined);
	/** The badge the media server's metadata gives the local participant, which changes before the token does. */
	const metadataBadge = signal<MeetRoomMemberUIBadge | undefined>(undefined);
	let saveSocket: FakeSaveSocket;
	/** How far the server's clock is ahead of this browser's, as the token's `iat` told it at the join. */
	let serverTimeSkewMs: number;
	/** How many messages arrived live, not loaded and not quiet. */
	let arrivedLive: number;
	let refreshToken: jasmine.Spy;
	let togglePanel: jasmine.Spy;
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
		sender: {
			participantIdentity: sender.identity,
			participantName: sender.name,
			type: sender.type!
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
		sender: { type: 'system' }
	});

	function configure() {
		chatPanelButton.set(true);
		chatInput.set(true);
		sessionActive.set(true);
		meetingConnected.set(true);
		roomMemberToken.set('token-1');
		permissions.set({});
		badge.set(undefined);
		metadataBadge.set(undefined);
		saveSocket = new FakeSaveSocket();
		serverTimeSkewMs = 0;
		refreshToken = jasmine.createSpy('refreshToken').and.callFake(async () => {
			roomMemberToken.set('token-2');
			return 'token-2';
		});
		updateTokenInMeeting = jasmine.createSpy('updateTokenInMeeting');
		notificationService = jasmine.createSpyObj<NotificationService>('NotificationService', [
			'showNotification',
			'updateNotification',
			'dismissNotification'
		]);
		Object.assign(notificationService, { notifications: onScreen });
		notificationService.showNotification.and.callFake(({ kind }) => {
			const id = kind === 'chat-mention' ? NOTICE_ID + ++mentionNoticeIds : NOTICE_ID;

			onScreen.update((shown) => [...shown, { id, kind }]);

			return id;
		});
		notificationService.dismissNotification.and.callFake((id) =>
			onScreen.update((shown) => shown.filter((notification) => notification.id !== id))
		);
		togglePanel = jasmine.createSpy('togglePanel').and.callFake(() => panelOpened.update((opened) => !opened));
		sendText = jasmine.createSpy('sendText').and.resolveTo();
		sharesFiles = signal(false);
		chatFiles = jasmine.createSpyObj<ChatFilesService>('ChatFilesService', [
			'limits',
			'upload',
			'send',
			'discard',
			'discardAll',
			'deleteOfMessage',
			'download',
			'uploadPreview'
		]);
		filesEncrypted = signal(false);
		Object.assign(chatFiles, { encrypted: filesEncrypted });
		filePreviews = jasmine.createSpyObj<ChatFilePreviewService>('ChatFilePreviewService', ['make']);
		filePreviews.make.and.resolveTo(undefined);
		chatFiles.uploadPreview.and.resolveTo();
		chatFiles.discardAll.and.resolveTo();
		chatFiles.discard.and.resolveTo();
		chatFiles.deleteOfMessage.and.resolveTo();
		log = jasmine.createSpyObj<ILogger>('ILogger', ['d', 'v', 'w', 'e']);
		remoteParticipants = [];
		differentKey.set([]);
		stored = [];
		meetingSid = 'RM_1';
		myIdentity = 'me';
		myName = 'Me';
		panelOpened.set(false);
		onScreen.set([]);
		mentionNoticeIds = 0;
		storage = new Map();

		// A history that pages like the server's: newest first, the next page named by a token.
		getRequest = jasmine.createSpy('getRequest').and.callFake(async (path: string) => {
			const query = new URLSearchParams(path.split('?')[1]);
			const offset = Number(query.get('nextPageToken') ?? 0);
			const newestFirst = stored.filter(({ channel }) => channel === (query.get('channel') ?? 'all')).reverse();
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
				{
					provide: PanelService,
					useValue: { isChatPanelOpened: () => panelOpened(), togglePanel: togglePanel }
				},
				{
					provide: MeetingUiConfigService,
					useValue: { chatPanelButtonSignal: chatPanelButton, chatInputEnabledSignal: chatInput }
				},
				{
					provide: ParticipantService,
					useValue: {
						remoteParticipants: () =>
							remoteParticipants.map((remote) => ({
								...remote,
								getBadge: () => remote.badge,
								chatAccessIn: (channel: MeetChatChannel) =>
									chatAccessOf(channel, {
										badge: remote.badge,
										permissions: {
											chatRead: remote.canReadChat,
											chatWrite: remote.canWriteChat ?? remote.canReadChat
										}
									})
							})),
						localParticipant: () => ({
							chatAccessIn: (channel: MeetChatChannel) =>
								chatAccessOf(channel, {
									badge: metadataBadge(),
									permissions: { chatRead: true, chatWrite: true, ...permissions() }
								})
						}),
						differentKeyParticipants: differentKey,
						sendText,
						getMyName: () => myName,
						getMyIdentity: () => myIdentity,
						getMyType: () => MeetParticipantType.USER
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
				{
					provide: MeetingContextService,
					useValue: { roomId: () => 'room1', meetingUI: () => ({ showFileSharing: sharesFiles() }) }
				},
				{ provide: ChatFilesService, useValue: chatFiles },
				{ provide: ChatFilePreviewService, useValue: filePreviews },
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string, params?: Record<string, unknown>) =>
							params ? `${key} ${Object.values(params).join(' ')}` : key,
						translationsLoaded: signal(0)
					}
				},
				{ provide: HttpService, useValue: { getRequest } },
				{ provide: ChatSaveWebSocketService, useValue: saveSocket },
				{
					provide: RoomMemberContextService,
					useValue: {
						roomMemberToken,
						permissions,
						badge,
						refreshToken,
						updateTokenInMeeting,
						serverTimeSkewMs: () => serverTimeSkewMs
					}
				},
				{
					provide: BrowserStorageService,
					useValue: {
						get: (key: string) => storage.get(key) ?? null,
						set: (key: string, value: unknown) => storage.set(key, value)
					}
				},
				{ provide: AssetsService, useValue: { chatMessageSound: '' } },
				{ provide: LoggerService, useValue: { get: () => log } }
			]
		});
	}

	function start(roomMetadataOfTheMeeting: string) {
		metadata = roomMetadataOfTheMeeting;
		service = TestBed.inject(ChatService);
		arrivedLive = 0;
		service.newMessage$.subscribe(() => arrivedLive++);
		TestBed.tick();
	}

	afterEach(() => jasmine.clock().uninstall());

	describe('the unread count', () => {
		const arrive = (text: string) => service.addRemoteMessage(text, alice, { 'meet.messageId': newIdOf(alice) });

		beforeEach(() => {
			configure();
			start(DOES_NOT_SAVE);
		});

		it('counts as unread the chat messages that arrive live while the chat is closed, and no other', () => {
			expect(service.unreadMessages()).toBe(0);

			arrive('one');
			arrive('two');

			expect(service.unreadMessages()).toBe(2);
		});

		it('never counts as unread a message of the participant, such as one sent from a mention notice with the chat closed', async () => {
			await service.sendMessage('mine');
			arrive('theirs');

			expect(service.unreadMessages()).toBe(1);
		});

		it('takes a message off the unread count when it is deleted', () => {
			arrive('one');
			arrive('two');
			service.addRemoteDelete({ messageId: chatMessages()[0].messageId!, sender: 'alice' }, alice);

			expect(service.unreadMessages()).toBe(1);
		});

		it('counts nothing while the chat is open, and forgets what arrived before it was opened', () => {
			arrive('one');
			panelOpened.set(true);
			TestBed.tick();

			arrive('two');
			TestBed.tick();

			expect(service.unreadMessages()).toBe(0);
		});
	});

	describe('in a meeting that does not save its chat', () => {
		beforeEach(() => {
			configure();
			start(DOES_NOT_SAVE);
		});

		it('forgets the messages and the new-message notice of the meeting it clears', () => {
			service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });
			expect(chatMessages()).toEqual([
				{
					isLocal: false,
					participantName: 'Alice',
					message: 'hello',
					sentAt: jasmine.any(Number),
					messageId: jasmine.stringMatching(/^alice:/),
					identity: 'alice',
					type: MeetParticipantType.USER
				}
			]);

			service.clear();

			expect(chatMessages()).toEqual([]);
			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(NOTICE_ID);
		});

		it('sends a message as a text stream to the participants holding chatRead only', async () => {
			remoteParticipants = [
				{ identity: 'reader', canReadChat: true },
				{ identity: 'non-reader', canReadChat: false }
			];

			await service.sendMessage('hello  there');

			expect(sendText).toHaveBeenCalledOnceWith('hello there', {
				topic: 'chat.all.message',
				destinationIdentities: ['reader'],
				attributes: {
					'meet.messageId': chatMessages()[0].messageId!,
					'meet.sendDate': jasmine.stringMatching(/^\d+$/)
				}
			});
			expect(texts()).toEqual(['hello there']);
			expect(chatMessages()[0].isLocal).toBeTrue();
		});

		it('sends and shows a message without the spaces at its edges, as the mention list leaves one after the name', async () => {
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];

			await service.sendMessage('hello @dave ');

			expect(sendText).toHaveBeenCalledOnceWith('hello @dave', jasmine.anything());
			expect(texts()).toEqual(['hello @dave']);
		});

		it('stamps a message from a participant who sent no date with its arrival time and an own message with its send time', async () => {
			const now = spyOn(Date, 'now');

			now.and.returnValue(1_000);
			service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });
			now.and.returnValue(2_000);
			await service.sendMessage('mine');

			expect(chatMessages().map(({ sentAt }) => sentAt)).toEqual([1_000, 2_000]);
		});

		it('resolves with the message it appended to the chat', async () => {
			const sent = await service.sendMessage('hello');

			expect(sent).toBe(chatMessages()[0]);
			expect(sent?.message).toBe('hello');
		});

		['', ' ', '     '].forEach((blank) => {
			it(`does not send a message of ${blank.length} space(s)`, async () => {
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];

				const sent = await service.sendMessage(blank);

				expect(sent).toBeUndefined();
				expect(sendText).not.toHaveBeenCalled();
				expect(chatMessages()).toEqual([]);
			});
		});

		it('sends nothing when no participant holds chatRead, and still shows the own message', async () => {
			remoteParticipants = [{ identity: 'non-reader', canReadChat: false }];

			await service.sendMessage('hello');

			expect(sendText).not.toHaveBeenCalled();
			expect(texts()).toEqual(['hello']);
		});

		it('announces the first message after a clear as new', () => {
			service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });
			service.clear();

			const bob: ChatSender = { identity: 'bob', name: 'Bob', type: MeetParticipantType.USER };
			service.addRemoteMessage('hi again', bob, { 'meet.messageId': newIdOf(bob) });

			expect(texts()).toEqual(['hi again']);
			expect(notificationService.showNotification).toHaveBeenCalledTimes(2);
			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(NOTICE_ID);
		});

		it('marks the messages of an anonymous participant', () => {
			service.addRemoteMessage('hi', dave, { 'meet.messageId': newIdOf(dave) });

			expect(chatMessages()[0].type).toBe(MeetParticipantType.ANONYMOUS);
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
			const [first, second] = chatMessages().map(({ messageId }) => messageId);
			expect(first).toMatch(/^me:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
			expect(second).not.toBe(first);
			expect(storage.size).toBe(0);
		});

		describe('ids of the messages other participants send', () => {
			const mallory: ChatSender = { identity: 'mallory', name: 'Mallory', type: MeetParticipantType.USER };
			const UUID = '00000000-0000-4000-8000-0000000000aa';
			let play: jasmine.Spy;

			const dropped = (text: string, sender: ChatSender, attributes: Record<string, string>) => {
				const mine = chatMessages().length;

				service.addRemoteMessage(text, sender, attributes);

				expect(chatMessages().length).toBe(mine);
				expect(arrivedLive).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(play).not.toHaveBeenCalled();
			};

			beforeEach(() => {
				play = spyOn(HTMLMediaElement.prototype, 'play').and.resolveTo();
			});

			it('shows a message whose id carries the identity of its sender', () => {
				service.addRemoteMessage('hello', alice, { 'meet.messageId': chatMessageIdOf('alice', UUID) });

				expect(texts()).toEqual(['hello']);
				expect(arrivedLive).toBe(1);
			});

			it('drops a message whose id carries the identity of another participant, leaving the original', () => {
				const id = chatMessageIdOf('alice', UUID);
				service.addRemoteMessage('hello', alice, { 'meet.messageId': id });
				arrivedLive = 0;
				notificationService.showNotification.calls.reset();
				play.calls.reset();

				dropped('fake', mallory, { 'meet.messageId': id });

				expect(texts()).toEqual(['hello']);
			});

			it("drops a message whose id carries an identity that is the start of its sender's", () => {
				dropped(
					'fake',
					{ ...mallory, identity: 'mall' },
					{ 'meet.messageId': chatMessageIdOf('mallory', UUID) }
				);
			});

			it('drops a message from a participant with a bare UUID as its id, or without an id', () => {
				dropped('fake', mallory, { 'meet.messageId': UUID });
				dropped('fake', mallory, {});
			});

			it("drops a forwarded message whose id carries another identity, and shows one that carries the sender's", () => {
				dropped('fake', mallory, {
					'meet.messageId': chatMessageIdOf('alice', UUID),
					'meet.forwarded': 'true'
				});

				service.addRemoteMessage('pending', alice, {
					'meet.messageId': chatMessageIdOf('alice', UUID),
					'meet.forwarded': 'true'
				});

				expect(texts()).toEqual(['pending']);
			});

			it("drops a message that arrives before the chat appears, and shows one that carries its sender's identity once it does", () => {
				chatPanelButton.set(false);
				TestBed.tick();

				service.addRemoteMessage('fake', mallory, { 'meet.messageId': chatMessageIdOf('alice', UUID) });
				service.addRemoteMessage('real', alice, { 'meet.messageId': chatMessageIdOf('alice', UUID) });
				chatPanelButton.set(true);
				TestBed.tick();

				expect(texts()).toEqual(['real']);
			});

			it('shows a message of the history whatever its id carries', () => {
				TestBed.resetTestingModule();
				configure();
				store(saved('old', alice, UUID), saved('older', alice, chatMessageIdOf('mallory', UUID)));
				start(SAVES);

				return settle().then(() => expect(texts()).toEqual(['old', 'older']));
			});
		});

		describe('different-key notices', () => {
			const notices = () => chatMessages().filter(({ notice }) => notice);

			const joinWithOtherKey = (identity: string, presentAtJoin = false) => {
				differentKey.update((joined) => [...joined, { identity, presentAtJoin }]);
				TestBed.tick();
			};

			it('adds one notice, with its time, after the messages shown when a participant joins with another key', () => {
				const now = spyOn(Date, 'now');

				now.and.returnValue(1_000);
				service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });
				now.and.returnValue(2_000);
				joinWithOtherKey('eve');
				now.and.returnValue(3_000);
				service.addRemoteMessage('hi', alice, { 'meet.messageId': newIdOf(alice) });

				expect(chatMessages().map(({ message, notice }) => notice ?? message)).toEqual([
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
				expect(arrivedLive).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});

			it('adds a notice for each participant who joins with another key, at each join', () => {
				joinWithOtherKey('eve');
				service.addRemoteMessage('between', alice, { 'meet.messageId': newIdOf(alice) });
				joinWithOtherKey('mallory');

				expect(chatMessages().map(({ message, notice }) => notice ?? message)).toEqual([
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

			service.addRemoteMessage('early', alice, { 'meet.messageId': newIdOf(alice) });
			service.addRemoteMessage('forwarded early', alice, {
				'meet.forwarded': 'true',
				'meet.messageId': namedIdOf('f1')
			});

			expect(chatMessages()).toEqual([]);

			chatPanelButton.set(true);
			TestBed.tick();

			expect(texts()).toEqual(['early', 'forwarded early']);
			expect(arrivedLive).toBe(0);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
		});

		it('counts a message that arrives live as new', () => {
			service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });

			expect(arrivedLive).toBe(1);
		});

		it('loads nothing when chatRead is revoked and granted again', async () => {
			service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });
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

		const idOf = (call: number): string => sendText.calls.argsFor(call)[1].attributes['meet.messageId'];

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
					topic: 'chat.all.message',
					destinationIdentities: ['carol'],
					attributes: {
						'meet.messageId': jasmine.any(String),
						'meet.sendDate': jasmine.stringMatching(/^\d+$/),
						'meet.forwarded': 'true'
					}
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
				saveSocket.serverConfirms(idOf(0));
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('carol');

				expect(sendText).not.toHaveBeenCalled();
			});

			it('shows a forwarded message quietly, and once when the history loads it too', async () => {
				service.addRemoteMessage('pending', alice, {
					'meet.messageId': namedIdOf('p1'),
					'meet.forwarded': 'true'
				});

				expect(texts()).toEqual(['pending']);
				expect(arrivedLive).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();

				store(saved('pending', alice, namedIdOf('p1')));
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

				service.addRemoteMessage('forwarded', alice, {
					'meet.messageId': namedIdOf('p1'),
					'meet.forwarded': 'true'
				});
				service.addRemoteMessage('live', alice, { 'meet.messageId': namedIdOf('p2') });
				expect(texts()).toEqual([]);

				chatPanelButton.set(true);
				TestBed.tick();
				await settle();

				expect(texts()).toEqual(['forwarded', 'live']);
				expect(arrivedLive).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});
		});

		describe('loading the history', () => {
			it('loads the last 20 messages on joining, oldest first, with no notice and no unread count', async () => {
				for (let i = 1; i <= 30; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();

				expect(texts()).toEqual(Array.from({ length: 20 }, (_, i) => `message-${i + 11}`));
				expect(arrivedLive).toBe(0);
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
				expect(state().loading()).toBeTrue();

				answer({ items: [], pagination: { isTruncated: false, maxItems: 20 } });
				await settle();
				expect(state().loading()).toBeFalse();
			});

			it('stops saying a page is loading when it fails', async () => {
				getRequest.and.rejectWith(new HttpErrorResponse({ status: 500 }));

				start(SAVES);
				expect(state().loading()).toBeTrue();

				await settle();
				expect(state().loading()).toBeFalse();
			});

			it('stops saying a page of earlier messages is loading when it cannot be loaded', async () => {
				for (let i = 1; i <= 30; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();
				getRequest.and.rejectWith(new HttpErrorResponse({ status: 500 }));

				const loading = service.loadEarlier(state());
				expect(state().loading()).toBeTrue();

				await loading;
				expect(state().loading()).toBeFalse();
				expect(texts().length).toBe(20);
			});

			it('says a page of earlier messages is loading until it is shown', async () => {
				for (let i = 1; i <= 30; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();

				const loading = service.loadEarlier(state());
				expect(state().loading()).toBeTrue();

				await loading;
				expect(state().loading()).toBeFalse();
			});

			it('loads earlier messages above the ones shown, 20 at a time, until the history ends', async () => {
				for (let i = 1; i <= 50; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();
				expect(state().hasEarlierMessages()).toBeTrue();

				await service.loadEarlier(state());
				expect(texts()[0]).toBe('message-11');
				expect(texts().length).toBe(40);
				expect(state().hasEarlierMessages()).toBeTrue();

				await service.loadEarlier(state());
				expect(texts()).toEqual(Array.from({ length: 50 }, (_, i) => `message-${i + 1}`));
				expect(state().hasEarlierMessages()).toBeFalse();
				expect(getRequest.calls.mostRecent().args[0]).toContain('nextPageToken=40');
			});

			it('shows deleted a file whose deletion arrives while the older page with its message is loading', async () => {
				const file = { fileId: 'f1', name: 'plan.pdf', mimeType: 'application/pdf', size: 2048 };
				const updated: ChatMessageChanged[] = [];
				store({ ...saved('old', alice, M1), files: [file] });

				for (let i = 1; i <= 20; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();
				service.messageUpdated$.subscribe((change) => updated.push(change));
				const loading = service.loadEarlier(state());

				service.addSystemFileDelete({
					roomId: 'room1',
					messageId: M1,
					sender: { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER },
					channel: 'all',
					fileId: 'f1',
					deleteDate: 9_000
				});
				await loading;

				expect(service.filesOf(chatMessages()[0])).toEqual([
					{ fileId: 'f1', name: '', mimeType: '', size: 0, deleteDate: 9_000 }
				]);
				expect(updated).toEqual([]);
			});

			it('stamps a loaded message with the date the server stored it', async () => {
				store({ ...saved('old', alice), sendDate: 1_700_000_000_000 });
				start(SAVES);
				await settle();

				expect(chatMessages()[0].sentAt).toBe(1_700_000_000_000);
			});

			it('shows the loaded messages before a live one that arrived while loading, and once when both carry the same id', async () => {
				store(saved('old', alice), saved('both', alice, namedIdOf('b1')));
				start(SAVES);
				service.addRemoteMessage('both', alice, { 'meet.messageId': namedIdOf('b1') });
				service.addRemoteMessage('newest', alice, { 'meet.messageId': namedIdOf('n1') });
				await settle();

				expect(texts()).toEqual(['old', 'both', 'newest']);
			});

			it('shows no error and keeps the live messages when the history cannot be loaded', async () => {
				getRequest.and.rejectWith(new HttpErrorResponse({ status: 401 }));
				start(SAVES);
				await settle();

				service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });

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
					expect(arrivedLive).toBe(0);
					expect(notificationService.showNotification).not.toHaveBeenCalled();
				});

				it('puts the messages sent meanwhile before the ones received once the grant is back', async () => {
					await revokeReading();
					store(saved('meanwhile', alice), saved('newer', alice, namedIdOf('newer')));
					chatPanelButton.set(true);
					TestBed.tick();
					service.addRemoteMessage('newer', alice, { 'meet.messageId': namedIdOf('newer') });
					await settle();

					expect(texts()).toEqual(['before-1', 'before-2', 'meanwhile', 'newer']);
					expect(arrivedLive).toBe(0);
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

				expect(chatMessages()[0].type).toBe(MeetParticipantType.ANONYMOUS);
				expect(chatMessages()[0].participantName).toBe('Dave');
			});

			it('shows as the own the messages sent under the own identity', async () => {
				store(saved('mine', { identity: 'me', name: 'Me', type: MeetParticipantType.USER }));
				start(SAVES);
				await settle();

				expect(chatMessages()[0].isLocal).toBeTrue();
			});

			it('recognizes the own messages of an anonymous participant after a reload, only by id and identity together', async () => {
				const previousIdentity: ChatSender = {
					identity: 'dave-old',
					name: 'Dave',
					type: MeetParticipantType.ANONYMOUS
				};
				const other: ChatSender = { identity: 'mallory', name: 'Mallory', type: MeetParticipantType.ANONYMOUS };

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

				expect(chatMessages().map(({ isLocal }) => isLocal)).toEqual([true, false]);
			});
		});

		it('does not recognize as the own a message sent in an earlier meeting of the room', async () => {
			storage.set('chatSent-room1', { meetingId: 'RM_0', sent: [['copied', 'dave-old']] });
			store(
				saved('hello', { identity: 'dave-old', name: 'Dave', type: MeetParticipantType.ANONYMOUS }, 'copied')
			);
			start(SAVES);
			await settle();

			expect(chatMessages()[0].isLocal).toBeFalse();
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
				store(saved('after', alice, namedIdOf('after')));
				service.addRemoteMessage('after', alice, { 'meet.messageId': namedIdOf('after') });

				await service.connectionRestored();

				expect(texts()).toEqual(['before-1', 'before-2', ...missed, 'after']);
				expect(arrivedLive).toBe(0);
			});

			it('does not stop at an own message that was unconfirmed when the connection was lost and stored after the missed ones', async () => {
				await startShowing('before-1', 'before-2');
				await service.sendMessage('mine');
				service.connectionLost();
				store(
					saved('missed-1', alice),
					saved('missed-2', alice),
					saved('mine', { identity: 'me', type: MeetParticipantType.USER }, idOf(0))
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

				service.addRemoteMessage('meanwhile', alice, { 'meet.messageId': M1 });
				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(arrivedLive).toBe(0);

				await service.connectionRestored();
				service.addRemoteMessage('later', alice, { 'meet.messageId': M2 });

				expect(notificationService.showNotification).toHaveBeenCalledTimes(1);
				expect(arrivedLive).toBe(1);
			});

			it('keeps the live messages when the history cannot be loaded, and raises notices again', async () => {
				await startShowing('before');
				service.connectionLost();
				getRequest.and.rejectWith(new Error('offline'));

				await service.connectionRestored();
				service.addRemoteMessage('later', alice, { 'meet.messageId': M2 });

				expect(texts()).toEqual(['before', 'later']);
				expect(notificationService.showNotification).toHaveBeenCalledTimes(1);
			});
		});
	});

	describe('in a meeting that saves its chat, the saving connection', () => {
		const SKIP_AUTH_RECOVERY = { [HTTP_HEADERS.SKIP_AUTH_RECOVERY]: 'true' };

		beforeEach(() => {
			jasmine.clock().install();
			configure();
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
		});

		const sentToTheServer = () => saveSocket.sent.map(({ data }) => data);
		const streamedIds = () => sendText.calls.allArgs().map(([, options]) => options.attributes['meet.messageId']);

		describe('settling', () => {
			const settled = () => {
				const done = jasmine.createSpy('settled');

				void service.settle(5_000).then(done);

				return done;
			};

			beforeEach(async () => {
				start(SAVES);
				await service.sendMessage('bye');
				TestBed.tick();
			});

			it('waits for the confirmation of a message still being saved, and resolves with it', async () => {
				const done = settled();

				await settle();
				jasmine.clock().tick(4_999);
				await settle();

				expect(done).not.toHaveBeenCalled();

				saveSocket.serverConfirms(streamedIds()[0]);
				await settle();

				expect(done).toHaveBeenCalledTimes(1);
			});

			it('gives up after the time it was given when the message is not confirmed', async () => {
				const done = settled();

				jasmine.clock().tick(4_999);
				await settle();

				expect(done).not.toHaveBeenCalled();

				jasmine.clock().tick(1);
				await settle();

				expect(done).toHaveBeenCalledTimes(1);
			});

			it('resolves at once when every message is confirmed', async () => {
				saveSocket.serverConfirms(streamedIds()[0]);

				const done = settled();

				await settle();

				expect(done).toHaveBeenCalledTimes(1);
			});

			it('joins the wait in progress, so two callers resolve together', async () => {
				const first = settled();
				const second = settled();

				saveSocket.serverConfirms(streamedIds()[0]);
				await settle();

				expect(first).toHaveBeenCalledTimes(1);
				expect(second).toHaveBeenCalledTimes(1);
			});
		});

		describe('opening and closing', () => {
			const sendFirstMessage = async () => {
				await service.sendMessage('first');
				TestBed.tick();
			};

			const OPENED_WITH_TOKEN = (value: string) =>
				[{ name: 'roomMemberToken', value }, { openedBy: 'chat.ready' }] as const;

			it('stays closed for a participant who only reads, whatever arrives', () => {
				start(SAVES);
				service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });
				TestBed.tick();

				expect(saveSocket.connect).not.toHaveBeenCalled();
			});

			it('opens with the room member token at the first message, asks to be told when the server accepts it, and sends the message when it does', async () => {
				start(SAVES);

				await sendFirstMessage();

				expect(saveSocket.connect).toHaveBeenCalledOnceWith(...OPENED_WITH_TOKEN('token-1'));
				expect(saveSocket.sent).toEqual([]);

				saveSocket.serverAccepts();

				expect(sentToTheServer()).toEqual([
					{ messageId: streamedIds()[0], text: 'first', sendDate: jasmine.any(Number) }
				]);
			});

			it('stays the same connection for the next messages', async () => {
				start(SAVES);
				await sendFirstMessage();
				saveSocket.serverAccepts();
				saveSocket.disconnect.calls.reset();

				await service.sendMessage('second');
				TestBed.tick();

				expect(saveSocket.connect).toHaveBeenCalledTimes(1);
				expect(saveSocket.disconnect).not.toHaveBeenCalled();
			});

			it('stays closed in a meeting that does not save its chat or is encrypted', async () => {
				for (const metadata of [DOES_NOT_SAVE, ENCRYPTED]) {
					TestBed.resetTestingModule();
					configure();
					start(metadata);

					await sendFirstMessage();

					expect(saveSocket.connect).not.toHaveBeenCalled();
				}
			});

			it('stays closed while the participant cannot send, and opens at their first message once they can', async () => {
				chatInput.set(false);
				start(SAVES);
				expect(saveSocket.connect).not.toHaveBeenCalled();

				chatInput.set(true);
				TestBed.tick();
				expect(saveSocket.connect).not.toHaveBeenCalled();

				await sendFirstMessage();

				expect(saveSocket.connect).toHaveBeenCalledTimes(1);
			});

			it('closes when the participant loses chatWrite or chatRead, and when they leave the meeting', async () => {
				start(SAVES);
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
				start(SAVES);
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
				start(SAVES);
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
				start(SAVES);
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
				start(SAVES);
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
				start(SAVES);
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

				expect(sentToTheServer()).toEqual(
					Array(2).fill({ messageId: streamedIds()[0], text: 'hello', sendDate: jasmine.any(Number) })
				);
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
			beforeEach(() => start(SAVES));

			it('sends the text stream to the readers only, and the copy on the saving connection', async () => {
				saveSocket.serverAccepts();

				await service.sendMessage('hello');

				expect(sendText).toHaveBeenCalledOnceWith('hello', {
					topic: 'chat.all.message',
					destinationIdentities: ['reader'],
					attributes: { 'meet.messageId': streamedIds()[0], 'meet.sendDate': jasmine.stringMatching(/^\d+$/) }
				});
				expect(saveSocket.sent).toEqual([
					{
						type: 'chat.save',
						data: { messageId: streamedIds()[0], text: 'hello', sendDate: jasmine.any(Number) }
					}
				]);
			});

			it('sends no text stream when nobody reads the chat, and still the copy', async () => {
				remoteParticipants = [];
				saveSocket.serverAccepts();

				await service.sendMessage('hello');

				expect(sendText).not.toHaveBeenCalled();
				expect(sentToTheServer()).toEqual([
					{ messageId: jasmine.any(String), text: 'hello', sendDate: jasmine.any(Number) }
				]);
				expect(texts()).toEqual(['hello']);
			});

			it('sends nothing to the server before the server accepts the connection, then the message at once', async () => {
				await service.sendMessage('hello');
				jasmine.clock().tick(4_000);
				expect(saveSocket.sent).toEqual([]);

				saveSocket.serverAccepts();

				expect(sentToTheServer()).toEqual([
					{ messageId: streamedIds()[0], text: 'hello', sendDate: jasmine.any(Number) }
				]);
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
				expect(sentToTheServer()).toEqual(
					Array(3).fill({ messageId: streamedIds()[0], text: 'hello', sendDate: jasmine.any(Number) })
				);
				expect(sendText).toHaveBeenCalledTimes(1);
			});

			it('sends one message at a time, in order, the next once the previous is confirmed', async () => {
				saveSocket.serverAccepts();
				await service.sendMessage('one');
				await service.sendMessage('two');
				await service.sendMessage('three');
				const [one, two, three] = streamedIds();
				expect(sentToTheServer()).toEqual([{ messageId: one, text: 'one', sendDate: jasmine.any(Number) }]);

				saveSocket.serverConfirms(one);
				await settle();
				expect(sentToTheServer().at(-1)).toEqual({
					messageId: two,
					text: 'two',
					sendDate: jasmine.any(Number)
				});

				saveSocket.serverConfirms(two);
				await settle();
				expect(sentToTheServer().at(-1)).toEqual({
					messageId: three,
					text: 'three',
					sendDate: jasmine.any(Number)
				});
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
					{ messageId: streamedIds()[0], text: 'one', sendDate: jasmine.any(Number) },
					{ messageId: streamedIds()[0], text: 'one', sendDate: jasmine.any(Number) }
				]);
			});

			it('sends only the first of two messages sent in quick succession, the second once the first is confirmed', async () => {
				saveSocket.serverAccepts();

				await Promise.all([service.sendMessage('one'), service.sendMessage('two')]);
				const [one, two] = streamedIds();

				expect(sentToTheServer()).toEqual([{ messageId: one, text: 'one', sendDate: jasmine.any(Number) }]);
				expect(texts()).toEqual(['one', 'two']);

				saveSocket.serverConfirms(one);

				expect(sentToTheServer().at(-1)).toEqual({
					messageId: two,
					text: 'two',
					sendDate: jasmine.any(Number)
				});
			});

			it('neither shows nor saves a message whose text stream throws', async () => {
				saveSocket.serverAccepts();
				sendText.and.rejectWith(new Error('connection lost'));

				await expectAsync(service.sendMessage('lost')).toBeRejected();
				jasmine.clock().tick(60_000);
				await settle();

				expect(chatMessages()).toEqual([]);
				expect(saveSocket.sent).toEqual([]);
			});

			it('sends the second of two messages sent in quick succession to the server when the first one throws', async () => {
				saveSocket.serverAccepts();
				sendText.and.rejectWith(new Error('connection lost'));
				const first = service.sendMessage('lost');
				sendText.and.resolveTo();
				const second = service.sendMessage('two');
				await expectAsync(first).toBeRejected();
				await second;

				expect(texts()).toEqual(['two']);
				expect(sentToTheServer()).toEqual([
					{ messageId: streamedIds()[1], text: 'two', sendDate: jasmine.any(Number) }
				]);
			});

			it('forgets the unconfirmed messages when the participant loses chatWrite', async () => {
				saveSocket.serverAccepts();
				await service.sendMessage('hello');

				chatInput.set(false);
				TestBed.tick();
				saveSocket.serverAccepts();
				jasmine.clock().tick(60_000);
				await settle();

				expect(saveSocket.sent.length).toBe(1);
			});

			it('forgets the unconfirmed messages when the participant loses chatRead', async () => {
				saveSocket.serverAccepts();
				await service.sendMessage('hello');

				chatPanelButton.set(false);
				TestBed.tick();
				saveSocket.serverAccepts();
				jasmine.clock().tick(60_000);
				await settle();

				expect(saveSocket.sent.length).toBe(1);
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
				start(SAVES);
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
				start(SAVES);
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
				start(SAVES);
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

				expect(sentToTheServer()).toEqual([
					{ messageId: streamedIds()[0], text: 'hello', sendDate: jasmine.any(Number) }
				]);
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
			store(saved('hello', alice), saved('mine', { identity: 'me', name: 'Me', type: MeetParticipantType.USER }));

			start(SAVES_NO_HISTORY);
			await settle();

			expect(getRequest).not.toHaveBeenCalled();
			expect(texts()).toEqual([]);
			expect(state().hasEarlierMessages()).toBeFalse();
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

		it('still sends each message to the server, with an id, until it is confirmed, and still saves', async () => {
			start(SAVES_NO_HISTORY);
			saveSocket.serverAccepts();

			await service.sendMessage('hello');
			const messageId = sendText.calls.argsFor(0)[1].attributes['meet.messageId'];
			jasmine.clock().tick(5_000);
			await settle();
			saveSocket.serverAccepts();

			expect(service.savesChat()).toBeTrue();
			expect(messageId).toEqual(jasmine.any(String));
			expect(saveSocket.sent).toEqual(
				Array(2).fill({ type: 'chat.save', data: { messageId, text: 'hello', sendDate: jasmine.any(Number) } })
			);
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

			service.addRemoteMessage('missed you', alice, { 'meet.messageId': M1 });
			await service.connectionRestored();

			expect(getRequest).not.toHaveBeenCalled();
			expect(texts()).toEqual(['missed you']);
			expect(arrivedLive).toBe(1);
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

			expect(chatMessages().map(({ message, meeting }) => [message, meeting])).toEqual([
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
			expect(state().hasEarlierMessages()).toBeTrue();

			await service.loadEarlier(state());

			expect(texts()).toEqual([
				...Array.from({ length: 15 }, (_, i) => `old-${i + 1}`),
				...Array.from({ length: 10 }, (_, i) => `new-${i + 1}`)
			]);
			expect(state().hasEarlierMessages()).toBeFalse();
		});

		it('shows as the own the messages a member sent in an earlier meeting', async () => {
			store(saved('hello', { identity: 'me', name: 'Me', type: MeetParticipantType.USER }, 'hello', earlier));

			start(SAVES_ALL_MEETINGS);
			await settle();

			expect(chatMessages()[0].isLocal).toBeTrue();
		});

		it("shows the messages an anonymous participant sent in an earlier meeting as another participant's", async () => {
			store(saved('hello', dave, 'hello', earlier));

			start(SAVES_ALL_MEETINGS);
			await settle();

			expect(chatMessages()[0]).toEqual(
				jasmine.objectContaining({ isLocal: false, type: MeetParticipantType.ANONYMOUS })
			);
		});

		it('marks the messages of a sender who no longer has access to the room, in any history', async () => {
			const diego: ChatSender = { identity: 'diego', name: 'Diego', type: MeetParticipantType.USER };
			store(
				saved('see you', diego, 'see you', {
					sender: {
						participantIdentity: 'diego',
						participantName: 'Diego',
						type: MeetParticipantType.IDENTIFIED_GUEST,
						formerMember: true
					}
				}),
				saved('welcome', alice)
			);

			start(SAVES);
			await settle();

			expect(chatMessages().map(({ message, formerMember }) => [message, formerMember])).toEqual([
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

			expect(chatMessages()).toEqual([
				{
					isLocal: false,
					participantName: '',
					message: 'The session ends in 5 minutes',
					sentAt: jasmine.any(Number),
					messageId: 's1',
					system: true
				}
			]);
			expect(arrivedLive).toBe(1);
		});

		it('shows it once however many times it arrives', () => {
			service.addSystemMessage(systemMessage('hello', 's1'));
			service.addSystemMessage(systemMessage('hello', 's1'));

			expect(texts()).toEqual(['hello']);
			expect(arrivedLive).toBe(1);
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
				chatMessages().map(({ message, system, participantName }) => [message, system, participantName])
			).toEqual([
				['before', undefined, 'Alice'],
				['Recording will start shortly', true, ''],
				['after', undefined, 'Alice']
			]);
			expect(chatMessages()[1].isLocal).toBeFalse();
			expect(arrivedLive).toBe(0);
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
			service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });

			expect(announcement().title).toBeUndefined();
			expect(announcement().preview).toBeUndefined();
			expect(announcement().placement).toBeUndefined();
		});

		it('replaces the notification on screen like a newer message does', () => {
			service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });
			service.addSystemMessage(systemMessage('Notice', 's1'));

			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(NOTICE_ID);
			expect(notificationService.showNotification).toHaveBeenCalledTimes(2);
		});

		it('raises no notification with the panel open, and still shows the message', () => {
			panelOpened.set(true);

			service.addSystemMessage(systemMessage('hello', 's1'));

			expect(texts()).toEqual(['hello']);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
		});

		it('keeps one that arrives before the chat appears and shows it quietly once it does', () => {
			chatPanelButton.set(false);
			TestBed.tick();

			service.addSystemMessage(systemMessage('early', 's1'));
			expect(chatMessages()).toEqual([]);

			chatPanelButton.set(true);
			TestBed.tick();

			expect(texts()).toEqual(['early']);
			expect(arrivedLive).toBe(0);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
		});

		it('raises no notice while the connection is lost', () => {
			service.connectionLost();

			service.addSystemMessage(systemMessage('meanwhile', 's1'));

			expect(texts()).toEqual(['meanwhile']);
			expect(arrivedLive).toBe(0);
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
			service.addRemoteMessage('from alice', alice, { 'meet.messageId': namedIdOf('a1') });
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
			service.addRemoteMessage('forwarded', alice, {
				'meet.messageId': namedIdOf('f1'),
				'meet.forwarded': 'true'
			});

			expect(received).toEqual([]);
		});

		it('never include one held until the chat appears', () => {
			chatPanelButton.set(false);
			TestBed.tick();
			service.addRemoteMessage('early', alice, { 'meet.messageId': namedIdOf('e1') });
			service.addSystemMessage(systemMessage('early notice', 's1'));

			chatPanelButton.set(true);
			TestBed.tick();

			expect(texts()).toEqual(['early', 'early notice']);
			expect(received).toEqual([]);
		});

		it('never include the ones received or recovered after a connection loss', async () => {
			service.connectionLost();
			service.addRemoteMessage('meanwhile', alice, { 'meet.messageId': M1 });
			store(saved('missed', alice, M2));

			await service.connectionRestored();

			expect(texts()).toEqual(['missed', 'meanwhile']);
			expect(received).toEqual([]);
		});

		it('include a message shown once only', () => {
			service.addRemoteMessage('hello', alice, { 'meet.messageId': namedIdOf('a1') });
			service.addRemoteMessage('hello', alice, { 'meet.messageId': namedIdOf('a1') });

			expect(receivedTexts()).toEqual(['hello']);
		});

		it('play the message sound while the chat is closed and not while it is open', () => {
			const play = spyOn(HTMLMediaElement.prototype, 'play').and.resolveTo();

			service.addRemoteMessage('closed', alice, { 'meet.messageId': namedIdOf('a1') });
			expect(play).toHaveBeenCalledTimes(1);

			panelOpened.set(true);
			service.addRemoteMessage('open', alice, { 'meet.messageId': namedIdOf('a2') });
			expect(play).toHaveBeenCalledTimes(1);
		});

		it('carry the id of a message sent in a meeting that does not save its chat', async () => {
			TestBed.resetTestingModule();
			configure();
			start(DOES_NOT_SAVE);
			service.newMessage$.subscribe((message) => received.push(message));

			await service.sendMessage('hello');

			expect(received[0].messageId).toMatch(/^me:[0-9a-f]{8}-/);
		});
	});
	describe('mentions', () => {
		const bob: ChatSender = { identity: 'bob', name: 'Bob', type: MeetParticipantType.USER };
		const me: MeetChatMessageMention = { type: 'participant', participantIdentity: 'me', participantName: 'Me' };
		const luis: MeetChatMessageMention = {
			type: 'participant',
			participantIdentity: 'luis',
			participantName: 'Luis Gil'
		};
		const everyone: MeetChatMessageMention = { type: 'all' };
		const arrives = (mentions: unknown, messageId = M1, sender = alice) =>
			service.addRemoteMessage('@Me look', sender, {
				'meet.messageId': messageId,
				...(mentions !== undefined && { 'meet.mentions': JSON.stringify(mentions) })
			});
		const shown = (messageId: string) => chatMessages().find((message) => message.messageId === messageId)!;
		const notices = () => notificationService.showNotification.calls.allArgs().map(([options]) => options);
		const mentionNotice = () => notices().find(({ kind }) => kind === 'chat-mention')!;
		const editStreams = () => sendText.calls.allArgs().filter(([, options]) => options.topic === 'chat.all.edit');
		const sentEdits = () =>
			saveSocket.sent
				.filter(({ type }) => type === 'chat.edit')
				.map(({ data }) => data as Omit<Required<MeetChatEditChange>, 'channel'>);

		describe('in a meeting that does not save its chat', () => {
			beforeEach(() => {
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(DOES_NOT_SAVE);
			});

			describe('travelling with the message', () => {
				it('sends the mentions of a message as an attribute, normalized, and shows the own message with them', async () => {
					await service.sendMessage('@Luis Gil and @all', undefined, [luis, everyone, luis]);

					expect(sendText).toHaveBeenCalledOnceWith('@Luis Gil and @all', {
						topic: 'chat.all.message',
						destinationIdentities: ['reader'],
						attributes: {
							'meet.messageId': jasmine.any(String),
							'meet.sendDate': jasmine.stringMatching(/^\d+$/),
							'meet.mentions': JSON.stringify([luis, everyone])
						}
					});
					expect(chatMessages()[0].mentions).toEqual([luis, everyone]);
				});

				it('keeps no mention of a message when the list holds over 50 entries', async () => {
					await service.sendMessage(
						'hello',
						undefined,
						Array.from({ length: 51 }, (_, i) => ({ ...luis, participantIdentity: `p${i}` }))
					);

					expect(sendText.calls.argsFor(0)[1].attributes).toEqual({
						'meet.messageId': jasmine.any(String),
						'meet.sendDate': jasmine.stringMatching(/^\d+$/)
					});
					expect(chatMessages()[0].mentions).toBeUndefined();
				});

				it('keeps no mention of a message when the list is over 8 KB as JSON', async () => {
					await service.sendMessage(
						'hello',
						undefined,
						Array.from({ length: 30 }, (_, i) => ({
							type: 'participant' as const,
							participantIdentity: `p${i}`,
							participantName: 'n'.repeat(256)
						}))
					);

					expect(sendText.calls.argsFor(0)[1].attributes).toEqual({
						'meet.messageId': jasmine.any(String),
						'meet.sendDate': jasmine.stringMatching(/^\d+$/)
					});
					expect(chatMessages()[0].mentions).toBeUndefined();
				});

				it('sends no attribute for a message without mentions', async () => {
					await service.sendMessage('hello', undefined, []);

					expect(sendText.calls.argsFor(0)[1].attributes).toEqual({
						'meet.messageId': jasmine.any(String),
						'meet.sendDate': jasmine.stringMatching(/^\d+$/)
					});
					expect(chatMessages()[0].mentions).toBeUndefined();
				});

				it('keeps the mentions a received message carries', () => {
					arrives([luis, everyone]);

					expect(shown(M1).mentions).toEqual([luis, everyone]);
				});

				it('keeps the well-formed entries of a list within the limit, once each', () => {
					arrives([
						{ type: 'participant' },
						luis,
						{ type: 'team' },
						luis,
						{ type: 'participant', participantIdentity: 'x', participantName: 'n'.repeat(257) },
						'luis'
					]);

					expect(shown(M1).mentions).toEqual([luis]);
				});

				it('drops the whole list when it holds over 50 entries', () => {
					arrives(Array.from({ length: 51 }, (_, i) => ({ ...luis, participantIdentity: `p${i}` })));

					expect(shown(M1).mentions).toBeUndefined();
				});

				it('drops the whole list when it is over 8 KB as JSON', () => {
					arrives(
						Array.from({ length: 30 }, (_, i) => ({
							type: 'participant',
							participantIdentity: `p${i}`,
							participantName: 'n'.repeat(256)
						}))
					);

					expect(shown(M1).mentions).toBeUndefined();
				});

				it('keeps 50 entries', () => {
					arrives(Array.from({ length: 50 }, (_, i) => ({ ...luis, participantIdentity: `p${i}` })));

					expect(shown(M1).mentions!.length).toBe(50);
				});

				[undefined, 'not json', {}, [], [{ type: 'participant' }]].forEach((mentions) => {
					it(`shows a message whose mentions attribute is ${JSON.stringify(mentions)} as one that mentions nobody`, () => {
						service.addRemoteMessage('hello', alice, {
							'meet.messageId': M1,
							...(mentions !== undefined && {
								'meet.mentions': typeof mentions === 'string' ? mentions : JSON.stringify(mentions)
							})
						});

						expect(shown(M1).mentions).toBeUndefined();
					});
				});
			});

			describe('who is mentioned', () => {
				it('is the local participant when the list names their identity', () => {
					arrives([me]);

					expect(service.mentionsMe(shown(M1))).toBeTrue();
				});

				it('is the local participant when the list holds the meeting', () => {
					arrives([everyone]);

					expect(service.mentionsMe(shown(M1))).toBeTrue();
				});

				it('is not the local participant when the list names another, or no list', () => {
					arrives([luis], M1);
					arrives(undefined, M2);

					expect(service.mentionsMe(shown(M1))).toBeFalse();
					expect(service.mentionsMe(shown(M2))).toBeFalse();
				});

				it('never depends on the text: a text that names the participant mentions nobody', () => {
					service.addRemoteMessage('@Me hello', alice, { 'meet.messageId': M1 });

					expect(service.mentionsMe(shown(M1))).toBeFalse();
				});

				it('is never the sender of the message', async () => {
					await service.sendMessage('@all hello', undefined, [everyone, me]);

					expect(service.mentionsMe(chatMessages()[0])).toBeFalse();
				});

				it('is nobody once the message is deleted', () => {
					arrives([me]);
					service.addRemoteDelete({ messageId: M1, sender: 'alice' }, alice);

					expect(service.mentionsOf(shown(M1))).toBeUndefined();
					expect(service.mentionsMe(shown(M1))).toBeFalse();
				});
			});

			describe('with the chat panel closed', () => {
				it('raises the mention notice, with the text, the sender as set and a field to reply, instead of the new-message notice', () => {
					arrives([me]);

					expect(notices().length).toBe(1);
					expect(mentionNotice()).toEqual(
						jasmine.objectContaining({
							kind: 'chat-mention',
							title: { key: 'PANEL.CHAT.MENTIONED_YOU', params: { name: 'Alice' } },
							message: '@Me look',
							mentions: [me],
							preview: true,
							placement: 'bottom-corner',
							action: jasmine.objectContaining({ label: { key: 'PANEL.CHAT.OPEN_CHAT' } }),
							reply: jasmine.objectContaining({ maxLength: 500 })
						})
					);
					expect(mentionNotice().durationMs).toBeUndefined();
					expect(arrivedLive).toBe(1);
				});

				it('raises it for the whole meeting', () => {
					arrives([everyone]);

					expect(notices().map(({ kind }) => kind)).toEqual(['chat-mention']);
				});

				it('takes the place of the notice of an earlier message', () => {
					arrives(undefined, M1);

					arrives([me], idFor('bob', 2), bob);

					expect(onScreen().map(({ kind }) => kind)).toEqual(['chat-mention']);
				});

				it('shows the sender with the color the meeting gives them, and names them in the field to reply', () => {
					remoteParticipants = [
						{ identity: 'reader', canReadChat: true, name: 'Reader', colorProfile: 'hsl(10, 100%, 80%)' },
						{ identity: 'alice', canReadChat: true, name: 'Alice', colorProfile: 'hsl(200, 100%, 80%)' }
					];

					arrives([me]);

					expect(mentionNotice().avatars).toEqual([{ name: 'Alice', color: 'hsl(200, 100%, 80%)' }]);
					expect(mentionNotice().reply!.placeholder).toEqual({
						key: 'PANEL.CHAT.MENTION_REPLY_PLACEHOLDER',
						params: { name: 'Alice' }
					});
				});

				it('offers no field to reply to a participant who cannot write', () => {
					chatInput.set(false);

					arrives([me]);

					expect(mentionNotice().reply).toBeUndefined();
				});

				it('takes the field to reply away from the notice on screen when chatWrite is revoked, and keeps the rest', () => {
					arrives([me]);
					const { id } = onScreen()[0];

					chatInput.set(false);
					TestBed.tick();

					expect(notificationService.updateNotification).toHaveBeenCalledOnceWith(
						id,
						jasmine.objectContaining({ kind: 'chat-mention', message: '@Me look', mentions: [me] })
					);
					expect(notificationService.updateNotification.calls.mostRecent().args[1].reply).toBeUndefined();
				});

				it('gives the field to reply back to the notice on screen when chatWrite is given back', () => {
					arrives([me]);
					const { id } = onScreen()[0];
					chatInput.set(false);
					TestBed.tick();

					chatInput.set(true);
					TestBed.tick();

					expect(notificationService.updateNotification).toHaveBeenCalledTimes(2);
					expect(notificationService.updateNotification.calls.mostRecent().args[0]).toBe(id);
					expect(notificationService.updateNotification.calls.mostRecent().args[1].reply).toEqual(
						jasmine.objectContaining({ maxLength: 500 })
					);
				});

				it('leaves the field to reply while chatWrite is held', () => {
					arrives([me]);

					TestBed.tick();

					expect(notificationService.updateNotification).not.toHaveBeenCalled();
				});

				it('marks the chat button until the chat opens, which also closes the notice', () => {
					arrives([me]);

					expect(service.hasUnreadMention()).toBeTrue();

					panelOpened.set(true);
					TestBed.tick();

					expect(service.hasUnreadMention()).toBeFalse();
					expect(notificationService.dismissNotification).toHaveBeenCalledWith(NOTICE_ID + 1);
				});

				it('opens the chat with the action of the notice', () => {
					arrives([me]);

					mentionNotice().action!.run();

					expect(togglePanel).toHaveBeenCalledOnceWith('chat');
				});

				it('keeps the mark when the notice is closed with its button', () => {
					arrives([me]);
					onScreen.set([]);

					expect(service.hasUnreadMention()).toBeTrue();
				});

				it('raises no notice for the own message, nor for one that mentions someone else', async () => {
					await service.sendMessage('@Me', undefined, [me]);
					arrives([luis]);

					expect(notices().map(({ kind }) => kind)).toEqual(['chat-message']);
					expect(service.hasUnreadMention()).toBeFalse();
				});

				it('raises no notice for a forwarded message, but highlights it', () => {
					service.addRemoteMessage('@Me forwarded', alice, {
						'meet.messageId': namedIdOf('f1'),
						'meet.forwarded': 'true',
						'meet.mentions': JSON.stringify([me])
					});

					expect(notices()).toEqual([]);
					expect(service.hasUnreadMention()).toBeFalse();
					expect(service.mentionsMe(shown(namedIdOf('f1')))).toBeTrue();
				});

				it('raises no notice for a message held until the chat appears', () => {
					chatPanelButton.set(false);
					TestBed.tick();
					arrives([me]);

					chatPanelButton.set(true);
					TestBed.tick();

					expect(notices()).toEqual([]);
					expect(service.mentionsMe(shown(M1))).toBeTrue();
				});

				describe('replying from the notice', () => {
					it('leaves a reply that could not be sent to the log of the send', async () => {
						arrives([me]);
						sendText.and.rejectWith(new Error('no data channel'));

						mentionNotice().reply!.send('on it');
						await settle();

						expect(sendText).toHaveBeenCalledTimes(1);
					});

					it('sends the text as a reply to that message, closes the mark and the notice and counts that message as read', async () => {
						arrives([me]);
						expect(service.unreadMessages()).toBe(1);
						const unread = arrivedLive;
						const mentioned = notificationService.showNotification.calls.mostRecent().returnValue;

						mentionNotice().reply!.send('on it');
						await settle();

						expect(sendText).toHaveBeenCalledOnceWith('on it', {
							topic: 'chat.all.message',
							destinationIdentities: ['reader'],
							attributes: {
								'meet.messageId': jasmine.any(String),
								'meet.sendDate': jasmine.stringMatching(/^\d+$/),
								'meet.replyToMessageId': M1,
								'meet.replyToParticipantIdentity': 'alice'
							}
						});
						expect(service.hasUnreadMention()).toBeFalse();
						expect(notificationService.dismissNotification).toHaveBeenCalledWith(mentioned);
						expect(chatMessages().at(-1)!.isLocal).toBeTrue();
						expect(arrivedLive).toBe(unread + 1);
						expect(service.unreadMessages()).toBe(0);
					});

					it('sends nothing when chatWrite was revoked after the notice was shown, and still closes the mark', async () => {
						arrives([me]);
						const { send } = mentionNotice().reply!;
						chatInput.set(false);
						TestBed.tick();

						send('on it');
						await settle();

						expect(sendText).not.toHaveBeenCalled();
						expect(service.hasUnreadMention()).toBeFalse();
					});
				});

				describe('while the mention notice is on screen', () => {
					beforeEach(() => {
						arrives([me]);
						notificationService.dismissNotification.calls.reset();
					});

					it('stays when a message that does not mention the participant arrives, which raises no notice or sound and counts', () => {
						const unread = arrivedLive;
						const play = spyOn(HTMLMediaElement.prototype, 'play').and.resolveTo();

						arrives([luis], idFor('bob', 2), bob);

						expect(notices().length).toBe(1);
						expect(notificationService.dismissNotification).not.toHaveBeenCalled();
						expect(play).not.toHaveBeenCalled();
						expect(arrivedLive).toBe(unread + 1);
					});

					it('stays when a system message arrives, which only counts', () => {
						const unread = arrivedLive;

						service.addSystemMessage(systemMessage('maintenance', 's1'));

						expect(notices().length).toBe(1);
						expect(arrivedLive).toBe(unread + 1);
					});

					it('is replaced by the notice of a newer mention', () => {
						const first = notificationService.showNotification.calls.mostRecent().returnValue;

						arrives([everyone], idFor('bob', 2), bob);

						expect(notificationService.dismissNotification).toHaveBeenCalledWith(first);
						expect(notices().map(({ kind }) => kind)).toEqual(['chat-mention', 'chat-mention']);
						expect(mentionNotice().title).toEqual(jasmine.objectContaining({ params: { name: 'Alice' } }));
					});

					it('closes with the deletion of its message, which also takes the message from the unread mentions', () => {
						service.addRemoteDelete({ messageId: M1, sender: 'alice' }, alice);

						expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(NOTICE_ID + 1);
						expect(service.hasUnreadMention()).toBeFalse();
					});

					it('stays when another message is deleted, and so does the mark', () => {
						arrives(undefined, idFor('bob', 2), bob);

						service.addRemoteDelete({ messageId: idFor('bob', 2), sender: 'bob' }, bob);

						expect(notificationService.dismissNotification).not.toHaveBeenCalled();
						expect(service.hasUnreadMention()).toBeTrue();
					});

					it('lets the next plain message raise its notice once it was closed', () => {
						onScreen.set([]);

						arrives(undefined, idFor('bob', 2), bob);

						expect(notices().map(({ kind }) => kind)).toEqual(['chat-mention', 'chat-message']);
					});
				});

				it('keeps the mark while a mention is left unread, however many are deleted', () => {
					arrives([me], M1);
					arrives([me], idFor('bob', 2), bob);

					service.addRemoteDelete({ messageId: idFor('bob', 2), sender: 'bob' }, bob);
					expect(service.hasUnreadMention()).toBeTrue();

					service.addRemoteDelete({ messageId: M1, sender: 'alice' }, alice);
					expect(service.hasUnreadMention()).toBeFalse();
				});
			});

			describe('with the chat panel open', () => {
				beforeEach(() => panelOpened.set(true));

				it('raises no notice and no mark, and the message shows highlighted for the participant', () => {
					arrives([me]);

					expect(notices()).toEqual([]);
					expect(service.hasUnreadMention()).toBeFalse();
					expect(service.mentionsMe(shown(M1))).toBeTrue();
				});
			});

			describe('edited', () => {
				const edit = (messageId: string, text: string, mentions?: unknown) =>
					service.addRemoteEdit({ messageId, text, ...(mentions !== undefined && { mentions }) }, alice);
				let edited: ChatMessageChanged[];

				beforeEach(() => {
					edited = [];
					service.messageUpdated$.subscribe((message) => edited.push(message));
					arrives([luis]);
					notificationService.showNotification.calls.reset();
				});

				it('replaces the mentions of the message with those of the edit', () => {
					edit(M1, '@Me look', [me]);

					expect(service.mentionsOf(shown(M1))).toEqual([me]);
					expect(service.mentionsMe(shown(M1))).toBeTrue();
				});

				it('removes them with an edit that carries none', () => {
					edit(M1, '@Me look again');

					expect(service.mentionsOf(shown(M1))).toBeUndefined();
				});

				it('applies an edit that only changes the mentions, which marks the message edited', () => {
					edit(M1, '@Me look', [me]);

					expect(service.editedAtOf(shown(M1))).toBeDefined();
					expect(edited.length).toBe(1);
					expect(edited[0].mentions).toEqual([me]);
				});

				it('changes nothing for the same text and mentions, whatever the order of their fields and their duplicates', () => {
					edit(M1, '@Me look', [
						{ participantName: 'Luis Gil', participantIdentity: 'luis', type: 'participant' },
						luis
					]);

					expect(service.editedAtOf(shown(M1))).toBeUndefined();
					expect(edited).toEqual([]);
				});

				it('notifies nobody: no notice, no sound, no mark and no unread count', () => {
					const unread = arrivedLive;
					const play = spyOn(HTMLMediaElement.prototype, 'play').and.resolveTo();

					edit(M1, '@Me look', [me]);

					expect(notificationService.showNotification).not.toHaveBeenCalled();
					expect(play).not.toHaveBeenCalled();
					expect(service.hasUnreadMention()).toBeFalse();
					expect(arrivedLive).toBe(unread);
				});

				it('drops an edit whose mentions are over 50, as a list that mentions nobody', () => {
					edit(
						M1,
						'@Me look',
						Array.from({ length: 51 }, (_, i) => ({ ...luis, participantIdentity: `p${i}` }))
					);

					expect(service.mentionsOf(shown(M1))).toBeUndefined();
				});
			});

			describe('edited by the participant', () => {
				beforeEach(async () => {
					await service.sendMessage('@Luis Gil hello', undefined, [luis]);
					sendText.calls.reset();
				});

				const own = () => chatMessages()[0];

				it('sends the whole list after the edit on the edit stream', async () => {
					await service.edit(own(), '@Luis Gil hello again', [luis, everyone]);

					expect(JSON.parse(editStreams()[0][0])).toEqual({
						messageId: own().messageId,
						text: '@Luis Gil hello again',
						mentions: [luis, everyone],
						editDate: jasmine.any(Number)
					});
					expect(service.mentionsOf(own())).toEqual([luis, everyone]);
				});

				it('removes the mentions when the list after the edit holds over 50 entries', async () => {
					await service.edit(
						own(),
						'@Luis Gil hello again',
						Array.from({ length: 51 }, (_, i) => ({ ...luis, participantIdentity: `p${i}` }))
					);

					expect(JSON.parse(editStreams()[0][0]).mentions).toEqual([]);
					expect(service.mentionsOf(own())).toBeUndefined();
				});

				it('removes the mentions when the list after the edit is over 8 KB as JSON', async () => {
					await service.edit(
						own(),
						'@Luis Gil hello again',
						Array.from({ length: 30 }, (_, i) => ({
							type: 'participant' as const,
							participantIdentity: `p${i}`,
							participantName: 'n'.repeat(256)
						}))
					);

					expect(JSON.parse(editStreams()[0][0]).mentions).toEqual([]);
					expect(service.mentionsOf(own())).toBeUndefined();
				});

				it('keeps the mentions when left out, and removes them with an empty list', async () => {
					await service.edit(own(), '@Luis Gil hello again');
					expect(service.mentionsOf(own())).toEqual([luis]);
					expect(JSON.parse(editStreams()[0][0]).mentions).toEqual([luis]);

					await service.edit(own(), '@Luis Gil hello again', []);
					expect(service.mentionsOf(own())).toBeUndefined();
					expect(JSON.parse(editStreams()[1][0]).mentions).toEqual([]);
				});

				it('applies and sends an edit that only changes the mentions', async () => {
					await service.edit(own(), '@Luis Gil hello', [everyone]);

					expect(editStreams().length).toBe(1);
					expect(service.editedAtOf(own())).toBeDefined();
				});

				it('sends nothing for the same text and mentions', async () => {
					await service.edit(own(), '@Luis Gil hello', [luis, luis]);

					expect(editStreams()).toEqual([]);
					expect(service.editedAtOf(own())).toBeUndefined();
				});

				it('emits the mentions after the edit', async () => {
					const edited: ChatMessageChanged[] = [];
					service.messageUpdated$.subscribe((message) => edited.push(message));

					await service.edit(own(), '@Luis Gil hello', [everyone]);

					expect(edited[0].mentions).toEqual([everyone]);
				});
			});
		});

		describe('in a meeting that saves its chat', () => {
			beforeEach(() => {
				jasmine.clock().install();
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
			});

			it('sends the mentions with the copy of the message', async () => {
				start(SAVES);
				saveSocket.serverAccepts();

				await service.sendMessage('@Luis Gil hello', undefined, [luis]);

				expect(saveSocket.sent).toEqual([
					{
						type: 'chat.save',
						data: {
							messageId: jasmine.any(String),
							text: '@Luis Gil hello',
							sendDate: jasmine.any(Number),
							mentions: [luis]
						}
					}
				]);
			});

			it('forwards them with an unconfirmed message to a participant who starts reading', async () => {
				start(SAVES);
				await service.sendMessage('@Luis Gil hello', undefined, [luis]);
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('carol');

				expect(sendText.calls.argsFor(0)[1].attributes).toEqual({
					'meet.messageId': jasmine.any(String),
					'meet.sendDate': jasmine.stringMatching(/^\d+$/),
					'meet.mentions': JSON.stringify([luis]),
					'meet.forwarded': 'true'
				});
			});

			it('sends the whole list of an edit on the connection, an empty one when it removes them', async () => {
				start(SAVES);
				saveSocket.serverAccepts();
				await service.sendMessage('@Luis Gil hello', undefined, [luis]);
				const own = chatMessages()[0];
				saveSocket.serverConfirms(own.messageId!);

				await service.edit(own, '@Luis Gil hello again');
				saveSocket.serverConfirmsChange(sentEdits()[0].changeId);
				await service.edit(own, 'hello again', []);

				expect(sentEdits().map(({ mentions }) => mentions)).toEqual([[luis], []]);
			});

			describe('the history', () => {
				it('gives each message the mentions it was stored with, those of its last edit, and none to a deleted one', async () => {
					store(
						saved('@Me look', alice, M1, { mentions: [me] }),
						saved('@Meeting look', alice, M2, { mentions: [everyone], editDate: 5 }),
						saved('plain', alice, M3)
					);
					start(SAVES);
					await settle();

					expect(service.mentionsOf(shown(M1))).toEqual([me]);
					expect(service.mentionsOf(shown(M2))).toEqual([everyone]);
					expect(service.mentionsOf(shown(M3))).toBeUndefined();
					expect(service.mentionsMe(shown(M1))).toBeTrue();
				});

				it('highlights without raising a notice or the mark', async () => {
					store(saved('@Me look', alice, M1, { mentions: [me] }));
					start(SAVES);
					await settle();

					expect(notices()).toEqual([]);
					expect(service.hasUnreadMention()).toBeFalse();
					expect(arrivedLive).toBe(0);
				});

				it('raises no notice for a mention received while the connection was lost, but highlights it', async () => {
					store(saved('first', alice, M1));
					start(SAVES);
					await settle();

					service.connectionLost();
					arrives([me], M2);

					expect(notices()).toEqual([]);
					expect(service.hasUnreadMention()).toBeFalse();
					expect(service.mentionsMe(shown(M2))).toBeTrue();
				});

				it('gives the messages loaded after a connection loss their mentions, with no notice', async () => {
					store(saved('first', alice, M1));
					start(SAVES);
					await settle();

					service.connectionLost();
					store(saved('@Me look', alice, M2, { mentions: [me] }));
					await service.connectionRestored();

					expect(service.mentionsMe(shown(M2))).toBeTrue();
					expect(notices()).toEqual([]);
				});
			});
		});
	});

	describe('reactions', () => {
		const bob: ChatSender = { identity: 'bob', name: 'Bob', type: MeetParticipantType.USER };
		const change = (reaction: MeetReaction, remove = false, messageId = M1): MeetChatReactionChange => ({
			messageId,
			sender: 'alice',
			reaction,
			remove
		});
		const shown = (messageId = M1) => chatMessages().find((message) => message.messageId === messageId)!;
		const reactionsOfReady = (messageId = M1) => service.reactionsOf(shown(messageId));
		const namesOf = (reaction: MeetReaction, messageId = M1) =>
			reactionsOfReady(messageId)
				.find((entry) => entry.reaction === reaction)
				?.participants.map(({ participantName }) => participantName);
		const reactionStreams = () =>
			sendText.calls.allArgs().filter(([, options]) => options.topic === 'chat.all.reaction');
		const sentChanges = () =>
			saveSocket.sent
				.filter(({ type }) => type === 'chat.react')
				.map(({ data }) => data as MeetChatReactionChange);
		let changed: ChatMessageChanged[];

		const subscribe = () => {
			changed = [];
			service.reactionsChanged$.subscribe((reactions) => changed.push(reactions));
		};

		describe('in a meeting that does not save its chat', () => {
			beforeEach(() => {
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(DOES_NOT_SAVE);
				subscribe();
				service.addRemoteMessage('ready?', alice, { 'meet.messageId': M1 });
			});

			it('applies the own reaction at once, tells the readers on the reaction topic and emits the change', async () => {
				await service.react(shown(), MeetReaction.THUMBS_UP, false);

				expect(reactionsOfReady()).toEqual([
					{
						reaction: MeetReaction.THUMBS_UP,
						participants: [{ participantIdentity: 'me', participantName: 'Me' }]
					}
				]);
				expect(sendText).toHaveBeenCalledOnceWith(JSON.stringify(change(MeetReaction.THUMBS_UP)), {
					topic: 'chat.all.reaction',
					destinationIdentities: ['reader']
				});
				expect(changed).toEqual([{ message: shown(), text: 'ready?', reactions: reactionsOfReady() }]);
			});

			it('keeps the own reaction nameless when the participant has no name', async () => {
				myName = undefined;

				await service.react(shown(), MeetReaction.THUMBS_UP, false);

				expect(reactionsOfReady()[0].participants).toEqual([{ participantIdentity: 'me' }]);
				expect(Object.keys(changed[0].reactions[0].participants[0])).toEqual(['participantIdentity']);
			});

			it('sends nothing to the server and opens no connection', async () => {
				await service.react(shown(), MeetReaction.THUMBS_UP, false);
				TestBed.tick();

				expect(saveSocket.connect).not.toHaveBeenCalled();
				expect(saveSocket.sent).toEqual([]);
			});

			it('does nothing for a reaction the participant already has, or for removing one they do not have', async () => {
				await service.react(shown(), MeetReaction.THUMBS_UP, true);
				await service.react(shown(), MeetReaction.THUMBS_UP, false);
				sendText.calls.reset();
				changed.length = 0;

				await service.react(shown(), MeetReaction.THUMBS_UP, false);

				expect(sendText).not.toHaveBeenCalled();
				expect(changed).toEqual([]);
				expect(namesOf(MeetReaction.THUMBS_UP)).toEqual(['Me']);
			});

			it('removes the own reaction, and the reaction with it when it was the last one', async () => {
				await service.react(shown(), MeetReaction.THUMBS_UP, false);
				await service.react(shown(), MeetReaction.THUMBS_UP, true);

				expect(reactionsOfReady()).toEqual([]);
				expect(changed.at(-1)).toEqual({ message: shown(), text: 'ready?', reactions: [] });
				expect(JSON.parse(reactionStreams().at(-1)![0])).toEqual(change(MeetReaction.THUMBS_UP, true));
			});

			it('toggles a reaction, removing it when the participant has it', async () => {
				await service.toggleReaction(shown(), MeetReaction.RED_HEART);
				expect(service.hasReacted(shown(), MeetReaction.RED_HEART)).toBeTrue();

				await service.toggleReaction(shown(), MeetReaction.RED_HEART);
				expect(service.hasReacted(shown(), MeetReaction.RED_HEART)).toBeFalse();
			});

			it('keeps one entry per reaction, in the order each was first used, with who reacted in order', async () => {
				service.addRemoteReaction(change(MeetReaction.RED_HEART), bob);
				await service.react(shown(), MeetReaction.THUMBS_UP, false);
				service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
				service.addRemoteReaction(change(MeetReaction.RED_HEART), dave);

				expect(reactionsOfReady()).toEqual([
					{
						reaction: MeetReaction.RED_HEART,
						participants: [
							{ participantIdentity: 'bob', participantName: 'Bob' },
							{ participantIdentity: 'dave-1', participantName: 'Dave' }
						]
					},
					{
						reaction: MeetReaction.THUMBS_UP,
						participants: [
							{ participantIdentity: 'me', participantName: 'Me' },
							{ participantIdentity: 'bob', participantName: 'Bob' }
						]
					}
				]);
			});

			it('refuses a participant without chatWrite, a system message and a notice', async () => {
				service.addSystemMessage(systemMessage('notice', 's1'));
				chatInput.set(false);
				TestBed.tick();

				await service.react(shown(), MeetReaction.THUMBS_UP, false);
				chatInput.set(true);
				TestBed.tick();
				await service.react(shown('s1'), MeetReaction.THUMBS_UP, false);
				await service.react(
					{ isLocal: false, participantName: '', message: '', sentAt: 0, notice: 'different-key' },
					MeetReaction.THUMBS_UP,
					false
				);

				expect(sendText).not.toHaveBeenCalled();
				expect(changed).toEqual([]);
			});

			it('applies the reaction of another participant under the name the browser shows for them, and emits it', () => {
				service.addRemoteReaction(change(MeetReaction.CLAPPING_HANDS), bob);

				expect(namesOf(MeetReaction.CLAPPING_HANDS)).toEqual(['Bob']);
				expect(changed).toEqual([{ message: shown(), text: 'ready?', reactions: reactionsOfReady() }]);
			});

			it('keeps a participant without a name nameless', () => {
				service.addRemoteReaction(change(MeetReaction.THUMBS_UP), {
					identity: 'guest-7',
					type: MeetParticipantType.ANONYMOUS
				});

				expect(reactionsOfReady()[0].participants).toEqual([{ participantIdentity: 'guest-7' }]);
				expect(Object.keys(changed[0].reactions[0].participants[0])).toEqual(['participantIdentity']);
			});

			it('changes nothing, and emits nothing, for a reaction already there or one removed that is not', () => {
				service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
				changed.length = 0;

				service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
				service.addRemoteReaction(change(MeetReaction.THUMBS_DOWN, true), bob);
				service.addRemoteReaction(change(MeetReaction.THUMBS_UP, true), dave);

				expect(namesOf(MeetReaction.THUMBS_UP)).toEqual(['Bob']);
				expect(changed).toEqual([]);
			});

			it('removes the reaction of another participant', () => {
				service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
				service.addRemoteReaction(change(MeetReaction.THUMBS_UP, true), bob);

				expect(reactionsOfReady()).toEqual([]);
				expect(changed.at(-1)).toEqual({ message: shown(), text: 'ready?', reactions: [] });
			});

			it('drops a change for a message the chat does not show, for a system message and for a value that is not a reaction', () => {
				service.addSystemMessage(systemMessage('notice', 's1'));

				service.addRemoteReaction(change(MeetReaction.THUMBS_UP, false, namedIdOf('unknown')), bob);
				service.addRemoteReaction({ ...change(MeetReaction.THUMBS_UP, false, 's1'), sender: 'system' }, bob);
				service.addRemoteReaction({ ...change(MeetReaction.THUMBS_UP), reaction: '👍' }, bob);
				service.addRemoteReaction({ ...change(MeetReaction.THUMBS_UP), remove: 'no' }, bob);
				service.addRemoteReaction(null, bob);
				service.addRemoteReaction('thumbs_up', bob);
				service.addRemoteMessage('unknown', alice, { 'meet.messageId': namedIdOf('unknown') });

				expect(reactionsOfReady()).toEqual([]);
				expect(service.reactionsOf(shown('s1'))).toEqual([]);
				expect(service.reactionsOf(shown(namedIdOf('unknown')))).toEqual([]);
				expect(changed).toEqual([]);
			});

			it('applies a forwarded change without emitting it', () => {
				service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob, true);

				expect(namesOf(MeetReaction.THUMBS_UP)).toEqual(['Bob']);
				expect(changed).toEqual([]);
			});

			it('raises no notice, sound or unread count', () => {
				const unread = arrivedLive;
				notificationService.showNotification.calls.reset();

				service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);

				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(arrivedLive).toBe(unread);
			});

			it('drops a change received before the chat is shown, as no history is coming', () => {
				chatPanelButton.set(false);
				TestBed.tick();

				service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
				chatPanelButton.set(true);
				TestBed.tick();

				expect(reactionsOfReady()).toEqual([]);
			});

			it('drops a change for a message that arrives afterwards', () => {
				service.addRemoteReaction(change(MeetReaction.THUMBS_UP, false, M2), bob);
				service.addRemoteMessage('later', alice, { 'meet.messageId': M2 });

				expect(reactionsOfReady(M2)).toEqual([]);
			});
		});

		describe('in a meeting that saves its chat', () => {
			beforeEach(async () => {
				jasmine.clock().install();
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(SAVES);
				await settle();
				subscribe();
				service.addRemoteMessage('ready?', alice, { 'meet.messageId': M1 });
			});

			describe('holding the history back', () => {
				it('keeps a change received before the first page until it is in place, and then applies it without emitting it', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('ready?', alice, M1));
					start(SAVES);
					subscribe();

					service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
					expect(chatMessages()).toEqual([]);

					await settle();

					expect(namesOf(MeetReaction.THUMBS_UP)).toEqual(['Bob']);
					expect(changed).toEqual([]);
				});

				it('drops a change received before the first page for a message that is not in it', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('ready?', alice, M1));
					start(SAVES);

					service.addRemoteReaction(change(MeetReaction.THUMBS_UP, false, M0), bob);
					await settle();
					service.addRemoteMessage('m0 now', alice, { 'meet.messageId': M0 });

					expect(reactionsOfReady(M0)).toEqual([]);
				});

				it('applies a change at once to a message shown once the history is in place, and drops one for a message it does not show', () => {
					service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
					service.addRemoteReaction(change(MeetReaction.THUMBS_UP, false, namedIdOf('unknown')), bob);
					service.addRemoteMessage('unknown', alice, { 'meet.messageId': namedIdOf('unknown') });

					expect(namesOf(MeetReaction.THUMBS_UP)).toEqual(['Bob']);
					expect(reactionsOfReady(namedIdOf('unknown'))).toEqual([]);
					expect(changed.length).toBe(1);
				});

				it('keeps a change received while the chat is not shown until the history reloads, then applies it quietly', async () => {
					chatPanelButton.set(false);
					TestBed.tick();
					store(saved('ready?', alice, M1));
					notificationService.showNotification.calls.reset();

					service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
					expect(reactionsOfReady()).toEqual([]);

					chatPanelButton.set(true);
					TestBed.tick();
					await settle();

					expect(namesOf(MeetReaction.THUMBS_UP)).toEqual(['Bob']);
					expect(changed).toEqual([]);
					expect(notificationService.showNotification).not.toHaveBeenCalled();
				});

				it('keeps a change received during a connection gap until the reload, then applies it quietly', async () => {
					store(saved('ready?', alice, M1));
					service.connectionLost();

					service.addRemoteReaction(change(MeetReaction.THUMBS_UP), bob);
					expect(reactionsOfReady()).toEqual([]);

					await service.connectionRestored();

					expect(namesOf(MeetReaction.THUMBS_UP)).toEqual(['Bob']);
					expect(changed).toEqual([]);
				});
			});

			describe('the history', () => {
				it('serves the reactions of the messages of the first page, and of the earlier ones', async () => {
					TestBed.resetTestingModule();
					configure();
					store(
						saved('first', alice, M1, {
							reactions: [
								{
									reaction: MeetReaction.RED_HEART,
									participants: [{ participantIdentity: 'bob', participantName: 'Bob' }]
								}
							]
						})
					);

					for (let i = 2; i <= 25; i++) store(saved(`message-${i}`, alice, idFor('alice', i)));

					start(SAVES);
					await settle();
					await service.loadEarlier(state());

					expect(namesOf(MeetReaction.RED_HEART)).toEqual(['Bob']);
				});

				it('emits nothing for the reactions it loads', async () => {
					TestBed.resetTestingModule();
					configure();
					store(
						saved('first', alice, M1, {
							reactions: [
								{
									reaction: MeetReaction.RED_HEART,
									participants: [{ participantIdentity: 'bob', participantName: 'Bob' }]
								}
							]
						})
					);
					start(SAVES);
					subscribe();
					await settle();

					expect(changed).toEqual([]);
				});

				it('names the meeting of an earlier message in the event of a change to it', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('hello', alice, 'h1', { meetingId: 'RM_0' }));
					start(SAVES_ALL_MEETINGS);
					subscribe();
					await settle();

					service.addRemoteReaction(change(MeetReaction.RED_HEART, false, 'h1'), bob);

					expect(changed).toEqual([
						{ message: shown('h1'), text: 'hello', reactions: service.reactionsOf(shown('h1')) }
					]);
					expect(changed[0].message.meeting).toEqual(jasmine.objectContaining({ id: 'RM_0' }));
				});

				it('gives every message of the pages a reload fetches the reactions the server serves, the shown ones included, and the own unconfirmed changes on top', async () => {
					TestBed.resetTestingModule();
					configure();
					remoteParticipants = [{ identity: 'reader', canReadChat: true }];
					const reactionsOfBob = (...reaction: MeetReaction[]) =>
						reaction.map((entry) => ({
							reaction: entry,
							participants: [{ participantIdentity: 'bob', participantName: 'Bob' }]
						}));
					store(
						saved('first', alice, M1, { reactions: reactionsOfBob(MeetReaction.THUMBS_UP) }),
						saved('second', alice, M2, { reactions: reactionsOfBob(MeetReaction.THUMBS_DOWN) })
					);
					start(SAVES);
					await settle();
					saveSocket.serverAccepts();
					service.connectionLost();
					stored[0] = saved('first', alice, M1);
					stored[1] = saved('second', alice, M2, { reactions: reactionsOfBob(MeetReaction.RED_HEART) });
					await service.react(shown(M2), MeetReaction.CLAPPING_HANDS, false);

					await service.connectionRestored();

					expect(reactionsOfReady(M1)).toEqual([]);
					expect(reactionsOfReady(M2).map(({ reaction }) => reaction)).toEqual([
						MeetReaction.RED_HEART,
						MeetReaction.CLAPPING_HANDS
					]);
				});
			});

			describe('saving the own changes', () => {
				const openConnection = () => {
					saveSocket.serverAccepts();
					saveSocket.answered.calls.reset();
				};

				const ready = () => shown();

				it('opens the saving connection at the first reaction, not before', async () => {
					TestBed.tick();
					expect(saveSocket.connect).not.toHaveBeenCalled();

					await service.react(ready(), MeetReaction.THUMBS_UP, false);
					TestBed.tick();

					expect(saveSocket.connect).toHaveBeenCalledOnceWith(
						{ name: 'roomMemberToken', value: 'token-1' },
						{ openedBy: 'chat.ready' }
					);
				});

				it('sends the change on the connection with an identifier, once the server accepts it', async () => {
					await service.react(ready(), MeetReaction.THUMBS_UP, false);
					expect(saveSocket.sent).toEqual([]);

					openConnection();

					expect(sentChanges()).toEqual([
						{ ...change(MeetReaction.THUMBS_UP), changeId: jasmine.stringMatching(/^[0-9a-f-]{36}$/) }
					]);
					expect(JSON.parse(reactionStreams()[0][0])).toEqual(change(MeetReaction.THUMBS_UP));
				});

				it('stops sending the change once the server confirms it', async () => {
					openConnection();
					await service.react(ready(), MeetReaction.THUMBS_UP, false);

					saveSocket.serverConfirmsChange(sentChanges()[0].changeId!);
					jasmine.clock().tick(60_000);
					await settle();

					expect(saveSocket.sent.length).toBe(1);
					expect(saveSocket.answered).toHaveBeenCalledTimes(1);
				});

				it('sends it again, with the same identifier, on a connection opened again when it is not confirmed in 5 seconds', async () => {
					openConnection();
					await service.react(ready(), MeetReaction.THUMBS_UP, false);

					jasmine.clock().tick(5_000);
					await settle();
					expect(saveSocket.reopen).toHaveBeenCalledTimes(1);
					openConnection();

					const [first, second] = sentChanges();

					expect(sentChanges().length).toBe(2);
					expect(second.changeId).toBe(first.changeId!);
				});

				it('sends messages and changes one at a time, in the order they were made', async () => {
					openConnection();
					await service.sendMessage('one');
					await service.react(ready(), MeetReaction.THUMBS_UP, false);
					await service.sendMessage('two');
					const [one, two] = sendText.calls
						.allArgs()
						.filter(([, options]) => options.topic === 'chat.all.message')
						.map(([, options]) => options.attributes['meet.messageId']);
					expect(saveSocket.sent.map(({ type }) => type)).toEqual(['chat.save']);

					saveSocket.serverConfirms(one);
					expect(saveSocket.sent.map(({ type }) => type)).toEqual(['chat.save', 'chat.react']);

					saveSocket.serverConfirmsChange(sentChanges()[0].changeId!);
					expect(saveSocket.sent.at(-1)).toEqual({
						type: 'chat.save',
						data: { messageId: two, text: 'two', sendDate: jasmine.any(Number) }
					});
				});

				describe('when the server has not stored the message yet', () => {
					beforeEach(async () => {
						openConnection();
						await service.react(ready(), MeetReaction.THUMBS_UP, false);
					});

					const changeId = (index = 0) => sentChanges()[index].changeId!;

					it('counts the answer, and sends the own messages that were waiting behind the change', async () => {
						await service.sendMessage('mine');
						expect(saveSocket.sent.map(({ type }) => type)).toEqual(['chat.react']);

						saveSocket.serverHasNotStored(changeId());

						expect(saveSocket.answered).toHaveBeenCalledTimes(1);
						expect(saveSocket.sent.at(-1)).toEqual({
							type: 'chat.save',
							data: { messageId: jasmine.any(String), text: 'mine', sendDate: jasmine.any(Number) }
						});
					});

					it('sends the change again every 5 seconds, alone, once nothing else is on the server', async () => {
						saveSocket.serverHasNotStored(changeId());
						jasmine.clock().tick(4_999);
						expect(sentChanges().length).toBe(1);

						jasmine.clock().tick(1);
						expect(sentChanges().length).toBe(2);
						expect(sentChanges()[1]).toEqual(sentChanges()[0]);

						saveSocket.serverHasNotStored(changeId());
						jasmine.clock().tick(5_000);

						expect(sentChanges().length).toBe(3);
					});

					it('stops sending a parked change once the server confirms it', async () => {
						saveSocket.serverHasNotStored(changeId());
						jasmine.clock().tick(5_000);

						saveSocket.serverConfirmsChange(changeId());
						jasmine.clock().tick(60_000);

						expect(sentChanges().length).toBe(2);
					});

					it('does not send it while a message of the participant is on the server, but once that one is confirmed', async () => {
						saveSocket.serverHasNotStored(changeId());
						jasmine.clock().tick(1_000);
						await service.sendMessage('mine');
						const messageId = sendText.calls.mostRecent().args[1].attributes['meet.messageId'];

						jasmine.clock().tick(4_000);
						expect(sentChanges().length).toBe(1);

						saveSocket.serverConfirms(messageId);
						jasmine.clock().tick(5_000);

						expect(sentChanges().length).toBe(2);
					});

					it('holds a message sent while a parked change is on the server until the server answers it', async () => {
						saveSocket.serverHasNotStored(changeId());
						jasmine.clock().tick(5_000);

						await service.sendMessage('mine');
						expect(saveSocket.sent.map(({ type }) => type)).toEqual(['chat.react', 'chat.react']);

						saveSocket.serverHasNotStored(changeId());

						expect(saveSocket.sent.at(-1)).toEqual({
							type: 'chat.save',
							data: { messageId: jasmine.any(String), text: 'mine', sendDate: jasmine.any(Number) }
						});
					});

					it('does not hold messages back behind a retry the server never answers: the connection opens again', async () => {
						saveSocket.serverHasNotStored(changeId());
						jasmine.clock().tick(5_000);
						await service.sendMessage('mine');

						jasmine.clock().tick(5_000);
						expect(saveSocket.reopen).toHaveBeenCalledTimes(1);
						openConnection();

						expect(saveSocket.sent.at(-1)).toEqual({
							type: 'chat.save',
							data: { messageId: jasmine.any(String), text: 'mine', sendDate: jasmine.any(Number) }
						});
					});

					it('parks a later change of the same message behind it, unsent, so the server applies them in order', async () => {
						saveSocket.serverHasNotStored(changeId());

						await service.react(ready(), MeetReaction.THUMBS_UP, true);
						expect(sentChanges().length).toBe(1);

						jasmine.clock().tick(5_000);
						expect(sentChanges().map(({ remove }) => remove)).toEqual([false, false]);

						saveSocket.serverConfirmsChange(changeId());
						jasmine.clock().tick(5_000);

						expect(sentChanges().map(({ remove }) => remove)).toEqual([false, false, true]);
					});

					it('parks with it the later changes of the same message already waiting in the queue', async () => {
						await service.react(ready(), MeetReaction.THUMBS_UP, true);
						expect(sentChanges().length).toBe(1);

						saveSocket.serverHasNotStored(changeId());
						expect(sentChanges().length).toBe(1);

						jasmine.clock().tick(5_000);
						saveSocket.serverConfirmsChange(changeId());
						jasmine.clock().tick(5_000);

						expect(sentChanges().map(({ remove }) => remove)).toEqual([false, false, true]);
					});

					it('goes on to the changes of another message when one that is still not stored comes first', async () => {
						service.addRemoteMessage('second', alice, { 'meet.messageId': M2 });
						await service.react(shown(M2), MeetReaction.RED_HEART, false);
						saveSocket.serverHasNotStored(changeId(0));
						saveSocket.serverHasNotStored(changeId(1));

						jasmine.clock().tick(5_000);
						expect(sentChanges().at(-1)!.messageId).toBe(M1);
						saveSocket.serverHasNotStored(changeId(2));

						jasmine.clock().tick(5_000);

						expect(sentChanges().at(-1)!.messageId).toBe(M2);
					});

					it('forgets the parked changes when the participant leaves', async () => {
						saveSocket.serverHasNotStored(changeId());

						service.clear();
						jasmine.clock().tick(60_000);

						expect(sentChanges().length).toBe(1);
					});

					it('forgets the parked changes when the participant loses chatWrite', async () => {
						saveSocket.serverHasNotStored(changeId());

						chatInput.set(false);
						TestBed.tick();
						jasmine.clock().tick(60_000);

						expect(sentChanges().length).toBe(1);
					});

					it('ignores an answer about a change it does not keep', () => {
						saveSocket.serverHasNotStored('unknown');
						saveSocket.serverConfirmsChange('unknown');
						jasmine.clock().tick(4_000);

						expect(sentChanges().length).toBe(1);
					});
				});

				describe('reaching those who start reading', () => {
					const forwardedReactionsTo = (identity: string) =>
						reactionStreams().filter(([, options]) => options.destinationIdentities[0] === identity);

					it('forwards the unconfirmed messages and then the unconfirmed and parked changes, marked as forwarded', async () => {
						service.addRemoteMessage('second', alice, { 'meet.messageId': M2 });
						openConnection();
						await service.sendMessage('pending');
						await service.react(shown(M2), MeetReaction.RED_HEART, false);
						sendText.calls.reset();

						await service.forwardUnconfirmedTo('carol');

						expect(sendText.calls.allArgs()).toEqual([
							[
								'pending',
								{
									topic: 'chat.all.message',
									destinationIdentities: ['carol'],
									attributes: {
										'meet.messageId': jasmine.any(String),
										'meet.sendDate': jasmine.stringMatching(/^\d+$/),
										'meet.forwarded': 'true'
									}
								}
							],
							[
								JSON.stringify({ ...change(MeetReaction.RED_HEART, false, M2) }),
								{
									topic: 'chat.all.reaction',
									destinationIdentities: ['carol'],
									attributes: { 'meet.forwarded': 'true' }
								}
							]
						]);
					});

					it('forwards a parked change too, and none once they are confirmed', async () => {
						openConnection();
						await service.react(shown(), MeetReaction.THUMBS_UP, false);
						saveSocket.serverHasNotStored(sentChanges()[0].changeId!);
						sendText.calls.reset();

						await service.forwardUnconfirmedTo('carol');
						expect(forwardedReactionsTo('carol').length).toBe(1);

						jasmine.clock().tick(5_000);
						saveSocket.serverConfirmsChange(sentChanges()[0].changeId!);
						sendText.calls.reset();
						await service.forwardUnconfirmedTo('carol');

						expect(sendText).not.toHaveBeenCalled();
					});
				});
			});
		});
	});

	describe('edits', () => {
		const bob: ChatSender = { identity: 'bob', name: 'Bob', type: MeetParticipantType.USER };
		const own = () => chatMessages().find(({ isLocal }) => isLocal)!;
		const shown = (messageId: string) => chatMessages().find((message) => message.messageId === messageId)!;
		const edit = (text: string, messageId = M1): MeetChatEditChange => ({ messageId, text, mentions: [] });
		const editStreams = () => sendText.calls.allArgs().filter(([, options]) => options.topic === 'chat.all.edit');
		const sentEdits = () =>
			saveSocket.sent
				.filter(({ type }) => type === 'chat.edit')
				.map(({ data }) => data as Omit<Required<MeetChatEditChange>, 'channel'>);
		let edited: ChatMessageChanged[];

		const subscribe = () => {
			edited = [];
			service.messageUpdated$.subscribe((message) => edited.push(message));
		};

		describe('in a meeting that does not save its chat', () => {
			beforeEach(async () => {
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(DOES_NOT_SAVE);
				subscribe();
				service.addRemoteMessage('ready?', alice, { 'meet.messageId': M1 });
				await service.sendMessage('see you  at 5');
				sendText.calls.reset();
			});

			it('shows the new text of an own message at once, marks it edited and emits it with the reactions it keeps', async () => {
				const now = spyOn(Date, 'now').and.returnValue(5_000);
				service.addRemoteReaction(
					{ messageId: own().messageId, sender: 'me', reaction: MeetReaction.THUMBS_UP, remove: false },
					bob
				);

				await service.edit(own(), 'see you at 6');

				expect(service.textOf(own())).toBe('see you at 6');
				expect(service.editedAtOf(own())).toBe(5_000);
				expect(service.reactionsOf(own()).map(({ reaction }) => reaction)).toEqual([MeetReaction.THUMBS_UP]);
				expect(edited).toEqual([
					{ message: own(), text: 'see you at 6', editedAt: 5_000, reactions: service.reactionsOf(own()) }
				]);
				expect(now).toHaveBeenCalled();
			});

			it('keeps the place and the identity of the message, and raises no notice, sound or unread count', async () => {
				const before = chatMessages();
				const unread = arrivedLive;
				notificationService.showNotification.calls.reset();

				await service.edit(own(), 'see you at 6');

				expect(chatMessages().length).toBe(before.length);
				expect(chatMessages().every((message, index) => message === before[index])).toBeTrue();
				expect(arrivedLive).toBe(unread);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});

			it('tells the readers on the edit topic with the identifier and the normalized text, and sends nothing to the server', async () => {
				spyOn(Date, 'now').and.returnValue(STAMPED);

				await service.edit(own(), 'see  you at 6');
				TestBed.tick();

				expect(editStreams()).toEqual([
					[
						JSON.stringify({ ...edit('see you at 6', own().messageId), editDate: STAMPED }),
						{ topic: 'chat.all.edit', destinationIdentities: ['reader'] }
					]
				]);
				expect(saveSocket.connect).not.toHaveBeenCalled();
				expect(saveSocket.sent).toEqual([]);
			});

			it('changes nothing, sends nothing and emits nothing for the text the message already has, once spaces collapse', async () => {
				await service.edit(own(), 'see you at 5');
				await service.edit(own(), 'see  you  at  5');

				expect(editStreams()).toEqual([]);
				expect(edited).toEqual([]);
				expect(service.editedAtOf(own())).toBeUndefined();
				expect(service.textOf(own())).toBe('see you at 5');
			});

			it('saves a text without the spaces at its edges, and no change when only they differ', async () => {
				spyOn(Date, 'now').and.returnValue(STAMPED);

				await service.edit(own(), 'see you at 6 @dave ');

				expect(service.textOf(own())).toBe('see you at 6 @dave');
				expect(editStreams()[0][0]).toBe(
					JSON.stringify({ ...edit('see you at 6 @dave', own().messageId), editDate: STAMPED })
				);

				sendText.calls.reset();
				await service.edit(own(), ' see you at 6 @dave ');

				expect(editStreams()).toEqual([]);
			});

			it('refuses a blank text and one of more than 500 characters', async () => {
				await service.edit(own(), '   ');
				await service.edit(own(), '');
				await service.edit(own(), 'a'.repeat(501));

				expect(editStreams()).toEqual([]);
				expect(service.textOf(own())).toBe('see you at 5');

				await service.edit(own(), 'a'.repeat(500));

				expect(service.textOf(own())).toBe('a'.repeat(500));
			});

			it('offers to edit only the messages sent with the current identity, by a participant who may write', async () => {
				service.addSystemMessage(systemMessage('notice', 's1'));

				expect(service.canEdit(own())).toBeTrue();
				expect(service.canEdit(shown(M1))).toBeFalse();
				expect(service.canEdit(shown('s1'))).toBeFalse();
				expect(service.canEdit({ ...own(), identity: 'me-before' })).toBeFalse();

				chatInput.set(false);
				TestBed.tick();

				expect(service.canEdit(own())).toBeFalse();
			});

			it("refuses to edit another participant's message, a system message and a message when the participant cannot write", async () => {
				service.addSystemMessage(systemMessage('notice', 's1'));

				await service.edit(shown(M1), 'changed');
				await service.edit(shown('s1'), 'changed');
				chatInput.set(false);
				TestBed.tick();
				await service.edit(own(), 'changed');

				expect(editStreams()).toEqual([]);
				expect(edited).toEqual([]);
				expect(service.textOf(shown(M1))).toBe('ready?');
				expect(service.textOf(own())).toBe('see you at 5');
			});

			it('applies the edit of another participant to their message, emits it and raises no notice', () => {
				const unread = arrivedLive;
				notificationService.showNotification.calls.reset();
				const now = spyOn(Date, 'now').and.returnValue(7_000);

				service.addRemoteEdit(edit('ready!'), alice);

				expect(service.textOf(shown(M1))).toBe('ready!');
				expect(service.editedAtOf(shown(M1))).toBe(7_000);
				expect(edited.map(({ text, editedAt }) => ({ text, editedAt }))).toEqual([
					{ text: 'ready!', editedAt: 7_000 }
				]);
				expect(edited[0].message).toBe(shown(M1));
				expect(arrivedLive).toBe(unread);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(now).toHaveBeenCalled();
			});

			it('keeps the type of the sender in the message the event carries', () => {
				service.addRemoteMessage('hi', dave, { 'meet.messageId': idFor(dave.identity, 9) });

				service.addRemoteEdit(edit('hello', idFor(dave.identity, 9)), dave);

				expect(edited[0].message.type).toBe(MeetParticipantType.ANONYMOUS);
				expect(own().type).toBe(MeetParticipantType.USER);
			});

			it('keeps the reactions of the message and its place when another participant edits it', () => {
				service.addRemoteReaction(
					{ messageId: M1, sender: 'alice', reaction: MeetReaction.RED_HEART, remove: false },
					bob
				);

				service.addRemoteEdit(edit('ready!'), alice);

				expect(service.reactionsOf(shown(M1)).map(({ reaction }) => reaction)).toEqual([
					MeetReaction.RED_HEART
				]);
				expect(texts()).toEqual(['ready?', 'see you at 5']);
			});

			it('changes nothing and emits nothing when the edit of another participant has the text the message shows', () => {
				service.addRemoteEdit(edit('ready?'), alice);

				expect(service.editedAtOf(shown(M1))).toBeUndefined();
				expect(edited).toEqual([]);
			});

			it('drops an edit by someone who did not send the message, one of a system message, an unknown message and one that is not valid', () => {
				service.addSystemMessage(systemMessage('notice', 's1'));

				service.addRemoteEdit(edit('hijacked'), bob);
				service.addRemoteEdit(edit('hijacked', 's1'), bob);
				service.addRemoteEdit(edit('hijacked', 'unknown'), alice);
				service.addRemoteEdit(edit(''), alice);
				service.addRemoteEdit(edit('   '), alice);
				service.addRemoteEdit(edit('a'.repeat(501)), alice);
				service.addRemoteEdit({ messageId: M1, text: 5 }, alice);
				service.addRemoteEdit({ messageId: 7, text: 'hijacked' }, alice);
				service.addRemoteEdit({ text: 'hijacked' }, alice);
				service.addRemoteEdit(null, alice);
				service.addRemoteEdit('hijacked', alice);

				expect(service.textOf(shown(M1))).toBe('ready?');
				expect(service.textOf(shown('s1'))).toBe('notice');
				expect(edited).toEqual([]);
			});

			it('applies a forwarded edit without emitting it', () => {
				service.addRemoteEdit(edit('ready!'), alice, true);

				expect(service.textOf(shown(M1))).toBe('ready!');
				expect(edited).toEqual([]);
			});

			it('drops an edit received before the chat is shown, as no history is coming', () => {
				chatPanelButton.set(false);
				TestBed.tick();

				service.addRemoteEdit(edit('ready!'), alice);
				chatPanelButton.set(true);
				TestBed.tick();

				expect(service.textOf(shown(M1))).toBe('ready?');
			});

			it('forgets the edits of the meeting it clears', async () => {
				await service.edit(own(), 'see you at 6');

				service.clear();
				service.addRemoteMessage('ready?', alice, { 'meet.messageId': M1 });

				expect(service.editedAtOf(shown(M1))).toBeUndefined();
			});
		});

		describe('in a meeting that saves its chat', () => {
			const openConnection = () => {
				saveSocket.serverAccepts();
				saveSocket.answered.calls.reset();
			};

			beforeEach(async () => {
				jasmine.clock().install();
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(SAVES);
				await settle();
				subscribe();
			});

			describe('holding the history back', () => {
				beforeEach(() => {
					TestBed.resetTestingModule();
					configure();
					store(saved('ready?', alice, M1));
				});

				it('keeps an edit received before the first page until it is in place, and then applies it without emitting it', async () => {
					start(SAVES);
					subscribe();

					service.addRemoteEdit(edit('ready!'), alice);
					expect(chatMessages()).toEqual([]);

					await settle();

					expect(service.textOf(shown(M1))).toBe('ready!');
					expect(service.editedAtOf(shown(M1))).toEqual(jasmine.any(Number));
					expect(edited).toEqual([]);
				});

				it('drops an edit received before the first page for a message that is not in it', async () => {
					start(SAVES);

					service.addRemoteEdit(edit('changed', M0), alice);
					await settle();
					service.addRemoteMessage('m0 now', alice, { 'meet.messageId': M0 });

					expect(service.textOf(shown(M0))).toBe('m0 now');
					expect(service.editedAtOf(shown(M0))).toBeUndefined();
				});

				it('keeps an edit received while the chat is not shown until the history reloads, then applies it quietly', async () => {
					start(SAVES);
					await settle();
					chatPanelButton.set(false);
					TestBed.tick();
					notificationService.showNotification.calls.reset();
					subscribe();

					service.addRemoteEdit(edit('ready!'), alice);
					expect(service.textOf(shown(M1))).toBe('ready?');

					chatPanelButton.set(true);
					TestBed.tick();
					await settle();

					expect(service.textOf(shown(M1))).toBe('ready!');
					expect(edited).toEqual([]);
					expect(notificationService.showNotification).not.toHaveBeenCalled();
				});

				it('keeps an edit received during a connection gap until the reload, then applies it quietly', async () => {
					start(SAVES);
					await settle();
					subscribe();
					service.connectionLost();

					service.addRemoteEdit(edit('ready!'), alice);
					expect(service.textOf(shown(M1))).toBe('ready?');

					await service.connectionRestored();

					expect(service.textOf(shown(M1))).toBe('ready!');
					expect(edited).toEqual([]);
				});
			});

			describe('the history', () => {
				it('serves the edited text and its time for the messages of the first page, and of the earlier ones', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('first', alice, M1, { text: 'first, corrected', editDate: 4_000 }));

					for (let i = 2; i <= 25; i++) store(saved(`message-${i}`, alice, idFor('alice', i)));

					start(SAVES);
					await settle();
					await service.loadEarlier(state());

					expect(service.textOf(shown(M1))).toBe('first, corrected');
					expect(service.editedAtOf(shown(M1))).toBe(4_000);
					expect(service.editedAtOf(shown(M2))).toBeUndefined();
				});

				it('emits nothing for the edits it loads', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('first', alice, M1, { text: 'first, corrected', editDate: 4_000 }));
					start(SAVES);
					subscribe();
					await settle();

					expect(edited).toEqual([]);
				});

				it('names the meeting of an earlier message in the message an edit of it emits', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('hello', alice, 'h1', { meetingId: 'RM_0', meetingStartDate: 12 }));
					start(SAVES_ALL_MEETINGS);
					subscribe();
					await settle();

					service.addRemoteEdit(edit('hello!', 'h1'), alice);

					expect(edited[0].message.meeting).toEqual({ id: 'RM_0', startDate: 12 });
				});

				it('gives every message of the pages a reload fetches the text the server serves, the shown ones included, and the own unconfirmed edits on top', async () => {
					TestBed.resetTestingModule();
					configure();
					const mine: ChatSender = { identity: 'me', name: 'Me', type: MeetParticipantType.USER };
					store(
						saved('first', alice, M1),
						saved('second', alice, M2, { text: 'second, edited', editDate: 1_000 }),
						saved('mine', mine, M3)
					);
					start(SAVES);
					await settle();
					saveSocket.serverAccepts();
					service.connectionLost();
					stored[0] = saved('first', alice, M1, { text: 'first, edited', editDate: 2_000 });
					stored[1] = saved('second', alice, M2, { text: 'second, edited again', editDate: 3_000 });
					await service.edit(shown(M3), 'mine, edited');

					await service.connectionRestored();

					expect(service.textOf(shown(M1))).toBe('first, edited');
					expect(service.editedAtOf(shown(M1))).toBe(2_000);
					expect(service.textOf(shown(M2))).toBe('second, edited again');
					expect(service.editedAtOf(shown(M2))).toBe(3_000);
					expect(service.textOf(shown(M3))).toBe('mine, edited');
				});
			});

			describe('saving the own edits', () => {
				const sendOwn = async (text = 'hello') => {
					openConnection();
					await service.sendMessage(text);
					saveSocket.serverConfirms(own().messageId!);
				};

				it('opens the saving connection at the first edit of a message of an earlier meeting, not before', async () => {
					TestBed.resetTestingModule();
					configure();
					store(
						saved('figures soon', { identity: 'me', name: 'Me', type: MeetParticipantType.USER }, 'h1', {
							meetingId: 'RM_0'
						})
					);
					start(SAVES_ALL_MEETINGS);
					await settle();
					TestBed.tick();
					expect(saveSocket.connect).not.toHaveBeenCalled();

					await service.edit(shown('h1'), 'figures on Monday');
					TestBed.tick();

					expect(saveSocket.connect).toHaveBeenCalledOnceWith(
						{ name: 'roomMemberToken', value: 'token-1' },
						{ openedBy: 'chat.ready' }
					);
				});

				it('sends the edit on the connection with an identifier, once the server accepts it, and not on the stream', async () => {
					await sendOwn();
					sendText.calls.reset();

					await service.edit(own(), 'hello!');

					expect(sentEdits()).toEqual([
						{
							changeId: jasmine.stringMatching(/^[0-9a-f-]{36}$/),
							messageId: own().messageId!,
							text: 'hello!',
							mentions: [],
							editDate: jasmine.any(Number)
						}
					]);
					expect(JSON.parse(editStreams()[0][0])).toEqual({
						messageId: own().messageId,
						text: 'hello!',
						mentions: [],
						editDate: jasmine.any(Number)
					});
				});

				it('stops sending the edit once the server confirms it', async () => {
					await sendOwn();
					await service.edit(own(), 'hello!');

					saveSocket.serverConfirmsChange(sentEdits()[0].changeId);
					jasmine.clock().tick(60_000);
					await settle();

					expect(sentEdits().length).toBe(1);
				});

				it('sends it again, with the same identifier, on a connection opened again when it is not confirmed in 5 seconds', async () => {
					await sendOwn();
					await service.edit(own(), 'hello!');

					jasmine.clock().tick(5_000);
					await settle();
					expect(saveSocket.reopen).toHaveBeenCalledTimes(1);
					openConnection();

					const [first, second] = sentEdits();

					expect(sentEdits().length).toBe(2);
					expect(second.changeId).toBe(first.changeId);
				});

				it('sends an edit of a message still being saved after the message, one at a time', async () => {
					openConnection();
					await service.sendMessage('hello');
					const messageId = own().messageId!;

					await service.edit(own(), 'hello!');
					expect(saveSocket.sent.map(({ type }) => type)).toEqual(['chat.save']);

					saveSocket.serverConfirms(messageId);
					expect(saveSocket.sent.map(({ type }) => type)).toEqual(['chat.save', 'chat.edit']);

					await service.edit(own(), 'hello!!');
					expect(sentEdits().length).toBe(1);

					saveSocket.serverConfirmsChange(sentEdits()[0].changeId);
					expect(sentEdits().map(({ text }) => text)).toEqual(['hello!', 'hello!!']);
				});

				it('sends nothing to the server for an edit that changes nothing', async () => {
					await sendOwn();

					await service.edit(own(), 'hello');

					expect(sentEdits()).toEqual([]);
				});

				describe('when the server has not stored the message yet', () => {
					beforeEach(async () => {
						await sendOwn();
						await service.edit(own(), 'hello!');
					});

					const changeId = () => sentEdits()[0].changeId;

					it('sends the edit again every 5 seconds, alone, and stops once the server confirms it', () => {
						saveSocket.serverHasNotStored(changeId());
						jasmine.clock().tick(5_000);
						expect(sentEdits().length).toBe(2);
						expect(sentEdits()[1]).toEqual(sentEdits()[0]);

						saveSocket.serverConfirmsChange(changeId());
						jasmine.clock().tick(60_000);

						expect(sentEdits().length).toBe(2);
					});

					it('parks a later edit of the same message behind it, unsent, so the server applies them in order', async () => {
						saveSocket.serverHasNotStored(changeId());

						await service.edit(own(), 'hello!!');
						expect(sentEdits().length).toBe(1);

						jasmine.clock().tick(5_000);
						expect(sentEdits().map(({ text }) => text)).toEqual(['hello!', 'hello!']);

						saveSocket.serverConfirmsChange(changeId());
						jasmine.clock().tick(5_000);

						expect(sentEdits().map(({ text }) => text)).toEqual(['hello!', 'hello!', 'hello!!']);
					});

					it('goes on to the own messages that were waiting behind the edit', async () => {
						await service.sendMessage('next');

						saveSocket.serverHasNotStored(changeId());

						expect(saveSocket.sent.at(-1)).toEqual({
							type: 'chat.save',
							data: { messageId: jasmine.any(String), text: 'next', sendDate: jasmine.any(Number) }
						});
					});
				});

				it('forwards an unconfirmed edit to a participant who starts reading the chat, after the unconfirmed messages, marked as forwarded', async () => {
					openConnection();
					spyOn(Date, 'now').and.returnValue(STAMPED);
					await service.sendMessage('hello');
					await service.edit(own(), 'hello!');
					sendText.calls.reset();

					await service.forwardUnconfirmedTo('carol');

					expect(sendText.calls.allArgs()).toEqual([
						[
							'hello',
							{
								topic: 'chat.all.message',
								destinationIdentities: ['carol'],
								attributes: {
									'meet.messageId': own().messageId!,
									'meet.sendDate': jasmine.stringMatching(/^\d+$/),
									'meet.forwarded': 'true'
								}
							}
						],
						[
							JSON.stringify({ ...edit('hello!', own().messageId), editDate: STAMPED }),
							{
								topic: 'chat.all.edit',
								destinationIdentities: ['carol'],
								attributes: { 'meet.forwarded': 'true' }
							}
						]
					]);
				});

				it('forwards no edit once the server confirmed it', async () => {
					await sendOwn();
					await service.edit(own(), 'hello!');
					saveSocket.serverConfirmsChange(sentEdits()[0].changeId);
					sendText.calls.reset();

					await service.forwardUnconfirmedTo('carol');

					expect(sendText).not.toHaveBeenCalled();
				});
			});
		});
	});
	describe('deletions', () => {
		const bob: ChatSender = { identity: 'bob', name: 'Bob', type: MeetParticipantType.USER };
		const moderator: ChatSender = { ...bob, identity: 'mod', name: 'Mod', canAdminChat: true };
		const own = () => chatMessages().find(({ isLocal }) => isLocal)!;
		const shown = (messageId: string) => chatMessages().find((message) => message.messageId === messageId)!;
		const deletion = (messageId = M1, sender = 'alice'): MeetChatDeleteChange => ({ messageId, sender });
		const deleteStreams = () =>
			sendText.calls.allArgs().filter(([, options]) => options.topic === 'chat.all.delete');
		const sentDeletions = () =>
			saveSocket.sent
				.filter(({ type }) => type === 'chat.delete')
				.map(({ data }) => data as Omit<Required<MeetChatDeleteChange>, 'channel'>);
		let deleted: ChatMessageDeleted[];

		const subscribe = () => {
			deleted = [];
			service.messageDeleted$.subscribe((message) => deleted.push(message));
		};

		describe('in a meeting that does not save its chat', () => {
			beforeEach(async () => {
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(DOES_NOT_SAVE);
				subscribe();
				service.addRemoteMessage('ready?', alice, { 'meet.messageId': M1 });
				await service.sendMessage('see you at 5');
				sendText.calls.reset();
			});

			it('tells every deletion it accepts as it arrives, whether the chat shows the message or not, and the own ones', async () => {
				const received: { channel: string; key: string }[] = [];

				service.deletionReceived$.subscribe((change) => received.push(change));
				service.addRemoteDelete(deletion('unknown'), moderator);
				service.addRemoteDelete(deletion(M1), bob);
				await service.delete(own());

				expect(received).toEqual([
					{ channel: 'all', key: 'alice|unknown' },
					{ channel: 'all', key: `me|${own().messageId}` }
				]);
			});

			it('shows an own message deleted at once, without text, reactions or edit mark, and emits it', async () => {
				service.addRemoteReaction(
					{ messageId: own().messageId, sender: 'me', reaction: MeetReaction.THUMBS_UP, remove: false },
					bob
				);
				await service.edit(own(), 'see you at 6');
				const now = spyOn(Date, 'now').and.returnValue(5_000);

				await service.delete(own());

				expect(service.isDeleted(own())).toBeTrue();
				expect(service.textOf(own())).toBe('');
				expect(service.reactionsOf(own())).toEqual([]);
				expect(service.editedAtOf(own())).toBeUndefined();
				expect(service.deletionTextKeyOf(own())).toBe('PANEL.CHAT.DELETED');
				expect(deleted).toEqual([
					{
						message: own(),
						deletion: {
							deletedAt: 5_000,
							deletedBy: {
								participantIdentity: 'me',
								participantName: 'Me',
								type: MeetParticipantType.USER
							}
						}
					}
				]);
				expect(now).toHaveBeenCalled();
			});

			it('keeps the place and the sender of the message, and raises no notice, sound or unread count', async () => {
				const before = chatMessages();
				const unread = arrivedLive;
				notificationService.showNotification.calls.reset();

				await service.delete(own());

				expect(chatMessages().every((message, index) => message === before[index])).toBeTrue();
				expect(chatMessages().length).toBe(before.length);
				expect(own().identity).toBe('me');
				expect(arrivedLive).toBe(unread);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});

			it('tells the readers on the delete topic with the identifiers, and sends nothing to the server', async () => {
				spyOn(Date, 'now').and.returnValue(STAMPED);

				await service.delete(own());
				TestBed.tick();

				expect(deleteStreams()).toEqual([
					[
						JSON.stringify({ ...deletion(own().messageId, 'me'), deleteDate: STAMPED }),
						{ topic: 'chat.all.delete', destinationIdentities: ['reader'] }
					]
				]);
				expect(saveSocket.connect).not.toHaveBeenCalled();
				expect(saveSocket.sent).toEqual([]);
			});

			const systemDeletion = (
				messageId: string,
				sender: MeetChatMessage['sender'],
				deleteDate = Date.now()
			): MeetChatMessage => ({
				...systemMessage('', messageId),
				sender,
				deletedBy: { type: 'system' },
				deleteDate
			});

			it("shows a message the integrator deleted as deleted by the system, the own one and another participant's", () => {
				const deleteDate = Date.now();
				const fromAlice = {
					participantIdentity: 'alice',
					participantName: 'Alice',
					type: MeetParticipantType.USER
				};

				service.addSystemDelete(systemDeletion(M1, fromAlice, deleteDate));
				service.addSystemDelete(
					systemDeletion(own().messageId!, {
						participantIdentity: 'me',
						participantName: 'Me',
						type: MeetParticipantType.USER
					})
				);

				expect([service.textOf(shown(M1)), service.textOf(own())]).toEqual(['', '']);
				expect(service.deletionTextKeyOf(shown(M1))).toBe('PANEL.CHAT.DELETED_BY_SYSTEM');
				expect(service.deletionTextKeyOf(own())).toBe('PANEL.CHAT.DELETED_BY_SYSTEM');
				expect(shown(M1).identity).toBe('alice');
				expect(deleted[0]).toEqual({
					message: shown(M1),
					deletion: { deletedAt: deleteDate, deletedBy: { type: 'system' } }
				});
			});

			it('shows a system message the integrator deleted as deleted by the system', () => {
				service.addSystemMessage(systemMessage('notice', 's1'));

				service.addSystemDelete(systemDeletion('s1', { type: 'system' }));

				expect(service.isDeleted(shown('s1'))).toBeTrue();
				expect(service.textOf(shown('s1'))).toBe('');
				expect(service.deletionTextKeyOf(shown('s1'))).toBe('PANEL.CHAT.DELETED_BY_SYSTEM');
				expect(deleted.map(({ message }) => message.messageId)).toEqual(['s1']);
			});

			it('deletes a message once: deleting it again changes nothing and emits nothing', async () => {
				await service.delete(own());
				await service.delete(own());

				expect(deleted.length).toBe(1);
				expect(deleteStreams().length).toBe(1);
			});

			it('offers to delete the own messages sent with the current identity, by a participant who may write', () => {
				expect(service.canDelete(own())).toBeTrue();
				expect(service.canDelete({ ...own(), identity: 'me-before' })).toBeFalse();

				chatInput.set(false);
				TestBed.tick();

				expect(service.canDelete(own())).toBeFalse();
			});

			it("offers to delete another participant's message only with chatAdmin, never a system message", () => {
				service.addSystemMessage(systemMessage('notice', 's1'));

				expect(service.canDelete(shown(M1))).toBeFalse();

				permissions.set({ chatAdmin: true });
				TestBed.tick();

				expect(service.canDelete(shown(M1))).toBeTrue();
				expect(service.canDelete(shown('s1'))).toBeFalse();

				chatInput.set(false);
				TestBed.tick();

				expect(service.canDelete(shown(M1))).toBeFalse();
			});

			it("refuses to delete another participant's message without chatAdmin and a system message with it", async () => {
				service.addSystemMessage(systemMessage('notice', 's1'));

				await service.delete(shown(M1));
				permissions.set({ chatAdmin: true });
				TestBed.tick();
				await service.delete(shown('s1'));

				expect(deleteStreams()).toEqual([]);
				expect(deleted).toEqual([]);
				expect(service.textOf(shown(M1))).toBe('ready?');
				expect(service.textOf(shown('s1'))).toBe('notice');
			});

			it("deletes another participant's message with chatAdmin, and tells a moderator's deletion from the author's", async () => {
				permissions.set({ chatAdmin: true });
				TestBed.tick();

				await service.delete(shown(M1));

				expect(service.deletionTextKeyOf(shown(M1))).toBe('PANEL.CHAT.DELETED_BY_MODERATOR');
				expect(service.deletionOf(shown(M1))?.deletedBy.participantIdentity).toBe('me');
				expect(JSON.parse(deleteStreams()[0][0])).toEqual({
					...deletion(M1, 'alice'),
					deleteDate: jasmine.any(Number)
				});
			});

			it('applies the deletion of a message by its sender, emits it and builds who deleted it from the stream', () => {
				const unread = arrivedLive;
				notificationService.showNotification.calls.reset();
				const now = spyOn(Date, 'now').and.returnValue(7_000);

				service.addRemoteDelete(deletion(), alice);

				expect(service.isDeleted(shown(M1))).toBeTrue();
				expect(service.deletionTextKeyOf(shown(M1))).toBe('PANEL.CHAT.DELETED');
				expect(deleted).toEqual([
					{
						message: shown(M1),
						deletion: {
							deletedAt: 7_000,
							deletedBy: {
								participantIdentity: 'alice',
								participantName: 'Alice',
								type: MeetParticipantType.USER
							}
						}
					}
				]);
				expect(arrivedLive).toBe(unread);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(now).toHaveBeenCalled();
			});

			it('applies the deletion of a moderator, whose type is the one of their stream, anonymous when unknown', () => {
				service.addRemoteDelete(deletion(), moderator);
				service.addRemoteMessage('hi', alice, { 'meet.messageId': M2 });
				service.addRemoteDelete(deletion(M2), { identity: 'mod2', canAdminChat: true });

				expect(service.deletionTextKeyOf(shown(M1))).toBe('PANEL.CHAT.DELETED_BY_MODERATOR');
				expect(deleted[0].deletion.deletedBy).toEqual({
					participantIdentity: 'mod',
					participantName: 'Mod',
					type: MeetParticipantType.USER
				});
				expect(deleted[1].deletion.deletedBy).toEqual({
					participantIdentity: 'mod2',
					type: MeetParticipantType.ANONYMOUS
				});
			});

			it('drops a deletion of someone else without chatAdmin, of a system message, of an unknown message and a malformed one', () => {
				service.addSystemMessage(systemMessage('notice', 's1'));

				service.addRemoteDelete(deletion(), bob);
				service.addRemoteDelete({ messageId: 's1', sender: 'undefined' }, { ...moderator });
				service.addRemoteDelete(deletion('unknown'), moderator);
				service.addRemoteDelete({ messageId: M1 }, alice);
				service.addRemoteDelete({ sender: 'alice' }, alice);
				service.addRemoteDelete({ messageId: 7, sender: 'alice' }, alice);
				service.addRemoteDelete(null, alice);
				service.addRemoteDelete(M1, alice);

				expect(service.isDeleted(shown(M1))).toBeFalse();
				expect(service.isDeleted(shown('s1'))).toBeFalse();
				expect(deleted).toEqual([]);
			});

			it('changes nothing and emits nothing for a deletion of a message that is deleted already', () => {
				service.addRemoteDelete(deletion(), alice);
				service.addRemoteDelete(deletion(), moderator);

				expect(deleted.length).toBe(1);
				expect(service.deletionTextKeyOf(shown(M1))).toBe('PANEL.CHAT.DELETED');
			});

			it('applies a forwarded deletion without emitting it', () => {
				service.addRemoteDelete(deletion(), alice, true);

				expect(service.isDeleted(shown(M1))).toBeTrue();
				expect(deleted).toEqual([]);
			});

			it('drops a deletion received before the chat is shown, as no history is coming', () => {
				chatPanelButton.set(false);
				TestBed.tick();

				service.addRemoteDelete(deletion(), alice);
				chatPanelButton.set(true);
				TestBed.tick();

				expect(service.isDeleted(shown(M1))).toBeFalse();
			});

			it('closes the notice of the message it announces when that message is deleted, and no other', () => {
				service.addRemoteMessage('unread', alice, { 'meet.messageId': M2 });
				service.addRemoteMessage('latest', bob, { 'meet.messageId': idFor('bob', 3) });

				notificationService.dismissNotification.calls.reset();
				service.addRemoteDelete(deletion(M2), alice);
				expect(notificationService.dismissNotification).not.toHaveBeenCalled();

				service.addRemoteDelete(deletion(idFor('bob', 3), 'bob'), bob);
				expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(NOTICE_ID);
			});

			it('leaves a notice that announces another message when a message is deleted', () => {
				service.addRemoteMessage('unread', alice, { 'meet.messageId': M2 });
				notificationService.dismissNotification.calls.reset();

				service.addRemoteDelete(deletion(), alice);

				expect(notificationService.dismissNotification).not.toHaveBeenCalled();
			});

			it('drops an edit and a reaction received after the deletion, and refuses to make the own ones', async () => {
				service.addRemoteDelete(deletion(), alice);
				const reactions: ChatMessageChanged[] = [];
				const edits: ChatMessageChanged[] = [];
				service.reactionsChanged$.subscribe((change) => reactions.push(change));
				service.messageUpdated$.subscribe((edit) => edits.push(edit));

				service.addRemoteEdit({ messageId: M1, text: 'ready!' }, alice);
				service.addRemoteReaction(
					{ messageId: M1, sender: 'alice', reaction: MeetReaction.THUMBS_UP, remove: false },
					bob
				);
				await service.react(shown(M1), MeetReaction.THUMBS_UP, false);

				expect(service.textOf(shown(M1))).toBe('');
				expect(service.reactionsOf(shown(M1))).toEqual([]);
				expect(service.editedAtOf(shown(M1))).toBeUndefined();
				expect(reactions).toEqual([]);
				expect(edits).toEqual([]);
				expect(service.canReactTo(shown(M1))).toBeFalse();
			});

			it('refuses to edit an own message that was deleted', async () => {
				await service.delete(own());
				sendText.calls.reset();

				await service.edit(own(), 'changed');

				expect(service.canEdit(own())).toBeFalse();
				expect(service.editedAtOf(own())).toBeUndefined();
				expect(sendText).not.toHaveBeenCalled();
			});

			it('forgets the deletions of the meeting it clears', async () => {
				await service.delete(own());

				service.clear();
				service.addRemoteMessage('ready?', alice, { 'meet.messageId': M1 });

				expect(service.isDeleted(shown(M1))).toBeFalse();
			});
		});

		describe('in a meeting that saves its chat', () => {
			const openConnection = () => {
				saveSocket.serverAccepts();
				saveSocket.answered.calls.reset();
			};

			beforeEach(async () => {
				jasmine.clock().install();
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(SAVES);
				await settle();
				subscribe();
			});

			describe('holding the history back', () => {
				beforeEach(() => {
					TestBed.resetTestingModule();
					configure();
					store(saved('ready?', alice, M1));
				});

				it('tells a deletion as it arrives, before the chat has its history', () => {
					const received: { channel: string; key: string }[] = [];

					start(SAVES);
					service.deletionReceived$.subscribe((change) => received.push(change));

					service.addRemoteDelete(deletion(M0), alice);

					expect(received).toEqual([{ channel: 'all', key: `alice|${M0}` }]);
				});

				it('keeps a deletion received before the first page until it is in place, and then applies it without emitting it', async () => {
					start(SAVES);
					subscribe();

					service.addRemoteDelete(deletion(), alice);
					expect(chatMessages()).toEqual([]);

					await settle();

					expect(service.isDeleted(shown(M1))).toBeTrue();
					expect(deleted).toEqual([]);
				});

				it('drops a deletion received before the first page for a message that is not in it', async () => {
					start(SAVES);

					service.addRemoteDelete(deletion(M0), alice);
					await settle();
					service.addRemoteMessage('m0 now', alice, { 'meet.messageId': M0 });

					expect(service.isDeleted(shown(M0))).toBeFalse();
				});

				it('keeps a deletion received during a connection gap until the reload, then applies it quietly', async () => {
					start(SAVES);
					await settle();
					subscribe();
					service.connectionLost();

					service.addRemoteDelete(deletion(), alice);
					expect(service.isDeleted(shown(M1))).toBeFalse();

					await service.connectionRestored();

					expect(service.isDeleted(shown(M1))).toBeTrue();
					expect(deleted).toEqual([]);
				});
			});

			describe('the history', () => {
				const deletedBy = {
					participantIdentity: 'mod',
					participantName: 'Mod',
					type: MeetParticipantType.USER
				};

				it('serves a deleted message without text, with who deleted it and when, for the first page and the earlier ones', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('', alice, M1, { deleteDate: 4_000, deletedBy }));

					for (let i = 2; i <= 25; i++) store(saved(`message-${i}`, alice, idFor('alice', i)));

					start(SAVES);
					await settle();
					await service.loadEarlier(state());

					expect(service.textOf(shown(M1))).toBe('');
					expect(service.deletionOf(shown(M1))).toEqual({ deletedAt: 4_000, deletedBy });
					expect(service.deletionTextKeyOf(shown(M1))).toBe('PANEL.CHAT.DELETED_BY_MODERATOR');
					expect(service.isDeleted(shown(M2))).toBeFalse();
				});

				it("tells the author's deletion from a moderator's by who deleted it", async () => {
					TestBed.resetTestingModule();
					configure();
					store(
						saved('', alice, M1, {
							deleteDate: 4_000,
							deletedBy: { participantIdentity: 'alice', type: MeetParticipantType.USER }
						})
					);
					start(SAVES);
					await settle();

					expect(service.deletionTextKeyOf(shown(M1))).toBe('PANEL.CHAT.DELETED');
				});

				it('emits nothing and counts nothing for the deletions it loads', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('', alice, M1, { deleteDate: 4_000, deletedBy }));
					start(SAVES);
					subscribe();
					await settle();

					expect(deleted).toEqual([]);
					expect(arrivedLive).toBe(0);
				});

				it('names the meeting of an earlier message in the message a deletion of it emits', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('hello', alice, 'h1', { meetingId: 'RM_0', meetingStartDate: 12 }));
					start(SAVES_ALL_MEETINGS);
					subscribe();
					await settle();

					service.addRemoteDelete(deletion('h1'), moderator);

					expect(deleted[0].message.meeting).toEqual({ id: 'RM_0', startDate: 12 });
				});

				it('gives every message of the pages a reload fetches the deletion the server serves, the shown ones included, and the own unconfirmed deletions on top', async () => {
					TestBed.resetTestingModule();
					configure();
					const mine: ChatSender = { identity: 'me', name: 'Me', type: MeetParticipantType.USER };
					store(saved('first', alice, M1), saved('second', alice, M2), saved('mine', mine, M3));
					start(SAVES);
					await settle();
					saveSocket.serverAccepts();
					service.connectionLost();
					stored[0] = saved('first', alice, M1);
					stored[1] = saved('', alice, M2, { deleteDate: 3_000, deletedBy });
					await service.delete(shown(M3));

					await service.connectionRestored();

					expect(service.isDeleted(shown(M1))).toBeFalse();
					expect(service.deletionOf(shown(M2))).toEqual({ deletedAt: 3_000, deletedBy });
					expect(service.isDeleted(shown(M3))).toBeTrue();
					expect(service.textOf(shown(M3))).toBe('');
				});

				it('tells the deletions a reload fetches', async () => {
					TestBed.resetTestingModule();
					configure();
					store(saved('first', alice, M1), saved('second', alice, M2));
					start(SAVES);
					await settle();
					service.connectionLost();
					stored[1] = saved('', alice, M2, { deleteDate: 3_000, deletedBy });
					const received: { channel: string; key: string }[] = [];

					service.deletionReceived$.subscribe((change) => received.push(change));
					await service.connectionRestored();

					expect(received).toEqual([{ channel: 'all', key: `alice|${M2}` }]);
				});

				it('drops the own unconfirmed reaction and edit of a message the server serves deleted, which are not sent again', async () => {
					TestBed.resetTestingModule();
					configure();
					const mine: ChatSender = { identity: 'me', name: 'Me', type: MeetParticipantType.USER };
					store(saved('first', alice, M1), saved('mine', mine, M2));
					start(SAVES);
					await settle();
					saveSocket.serverAccepts();
					await service.react(shown(M1), MeetReaction.THUMBS_UP, false);
					await service.edit(shown(M2), 'mine, edited');
					service.connectionLost();
					stored[0] = saved('', alice, M1, { deleteDate: 3_000, deletedBy });
					stored[1] = saved('', mine, M2, { deleteDate: 3_000, deletedBy });

					await service.connectionRestored();
					saveSocket.sent.length = 0;
					saveSocket.serverAccepts();
					jasmine.clock().tick(60_000);

					expect(service.isDeleted(shown(M1))).toBeTrue();
					expect(service.reactionsOf(shown(M1))).toEqual([]);
					expect(service.textOf(shown(M2))).toBe('');
					expect(service.editedAtOf(shown(M2))).toBeUndefined();
					expect(saveSocket.sent.filter(({ type }) => type !== 'chat.delete')).toEqual([]);
				});
			});

			describe('saving the own deletions', () => {
				const sendOwn = async (text = 'hello') => {
					openConnection();
					await service.sendMessage(text);
					saveSocket.serverConfirms(own().messageId!);
				};

				it('opens the saving connection at the first deletion of a message, not before', async () => {
					TestBed.resetTestingModule();
					configure();
					permissions.set({ chatAdmin: true });
					store(saved('spam', alice, M1));
					start(SAVES);
					await settle();
					TestBed.tick();
					expect(saveSocket.connect).not.toHaveBeenCalled();

					await service.delete(shown(M1));
					TestBed.tick();

					expect(saveSocket.connect).toHaveBeenCalledOnceWith(
						{ name: 'roomMemberToken', value: 'token-1' },
						{ openedBy: 'chat.ready' }
					);
				});

				it('sends the deletion on the connection with an identifier, once the server accepts it, and not on the stream', async () => {
					await sendOwn();
					sendText.calls.reset();

					await service.delete(own());

					expect(sentDeletions()).toEqual([
						{
							changeId: jasmine.stringMatching(/^[0-9a-f-]{36}$/),
							messageId: own().messageId!,
							sender: 'me',
							deleteDate: jasmine.any(Number)
						}
					]);
					expect(JSON.parse(deleteStreams()[0][0])).toEqual({
						...deletion(own().messageId, 'me'),
						deleteDate: jasmine.any(Number)
					});
				});

				it('stops sending the deletion once the server confirms it', async () => {
					await sendOwn();
					await service.delete(own());

					saveSocket.serverConfirmsChange(sentDeletions()[0].changeId);
					jasmine.clock().tick(60_000);
					await settle();

					expect(sentDeletions().length).toBe(1);
				});

				it('sends it again, with the same identifier, on a connection opened again when it is not confirmed in 5 seconds', async () => {
					await sendOwn();
					await service.delete(own());

					jasmine.clock().tick(5_000);
					await settle();
					expect(saveSocket.reopen).toHaveBeenCalledTimes(1);
					openConnection();

					const [first, second] = sentDeletions();

					expect(sentDeletions().length).toBe(2);
					expect(second.changeId).toBe(first.changeId);
				});

				it('sends the deletion of a message still being saved after the message', async () => {
					openConnection();
					await service.sendMessage('hello');
					const messageId = own().messageId!;

					await service.delete(own());
					expect(saveSocket.sent.map(({ type }) => type)).toEqual(['chat.save']);

					saveSocket.serverConfirms(messageId);
					expect(saveSocket.sent.map(({ type }) => type)).toEqual(['chat.save', 'chat.delete']);
				});

				it('parks the deletion the server could not match to a message, with the later changes of that message, and sends it again alone', async () => {
					await sendOwn();
					await service.delete(own());
					const [{ changeId }] = sentDeletions();

					saveSocket.serverHasNotStored(changeId);
					jasmine.clock().tick(5_000);

					expect(sentDeletions().length).toBe(2);
					expect(sentDeletions()[1]).toEqual(sentDeletions()[0]);

					saveSocket.serverConfirmsChange(changeId);
					jasmine.clock().tick(60_000);

					expect(sentDeletions().length).toBe(2);
				});

				it("sends a moderator's deletion of another participant's message with the sender's identity", async () => {
					TestBed.resetTestingModule();
					configure();
					permissions.set({ chatAdmin: true });
					store(saved('spam', alice, M1));
					start(SAVES);
					await settle();
					openConnection();

					await service.delete(shown(M1));
					TestBed.tick();

					expect(sentDeletions()).toEqual([
						{
							changeId: jasmine.any(String),
							messageId: M1,
							sender: 'alice',
							deleteDate: jasmine.any(Number)
						}
					]);
				});

				it('forwards an unconfirmed deletion to a participant who starts reading the chat, after the unconfirmed messages, marked as forwarded', async () => {
					openConnection();
					spyOn(Date, 'now').and.returnValue(STAMPED);
					await service.sendMessage('hello');
					await service.delete(own());
					sendText.calls.reset();

					await service.forwardUnconfirmedTo('carol');

					expect(sendText.calls.allArgs()).toEqual([
						[
							'hello',
							{
								topic: 'chat.all.message',
								destinationIdentities: ['carol'],
								attributes: {
									'meet.messageId': own().messageId!,
									'meet.sendDate': jasmine.stringMatching(/^\d+$/),
									'meet.forwarded': 'true'
								}
							}
						],
						[
							JSON.stringify({ ...deletion(own().messageId, 'me'), deleteDate: STAMPED }),
							{
								topic: 'chat.all.delete',
								destinationIdentities: ['carol'],
								attributes: { 'meet.forwarded': 'true' }
							}
						]
					]);
				});

				it('forwards no deletion once the server confirmed it', async () => {
					await sendOwn();
					await service.delete(own());
					saveSocket.serverConfirmsChange(sentDeletions()[0].changeId);
					sendText.calls.reset();

					await service.forwardUnconfirmedTo('carol');

					expect(sendText).not.toHaveBeenCalled();
				});
			});
		});
	});

	describe('replies', () => {
		const original = { messageId: M1, participantIdentity: 'alice' };
		const replyAttributes = {
			'meet.replyToMessageId': M1,
			'meet.replyToParticipantIdentity': 'alice'
		};
		const shown = (messageId: string) => chatMessages().find((message) => message.messageId === messageId)!;
		const quote = (messageId: string) => service.replyQuoteOf(shown(messageId));
		const REPLY = chatMessageIdOf(dave.identity, '00000000-0000-4000-a000-000000000002');

		describe('in a meeting that does not save its chat', () => {
			beforeEach(() => {
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(DOES_NOT_SAVE);
				service.addRemoteMessage('see you at 5', alice, { 'meet.messageId': M1 });
			});

			it('sends the original as stream attributes and shows the own reply with it', async () => {
				await service.sendMessage('yes, at ten', original);

				expect(sendText).toHaveBeenCalledOnceWith('yes, at ten', {
					topic: 'chat.all.message',
					destinationIdentities: ['reader'],
					attributes: {
						'meet.messageId': jasmine.any(String),
						'meet.sendDate': jasmine.stringMatching(/^\d+$/),
						...replyAttributes
					}
				});
				expect(chatMessages().at(-1)!.replyTo).toEqual(original);
			});

			it('keeps the original a received message names', () => {
				service.addRemoteMessage('yes', dave, { 'meet.messageId': REPLY, ...replyAttributes });

				expect(shown(REPLY).replyTo).toEqual(original);
			});

			[
				['without its sender', { 'meet.replyToMessageId': M1 }],
				['without its message id', { 'meet.replyToParticipantIdentity': 'alice' }],
				['with an empty message id', { ...replyAttributes, 'meet.replyToMessageId': '' }],
				['with a message id that is not an id', { ...replyAttributes, 'meet.replyToMessageId': 'm1' }],
				[
					'with a message id that carries another sender',
					{ ...replyAttributes, 'meet.replyToMessageId': idFor('bob', 1) }
				],
				[
					'with a sender over 256 characters',
					{ ...replyAttributes, 'meet.replyToParticipantIdentity': 'x'.repeat(257) }
				]
			].forEach(([name, attributes]) => {
				it(`shows a message whose original is named ${name} as a plain one`, () => {
					service.addRemoteMessage('yes', dave, { 'meet.messageId': REPLY, ...(attributes as object) });

					expect(shown(REPLY).replyTo).toBeUndefined();
					expect(quote(REPLY)).toBeUndefined();
				});
			});

			it('keeps the original named by a bare UUID, as a message stored by a development build has', () => {
				const bare = '00000000-0000-4000-8000-0000000000bb';

				service.addRemoteMessage('yes', dave, {
					'meet.messageId': REPLY,
					'meet.replyToMessageId': bare,
					'meet.replyToParticipantIdentity': 'alice'
				});

				expect(shown(REPLY).replyTo).toEqual({ messageId: bare, participantIdentity: 'alice' });
			});

			it('keeps the quote of a reply to a message of a sender whose identity makes its id longer than 256 characters', () => {
				const longIdentity = 'x'.repeat(250);
				const longId = idFor(longIdentity, 1);
				const longSender = { ...alice, identity: longIdentity };
				service.addRemoteMessage('original', longSender, { 'meet.messageId': longId });

				service.addRemoteMessage('yes', dave, {
					'meet.messageId': REPLY,
					'meet.replyToMessageId': longId,
					'meet.replyToParticipantIdentity': longIdentity
				});

				expect(longId.length).toBeGreaterThan(256);
				expect(quote(REPLY)).toEqual({ state: 'shown', original: shown(longId) });
			});

			it('quotes the original with its current text, edits included', () => {
				service.addRemoteMessage('yes', dave, { 'meet.messageId': REPLY, ...replyAttributes });
				service.addRemoteEdit({ messageId: M1, text: 'see you at 6' }, alice);

				const result = quote(REPLY);

				expect(result).toEqual({ state: 'shown', original: shown(M1) });
				expect(service.textOf(shown(M1))).toBe('see you at 6');
			});

			it('quotes a deleted original as deleted', () => {
				service.addRemoteMessage('yes', dave, { 'meet.messageId': REPLY, ...replyAttributes });
				service.addRemoteDelete({ messageId: M1, sender: 'alice' }, alice);

				expect(quote(REPLY)).toEqual({ state: 'deleted', original: shown(M1) });
			});

			it('quotes an original the chat never showed as not available', () => {
				service.addRemoteMessage('yes', dave, {
					'meet.messageId': REPLY,
					'meet.replyToMessageId': namedIdOf('before-joining'),
					'meet.replyToParticipantIdentity': 'alice'
				});

				expect(quote(REPLY)).toEqual({ state: 'unavailable' });
			});

			it('drops the quote of a reply that is deleted', () => {
				service.addRemoteMessage('yes', dave, { 'meet.messageId': REPLY, ...replyAttributes });
				service.addRemoteDelete({ messageId: REPLY, sender: 'dave-1' }, dave);

				expect(quote(REPLY)).toBeUndefined();
			});

			it('lets the participant reply to a message of a participant that is not deleted, while they can write', () => {
				expect(service.canReplyTo(shown(M1))).toBeTrue();

				chatInput.set(false);
				expect(service.canReplyTo(shown(M1))).toBeFalse();

				chatInput.set(true);
				service.addRemoteDelete({ messageId: M1, sender: 'alice' }, alice);
				expect(service.canReplyTo(shown(M1))).toBeFalse();
			});

			it('does not let the participant reply to a system message', () => {
				service.addSystemMessage(systemMessage('maintenance', 's1'));

				expect(service.canReplyTo(shown('s1'))).toBeFalse();
			});
		});

		describe('in a meeting that saves its chat', () => {
			beforeEach(() => {
				jasmine.clock().install();
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
			});

			it('sends the original with the copy on the saving connection, and with the stream', async () => {
				start(SAVES);
				saveSocket.serverAccepts();

				await service.sendMessage('yes, at ten', original);

				expect(sendText.calls.argsFor(0)[1].attributes).toEqual({
					'meet.messageId': jasmine.any(String),
					'meet.sendDate': jasmine.stringMatching(/^\d+$/),
					...replyAttributes
				});
				expect(saveSocket.sent).toEqual([
					{
						type: 'chat.save',
						data: {
							messageId: jasmine.any(String),
							text: 'yes, at ten',
							sendDate: jasmine.any(Number),
							replyTo: original
						}
					}
				]);
			});

			it('forwards the original with an unconfirmed reply to a participant who starts reading', async () => {
				start(SAVES);
				await service.sendMessage('yes, at ten', original);
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('carol');

				expect(sendText).toHaveBeenCalledOnceWith('yes, at ten', {
					topic: 'chat.all.message',
					destinationIdentities: ['carol'],
					attributes: {
						'meet.messageId': jasmine.any(String),
						'meet.sendDate': jasmine.stringMatching(/^\d+$/),
						...replyAttributes,
						'meet.forwarded': 'true'
					}
				});
			});

			it('gives a message of the history the original it replies to, for the first page and the earlier ones', async () => {
				store(saved('yes', dave, REPLY, { replyTo: original }));

				for (let i = 3; i <= 25; i++) store(saved(`message-${i}`, alice, idFor('alice', i)));

				start(SAVES);
				await settle();
				await service.loadEarlier(state());

				expect(shown(REPLY).replyTo).toEqual(original);
				expect(shown(M3).replyTo).toBeUndefined();
			});

			it('gives a message loaded after the connection was lost the original it replies to', async () => {
				store(saved('see you at 5', alice, M1));
				start(SAVES);
				await settle();

				service.connectionLost();
				store(saved('yes', dave, REPLY, { replyTo: original }));
				await service.connectionRestored();

				expect(shown(REPLY).replyTo).toEqual(original);
			});

			describe('quoting an original the chat does not show', () => {
				const fillHistory = () => {
					store(saved('message-1', alice, M1), saved('message-2', alice, M2));

					for (let i = 3; i <= 30; i++) store(saved(`message-${i}`, alice, idFor('alice', i)));

					store(saved('yes', dave, 'reply', { replyTo: { messageId: M2, participantIdentity: 'alice' } }));
				};

				it('names its sender when the chat knows them, and its place as earlier, while history remains to be loaded', async () => {
					fillHistory();
					start(SAVES);
					await settle();

					expect(state().hasEarlierMessages()).toBeTrue();
					expect(quote('reply')).toEqual({ state: 'earlier', name: 'Alice' });
				});

				it('names no sender the chat does not know', async () => {
					for (let i = 3; i <= 30; i++) store(saved(`message-${i}`, alice, idFor('alice', i)));

					store(saved('yes', dave, 'reply', { replyTo: { messageId: M2, participantIdentity: 'stranger' } }));

					start(SAVES);
					await settle();

					expect(quote('reply')).toEqual({ state: 'earlier', name: undefined });
				});

				it('names the participant as they are called now, the one who left as their message shows them, and the own sender as the participant', async () => {
					const bobSender: ChatSender = { identity: 'bob', name: 'Bob', type: MeetParticipantType.USER };

					for (let i = 1; i <= 30; i++) store(saved(`message-${i}`, alice, idFor('alice', i)));

					store(
						saved('hi', bobSender, namedIdOf('b1')),
						saved('to me', dave, 'to-me', { replyTo: { messageId: 'x1', participantIdentity: 'me' } }),
						saved('to bob', dave, 'to-bob', { replyTo: { messageId: 'x2', participantIdentity: 'bob' } })
					);
					remoteParticipants = [
						{ identity: 'reader', canReadChat: true, name: 'Reader' },
						{ identity: 'bob', canReadChat: true, name: 'Bobby' }
					];
					start(SAVES);
					await settle();

					expect(quote('to-me')).toEqual({ state: 'earlier', name: 'Me' });
					expect(quote('to-bob')).toEqual({ state: 'earlier', name: 'Bobby' });

					remoteParticipants = [];

					expect(quote('to-bob')).toEqual({ state: 'earlier', name: 'Bob' });
				});

				it('quotes it with the original once the page that holds it is loaded', async () => {
					fillHistory();
					start(SAVES);
					await settle();

					await service.loadEarlier(state());

					expect(quote('reply')).toEqual({ state: 'shown', original: shown(M2) });
				});

				it('quotes it as not available once the history is loaded to its first message without finding it', async () => {
					for (let i = 1; i <= 25; i++) store(saved(`message-${i}`, alice, idFor('alice', i)));

					store(
						saved('yes', dave, 'reply', {
							replyTo: { messageId: 'never-stored', participantIdentity: 'alice' }
						})
					);

					start(SAVES);
					await settle();
					expect(quote('reply')?.state).toBe('earlier');

					await service.loadEarlier(state());

					expect(state().hasEarlierMessages()).toBeFalse();
					expect(quote('reply')).toEqual({ state: 'unavailable' });
				});

				it('quotes it as not available when the room shows no history', async () => {
					start(SAVES_NO_HISTORY);
					service.addRemoteMessage('yes', dave, {
						'meet.messageId': idFor(dave.identity, 4),
						'meet.replyToMessageId': namedIdOf('before-joining'),
						'meet.replyToParticipantIdentity': 'alice'
					});

					expect(quote(idFor(dave.identity, 4))).toEqual({ state: 'unavailable' });
				});
			});
		});
	});

	describe('what the service keeps per message and per change', () => {
		const bob: ChatSender = { identity: 'bob', name: 'Bob', type: MeetParticipantType.USER };
		const mine: ChatSender = { identity: 'me', name: 'Me', type: MeetParticipantType.USER };
		const shown = (messageId: string) => chatMessages().find((message) => message.messageId === messageId)!;
		const reaction = (
			messageId: string,
			kind = MeetReaction.THUMBS_UP,
			remove = false
		): MeetChatReactionChange => ({
			messageId,
			sender: 'alice',
			reaction: kind,
			remove
		});
		const reactors = (messageId: string, kind = MeetReaction.THUMBS_UP) =>
			service
				.reactionsOf(shown(messageId))
				.find((entry) => entry.reaction === kind)
				?.participants.map(({ participantIdentity }) => participantIdentity);

		describe('in a meeting that does not save its chat', () => {
			beforeEach(() => {
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
				start(DOES_NOT_SAVE);
				service.addRemoteMessage('first', alice, { 'meet.messageId': M1 });
				service.addRemoteMessage('second', alice, { 'meet.messageId': M2 });
			});

			it('keeps the reactions and the edit of the other messages when one is deleted', () => {
				for (const messageId of [M1, M2]) {
					service.addRemoteReaction(reaction(messageId), bob);
					service.addRemoteEdit({ messageId, text: 'edited' }, alice);
				}

				service.addRemoteDelete({ messageId: M1, sender: 'alice' }, alice);

				expect(service.reactionsOf(shown(M1))).toEqual([]);
				expect(service.isDeleted(shown(M2))).toBeFalse();
				expect(reactors(M2)).toEqual(['bob']);
				expect(service.textOf(shown(M2))).toBe('edited');
				expect(service.editedAtOf(shown(M2))).toEqual(jasmine.any(Number));
			});

			it('forgets the reactions, edits, deletions and unread mentions of the meeting it clears', () => {
				service.addRemoteReaction(reaction(M1), bob);
				service.addRemoteEdit({ messageId: M1, text: 'first edited' }, alice);
				service.addRemoteDelete({ messageId: M2, sender: 'alice' }, alice);
				service.addRemoteMessage('@all', alice, {
					'meet.messageId': M3,
					'meet.mentions': JSON.stringify([{ type: 'all' }])
				});
				expect(service.hasUnreadMention()).toBeTrue();

				service.clear();
				service.addRemoteMessage('first', alice, { 'meet.messageId': M1 });
				service.addRemoteMessage('second', alice, { 'meet.messageId': M2 });

				expect(service.reactionsOf(shown(M1))).toEqual([]);
				expect(service.textOf(shown(M1))).toBe('first');
				expect(service.editedAtOf(shown(M1))).toBeUndefined();
				expect(service.isDeleted(shown(M2))).toBeFalse();
				expect(service.hasUnreadMention()).toBeFalse();
			});

			[
				[
					'a reaction that names its message with a number',
					() => service.addRemoteReaction({ ...reaction('1', MeetReaction.RED_HEART), messageId: 1 }, bob)
				],
				[
					'a reaction whose removal is not a boolean',
					() => service.addRemoteReaction({ ...reaction('1'), remove: 'true' }, bob)
				],
				[
					'an edit that names its message with a number',
					() => service.addRemoteEdit({ messageId: 1, text: 'changed', mentions: [] }, alice)
				],
				['an edit whose text is not a string', () => service.addRemoteEdit({ messageId: '1', text: 5 }, alice)],
				[
					'a deletion that names its message with a number',
					() => service.addRemoteDelete({ messageId: 1, sender: 'alice' }, alice)
				]
			].forEach(([name, receive]) => {
				it(`drops ${name} from a participant`, () => {
					service.addRemoteMessage('hi', alice, { 'meet.messageId': namedIdOf('1') });
					service.addRemoteReaction(reaction(namedIdOf('1')), bob);

					(receive as () => void)();

					expect(service.reactionsOf(shown(namedIdOf('1')))).toEqual([
						{
							reaction: MeetReaction.THUMBS_UP,
							participants: [{ participantIdentity: 'bob', participantName: 'Bob' }]
						}
					]);
					expect(service.textOf(shown(namedIdOf('1')))).toBe('hi');
					expect(service.isDeleted(shown(namedIdOf('1')))).toBeFalse();
				});
			});

			it('has the participant reacted only when they are among those who used that reaction', async () => {
				service.addRemoteReaction(reaction(M1), bob);
				await service.react(shown(M1), MeetReaction.RED_HEART, false);

				expect(service.hasReacted(shown(M1), MeetReaction.THUMBS_UP)).toBeFalse();
				expect(service.hasReacted(shown(M1), MeetReaction.RED_HEART)).toBeTrue();

				await service.react(shown(M1), MeetReaction.THUMBS_UP, false);

				expect(reactors(M1)).toEqual(['bob', 'me']);
				expect(service.hasReacted(shown(M1), MeetReaction.THUMBS_UP)).toBeTrue();
			});

			it('tells nobody about a reaction when no other participant reads the chat', async () => {
				remoteParticipants = [];

				await service.react(shown(M1), MeetReaction.THUMBS_UP, false);

				expect(reactors(M1)).toEqual(['me']);
				expect(sendText).not.toHaveBeenCalled();
			});
		});

		describe('in a meeting that saves its chat', () => {
			const deferPage = () => {
				let answer!: (page: unknown) => void;

				getRequest.and.returnValue(new Promise((resolve) => (answer = resolve)));

				return () => answer({ items: [], pagination: { isTruncated: false, maxItems: 20 } });
			};

			const deliveries: [string, string, (message: ChatMessage) => Promise<void>][] = [
				['a reaction', 'chat.react', (message) => service.react(message, MeetReaction.THUMBS_UP, false)],
				['an edit', 'chat.edit', (message) => service.edit(message, 'mine, edited')],
				['a deletion', 'chat.delete', (message) => service.delete(message)]
			];

			beforeEach(() => {
				jasmine.clock().install();
				configure();
				remoteParticipants = [{ identity: 'reader', canReadChat: true }];
			});

			it('keeps the changes of a new meeting waiting when the page of the meeting that ended arrives', async () => {
				const answerPage = deferPage();
				start(SAVES);

				service.clear();
				service.addRemoteMessage('first', alice, { 'meet.messageId': M1 });
				service.addRemoteReaction(reaction(M1), bob);
				answerPage();
				await settle();

				expect(service.reactionsOf(shown(M1))).toEqual([]);
			});

			it('keeps the changes of a new meeting waiting when the missed messages of the meeting that ended arrive', async () => {
				start(SAVES);
				await settle();
				service.connectionLost();
				const answerPage = deferPage();
				const restoring = service.connectionRestored();

				service.clear();
				service.addRemoteMessage('first', alice, { 'meet.messageId': M1 });
				service.addRemoteReaction(reaction(M1), bob);
				answerPage();
				await restoring;

				expect(service.reactionsOf(shown(M1))).toEqual([]);
			});

			deliveries.forEach(([what, type, change]) => {
				it(`warns when ${what} cannot be delivered to the participants, and still sends it to the server`, async () => {
					store(saved('mine', mine, M1));
					start(SAVES);
					await settle();
					saveSocket.serverAccepts();
					const error = new Error('offline');
					sendText.and.rejectWith(error);

					await change(shown(M1));

					expect(log.w).toHaveBeenCalledWith(`Could not deliver ${what} to the participants:`, error);
					expect(saveSocket.sent.map((frame) => frame.type)).toEqual([type]);
				});
			});

			it('does not stop at the own message a change is unconfirmed for when it loads what was missed', async () => {
				start(SAVES);
				await settle();
				saveSocket.serverAccepts();
				await service.sendMessage('mine');
				const { messageId } = chatMessages()[0];
				saveSocket.serverConfirms(messageId!);
				store(saved('mine', mine, messageId));
				await service.react(shown(messageId!), MeetReaction.THUMBS_UP, false);
				service.connectionLost();
				const missed = Array.from({ length: 25 }, (_, i) => `missed-${i + 1}`);
				store(...missed.map((text) => saved(text, alice)));

				await service.connectionRestored();

				expect(texts()).toEqual(['mine', ...missed]);
			});

			it('requests no page after the one that reaches a message already shown', async () => {
				for (let i = 1; i <= 40; i++) store(saved(`message-${i}`, alice));

				start(SAVES);
				await settle();
				service.connectionLost();
				store(saved('after', alice));
				getRequest.calls.reset();

				await service.connectionRestored();

				expect(getRequest).toHaveBeenCalledTimes(1);
				expect(texts().at(-1)).toBe('after');
			});

			it('puts the own changes back on top of the reloaded history without emitting them again', async () => {
				store(saved('theirs', alice, M1), saved('mine', mine, M2), saved('mine too', mine, M3));
				start(SAVES);
				await settle();
				const events = { reacted: 0, edited: 0, deleted: 0 };
				service.reactionsChanged$.subscribe(() => events.reacted++);
				service.messageUpdated$.subscribe(() => events.edited++);
				service.messageDeleted$.subscribe(() => events.deleted++);
				await service.react(shown(M1), MeetReaction.THUMBS_UP, false);
				await service.edit(shown(M2), 'mine, edited');
				await service.delete(shown(M3));
				expect(events).toEqual({ reacted: 1, edited: 1, deleted: 1 });

				service.connectionLost();
				await service.connectionRestored();

				expect(events).toEqual({ reacted: 1, edited: 1, deleted: 1 });
				expect(service.hasReacted(shown(M1), MeetReaction.THUMBS_UP)).toBeTrue();
				expect(service.textOf(shown(M2))).toBe('mine, edited');
				expect(service.isDeleted(shown(M3))).toBeTrue();
			});

			it('keeps sending an own change the reloaded history already holds', async () => {
				store(saved('theirs', alice, M1));
				start(SAVES);
				await settle();
				saveSocket.serverAccepts();
				await service.react(shown(M1), MeetReaction.THUMBS_UP, false);
				service.connectionLost();
				stored[0] = saved('theirs', alice, M1, {
					reactions: [
						{
							reaction: MeetReaction.THUMBS_UP,
							participants: [{ participantIdentity: 'me', participantName: 'Me' }]
						}
					]
				});

				await service.connectionRestored();
				jasmine.clock().tick(5_000);

				expect(saveSocket.reopen).toHaveBeenCalledTimes(1);
			});

			describe('with the saving connection open', () => {
				const changeIdsSent = () =>
					saveSocket.sent
						.filter(({ type }) => type === 'chat.react')
						.map(({ data }) => (data as MeetChatReactionChange).changeId);

				const parkBoth = async () => {
					await service.react(shown(M1), MeetReaction.THUMBS_UP, false);
					await service.react(shown(M2), MeetReaction.RED_HEART, false);
					saveSocket.serverHasNotStored('c1');
					saveSocket.serverHasNotStored('c2');
				};

				beforeEach(async () => {
					const ids = ['c1', 'c2', 'm-1'];
					const randomUUID = crypto.randomUUID.bind(crypto);
					spyOn(crypto, 'randomUUID').and.callFake(
						() => (ids.shift() as ReturnType<Crypto['randomUUID']> | undefined) ?? randomUUID()
					);
					start(SAVES);
					await settle();
					saveSocket.serverAccepts();
					service.addRemoteMessage('first', alice, { 'meet.messageId': M1 });
					service.addRemoteMessage('second', alice, { 'meet.messageId': M2 });
				});

				it('parks only the change the server answers missing, and leaves the one before it on the server alone', async () => {
					await service.react(shown(M1), MeetReaction.THUMBS_UP, false);
					await service.react(shown(M2), MeetReaction.RED_HEART, false);

					saveSocket.serverHasNotStored('c2');
					expect(changeIdsSent()).toEqual(['c1']);

					saveSocket.serverConfirmsChange('c1');
					jasmine.clock().tick(5_000);

					expect(changeIdsSent()).toEqual(['c1', 'c2']);
				});

				it('sends one parked change alone 5 seconds later, and the message waiting once the server answers it', async () => {
					await parkBoth();

					jasmine.clock().tick(5_000);
					expect(changeIdsSent()).toEqual(['c1', 'c2', 'c1']);

					await service.sendMessage('mine');
					saveSocket.serverConfirmsChange('c2');
					expect(saveSocket.sent.at(-1)!.type).toBe('chat.react');

					saveSocket.serverConfirmsChange('c1');
					expect(saveSocket.sent.at(-1)).toEqual({
						type: 'chat.save',
						data: { messageId: 'me:m-1', text: 'mine', sendDate: jasmine.any(Number) }
					});
				});

				it('keeps each parked change once, the one the retry found missing behind the others', async () => {
					await parkBoth();
					jasmine.clock().tick(5_000);
					saveSocket.serverHasNotStored('c1');
					sendText.calls.reset();

					await service.forwardUnconfirmedTo('carol');

					expect(sendText.calls.allArgs().map(([body]) => JSON.parse(body).messageId)).toEqual([M2, M1]);
				});

				it('keeps a message unconfirmed when the server confirms an identifier it does not know', async () => {
					await service.sendMessage('hello');

					saveSocket.serverConfirms('unknown');
					jasmine.clock().tick(5_000);

					expect(saveSocket.reopen).toHaveBeenCalledTimes(1);
				});

				it('forwards the 20 newest unconfirmed changes to a participant who starts reading', async () => {
					for (let i = 0; i <= MAX_FORWARDED_CHAT_MESSAGES; i++) {
						await service.react(shown(M1), MeetReaction.THUMBS_UP, i % 2 === 1);
					}

					sendText.calls.reset();
					await service.forwardUnconfirmedTo('carol');

					const removals = sendText.calls.allArgs().map(([body]) => JSON.parse(body).remove);

					expect(removals.length).toBe(MAX_FORWARDED_CHAT_MESSAGES);
					expect(removals[0]).toBeTrue();
				});

				it('warns, without failing, when forwarding to a participant who starts reading fails', async () => {
					await service.sendMessage('pending');
					const error = new Error('offline');
					sendText.and.rejectWith(error);

					await service.forwardUnconfirmedTo('carol');

					expect(log.w).toHaveBeenCalledWith(
						'Could not forward a chat message to a participant who started reading:',
						error
					);
				});
			});
		});
	});

	describe('message dates', () => {
		const NOW = MEETING_START + 600_000;
		const MINUTE = 60_000;

		const streamAttributes = () => sendText.calls.argsFor(0)[1].attributes;
		const sentToTheServer = () => saveSocket.sent.map(({ data }) => data);
		const own = () => chatMessages().find(({ isLocal }) => isLocal)!;
		const shown = (messageId: string) => chatMessages().find((message) => message.messageId === messageId)!;
		const dated = (sendDate: number | string): Record<string, string> => ({
			'meet.messageId': M1,
			'meet.sendDate': String(sendDate)
		});

		beforeEach(() => {
			jasmine.clock().install();
			configure();
			spyOn(Date, 'now').and.returnValue(NOW);
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
		});

		describe('of a message received', () => {
			beforeEach(() => start(DOES_NOT_SAVE));

			it('is the one its sender stamped, not the time it arrived', () => {
				service.addRemoteMessage('hello', alice, dated(NOW - MINUTE), NOW);

				expect(shown(M1).sentAt).toBe(NOW - MINUTE);
			});

			it('is the one of the stream header when the sender sent none', () => {
				service.addRemoteMessage('hello', alice, { 'meet.messageId': M1 }, NOW - 2 * MINUTE);

				expect(shown(M1).sentAt).toBe(NOW - 2 * MINUTE);
			});

			it('is the one of the stream header when the sender sent something else', () => {
				service.addRemoteMessage('hello', alice, dated('yesterday'), NOW - 2 * MINUTE);

				expect(shown(M1).sentAt).toBe(NOW - 2 * MINUTE);
			});

			it('is left unchanged up to 5 seconds above the browser estimate of the server time, and moved to it beyond', () => {
				service.addRemoteMessage('within', alice, { ...dated(NOW + 5_000), 'meet.messageId': M1 });
				service.addRemoteMessage('beyond', alice, { ...dated(NOW + 5_001), 'meet.messageId': M2 });

				expect(shown(M1).sentAt).toBe(NOW + 5_000);
				expect(shown(M2).sentAt).toBe(NOW);
			});

			it('is bounded by the estimate of the server time, which the clock of the browser does not set', () => {
				serverTimeSkewMs = -5 * MINUTE;

				service.addRemoteMessage('ahead', alice, { ...dated(NOW), 'meet.messageId': M1 });
				service.addRemoteMessage('right', alice, { ...dated(NOW - 5 * MINUTE), 'meet.messageId': M2 });

				expect(shown(M1).sentAt).toBe(NOW - 5 * MINUTE);
				expect(shown(M2).sentAt).toBe(NOW - 5 * MINUTE);
			});

			it('is not earlier than the start of the meeting', () => {
				service.addRemoteMessage('hello', alice, dated(MEETING_START - 60 * MINUTE));

				expect(shown(M1).sentAt).toBe(MEETING_START);
			});

			it('is the one of the signal for a system message, not the time it arrived', () => {
				service.addSystemMessage({ ...systemMessage('maintenance'), sendDate: NOW - 7_000 });

				expect(chatMessages()[0].sentAt).toBe(NOW - 7_000);
			});

			it('of an edit is the one its editor stamped, or the stream header when there is none', () => {
				service.addRemoteMessage('see you at 5', alice, dated(NOW - 5 * MINUTE));

				service.addRemoteEdit(
					{ messageId: M1, text: 'see you at 6', editDate: NOW - MINUTE },
					alice,
					false,
					NOW
				);
				expect(service.editedAtOf(shown(M1))).toBe(NOW - MINUTE);

				service.addRemoteEdit({ messageId: M1, text: 'see you at 7' }, alice, false, NOW - 30_000);
				expect(service.editedAtOf(shown(M1))).toBe(NOW - 30_000);
			});

			it('of an edit or a deletion is not earlier than its message, and not later than the server time', () => {
				service.addRemoteMessage('one', alice, { ...dated(NOW - MINUTE), 'meet.messageId': M1 });
				service.addRemoteMessage('two', alice, { ...dated(NOW - MINUTE), 'meet.messageId': M2 });

				service.addRemoteEdit({ messageId: M1, text: 'edited', editDate: NOW - 2 * MINUTE }, alice);
				service.addRemoteDelete({ messageId: M2, sender: 'alice', deleteDate: NOW + MINUTE }, alice);

				expect(service.editedAtOf(shown(M1))).toBe(NOW - MINUTE);
				expect(service.deletionOf(shown(M2))?.deletedAt).toBe(NOW);
			});

			it('of a deletion is the one its deleter stamped, or the stream header when there is none', () => {
				service.addRemoteMessage('one', alice, { ...dated(NOW - 5 * MINUTE), 'meet.messageId': M1 });
				service.addRemoteMessage('two', alice, { ...dated(NOW - 5 * MINUTE), 'meet.messageId': M2 });

				service.addRemoteDelete(
					{ messageId: M1, sender: 'alice', deleteDate: NOW - MINUTE },
					alice,
					false,
					NOW
				);
				service.addRemoteDelete({ messageId: M2, sender: 'alice' }, alice, false, NOW - 30_000);

				expect(service.deletionOf(shown(M1))?.deletedAt).toBe(NOW - MINUTE);
				expect(service.deletionOf(shown(M2))?.deletedAt).toBe(NOW - 30_000);
			});
		});

		describe('of a message sent', () => {
			beforeEach(() => start(SAVES_NO_HISTORY));

			it('is stamped once and travels in the stream, in the request to the server each time it is sent and in the message shown', async () => {
				await service.sendMessage('hello');
				const messageId = own().messageId!;
				saveSocket.serverAccepts();
				(Date.now as jasmine.Spy).and.returnValue(NOW + 60 * MINUTE);
				saveSocket.isOpen = false;
				saveSocket.serverAccepts();

				expect(streamAttributes()).toEqual({
					'meet.messageId': messageId,
					'meet.sendDate': String(NOW)
				});
				expect(sentToTheServer()).toEqual(Array(2).fill({ messageId, text: 'hello', sendDate: NOW }));
				expect(own().sentAt).toBe(NOW);
			});

			it('is stamped even when nobody reads the chat, so the server gets it', async () => {
				remoteParticipants = [];

				await service.sendMessage('hello');
				saveSocket.serverAccepts();

				expect(sendText).not.toHaveBeenCalled();
				expect(sentToTheServer()).toEqual([jasmine.objectContaining({ text: 'hello', sendDate: NOW })]);
			});

			it('travels as stamped by a clock ahead of the server, and is shown as the server time the browser estimates', async () => {
				serverTimeSkewMs = -5 * MINUTE;

				await service.sendMessage('hello');

				expect(streamAttributes()['meet.sendDate']).toBe(String(NOW));
				expect(own().sentAt).toBe(NOW - 5 * MINUTE);
			});

			it('of an edit is stamped once and travels in the stream, in the request to the server and in the event', async () => {
				await service.sendMessage('hello');
				saveSocket.serverAccepts();
				saveSocket.serverConfirms(own().messageId!);
				const edited: ChatMessageChanged[] = [];
				service.messageUpdated$.subscribe((edit) => edited.push(edit));
				(Date.now as jasmine.Spy).and.returnValue(NOW + MINUTE);

				await service.edit(own(), 'hello!');
				(Date.now as jasmine.Spy).and.returnValue(NOW + 60 * MINUTE);
				saveSocket.isOpen = false;
				saveSocket.serverAccepts();

				const stream = sendText.calls.allArgs().find(([, options]) => options.topic === 'chat.all.edit')!;

				expect(JSON.parse(stream[0]).editDate).toBe(NOW + MINUTE);
				expect(sentToTheServer().filter((data) => 'editDate' in (data as object))).toEqual(
					Array(2).fill(jasmine.objectContaining({ text: 'hello!', editDate: NOW + MINUTE }))
				);
				expect(service.editedAtOf(own())).toBe(NOW + MINUTE);
				expect(edited.map(({ editedAt }) => editedAt)).toEqual([NOW + MINUTE]);
			});

			it('of a deletion is stamped once and travels in the stream, in the request to the server and in the event', async () => {
				await service.sendMessage('hello');
				saveSocket.serverAccepts();
				saveSocket.serverConfirms(own().messageId!);
				const deleted: ChatMessageDeleted[] = [];
				service.messageDeleted$.subscribe((deletion) => deleted.push(deletion));
				(Date.now as jasmine.Spy).and.returnValue(NOW + MINUTE);

				await service.delete(own());

				const stream = sendText.calls.allArgs().find(([, options]) => options.topic === 'chat.all.delete')!;

				expect(JSON.parse(stream[0]).deleteDate).toBe(NOW + MINUTE);
				expect(sentToTheServer().filter((data) => 'deleteDate' in (data as object))).toEqual([
					jasmine.objectContaining({ deleteDate: NOW + MINUTE })
				]);
				expect(service.deletionOf(own())?.deletedAt).toBe(NOW + MINUTE);
				expect(deleted.map(({ deletion }) => deletion.deletedAt)).toEqual([NOW + MINUTE]);
			});
		});

		describe('of a message delivered again to a participant who starts reading', () => {
			beforeEach(async () => {
				start(SAVES);
				await settle();
			});

			it('is the one its sender stamped, not the time it is delivered again', async () => {
				await service.sendMessage('pending');
				(Date.now as jasmine.Spy).and.returnValue(NOW + 10 * MINUTE);
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('carol');

				expect(streamAttributes()).toEqual(
					jasmine.objectContaining({ 'meet.forwarded': 'true', 'meet.sendDate': String(NOW) })
				);
			});

			it('is the one its editor stamped for an edit and its deleter stamped for a deletion', async () => {
				await service.sendMessage('pending');
				(Date.now as jasmine.Spy).and.returnValue(NOW + MINUTE);
				await service.edit(own(), 'edited');
				(Date.now as jasmine.Spy).and.returnValue(NOW + 2 * MINUTE);
				await service.delete(own());
				(Date.now as jasmine.Spy).and.returnValue(NOW + 10 * MINUTE);
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('carol');

				const bodies = sendText.calls.allArgs().map(([body]) => body);

				expect(JSON.parse(bodies[1]).editDate).toBe(NOW + MINUTE);
				expect(JSON.parse(bodies[2]).deleteDate).toBe(NOW + 2 * MINUTE);
			});
		});
	});
	describe('the moderators chat', () => {
		const ana: ChatSender = { identity: 'ana', name: 'Ana', type: MeetParticipantType.USER };
		const moderators = () => service.stateOf('moderators')!;
		const moderatorTexts = () =>
			moderators()
				.messages()
				.map(({ message }) => message);
		const notices = () => notificationService.showNotification.calls.allArgs().map(([options]) => options);
		const arrives = (
			text: string,
			sender = ana,
			channel: MeetChatChannel = 'moderators',
			messageId = newIdOf(sender)
		) => service.addRemoteMessage(text, sender, { 'meet.messageId': messageId }, Date.now(), channel);
		const topicsSent = () => sendText.calls.allArgs().map(([, options]) => options.topic);

		const becomeModerator = () => {
			badge.set(MeetRoomMemberUIBadge.MODERATOR);
			permissions.set({ chatRead: true, chatWrite: true });
			metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);
		};

		/** The participants of the meeting: another moderator, and a speaker who also holds chatRead and chatWrite. */
		beforeEach(() => {
			configure();
			becomeModerator();
			remoteParticipants = [
				{ identity: 'reader', canReadChat: true, badge: MeetRoomMemberUIBadge.MODERATOR },
				{ identity: 'speaker', canReadChat: true }
			];
		});

		describe('for a moderator', () => {
			beforeEach(() => start(DOES_NOT_SAVE));

			it('keeps the messages of each chat apart, naming the chat of those of the moderators', () => {
				arrives('shall we admit them?');
				service.addRemoteMessage('hello all', alice, { 'meet.messageId': newIdOf(alice) });

				expect(moderatorTexts()).toEqual(['shall we admit them?']);
				expect(moderators().messages()[0].channel).toBe('moderators');
				expect(texts()).toEqual(['hello all']);
				expect(chatMessages()[0].channel).toBeUndefined();
			});

			it('sends a message only to the moderators who read it, on the topic of its chat', async () => {
				const sent = await service.sendMessage('admit them?', undefined, undefined, 'moderators');

				expect(sendText).toHaveBeenCalledOnceWith('admit them?', {
					topic: 'chat.moderators.message',
					destinationIdentities: ['reader'],
					attributes: jasmine.any(Object)
				});
				expect(sent!.channel).toBe('moderators');
				expect(moderatorTexts()).toEqual(['admit them?']);
				expect(texts()).toEqual([]);
			});

			it('sends to everyone who reads the chat with everyone, speakers included', async () => {
				await service.sendMessage('hello all');

				expect(sendText).toHaveBeenCalledOnceWith('hello all', {
					topic: 'chat.all.message',
					destinationIdentities: ['reader', 'speaker'],
					attributes: jasmine.any(Object)
				});
			});

			it('sends the reactions, edits and deletions of a message of the moderators chat on its topics, to its readers', async () => {
				const sent = (await service.sendMessage('at ten', undefined, undefined, 'moderators'))!;
				const target = moderators().messages()[0];
				sendText.calls.reset();

				await service.toggleReaction(target, MeetReaction.THUMBS_UP);
				await service.edit(target, 'at eleven');
				await service.delete(target);

				expect(topicsSent()).toEqual([
					'chat.moderators.reaction',
					'chat.moderators.edit',
					'chat.moderators.delete'
				]);
				expect(sendText.calls.allArgs().map(([, options]) => options.destinationIdentities)).toEqual([
					['reader'],
					['reader'],
					['reader']
				]);
				expect(sent.channel).toBe('moderators');
			});

			it('shows the reaction, edit and deletion of another moderator in the moderators chat only', () => {
				const id = newIdOf(ana);
				arrives('at ten', ana, 'moderators', id);
				service.addRemoteReaction(
					{ messageId: id, sender: 'ana', reaction: MeetReaction.THUMBS_UP, remove: false },
					{ identity: 'reader', name: 'Reader' },
					false,
					'moderators'
				);
				service.addRemoteEdit({ messageId: id, text: 'at eleven' }, ana, false, STAMPED, 'moderators');

				const shown = moderators().messages()[0];

				expect(service.textOf(shown)).toBe('at eleven');
				expect(service.reactionsOf(shown).map(({ reaction }) => reaction)).toEqual([MeetReaction.THUMBS_UP]);

				service.addRemoteDelete({ messageId: id, sender: 'ana' }, ana, false, STAMPED, 'moderators');

				expect(service.isDeleted(shown)).toBeTrue();
			});

			it('discards the reaction, edit or deletion of a message the moderators chat does not show, in the other chat', () => {
				const id = newIdOf(ana);
				arrives('at ten', ana, 'moderators', id);

				service.addRemoteEdit({ messageId: id, text: 'changed' }, ana, false, STAMPED, 'all');
				service.addRemoteDelete({ messageId: id, sender: 'ana' }, ana, false, STAMPED, 'all');

				expect(service.textOf(moderators().messages()[0])).toBe('at ten');
				expect(service.isDeleted(moderators().messages()[0])).toBeFalse();
			});

			it('may write in the moderators chat only while the token says so', () => {
				expect(service.canSendTo('moderators')).toBeTrue();

				permissions.set({ chatRead: true, chatWrite: false });
				TestBed.tick();

				expect(service.canSendTo('moderators')).toBeFalse();
				expect(service.canSendTo('all')).toBeTrue();
			});

			it('counts the unread messages of both chats at the chat button, and each in its own', () => {
				arrives('one');
				arrives('two');
				service.addRemoteMessage('three', alice, { 'meet.messageId': newIdOf(alice) });

				expect(service.unreadMessages()).toBe(3);
				expect(service.stateOf('all')!.unreadCount()).toBe(1);
				expect(moderators().unreadCount()).toBe(2);
			});

			it('marks the chat button when a message of either chat mentions the participant', () => {
				service.addRemoteMessage(
					'@Me look',
					ana,
					{
						'meet.messageId': newIdOf(ana),
						'meet.mentions': JSON.stringify([
							{ type: 'participant', participantIdentity: 'me', participantName: 'Me' }
						])
					},
					Date.now(),
					'moderators'
				);

				expect(service.hasUnreadMention()).toBeTrue();
				expect(moderators().hasUnreadMention()).toBeTrue();
				expect(service.stateOf('all')!.hasUnreadMention()).toBeFalse();
			});

			it('never counts as unread a message of the participant in the moderators chat', async () => {
				await service.sendMessage('mine', undefined, undefined, 'moderators');

				expect(service.unreadMessages()).toBe(0);
			});

			it('sends nothing, and shows nothing, to a chat the token does not give them', async () => {
				badge.set(undefined);
				TestBed.tick();

				const sent = await service.sendMessage('admit them?', undefined, undefined, 'moderators');

				expect(sent).toBeUndefined();
				expect(sendText).not.toHaveBeenCalled();
			});
		});

		describe('for a speaker', () => {
			beforeEach(() => {
				badge.set(undefined);
				metadataBadge.set(undefined);
				permissions.set({ chatRead: true, chatWrite: true });
				start(DOES_NOT_SAVE);
			});

			it('has no moderators chat, and reads only the chat with everyone', () => {
				expect(service.stateOf('moderators')).toBeUndefined();
				expect(service.readableChannels()).toEqual(['all']);
				expect(service.canSendTo('moderators')).toBeFalse();
			});

			it('goes straight to the chat with everyone, with the panel open', () => {
				service.showChat();

				expect(panelOpened()).toBeTrue();
				expect(service.activeChannel()).toBe('all');
			});

			it('shows, counts and announces nothing of a message of the moderators chat that reaches it', () => {
				arrives('shall we admit them?');

				expect(service.unreadMessages()).toBe(0);
				expect(arrivedLive).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});

			it('has no moderators chat for a member short of a moderator permission, reported as a speaker', () => {
				permissions.set({ chatRead: true, chatWrite: false });
				badge.set(MeetRoomMemberUIBadge.OTHER);
				TestBed.tick();

				expect(service.readableChannels()).toEqual(['all']);
			});

			it('has no chat at all without chatRead', () => {
				chatPanelButton.set(false);
				TestBed.tick();

				expect(service.readableChannels()).toEqual([]);
				expect(service.stateOf('moderators')).toBeUndefined();
			});
		});

		describe('the chat on screen', () => {
			beforeEach(() => start(DOES_NOT_SAVE));

			it('is the list of chats while the participant has not opened one', () => {
				expect(service.activeChannel()).toBeUndefined();

				service.showChat();

				expect(panelOpened()).toBeTrue();
				expect(service.activeChannel()).toBeUndefined();
			});

			it('is the chat the participant opens from the list', () => {
				service.showChat('moderators');

				expect(panelOpened()).toBeTrue();
				expect(service.activeChannel()).toBe('moderators');
			});

			it('is the list again with the panel opened again after closing it inside a chat', () => {
				service.showChat('moderators');
				togglePanel();
				TestBed.tick();

				service.showChat();

				expect(panelOpened()).toBeTrue();
				expect(service.activeChannel()).toBeUndefined();
			});

			it('goes back to the list from a chat', () => {
				service.showChat('moderators');

				service.showChat();

				expect(service.activeChannel()).toBeUndefined();
			});

			it('clears only the count and the mark of the chat that is opened', () => {
				arrives('one');
				service.addRemoteMessage('two', alice, { 'meet.messageId': newIdOf(alice) });

				service.showChat('moderators');
				TestBed.tick();

				expect(moderators().unreadCount()).toBe(0);
				expect(service.stateOf('all')!.unreadCount()).toBe(1);
				expect(service.unreadMessages()).toBe(1);
			});

			it('keeps the counts while the list is open', () => {
				arrives('one');
				service.showChat();
				TestBed.tick();

				expect(moderators().unreadCount()).toBe(1);
			});

			it('stays on the chat the participant reads when they start reading the other with the panel open', () => {
				badge.set(undefined);
				permissions.set({ chatRead: true, chatWrite: true });
				TestBed.tick();
				service.showChat();
				expect(service.activeChannel()).toBe('all');

				becomeModerator();
				TestBed.tick();

				expect(service.readableChannels()).toEqual(['all', 'moderators']);
				expect(service.activeChannel()).toBe('all');
			});
		});

		describe('the notices', () => {
			const mentionOfMe = (messageId = newIdOf(ana)) => ({
				'meet.messageId': messageId,
				'meet.mentions': JSON.stringify([
					{ type: 'participant', participantIdentity: 'me', participantName: 'Me' }
				])
			});
			const mentions = (channel: MeetChatChannel = 'moderators') =>
				service.addRemoteMessage('@Me look', ana, mentionOfMe(), Date.now(), channel);

			beforeEach(() => start(DOES_NOT_SAVE));

			it('carries the label "Moderators only" on the new-message notice of the moderators chat, and opens that chat', () => {
				arrives('shall we admit them?');

				expect(notices()[0]).toEqual(
					jasmine.objectContaining({ label: { key: 'PANEL.CHAT.MODERATORS_ONLY' } })
				);

				notices()[0].action!.run();

				expect(panelOpened()).toBeTrue();
				expect(service.activeChannel()).toBe('moderators');
			});

			it('carries no label on the notice of the chat with everyone, which opens it', () => {
				service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });

				expect(notices()[0].label).toBeUndefined();

				notices()[0].action!.run();

				expect(service.activeChannel()).toBe('all');
			});

			it('carries the label on the notice of a system message for the moderators, which opens their chat', () => {
				service.addSystemMessage({ ...systemMessage('The session ends in 5 minutes'), channel: 'moderators' });

				expect(notices()[0]).toEqual(
					jasmine.objectContaining({
						title: { key: 'PANEL.CHAT.SYSTEM_MESSAGE_TITLE' },
						label: { key: 'PANEL.CHAT.MODERATORS_ONLY' }
					})
				);
				expect(moderatorTexts()).toEqual(['The session ends in 5 minutes']);

				notices()[0].action!.run();

				expect(service.activeChannel()).toBe('moderators');
			});

			it('carries the label on the mention notice of the moderators chat, and opens that chat', () => {
				mentions();

				expect(notices()[0]).toEqual(
					jasmine.objectContaining({ kind: 'chat-mention', label: { key: 'PANEL.CHAT.MODERATORS_ONLY' } })
				);

				notices()[0].action!.run();

				expect(service.activeChannel()).toBe('moderators');
			});

			it('sends a reply from a mention notice to the chat of its message, and no speaker receives it', async () => {
				mentions();

				notices()[0].reply!.send('on my way');
				await settle();

				expect(sendText).toHaveBeenCalledOnceWith('on my way', {
					topic: 'chat.moderators.message',
					destinationIdentities: ['reader'],
					attributes: jasmine.objectContaining({ 'meet.replyToParticipantIdentity': 'ana' })
				});
				expect(moderatorTexts().at(-1)).toBe('on my way');
			});

			it('opens the list closing the mention notice and keeping the mark and the count of the row', () => {
				mentions();
				const shown = onScreen()[0].id;

				service.showChat();
				TestBed.tick();

				expect(notificationService.dismissNotification).toHaveBeenCalledWith(shown);
				expect(moderators().hasUnreadMention()).toBeTrue();
				expect(moderators().unreadCount()).toBe(1);
			});

			it('keeps the mention notice of the moderators chat when the chat with everyone is opened from the list, and closes it when its own chat is', () => {
				service.showChat();
				TestBed.tick();
				mentions();
				const shown = onScreen();

				service.showChat('all');
				TestBed.tick();

				expect(onScreen()).toEqual(shown);

				service.showChat('moderators');
				TestBed.tick();

				expect(onScreen()).toEqual([]);
			});

			it('closes the mention notice of the moderators chat when the list is opened from the chat with everyone', () => {
				service.showChat('all');
				TestBed.tick();
				mentions();

				service.showChat();
				TestBed.tick();

				expect(onScreen()).toEqual([]);
			});

			it('only adds to the count of the other chat, with no notice or sound, while a chat is open', () => {
				const play = spyOn(HTMLMediaElement.prototype, 'play').and.resolveTo();
				service.showChat('all');
				TestBed.tick();

				arrives('two minutes left');

				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(play).not.toHaveBeenCalled();
				expect(moderators().unreadCount()).toBe(1);
			});

			it('only adds to the count, with no notice or sound, while the list is open', () => {
				const play = spyOn(HTMLMediaElement.prototype, 'play').and.resolveTo();
				service.showChat();
				TestBed.tick();

				arrives('two minutes left');

				expect(notificationService.showNotification).not.toHaveBeenCalled();
				expect(play).not.toHaveBeenCalled();
				expect(service.unreadMessages()).toBe(1);
			});

			it('raises the mention notice of a mention in the other chat, which changes the panel to its chat', () => {
				service.showChat('all');
				TestBed.tick();

				mentions();

				expect(notices()[0]).toEqual(
					jasmine.objectContaining({ kind: 'chat-mention', label: { key: 'PANEL.CHAT.MODERATORS_ONLY' } })
				);

				notices()[0].action!.run();
				TestBed.tick();

				expect(service.activeChannel()).toBe('moderators');
			});

			it('raises the mention notice of a mention while the list is open', () => {
				service.showChat();
				TestBed.tick();

				mentions();

				expect(notices().map(({ kind }) => kind)).toEqual(['chat-mention']);
			});

			it('shows at most one notice for both chats, the newest taking the place of the earlier one', () => {
				service.addRemoteMessage('hello', alice, { 'meet.messageId': newIdOf(alice) });
				mentions();

				expect(onScreen().map(({ kind }) => kind)).toEqual(['chat-mention']);
			});

			it('takes the field to reply from the mention notice of the moderators chat when chatWrite is taken away', () => {
				mentions();

				const { id } = onScreen()[0];

				permissions.set({ chatRead: true, chatWrite: false });
				TestBed.tick();

				expect(notificationService.updateNotification).toHaveBeenCalledOnceWith(
					id,
					jasmine.objectContaining({ kind: 'chat-mention', label: { key: 'PANEL.CHAT.MODERATORS_ONLY' } })
				);
				expect(notificationService.updateNotification.calls.mostRecent().args[1].reply).toBeUndefined();
			});
		});

		describe('losing the role', () => {
			beforeEach(() => start(DOES_NOT_SAVE));

			const demote = () => {
				badge.set(undefined);
				metadataBadge.set(undefined);
				TestBed.tick();
			};

			it('forgets the moderators chat whole: its messages, its unread count and its marks', () => {
				arrives('one');
				arrives('two');
				service.addRemoteMessage('three', alice, { 'meet.messageId': newIdOf(alice) });

				demote();

				expect(service.stateOf('moderators')).toBeUndefined();
				expect(service.unreadMessages()).toBe(1);
				expect(service.hasUnreadMention()).toBeFalse();
			});

			it('shows the chat with everyone, with no list, when the panel was open on the moderators chat', () => {
				service.showChat('moderators');

				demote();

				expect(service.readableChannels()).toEqual(['all']);
				expect(service.activeChannel()).toBe('all');
			});

			it('shows the chat with everyone when the panel was open on the list', () => {
				service.showChat();

				demote();

				expect(service.activeChannel()).toBe('all');
			});

			it('takes away a notice of the moderators chat on screen, and does not touch one of the other chat', () => {
				arrives('shall we admit them?');
				const shown = onScreen()[0].id;

				demote();

				expect(notificationService.dismissNotification).toHaveBeenCalledWith(shown);
			});

			it('takes away the mention notice of the moderators chat on screen', () => {
				service.addRemoteMessage(
					'@Me look',
					ana,
					{
						'meet.messageId': newIdOf(ana),
						'meet.mentions': JSON.stringify([
							{ type: 'participant', participantIdentity: 'me', participantName: 'Me' }
						])
					},
					Date.now(),
					'moderators'
				);
				const shown = onScreen()[0].id;

				demote();

				expect(notificationService.dismissNotification).toHaveBeenCalledWith(shown);
				expect(onScreen()).toEqual([]);
			});

			it('keeps no unsent text of the chat, which the state held', () => {
				moderators().draft = 'half a thought';

				demote();
				becomeModerator();
				TestBed.tick();

				expect(moderators().draft).toBe('');
			});

			it('shows no more of the chat when it is gained again than what arrives after', () => {
				arrives('before');

				demote();
				becomeModerator();
				TestBed.tick();
				arrives('after');

				expect(moderatorTexts()).toEqual(['after']);
			});
		});

		describe('gaining the role', () => {
			beforeEach(() => {
				badge.set(undefined);
				metadataBadge.set(undefined);
				permissions.set({ chatRead: true, chatWrite: true });
			});

			it('creates the chat without rejoining, with no unread count', () => {
				start(DOES_NOT_SAVE);
				expect(service.stateOf('moderators')).toBeUndefined();

				becomeModerator();
				TestBed.tick();

				expect(service.readableChannels()).toEqual(['all', 'moderators']);
				expect(moderators().unreadCount()).toBe(0);
			});

			it('loads what the history holds of the moderators chat once the token says they are a moderator', async () => {
				store(saved('hello', ana, 'h1', { channel: 'moderators' }), saved('for everyone', alice, 'h2'));
				start(SAVES);
				await settle();
				expect(getRequest).toHaveBeenCalledTimes(1);

				becomeModerator();
				TestBed.tick();
				await settle();

				expect(getRequest).toHaveBeenCalledTimes(2);
				expect(getRequest.calls.mostRecent().args[0]).toContain('channel=moderators');
				expect(moderatorTexts()).toEqual(['hello']);
				expect(moderators().unreadCount()).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});

			it('asks for no history of the moderators chat before the token says they are a moderator, when the media server already does', async () => {
				start(SAVES);
				await settle();
				getRequest.calls.reset();

				metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);
				TestBed.tick();
				await settle();

				expect(getRequest).not.toHaveBeenCalled();
			});

			it('holds what arrives between the promotion and the new token, and shows it quiet once the chat appears', async () => {
				start(SAVES);
				await settle();
				metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);

				arrives('first');
				expect(service.stateOf('moderators')).toBeUndefined();

				badge.set(MeetRoomMemberUIBadge.MODERATOR);
				TestBed.tick();
				await settle();

				expect(moderatorTexts()).toEqual(['first']);
				expect(moderators().unreadCount()).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});

			it('holds nothing for a chat that the media server does not give them either', async () => {
				start(DOES_NOT_SAVE);

				arrives('not for me');
				becomeModerator();
				TestBed.tick();

				expect(moderatorTexts()).toEqual([]);
			});

			it('finds in a room that does not save its chat only what is sent from then on', () => {
				start(DOES_NOT_SAVE);
				arrives('hello');

				becomeModerator();
				TestBed.tick();
				arrives('welcome');

				expect(moderatorTexts()).toEqual(['welcome']);
			});

			it('does not load the history of the moderators chat again when the token is renewed', async () => {
				store(saved('hello', ana, 'h1', { channel: 'moderators' }));
				start(SAVES);
				becomeModerator();
				TestBed.tick();
				await settle();
				getRequest.calls.reset();

				permissions.set({ chatRead: true, chatWrite: true });
				TestBed.tick();
				await settle();

				expect(getRequest).not.toHaveBeenCalled();
				expect(moderatorTexts()).toEqual(['hello']);
			});

			it('shows nothing of what was held for a promotion that was undone before the token followed', async () => {
				start(DOES_NOT_SAVE);
				metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);
				arrives('held');

				metadataBadge.set(undefined);
				service.forgetHeldOfUnlistedChats();
				becomeModerator();
				TestBed.tick();

				expect(moderatorTexts()).toEqual([]);
			});

			it('applies what arrives for a held message, in the order it did, when the chat appears', () => {
				start(DOES_NOT_SAVE);
				metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);
				const edited = newIdOf(ana);
				const deleted = newIdOf(ana);
				arrives('at ten', ana, 'moderators', edited);
				arrives('by mistake', ana, 'moderators', deleted);
				service.addRemoteEdit({ messageId: edited, text: 'at eleven' }, ana, false, STAMPED, 'moderators');
				service.addRemoteReaction(
					{ messageId: edited, sender: 'ana', reaction: MeetReaction.THUMBS_UP, remove: false },
					ana,
					false,
					'moderators'
				);
				service.addRemoteDelete({ messageId: deleted, sender: 'ana' }, ana, false, STAMPED, 'moderators');

				becomeModerator();
				TestBed.tick();
				const [first, second] = moderators().messages();

				expect(service.textOf(first)).toBe('at eleven');
				expect(service.reactionsOf(first).map(({ reaction }) => reaction)).toEqual([MeetReaction.THUMBS_UP]);
				expect(service.isDeleted(second)).toBeTrue();
			});

			it('applies what arrived for a held message once the history is in place, in a room that saves its chat', async () => {
				const id = newIdOf(ana);
				store(saved('at ten', ana, id, { channel: 'moderators' }));
				start(SAVES);
				await settle();
				metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);
				arrives('at ten', ana, 'moderators', id);
				service.addRemoteEdit({ messageId: id, text: 'at eleven' }, ana, false, STAMPED, 'moderators');

				becomeModerator();
				TestBed.tick();
				await settle();

				expect(moderatorTexts()).toEqual(['at ten']);
				expect(service.textOf(moderators().messages()[0])).toBe('at eleven');
			});

			it('corrects a held message with what the history serves for it', async () => {
				const id = newIdOf(ana);
				store(saved('at eleven', ana, id, { channel: 'moderators', editDate: STAMPED }));
				start(SAVES);
				await settle();
				metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);
				arrives('at ten', ana, 'moderators', id);

				becomeModerator();
				TestBed.tick();
				await settle();

				expect(moderatorTexts()).toEqual(['at ten']);
				expect(service.textOf(moderators().messages()[0])).toBe('at eleven');
			});

			it('keeps the own changes of the participant that the history does not serve yet over what it serves', async () => {
				store(saved('hello', alice, M0));
				start(SAVES);
				service.addRemoteMessage('hello', alice, { 'meet.messageId': M0 });
				await service.toggleReaction(chatMessages()[0], MeetReaction.THUMBS_UP);

				await settle();

				expect(service.reactionsOf(chatMessages()[0]).map(({ reaction }) => reaction)).toEqual([
					MeetReaction.THUMBS_UP
				]);
			});

			it('sends a message to the moderators chat right after the promotion', async () => {
				start(SAVES);
				becomeModerator();
				TestBed.tick();
				await settle();

				await service.sendMessage('thanks', undefined, undefined, 'moderators');

				expect(topicsSent()).toEqual(['chat.moderators.message']);
			});
		});

		describe('in a meeting that saves its chat', () => {
			beforeEach(() => {
				store(saved('old', ana, 'h1', { channel: 'moderators' }), saved('for all', alice, 'h2'));
				start(SAVES);
			});

			it('loads the history of each chat apart, the moderators one asking for its channel', async () => {
				await settle();

				expect(texts()).toEqual(['for all']);
				expect(moderatorTexts()).toEqual(['old']);
				expect(getRequest.calls.allArgs().map(([path]) => path)).toEqual([
					'internal-api/v1/meetings/room1/chat/messages?maxItems=20',
					'internal-api/v1/meetings/room1/chat/messages?maxItems=20&channel=moderators'
				]);
			});

			it('names the chat of a message in the frames it sends to the saving connection', async () => {
				await service.sendMessage('for the moderators', undefined, undefined, 'moderators');
				TestBed.tick();
				saveSocket.serverAccepts();
				await settle();

				const frames = saveSocket.sent.filter(({ type }) => type === 'chat.save').map(({ data }) => data);

				expect(frames).toEqual([
					jasmine.objectContaining({ text: 'for the moderators', channel: 'moderators' })
				]);
			});

			it('names the chat of a reaction, an edit and a deletion in the frames it sends', async () => {
				await service.sendMessage('at ten', undefined, undefined, 'moderators');
				TestBed.tick();
				saveSocket.serverAccepts();
				await settle();
				const target = moderators()
					.messages()
					.find(({ isLocal }) => isLocal)!;
				saveSocket.serverConfirms(target.messageId!);
				const changes = () =>
					saveSocket.sent.filter(({ type }) => type !== 'chat.save').map(({ data }) => data);

				await service.toggleReaction(target, MeetReaction.THUMBS_UP);
				saveSocket.serverConfirmsChange((changes()[0] as { changeId: string }).changeId);
				await service.edit(target, 'at eleven');
				saveSocket.serverConfirmsChange((changes()[1] as { changeId: string }).changeId);
				await service.delete(target);

				expect(changes().length).toBe(3);
				expect(
					changes().every((change) => (change as { channel?: string }).channel === 'moderators')
				).toBeTrue();
			});

			it('reloads the history of both chats after the connection was lost', async () => {
				await settle();
				getRequest.calls.reset();

				service.connectionLost();
				arrives('while away');
				await service.connectionRestored();

				expect(
					getRequest.calls
						.allArgs()
						.map(([path]) => path.includes('channel=moderators'))
						.sort()
				).toEqual([false, true]);
			});
		});

		describe('in an encrypted meeting', () => {
			beforeEach(() => start(ENCRYPTED));

			it('adds the different-key notice of a speaker to the chat with everyone only', () => {
				differentKey.set([{ identity: 'speaker', presentAtJoin: false }]);
				TestBed.tick();

				expect(chatMessages().filter(({ notice }) => notice).length).toBe(1);
				expect(
					moderators()
						.messages()
						.filter(({ notice }) => notice).length
				).toBe(0);
			});

			it('adds the different-key notice of a moderator to both chats', () => {
				differentKey.set([{ identity: 'reader', presentAtJoin: false }]);
				TestBed.tick();

				expect(chatMessages().filter(({ notice }) => notice).length).toBe(1);
				expect(
					moderators()
						.messages()
						.filter(({ notice }) => notice).length
				).toBe(1);
			});

			it('shows two notices in the chat with everyone and one in the moderators chat for a speaker and then a moderator', () => {
				differentKey.set([{ identity: 'speaker', presentAtJoin: false }]);
				TestBed.tick();
				differentKey.update((joined) => [...joined, { identity: 'reader', presentAtJoin: false }]);
				TestBed.tick();

				expect(chatMessages().filter(({ notice }) => notice).length).toBe(2);
				expect(
					moderators()
						.messages()
						.filter(({ notice }) => notice).length
				).toBe(1);
			});

			it('sends a message of the moderators chat only to the moderators', async () => {
				await service.sendMessage('shall we?', undefined, undefined, 'moderators');

				expect(sendText.calls.mostRecent().args[1].destinationIdentities).toEqual(['reader']);
			});
		});

		describe('messages still being saved', () => {
			beforeEach(() => start(SAVES));

			it('are forgotten for the moderators chat when the role is lost, and kept for the chat with everyone', async () => {
				await service.sendMessage('for everyone');
				await service.sendMessage('for the moderators', undefined, undefined, 'moderators');
				sendText.calls.reset();

				badge.set(undefined);
				metadataBadge.set(undefined);
				TestBed.tick();
				await service.forwardUnconfirmedTo('reader');

				expect(sendText.calls.allArgs().map(([body]) => body)).toEqual(['for everyone']);
			});

			it('send the next one to the server at once when the one on the server is forgotten', async () => {
				await service.sendMessage('for the moderators', undefined, undefined, 'moderators');
				await service.sendMessage('for everyone');
				TestBed.tick();
				saveSocket.serverAccepts();
				await settle();
				const savedTexts = () =>
					saveSocket.sent
						.filter(({ type }) => type === 'chat.save')
						.map(({ data }) => (data as { text: string }).text);

				expect(savedTexts()).toEqual(['for the moderators']);

				badge.set(undefined);
				metadataBadge.set(undefined);
				TestBed.tick();

				expect(savedTexts()).toEqual(['for the moderators', 'for everyone']);
			});

			it('reach a participant who starts reading the moderators chat only for that chat, and the speakers only those of the chat with everyone', async () => {
				await service.sendMessage('for everyone');
				await service.sendMessage('for the moderators', undefined, undefined, 'moderators');
				sendText.calls.reset();

				await service.forwardUnconfirmedTo('speaker');
				const toSpeaker = sendText.calls.allArgs().map(([body, options]) => [body, options.topic]);
				sendText.calls.reset();
				await service.forwardUnconfirmedTo('reader');
				const toModerator = sendText.calls.allArgs().map(([body, options]) => [body, options.topic]);

				expect(toSpeaker).toEqual([['for everyone', 'chat.all.message']]);
				expect(toModerator).toEqual([
					['for everyone', 'chat.all.message'],
					['for the moderators', 'chat.moderators.message']
				]);
			});
		});
	});

	describe('who is typing', () => {
		const ana: ChatSender = { identity: 'ana', name: 'Ana', type: MeetParticipantType.USER };
		const marcos: ChatSender = { identity: 'marcos', name: 'Marcos', type: MeetParticipantType.USER };
		const TYPING = '{"typing":true}';
		const STOPPED = '{"typing":false}';
		const typingSent = (topic = 'chat.all.typing') =>
			sendText.calls
				.allArgs()
				.filter(([, options]) => options.topic === topic)
				.map(([body, options]) => [body, options.destinationIdentities]);
		const tick = (ms: number) => jasmine.clock().tick(ms);
		const names = (channel: MeetChatChannel = 'all') => service.typingNames(channel);
		const types = (sender: ChatSender, typing = true, channel: MeetChatChannel = 'all') =>
			service.addRemoteTyping({ typing }, sender, channel);

		beforeEach(() => {
			configure();
			jasmine.clock().install();
			remoteParticipants = [
				{ identity: 'ana', name: 'Ana', canReadChat: true },
				{ identity: 'marcos', name: 'Marcos', canReadChat: true },
				{ identity: 'lucia', name: 'Lucia', canReadChat: true },
				{ identity: 'non-reader', name: 'David', canReadChat: false }
			];
			start(DOES_NOT_SAVE);
		});

		describe('when the participant types', () => {
			it('tells only the readers of the chat with the first text, and not again for the next keys', () => {
				service.typed('all', 'h');
				service.typed('all', 'he');

				expect(typingSent()).toEqual([[TYPING, ['ana', 'marcos', 'lucia']]]);
			});

			it('says it again every 2.5 seconds while the text is left untouched, and says it stopped after 5', () => {
				service.typed('all', 'hello');
				tick(2_499);

				expect(typingSent().length).toBe(1);

				tick(1);

				expect(typingSent().length).toBe(2);

				tick(2_500);

				expect(typingSent().map(([body]) => body)).toEqual([TYPING, TYPING, STOPPED]);

				tick(30_000);

				expect(typingSent().length).toBe(3);
			});

			it('goes on while the participant types with pauses of 4 seconds, and starts over after a longer one', () => {
				for (const text of ['h', 'he', 'hel', 'hell']) {
					service.typed('all', text);
					tick(4_000);
				}

				expect(typingSent().map(([body]) => body)).not.toContain(STOPPED);

				tick(1_000);

				expect(typingSent().at(-1)![0]).toBe(STOPPED);

				service.typed('all', 'hello');

				expect(typingSent().at(-1)![0]).toBe(TYPING);
			});

			it('tells that they stopped as soon as the input is emptied, or holds only spaces', () => {
				service.typed('all', 'hello');
				service.typed('all', '');

				expect(typingSent().map(([body]) => body)).toEqual([TYPING, STOPPED]);

				service.typed('all', 'hi');
				service.typed('all', '   ');

				expect(typingSent().map(([body]) => body)).toEqual([TYPING, STOPPED, TYPING, STOPPED]);
				tick(30_000);
				expect(typingSent().length).toBe(4);
			});

			it('tells nothing when an input that was never typed in is emptied or the participant has not started', () => {
				service.typed('all', '');
				service.typed('all', '  ');
				service.stopTyping('all');

				expect(typingSent()).toEqual([]);
			});

			it('tells that they stopped when the chat is closed or an edit starts, with text left in the input', () => {
				service.typed('all', 'hello');
				service.stopTyping('all');

				expect(typingSent().map(([body]) => body)).toEqual([TYPING, STOPPED]);

				tick(30_000);

				expect(typingSent().length).toBe(2);
			});

			it('tells nothing about the message sent, which says it all, and no renewal follows it', async () => {
				service.typed('all', 'hello');
				sendText.calls.reset();

				await service.sendMessage('hello');
				tick(30_000);

				expect(typingSent()).toEqual([]);
			});

			it('tells that they stopped when the input is cleared after sending if they started typing again meanwhile', async () => {
				service.typed('all', 'hello');
				await service.sendMessage('hello');
				service.typed('all', 'a');
				sendText.calls.reset();

				service.typed('all', '');

				expect(typingSent()).toEqual([[STOPPED, ['ana', 'marcos', 'lucia']]]);
			});

			it('tells nothing, nor goes on, while the participant cannot write', () => {
				chatInput.set(false);
				TestBed.tick();

				service.typed('all', 'hello');

				expect(typingSent()).toEqual([]);
			});

			it('stops saying it when writing is taken away', () => {
				service.typed('all', 'hello');
				chatInput.set(false);
				TestBed.tick();
				sendText.calls.reset();

				tick(30_000);

				expect(typingSent()).toEqual([]);
			});

			it('stops saying it when the meeting ends', () => {
				service.typed('all', 'hello');
				service.clear();
				sendText.calls.reset();

				tick(30_000);

				expect(typingSent()).toEqual([]);
			});

			it('keeps going, forgetting the failure, when a notice cannot be sent', async () => {
				sendText.and.rejectWith(new Error('closed'));

				service.typed('all', 'hello');
				await settle();

				expect(log.w).toHaveBeenCalled();

				tick(2_500);

				expect(typingSent().length).toBe(2);
			});

			it('tells nobody when the chat has no other reader', () => {
				remoteParticipants = [];
				TestBed.tick();

				service.typed('all', 'hello');

				expect(typingSent()).toEqual([]);
			});

			it('says it again to a participant who joined meanwhile', () => {
				remoteParticipants = [{ identity: 'ana', name: 'Ana', canReadChat: true }];
				service.typed('all', 'hello');
				remoteParticipants = [...remoteParticipants, { identity: 'marcos', name: 'Marcos', canReadChat: true }];

				tick(2_500);

				expect(typingSent()).toEqual([
					[TYPING, ['ana']],
					[TYPING, ['ana', 'marcos']]
				]);
			});
		});

		describe('when another participant types', () => {
			it('names them, once and in the order they started, and never the participant', () => {
				types(ana);
				types(marcos);
				types(ana);

				expect(names()).toEqual(['Ana', 'Marcos']);

				types({ identity: 'lucia' });

				expect(names()).toEqual(['Ana', 'Marcos', 'Lucia']);
			});

			it('goes away when they say they stopped', () => {
				types(ana);
				types(marcos);
				types(ana, false);

				expect(names()).toEqual(['Marcos']);
			});

			it('goes away 6 seconds after their last notice, which each one renews', () => {
				types(ana);
				tick(4_000);
				types(ana);
				tick(5_999);

				expect(names()).toEqual(['Ana']);

				tick(1);

				expect(names()).toEqual([]);
			});

			it('goes away with their message in that chat, and not with one in another', () => {
				types(ana);
				service.addRemoteMessage('hi', marcos, { 'meet.messageId': newIdOf(marcos) });

				expect(names()).toEqual(['Ana']);

				service.addRemoteMessage('hi', ana, { 'meet.messageId': newIdOf(ana) });

				expect(names()).toEqual([]);
			});

			it('goes away with the participant who leaves the meeting', () => {
				types(ana);
				types(marcos);
				remoteParticipants = remoteParticipants.filter(({ identity }) => identity !== 'ana');

				expect(names()).toEqual(['Marcos']);
			});

			it('goes away when the connection is lost', () => {
				types(ana);
				service.connectionLost();

				expect(names()).toEqual([]);

				tick(30_000);

				expect(names()).toEqual([]);
			});

			it('goes away with the meeting', () => {
				types(ana);
				service.clear();

				expect(service.stateOf('all')!.typing()).toEqual([]);
			});

			it('counts nothing as unread and raises no notice', () => {
				types(ana);

				expect(service.unreadMessages()).toBe(0);
				expect(notificationService.showNotification).not.toHaveBeenCalled();
			});

			it('ignores a notice that is not well formed, or comes for a chat the participant does not read', () => {
				service.addRemoteTyping({ typing: 'yes' }, ana);
				service.addRemoteTyping(undefined, ana);
				types(ana, true, 'moderators');
				chatPanelButton.set(false);
				TestBed.tick();
				types(marcos);

				expect(names()).toEqual([]);
				expect(service.stateOf('moderators')).toBeUndefined();
			});
		});

		describe('in the moderators chat', () => {
			beforeEach(() => {
				badge.set(MeetRoomMemberUIBadge.MODERATOR);
				permissions.set({ chatRead: true, chatWrite: true });
				metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);
				remoteParticipants = [
					{ identity: 'ana', name: 'Ana', canReadChat: true, badge: MeetRoomMemberUIBadge.MODERATOR },
					{ identity: 'marcos', name: 'Marcos', canReadChat: true }
				];
				TestBed.tick();
			});

			it('tells only the moderators, on the topic of that chat', () => {
				service.typed('moderators', 'hello');

				expect(typingSent('chat.moderators.typing')).toEqual([[TYPING, ['ana']]]);
				expect(typingSent()).toEqual([]);
			});

			it('keeps who types in each chat apart', () => {
				types(ana, true, 'moderators');
				types(marcos);

				expect(names('moderators')).toEqual(['Ana']);
				expect(names('all')).toEqual(['Marcos']);
			});

			it('tells nothing when the participant is not a moderator', () => {
				badge.set(undefined);
				metadataBadge.set(undefined);
				TestBed.tick();

				service.typed('moderators', 'hello');

				expect(typingSent('chat.moderators.typing')).toEqual([]);
			});
		});

		describe('from the reply field of a mention notice', () => {
			it('tells the readers of the chat of the mention while the participant types and when the notice closes', () => {
				service.addRemoteMessage('@Me look', ana, {
					'meet.messageId': newIdOf(ana),
					'meet.mentions': JSON.stringify([
						{ type: 'participant', participantIdentity: 'me', participantName: 'Me' }
					])
				});
				const { reply } = notificationService.showNotification.calls.mostRecent().args[0];

				reply!.typing!('on it');

				expect(typingSent()).toEqual([[TYPING, ['ana', 'marcos', 'lucia']]]);

				reply!.typing!('');

				expect(typingSent().map(([body]) => body)).toEqual([TYPING, STOPPED]);
			});
		});
	});

	const pdf = (name = 'slides.pdf', size = 2048) =>
		new File([new Uint8Array(size)], name, { type: 'application/pdf' });
	const filesOf = (channel: MeetChatChannel = 'all') => service.stateOf(channel)?.files() ?? [];

	describe('files of the chat', () => {
		const LIMITS = { maxSizeBytes: 50 * 1024 * 1024, allowedTypes: ['pdf', 'png', 'docx', 'mov'] };
		const asFile = (file: File, fileId = `id-${file.name}`): MeetChatFile => ({
			fileId,
			name: file.name,
			mimeType: file.type || 'application/octet-stream',
			size: file.size
		});
		const statusesOf = (channel: MeetChatChannel = 'all') => filesOf(channel).map(({ status }) => status);
		const uploadsAwaiting: {
			file: File;
			progress: (loaded: number) => void;
			signal: AbortSignal;
			done: Subject<MeetChatFile>;
		}[] = [];

		const holdUploads = () => {
			uploadsAwaiting.length = 0;
			chatFiles.upload.and.callFake(
				(file, progress, signal) =>
					new Promise((resolve, reject) => {
						const done = new Subject<MeetChatFile>();

						done.subscribe({ next: resolve, error: reject });
						uploadsAwaiting.push({ file, progress, signal, done });
					})
			);
		};

		beforeEach(() => {
			configure();
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
			sharesFiles.set(true);
			chatFiles.limits.and.resolveTo(LIMITS);
			chatFiles.upload.and.callFake(async (file) => asFile(file));
			chatFiles.send.and.callFake(async ({ fileIds }) =>
				fileIds.map((fileId) => ({
					fileId,
					name: fileId.slice(3),
					mimeType: 'application/pdf',
					size: 2048
				}))
			);
			start(DOES_NOT_SAVE);
		});

		describe('attaching', () => {
			it('uploads each file as soon as it is attached and keeps them in the order they were attached', async () => {
				await service.attachFiles('all', [pdf('slides.pdf'), pdf('panel.png')]);
				await settle();

				expect(filesOf().map(({ file }) => file.name)).toEqual(['slides.pdf', 'panel.png']);
				expect(statusesOf()).toEqual(['uploaded', 'uploaded']);
				expect(filesOf().map(({ uploaded }) => uploaded?.fileId)).toEqual(['id-slides.pdf', 'id-panel.png']);
			});

			it('tells how much of a file the server has received while it uploads', async () => {
				holdUploads();
				await service.attachFiles('all', [pdf('slides.pdf', 1000)]);
				await settle();

				uploadsAwaiting[0].progress(400);

				expect(filesOf()[0]).toEqual(jasmine.objectContaining({ status: 'uploading', loaded: 400 }));
			});

			it('attaches nothing when the participant cannot share files', async () => {
				sharesFiles.set(false);

				expect(await service.attachFiles('all', [pdf()])).toBeFalse();
				expect(filesOf()).toEqual([]);
				expect(chatFiles.upload).not.toHaveBeenCalled();
				expect(service.canAttachTo('all')).toBeFalse();
			});

			it('keeps the files of each chat with its own draft', async () => {
				becomeModeratorOfTheMeeting();
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await service.attachFiles('moderators', [pdf('budget.pdf')]);
				await settle();

				expect(filesOf('all').map(({ file }) => file.name)).toEqual(['slides.pdf']);
				expect(filesOf('moderators').map(({ file }) => file.name)).toEqual(['budget.pdf']);
			});

			it('refuses a file over the limit, saying its size and the limit, and uploads nothing of it', async () => {
				await service.attachFiles('all', [pdf('demo.mov', 180 * 1024 * 1024)]);

				expect(filesOf()[0]).toEqual(
					jasmine.objectContaining({
						status: 'refused',
						reason: { kind: 'too-large', size: 180 * 1024 * 1024, limitBytes: LIMITS.maxSizeBytes }
					})
				);
				expect(chatFiles.upload).not.toHaveBeenCalled();
			});

			it('refuses a type of file that is not allowed, whatever the case of its extension', async () => {
				await service.attachFiles('all', [pdf('installer.exe'), pdf('PLAN.PDF')]);
				await settle();

				expect(filesOf()[0]).toEqual(jasmine.objectContaining({ status: 'refused', reason: { kind: 'type' } }));
				expect(statusesOf()[1]).toBe('uploaded');
				expect(chatFiles.upload).toHaveBeenCalledTimes(1);
			});

			it('refuses an empty file', async () => {
				await service.attachFiles('all', [pdf('empty.pdf', 0)]);

				expect(filesOf()[0]).toEqual(
					jasmine.objectContaining({ status: 'refused', reason: { kind: 'empty' } })
				);
			});

			it('does not attach the eleventh file of a message and says so', async () => {
				const files = Array.from({ length: 11 }, (_, i) => pdf(`f${i}.pdf`));

				expect(await service.attachFiles('all', files)).toBeTrue();
				expect(filesOf().length).toBe(10);
				expect(await service.attachFiles('all', [pdf('another.pdf')])).toBeTrue();
				expect(filesOf().length).toBe(10);
			});

			it('says nothing about the limit while the files fit', async () => {
				expect(await service.attachFiles('all', [pdf('a.pdf'), pdf('b.pdf')])).toBeFalse();
			});

			it('marks as failed, without asking the server, the files over ten that both drafts hold in transit', async () => {
				becomeModeratorOfTheMeeting();
				await service.attachFiles(
					'all',
					Array.from({ length: 6 }, (_, i) => pdf(`a${i}.pdf`))
				);
				await settle();
				chatFiles.upload.calls.reset();

				await service.attachFiles(
					'moderators',
					Array.from({ length: 5 }, (_, i) => pdf(`m${i}.pdf`))
				);
				await settle();

				expect(statusesOf('moderators')).toEqual(['uploaded', 'uploaded', 'uploaded', 'uploaded', 'failed']);
				expect(filesOf('moderators')[4].reason).toEqual({ kind: 'failed' });
				expect(chatFiles.upload).toHaveBeenCalledTimes(4);
			});

			it('counts again when the one that failed is retried, and uploads it once a place is free', async () => {
				becomeModeratorOfTheMeeting();
				await service.attachFiles(
					'all',
					Array.from({ length: 6 }, (_, i) => pdf(`a${i}.pdf`))
				);
				await service.attachFiles(
					'moderators',
					Array.from({ length: 5 }, (_, i) => pdf(`m${i}.pdf`))
				);
				await settle();
				const failed = filesOf('moderators')[4];

				service.retryFile('moderators', failed.id);
				await settle();

				expect(service.stateOf('moderators')!.fileOf(failed.id)!.status).toBe('failed');

				service.removeFile('all', filesOf('all')[0].id);
				service.retryFile('moderators', failed.id);
				await settle();

				expect(service.stateOf('moderators')!.fileOf(failed.id)!.status).toBe('uploaded');
			});
		});

		describe('in an encrypted meeting', () => {
			const SIGNATURES: Record<string, number[]> = {
				pdf: [0x25, 0x50, 0x44, 0x46, 0x2d],
				png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
			};

			const valid = (name: string, size = 2048) => {
				const signature = SIGNATURES[name.split('.').pop()!];

				return new File([new Uint8Array(signature), new Uint8Array(size - signature.length)], name);
			};

			const untilHeadsRead = async (
				until: () => boolean = () => statusesOf().every((status) => status !== 'uploading')
			) => {
				for (let i = 0; i < 500 && !until(); i++) await new Promise((resolve) => setTimeout(resolve));

				await settle();
			};

			const program = () => new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03])], 'report.pdf');

			beforeEach(() => {
				filesEncrypted.set(true);
				chatFiles.upload.and.callFake(async (file) => ({
					...asFile(file),
					name: file.name,
					mimeType: 'application/pdf',
					size: file.size
				}));
				chatFiles.send.and.callFake(async ({ fileIds }) =>
					fileIds.map((fileId) => ({
						fileId,
						name: fileId,
						mimeType: 'application/octet-stream',
						size: 9999
					}))
				);
			});

			it('attaches and uploads files, the attach button available as in any meeting', async () => {
				expect(service.canAttachTo('all')).toBeTrue();

				await service.attachFiles('all', [valid('slides.pdf')]);
				await untilHeadsRead();

				expect(statusesOf()).toEqual(['uploaded']);
			});

			it('sends two files carrying the name, type and size of the sender, with the fileId of the server', async () => {
				await service.attachFiles('all', [valid('slides.pdf', 3000), valid('plan.pdf', 4000)]);
				await untilHeadsRead();

				const sent = await service.sendDraft('here', undefined, undefined, 'all');
				const carried = [
					{ fileId: 'id-slides.pdf', name: 'slides.pdf', mimeType: 'application/pdf', size: 3000 },
					{ fileId: 'id-plan.pdf', name: 'plan.pdf', mimeType: 'application/pdf', size: 4000 }
				];

				expect(chatFiles.send).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileIds: ['id-slides.pdf', 'id-plan.pdf'] })
				);
				expect(sendText).toHaveBeenCalledOnceWith(
					'here',
					jasmine.objectContaining({
						attributes: jasmine.objectContaining({ 'meet.files': JSON.stringify(carried) })
					})
				);
				expect(sent?.files).toEqual(carried);
			});

			it('refuses in the browser a program renamed to report.pdf and uploads nothing', async () => {
				await service.attachFiles('all', [program(), valid('slides.pdf')]);
				await untilHeadsRead();

				expect(filesOf()[0]).toEqual(
					jasmine.objectContaining({ status: 'refused', reason: { kind: 'content' } })
				);
				expect(statusesOf()[1]).toBe('uploaded');
				expect(chatFiles.upload).toHaveBeenCalledTimes(1);
			});

			it('refuses a type that is not allowed and a file over the limit as it does without encryption', async () => {
				await service.attachFiles('all', [pdf('installer.exe'), pdf('demo.mov', 180 * 1024 * 1024)]);
				await untilHeadsRead();

				expect(filesOf()[0].reason).toEqual({ kind: 'type' });
				expect(filesOf()[1].reason).toEqual({
					kind: 'too-large',
					size: 180 * 1024 * 1024,
					limitBytes: LIMITS.maxSizeBytes
				});
				expect(chatFiles.upload).not.toHaveBeenCalled();
			});

			it('uploads nothing while the limits cannot be read and offers to retry, which checks the file once they can', async () => {
				chatFiles.limits.and.rejectWith(new Error('offline'));
				await service.attachFiles('all', [valid('slides.pdf'), program()]);
				await untilHeadsRead();

				expect(statusesOf()).toEqual(['failed', 'failed']);
				expect(filesOf()[0].reason).toEqual({ kind: 'failed' });
				expect(chatFiles.upload).not.toHaveBeenCalled();

				chatFiles.limits.and.resolveTo(LIMITS);
				filesOf().forEach(({ id }) => service.retryFile('all', id));
				await untilHeadsRead();

				expect(statusesOf()).toEqual(['uploaded', 'refused']);
				expect(filesOf()[1].reason).toEqual({ kind: 'content' });
				expect(chatFiles.upload).toHaveBeenCalledTimes(1);
			});

			it('refuses a program renamed to report.pdf when sending files without the input, discarding the others', async () => {
				await expectAsync(service.sendFiles('all', '', [valid('slides.pdf'), program()])).toBeRejectedWith(
					jasmine.objectContaining({ reason: { kind: 'content' } })
				);

				expect(chatFiles.upload).toHaveBeenCalledTimes(1);
				expect(chatFiles.discard.calls.allArgs()).toEqual([['id-slides.pdf']]);
				expect(chatFiles.send).not.toHaveBeenCalled();
				expect(sendText).not.toHaveBeenCalled();
			});

			it('sends the files without the input with the name, type and size of the sender', async () => {
				const sent = await service.sendFiles('all', 'here', [valid('slides.pdf', 3000)]);

				expect(sent?.files).toEqual([
					{ fileId: 'id-slides.pdf', name: 'slides.pdf', mimeType: 'application/pdf', size: 3000 }
				]);
			});

			it('keeps a file that fails to upload as a failure to retry', async () => {
				chatFiles.upload.and.rejectWith(new HttpErrorResponse({ status: 503 }));
				await service.attachFiles('all', [valid('slides.pdf')]);
				await untilHeadsRead();

				expect(filesOf()[0]).toEqual(
					jasmine.objectContaining({ status: 'failed', reason: { kind: 'failed' } })
				);
			});

			it('never reports more bytes than the file holds while the encrypted one uploads', async () => {
				holdUploads();
				await service.attachFiles('all', [valid('slides.pdf', 1000)]);
				await untilHeadsRead(() => uploadsAwaiting.length === 1);

				uploadsAwaiting[0].progress(1048);

				expect(filesOf()[0].loaded).toBe(1000);
			});

			it('uploads the preview of an image with the file it belongs to', async () => {
				filePreviews.make.and.resolveTo(new Blob(['preview']));
				await service.attachFiles('all', [valid('photo.png')]);
				await untilHeadsRead(() => chatFiles.uploadPreview.calls.any());

				expect(chatFiles.uploadPreview).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileId: 'id-photo.png', name: 'photo.png' }),
					jasmine.any(Blob),
					jasmine.any(AbortSignal)
				);
			});
		});

		describe('previews of images and PDF', () => {
			const preview = new Blob(['preview'], { type: 'image/webp' });
			const previewsOf = (channel: MeetChatChannel = 'all') => filesOf(channel).map((file) => file.preview);

			const deferred = <T>() => {
				let resolve!: (value: T) => void;
				let reject!: (reason: unknown) => void;
				const promise = new Promise<T>((done, fail) => {
					resolve = done;
					reject = fail;
				});

				return { promise, resolve, reject };
			};

			it('makes the preview of an image while it uploads, uploads it after the file and waits for it before sending', async () => {
				const made = deferred<Blob | undefined>();
				const uploading = deferred<void>();

				filePreviews.make.and.returnValue(made.promise);
				chatFiles.uploadPreview.and.returnValue(uploading.promise);
				await service.attachFiles('all', [pdf('photo.png')]);
				await settle();

				expect(filePreviews.make).toHaveBeenCalledOnceWith(filesOf()[0].file, jasmine.any(AbortSignal));
				expect(statusesOf()).toEqual(['uploaded']);
				expect(previewsOf()).toEqual(['making']);
				expect(service.stateOf('all')!.readyToSend()).toBeFalse();

				made.resolve(preview);
				await settle();

				expect(chatFiles.uploadPreview).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileId: 'id-photo.png' }),
					preview,
					jasmine.any(AbortSignal)
				);
				expect(previewsOf()).toEqual(['uploading']);
				expect(service.stateOf('all')!.readyToSend()).toBeFalse();

				uploading.resolve();
				await settle();

				expect(previewsOf()).toEqual(['done']);
				expect(service.stateOf('all')!.readyToSend()).toBeTrue();
			});

			it('makes the preview of a PDF the same way', async () => {
				filePreviews.make.and.resolveTo(preview);
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				expect(chatFiles.uploadPreview).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileId: 'id-slides.pdf' }),
					preview,
					jasmine.any(AbortSignal)
				);
				expect(previewsOf()).toEqual(['done']);
			});

			it('makes no preview of a file of another type', async () => {
				await service.attachFiles('all', [pdf('contract.docx')]);
				await settle();

				expect(filePreviews.make).not.toHaveBeenCalled();
				expect(previewsOf()).toEqual(['none']);
				expect(service.stateOf('all')!.readyToSend()).toBeTrue();
			});

			it('sends the file without a preview when it cannot be made, as a PDF with a password', async () => {
				filePreviews.make.and.resolveTo(undefined);
				await service.attachFiles('all', [pdf('secret.pdf')]);
				await settle();

				expect(chatFiles.uploadPreview).not.toHaveBeenCalled();
				expect(previewsOf()).toEqual(['none']);
				expect(service.stateOf('all')!.readyToSend()).toBeTrue();
			});

			it('gives up a preview that is not ready 10 seconds after its file uploaded', async () => {
				jasmine.clock().install();

				try {
					filePreviews.make.and.returnValue(new Promise(() => {}));
					await service.attachFiles('all', [pdf('photo.png')]);
					await settle();
					jasmine.clock().tick(9_999);
					await settle();

					expect(previewsOf()).toEqual(['making']);

					jasmine.clock().tick(1);
					await settle();

					expect(previewsOf()).toEqual(['none']);
					expect(service.stateOf('all')!.readyToSend()).toBeTrue();
					expect(chatFiles.uploadPreview).not.toHaveBeenCalled();
				} finally {
					jasmine.clock().uninstall();
				}
			});

			it('does not hold the message back when its preview fails to upload', async () => {
				filePreviews.make.and.resolveTo(preview);
				chatFiles.uploadPreview.and.rejectWith(new HttpErrorResponse({ status: 503 }));
				await service.attachFiles('all', [pdf('photo.png')]);
				await settle();

				expect(previewsOf()).toEqual(['none']);
				expect(service.stateOf('all')!.readyToSend()).toBeTrue();

				await service.sendDraft('look');

				expect(chatFiles.send).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileIds: ['id-photo.png'] })
				);
			});

			it('cuts the upload of the preview of a file that is removed', async () => {
				filePreviews.make.and.resolveTo(preview);
				chatFiles.uploadPreview.and.returnValue(new Promise(() => {}));
				await service.attachFiles('all', [pdf('photo.png')]);
				await settle();

				service.removeFile('all', filesOf()[0].id);

				expect(chatFiles.uploadPreview.calls.mostRecent().args[2].aborted).toBeTrue();
				expect(chatFiles.discard).toHaveBeenCalledOnceWith('id-photo.png');
			});

			it('gives up a preview whose upload takes longer than 10 seconds, and does not hold the message back', async () => {
				jasmine.clock().install();

				try {
					filePreviews.make.and.resolveTo(preview);
					chatFiles.uploadPreview.and.callFake(
						(_fileId, _preview, signal) =>
							new Promise<void>((_resolve, reject) =>
								signal.addEventListener('abort', () => reject(signal.reason))
							)
					);
					await service.attachFiles('all', [pdf('photo.png')]);
					await settle();
					jasmine.clock().tick(9_999);
					await settle();

					expect(previewsOf()).toEqual(['uploading']);
					expect(service.stateOf('all')!.readyToSend()).toBeFalse();

					jasmine.clock().tick(1);
					await settle();

					expect(previewsOf()).toEqual(['none']);
					expect(service.stateOf('all')!.readyToSend()).toBeTrue();
				} finally {
					jasmine.clock().uninstall();
				}
			});

			describe('cuts the upload of a preview in progress when', () => {
				const attachWithUploadingPreview = async () => {
					filePreviews.make.and.resolveTo(preview);
					chatFiles.uploadPreview.and.returnValue(new Promise(() => {}));
					await service.attachFiles('all', [pdf('photo.png')]);
					await settle();
				};

				const cut = () => chatFiles.uploadPreview.calls.mostRecent().args[2].aborted;

				it('the participant can no longer share files', async () => {
					await attachWithUploadingPreview();

					sharesFiles.set(false);
					TestBed.tick();

					expect(cut()).toBeTrue();
				});

				it('the participant loses chatWrite', async () => {
					await attachWithUploadingPreview();

					chatInput.set(false);
					TestBed.tick();

					expect(cut()).toBeTrue();
				});

				it('the participant leaves the meeting', async () => {
					await attachWithUploadingPreview();

					service.clear();

					expect(cut()).toBeTrue();
				});
			});

			it('does not upload the preview of a file removed while it was being made', async () => {
				const made = deferred<Blob | undefined>();

				filePreviews.make.and.returnValue(made.promise);
				await service.attachFiles('all', [pdf('photo.png')]);
				await settle();

				service.removeFile('all', filesOf()[0].id);
				made.resolve(preview);
				await settle();

				expect(chatFiles.uploadPreview).not.toHaveBeenCalled();
			});

			it('leaves no preview for a file that failed, and makes it again when it is retried', async () => {
				filePreviews.make.and.resolveTo(preview);
				chatFiles.upload.and.rejectWith(new HttpErrorResponse({ status: 503 }));
				await service.attachFiles('all', [pdf('photo.png')]);
				await settle();

				expect(statusesOf()).toEqual(['failed']);
				expect(previewsOf()).toEqual(['none']);

				chatFiles.upload.and.callFake(async (file) => asFile(file));
				service.retryFile('all', filesOf()[0].id);
				await settle();

				expect(filePreviews.make).toHaveBeenCalledTimes(2);
				expect(chatFiles.uploadPreview).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileId: 'id-photo.png' }),
					preview,
					jasmine.any(AbortSignal)
				);
				expect(previewsOf()).toEqual(['done']);
			});

			it('does not make the preview of a file the server refuses', async () => {
				sharesFiles.set(true);
				await service.attachFiles('all', [pdf('photo.png', 60 * 1024 * 1024)]);
				await settle();

				expect(statusesOf()).toEqual(['refused']);
				expect(filePreviews.make).not.toHaveBeenCalled();
				expect(previewsOf()).toEqual(['none']);
			});
		});

		describe('when an upload does not succeed', () => {
			it('says the upload failed when the server is out of reach or unavailable, and retrying uploads it again', async () => {
				chatFiles.upload.and.rejectWith(new HttpErrorResponse({ status: 503 }));
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				expect(filesOf()[0]).toEqual(
					jasmine.objectContaining({ status: 'failed', reason: { kind: 'failed' } })
				);

				chatFiles.upload.and.callFake(async (file) => asFile(file));
				service.retryFile('all', filesOf()[0].id);
				await settle();

				expect(statusesOf()).toEqual(['uploaded']);
				expect(filesOf()[0].loaded).toBe(2048);
			});

			it('says the connection dropped as a failure too', async () => {
				chatFiles.upload.and.rejectWith(new HttpErrorResponse({ status: 0 }));
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				expect(statusesOf()).toEqual(['failed']);
			});

			it('says the size of a file the server finds too large, with the limit', async () => {
				chatFiles.upload.and.rejectWith(new HttpErrorResponse({ status: 413 }));
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				expect(filesOf()[0]).toEqual(
					jasmine.objectContaining({
						status: 'refused',
						reason: { kind: 'too-large', size: 2048, limitBytes: LIMITS.maxSizeBytes }
					})
				);
			});

			it('says the content of a file does not match its type when the server refuses it with 415', async () => {
				chatFiles.upload.and.rejectWith(new HttpErrorResponse({ status: 415 }));
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				expect(filesOf()[0]).toEqual(
					jasmine.objectContaining({ status: 'refused', reason: { kind: 'content' } })
				);
			});

			it('does not retry a file that was not a failure', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();
				chatFiles.upload.calls.reset();

				service.retryFile('all', filesOf()[0].id);

				expect(chatFiles.upload).not.toHaveBeenCalled();
			});
		});

		describe('removing', () => {
			it('cuts the upload of a file that is still uploading', async () => {
				holdUploads();
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				service.removeFile('all', filesOf()[0].id);

				expect(uploadsAwaiting[0].signal.aborted).toBeTrue();
				expect(filesOf()).toEqual([]);
				expect(chatFiles.discard).not.toHaveBeenCalled();
			});

			it('discards on the server a file that had uploaded', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				service.removeFile('all', filesOf()[0].id);

				expect(chatFiles.discard).toHaveBeenCalledOnceWith('id-slides.pdf');
				expect(filesOf()).toEqual([]);
			});

			it('names a new message after the last file is removed', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				const first = service.stateOf('all')!.draftMessageId;

				service.removeFile('all', filesOf()[0].id);
				await service.attachFiles('all', [pdf('slides.pdf')]);

				expect(first).toBeDefined();
				expect(service.stateOf('all')!.draftMessageId).not.toBe(first);
			});
		});

		describe('files left uploaded by an earlier page', () => {
			it('asks the server to discard them before the first upload of the meeting, once', async () => {
				const order: string[] = [];

				chatFiles.discardAll.and.callFake(async () => void order.push('discardAll'));
				chatFiles.upload.and.callFake(async (file) => {
					order.push('upload');
					return asFile(file);
				});

				await service.attachFiles('all', [pdf('a.pdf')]);
				await settle();
				await service.attachFiles('all', [pdf('b.pdf')]);
				await settle();

				expect(order).toEqual(['discardAll', 'upload', 'upload']);
			});

			it('asks again in the next meeting', async () => {
				await service.attachFiles('all', [pdf('a.pdf')]);
				await settle();
				service.clear();
				TestBed.tick();
				await service.attachFiles('all', [pdf('b.pdf')]);
				await settle();

				expect(chatFiles.discardAll).toHaveBeenCalledTimes(2);
			});

			it('uploads nothing when the server does not answer that request, and Retry asks again before uploading', async () => {
				chatFiles.discardAll.and.rejectWith(new HttpErrorResponse({ status: 503 }));
				await service.attachFiles('all', [pdf('a.pdf')]);
				await settle();

				expect(statusesOf()).toEqual(['failed']);
				expect(chatFiles.upload).not.toHaveBeenCalled();

				chatFiles.discardAll.and.resolveTo();
				service.retryFile('all', filesOf()[0].id);
				await settle();
				await service.attachFiles('all', [pdf('b.pdf')]);
				await settle();

				expect(statusesOf()).toEqual(['uploaded', 'uploaded']);
				expect(chatFiles.discardAll).toHaveBeenCalledTimes(2);
			});
		});

		describe('when the participant can no longer share', () => {
			it('discards what the draft holds, cutting the uploads that are going on', async () => {
				holdUploads();
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();
				uploadsAwaiting[0].done.next(asFile(uploadsAwaiting[0].file));
				await settle();
				await service.attachFiles('all', [pdf('panel.png')]);
				await settle();

				sharesFiles.set(false);
				TestBed.tick();

				expect(filesOf()).toEqual([]);
				expect(chatFiles.discard).toHaveBeenCalledOnceWith('id-slides.pdf');
				expect(uploadsAwaiting[1].signal.aborted).toBeTrue();
			});

			it('leaves the draft of a chat the participant can still share in', async () => {
				becomeModeratorOfTheMeeting();
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await service.attachFiles('moderators', [pdf('budget.pdf')]);
				await settle();

				permissions.set({ chatRead: true, chatWrite: true });
				badge.set(undefined);
				metadataBadge.set(undefined);
				TestBed.tick();

				expect(filesOf('all').length).toBe(1);
				expect(filesOf('moderators')).toEqual([]);
			});
		});

		describe('sending', () => {
			it('sends nothing while a file uploads', async () => {
				holdUploads();
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				expect(await service.sendDraft('here', undefined, undefined, 'all')).toBeUndefined();
				expect(sendText).not.toHaveBeenCalled();
				expect(chatFiles.send).not.toHaveBeenCalled();
			});

			it('sends the text with the files in the order they were attached, as one message under the id of the draft', async () => {
				await service.attachFiles('all', [pdf('slides.pdf'), pdf('panel.png')]);
				await settle();
				const draftId = service.stateOf('all')!.draftMessageId!;

				const sent = await service.sendDraft('here they are', undefined, undefined, 'all');

				expect(chatFiles.send).toHaveBeenCalledOnceWith({
					messageId: draftId,
					channel: 'all',
					fileIds: ['id-slides.pdf', 'id-panel.png']
				});
				expect(sendText).toHaveBeenCalledOnceWith('here they are', {
					topic: 'chat.all.message',
					destinationIdentities: ['reader'],
					attributes: {
						'meet.messageId': draftId,
						'meet.sendDate': jasmine.stringMatching(/^\d+$/),
						'meet.files': JSON.stringify([
							{
								fileId: 'id-slides.pdf',
								name: 'slides.pdf',
								mimeType: 'application/pdf',
								size: 2048
							},
							{ fileId: 'id-panel.png', name: 'panel.png', mimeType: 'application/pdf', size: 2048 }
						])
					}
				});
				expect(sent?.files?.map(({ name }) => name)).toEqual(['slides.pdf', 'panel.png']);
				expect(chatMessages()[0]).toEqual(
					jasmine.objectContaining({ message: 'here they are', isLocal: true })
				);
				expect(filesOf()).toEqual([]);
				expect(service.stateOf('all')!.draftMessageId).toBeUndefined();
			});

			it('sends a message with only files', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				const sent = await service.sendDraft('', undefined, undefined, 'all');

				expect(sendText).toHaveBeenCalledOnceWith('', jasmine.anything());
				expect(sent?.message).toBe('');
				expect(sent?.files?.length).toBe(1);
			});

			it('sends nothing while a file has failed to upload, until it is retried or removed', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();
				chatFiles.upload.and.rejectWith(new HttpErrorResponse({ status: 503 }));
				await service.attachFiles('all', [pdf('panel.png')]);
				await settle();

				expect(statusesOf()).toEqual(['uploaded', 'failed']);
				expect(await service.sendDraft('here', undefined, undefined, 'all')).toBeUndefined();
				expect(chatFiles.send).not.toHaveBeenCalled();

				service.removeFile('all', filesOf()[1].id);
				await service.sendDraft('here', undefined, undefined, 'all');

				expect(chatFiles.send).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileIds: ['id-slides.pdf'] })
				);
			});

			it('sends without the files that were refused', async () => {
				await service.attachFiles('all', [pdf('slides.pdf'), new File(['x'], 'run.exe')]);
				await settle();

				expect(statusesOf()).toEqual(['uploaded', 'refused']);

				await service.sendDraft('here', undefined, undefined, 'all');

				expect(chatFiles.send).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileIds: ['id-slides.pdf'] })
				);
				expect(filesOf()).toEqual([]);
			});

			describe('while the message is on its way to the server', () => {
				let server: { answers: () => void; refuses: () => void };
				let sending: Promise<ChatMessage | undefined>;

				beforeEach(async () => {
					await service.attachFiles('all', [pdf('slides.pdf')]);
					await settle();
					const uploaded = filesOf().flatMap(({ uploaded }) => uploaded ?? []);

					chatFiles.send.and.callFake(
						() =>
							new Promise((resolve, reject) => {
								server = {
									answers: () => resolve(uploaded),
									refuses: () => reject(new HttpErrorResponse({ status: 503 }))
								};
							})
					);
					service.stateOf('all')!.draft = 'here';
					sending = service.sendDraft('here', undefined, undefined, 'all');
				});

				it('says so, and lets no file of the draft be attached or removed', async () => {
					expect(service.stateOf('all')!.sending()).toBeTrue();

					expect(await service.attachFiles('all', [pdf('panel.png')])).toBeFalse();
					service.removeFile('all', filesOf()[0].id);

					expect(chatFiles.upload).toHaveBeenCalledTimes(1);
					expect(chatFiles.discard).not.toHaveBeenCalled();
					expect(statusesOf()).toEqual(['uploaded']);

					server.answers();
					await sending;
				});

				it('sends no second message', async () => {
					expect(await service.sendDraft('here', undefined, undefined, 'all')).toBeUndefined();

					server.answers();
					await sending;

					expect(chatFiles.send).toHaveBeenCalledTimes(1);
					expect(sendText).toHaveBeenCalledTimes(1);
				});

				it('takes the draft of the chat away when the message went', async () => {
					server.answers();
					await sending;

					expect(service.stateOf('all')!.sending()).toBeFalse();
					expect(filesOf()).toEqual([]);
					expect(service.stateOf('all')!.draft).toBe('');
				});

				it('discards nothing when the participant can no longer share, and leaves the files of the message that went', async () => {
					sharesFiles.set(false);
					TestBed.tick();

					expect(filesOf().length).toBe(1);
					expect(chatFiles.discard).not.toHaveBeenCalled();

					server.answers();
					const sent = await sending;
					TestBed.tick();

					expect(sent?.files?.map(({ name }) => name)).toEqual(['slides.pdf']);
					expect(filesOf()).toEqual([]);
					expect(chatFiles.discard).not.toHaveBeenCalled();
				});

				it('discards what the draft keeps when the message did not go and the participant can no longer share', async () => {
					sharesFiles.set(false);
					TestBed.tick();
					server.refuses();
					await expectAsync(sending).toBeRejected();
					TestBed.tick();

					expect(filesOf()).toEqual([]);
					expect(chatFiles.discard).toHaveBeenCalledOnceWith('id-slides.pdf');
				});

				it('publishes nothing when the participant loses chatWrite before the server answers', async () => {
					chatInput.set(false);
					TestBed.tick();
					server.answers();

					await expectAsync(sending).toBeRejected();

					expect(sendText).not.toHaveBeenCalled();
					expect(chatMessages()).toEqual([]);
					expect(service.stateOf('all')!.sending()).toBeFalse();
					expect(service.stateOf('all')!.sendFailed()).toBeTrue();
				});

				it('touches nothing of the next meeting when the participant left before the server answers', async () => {
					service.clear();
					TestBed.tick();
					service.stateOf('all')!.draft = 'next meeting';
					server.answers();

					await expectAsync(sending).toBeRejected();

					expect(sendText).not.toHaveBeenCalled();
					expect(chatMessages()).toEqual([]);
					expect(service.stateOf('all')!.draft).toBe('next meeting');
					expect(service.stateOf('all')!.sendFailed()).toBeFalse();
					expect(service.stateOf('all')!.sending()).toBeFalse();
				});

				it('shows nothing when the participant left while the message was delivered', async () => {
					let delivered!: () => void;

					sendText.and.returnValue(new Promise<void>((resolve) => (delivered = resolve)));
					server.answers();
					await settle();
					service.clear();
					TestBed.tick();
					delivered();

					await expectAsync(sending).toBeRejected();

					expect(chatMessages()).toEqual([]);
					expect(service.stateOf('all')!.sendFailed()).toBeFalse();
				});

				it('keeps the draft when the message did not go, and lets it change again', async () => {
					server.refuses();
					await expectAsync(sending).toBeRejected();

					expect(service.stateOf('all')!.sending()).toBeFalse();
					expect(statusesOf()).toEqual(['uploaded']);
					expect(service.stateOf('all')!.draft).toBe('here');
					expect(service.stateOf('all')!.sendFailed()).toBeTrue();
					expect(await service.attachFiles('all', [pdf('panel.png')])).toBeFalse();
					expect(filesOf().length).toBe(2);
				});
			});

			describe('a message of only text while files are attached', () => {
				let delivered: () => void;

				beforeEach(() => {
					sendText.and.returnValue(new Promise<void>((resolve) => (delivered = resolve)));
				});

				it('takes none of the files attached while it is on its way, and does not lock the draft', async () => {
					const sending = service.sendDraft('hello', undefined, undefined, 'all');

					await service.attachFiles('all', [pdf('slides.pdf')]);
					await settle();

					expect(service.stateOf('all')!.sending()).toBeFalse();

					delivered();
					await sending;

					expect(statusesOf()).toEqual(['uploaded']);
					expect(service.stateOf('all')!.draftMessageId).toBeDefined();
				});

				it('does not unlock the draft that a message with files locked meanwhile', async () => {
					const texting = service.sendDraft('hello', undefined, undefined, 'all');

					await service.attachFiles('all', [pdf('slides.pdf')]);
					await settle();
					chatFiles.send.and.returnValue(new Promise(() => undefined));
					void service.sendDraft('with files', undefined, undefined, 'all');
					delivered();
					await texting;

					expect(service.stateOf('all')!.sending()).toBeTrue();
				});
			});

			it('sends nothing for a blank text without files', async () => {
				expect(await service.sendDraft('  ', undefined, undefined, 'all')).toBeUndefined();
				expect(sendText).not.toHaveBeenCalled();
			});

			it('sends the files of a chat only to the chat they were attached in', async () => {
				becomeModeratorOfTheMeeting();
				await service.attachFiles('moderators', [pdf('budget.pdf')]);
				await settle();

				await service.sendDraft('hello', undefined, undefined, 'all');

				expect(chatFiles.send).not.toHaveBeenCalled();
				expect(filesOf('moderators').length).toBe(1);
			});

			it('never gives the files of the draft to a message sent without it', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				await service.sendMessage('from the host');

				expect(chatFiles.send).not.toHaveBeenCalled();
				expect(sendText.calls.mostRecent().args[1].attributes['meet.files']).toBeUndefined();
				expect(filesOf().length).toBe(1);
			});

			it('sends nothing, keeping the files of the draft, when the server cannot be reached', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();
				chatFiles.send.and.rejectWith(new HttpErrorResponse({ status: 0 }));

				await expectAsync(service.sendDraft('here it is', undefined, undefined, 'all')).toBeRejected();

				expect(sendText).not.toHaveBeenCalled();
				expect(chatMessages()).toEqual([]);
				expect(statusesOf()).toEqual(['uploaded']);
			});

			it('sends the message under the same id when it is sent again after a failure', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();
				const draftId = service.stateOf('all')!.draftMessageId;
				chatFiles.send.and.rejectWith(new HttpErrorResponse({ status: 503 }));
				await expectAsync(service.sendDraft('x', undefined, undefined, 'all')).toBeRejected();
				chatFiles.send.and.callFake(async ({ fileIds }) =>
					fileIds.map((fileId) => ({
						fileId,
						name: 'slides.pdf',
						mimeType: 'application/pdf',
						size: 2048
					}))
				);

				await service.sendDraft('x', undefined, undefined, 'all');

				expect(chatFiles.send.calls.mostRecent().args[0].messageId).toBe(draftId!);
			});

			it('sends nothing when the header of the stream would not fit, for the many who read the chat', async () => {
				remoteParticipants = Array.from({ length: 1_500 }, (_, i) => ({
					identity: `participant-${String(i).padStart(5, '0')}`,
					canReadChat: true
				}));
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				await expectAsync(service.sendDraft('here', undefined, undefined, 'all')).toBeRejected();

				expect(chatFiles.send).not.toHaveBeenCalled();
				expect(sendText).not.toHaveBeenCalled();
				expect(statusesOf()).toEqual(['uploaded']);
			});
		});

		describe('sending files without the input', () => {
			const sendFiles = (files: File[], text = '') => service.sendFiles('all', text, files);

			it('fails and discards what it uploaded when the chat is no longer shown once the files upload', async () => {
				expect(service.stateOf('moderators')).toBeUndefined();

				await expectAsync(service.sendFiles('moderators', '', [pdf('slides.pdf')])).toBeRejected();

				expect(chatFiles.send).not.toHaveBeenCalled();
				expect(chatFiles.discard).toHaveBeenCalledOnceWith('id-slides.pdf');
			});

			it('uploads the files one after the other and sends them in that order as one message', async () => {
				holdUploads();
				const sending = sendFiles([pdf('slides.pdf'), pdf('panel.png')], 'the plan');
				await settle();

				expect(uploadsAwaiting.map(({ file }) => file.name)).toEqual(['slides.pdf']);

				uploadsAwaiting[0].done.next(asFile(uploadsAwaiting[0].file));
				await settle();

				expect(uploadsAwaiting.map(({ file }) => file.name)).toEqual(['slides.pdf', 'panel.png']);

				uploadsAwaiting[1].done.next(asFile(uploadsAwaiting[1].file));
				const sent = await sending;

				expect(chatFiles.send).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ channel: 'all', fileIds: ['id-slides.pdf', 'id-panel.png'] })
				);
				expect(sent?.files?.map(({ name }) => name)).toEqual(['slides.pdf', 'panel.png']);
				expect(sent?.message).toBe('the plan');
				expect(chatMessages()).toEqual([jasmine.objectContaining({ message: 'the plan', isLocal: true })]);
			});

			it('sends a message with only files', async () => {
				const sent = await sendFiles([pdf('slides.pdf')]);

				expect(sendText).toHaveBeenCalledOnceWith('', jasmine.anything());
				expect(sent?.message).toBe('');
				expect(sent?.files?.length).toBe(1);
			});

			it('uploads the preview of each file after it and before sending', async () => {
				const preview = new Blob(['preview']);
				const order: string[] = [];

				filePreviews.make.and.resolveTo(preview);
				chatFiles.upload.and.callFake(async (file) => {
					order.push(`upload ${file.name}`);

					return asFile(file);
				});
				chatFiles.uploadPreview.and.callFake(async ({ fileId }) => void order.push(`preview ${fileId}`));
				chatFiles.send.and.callFake(async ({ fileIds }) => {
					order.push('send');

					return fileIds.map((fileId) => ({
						fileId,
						name: fileId,
						mimeType: 'application/pdf',
						size: 1
					}));
				});

				await sendFiles([pdf('slides.pdf'), pdf('photo.png')]);

				expect(order).toEqual([
					'upload slides.pdf',
					'preview id-slides.pdf',
					'upload photo.png',
					'preview id-photo.png',
					'send'
				]);
			});

			it('sends the file without a preview that fails to upload', async () => {
				filePreviews.make.and.resolveTo(new Blob(['preview']));
				chatFiles.uploadPreview.and.rejectWith(new HttpErrorResponse({ status: 503 }));

				const sent = await sendFiles([pdf('slides.pdf')]);

				expect(sent?.files?.length).toBe(1);
				expect(chatFiles.discard).not.toHaveBeenCalled();
			});

			it('leaves the draft of the chat as it was', async () => {
				await service.attachFiles('all', [pdf('notes.pdf')]);
				await settle();
				service.stateOf('all')!.draft = 'see you';

				await sendFiles([pdf('slides.pdf')]);

				expect(service.stateOf('all')!.draft).toBe('see you');
				expect(filesOf().map(({ file }) => file.name)).toEqual(['notes.pdf']);
				expect(chatFiles.send).toHaveBeenCalledOnceWith(
					jasmine.objectContaining({ fileIds: ['id-slides.pdf'] })
				);
			});

			it('discards what it uploaded and sends nothing when an upload fails', async () => {
				const failure = new HttpErrorResponse({ status: 503 });
				chatFiles.upload.and.callFake(async (file) => {
					if (file.name === 'panel.png') throw failure;

					return asFile(file);
				});

				await expectAsync(sendFiles([pdf('slides.pdf'), pdf('panel.png')])).toBeRejectedWith(failure);

				expect(chatFiles.discard.calls.allArgs()).toEqual([['id-slides.pdf']]);
				expect(chatFiles.send).not.toHaveBeenCalled();
				expect(sendText).not.toHaveBeenCalled();
				expect(chatMessages()).toEqual([]);
			});

			it('discards every file it uploaded and sends nothing when the server refuses the message', async () => {
				const failure = new HttpErrorResponse({ status: 503 });
				chatFiles.send.and.rejectWith(failure);

				await expectAsync(sendFiles([pdf('slides.pdf'), pdf('panel.png')])).toBeRejectedWith(failure);

				expect(chatFiles.discard.calls.allArgs()).toEqual([['id-slides.pdf'], ['id-panel.png']]);
				expect(sendText).not.toHaveBeenCalled();
				expect(chatMessages()).toEqual([]);
			});

			it('names the reason of the first file the limits refuse, uploading nothing', async () => {
				const refusalOf = (...files: File[]) => service.refusalOfFiles(files);

				expect(await refusalOf(pdf('slides.pdf'))).toBeUndefined();
				expect(await refusalOf(pdf('slides.pdf'), pdf('installer.exe'), pdf('empty.pdf', 0))).toEqual({
					kind: 'type'
				});
				expect(await refusalOf(pdf('empty.pdf', 0))).toEqual({ kind: 'empty' });
				expect(await refusalOf(pdf('demo.mov', 180 * 1024 * 1024))).toEqual({
					kind: 'too-large',
					size: 180 * 1024 * 1024,
					limitBytes: LIMITS.maxSizeBytes
				});
				expect(chatFiles.upload).not.toHaveBeenCalled();
			});

			it('rejects when the limits cannot be read', async () => {
				chatFiles.limits.and.rejectWith(new Error('offline'));

				await expectAsync(service.refusalOfFiles([pdf()])).toBeRejected();
			});
		});

		describe('receiving', () => {
			const slides: MeetChatFile = {
				fileId: 'f1',
				name: 'slides.pdf',
				mimeType: 'application/pdf',
				size: 2048
			};
			const panel: MeetChatFile = { fileId: 'f2', name: 'panel.png', mimeType: 'image/png', size: 4096 };
			const arrives = (text: string, files: unknown) =>
				service.addRemoteMessage(text, alice, {
					'meet.messageId': newIdOf(alice),
					...(files !== undefined && {
						'meet.files': typeof files === 'string' ? files : JSON.stringify(files)
					})
				});

			it('shows the text and the files of a message in the order they come', () => {
				arrives('here they are', [slides, panel]);

				expect(chatMessages()[0]).toEqual(
					jasmine.objectContaining({ message: 'here they are', files: [slides, panel] })
				);
			});

			it('shows a message with files and no text', () => {
				arrives('', [slides]);

				expect(chatMessages().length).toBe(1);
				expect(chatMessages()[0].message).toBe('');
				expect(chatMessages()[0].files).toEqual([slides]);
			});

			it('shows a message with files and a text that is only whitespace as one with no text', () => {
				arrives('   ', [slides]);

				expect(chatMessages()[0].message).toBe('');
				expect(chatMessages()[0].files).toEqual([slides]);
			});

			it('shows the names of the files without the characters that change the direction of text', () => {
				arrives('', [
					{ ...slides, name: 'invoice_\u202Efdp.zip' },
					{ ...panel, name: '100% real\u200F.png' }
				]);

				expect(chatMessages()[0].files!.map(({ name }) => name)).toEqual(['invoice_fdp.zip', '100% real.png']);
			});

			it('discards a message with neither text nor files, and ignores a list of files that is not one', () => {
				arrives('', undefined);
				arrives('', 'not json');
				arrives('', [{ fileId: 'x' }]);
				arrives('with text', 'not json');

				expect(texts()).toEqual(['with text']);
				expect(chatMessages()[0].files).toBeUndefined();
			});

			it('counts a message with only files as unread', () => {
				arrives('', [slides]);

				expect(service.unreadMessages()).toBe(1);
			});
		});

		describe('deleting a message with files in a chat that is not saved', () => {
			const sendWithFiles = async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				return (await service.sendDraft('', undefined, undefined, 'all'))!;
			};

			it('asks the server to delete its files', async () => {
				const sent = await sendWithFiles();

				await service.delete(sent);

				expect(chatFiles.deleteOfMessage).toHaveBeenCalledOnceWith(sent.messageId!);
			});

			it('asks once more when the server fails, and stops there', async () => {
				const sent = await sendWithFiles();
				chatFiles.deleteOfMessage.and.rejectWith(new HttpErrorResponse({ status: 503 }));

				await service.delete(sent);

				expect(chatFiles.deleteOfMessage).toHaveBeenCalledTimes(2);
				expect(service.isDeleted(sent)).toBeTrue();
			});

			it('asks nothing for a message without files', async () => {
				await service.sendMessage('plain');

				await service.delete(chatMessages()[0]);

				expect(chatFiles.deleteOfMessage).not.toHaveBeenCalled();
			});
		});

		describe('what stands for a message where its text does', () => {
			const message = (overrides: Partial<ChatMessage>): ChatMessage => ({
				isLocal: false,
				participantName: 'Alice',
				message: '',
				sentAt: 1,
				messageId: 'alice:m',
				identity: 'alice',
				...overrides
			});
			const file = (name: string): MeetChatFile => ({
				fileId: name,
				name,
				mimeType: 'application/pdf',
				size: 1
			});

			it('is the text when the message has some', () => {
				expect(service.summaryOf(message({ message: 'hello', files: [file('slides.pdf')] }))).toBe('hello');
			});

			it('is the name of the only file of a message without text', () => {
				expect(service.summaryOf(message({ files: [file('slides.pdf')] }))).toBe('slides.pdf');
			});

			it('is the name of the first file and how many more there are', () => {
				const summary = service.summaryOf(
					message({ files: [file('slides.pdf'), file('panel.png'), file('notes.md')] })
				);

				expect(summary).toBe('PANEL.CHAT.FILES_SUMMARY slides.pdf 2');
			});

			it('is empty for a message that was deleted', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();
				const sent = (await service.sendDraft('', undefined, undefined, 'all'))!;
				await service.delete(sent);

				expect(service.summaryOf(sent)).toBe('');
			});
		});

		describe('the end of the meeting', () => {
			it('cuts the uploads under way', async () => {
				holdUploads();
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				service.clear();

				expect(uploadsAwaiting[0].signal.aborted).toBeTrue();
			});
		});

		const becomeModeratorOfTheMeeting = () => {
			badge.set(MeetRoomMemberUIBadge.MODERATOR);
			permissions.set({ chatRead: true, chatWrite: true });
			metadataBadge.set(MeetRoomMemberUIBadge.MODERATOR);
			TestBed.tick();
		};
	});

	describe('files of the chat in a meeting that saves it', () => {
		beforeEach(() => {
			configure();
			remoteParticipants = [{ identity: 'reader', canReadChat: true }];
			sharesFiles.set(true);
			chatFiles.limits.and.resolveTo({ maxSizeBytes: 50 * 1024 * 1024, allowedTypes: ['pdf'] });
			chatFiles.upload.and.callFake(async (file) => ({
				fileId: `id-${file.name}`,
				name: file.name,
				mimeType: 'application/pdf',
				size: file.size
			}));
			chatFiles.send.and.callFake(async ({ fileIds }) =>
				fileIds.map((fileId) => ({
					fileId,
					name: fileId.slice(3),
					mimeType: 'application/pdf',
					size: 2048
				}))
			);
		});

		describe('sending and deleting', () => {
			beforeEach(() => {
				start(SAVES);
				saveSocket.serverAccepts();
			});

			it('sends the copy for the server with the identifiers of the files and not the files', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();

				await service.sendDraft('here', undefined, undefined, 'all');

				expect(saveSocket.sent).toEqual([
					{
						type: 'chat.save',
						data: {
							messageId: jasmine.any(String),
							text: 'here',
							sendDate: jasmine.any(Number),
							fileIds: ['id-slides.pdf']
						}
					}
				]);
			});

			it('asks the server to delete no files when a message of the chat is deleted, as it deletes them itself', async () => {
				await service.attachFiles('all', [pdf('slides.pdf')]);
				await settle();
				const sent = (await service.sendDraft('here', undefined, undefined, 'all'))!;

				await service.delete(sent);

				expect(chatFiles.deleteOfMessage).not.toHaveBeenCalled();
			});
		});

		describe('in the history', () => {
			it('shows the files of a message that was saved with them', async () => {
				const files = [{ fileId: 'f1', name: 'slides.pdf', mimeType: 'application/pdf', size: 2048 }];
				store({ ...saved('', alice, 'alice:one'), files }, saved('plain', alice, 'alice:two'));

				start(SAVES);
				await settle();

				expect(chatMessages().map(({ files: shown }) => shown)).toEqual([files, undefined]);
			});
		});
	});

	describe('a file deleted through the REST API', () => {
		const pdf = { fileId: 'f1', name: 'plan.pdf', mimeType: 'application/pdf', size: 2048 };
		const markdown = { fileId: 'f2', name: 'notes.md', mimeType: 'text/markdown', size: 10 };
		const gone = { fileId: 'f1', name: '', mimeType: '', size: 0, deleteDate: 9_000 };

		let updated: ChatMessageChanged[];
		let fileDeletions: { channel: MeetChatChannel; fileId: string }[];

		const signal = (fileId = 'f1', messageId: string = M1) => ({
			roomId: 'room1',
			messageId,
			sender: { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER },
			channel: 'all' as const,
			fileId,
			deleteDate: 9_000
		});
		const shown = () => chatMessages().find(({ messageId }) => messageId === M1)!;

		const subscribe = () => {
			updated = [];
			fileDeletions = [];
			service.messageUpdated$.subscribe((change) => updated.push(change));
			service.fileDeletionReceived$.subscribe((change) => fileDeletions.push(change));
		};

		beforeEach(() => {
			configure();
			store({ ...saved('for today', alice, M1), files: [pdf, markdown] });
			start(SAVES);
			subscribe();
		});

		it('marks that file alone as deleted in the message the chat shows, and emits the message as it is now', async () => {
			await settle();

			service.addSystemFileDelete(signal());

			expect(service.filesOf(shown())).toEqual([gone, markdown]);
			expect(service.textOf(shown())).toBe('for today');
			expect(service.editedAtOf(shown())).toBeUndefined();
			expect(updated).toEqual([{ message: shown(), text: 'for today', files: [gone, markdown], reactions: [] }]);
			expect(fileDeletions).toEqual([{ channel: 'all', fileId: 'f1' }]);
		});

		it('emits nothing for a file it already marked, and only tells of one of a message the chat does not hold', async () => {
			await settle();
			service.addSystemFileDelete(signal());

			service.addSystemFileDelete(signal());
			service.addSystemFileDelete(signal('f9', M2));

			expect(updated.length).toBe(1);
			expect(fileDeletions.map(({ fileId }) => fileId)).toEqual(['f1', 'f1', 'f9']);
		});

		it('keeps a signal received before the history until it is in place, and then applies it without emitting it', async () => {
			service.addSystemFileDelete(signal());

			await settle();

			expect(service.filesOf(shown())).toEqual([gone, markdown]);
			expect(updated).toEqual([]);
		});

		it('marks the file in a message already shown when a reload brings it deleted, without emitting it', async () => {
			await settle();
			service.connectionLost();
			stored[0] = { ...stored[0], files: [gone, markdown] };

			await service.connectionRestored();

			expect(service.filesOf(shown())).toEqual([gone, markdown]);
			expect(updated).toEqual([]);
			expect(notificationService.showNotification).not.toHaveBeenCalled();
			expect(fileDeletions).toEqual([{ channel: 'all', fileId: 'f1' }]);
		});

		it('keeps the file deleted in the message an edit of it emits', async () => {
			await settle();
			service.addSystemFileDelete(signal());

			service.addRemoteEdit({ messageId: M1, text: 'for tomorrow' }, alice);

			expect(updated.at(-1)!.files).toEqual([gone, markdown]);
		});

		it('stands for a message with no text by the files it still has, and says so when it has none', async () => {
			await settle();
			const message = { ...shown(), messageId: M2, message: '' };
			state().append(message);

			state().setFileDeletion('f1', 9_000);

			expect(service.summaryOf(message)).toBe('notes.md');

			state().setFileDeletion('f2', 9_000);

			expect(service.summaryOf(message)).toBe('PANEL.CHAT.FILE_DELETED');
		});
	});
});
