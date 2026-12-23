import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatChannel } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { ChatMessage } from '../../../../models/chat.model';
import { ChatService } from '../../../../services/chat/chat.service';
import { ChatListComponent } from './chat-list.component';

const TYPING_TEXTS: Record<string, string> = {
	'PANEL.CHAT.TYPING_ONE': '{name} is typing',
	'PANEL.CHAT.TYPING_TWO': '{first} and {second} are typing'
};

const at = (hours: number, minutes: number) => new Date(2026, 10, 30, hours, minutes).getTime();
const message = (text: string, overrides: Partial<ChatMessage> = {}): ChatMessage => ({
	isLocal: false,
	participantName: 'Ana',
	message: text,
	sentAt: at(10, 19),
	...overrides
});

describe('ChatListComponent', () => {
	let fixture: ComponentFixture<ChatListComponent>;
	let showChat: jasmine.Spy;
	let readable: WritableSignal<MeetChatChannel[]>;
	let messages: Record<MeetChatChannel, WritableSignal<ChatMessage[]>>;
	let unread: Record<MeetChatChannel, WritableSignal<number>>;
	let mentioned: Record<MeetChatChannel, WritableSignal<boolean>>;
	let deleted: Set<ChatMessage>;
	let typists: WritableSignal<Partial<Record<MeetChatChannel, string[]>>>;

	const element = (selector: string): HTMLElement | null => fixture.nativeElement.querySelector(selector);
	const text = (selector: string) => element(selector)?.textContent?.replace(/\s+/g, ' ').trim();

	const render = async () => {
		fixture = TestBed.createComponent(ChatListComponent);
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const update = async () => {
		fixture.detectChanges();
		await fixture.whenStable();
	};

	beforeEach(() => {
		showChat = jasmine.createSpy('showChat');
		readable = signal<MeetChatChannel[]>(['all', 'moderators']);
		messages = { all: signal([]), moderators: signal([]) };
		unread = { all: signal(0), moderators: signal(0) };
		mentioned = { all: signal(false), moderators: signal(false) };
		deleted = new Set();
		typists = signal({});

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string, params?: Record<string, unknown>) =>
							params
								? (TYPING_TEXTS[key] ?? `${key} ${Object.values(params).join(' ')}`).replace(
										/\{(\w+)\}/g,
										(_, name) => `${params[name]}`
									)
								: key,
						translationsLoaded: signal(0),
						locale: 'en'
					}
				},
				{
					provide: ChatService,
					useValue: {
						readableChannels: readable,
						typingNames: (channel: MeetChatChannel) => typists()[channel] ?? [],
						showChat,
						stateOf: (channel: MeetChatChannel) => ({
							messages: messages[channel],
							unreadCount: unread[channel],
							hasUnreadMention: mentioned[channel]
						}),
						textOf: ({ message: body }: ChatMessage) => body,
						summaryOf: ({ message: body, files }: ChatMessage) =>
							body || (files ? `${files[0].name} and ${files.length - 1} more` : ''),
						deletionTextKeyOf: (shown: ChatMessage) =>
							deleted.has(shown) ? 'PANEL.CHAT.DELETED' : undefined
					}
				}
			]
		});
	});

	it('lists the chat with everyone first and then the moderators chat, which says who reads it', async () => {
		await render();

		const rows = [...fixture.nativeElement.querySelectorAll('.chat-row')] as HTMLElement[];

		expect(rows.map(({ id }) => id)).toEqual(['chat-row-all', 'chat-row-moderators']);
		expect(text('#chat-row-all .chat-title')).toBe('PANEL.CHAT.EVERYONE');
		expect(text('#chat-row-moderators .chat-title')).toBe('PANEL.CHAT.MODERATORS');
		expect(element('#chat-row-all .moderators-label')).toBeNull();
		expect(text('#chat-row-moderators .moderators-label')).toBe('PANEL.CHAT.MODERATORS_ONLY');
	});

	it('shows the sender, the text and the time of the last message of each chat', async () => {
		messages.all.set([
			message('first'),
			message('Is my screen visible?', { participantName: 'Lucia', sentAt: at(10, 21) })
		]);
		messages.moderators.set([message('Shall we admit who is waiting?')]);
		await render();

		expect(text('#chat-row-all .chat-preview')).toBe('Lucia: Is my screen visible?');
		expect(text('#chat-row-all .chat-time')).toBe('10:21');
		expect(text('#chat-row-moderators .chat-preview')).toBe('Ana: Shall we admit who is waiting?');
		expect(text('#chat-row-moderators .chat-time')).toBe('10:19');
	});

	it('shows the name of the first file and how many more for a last message without text', async () => {
		const file = { fileId: 'f1', name: 'slides.pdf', mimeType: 'application/pdf', sizeBytes: 2048 };
		messages.all.set([
			message('', {
				participantName: 'Lucia',
				files: [file, { ...file, fileId: 'f2' }, { ...file, fileId: 'f3' }]
			})
		]);
		await render();

		expect(text('#chat-row-all .chat-preview')).toBe('Lucia: slides.pdf and 2 more');
	});

	it('names the own last message "You"', async () => {
		messages.all.set([message('on my way', { isLocal: true, participantName: 'Me' })]);
		await render();

		expect(text('#chat-row-all .chat-preview')).toBe('PANEL.CHAT.YOU: on my way');
	});

	it('says there are no messages yet for a chat with none, with no time', async () => {
		await render();

		expect(text('#chat-row-moderators .chat-preview')).toBe('PANEL.CHAT.EMPTY');
		expect(element('#chat-row-moderators .chat-time')).toBeNull();
	});

	it('shows a deleted last message as deleted', async () => {
		const last = message('secret');
		messages.moderators.set([last]);
		deleted.add(last);
		await render();

		expect(text('#chat-row-moderators .chat-preview')).toBe('PANEL.CHAT.DELETED');
	});

	it('shows a system last message without a name', async () => {
		messages.all.set([message('The session ends in 5 minutes', { system: true, participantName: '' })]);
		await render();

		expect(text('#chat-row-all .chat-preview')).toBe('The session ends in 5 minutes');
	});

	it('skips a notice of a different key, which is no message, to show the last one', async () => {
		messages.all.set([message('hello'), message('', { notice: 'different-key', participantName: '' })]);
		await render();

		expect(text('#chat-row-all .chat-preview')).toBe('Ana: hello');
	});

	it('shows the unread count of each chat, and none for a chat with nothing unread', async () => {
		unread.all.set(1);
		unread.moderators.set(2);
		await render();

		expect(text('#chat-row-all .unread-count')).toBe('1');
		expect(text('#chat-row-moderators .unread-count')).toBe('2');

		unread.all.set(0);
		await update();

		expect(element('#chat-row-all .unread-count')).toBeNull();
	});

	it('marks the row of a chat with an unread message that mentions the participant, next to its count', async () => {
		unread.moderators.set(1);
		mentioned.moderators.set(true);
		await render();

		expect(element('#chat-row-moderators .mention-mark')).not.toBeNull();
		expect(element('#chat-row-moderators .unread-count')).not.toBeNull();
		expect(element('#chat-row-all .mention-mark')).toBeNull();
	});

	describe('when someone types', () => {
		beforeEach(() => {
			messages.all.set([message('Can you see my screen?', { participantName: 'Lucia', sentAt: at(10, 21) })]);
			unread.all.set(2);
		});

		it('reads who types in place of the last message, with the same time and count, and the dots after it', async () => {
			typists.set({ all: ['Lucia'] });
			await render();

			expect(text('#chat-row-all .chat-preview')).toBe('Lucia is typing');
			expect(element('#chat-row-all .chat-preview')!.lastElementChild!.tagName).toBe('OV-CHAT-TYPING-DOTS');
			expect(text('#chat-row-all .chat-time')).toBe('10:21');
			expect(text('#chat-row-all .unread-count')).toBe('2');
		});

		it('names two people, and says that several are typing from the third', async () => {
			typists.set({ all: ['Ana', 'Marcos'] });
			await render();

			expect(text('#chat-row-all .chat-preview')).toBe('Ana and Marcos are typing');

			typists.set({ all: ['Ana', 'Marcos', 'Lucia'] });
			await update();

			expect(text('#chat-row-all .chat-preview')).toBe('PANEL.CHAT.TYPING_SEVERAL');
		});

		it('reads the last message again when they stop, and shows each chat its own', async () => {
			typists.set({ moderators: ['Ana'] });
			await render();

			expect(text('#chat-row-all .chat-preview')).toBe('Lucia: Can you see my screen?');
			expect(text('#chat-row-moderators .chat-preview')).toBe('Ana is typing');

			typists.set({});
			await update();

			expect(text('#chat-row-moderators .chat-preview')).toBe('PANEL.CHAT.EMPTY');
			expect(element('#chat-row-moderators ov-chat-typing-dots')).toBeNull();
		});

		it('is not a live region', async () => {
			typists.set({ all: ['Lucia'] });
			await render();

			expect(
				element('#chat-row-all .chat-preview')!.closest('[aria-live], [role="alert"], [role="status"]')
			).toBeNull();
		});
	});

	it('opens the chat of the row that is clicked', async () => {
		await render();

		element('#chat-row-moderators')!.click();

		expect(showChat).toHaveBeenCalledOnceWith('moderators');
	});

	it('lists only the chats the participant reads', async () => {
		readable.set(['all']);
		await render();

		expect(element('#chat-row-moderators')).toBeNull();
	});
});
