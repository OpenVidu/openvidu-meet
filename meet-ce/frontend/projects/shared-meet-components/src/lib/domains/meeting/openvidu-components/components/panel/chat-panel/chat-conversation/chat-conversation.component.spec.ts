import { computed, provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import {
	MeetChatChannel,
	MeetChatMessageMention,
	MeetChatMessageReaction,
	MeetFileLimits,
	MeetParticipantType,
	MeetReaction,
	MeetRoomMemberUIBadge
} from '@openvidu-meet/typings';
import { EMPTY } from 'rxjs';
import { AssetsService } from '../../../../../../../shared/services/assets.service';
import { NavigationService } from '../../../../../../../shared/services/navigation.service';
import { RuntimeConfigService } from '../../../../../../../shared/services/runtime-config.service';
import { MeetingContextService } from '../../../../../services/meeting-context.service';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { SidenavMode } from '../../../../models/layout/layout.model';
import { ChatMessage } from '../../../../models/chat.model';
import { DraftFile } from '../../../../services/chat/chat-channel-state';
import { ChatFilesService } from '../../../../services/chat/chat-files.service';
import { ChatService, ReplyQuote } from '../../../../services/chat/chat.service';
import { MeetingThemeService } from '../../../../services/theme/meeting-theme.service';
import { MeetingThemeMode } from '../../../../models/theme.model';
import { E2eeService } from '../../../../services/e2ee/e2ee.service';
import { PanelService } from '../../../../services/panel/panel.service';
import { ParticipantService } from '../../../../services/participant/participant.service';
import { ChatEmojiPickerComponent } from '../chat-emoji-picker/chat-emoji-picker.component';
import { ChatMessageActionsComponent } from '../chat-message-actions/chat-message-actions.component';
import { ChatConversationComponent } from './chat-conversation.component';

/** The texts that say who is typing, as the translation engine holds them before it fills in the names. */
const TYPING_TEXTS: Record<string, string> = {
	'PANEL.CHAT.TYPING_ONE': '{name} is typing',
	'PANEL.CHAT.TYPING_TWO': '{first} and {second} are typing',
	'PANEL.CHAT.TYPING_SEVERAL': 'Several people are typing'
};

const at = (hours: number, minutes: number) => new Date(2026, 10, 30, hours, minutes).getTime();
const message = (text: string, overrides: Partial<ChatMessage> = {}): ChatMessage => ({
	isLocal: false,
	participantName: 'Alice',
	message: text,
	sentAt: at(17, 40),
	...overrides
});
const numbered = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, i) => message(`message-${from + i}`));

describe('ChatConversationComponent', () => {
	let fixture: ComponentFixture<ChatConversationComponent>;
	let messages: WritableSignal<ChatMessage[]>;
	let savesChat: WritableSignal<boolean>;
	let showsHistory: WritableSignal<boolean>;
	let loadingHistory: WritableSignal<boolean>;
	let canWrite: WritableSignal<boolean>;
	let sidenavMode: WritableSignal<SidenavMode>;
	let encrypted: boolean;
	let remoteParticipants: WritableSignal<
		{
			identity: string;
			colorProfile: string;
			name?: string;
			canReadChat?: boolean;
			moderator?: boolean;
			getBadge?: () => MeetRoomMemberUIBadge;
			joinedAt?: Date;
		}[]
	>;
	let mentions: WritableSignal<Record<string, MeetChatMessageMention[]>>;
	let loadEarlier: jasmine.Spy;
	let currentMeetingStart: number | undefined;
	let reactions: WritableSignal<Record<string, MeetChatMessageReaction[]>>;
	let toggleReaction: jasmine.Spy;
	let edits: WritableSignal<Record<string, { text: string; editedAt: number }>>;
	let editMessage: jasmine.Spy;
	let deletions: WritableSignal<Record<string, 'author' | 'moderator' | 'system'>>;
	let canDelete: boolean;
	let deleteMessage: jasmine.Spy;
	let hasEarlier: WritableSignal<boolean>;
	let sendMessage: jasmine.Spy;
	let filesEnabled: WritableSignal<boolean>;
	let attachable: WritableSignal<boolean>;
	let fileLimits: WritableSignal<MeetFileLimits | undefined>;
	let attachFiles: jasmine.Spy;
	let retryFile: jasmine.Spy;
	let removeFile: jasmine.Spy;
	let typed: jasmine.Spy;
	let stopTyping: jasmine.Spy;
	let typists: WritableSignal<Partial<Record<MeetChatChannel, string[]>>>;
	let readable: WritableSignal<MeetChatChannel[]>;
	/** What the state of each chat keeps of the unsent text. */
	let channelStates: Map<
		MeetChatChannel,
		{ draft: string; draftMentions: Map<string, MeetChatMessageMention> } & Record<string, unknown>
	>;

	const element = (selector: string): HTMLElement => fixture.nativeElement.querySelector(selector);
	const container = () => element('.messages-container');
	/** What each row of the list is, a message looking through the actions that wrap it. */
	const rowClasses = () =>
		[...container().children].map((row) =>
			row.tagName === 'OV-CHAT-MESSAGE-ACTIONS'
				? row.querySelector('.message, .system-message')!.className
				: row.className
		);

	const render = async () => {
		fixture.detectChanges();
		await fixture.whenStable();
	};

	function create(channel: MeetChatChannel = 'all') {
		fixture = TestBed.createComponent(ChatConversationComponent);
		fixture.componentRef.setInput('channel', channel);
		fixture.detectChanges();
	}

	let openInNewTab: jasmine.Spy;

	beforeEach(() => {
		openInNewTab = jasmine.createSpy('openInNewTab');
		messages = signal([]);
		savesChat = signal(false);
		showsHistory = signal(true);
		loadingHistory = signal(false);
		canWrite = signal(true);
		sidenavMode = signal(SidenavMode.SIDE);
		encrypted = false;
		remoteParticipants = signal([]);
		mentions = signal({});
		loadEarlier = jasmine.createSpy('loadEarlier').and.resolveTo();
		currentMeetingStart = at(16, 30);
		reactions = signal({});
		toggleReaction = jasmine.createSpy('toggleReaction').and.resolveTo();
		edits = signal({});
		editMessage = jasmine.createSpy('edit').and.resolveTo();
		deletions = signal({});
		canDelete = true;
		deleteMessage = jasmine.createSpy('delete').and.resolveTo();
		hasEarlier = signal(false);
		sendMessage = jasmine.createSpy('sendMessage').and.resolveTo();
		filesEnabled = signal(false);
		attachable = signal(false);
		fileLimits = signal(undefined);
		attachFiles = jasmine.createSpy('attachFiles').and.resolveTo(false);
		retryFile = jasmine.createSpy('retryFile');
		removeFile = jasmine.createSpy('removeFile');
		typed = jasmine.createSpy('typed');
		stopTyping = jasmine.createSpy('stopTyping');
		typists = signal({});
		readable = signal<MeetChatChannel[]>(['all']);
		channelStates = new Map();

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string, params?: Record<string, unknown>) =>
							TYPING_TEXTS[key] ?? (params ? `${key} ${Object.values(params).join(' ')}` : key),
						translationsLoaded: signal(0),
						locale: 'en',
						selectedLanguageOption: signal({ name: 'English', lang: 'en' })
					}
				},
				{ provide: AssetsService, useValue: { resolve: (path: string) => `/${path}` } },
				{ provide: RuntimeConfigService, useValue: { resolveUrl: (path: string) => `/meet${path}` } },
				{ provide: NavigationService, useValue: { openInNewTab } },
				{ provide: MeetingContextService, useValue: { roomSecret: signal('room-secret') } },
				{ provide: MeetingThemeService, useValue: { currentTheme: signal(MeetingThemeMode.Light) } },
				{
					provide: ChatService,
					useValue: {
						deletionReceived$: EMPTY,
						fileDeletionReceived$: EMPTY,
						stateOf: (channel: MeetChatChannel) => {
							if (!channelStates.has(channel)) {
								const files = signal<DraftFile[]>([]);
								const sending = signal(false);
								const sendFailed = signal(false);

								channelStates.set(channel, {
									messages,
									loading: loadingHistory,
									hasEarlierMessages: hasEarlier,
									reactions,
									files,
									sending,
									sendFailed,
									setSendFailed: (failed: boolean) => sendFailed.set(failed),
									readyToSend: computed(
										() =>
											!sending() &&
											!files().some(({ status }) => status === 'uploading' || status === 'failed')
									),
									draft: '',
									draftMentions: new Map()
								});
							}

							return channelStates.get(channel);
						},
						readableChannels: readable,
						canSendTo: () => canWrite(),
						savesChat,
						showsHistory,
						loadEarlier,
						meetingStartDate: () => currentMeetingStart,
						reactionsOf: ({ messageId }: ChatMessage) => reactions()[messageId!] ?? [],
						hasReacted: ({ messageId }: ChatMessage, reaction: MeetReaction) =>
							(reactions()[messageId!] ?? []).some(
								(entry) =>
									entry.reaction === reaction &&
									entry.participants.some(({ participantIdentity }) => participantIdentity === 'me')
							),
						canReactTo: ({ messageId, identity }: ChatMessage) =>
							canWrite() && messageId !== undefined && identity !== undefined && !deletions()[messageId],
						isDeleted: ({ messageId }: ChatMessage) => deletions()[messageId!] !== undefined,
						deletionTextKeyOf: ({ messageId }: ChatMessage) => {
							const by = deletions()[messageId!];

							const keys: Record<string, string> = {
								author: 'PANEL.CHAT.DELETED',
								moderator: 'PANEL.CHAT.DELETED_BY_MODERATOR',
								system: 'PANEL.CHAT.DELETED_BY_SYSTEM'
							};

							return by === undefined ? undefined : keys[by];
						},
						canDelete: ({ messageId }: ChatMessage) => canDelete && !deletions()[messageId!],
						delete: deleteMessage,
						toggleReaction,
						textOf: ({ messageId, message: text }: ChatMessage) => edits()[messageId!]?.text ?? text,
						editedAtOf: ({ messageId }: ChatMessage) => edits()[messageId!]?.editedAt,
						canEdit: ({ messageId, identity }: ChatMessage) =>
							canWrite() && messageId !== undefined && identity === 'me' && !deletions()[messageId],
						edit: editMessage,
						sendDraft: async (...args: unknown[]) => {
							const state = channelStates.get(args[3] as MeetChatChannel)!;

							(state['sendFailed'] as WritableSignal<boolean>).set(false);

							try {
								return await sendMessage(...args);
							} catch (error) {
								(state['sendFailed'] as WritableSignal<boolean>).set(true);
								throw error;
							}
						},
						filesEnabled,
						fileLimits,
						canAttachTo: () => attachable(),
						attachFiles,
						retryFile,
						removeFile,
						summaryOf: ({ messageId, message: text, files }: ChatMessage) =>
							(edits()[messageId!]?.text ?? text) ||
							(files ? `${files[0].name}${files.length > 1 ? ` and ${files.length - 1} more` : ''}` : ''),
						typed,
						stopTyping,
						typingNames: (channel: MeetChatChannel) => typists()[channel] ?? [],
						filesOf: ({ files }: ChatMessage) => files,
						mentionsOf: ({ messageId }: ChatMessage) =>
							deletions()[messageId!] ? undefined : mentions()[messageId!],
						mentionsMe: ({ messageId, isLocal }: ChatMessage) =>
							!isLocal &&
							!deletions()[messageId!] &&
							(mentions()[messageId!] ?? []).some(
								(mention) => mention.type === 'all' || mention.participantIdentity === 'me'
							),
						canReplyTo: ({ messageId, identity }: ChatMessage) =>
							canWrite() && messageId !== undefined && identity !== undefined && !deletions()[messageId],
						replyQuoteOf: (reply: ChatMessage): ReplyQuote | undefined => {
							const { replyTo } = reply;

							if (!replyTo || deletions()[reply.messageId!]) return undefined;

							const original = messages().find(
								({ messageId, identity }) =>
									messageId === replyTo.messageId && identity === replyTo.participantIdentity
							);

							if (original)
								return { state: deletions()[original.messageId!] ? 'deleted' : 'shown', original };

							return hasEarlier() ? { state: 'earlier', name: 'Alice' } : { state: 'unavailable' };
						}
					}
				},
				{
					provide: PanelService,
					useValue: {
						isChatPanelOpened: () => true,
						coversMeeting: computed(() => sidenavMode() === SidenavMode.OVER)
					}
				},
				{
					provide: E2eeService,
					useValue: {
						get isEnabled() {
							return encrypted;
						}
					}
				},
				{
					provide: ParticipantService,
					useValue: {
						remoteParticipants: () =>
							remoteParticipants().map((participant) => ({
								...participant,
								chatAccessIn: (channel: MeetChatChannel) => ({
									read:
										participant.canReadChat === true &&
										(channel === 'all' || participant.moderator === true)
								})
							})),
						getMyIdentity: () => 'me'
					}
				}
			]
		});
	});

	afterEach(() => jasmine.clock().uninstall());

	describe('senders and notices', () => {
		const headers = () =>
			[...fixture.nativeElement.querySelectorAll('.participant-name-container p')].map((p) =>
				(p as HTMLElement).textContent!.replace(/\s+/g, ' ').trim()
			);

		it('heads each message with the sender and the time it was sent, "You" for the own', async () => {
			messages.set([
				message('hi', { sentAt: at(17, 40) }),
				message('mine', { isLocal: true, participantName: 'Me', sentAt: at(17, 42) })
			]);
			create();
			await render();

			expect(headers()).toEqual(['Alice \u00b7 17:40', 'PANEL.CHAT.YOU \u00b7 17:42']);
		});

		it('labels the messages of an anonymous participant, and not the own', async () => {
			messages.set([
				message('hi', { type: MeetParticipantType.ANONYMOUS }),
				message('mine', { isLocal: true, type: MeetParticipantType.ANONYMOUS }),
				message('hello')
			]);
			create();
			await render();

			const labels = [...fixture.nativeElement.querySelectorAll('.message')].map((row: HTMLElement) =>
				row.querySelector('.anonymous-label')?.textContent?.trim()
			);

			expect(labels).toEqual(['PANEL.CHAT.ANONYMOUS', undefined, undefined]);
		});

		it('aligns the own messages to the right, without avatar, and the others to the left, with theirs', async () => {
			messages.set([message('hi'), message('mine', { isLocal: true })]);
			create();
			await render();

			const [others, own] = [...fixture.nativeElement.querySelectorAll('.message')] as HTMLElement[];

			expect(others.classList).toContain('left');
			expect(others.querySelector('ov-participant-avatar')).not.toBeNull();
			expect(own.classList).toContain('right');
			expect(own.querySelector('ov-participant-avatar')).toBeNull();
			expect(
				own.getBoundingClientRect().right - own.querySelector('.chat-message')!.getBoundingClientRect().right
			)
				.withContext('the bubble sits at the right edge')
				.toBeLessThan(1);
		});

		it('gives the avatar the color of the participant who sent the message, a neutral one when they left', async () => {
			remoteParticipants.set([{ identity: 'alice', colorProfile: 'rgb(1, 2, 3)' }]);
			messages.set([
				message('hi', { identity: 'alice' }),
				message('from history', { participantName: 'Diego', identity: 'diego' })
			]);
			create();
			await render();

			const colors = [...fixture.nativeElement.querySelectorAll('.panel-avatar')].map(
				(avatar) => (avatar as HTMLElement).style.backgroundColor
			);

			expect(colors).toEqual(['rgb(1, 2, 3)', 'rgb(213, 218, 224)']);
		});

		it('says that messages are removed at the end of a meeting that does not save them', async () => {
			create();
			await render();

			expect(element('.storage-notice').textContent).toContain('PANEL.CHAT.NOT_SAVED');
			expect(element('.storage-notice').textContent).not.toContain('PANEL.CHAT.SAVED');
		});

		it('says that messages will be saved in a meeting that saves them, whatever its history', async () => {
			savesChat.set(true);
			showsHistory.set(false);
			create();
			await render();

			expect(element('.storage-notice').textContent).toContain('PANEL.CHAT.SAVED');
			expect(element('.storage-notice').textContent).not.toContain('PANEL.CHAT.NOT_SAVED');
		});

		it('shows the end-to-end encryption notice, and no other, in an encrypted meeting', async () => {
			encrypted = true;
			create();
			await render();

			expect(element('.encrypted-notice').textContent).toContain('PANEL.CHAT.ENCRYPTED_TITLE');
			expect(element('.encrypted-notice').textContent).toContain('PANEL.CHAT.ENCRYPTED_BODY');
			expect(element('.storage-notice')).toBeNull();
		});

		it('shows a different-key notice among the messages, with its time, apart from the messages', async () => {
			messages.set([
				message('hello'),
				message('', { participantName: '', sentAt: at(17, 41), notice: 'different-key' }),
				message('hi')
			]);
			create();
			await render();

			expect(rowClasses()).toEqual(['message left', 'chat-notice', 'message left']);
			expect(element('.chat-notice').textContent!.replace(/\s+/g, ' ')).toContain(
				'PANEL.CHAT.NOTICE \u00b7 17:41'
			);
			expect(element('.chat-notice').textContent).toContain('PANEL.CHAT.DIFFERENT_KEY');
		});

		it('opens the link of a recording view page, by its path or its URL, with the room secret in a new tab', async () => {
			const origin = document.location.origin;
			messages.set([
				message('Recording finished: /meet/recording/room-1--EG_1--uid', { messageId: 's1', system: true }),
				message(`Recording finished: ${origin}/meet/recording/room-1--EG_2--uid`, {
					messageId: 's2',
					system: true
				}),
				message('See https://example.com/meet/recording/other', { messageId: 's3', system: true })
			]);
			create();
			await render();
			const links = Array.from(
				fixture.nativeElement.querySelectorAll('.system-message a')
			) as HTMLAnchorElement[];

			expect(links.map((link) => link.getAttribute('href'))).toEqual([
				`${origin}/meet/recording/room-1--EG_1--uid`,
				`${origin}/meet/recording/room-1--EG_2--uid`,
				'https://example.com/meet/recording/other'
			]);
			expect(links.every((link) => link.target === '_blank')).toBeTrue();

			for (const link of links) {
				link.addEventListener('click', (event) => event.preventDefault(), { once: true });
				link.click();
			}

			expect(openInNewTab.calls.allArgs()).toEqual([
				['/recording/room-1--EG_1--uid', { secret: 'room-secret' }],
				['/recording/room-1--EG_2--uid', { secret: 'room-secret' }]
			]);
		});

		it('shows a system message as a centred line with its text, its links and its time, without avatar, sender or label', async () => {
			messages.set([
				message('hello'),
				message('See https://example.com/agenda', {
					participantName: '',
					sentAt: at(17, 41),
					messageId: 's1',
					system: true
				}),
				message('hi')
			]);
			create();
			await render();

			expect(rowClasses()).toEqual(['message left', 'system-message', 'message left']);

			const line = element('.system-message');

			expect(line.querySelector('p')!.textContent).toBe('See https://example.com/agenda');
			expect(line.querySelector('a')!.getAttribute('href')).toBe('https://example.com/agenda');
			expect(line.querySelector('.message-time')!.textContent!.trim()).toBe('17:41');
			expect(
				line.querySelector('ov-participant-avatar, .participant-name-container, .anonymous-label')
			).toBeNull();
			expect(getComputedStyle(line).alignItems).toBe('center');
			expect(getComputedStyle(line).textAlign).toBe('center');
		});

		it('shows the send hint under the input of a participant who can write', async () => {
			create();
			await render();

			expect(element('.send-hint').textContent).toContain('PANEL.CHAT.SEND_HINT');
		});

		it('shows the send hint only while the panel sits beside the meeting', async () => {
			sidenavMode.set(SidenavMode.OVER);
			create();
			await render();

			expect(element('.send-hint')).toBeNull();

			sidenavMode.set(SidenavMode.SIDE);
			await render();

			expect(element('.send-hint')).not.toBeNull();
		});

		it('grows the input one line at a time up to four lines, starting as tall as the send button', async () => {
			create();
			await render();
			const input = element('#chat-input');

			const heightWith = async (text: string) => {
				fixture.componentInstance.message.set(text);
				await render();

				return input.getBoundingClientRect().height;
			};

			expect(await heightWith('')).toBe(element('#send-btn').getBoundingClientRect().height);
			expect(await heightWith('one\ntwo')).toBe(66);
			expect(await heightWith('1\n2\n3\n4\n5\n6')).toBe(110);
			expect(await heightWith('')).toBe(44);
		});

		it('shows the read-only notice, and no input, to a participant who cannot write', async () => {
			canWrite.set(false);
			create();
			await render();

			expect(element('#chat-read-only-notice').textContent).toContain('PANEL.CHAT.WRITE_DISABLED');
			expect(element('#chat-input')).toBeNull();
			expect(element('.send-hint')).toBeNull();
		});
	});

	describe('loading and empty states', () => {
		it('says earlier messages are loading above the messages shown, and not once they are', async () => {
			messages.set([message('hi')]);
			loadingHistory.set(true);
			create();
			await render();

			expect(container().firstElementChild!.textContent).toContain('PANEL.CHAT.LOADING_EARLIER');

			loadingHistory.set(false);
			await render();

			expect(element('.loading-earlier')).toBeNull();
		});

		it('says no messages yet, and who will see what is written, in a meeting that saves its chat', async () => {
			savesChat.set(true);
			create();
			await render();

			expect(element('.empty-title').textContent).toContain('PANEL.CHAT.EMPTY');
			expect(element('.empty-hint').textContent).toContain('PANEL.CHAT.EMPTY_HINT');
		});

		it('says nothing about who will see what is written when the meeting shows no history', async () => {
			savesChat.set(true);
			showsHistory.set(false);
			create();
			await render();

			expect(element('.empty-title')).not.toBeNull();
			expect(element('.empty-hint')).toBeNull();
		});

		it('shows no empty state while the first page loads, nor in a meeting that does not save its chat', async () => {
			savesChat.set(true);
			loadingHistory.set(true);
			create();
			await render();

			expect(element('.empty-state')).toBeNull();

			savesChat.set(false);
			loadingHistory.set(false);
			await render();

			expect(element('.empty-state')).toBeNull();
		});
	});

	describe('the moderators chat', () => {
		const component = () => fixture.componentInstance;
		const input = () => element('#chat-input') as HTMLTextAreaElement;
		const moderator = {
			identity: 'ana',
			name: 'Ana',
			colorProfile: 'rgb(1, 2, 3)',
			canReadChat: true,
			moderator: true,
			getBadge: () => MeetRoomMemberUIBadge.MODERATOR
		};
		const speaker = { ...moderator, identity: 'lucia', name: 'Lucia', moderator: false };

		it('says that only moderators read it and that its messages will be saved, in a room that saves its chat', async () => {
			savesChat.set(true);
			create('moderators');
			await render();

			expect(element('.storage-notice').textContent).toContain('PANEL.CHAT.MODERATORS_SAVED');
		});

		it('says that only moderators read it and that it is deleted when the meeting ends, in a room that does not save its chat', async () => {
			create('moderators');
			await render();

			expect(element('.storage-notice').textContent).toContain('PANEL.CHAT.MODERATORS_NOT_SAVED');
			expect(element('.storage-notice').textContent).not.toContain('PANEL.CHAT.NOT_SAVED');
		});

		it('says that only the moderators can read it and that it is not saved, in an encrypted meeting', async () => {
			encrypted = true;
			create('moderators');
			await render();

			expect(element('.encrypted-notice').textContent).toContain('PANEL.CHAT.ENCRYPTED_TITLE');
			expect(element('.encrypted-notice').textContent).toContain('PANEL.CHAT.MODERATORS_ENCRYPTED_BODY');
			expect(element('.encrypted-notice').textContent).not.toContain('PANEL.CHAT.ENCRYPTED_BODY ');
			expect(element('.storage-notice')).toBeNull();
		});

		it('says there are no messages and that only the moderators write there, also in a room that does not save its chat', async () => {
			create('moderators');
			await render();

			expect(element('.empty-title').textContent).toContain('PANEL.CHAT.EMPTY');
			expect(element('.empty-hint').textContent).toContain('PANEL.CHAT.MODERATORS_EMPTY_HINT');
		});

		it('asks for a message to the moderators', async () => {
			create('moderators');
			await render();

			expect(input().placeholder).toBe('PANEL.CHAT.PLACEHOLDER_MODERATORS');
		});

		it('asks for a message to everyone when the participant has another chat', async () => {
			readable.set(['all', 'moderators']);
			create();
			await render();

			expect(input().placeholder).toBe('PANEL.CHAT.PLACEHOLDER_EVERYONE');
		});

		it('keeps the plain placeholder in the only chat of a participant who has no other', async () => {
			create();
			await render();

			expect(input().placeholder).toBe('PANEL.CHAT.PLACEHOLDER');
		});

		it('sends what is written to the moderators chat', async () => {
			create('moderators');
			await render();
			input().value = 'we admit them now';
			input().dispatchEvent(new Event('input'));
			await render();

			await component().sendMessage();

			expect(sendMessage).toHaveBeenCalledOnceWith('we admit them now', undefined, [], 'moderators');
		});

		it('offers the meeting and the moderators to mention, and not a speaker', async () => {
			remoteParticipants.set([moderator, speaker]);
			create('moderators');
			await render();
			input().value = '@';
			input().setSelectionRange(1, 1);
			input().dispatchEvent(new Event('input'));
			await render();

			expect(
				[...fixture.nativeElement.querySelectorAll('.mention-option-name')].map((name) =>
					(name as HTMLElement).textContent!.trim()
				)
			).toEqual(['@all', 'Ana']);
		});

		it('offers the speakers to mention in the chat with everyone', async () => {
			remoteParticipants.set([moderator, speaker]);
			create();
			await render();
			input().value = '@';
			input().setSelectionRange(1, 1);
			input().dispatchEvent(new Event('input'));
			await render();

			expect(
				[...fixture.nativeElement.querySelectorAll('.mention-option-name')].map((name) =>
					(name as HTMLElement).textContent!.trim()
				)
			).toEqual(['@all', 'Ana', 'Lucia']);
		});

		it('is read only for a moderator who may not write in it', async () => {
			canWrite.set(false);
			create('moderators');
			await render();

			expect(element('#chat-read-only-notice')).not.toBeNull();
			expect(element('#chat-input')).toBeNull();
		});
	});

	describe('the unsent text', () => {
		const input = () => element('#chat-input') as HTMLTextAreaElement;

		const type = async (text: string) => {
			input().value = text;
			input().dispatchEvent(new Event('input'));
			await render();
		};

		it('is kept in the chat when the panel closes and comes back when it opens', async () => {
			create();
			await render();
			await type('half a thought');

			fixture.destroy();
			create();
			await render();

			expect(input().value).toBe('half a thought');
		});

		it('is kept per chat', async () => {
			create('moderators');
			await render();
			await type('for the moderators');
			fixture.destroy();

			create();
			await render();

			expect(input().value).toBe('');
		});

		it('does not read the text of the messages again while typing, however many there are', async () => {
			messages.set(
				Array.from({ length: 30 }, (_, i) => message(`m${i}`, { messageId: `m${i}`, identity: 'alice' }))
			);
			create();
			await render();
			const textOf = spyOn(TestBed.inject(ChatService), 'textOf').and.callThrough();

			await type('half a thought');
			await type('half a thought, more');

			expect(textOf).not.toHaveBeenCalled();
		});

		it('reads only the text of a message that arrives, not of the ones already shown', async () => {
			messages.set(
				Array.from({ length: 30 }, (_, i) => message(`m${i}`, { messageId: `m${i}`, identity: 'alice' }))
			);
			create();
			await render();
			const textOf = spyOn(TestBed.inject(ChatService), 'textOf').and.callThrough();

			messages.update((all) => [...all, message('new', { messageId: 'new', identity: 'alice' })]);
			await render();

			expect(textOf).toHaveBeenCalled();
			expect(textOf.calls.allArgs().filter(([shown]) => shown.messageId !== 'new')).toEqual([]);
		});

		it('keeps the text an edit set aside, not the text being edited', async () => {
			messages.set([message('old', { isLocal: true, identity: 'me', messageId: 'o1' })]);
			create();
			await render();
			await type('half a thought');
			fixture.componentInstance.startEdit(messages()[0]);
			await render();

			fixture.destroy();
			create();
			await render();

			expect(input().value).toBe('half a thought');
		});
	});

	describe('sending a text that is still on its way', () => {
		const input = () => element('#chat-input') as HTMLTextAreaElement;

		it('sends it once when Enter or the send button is pressed again before it has gone', async () => {
			let arrived!: () => void;

			sendMessage.and.returnValue(new Promise<void>((resolve) => (arrived = resolve)));
			create();
			await render();
			input().value = 'on my way';
			input().dispatchEvent(new Event('input'));
			await render();

			input().dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));
			input().dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));
			(element('#send-btn') as HTMLButtonElement).click();
			arrived();
			await render();

			expect(sendMessage).toHaveBeenCalledTimes(1);
		});
	});

	describe('meetings and former members', () => {
		const earlier = (id: string, start: number) => ({ meeting: { id, startDate: start } });
		const dividers = () =>
			[...fixture.nativeElement.querySelectorAll('.meeting-divider')].map((divider) =>
				(divider as HTMLElement).textContent!.trim()
			);

		beforeEach(() => {
			jasmine.clock().install();
			jasmine.clock().mockDate(new Date(at(17, 40)));
		});

		it('puts a divider with the date of an earlier meeting and "Today" over the messages of each, once per meeting', async () => {
			messages.set([
				message('hello', earlier('RM_0', new Date(2026, 10, 11, 10, 0).getTime())),
				message('hello again', earlier('RM_0', new Date(2026, 10, 11, 10, 0).getTime())),
				message('hi'),
				message('hi again')
			]);
			create();
			await render();

			expect(dividers()).toEqual(['PANEL.CHAT.MEETING_OF Nov 11', 'PANEL.CHAT.TODAY']);
			expect(
				fixture.nativeElement.querySelector('.meeting-divider + ov-chat-message-actions .chat-message')
					.textContent
			).toContain('hello');
		});

		it('adds the start time to the dividers of two meetings that started the same day', async () => {
			messages.set([message('hello', earlier('RM_0', at(10, 0))), message('hi')]);
			create();
			await render();

			expect(dividers()).toEqual(['PANEL.CHAT.TODAY \u00b7 10:00', 'PANEL.CHAT.TODAY \u00b7 16:30']);
		});

		it('reads "Yesterday", and adds the year to a date that is not of this year', async () => {
			messages.set([
				message('last year', earlier('RM_0', new Date(2025, 10, 11, 10, 0).getTime())),
				message('yesterday', earlier('RM_1', new Date(2026, 10, 29, 10, 0).getTime())),
				message('hi')
			]);
			create();
			await render();

			expect(dividers()).toEqual([
				'PANEL.CHAT.MEETING_OF Nov 11, 2025',
				'PANEL.CHAT.YESTERDAY',
				'PANEL.CHAT.TODAY'
			]);
		});

		it('shows no divider when only the current meeting is shown', async () => {
			messages.set([message('hi'), message('hi again')]);
			create();
			await render();

			expect(dividers()).toEqual([]);
		});

		it('labels the messages of a sender who is no longer a member, and not the others', async () => {
			messages.set([
				message('see you', { participantName: 'Diego', formerMember: true }),
				message('welcome', { type: MeetParticipantType.ANONYMOUS })
			]);
			create();
			await render();

			const labels = [...fixture.nativeElement.querySelectorAll('.message')].map((row: HTMLElement) =>
				row.querySelector('.former-member-label')?.textContent?.trim()
			);

			expect(labels).toEqual(['PANEL.CHAT.FORMER_MEMBER', undefined]);
		});
	});

	describe('scrolling', () => {
		/**
		 * The panel's own layout gives the list no height in a test, so it is given one that overflows before
		 * the panel renders, and the browser's own scroll anchoring is off, as in browsers without it.
		 */
		let listStyle: HTMLStyleElement;

		const top = (text: string): number => {
			const bubble = [...fixture.nativeElement.querySelectorAll('.chat-message')].find((el: HTMLElement) =>
				el.textContent!.includes(text)
			) as HTMLElement;

			return bubble.getBoundingClientRect().top - container().getBoundingClientRect().top;
		};

		beforeEach(async () => {
			jasmine.clock().install();
			listStyle = document.createElement('style');
			listStyle.textContent =
				'.messages-container { height: 200px !important; flex: none !important; display: block !important; overflow-anchor: none !important; }';
			document.head.appendChild(listStyle);
			messages.set(numbered(11, 30));
			create();
			await render();
		});

		afterEach(() => listStyle.remove());

		it('starts at the newest message', () => {
			expect(container().scrollTop + container().clientHeight).toBeGreaterThanOrEqual(
				container().scrollHeight - 1
			);
		});

		it('keeps the message the participant was reading where it was when earlier ones are added above', async () => {
			container().scrollTop = 150;
			const before = top('message-20');

			messages.update((shown) => [...numbered(1, 10), ...shown]);
			await render();

			expect(top('message-20')).toBeCloseTo(before, 0);
		});

		const atBottom = () => container().scrollTop + container().clientHeight >= container().scrollHeight - 1;
		const newMessagesButton = () => element('.new-messages-button');

		it('follows the conversation, with no new-messages button, while the participant is at the end', async () => {
			messages.update((shown) => [...shown, message('message-31')]);
			await render();

			expect(atBottom()).toBeTrue();
			expect(newMessagesButton()).toBeNull();
		});

		it('keeps the list where the participant scrolled when others write, counts their messages and shows the newest ones on request', async () => {
			container().scrollTop = 0;

			messages.update((shown) => [...shown, message('message-31'), message('message-32')]);
			await render();

			expect(container().scrollTop).toBe(0);
			expect(newMessagesButton().textContent).toContain('PANEL.CHAT.NEW_MESSAGES 2');

			newMessagesButton().click();
			await render();

			expect(atBottom()).toBeTrue();
			expect(newMessagesButton()).toBeNull();
		});

		it('removes the new-messages button when the participant scrolls to the end', async () => {
			container().scrollTop = 0;
			messages.update((shown) => [...shown, message('message-31')]);
			await render();

			container().scrollTop = container().scrollHeight;
			container().dispatchEvent(new Event('scroll'));
			await render();

			expect(newMessagesButton()).toBeNull();
		});

		it('keeps the new-messages button while the participant scrolls without reaching the end', async () => {
			container().scrollTop = 0;
			messages.update((shown) => [...shown, message('message-31')]);
			await render();

			container().scrollTop = 20;
			container().dispatchEvent(new Event('scroll'));
			await render();

			expect(newMessagesButton()).not.toBeNull();
		});

		it('scrolls to the end for a message the participant sends, with no new-messages button', async () => {
			container().scrollTop = 0;

			messages.update((shown) => [...shown, message('hello', { isLocal: true })]);
			await render();

			expect(atBottom()).toBeTrue();
			expect(newMessagesButton()).toBeNull();
		});

		it('does not count a notice as a new message, nor moves the list for it', async () => {
			container().scrollTop = 0;

			messages.update((shown) => [...shown, message('', { notice: 'different-key' })]);
			await render();

			expect(container().scrollTop).toBe(0);
			expect(newMessagesButton()).toBeNull();
		});

		it('counts a system message as a new message from another participant', async () => {
			container().scrollTop = 0;

			messages.update((shown) => [...shown, message('Notice', { participantName: '', system: true })]);
			await render();

			expect(container().scrollTop).toBe(0);
			expect(newMessagesButton().textContent).toContain('PANEL.CHAT.NEW_MESSAGES 1');
		});

		it('says the participant was mentioned when one of the new messages mentions them', async () => {
			container().scrollTop = 0;
			mentions.set({ n2: [{ type: 'participant', participantIdentity: 'me', participantName: 'Me' }] });

			messages.update((shown) => [
				...shown,
				message('message-31', { messageId: 'n1', identity: 'alice' }),
				message('@Me message-32', { messageId: 'n2', identity: 'alice' })
			]);
			await render();

			expect(container().scrollTop).toBe(0);
			expect(newMessagesButton().textContent).toContain('PANEL.CHAT.NEW_MESSAGES_MENTIONED 2');
		});

		it('says it for the whole meeting too, and drops it when the mentioning message is deleted', async () => {
			container().scrollTop = 0;
			mentions.set({ n2: [{ type: 'all' }] });
			messages.update((shown) => [
				...shown,
				message('message-31', { messageId: 'n1', identity: 'alice' }),
				message('@all message-32', { messageId: 'n2', identity: 'alice' })
			]);
			await render();
			expect(newMessagesButton().textContent).toContain('PANEL.CHAT.NEW_MESSAGES_MENTIONED 2');

			deletions.set({ n2: 'author' });
			await render();

			expect(newMessagesButton().textContent).toContain('PANEL.CHAT.NEW_MESSAGES 1');
			expect(newMessagesButton().textContent).not.toContain('MENTIONED');
		});

		it('does not say it for a mention an edit adds after the message arrived', async () => {
			container().scrollTop = 0;
			messages.update((shown) => [...shown, message('message-31', { messageId: 'n1', identity: 'alice' })]);
			await render();

			mentions.set({ n1: [{ type: 'all' }] });
			await render();

			expect(newMessagesButton().textContent).toContain('PANEL.CHAT.NEW_MESSAGES 1');
		});

		it('does not count a message that is deleted before the participant reads it', async () => {
			container().scrollTop = 0;
			messages.update((shown) => [...shown, message('message-31', { messageId: 'n1', identity: 'alice' })]);
			await render();
			expect(newMessagesButton().textContent).toContain('PANEL.CHAT.NEW_MESSAGES 1');

			deletions.set({ n1: 'author' });
			await render();

			expect(newMessagesButton()).toBeNull();
		});

		it('stays where the participant scrolled right after the panel opened', () => {
			container().scrollTop = 0;

			jasmine.clock().tick(1000);

			expect(container().scrollTop).toBe(0);
		});

		it('asks for earlier messages when the participant scrolls to the top', () => {
			container().scrollTop = 0;
			container().dispatchEvent(new Event('scroll'));

			expect(loadEarlier).toHaveBeenCalledTimes(1);
		});

		it('asks for earlier messages once the participant is within one screen of the top', () => {
			container().scrollTop = container().clientHeight - 10;
			container().dispatchEvent(new Event('scroll'));

			expect(loadEarlier).toHaveBeenCalledTimes(1);
		});

		it('does not ask for earlier messages while the participant is more than one screen from the top', () => {
			container().scrollTop = container().clientHeight + 10;
			container().dispatchEvent(new Event('scroll'));

			expect(loadEarlier).not.toHaveBeenCalled();
		});
	});
	describe('reactions', () => {
		const react = (reaction: MeetReaction, ...identities: string[]): MeetChatMessageReaction => ({
			reaction,
			participants: identities.map((identity) => ({
				participantIdentity: identity,
				participantName: identity.toUpperCase()
			}))
		});
		const setReactions = (messageId: string, ...entries: MeetChatMessageReaction[]) =>
			reactions.update((all) => ({ ...all, [messageId]: entries }));
		const chips = () => [...fixture.nativeElement.querySelectorAll('.reaction-chip')] as HTMLElement[];
		const chipText = (chip: HTMLElement) => chip.textContent!.replace(/\s+/g, ' ').trim();

		beforeEach(() => {
			messages.set([
				message('ready?', { messageId: 'm1', identity: 'alice' }),
				message('mine', { isLocal: true, messageId: 'm2', identity: 'me' })
			]);
		});

		it('shows no row under a message without reactions', async () => {
			create();
			await render();

			expect(element('.reactions')).toBeNull();
		});

		it('shows under the message a chip per reaction with its emoji and count, in the order of the message', async () => {
			setReactions(
				'm1',
				react(MeetReaction.RED_HEART, 'bob'),
				react(MeetReaction.THUMBS_UP, 'bob', 'carol', 'me')
			);
			create();
			await render();

			expect(chips().map(chipText)).toEqual(['\u2764\ufe0f1', '\ud83d\udc4d3']);
			expect(chips().every((chip) => chip.closest('.msg-detail')!.contains(element('.chat-message')))).toBeTrue();
		});

		it('puts the reactions of an own message under it, aligned right', async () => {
			setReactions('m2', react(MeetReaction.CLAPPING_HANDS, 'bob'));
			create();
			await render();

			const row = element('.message.right .reactions');

			expect(row).not.toBeNull();
			expect(getComputedStyle(row.parentElement!).alignItems).toMatch(/end/);
		});

		it('highlights the reactions the participant used and marks them pressed', async () => {
			setReactions('m1', react(MeetReaction.RED_HEART, 'bob'), react(MeetReaction.THUMBS_UP, 'bob', 'me'));
			create();
			await render();

			expect(chips().map((chip) => chip.classList.contains('mine'))).toEqual([false, true]);
			expect(chips().map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
		});

		it('uses the reaction through the chat when its chip is pressed', async () => {
			setReactions('m1', react(MeetReaction.THUMBS_UP, 'bob'));
			create();
			await render();

			chips()[0].click();

			expect(toggleReaction).toHaveBeenCalledOnceWith(messages()[0], MeetReaction.THUMBS_UP);
		});

		it('marks the chips read-only for a participant who cannot write', async () => {
			canWrite.set(false);
			setReactions('m1', react(MeetReaction.THUMBS_UP, 'bob'));
			create();
			await render();

			expect(chips()[0].classList).toContain('read-only');
		});

		it('names who reacted, the participant last as "you"', async () => {
			create();
			await render();

			const names = async (...identities: string[]) => {
				setReactions('m1', react(MeetReaction.THUMBS_UP, ...identities));
				await render();

				return fixture.debugElement.query(By.css('.reaction-chip')).injector.get(MatTooltip).message;
			};

			expect(await names('alice')).toBe('ALICE');
			expect(await names('me', 'alice')).toBe('ALICE and PANEL.CHAT.REACTED_YOU');
			expect(await names('alice', 'bob', 'me')).toBe('ALICE, BOB, and PANEL.CHAT.REACTED_YOU');
		});

		it('labels a chip with the reaction and its count for screen readers', async () => {
			setReactions('m1', react(MeetReaction.THUMBS_UP, 'bob', 'carol'));
			create();
			await render();

			expect(chips()[0].getAttribute('aria-label')).toBe('PANEL.CHAT.REACTION_COUNT REACTIONS.NAMES.THUMBS_UP 2');
		});

		it('follows the reactions as they change', async () => {
			create();
			await render();

			setReactions('m1', react(MeetReaction.THUMBS_UP, 'bob'));
			await render();
			expect(chips().length).toBe(1);

			setReactions('m1');
			await render();
			expect(chips().length).toBe(0);
		});

		describe('the actions of a message', () => {
			const actions = () =>
				[...fixture.nativeElement.querySelectorAll('ov-chat-message-actions')] as HTMLElement[];

			it('wrap the messages and the system messages, and not the notice of a different key', async () => {
				messages.set([
					message('hello', { messageId: 'm1', identity: 'alice' }),
					message('', { participantName: '', notice: 'different-key' }),
					message('See you', { participantName: '', messageId: 's1', system: true })
				]);
				create();
				await render();

				expect(actions().length).toBe(2);
				expect(element('.chat-notice').closest('ov-chat-message-actions')).toBeNull();
				expect(actions()[1].querySelector('.system-message')).not.toBeNull();
			});
		});

		describe('the tab stop of the list', () => {
			const actions = () =>
				[...fixture.nativeElement.querySelectorAll('ov-chat-message-actions')] as HTMLElement[];
			const tabStops = () => actions().filter((row) => row.getAttribute('tabindex') === '0');

			beforeEach(() => {
				messages.set([
					message('first', { messageId: 'm1', identity: 'alice' }),
					message('second', { messageId: 'm2', identity: 'alice' }),
					message('', { participantName: '', notice: 'different-key' })
				]);
			});

			it('is the newest message, never a notice, so the list is one Tab stop', async () => {
				create();
				await render();

				expect(tabStops()).toEqual([actions()[1]]);
			});

			it('lets Tab into the reactions of that message only', async () => {
				reactions.set({
					m1: [{ reaction: MeetReaction.THUMBS_UP, participants: [{ participantIdentity: 'bob' }] }],
					m2: [{ reaction: MeetReaction.THUMBS_DOWN, participants: [{ participantIdentity: 'bob' }] }]
				});
				create();
				await render();
				const chipOf = (message: HTMLElement) => message.querySelector('.reaction-chip')!;

				expect(chipOf(actions()[0]).getAttribute('tabindex')).toBe('-1');
				expect(chipOf(actions()[1]).getAttribute('tabindex')).toBeNull();
			});

			it('follows the focus, and goes back to the newest message when its message is gone', async () => {
				create();
				await render();

				actions()[0].focus();
				await render();
				expect(tabStops()).toEqual([actions()[0]]);

				messages.update((shown) => shown.slice(1));
				await render();
				expect(tabStops()).toEqual([actions()[0]]);
				expect(actions()[0].getAttribute('aria-label')).toBe('Alice: second');
			});
		});

		describe('in a list that scrolls', () => {
			let listStyle: HTMLStyleElement;
			const atBottom = () => container().scrollTop + container().clientHeight >= container().scrollHeight - 1;

			beforeEach(async () => {
				jasmine.clock().install();
				listStyle = document.createElement('style');
				listStyle.textContent =
					'.messages-container { height: 200px !important; flex: none !important; display: block !important; overflow-anchor: none !important; }';
				document.head.appendChild(listStyle);
				messages.set(numbered(1, 20).map((entry, i) => ({ ...entry, messageId: `n${i}`, identity: 'alice' })));
				create();
				await render();
			});

			afterEach(() => listStyle.remove());

			it('leaves the list where it was, with no new-messages button, for a reaction to a message above', async () => {
				container().scrollTop = 0;

				setReactions('n3', react(MeetReaction.THUMBS_UP, 'bob'));
				await render();

				expect(container().scrollTop).toBe(0);
				expect(element('.new-messages-button')).toBeNull();
			});

			it('keeps the end in view when a reaction grows the last message while the participant reads it', async () => {
				expect(atBottom()).toBeTrue();

				setReactions('n19', react(MeetReaction.THUMBS_UP, 'bob'));
				await render();
				jasmine.clock().tick(100);
				await render();

				expect(atBottom()).toBeTrue();
				expect(element('.new-messages-button')).toBeNull();
			});
		});
	});

	describe('editing', () => {
		const mine = (text: string, messageId: string, overrides: Partial<ChatMessage> = {}) =>
			message(text, { isLocal: true, participantName: 'Me', identity: 'me', messageId, ...overrides });
		const input = () => element('#chat-input') as HTMLTextAreaElement;

		const key = async (type: 'keydown' | 'keypress', name: string) => {
			const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true });

			input().dispatchEvent(event);
			await flush();
			await render();

			return event;
		};

		const flush = async () => {
			for (let i = 0; i < 5; i++) await Promise.resolve();
		};

		const type = async (text: string) => {
			fixture.componentInstance.message.set(text);
			await render();
		};

		const startEditing = async (target: ChatMessage) => {
			fixture.componentInstance.startEdit(target);
			await render();
		};

		beforeEach(() => {
			messages.set([
				message('hi from alice', { messageId: 'a1', identity: 'alice' }),
				mine('one', 'o1'),
				mine('two', 'o2')
			]);
		});

		describe('how an edited message shows', () => {
			it('shows the text of the last edit, marks the message "edited" and puts the time of the edit in its tooltip', async () => {
				edits.set({ o2: { text: 'two, corrected', editedAt: at(17, 55) } });
				create();
				await render();
				const row = (index: number) => fixture.nativeElement.querySelectorAll('.message')[index] as HTMLElement;
				const tooltip = fixture.debugElement.query(By.css('.edited-mark')).injector.get(MatTooltip);

				expect(row(2).querySelector('.chat-message')!.textContent!.trim()).toBe('two, corrected');
				expect(row(2).querySelector('.edited-mark')!.textContent!.trim()).toBe('PANEL.CHAT.EDITED');
				expect(
					row(2).querySelector('.participant-name-container p')!.textContent!.replace(/\s+/g, ' ').trim()
				).toBe('PANEL.CHAT.YOU · 17:40 · PANEL.CHAT.EDITED');
				expect(tooltip.message).toBe('PANEL.CHAT.EDITED_AT 17:55');
				expect(row(1).querySelector('.edited-mark')).toBeNull();
			});

			it('follows an edit made while the panel is open', async () => {
				create();
				await render();
				expect(element('.edited-mark')).toBeNull();

				edits.set({ a1: { text: 'hi from Alice!', editedAt: at(17, 50) } });
				await render();

				expect(element('.edited-mark')).not.toBeNull();
				expect(element('.message .chat-message').textContent!.trim()).toBe('hi from Alice!');
			});
		});

		describe('from the menu', () => {
			it('opens the message in the input when the menu asks for it, with the editing banner and the hint', async () => {
				create();
				await render();

				fixture.debugElement
					.queryAll(By.directive(ChatMessageActionsComponent))[1]
					.componentInstance.editRequested.emit();
				await render();

				expect(input().value).toBe('one');
				expect(element('#chat-editing-banner').textContent).toContain('PANEL.CHAT.EDITING');
				expect(element('.composer-banner-preview').textContent).toBe('one');
				expect(element('.send-hint').textContent).toContain('PANEL.CHAT.EDIT_HINT');
				expect(element('.chat-message.editing')!.textContent!.trim()).toBe('one');
			});

			it('saves the new text with Enter, closes the edit and brings the draft back', async () => {
				create();
				await render();
				await type('are you');
				await startEditing(messages()[1]);

				await type('one, corrected');
				const enter = await key('keypress', 'Enter');

				expect(enter.defaultPrevented).toBeTrue();
				expect(editMessage).toHaveBeenCalledOnceWith(messages()[1], 'one, corrected', []);
				expect(element('#chat-editing-banner')).toBeNull();
				expect(input().value).toBe('are you');
				expect(element('.send-hint').textContent).toContain('PANEL.CHAT.SEND_HINT');
			});

			it('brings the draft back at once, without waiting for the edit to reach the others', async () => {
				editMessage.and.returnValue(new Promise<void>(() => undefined));
				create();
				await render();
				await type('are you');
				await startEditing(messages()[1]);

				await type('one, corrected');
				await key('keypress', 'Enter');

				expect(editMessage).toHaveBeenCalledOnceWith(messages()[1], 'one, corrected', []);
				expect(element('#chat-editing-banner')).toBeNull();
				expect(input().value).toBe('are you');
			});

			it('saves with the send button too', async () => {
				create();
				await render();
				await startEditing(messages()[1]);

				await type('one!');
				element('#send-btn').click();
				await flush();
				await render();

				expect(editMessage).toHaveBeenCalledOnceWith(messages()[1], 'one!', []);
				expect(element('#chat-editing-banner')).toBeNull();
			});

			it('cancels with Esc, changing nothing and bringing the draft back', async () => {
				create();
				await render();
				await type('are you');
				await startEditing(messages()[1]);
				await type('one, corrected');

				const escape = await key('keydown', 'Escape');

				expect(escape.defaultPrevented).toBeTrue();
				expect(editMessage).not.toHaveBeenCalled();
				expect(element('#chat-editing-banner')).toBeNull();
				expect(input().value).toBe('are you');
			});

			it('cancels with the close button of the banner', async () => {
				create();
				await render();
				await startEditing(messages()[1]);

				element('.composer-banner-close').click();
				await render();

				expect(editMessage).not.toHaveBeenCalled();
				expect(element('#chat-editing-banner')).toBeNull();
				expect(input().value).toBe('');
			});

			it('keeps the edit open, saving nothing, when the text is blank', async () => {
				create();
				await render();
				await startEditing(messages()[1]);

				await type('   ');
				await key('keypress', 'Enter');

				expect(editMessage).not.toHaveBeenCalled();
				expect(element('#chat-editing-banner')).not.toBeNull();
			});

			it('closes the edit of an unchanged text, leaving the chat to ignore it', async () => {
				create();
				await render();
				await startEditing(messages()[1]);

				await key('keypress', 'Enter');

				expect(editMessage).toHaveBeenCalledOnceWith(messages()[1], 'one', []);
				expect(element('#chat-editing-banner')).toBeNull();
			});

			it('does not change what is typed when the message edited changes meanwhile', async () => {
				create();
				await render();
				await startEditing(messages()[1]);
				await type('one, mine');

				edits.set({ o1: { text: 'one, from elsewhere', editedAt: at(17, 59) } });
				await render();

				expect(input().value).toBe('one, mine');
			});

			it('ends the edit when the message can no longer be edited', async () => {
				create();
				await render();
				await startEditing(messages()[1]);

				canWrite.set(false);
				await render();

				expect(editMessage).not.toHaveBeenCalled();
				expect(element('#chat-input')).toBeNull();

				canWrite.set(true);
				await render();

				expect(element('#chat-editing-banner')).toBeNull();
				expect(input().value).toBe('');
			});

			it('changes nothing, not even for a moment, for a message the participant cannot edit', () => {
				create();

				fixture.componentInstance.startEdit(messages()[0]);

				expect(fixture.componentInstance.editing()).toBeUndefined();
			});

			it('does not bring back a reply that the edit replaced when the edit ends', async () => {
				create();
				await render();
				fixture.componentInstance.startReply(messages()[0]);

				fixture.componentInstance.startEdit(messages()[1]);
				fixture.componentInstance.endEdit();
				await render();

				expect(element('#chat-reply-banner')).toBeNull();
			});

			it("opens nothing for a message that is not the participant's own", async () => {
				create();
				await render();

				await startEditing(messages()[0]);

				expect(element('#chat-editing-banner')).toBeNull();
				expect(input().value).toBe('');
			});
		});

		describe('with the up arrow', () => {
			it('opens the newest own message from an empty input, and each further press the one before while it is unchanged', async () => {
				create();
				await render();

				const first = await key('keydown', 'ArrowUp');
				expect(first.defaultPrevented).toBeTrue();
				expect(input().value).toBe('two');

				await key('keydown', 'ArrowUp');
				expect(input().value).toBe('one');

				await key('keydown', 'ArrowUp');
				expect(input().value).toBe('one');
				expect(element('#chat-editing-banner')).not.toBeNull();
			});

			it('opens the newest message the participant can edit, which is not always the last one of the list', async () => {
				messages.set([
					mine('one', 'o1'),
					mine('two', 'o2'),
					mine('three', 'o3'),
					message('hi', { messageId: 'a2', identity: 'alice' })
				]);
				create();
				await render();

				await key('keydown', 'ArrowUp');

				expect(input().value).toBe('three');
			});

			it('opens nothing for another key', async () => {
				create();
				await render();

				await key('keydown', 'a');

				expect(element('#chat-editing-banner')).toBeNull();
			});

			it('keeps Escape from the panel when it ends an edit, and lets it through when there is nothing to end', async () => {
				const reachedPanel = jasmine.createSpy('reachedPanel');
				create();
				await render();
				fixture.nativeElement.parentElement.addEventListener('keydown', reachedPanel);
				await startEditing(messages()[1]);

				const ending = await key('keydown', 'Escape');

				expect(ending.defaultPrevented).toBeTrue();
				expect(reachedPanel).not.toHaveBeenCalled();

				const nothingToEnd = await key('keydown', 'Escape');

				expect(nothingToEnd.defaultPrevented).toBeFalse();
				expect(reachedPanel).toHaveBeenCalledTimes(1);
			});

			it('moves the cursor instead, once the opened text is changed', async () => {
				create();
				await render();
				await key('keydown', 'ArrowUp');
				await type('two, changed');

				const arrow = await key('keydown', 'ArrowUp');

				expect(arrow.defaultPrevented).toBeFalse();
				expect(input().value).toBe('two, changed');
			});

			it('ends an edit reached by stepping back with Esc, leaving the input empty', async () => {
				create();
				await render();
				await key('keydown', 'ArrowUp');
				await key('keydown', 'ArrowUp');

				await key('keydown', 'Escape');

				expect(input().value).toBe('');
			});

			it('opens nothing with text in the input', async () => {
				create();
				await render();
				await type('are you');

				const arrow = await key('keydown', 'ArrowUp');

				expect(arrow.defaultPrevented).toBeFalse();
				expect(element('#chat-editing-banner')).toBeNull();
				expect(input().value).toBe('are you');
			});

			it('opens nothing when the participant has no message they can edit', async () => {
				messages.set([
					message('hi from alice', { messageId: 'a1', identity: 'alice' }),
					mine('old', 'o0', { identity: 'me-before' })
				]);
				create();
				await render();

				await key('keydown', 'ArrowUp');

				expect(element('#chat-editing-banner')).toBeNull();
			});

			it('says in the hint that it edits the last message while the focus is in the empty input', async () => {
				create();
				await render();
				input().dispatchEvent(new Event('focus'));
				await render();

				expect(element('.send-hint').textContent).toContain('PANEL.CHAT.EDIT_SHORTCUT_HINT');

				await type('a');
				expect(element('.send-hint').textContent).toContain('PANEL.CHAT.SEND_HINT');

				await type('');
				input().dispatchEvent(new Event('blur'));
				await render();
				expect(element('.send-hint').textContent).toContain('PANEL.CHAT.SEND_HINT');
			});
		});
	});
	describe('replying', () => {
		const input = () => element('#chat-input') as HTMLTextAreaElement;
		const alice = (text: string, messageId: string) => message(text, { messageId, identity: 'alice' });
		const mine = (text: string, messageId: string, overrides: Partial<ChatMessage> = {}) =>
			message(text, { isLocal: true, participantName: 'Me', identity: 'me', messageId, ...overrides });
		const reply = (text: string, messageId: string, original: string, identity = 'alice') =>
			mine(text, messageId, { replyTo: { messageId: original, participantIdentity: identity } });
		const actions = (index: number) =>
			fixture.debugElement.queryAll(By.directive(ChatMessageActionsComponent))[index];
		const quote = (index = 0) => fixture.nativeElement.querySelectorAll('.reply-quote')[index] as HTMLButtonElement;

		const key = async (type: 'keydown' | 'keypress', name: string) => {
			const event = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true });

			input().dispatchEvent(event);

			for (let i = 0; i < 5; i++) await Promise.resolve();

			await render();

			return event;
		};

		const quoteParts = (index = 0) =>
			[...quote(index).querySelectorAll('span')].map((span) => span.textContent!.trim());

		const type = async (text: string) => {
			fixture.componentInstance.message.set(text);
			await render();
		};

		const startReplying = async (target: ChatMessage) => {
			fixture.componentInstance.startReply(target);
			await render();
		};

		beforeEach(() => {
			messages.set([alice('shall we meet on Monday?', 'a1'), mine('one', 'o1')]);
		});

		describe('the reply bar', () => {
			it('opens when the bar or the menu asks to reply, with the sender, the start of the text and a close button', async () => {
				create();
				await render();

				actions(0).componentInstance.replyRequested.emit();
				await render();

				expect(element('#chat-reply-banner').textContent).toContain('PANEL.CHAT.REPLYING_TO Alice');
				expect(element('.composer-banner-preview').textContent).toBe('shall we meet on Monday?');
				expect(element('.composer-banner-close')).not.toBeNull();
			});

			it('names the participant when they reply to a message of their own', async () => {
				create();
				await render();

				actions(1).componentInstance.replyRequested.emit();
				await render();

				expect(element('#chat-reply-banner').textContent).toContain('PANEL.CHAT.REPLYING_TO Me');
				expect(element('.composer-banner-preview').textContent).toBe('one');
			});

			it('sends the message with the original it replies to, and closes', async () => {
				create();
				await render();
				await startReplying(messages()[0]);

				await type('yes, at ten');
				await key('keypress', 'Enter');

				expect(sendMessage).toHaveBeenCalledOnceWith(
					'yes, at ten',
					{
						messageId: 'a1',
						participantIdentity: 'alice'
					},
					[],
					'all'
				);
				expect(element('#chat-reply-banner')).toBeNull();
				expect(input().value).toBe('');
			});

			it('sends a message without a reply once cancelled with the close button', async () => {
				create();
				await render();
				await startReplying(messages()[0]);

				element('.composer-banner-close').click();
				await render();
				await type('hello');
				await key('keypress', 'Enter');

				expect(element('#chat-reply-banner')).toBeNull();
				expect(sendMessage).toHaveBeenCalledOnceWith('hello', undefined, [], 'all');
			});

			it('closes with Esc, keeping what was typed', async () => {
				create();
				await render();
				await startReplying(messages()[0]);
				await type('yes');

				const escape = await key('keydown', 'Escape');

				expect(escape.defaultPrevented).toBeTrue();
				expect(element('#chat-reply-banner')).toBeNull();
				expect(input().value).toBe('yes');
			});

			it('goes to the message chosen last', async () => {
				create();
				await render();
				await startReplying(messages()[0]);

				await startReplying(messages()[1]);

				expect(element('.composer-banner-preview').textContent).toBe('one');
			});

			it('keeps what was typed when it starts without an edit to end', async () => {
				create();
				await render();
				await type('yes');

				await startReplying(messages()[0]);

				expect(input().value).toBe('yes');
			});

			it('starts nothing, not even for a moment, for a message that cannot be replied to', () => {
				messages.set([message('maintenance', { messageId: 's1', system: true }), ...messages()]);
				create();

				fixture.componentInstance.startReply(messages()[0]);

				expect(fixture.componentInstance.replyingTo()).toBeUndefined();
			});

			it('replaces the edit in progress, bringing the draft back', async () => {
				create();
				await render();
				await type('draft');
				fixture.componentInstance.startEdit(messages()[1]);
				await render();

				await startReplying(messages()[0]);

				expect(element('#chat-editing-banner')).toBeNull();
				expect(element('#chat-reply-banner')).not.toBeNull();
				expect(input().value).toBe('draft');
			});

			it('is replaced by an edit', async () => {
				create();
				await render();
				await startReplying(messages()[0]);

				fixture.componentInstance.startEdit(messages()[1]);
				await render();

				expect(element('#chat-reply-banner')).toBeNull();
				expect(element('#chat-editing-banner')).not.toBeNull();
			});

			it('closes when the original is deleted meanwhile, and the input keeps its text', async () => {
				create();
				await render();
				await startReplying(messages()[0]);
				await type('yes');

				deletions.set({ a1: 'author' });
				await render();

				expect(element('#chat-reply-banner')).toBeNull();
				expect(input().value).toBe('yes');
			});

			it('starts for no message that cannot be replied to', async () => {
				messages.set([
					message('maintenance', { messageId: 's1', system: true }),
					alice('gone', 'a2'),
					...messages()
				]);
				deletions.set({ a2: 'author' });
				create();
				await render();

				await startReplying(messages()[0]);
				await startReplying(messages()[1]);

				expect(element('#chat-reply-banner')).toBeNull();
			});

			it('goes away with the input when the participant cannot write any more', async () => {
				create();
				await render();
				await startReplying(messages()[0]);

				canWrite.set(false);
				await render();
				canWrite.set(true);
				await render();

				expect(element('#chat-reply-banner')).toBeNull();
			});

			it('does not start from a double click on a message', async () => {
				create();
				await render();

				element('.message .chat-message').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
				await render();

				expect(element('#chat-reply-banner')).toBeNull();
			});
		});

		describe('the quote above a reply', () => {
			it('shows the name and the current text of the original, edits included', async () => {
				messages.update((shown) => [...shown, reply('yes, at ten', 'o2', 'a1')]);
				create();
				await render();

				expect(quoteParts()).toEqual(['Alice', 'shall we meet on Monday?']);

				edits.set({ a1: { text: 'shall we meet on Tuesday?', editedAt: at(17, 55) } });
				await render();

				expect(quote().textContent).toContain('shall we meet on Tuesday?');
				expect(quote().textContent).not.toContain('Monday');
			});

			it('shows only the first line of an original of several lines', async () => {
				messages.update((shown) => [...shown, reply('yes, at ten', 'o2', 'a1')]);
				edits.set({ a1: { text: 'shall we meet\non Monday?', editedAt: at(17, 55) } });
				create();
				await render();

				expect(quoteParts()).toEqual(['Alice', 'shall we meet']);
			});

			it('says the original was deleted, showing none of its text', async () => {
				messages.update((shown) => [...shown, reply('yes, at ten', 'o2', 'a1')]);
				deletions.set({ a1: 'author' });
				create();
				await render();

				expect(quote().textContent).toContain('PANEL.CHAT.QUOTE_DELETED');
				expect(quote().textContent).not.toContain('Monday');
			});

			it('names the sender and says it is an earlier message while the original is in history not loaded yet', async () => {
				hasEarlier.set(true);
				messages.update((shown) => [...shown, reply('yes, at ten', 'o2', 'older')]);
				create();
				await render();

				expect(quoteParts()).toEqual(['Alice', 'PANEL.CHAT.QUOTE_EARLIER']);
				expect(quote().disabled).toBeFalse();
			});

			it('says the original is not available, with a quote that leads nowhere', async () => {
				messages.update((shown) => [...shown, reply('yes, at ten', 'o2', 'older')]);
				create();
				await render();

				expect(quote().textContent).toContain('PANEL.CHAT.QUOTE_UNAVAILABLE');
				expect(quote().disabled).toBeTrue();
			});

			it('shows no quote above a message that replies to nothing, nor above a deleted reply', async () => {
				messages.update((shown) => [...shown, reply('yes, at ten', 'o2', 'a1')]);
				deletions.set({ o2: 'author' });
				create();
				await render();

				expect(quote()).toBeUndefined();
			});
		});

		describe('going to the original', () => {
			/** The list is given a height that overflows, as in the scrolling tests. */
			let listStyle: HTMLStyleElement;

			const page = (from: number, to: number) =>
				Array.from({ length: to - from + 1 }, (_, i) => alice(`message-${from + i}`, `m${from + i}`));
			const highlighted = () => fixture.nativeElement.querySelector('.highlighted') as HTMLElement | null;

			const inView = (text: string) => {
				const bubble = [...fixture.nativeElement.querySelectorAll('.chat-message')].find(
					(el: HTMLElement) => el.textContent!.trim() === text
				) as HTMLElement;
				const { top, bottom } = bubble.getBoundingClientRect();
				const list = container().getBoundingClientRect();

				return top >= list.top && bottom <= list.bottom;
			};

			beforeEach(() => {
				jasmine.clock().install();
				listStyle = document.createElement('style');
				listStyle.textContent =
					'.messages-container { height: 200px !important; flex: none !important; display: block !important; overflow-anchor: none !important; }';
				document.head.appendChild(listStyle);
			});

			afterEach(() => listStyle.remove());

			it('scrolls to an original that is shown and highlights it for two seconds', async () => {
				messages.set([...page(1, 30), reply('yes', 'o2', 'm5')]);
				create();
				await render();
				expect(inView('message-5')).toBeFalse();

				quote().click();
				await render();

				expect(inView('message-5')).toBeTrue();
				expect(highlighted()!.textContent).toContain('message-5');

				jasmine.clock().tick(2_000);
				await render();

				expect(highlighted()).toBeNull();
			});

			it('loads earlier pages until it shows the original, then scrolls to it and highlights it', async () => {
				hasEarlier.set(true);
				messages.set([...page(21, 50), reply('yes', 'o2', 'm2')]);
				const pages = [page(11, 20), page(1, 10)];
				loadEarlier.and.callFake(async () => {
					messages.update((shown) => [...pages.shift()!, ...shown]);
					hasEarlier.set(pages.length > 0);
				});
				create();
				await render();

				quote().click();
				await render();
				await render();

				expect(loadEarlier).toHaveBeenCalledTimes(2);
				expect(inView('message-2')).toBeTrue();
				expect(highlighted()!.textContent).toContain('message-2');
			});

			it('goes to an original that is shown without loading earlier pages, while there are some', async () => {
				hasEarlier.set(true);
				messages.set([...page(21, 50), reply('yes', 'o2', 'm25')]);
				create();
				await render();

				quote().click();
				await render();
				await render();

				expect(loadEarlier).not.toHaveBeenCalled();
				expect(inView('message-25')).toBeTrue();
				expect(highlighted()!.textContent).toContain('message-25');
			});

			it('keeps the list at its end while the earlier pages that may hold the original load above it', async () => {
				hasEarlier.set(true);
				messages.set([...page(21, 50), reply('yes', 'o2', 'm2')]);
				const pages = [page(11, 20)];
				loadEarlier.and.callFake(async () => {
					messages.update((shown) => [...(pages.shift() ?? []), ...shown]);
					hasEarlier.set(false);
				});
				create();
				await render();

				quote().click();
				await render();
				await render();

				expect(container().scrollTop + container().clientHeight).toBeGreaterThanOrEqual(
					container().scrollHeight - 1
				);
			});

			it('highlights only the original chosen last, for two seconds from when it was chosen', async () => {
				messages.set([...page(1, 30), reply('yes', 'o2', 'm5'), reply('ok', 'o3', 'm6')]);
				create();
				await render();

				quote(0).click();
				await render();
				jasmine.clock().tick(1_000);
				quote(1).click();
				await render();
				jasmine.clock().tick(1_000);
				await render();

				expect(highlighted()!.textContent).toContain('message-6');

				jasmine.clock().tick(1_000);
				await render();

				expect(highlighted()).toBeNull();
			});

			it('stops when no earlier page is left, and the quote reads that the original is not available', async () => {
				hasEarlier.set(true);
				messages.set([...page(21, 50), reply('yes', 'o2', 'never-stored')]);
				loadEarlier.and.callFake(async () => {
					messages.update((shown) => [...page(1, 20), ...shown]);
					hasEarlier.set(false);
				});
				create();
				await render();

				quote().click();
				await render();
				await render();

				expect(loadEarlier).toHaveBeenCalledTimes(1);
				expect(highlighted()).toBeNull();
				expect(quote().textContent).toContain('PANEL.CHAT.QUOTE_UNAVAILABLE');
			});

			for (const [how, scroll] of [
				['the wheel', () => new WheelEvent('wheel', { bubbles: true })],
				['a drag of the scrollbar', () => new PointerEvent('pointerdown', { bubbles: true })],
				['the keyboard', () => new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true })]
			] as const) {
				it(`stops looking when the participant scrolls meanwhile with ${how}`, async () => {
					hasEarlier.set(true);
					messages.set([...page(21, 50), reply('yes', 'o2', 'm2')]);

					let arrive = () => {};

					loadEarlier.and.callFake(async () => {
						arrive = () => {
							messages.update((shown) => [...page(1, 20), ...shown]);
							hasEarlier.set(false);
						};
					});
					create();
					await render();
					quote().click();
					await render();

					container().dispatchEvent(scroll());
					arrive();
					await render();
					await render();

					expect(highlighted()).toBeNull();
				});
			}
		});
	});

	describe('deleting', () => {
		const mine = (text: string, messageId: string) =>
			message(text, { isLocal: true, participantName: 'Me', identity: 'me', messageId });
		const actions = (index: number) =>
			fixture.debugElement.queryAll(By.directive(ChatMessageActionsComponent))[index];

		beforeEach(() => {
			messages.set([
				message('hi from alice', { messageId: 'a1', identity: 'alice' }),
				mine('one', 'o1'),
				message('', { messageId: 'a2', identity: 'alice' })
			]);
		});

		const confirmation = () => element('.delete-confirm');

		it('asks for confirmation inside the chat panel when the menu asks to delete, and deletes nothing yet', async () => {
			create();
			await render();

			actions(1).componentInstance.deleteRequested.emit();
			await render();

			expect(confirmation()).not.toBeNull();
			expect(confirmation().getAttribute('role')).toBe('alertdialog');
			expect(element('#delete-confirm-title').textContent).toContain('PANEL.CHAT.DELETE_TITLE');
			expect(element('#delete-confirm-body').textContent).toContain('PANEL.CHAT.DELETE_BODY');
			expect(confirmation().querySelector('.cancel-button')!.textContent).toContain('PANEL.CHAT.DELETE_CANCEL');
			expect(confirmation().querySelector('.confirm-button')!.textContent).toContain('PANEL.CHAT.DELETE');
			expect(element('.delete-confirm-scrim')).not.toBeNull();
			expect(document.activeElement).toBe(confirmation().querySelector('.confirm-button'));
			expect(deleteMessage).not.toHaveBeenCalled();
		});

		it('deletes the message once Delete is chosen, and closes the question', async () => {
			create();
			await render();
			actions(1).componentInstance.deleteRequested.emit();
			await render();

			(confirmation().querySelector('.confirm-button') as HTMLButtonElement).click();
			await render();

			expect(deleteMessage).toHaveBeenCalledOnceWith(messages()[1]);
			expect(confirmation()).toBeNull();
		});

		for (const [how, answer] of [
			['Cancel', () => (confirmation().querySelector('.cancel-button') as HTMLButtonElement).click()],
			['a click outside the question', () => element('.delete-confirm-scrim').click()]
		] as const) {
			it(`deletes nothing when answered with ${how}`, async () => {
				create();
				await render();
				actions(1).componentInstance.deleteRequested.emit();
				await render();

				answer();
				await render();

				expect(deleteMessage).not.toHaveBeenCalled();
				expect(confirmation()).toBeNull();
				expect(document.activeElement).toBe(element('#chat-input'));
			});
		}

		it('closes the question when the message is deleted by someone else while it is open', async () => {
			create();
			await render();
			actions(1).componentInstance.deleteRequested.emit();
			await render();

			deletions.set({ [messages()[1].messageId!]: 'moderator' });
			await render();

			expect(confirmation()).toBeNull();
			expect(deleteMessage).not.toHaveBeenCalled();
		});

		it('closes only the question on Escape, keeping the panel open', async () => {
			create();
			await render();
			actions(1).componentInstance.deleteRequested.emit();
			await render();
			const reachedPanel = jasmine.createSpy('reachedPanel');
			fixture.nativeElement.parentElement.addEventListener('keydown', reachedPanel);

			confirmation().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			await render();

			expect(deleteMessage).not.toHaveBeenCalled();
			expect(confirmation()).toBeNull();
			expect(reachedPanel).not.toHaveBeenCalled();
		});

		it('shows a message its sender deleted as a line that says so, in place of the text and the reactions', async () => {
			deletions.set({ o1: 'author' });
			reactions.set({
				o1: [{ reaction: MeetReaction.THUMBS_UP, participants: [{ participantIdentity: 'bob' }] }]
			});
			create();
			await render();
			const row = fixture.nativeElement.querySelectorAll('.message')[1] as HTMLElement;

			expect(row.querySelector('.deleted-message')!.textContent).toContain('PANEL.CHAT.DELETED');
			expect(row.querySelector('.deleted-message')!.textContent).not.toContain('MODERATOR');
			expect(row.querySelector('.chat-message')).toBeNull();
			expect(row.querySelector('.reactions')).toBeNull();
			expect(row.querySelector('.participant-name-container p')!.textContent).toContain('PANEL.CHAT.YOU');
		});

		it('says a moderator deleted a message that a moderator deleted', async () => {
			deletions.set({ a2: 'moderator' });
			create();
			await render();

			expect(element('.deleted-message').textContent).toContain('PANEL.CHAT.DELETED_BY_MODERATOR');
		});

		it('says a message the integrator deleted was deleted, keeping its sender and time', async () => {
			deletions.set({ a2: 'system' });
			create();
			await render();
			const row = fixture.nativeElement.querySelectorAll('.message')[2] as HTMLElement;

			expect(row.querySelector('.deleted-message')!.textContent).toContain('PANEL.CHAT.DELETED_BY_SYSTEM');
			expect(row.querySelector('.participant-name-container p')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
				'Alice \u00b7 17:40'
			);
		});

		it('shows a deleted system message as deleted, in place of its text', async () => {
			messages.set([message('Recording will start shortly', { messageId: 's1', system: true })]);
			deletions.set({ s1: 'system' });
			create();
			await render();

			expect(element('.system-message').textContent).toContain('PANEL.CHAT.DELETED_BY_SYSTEM');
			expect(element('.system-message').textContent).not.toContain('Recording will start shortly');
		});

		it('offers no actions on a deleted message', async () => {
			deletions.set({ o1: 'author' });
			create();
			await render();

			for (const index of [0, 1]) {
				actions(index).nativeElement.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
			}

			await render();

			expect(actions(1).nativeElement.querySelector('.actions')).toBeNull();
			expect(actions(0).nativeElement.querySelector('.actions')).not.toBeNull();
		});

		it('keeps the line where the message was, with the sender and the time', async () => {
			deletions.set({ a2: 'moderator' });
			create();
			await render();
			const rows = [...fixture.nativeElement.querySelectorAll('.message')] as HTMLElement[];

			expect(rows.length).toBe(3);
			expect(
				rows[2].querySelector('.participant-name-container p')!.textContent!.replace(/\s+/g, ' ').trim()
			).toBe('Alice \u00b7 17:40');
		});

		it('closes the edit of a message that is deleted while it is being edited, bringing the draft back', async () => {
			create();
			await render();
			fixture.componentInstance.message.set('draft');
			fixture.componentInstance.startEdit(messages()[1]);
			await render();
			expect(element('#chat-editing-banner')).not.toBeNull();

			deletions.set({ o1: 'moderator' });
			await render();

			expect(element('#chat-editing-banner')).toBeNull();
			expect(fixture.componentInstance.message()).toBe('draft');
			expect(editMessage).not.toHaveBeenCalled();
		});
	});

	describe('mentions', () => {
		const input = () => element('#chat-input') as HTMLTextAreaElement;
		const luis: MeetChatMessageMention = {
			type: 'participant',
			participantIdentity: 'luis',
			participantName: 'Luis Gil'
		};
		const reader = (identity: string, name: string, extra: Record<string, unknown> = {}) => ({
			identity,
			name,
			colorProfile: 'rgb(1, 2, 3)',
			canReadChat: true,
			getBadge: () => MeetRoomMemberUIBadge.OTHER,
			...extra
		});
		const options = () => [...fixture.nativeElement.querySelectorAll('.mention-option')] as HTMLElement[];
		const optionNames = () =>
			options().map((option) => option.querySelector('.mention-option-name')!.textContent!.trim());
		const optionDetail = (index: number) =>
			options()[index].querySelector('.mention-option-detail')?.textContent?.trim();

		const typeText = async (text: string) => {
			input().value = text;
			input().setSelectionRange(text.length, text.length);
			input().dispatchEvent(new Event('input'));
			await render();
		};

		const press = async (key: string) => {
			const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

			input().dispatchEvent(event);
			await render();

			return event;
		};

		beforeEach(() => {
			remoteParticipants.set([
				reader('luis', 'Luis Gil'),
				reader('sara', 'Sara Díaz'),
				reader('pedro', 'Pedro Ruiz', { canReadChat: false })
			]);
		});

		describe('the list', () => {
			it('opens with an @ and shows @all first, then the participants who can read the chat', async () => {
				create();
				await render();

				await typeText('@');

				expect(optionNames()).toEqual(['@all', 'Luis Gil', 'Sara Díaz']);
				expect(optionDetail(0)).toBe('PANEL.CHAT.MENTION_ALL_HINT');
			});

			it('leaves out the participants whose name or identity is over 256 characters, which no mention can carry', async () => {
				remoteParticipants.update((participants) => [
					...participants,
					reader('ana', 'n'.repeat(257)),
					reader('i'.repeat(257), 'Iván Gil')
				]);
				create();
				await render();

				await typeText('@');

				expect(optionNames()).toEqual(['@all', 'Luis Gil', 'Sara Díaz']);
			});

			it('opens for an @ after a space, and not for one that follows a letter', async () => {
				create();
				await render();

				await typeText('can you check it, @');
				expect(options().length).toBe(3);

				await typeText('write me at ana@');
				expect(options()).toEqual([]);
			});

			it('filters by the start of any word of the name, ignoring case and accents', async () => {
				create();
				await render();

				await typeText('@gi');
				expect(optionNames()).toEqual(['Luis Gil']);

				await typeText('@diaz');
				expect(optionNames()).toEqual(['Sara Díaz']);

				await typeText('@lu');
				expect(optionNames()).toEqual(['Luis Gil']);

				await typeText('@al');
				expect(optionNames()).toEqual(['@all']);
			});

			it('closes when what follows the @ matches nobody', async () => {
				create();
				await render();

				await typeText('@zz');

				expect(options()).toEqual([]);
			});

			it('shows at most 8 entries', async () => {
				remoteParticipants.set(Array.from({ length: 12 }, (_, i) => reader(`p${i}`, `Person ${i}`)));
				create();
				await render();

				await typeText('@');

				expect(options().length).toBe(8);
			});

			it('tells equal names apart by the role when the roles differ', async () => {
				remoteParticipants.set([
					reader('ana-1', 'Ana López', { getBadge: () => MeetRoomMemberUIBadge.MODERATOR }),
					reader('ana-2', 'Ana López', { joinedAt: new Date(2026, 10, 30, 10, 5) })
				]);
				create();
				await render();

				await typeText('@Ana');

				expect(optionNames()).toEqual(['Ana López', 'Ana López']);
				expect(optionDetail(0)).toBe('PARTICIPANT_ITEM.BADGE_MODERATOR');
				expect(optionDetail(1)).toBe('PANEL.CHAT.MENTION_JOINED_AT 10:05');
			});

			it('tells equal names with the same role apart by when they joined', async () => {
				remoteParticipants.set([
					reader('ana-1', 'Ana López', { joinedAt: new Date(2026, 10, 30, 9, 30) }),
					reader('ana-2', 'Ana López', { joinedAt: new Date(2026, 10, 30, 10, 5) })
				]);
				create();
				await render();

				await typeText('@Ana');

				expect([optionDetail(0), optionDetail(1)]).toEqual([
					'PANEL.CHAT.MENTION_JOINED_AT 09:30',
					'PANEL.CHAT.MENTION_JOINED_AT 10:05'
				]);
			});

			it('tells equal names of the same role apart by when they joined, not by the role', async () => {
				const moderator = (identity: string, joinedAt: Date) =>
					reader(identity, 'Ana López', { getBadge: () => MeetRoomMemberUIBadge.MODERATOR, joinedAt });
				remoteParticipants.set([
					moderator('ana-1', new Date(2026, 10, 30, 9, 30)),
					moderator('ana-2', new Date(2026, 10, 30, 10, 5))
				]);
				create();
				await render();

				await typeText('@Ana');

				expect([optionDetail(0), optionDetail(1)]).toEqual([
					'PANEL.CHAT.MENTION_JOINED_AT 09:30',
					'PANEL.CHAT.MENTION_JOINED_AT 10:05'
				]);
			});

			it('shows no detail for names nobody shares, whenever they joined', async () => {
				const joinedAt = new Date(2026, 10, 30, 10, 5);
				remoteParticipants.set([reader('ana', 'Ana', { joinedAt }), reader('bob', 'Bob', { joinedAt })]);
				create();
				await render();

				await typeText('@');

				expect([optionDetail(1), optionDetail(2)]).toEqual([undefined, undefined]);
			});

			it('shows no detail for a name nobody shares', async () => {
				create();
				await render();

				await typeText('@Luis');

				expect(optionDetail(0)).toBeUndefined();
			});

			it('drops a participant who leaves while it is open', async () => {
				create();
				await render();
				await typeText('@');

				remoteParticipants.update((participants) => participants.filter(({ identity }) => identity !== 'luis'));
				await render();

				expect(optionNames()).toEqual(['@all', 'Sara Díaz']);
			});

			it('inserts the option chosen with Tab, which the browser would use to leave the input', async () => {
				create();
				await render();
				await typeText('@Lu');

				const tab = await press('Tab');

				expect(tab.defaultPrevented).toBeTrue();
				expect(input().value).toBe('@Luis Gil ');
			});

			it('leaves the other keys alone while the list is open', async () => {
				create();
				await render();
				await typeText('@');

				const letter = await press('a');

				expect(letter.defaultPrevented).toBeFalse();
				expect(options().length).toBe(3);
			});

			it('keeps the Esc that closes it from the panel', async () => {
				const reachedPanel = jasmine.createSpy('reachedPanel');
				create();
				await render();
				fixture.nativeElement.parentElement.addEventListener('keydown', reachedPanel);
				await typeText('@');

				await press('Escape');

				expect(options()).toEqual([]);
				expect(reachedPanel).not.toHaveBeenCalled();
			});

			it('starts again from the first option when the text changes', async () => {
				remoteParticipants.set([reader('ana', 'Ana López'), reader('ann', 'Ann Roe')]);
				create();
				await render();
				await typeText('@A');
				await press('ArrowDown');
				expect(options()[1].getAttribute('aria-selected')).toBe('true');

				await typeText('@An');

				expect(options()[0].getAttribute('aria-selected')).toBe('true');
			});

			it('stays closed after Esc wherever the caret is among the text that follows it, and opens again where the caret goes back to', async () => {
				create();
				await render();
				input().value = 'hi @Lu and more';
				input().setSelectionRange(6, 6);
				input().dispatchEvent(new Event('input'));
				await render();

				await press('Escape');
				expect(options()).toEqual([]);

				input().setSelectionRange(5, 5);
				input().dispatchEvent(new Event('keyup'));
				await render();

				expect(optionNames()).toEqual(['Luis Gil']);
			});

			it('opens again for the @ typed at the same place after the text was cleared', async () => {
				create();
				await render();
				await typeText('@');
				await press('Escape');
				expect(options()).toEqual([]);

				await typeText('');
				await typeText('@');

				expect(options().length).toBe(3);
			});

			it('closes with Esc without closing the panel or cancelling a reply, and stays closed while typing on', async () => {
				messages.set([message('shall we meet?', { messageId: 'a1', identity: 'alice' })]);
				create();
				await render();
				fixture.componentInstance.startReply(messages()[0]);
				await render();
				await typeText('@');

				const escape = await press('Escape');

				expect(escape.defaultPrevented).toBeTrue();
				expect(options()).toEqual([]);
				expect(element('#chat-reply-banner')).not.toBeNull();

				await typeText('@L');
				expect(options()).toEqual([]);

				await typeText('@L and @');
				expect(options().length).toBe(3);
			});

			it('opens again for an @ typed at the same place once the text was replaced', async () => {
				create();
				await render();
				await typeText('@');
				await press('Enter');
				expect(input().value).toBe('@all ');

				await typeText('@');

				expect(options().length).toBe(3);
			});

			it('closes when the input loses the focus', async () => {
				create();
				await render();
				await typeText('@');

				input().dispatchEvent(new Event('blur'));
				await render();

				expect(options()).toEqual([]);
			});
		});

		describe('choosing', () => {
			it('moves with the arrows, wrapping, and inserts with Enter the name and a space', async () => {
				create();
				await render();
				await typeText('can you check it, @lu');
				await typeText('can you check it, @');

				await press('ArrowDown');
				expect(options()[1].getAttribute('aria-selected')).toBe('true');

				await press('ArrowDown');
				await press('ArrowDown');
				await press('ArrowUp');
				expect(options()[2].getAttribute('aria-selected')).toBe('true');

				await press('ArrowUp');
				const enter = await press('Enter');

				expect(enter.defaultPrevented).toBeTrue();
				expect(input().value).toBe('can you check it, @Luis Gil ');
				expect(options()).toEqual([]);
				expect(sendMessage).not.toHaveBeenCalled();
			});

			it('moves to the last option left when the one chosen leaves, and Enter inserts it', async () => {
				create();
				await render();
				await typeText('@');
				await press('ArrowDown');
				await press('ArrowDown');

				remoteParticipants.update((participants) => participants.filter(({ identity }) => identity !== 'sara'));
				await render();

				expect(options()[1].getAttribute('aria-selected')).toBe('true');
				expect(input().getAttribute('aria-activedescendant')).toBe('chat-mention-option-1');

				await press('Enter');

				expect(input().value).toBe('@Luis Gil ');
			});

			it('inserts the option that is clicked, keeping what follows the caret', async () => {
				create();
				await render();
				input().value = 'check @Sa it please';
				input().setSelectionRange(9, 9);
				input().dispatchEvent(new Event('input'));
				await render();

				options()[0].click();
				await render();

				expect(optionNames()).toEqual([]);
				expect(input().value).toBe('check @Sara Díaz  it please');
			});

			it('inserts what fills the 500 characters exactly', async () => {
				create();
				await render();
				await typeText(`${'a'.repeat(489)} @Lu`);

				await press('Enter');

				expect(input().value).toBe(`${'a'.repeat(489)} @Luis Gil `);
			});

			it('puts the caret after what it inserted in the middle of a text, and keeps the list closed for the name that follows', async () => {
				remoteParticipants.set([reader('ana', 'Ana'), reader('ana-2', 'Ana López')]);
				create();
				await render();
				input().value = 'hey @An there';
				input().setSelectionRange(7, 7);
				input().dispatchEvent(new Event('input'));
				await render();

				options()[0].click();

				expect(fixture.componentInstance.mentionOptions()).toEqual([]);

				await render();

				expect(input().value).toBe('hey @Ana  there');
				expect(input().selectionStart).toBe(9);
				expect(document.activeElement).toBe(input());
				expect(options()).toEqual([]);
			});

			it('does not insert what would pass the 500 characters', async () => {
				create();
				await render();
				await typeText(`${'a'.repeat(490)} @Lu`);

				await press('Enter');

				expect(input().value).toBe(`${'a'.repeat(490)} @Lu`);
			});

			it('leaves Enter to send the message while no list is open', async () => {
				create();
				await render();
				await typeText('hello');

				await press('Enter');

				expect(options()).toEqual([]);
				expect(input().value).toBe('hello');
			});
		});

		describe('sending', () => {
			const send = async () => {
				input().dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));

				for (let i = 0; i < 5; i++) await Promise.resolve();

				await render();
			};

			it('mentions each participant inserted whose @name the text still holds', async () => {
				create();
				await render();
				await typeText('can you check it, @');
				await press('ArrowDown');
				await press('Enter');

				await send();

				expect(sendMessage).toHaveBeenCalledOnceWith('can you check it, @Luis Gil ', undefined, [luis], 'all');
				expect(input().value).toBe('');
			});

			it('mentions nobody once the @name is deleted from the text', async () => {
				create();
				await render();
				await typeText('@');
				await press('ArrowDown');
				await press('Enter');
				await typeText('hello ');

				await send();

				expect(sendMessage).toHaveBeenCalledOnceWith('hello ', undefined, [], 'all');
			});

			it('mentions the whole meeting when the text holds @all, inserted or typed', async () => {
				create();
				await render();
				await typeText('@');
				await press('Enter');
				await typeText('@all we start in 5 minutes');

				await send();

				expect(sendMessage).toHaveBeenCalledOnceWith(
					'@all we start in 5 minutes',
					undefined,
					[{ type: 'all' }],
					'all'
				);
			});

			it('forgets the participants inserted once the message is sent', async () => {
				create();
				await render();
				await typeText('@');
				await press('ArrowDown');
				await press('Enter');
				await send();

				await typeText('@Luis Gil again');
				await send();

				expect(sendMessage.calls.mostRecent().args).toEqual(['@Luis Gil again', undefined, [], 'all']);
			});

			it('does not mention a name that only starts like a longer one', async () => {
				remoteParticipants.update((participants) => [...participants, reader('ana', 'Ana')]);
				create();
				await render();
				await typeText('@An');
				await press('Enter');
				await typeText('@Anabel is here');

				await send();

				expect(sendMessage).toHaveBeenCalledOnceWith('@Anabel is here', undefined, [], 'all');
			});
		});

		describe('editing', () => {
			const own = () =>
				message('@Luis Gil and @Sara Díaz hi', {
					isLocal: true,
					identity: 'me',
					participantName: 'Me',
					messageId: 'o1'
				});

			beforeEach(() => {
				messages.set([own()]);
				mentions.set({
					o1: [luis, { type: 'participant', participantIdentity: 'sara', participantName: 'Sara Díaz' }]
				});
			});

			it('starts from the mentions of the message and saves the whole list after the edit', async () => {
				create();
				await render();
				fixture.componentInstance.startEdit(messages()[0]);
				await render();

				await typeText('@Luis Gil hi');
				await press('Enter');
				input().dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));

				for (let i = 0; i < 5; i++) await Promise.resolve();

				expect(editMessage).toHaveBeenCalledOnceWith(messages()[0], '@Luis Gil hi', [luis]);
			});

			it('brings the draft and its mentions back once the edit ends', async () => {
				create();
				await render();
				await typeText('@');
				await press('ArrowDown');
				await press('Enter');
				fixture.componentInstance.startEdit(messages()[0]);
				await render();

				fixture.componentInstance.endEdit();
				await render();
				input().dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));

				for (let i = 0; i < 5; i++) await Promise.resolve();

				expect(sendMessage).toHaveBeenCalledOnceWith('@Luis Gil ', undefined, [luis], 'all');
			});
		});

		describe('how a message shows', () => {
			const sara: MeetChatMessageMention = {
				type: 'participant',
				participantIdentity: 'me',
				participantName: 'Sara Díaz'
			};
			const bubbles = () => [...fixture.nativeElement.querySelectorAll('.chat-message')] as HTMLElement[];
			const marked = (bubble: HTMLElement) =>
				[...bubble.querySelectorAll('.mention')].map((mention) => mention.textContent);

			beforeEach(() => {
				messages.set([
					message('@Sara Díaz can you send the proposal?', { messageId: 'a1', identity: 'alice' }),
					message('@luis hello', { messageId: 'a2', identity: 'alice' })
				]);
			});

			it('highlights the message for the participant it mentions, and the @name in its text', async () => {
				mentions.set({ a1: [sara] });
				create();
				await render();

				expect(bubbles()[0].classList).toContain('mentioned');
				expect(marked(bubbles()[0])).toEqual(['@Sara Díaz']);
			});

			it('highlights the @name for everyone, and the message for the mentioned only', async () => {
				mentions.set({ a1: [{ ...sara, participantIdentity: 'sara' }] });
				create();
				await render();

				expect(bubbles()[0].classList).not.toContain('mentioned');
				expect(marked(bubbles()[0])).toEqual(['@Sara Díaz']);
			});

			it('highlights the message for the whole meeting, and the @all of its text', async () => {
				messages.set([message('@all we start', { messageId: 'a1', identity: 'alice' })]);
				mentions.set({ a1: [{ type: 'all' }] });
				create();
				await render();

				expect(bubbles()[0].classList).toContain('mentioned');
				expect(marked(bubbles()[0])).toEqual(['@all']);
			});

			it('highlights nothing for a text that names someone the message does not mention', async () => {
				create();
				await render();

				expect(bubbles()[1].classList).not.toContain('mentioned');
				expect(marked(bubbles()[1])).toEqual([]);
			});

			it('highlights every occurrence, and keeps a link that holds the name as a link', async () => {
				messages.set([
					message('@Sara Díaz see https://example.com/@Sara Díaz and @Sara Díaz', {
						messageId: 'a1',
						identity: 'alice'
					})
				]);
				mentions.set({ a1: [sara] });
				create();
				await render();

				expect(marked(bubbles()[0])).toEqual(['@Sara Díaz', '@Sara Díaz']);
				expect(bubbles()[0].querySelector('a')!.getAttribute('href')).toBe('https://example.com/@Sara');
			});

			it('highlights nothing in a mention whose @name the text does not hold, but still the message', async () => {
				mentions.set({ a2: [sara] });
				create();
				await render();

				expect(bubbles()[1].classList).toContain('mentioned');
				expect(marked(bubbles()[1])).toEqual([]);
			});

			it('shows a deleted message as deleted, without highlight', async () => {
				mentions.set({ a1: [sara] });
				deletions.set({ a1: 'author' });
				create();
				await render();

				expect(fixture.nativeElement.querySelector('.deleted-message')).not.toBeNull();
				expect(bubbles().length).toBe(1);
			});

			it('shows the mentions of the last edit', async () => {
				mentions.set({ a1: [sara] });
				create();
				await render();

				mentions.set({ a1: [] });
				await render();

				expect(bubbles()[0].classList).not.toContain('mentioned');
				expect(marked(bubbles()[0])).toEqual([]);
			});

			it('does not break a name that holds HTML characters', async () => {
				messages.set([message('@Tom & <b>Jerry</b> hi', { messageId: 'a1', identity: 'alice' })]);
				mentions.set({
					a1: [{ type: 'participant', participantIdentity: 'tj', participantName: 'Tom & <b>Jerry</b>' }]
				});
				create();
				await render();

				expect(marked(bubbles()[0])).toEqual(['@Tom & <b>Jerry</b>']);
				expect(bubbles()[0].querySelector('b')).toBeNull();
			});
		});
	});
	describe('the focus of the input', () => {
		const input = () => element('#chat-input') as HTMLTextAreaElement;
		const mine = message('one', { isLocal: true, participantName: 'Me', identity: 'me', messageId: 'o1' });
		const alice = message('shall we meet?', { messageId: 'a1', identity: 'alice' });
		const component = () => fixture.componentInstance;
		const cases: [string, () => void, () => void][] = [
			['an edit starts', () => undefined, () => component().startEdit(mine)],
			['an edit ends', () => component().startEdit(mine), () => component().endEdit()],
			['a reply starts', () => undefined, () => component().startReply(alice)],
			['a reply is cancelled', () => component().startReply(alice), () => component().cancelReply()]
		];

		beforeEach(async () => {
			messages.set([alice, mine]);
			create();
			await render();
		});

		cases.forEach(([when, prepare, act]) => {
			it(`goes back to the input when ${when}, with the caret at the end of what it holds`, async () => {
				component().message.set('draft');
				await render();
				prepare();
				await render();
				input().blur();

				act();
				await render();

				expect(document.activeElement).toBe(input());
				expect(input().selectionStart).toBe(input().value.length);
			});
		});

		it('puts the caret of an edit that starts at the end of its text at once', () => {
			messages.set([alice, message('see you @', { isLocal: true, identity: 'me', messageId: 'o2' })]);
			remoteParticipants.set([
				{
					identity: 'luis',
					name: 'Luis Gil',
					colorProfile: 'rgb(1, 2, 3)',
					canReadChat: true,
					getBadge: () => MeetRoomMemberUIBadge.OTHER
				}
			]);

			component().startEdit(messages()[1]);

			expect(component().mentionOptions().length).toBeGreaterThan(0);
		});
	});

	describe('emoji', () => {
		const input = () => element('#chat-input') as HTMLTextAreaElement;
		const emojiButton = () => element('#emoji-btn') as HTMLButtonElement | null;

		const picker = () => element('ov-chat-emoji-picker');

		const counter = () => element('#chat-char-counter') as HTMLElement | null;
		const bubbles = () => [...fixture.nativeElement.querySelectorAll('.chat-message')] as HTMLElement[];
		const bigEmoji = () => bubbles().map((bubble) => bubble.classList.contains('only-emoji'));
		const reader = (identity: string, name: string) => ({
			identity,
			name,
			colorProfile: 'rgb(1, 2, 3)',
			canReadChat: true,
			getBadge: () => MeetRoomMemberUIBadge.OTHER
		});

		const typeText = async (text: string, caret = text.length, selectionEnd = caret) => {
			input().value = text;
			input().setSelectionRange(caret, selectionEnd);
			input().dispatchEvent(new Event('input'));
			input().setSelectionRange(caret, selectionEnd);
			await render();
		};

		const open = async () => {
			emojiButton()!.click();

			while (!picker()?.querySelector('emoji-picker')) {
				await render();
				await new Promise((resolve) => setTimeout(resolve));
			}
		};

		const pick = async (emoji: string) => {
			fixture.debugElement.query(By.directive(ChatEmojiPickerComponent)).componentInstance.picked.emit(emoji);
			await render();
		};

		const component = () => fixture.componentInstance;

		const press = async (key: string) => {
			const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

			input().dispatchEvent(event);
			await render();

			return event;
		};

		const send = async () => {
			input().dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));

			for (let i = 0; i < 5; i++) await Promise.resolve();

			await render();
		};

		describe('the button', () => {
			it('sits inside the input field, before the send button, of a participant who can write', async () => {
				create();
				await render();

				const buttons = [...fixture.nativeElement.querySelectorAll('.input-container button')] as HTMLElement[];

				expect(buttons.map(({ id }) => id)).toEqual(['emoji-btn', 'send-btn']);
				expect(element('.input-field #emoji-btn')).not.toBeNull();
			});

			it('is not there for a participant who cannot write', async () => {
				canWrite.set(false);
				create();
				await render();

				expect(emojiButton()).toBeNull();
			});

			it('starts closed', async () => {
				create();
				await render();

				expect(picker()).toBeNull();
				expect(emojiButton()!.getAttribute('aria-expanded')).toBe('false');
			});

			it('opens the picker, and closes it again', async () => {
				create();
				await render();

				await open();

				expect(picker()).not.toBeNull();
				expect(emojiButton()!.getAttribute('aria-expanded')).toBe('true');

				emojiButton()!.click();
				await render();

				expect(picker()).toBeNull();
			});

			it('is not outside the picker: pressing it leaves the picker to its own click', async () => {
				create();
				await render();
				await open();

				emojiButton()!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
				await render();

				expect(picker()).not.toBeNull();
			});

			it('asks for the emoji data of the first opening in the language at once', async () => {
				spyOn(indexedDB, 'databases').and.resolveTo([]);
				const append = spyOn(document.head, 'append').and.callThrough();
				create();
				await render();

				await open();
				await render();

				const links = append.calls.allArgs().flat() as HTMLLinkElement[];

				expect(links.map((link) => link.getAttribute('href'))).toEqual(['/assets/emoji/en.json']);
				links.forEach((link) => link.remove());
			});

			it('looks for the emoji data in the browser only at the first opening in the language', async () => {
				const databases = spyOn(indexedDB, 'databases').and.resolveTo([
					{ name: 'emoji-picker-element-en', version: 1 }
				]);
				create();
				await render();

				await open();
				emojiButton()!.click();
				await render();
				emojiButton()!.click();
				await render();

				expect(databases).toHaveBeenCalledTimes(1);
			});
		});

		describe('picking', () => {
			beforeEach(async () => {
				create();
				await render();
			});

			it('puts each emoji at the caret, keeping the picker open and the focus and the caret in the input', async () => {
				await typeText('ab', 1);
				await open();

				await pick('😀');
				await pick('😃');

				expect(input().value).toBe('a😀😃b');
				expect(input().selectionStart).toBe(5);
				expect(input().selectionEnd).toBe(5);
				expect(document.activeElement).toBe(input());
				expect(picker()).not.toBeNull();
			});

			it('puts the emoji over the selected text', async () => {
				await typeText('hello world', 6, 11);
				await open();

				await pick('🌍');

				expect(input().value).toBe('hello 🌍');
			});

			it('sends what was picked as the text of the message', async () => {
				await typeText('great ');
				await open();
				await pick('🎉');

				await send();

				expect(sendMessage).toHaveBeenCalledOnceWith('great 🎉', undefined, [], 'all');
			});

			it('does not insert an emoji that does not fit whole, and turns the counter red', async () => {
				await typeText('x'.repeat(499));
				await open();

				await pick('👍');

				expect(input().value).toBe('x'.repeat(499));
				expect(counter()!.textContent!.trim()).toBe('499 / 500');
				expect(counter()!.classList).toContain('at-limit');
			});

			it('keeps the counter red only until the text gets shorter', async () => {
				await typeText('x'.repeat(499));
				await open();
				await pick('👍');

				await typeText('x'.repeat(498));

				expect(counter()!.classList).not.toContain('at-limit');

				await typeText('x'.repeat(499));

				expect(counter()!.classList).not.toContain('at-limit');
			});

			it('keeps the counter red while the text is not shorter than it was when the emoji was refused', async () => {
				await typeText('x'.repeat(493));
				await open();
				await pick('👨‍👩‍👧');
				expect(counter()!.classList).toContain('at-limit');

				await typeText('x'.repeat(495));
				expect(counter()!.classList).toContain('at-limit');

				await typeText('x'.repeat(493));
				expect(counter()!.classList).toContain('at-limit');

				await typeText('x'.repeat(492));
				expect(counter()!.classList).not.toContain('at-limit');
			});

			it('inserts an emoji that fills the limit exactly, and one that replaces what it overflows', async () => {
				await typeText('x'.repeat(498));
				await open();
				await pick('👍');

				expect(input().value).toBe(`${'x'.repeat(498)}👍`);

				await typeText('x'.repeat(499), 497, 499);
				await pick('👍');

				expect(input().value).toBe(`${'x'.repeat(497)}👍`);
			});

			it('refuses a family that takes 8 units when 7 are left', async () => {
				await typeText('x'.repeat(493));
				await open();

				await pick('👨‍👩‍👧');

				expect(input().value).toBe('x'.repeat(493));
				expect(counter()!.classList).toContain('at-limit');
			});
		});

		describe('the characters used', () => {
			beforeEach(async () => {
				create();
				await render();
			});

			it('shows from 450, counting the units of what is typed', async () => {
				await typeText('x'.repeat(449));

				expect(counter()).toBeNull();

				await typeText('x'.repeat(450));

				expect(counter()!.textContent!.trim()).toBe('450 / 500');
				expect(counter()!.classList).not.toContain('at-limit');

				await typeText(`${'x'.repeat(450)}👍`);

				expect(counter()!.textContent!.trim()).toBe('452 / 500');
			});

			it('turns red at 500', async () => {
				await typeText('x'.repeat(500));

				expect(counter()!.textContent!.trim()).toBe('500 / 500');
				expect(counter()!.classList).toContain('at-limit');
			});

			it('counts while editing a message too', async () => {
				messages.set([message('see you', { messageId: 'a1', identity: 'me', isLocal: true })]);
				component().startEdit(messages()[0]);
				await render();

				await typeText('x'.repeat(451));

				expect(counter()!.textContent!.trim()).toBe('451 / 500');
			});
		});

		describe('closing', () => {
			beforeEach(async () => {
				create();
				await render();
			});

			it('closes only the picker with Esc, without the event reaching what closes the panel', async () => {
				const reachedPanel = jasmine.createSpy('reachedPanel');
				fixture.nativeElement.parentElement.addEventListener('keydown', reachedPanel);
				await open();

				await press('Escape');

				expect(picker()).toBeNull();
				expect(reachedPanel).not.toHaveBeenCalled();
				expect(document.activeElement).toBe(input());
			});

			it('lets an Esc through to what closes the panel when the picker is closed', async () => {
				const reachedPanel = jasmine.createSpy('reachedPanel');
				fixture.nativeElement.parentElement.addEventListener('keydown', reachedPanel);

				await press('Escape');

				expect(reachedPanel).toHaveBeenCalledTimes(1);
			});

			it('closes only the picker with Esc from the picker itself', async () => {
				const reachedPanel = jasmine.createSpy('reachedPanel');
				fixture.nativeElement.parentElement.addEventListener('keydown', reachedPanel);
				await open();

				picker()!.dispatchEvent(
					new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
				);
				await render();

				expect(picker()).toBeNull();
				expect(reachedPanel).not.toHaveBeenCalled();
			});

			it('lets the up arrow open the last message for editing while the picker is open', async () => {
				messages.set([message('see you', { messageId: 'a1', identity: 'me', isLocal: true })]);
				await open();

				await press('ArrowUp');

				expect(element('#chat-editing-banner')).not.toBeNull();
			});

			it('leaves the edit going when Esc closes the picker, and ends it with the next Esc', async () => {
				messages.set([message('see you', { messageId: 'a1', identity: 'me', isLocal: true })]);
				component().startEdit(messages()[0]);
				await render();
				await open();

				await press('Escape');

				expect(picker()).toBeNull();
				expect(element('#chat-editing-banner')).not.toBeNull();
				expect(input().value).toBe('see you');

				await press('Escape');

				expect(element('#chat-editing-banner')).toBeNull();
			});

			it('leaves the reply going when Esc closes the picker', async () => {
				messages.set([message('hello', { messageId: 'a1', identity: 'alice' })]);
				component().startReply(messages()[0]);
				await render();
				await open();

				await press('Escape');

				expect(picker()).toBeNull();
				expect(element('#chat-reply-banner')).not.toBeNull();
			});

			it('closes when a message is sent', async () => {
				await typeText('great 🎉');
				await open();

				await send();

				expect(sendMessage).toHaveBeenCalledOnceWith('great 🎉', undefined, [], 'all');
				expect(picker()).toBeNull();
			});

			it('closes when an edit is saved', async () => {
				messages.set([message('see you', { messageId: 'a1', identity: 'me', isLocal: true })]);
				component().startEdit(messages()[0]);
				await render();
				await open();
				await pick('👋');

				await send();

				expect(editMessage).toHaveBeenCalledOnceWith(messages()[0], 'see you👋', []);
				expect(picker()).toBeNull();
			});

			it('closes when writing is taken away', async () => {
				await open();

				canWrite.set(false);
				await render();

				expect(picker()).toBeNull();
			});

			it('is never open together with the @ list: typing @ closes the picker', async () => {
				remoteParticipants.set([reader('luis', 'Luis Gil')]);
				await open();

				await typeText('@');

				expect(picker()).toBeNull();
				expect(element('.mention-list')).not.toBeNull();
			});

			it('is never open together with the @ list: opening the picker closes the list', async () => {
				remoteParticipants.set([reader('luis', 'Luis Gil')]);
				await typeText('@');
				expect(element('.mention-list')).not.toBeNull();

				await open();

				expect(element('.mention-list')).toBeNull();
				expect(picker()).not.toBeNull();
			});
		});

		describe('messages of only emoji', () => {
			beforeEach(async () => {
				create();
				await render();
			});

			it('show at double size when they are one to three emoji and nothing else', async () => {
				messages.set([
					message('🎉🎉🎉', { messageId: 'a1', identity: 'alice' }),
					message('🎉 🎉', { messageId: 'a2', identity: 'alice' }),
					message('great news 🎉', { messageId: 'a3', identity: 'alice' }),
					message('🎉🎉🎉🎉', { messageId: 'a4', identity: 'alice' }),
					message('©', { messageId: 'a5', identity: 'alice' })
				]);
				await render();

				expect(bigEmoji()).toEqual([true, true, false, false, false]);
			});

			it('follow an edit, live', async () => {
				messages.set([message('see you', { messageId: 'a1', identity: 'me', isLocal: true })]);
				await render();

				edits.set({ a1: { text: '👋', editedAt: at(17, 41) } });
				await render();

				expect(bigEmoji()).toEqual([true]);

				edits.set({ a1: { text: '👋 bye', editedAt: at(17, 42) } });
				await render();

				expect(bigEmoji()).toEqual([false]);
			});

			it('leave the quote of a reply and the deleted placeholder at the size of the text', async () => {
				messages.set([
					message('🎉', { messageId: 'a1', identity: 'alice' }),
					message('🎉', {
						messageId: 'a2',
						identity: 'alice',
						replyTo: { messageId: 'a1', participantIdentity: 'alice' }
					}),
					message('🎉', { messageId: 'a3', identity: 'alice' })
				]);
				deletions.set({ a3: 'author' });
				await render();

				expect(bigEmoji()).toEqual([true, true]);
				expect(element('.reply-quote-text')!.closest('.only-emoji')).toBeNull();
				expect(element('.deleted-message')!.classList).not.toContain('only-emoji');
			});
		});
	});

	describe('sharing files', () => {
		const input = () => element('#chat-input') as HTMLTextAreaElement;
		const stateOf = (channel: MeetChatChannel = 'all') =>
			TestBed.inject(ChatService).stateOf(channel) as unknown as {
				files: WritableSignal<DraftFile[]>;
				sending: WritableSignal<boolean>;
				draft: string;
				sendFailed: WritableSignal<boolean>;
			};
		const filesIn = (channel: MeetChatChannel = 'all') => stateOf(channel).files;
		const draft = (name: string, status: DraftFile['status'], extra: Partial<DraftFile> = {}): DraftFile => ({
			id: `draft-${name}`,
			file: new File([new Uint8Array(2048)], name),
			status,
			preview: 'none',
			loaded: status === 'uploaded' ? 2048 : 0,
			...extra
		});

		const transferOf = (...files: File[]) => {
			const transfer = new DataTransfer();

			files.forEach((file) => transfer.items.add(file));

			return transfer;
		};

		const dragEvent = (type: string, transfer: DataTransfer) =>
			new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true });
		const slides = new File(['pdf'], 'slides.pdf');
		const panel = new File(['png'], 'panel.png');

		beforeEach(() => {
			filesEnabled.set(false);
			attachable.set(true);
		});

		const open = async (channel: MeetChatChannel = 'all') => {
			create(channel);
			await render();
		};

		describe('the notice of a chat that is not saved', () => {
			it('says messages and files are removed when the room shares files', async () => {
				filesEnabled.set(true);
				await open();

				expect(element('.storage-notice').textContent).toContain('PANEL.CHAT.NOT_SAVED_FILES');
			});

			it('says only that messages are removed when the room shares no files', async () => {
				await open();

				expect(element('.storage-notice').textContent).not.toContain('PANEL.CHAT.NOT_SAVED_FILES');
				expect(element('.storage-notice').textContent).toContain('PANEL.CHAT.NOT_SAVED');
			});

			it('says it in the moderators chat too', async () => {
				filesEnabled.set(true);
				await open('moderators');

				expect(element('.storage-notice').textContent).toContain('PANEL.CHAT.MODERATORS_NOT_SAVED_FILES');
			});
		});

		describe('the attach button', () => {
			it('is there for a participant who can attach, with the file picker it opens', async () => {
				await open();

				expect(element('#attach-btn')).not.toBeNull();
				expect(element('#attach-input').getAttribute('type')).toBe('file');
				expect(element('#attach-input').hasAttribute('multiple')).toBeTrue();
			});

			it('is not there for a participant who cannot attach', async () => {
				attachable.set(false);
				await open();

				expect(element('#attach-btn')).toBeNull();
			});

			it('is not there while a message is being edited', async () => {
				messages.set([message('mine', { isLocal: true, identity: 'me', messageId: 'o1' })]);
				await open();

				fixture.componentInstance.startEdit(messages()[0]);
				await render();

				expect(element('#attach-btn')).toBeNull();
			});

			it('attaches the files chosen in the picker to the chat and lets the same ones be chosen again', async () => {
				await open();
				const picker = element('#attach-input') as HTMLInputElement;

				picker.files = transferOf(slides, panel).files;
				picker.dispatchEvent(new Event('change'));
				await render();

				expect(attachFiles).toHaveBeenCalledOnceWith('all', [slides, panel]);
				expect(picker.value).toBe('');
			});

			it('attaches to the chat that is open', async () => {
				await open('moderators');
				const picker = element('#attach-input') as HTMLInputElement;

				picker.files = transferOf(slides).files;
				picker.dispatchEvent(new Event('change'));

				expect(attachFiles).toHaveBeenCalledOnceWith('moderators', [slides]);
			});
		});

		describe('pasting', () => {
			const paste = (transfer: DataTransfer) => {
				const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true });

				input().dispatchEvent(event);

				return event;
			};

			it('attaches pasted files and keeps them out of the text', async () => {
				await open();

				const event = paste(transferOf(panel));

				expect(attachFiles).toHaveBeenCalledOnceWith('all', [panel]);
				expect(event.defaultPrevented).toBeTrue();
			});

			it('leaves the text to the input when the clipboard holds an image beside it, as spreadsheets put', async () => {
				await open();
				const transfer = transferOf(panel);

				transfer.setData('text/plain', 'A1\tB1');
				const event = paste(transfer);

				expect(attachFiles).not.toHaveBeenCalled();
				expect(event.defaultPrevented).toBeFalse();
			});

			it('leaves pasted text to the input', async () => {
				await open();
				const transfer = new DataTransfer();

				transfer.setData('text/plain', 'some words');
				const event = paste(transfer);

				expect(attachFiles).not.toHaveBeenCalled();
				expect(event.defaultPrevented).toBeFalse();
			});

			it('attaches nothing for a participant who cannot', async () => {
				attachable.set(false);
				await open();

				const event = paste(transferOf(panel));

				expect(attachFiles).not.toHaveBeenCalled();
				expect(event.defaultPrevented).toBeFalse();
			});
		});

		describe('dropping', () => {
			const overlay = () => element('#chat-drop-overlay');
			const host = () => fixture.nativeElement as HTMLElement;

			it('says with whom the files will be shared while files are over the chat, and stops when they leave', async () => {
				await open();

				host().dispatchEvent(dragEvent('dragenter', transferOf(slides)));
				await render();

				expect(overlay().textContent).toContain('PANEL.CHAT.DROP_EVERYONE');

				host().dispatchEvent(dragEvent('dragleave', transferOf(slides)));
				await render();

				expect(overlay()).toBeNull();
			});

			it('says it is for the moderators in their chat', async () => {
				await open('moderators');

				host().dispatchEvent(dragEvent('dragenter', transferOf(slides)));
				await render();

				expect(overlay().textContent).toContain('PANEL.CHAT.DROP_MODERATORS');
			});

			it('names the limits once they are known', async () => {
				fileLimits.set({ maxSizeBytes: 50 * 1024 * 1024, allowedTypes: ['pdf', 'png'] });
				await open();

				host().dispatchEvent(dragEvent('dragenter', transferOf(slides)));
				await render();

				expect(overlay().textContent).toContain('PANEL.CHAT.FILES_LIMITS_HINT 10 50 MB');
				expect(overlay().textContent).not.toContain('pdf');
			});

			it('attaches the files dropped to the chat that is open, and the overlay goes', async () => {
				await open('moderators');
				host().dispatchEvent(dragEvent('dragenter', transferOf(slides)));
				const drop = dragEvent('drop', transferOf(slides, panel));

				host().dispatchEvent(drop);
				await render();

				expect(attachFiles).toHaveBeenCalledOnceWith('moderators', [slides, panel]);
				expect(drop.defaultPrevented).toBeTrue();
				expect(overlay()).toBeNull();
			});

			it('shows no overlay and attaches nothing for a participant who cannot, and keeps the browser from opening the file', async () => {
				attachable.set(false);
				await open();

				host().dispatchEvent(dragEvent('dragenter', transferOf(slides)));
				const drop = dragEvent('drop', transferOf(slides));
				host().dispatchEvent(drop);
				await render();

				expect(overlay()).toBeNull();
				expect(attachFiles).not.toHaveBeenCalled();
				expect(drop.defaultPrevented).toBeTrue();
			});

			it('ignores what is dragged over it when it is not a file', async () => {
				await open();
				const transfer = new DataTransfer();

				transfer.setData('text/plain', 'words');
				host().dispatchEvent(dragEvent('dragenter', transfer));
				await render();

				expect(overlay()).toBeNull();
			});
		});

		describe('the files attached', () => {
			const rows = () => [...fixture.nativeElement.querySelectorAll('.attachment')] as HTMLElement[];

			it('shows each with its name and what it is doing, and a counter of what is uploaded', async () => {
				await open();
				filesIn().set([draft('slides.pdf', 'uploaded'), draft('panel.png', 'uploading', { loaded: 1024 })]);
				await render();

				expect(rows().map((row) => row.querySelector('.attachment-name')!.textContent)).toEqual([
					'slides.pdf',
					'panel.png'
				]);
				expect(rows()[0].dataset['status']).toBe('uploaded');
				expect(rows()[1].querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('50');
				expect(element('#chat-files-hint').textContent).toContain('PANEL.CHAT.FILES_UPLOADING_COUNT 1 2');
			});

			it('counts the files once they have all uploaded', async () => {
				await open();
				filesIn().set([draft('slides.pdf', 'uploaded'), draft('panel.png', 'uploaded')]);
				await render();

				expect(element('#chat-files-hint').textContent).toContain('PANEL.CHAT.FILES_COUNT 2');
			});

			it('names the limits under the input once they are known', async () => {
				fileLimits.set({ maxSizeBytes: 50 * 1024 * 1024, allowedTypes: ['pdf', 'png'] });
				await open();
				filesIn().set([draft('slides.pdf', 'uploaded')]);
				await render();

				expect(element('#chat-files-hint').textContent).toContain('PANEL.CHAT.FILES_LIMITS_HINT 10 50 MB');
				expect(element('#chat-files-hint').textContent).not.toContain('pdf');
			});

			it('says why a file is refused and offers only Remove, and Retry as well for one that failed', async () => {
				await open();
				filesIn().set([
					draft('demo.mov', 'refused', {
						reason: { kind: 'too-large', size: 180 * 1024 * 1024, limitBytes: 50 * 1024 * 1024 }
					}),
					draft('installer.exe', 'refused', { reason: { kind: 'type' } }),
					draft('slides.pdf', 'failed', { reason: { kind: 'failed' } })
				]);
				await render();

				expect(rows()[0].querySelector('.attachment-status')!.textContent).toContain(
					'PANEL.CHAT.FILE_TOO_LARGE 2 KB 50 MB'
				);
				expect(rows()[1].querySelector('.attachment-status')!.textContent).toContain(
					'PANEL.CHAT.FILE_TYPE_NOT_ALLOWED'
				);
				expect(rows()[2].querySelector('.attachment-status')!.textContent).toContain(
					'PANEL.CHAT.FILE_UPLOAD_FAILED'
				);
				expect(rows().map((row) => row.querySelector('.attachment-retry') !== null)).toEqual([
					false,
					false,
					true
				]);
				expect(rows().every((row) => row.querySelector('.attachment-remove') !== null)).toBeTrue();
			});

			it('retries a file that failed and removes any, in the chat that is open', async () => {
				await open('moderators');
				filesIn('moderators').set([draft('slides.pdf', 'failed', { reason: { kind: 'failed' } })]);
				await render();

				(rows()[0].querySelector('.attachment-retry') as HTMLElement).click();
				(rows()[0].querySelector('.attachment-remove') as HTMLElement).click();

				expect(retryFile).toHaveBeenCalledOnceWith('moderators', 'draft-slides.pdf');
				expect(removeFile).toHaveBeenCalledOnceWith('moderators', 'draft-slides.pdf');
			});

			it('says only the files of this message do not fit when some were left out, until one is removed', async () => {
				attachFiles.and.resolveTo(true);
				await open();

				await fixture.componentInstance.attachFiles([slides]);
				await render();

				expect(element('#chat-files-limit').textContent).toContain('PANEL.CHAT.FILES_LIMIT_REACHED 10');

				filesIn().set([draft('slides.pdf', 'uploaded')]);
				fixture.componentInstance.removeFile('draft-slides.pdf');
				await render();

				expect(element('#chat-files-limit')).toBeNull();
			});
		});

		describe('sending', () => {
			const press = async () => {
				element('#send-btn').click();

				for (let i = 0; i < 5; i++) await Promise.resolve();

				await render();
			};

			it('keeps the send button off, and sends nothing with Enter, while a file uploads', async () => {
				await open();
				filesIn().set([draft('slides.pdf', 'uploaded'), draft('panel.png', 'uploading')]);
				await render();

				expect((element('#send-btn') as HTMLButtonElement).disabled).toBeTrue();

				input().dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true }));
				await render();

				expect(sendMessage).not.toHaveBeenCalled();
			});

			it('turns the send button on again once the second file has uploaded', async () => {
				await open();
				filesIn().set([draft('slides.pdf', 'uploaded'), draft('panel.png', 'uploading')]);
				await render();

				filesIn().set([draft('slides.pdf', 'uploaded'), draft('panel.png', 'uploaded')]);
				await render();

				expect((element('#send-btn') as HTMLButtonElement).disabled).toBeFalse();
			});

			it('sends a message of only files, with the chat it was written in', async () => {
				await open('moderators');
				filesIn('moderators').set([draft('slides.pdf', 'uploaded')]);
				await render();

				await press();

				expect(sendMessage).toHaveBeenCalledOnceWith('', undefined, [], 'moderators');
			});

			it('sends the text typed with the files, and clears the input', async () => {
				await open();
				filesIn().set([draft('slides.pdf', 'uploaded')]);
				fixture.componentInstance.message.set('here they are');
				await render();

				await press();

				expect(sendMessage).toHaveBeenCalledOnceWith('here they are', undefined, jasmine.anything(), 'all');
				expect(input().value).toBe('');
			});

			it('keeps the text and says the message could not be sent when the server cannot be reached', async () => {
				sendMessage.and.rejectWith(new Error('offline'));
				await open();
				filesIn().set([draft('slides.pdf', 'uploaded')]);
				fixture.componentInstance.message.set('here it is');
				await render();

				await press();

				expect(element('#chat-send-error').textContent).toContain('PANEL.CHAT.SEND_FAILED');
				expect(fixture.componentInstance.message()).toBe('here it is');

				sendMessage.and.resolveTo(undefined);
				await press();

				expect(element('#chat-send-error')).toBeNull();
				expect(fixture.componentInstance.message()).toBe('');
			});

			it('sends nothing while a file has failed to upload, until it is removed', async () => {
				await open();
				filesIn().set([
					draft('slides.pdf', 'uploaded'),
					draft('panel.png', 'failed', { reason: { kind: 'failed' } })
				]);
				await render();

				expect((element('#send-btn') as HTMLButtonElement).disabled).toBeTrue();

				input().dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true }));
				await render();

				expect(sendMessage).not.toHaveBeenCalled();

				filesIn().set([draft('slides.pdf', 'uploaded')]);
				await render();

				expect((element('#send-btn') as HTMLButtonElement).disabled).toBeFalse();
			});

			it('sends a file that was refused as nothing: it does not keep the message from going', async () => {
				await open();
				filesIn().set([
					draft('slides.pdf', 'uploaded'),
					draft('run.exe', 'refused', { reason: { kind: 'type' } })
				]);
				await render();

				expect((element('#send-btn') as HTMLButtonElement).disabled).toBeFalse();
			});

			describe('while the message with files is on its way to the server', () => {
				const sendingNow = async () => {
					await open();
					filesIn().set([draft('slides.pdf', 'uploaded')]);
					fixture.componentInstance.message.set('here they are');
					await render();
					stateOf().sending.set(true);
					await render();
				};

				it('disables the input, the attach and emoji buttons, the files and the send button', async () => {
					await sendingNow();

					expect(input().disabled).toBeTrue();
					expect((element('#attach-btn') as HTMLButtonElement).disabled).toBeTrue();
					expect((element('#emoji-btn') as HTMLButtonElement).disabled).toBeTrue();
					expect((element('#send-btn') as HTMLButtonElement).disabled).toBeTrue();
					expect((element('.attachment-remove') as HTMLButtonElement).disabled).toBeTrue();
				});

				it('sends nothing more, and attaches nothing pasted or dropped', async () => {
					await sendingNow();

					await fixture.componentInstance.sendMessage();
					fixture.nativeElement.dispatchEvent(dragEvent('drop', transferOf(panel)));

					expect(sendMessage).not.toHaveBeenCalled();
					expect(attachFiles).not.toHaveBeenCalled();
				});

				it('gives the focus back to the input when it ends', async () => {
					await sendingNow();

					stateOf().sending.set(false);
					await render();
					await render();

					expect(input().disabled).toBeFalse();
					expect(document.activeElement).toBe(input());
				});

				it('starts no edit and no reply from the menu of a message', async () => {
					const own = message('mine', { messageId: 'o1', identity: 'me', isLocal: true });

					messages.set([own]);
					await sendingNow();

					fixture.componentInstance.startEdit(own);
					fixture.componentInstance.startReply(own);
					await render();

					expect(fixture.componentInstance.editing()).toBeUndefined();
					expect(fixture.componentInstance.replyingTo()).toBeUndefined();
				});

				it('says the message could not be sent to a panel opened after it failed', async () => {
					await sendingNow();

					fixture.destroy();
					stateOf().sendFailed.set(true);
					stateOf().sending.set(false);
					create();
					await render();

					expect(element('#chat-send-error').textContent).toContain('PANEL.CHAT.SEND_FAILED');
				});

				it('shows an empty input to a panel opened meanwhile, once the message went', async () => {
					await sendingNow();
					fixture.destroy();
					create();
					await render();

					expect(input().value).toBe('here they are');
					expect(input().disabled).toBeTrue();

					stateOf().draft = '';
					stateOf().sending.set(false);
					await render();
					await render();

					expect(input().value).toBe('');
				});
			});
		});

		describe('a message with files', () => {
			const files = [
				{ fileId: 'f1', name: 'slides.pdf', mimeType: 'application/pdf', size: 2048 },
				{ fileId: 'f2', name: 'panel.png', mimeType: 'image/png', size: 4096 }
			];
			const fileViews = () => [...fixture.nativeElement.querySelectorAll('ov-chat-file')] as HTMLElement[];
			const bubbles = () => [...fixture.nativeElement.querySelectorAll('.chat-message')] as HTMLElement[];

			beforeEach(() => {
				TestBed.overrideProvider(ChatFilesService, {
					useValue: { previewUrl: () => 'about:blank', fileUrl: () => 'about:blank', encrypted: () => false }
				});
			});

			it('shows each file under its text as its type shows, an image or a PDF by its preview', async () => {
				messages.set([message('here they are', { messageId: 'a1', identity: 'alice', files })]);
				await open();

				expect(fileViews().map((view) => view.querySelector('img')!.getAttribute('alt'))).toEqual([
					'slides.pdf',
					'panel.png'
				]);
				expect(bubbles().length).toBe(1);
			});

			it('shows the card of a file that has no preview', async () => {
				messages.set([
					message('', {
						messageId: 'a1',
						identity: 'alice',
						files: [{ fileId: 'f9', name: 'contract.docx', mimeType: 'application/msword', size: 2048 }]
					})
				]);
				await open();

				expect(fileViews()[0].querySelector('.file-name')!.textContent).toBe('contract.docx');
			});

			it('shows no bubble for a message without text', async () => {
				messages.set([message('', { messageId: 'a1', identity: 'alice', files })]);
				await open();

				expect(bubbles().length).toBe(0);
				expect(fileViews().length).toBe(2);
			});

			it('shows no card for a message that was deleted', async () => {
				messages.set([message('', { messageId: 'a1', identity: 'alice', files })]);
				deletions.set({ a1: 'author' });
				await open();

				expect(fileViews().length).toBe(0);
				expect(element('.deleted-message')).not.toBeNull();
			});

			it('shows the name of the first file and how many more in the quote of a reply to a message without text', async () => {
				messages.set([
					message('', {
						messageId: 'a1',
						identity: 'alice',
						files: [...files, { ...files[0], fileId: 'f3' }]
					}),
					message('thanks', {
						messageId: 'b1',
						identity: 'bob',
						replyTo: { messageId: 'a1', participantIdentity: 'alice' }
					})
				]);
				await open();

				expect(element('.reply-quote-text').textContent).toBe('slides.pdf and 2 more');
			});

			it('shows the same in the banner above the input while replying to it', async () => {
				const original = message('', { messageId: 'a1', identity: 'alice', files });
				messages.set([original]);
				await open();

				fixture.componentInstance.startReply(original);
				await render();

				expect(element('.composer-banner-preview').textContent).toBe('slides.pdf and 1 more');
			});
		});
	});

	describe('who is typing', () => {
		const input = () => element('#chat-input') as HTMLTextAreaElement;
		const notice = () => element('#chat-typing-notice');

		const typeText = async (text: string) => {
			input().value = text;
			input().setSelectionRange(text.length, text.length);
			input().dispatchEvent(new Event('input'));
			await render();
		};

		describe('the notice', () => {
			it('names one person in medium weight, with the dots before the text, above the input', async () => {
				typists.set({ all: ['Lucia'] });
				create();
				await render();

				expect(notice().textContent!.trim()).toBe('Lucia is typing');
				expect(notice().querySelector('.typing-name')!.textContent).toBe('Lucia');
				expect(notice().firstElementChild!.tagName).toBe('OV-CHAT-TYPING-DOTS');
				expect(notice().firstElementChild!.getAttribute('aria-hidden')).toBe('true');
				expect(
					notice().compareDocumentPosition(element('.composer')) & Node.DOCUMENT_POSITION_FOLLOWING
				).toBeTruthy();
			});

			it('names two people, and says that several are typing from the third', async () => {
				typists.set({ all: ['Ana', 'Marcos'] });
				create();
				await render();

				expect(notice().textContent!.trim()).toBe('Ana and Marcos are typing');
				expect([...notice().querySelectorAll('.typing-name')].map(({ textContent }) => textContent)).toEqual([
					'Ana',
					'Marcos'
				]);

				typists.set({ all: ['Ana', 'Marcos', 'Lucia'] });
				await render();

				expect(notice().textContent!.trim()).toBe('Several people are typing');
				expect(notice().querySelector('.typing-name')).toBeNull();
			});

			it('shows only who types in its own chat', async () => {
				typists.set({ moderators: ['Ana'], all: ['Marcos'] });
				create('moderators');
				await render();

				expect(notice().textContent!.trim()).toBe('Ana is typing');
			});

			it('shows above the read-only notice to a participant who cannot write', async () => {
				canWrite.set(false);
				typists.set({ all: ['Lucia'] });
				create();
				await render();

				expect(notice().textContent!.trim()).toBe('Lucia is typing');
				expect(
					notice().compareDocumentPosition(element('#chat-read-only-notice')) &
						Node.DOCUMENT_POSITION_FOLLOWING
				).toBeTruthy();
			});

			it('keeps its line, 24 pixels, whether it shows or not, so the messages do not move', async () => {
				create();
				await render();
				const top = container().getBoundingClientRect().bottom;

				expect(notice().getBoundingClientRect().height).toBe(24);
				expect(notice().textContent!.trim()).toBe('');

				typists.set({ all: ['Lucia'] });
				await render();

				expect(notice().getBoundingClientRect().height).toBe(24);
				expect(container().getBoundingClientRect().bottom).toBe(top);
			});

			it('is not announced: it is no live region and holds no role', async () => {
				typists.set({ all: ['Lucia'] });
				create();
				await render();

				expect(notice().closest('[aria-live], [role="alert"], [role="status"]')).toBeNull();
				expect(notice().querySelector('[aria-live], [role]')).toBeNull();
			});

			it('cuts what does not fit with an ellipsis, on one line', async () => {
				typists.set({ all: ['Ana with a name so long it cannot fit in the width of the panel'] });
				create();
				await render();
				expect(notice().getBoundingClientRect().height).toBe(24);
				const text = getComputedStyle(notice().querySelector('.typing-text')!);

				expect(text.textOverflow).toBe('ellipsis');
				expect(text.whiteSpace).toBe('nowrap');
			});
		});

		describe('what the participant does', () => {
			it('tells the chat what the input holds each time it changes, in its chat', async () => {
				create('moderators');
				await render();

				await typeText('hel');
				await typeText('');

				expect(typed.calls.allArgs()).toEqual([
					['moderators', 'hel'],
					['moderators', '']
				]);
			});

			it('tells it when an emoji or a mention is chosen', async () => {
				remoteParticipants.set([
					{
						identity: 'luis',
						name: 'Luis Gil',
						colorProfile: 'rgb(1, 2, 3)',
						canReadChat: true,
						getBadge: () => MeetRoomMemberUIBadge.OTHER
					}
				]);
				create();
				await render();

				await typeText('hi @Lu');
				typed.calls.reset();
				fixture.componentInstance.insertMention({
					mention: { type: 'participant', participantIdentity: 'luis', participantName: 'Luis Gil' },
					name: 'Luis Gil'
				});
				await render();

				expect(typed).toHaveBeenCalledOnceWith('all', 'hi @Luis Gil ');

				typed.calls.reset();
				fixture.componentInstance.insertEmoji('😀');

				expect(typed).toHaveBeenCalledOnceWith('all', 'hi @Luis Gil 😀');
			});

			it('says it stopped, and nothing else, when an edit starts', async () => {
				const mine = message('old', { isLocal: true, identity: 'me', messageId: 'o1' });
				messages.set([mine]);
				create();
				await render();
				await typeText('half a thought');
				typed.calls.reset();

				fixture.componentInstance.startEdit(mine);
				await render();

				expect(stopTyping).toHaveBeenCalledOnceWith('all');
				expect(typed).not.toHaveBeenCalled();
			});

			it('tells nothing while the input holds the text of an edit, nor when the edit ends', async () => {
				const mine = message('old', { isLocal: true, identity: 'me', messageId: 'o1' });
				messages.set([mine]);
				create();
				await render();
				fixture.componentInstance.startEdit(mine);
				await render();

				await typeText('older');
				fixture.componentInstance.endEdit();
				await render();

				expect(typed).not.toHaveBeenCalled();
			});

			it('tells nothing for the draft that comes back when the panel opens', async () => {
				create();
				await render();
				await typeText('half a thought');
				fixture.destroy();
				typed.calls.reset();

				create();
				await render();

				expect(input().value).toBe('half a thought');
				expect(typed).not.toHaveBeenCalled();
			});

			it('tells the chat the input is empty once the message is sent', async () => {
				create();
				await render();
				await typeText('hello');
				typed.calls.reset();

				await fixture.componentInstance.sendMessage();

				expect(sendMessage).toHaveBeenCalled();
				expect(typed).toHaveBeenCalledOnceWith('all', '');
			});

			it('says it stopped when the chat is closed, with text left in the input', async () => {
				create();
				await render();
				await typeText('half a thought');

				fixture.destroy();

				expect(stopTyping).toHaveBeenCalledOnceWith('all');
			});
		});
	});
});
