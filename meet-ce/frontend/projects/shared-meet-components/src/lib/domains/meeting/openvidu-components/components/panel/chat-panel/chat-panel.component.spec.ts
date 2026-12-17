import { Component, computed, input, provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatChannel } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { SidenavMode } from '../../../models/layout/layout.model';
import { PanelType } from '../../../models/panel.model';
import { ChatService } from '../../../services/chat/chat.service';
import { PanelService } from '../../../services/panel/panel.service';
import { ChatConversationComponent } from './chat-conversation/chat-conversation.component';
import { ChatListComponent } from './chat-list/chat-list.component';
import { ChatPanelComponent } from './chat-panel.component';

const closeEmojiPicker = jasmine.createSpy('closeEmojiPicker');

@Component({ selector: 'ov-chat-conversation', template: '' })
class ConversationStub {
	readonly channel = input.required<MeetChatChannel>();

	closeEmojiPicker(event: Event) {
		closeEmojiPicker(event);
	}
}

@Component({ selector: 'ov-chat-list', template: '' })
class ListStub {}

describe('ChatPanelComponent', () => {
	let fixture: ComponentFixture<ChatPanelComponent>;
	let sidenavMode: WritableSignal<SidenavMode>;
	let togglePanel: jasmine.Spy;
	let showChat: jasmine.Spy;
	let readable: WritableSignal<MeetChatChannel[]>;
	let active: WritableSignal<MeetChatChannel | undefined>;
	let unread: Record<MeetChatChannel, WritableSignal<number>>;

	const element = (selector: string): HTMLElement => fixture.nativeElement.querySelector(selector);
	const text = (selector: string) => element(selector)?.textContent?.replace(/\s+/g, ' ').trim();

	const render = async () => {
		fixture = TestBed.createComponent(ChatPanelComponent);
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const update = async () => {
		fixture.detectChanges();
		await fixture.whenStable();
	};

	beforeEach(() => {
		sidenavMode = signal(SidenavMode.SIDE);
		togglePanel = jasmine.createSpy('togglePanel');
		showChat = jasmine.createSpy('showChat');
		closeEmojiPicker.calls.reset();
		readable = signal<MeetChatChannel[]>(['all']);
		active = signal<MeetChatChannel | undefined>('all');
		unread = { all: signal(0), moderators: signal(0) };

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string, params?: Record<string, unknown>) =>
							params ? `${key} ${Object.values(params).join(' ')}` : key,
						translationsLoaded: signal(0),
						locale: 'en'
					}
				},
				{
					provide: PanelService,
					useValue: { togglePanel, coversMeeting: computed(() => sidenavMode() === SidenavMode.OVER) }
				},
				{
					provide: ChatService,
					useValue: {
						activeChannel: active,
						readableChannels: readable,
						showChat,
						stateOf: (channel: MeetChatChannel) => ({ unreadCount: unread[channel] })
					}
				}
			]
		}).overrideComponent(ChatPanelComponent, {
			remove: { imports: [ChatConversationComponent, ChatListComponent] },
			add: { imports: [ConversationStub, ListStub] }
		});
	});

	describe('header of the only chat of a participant', () => {
		it('offers the close button while the panel sits beside the meeting', async () => {
			await render();

			expect(element('.panel-back-button')).toBeNull();

			element('.panel-close-button').click();

			expect(togglePanel).toHaveBeenCalledOnceWith(PanelType.CHAT);
		});

		it('offers a back arrow, in place of the close button, while the panel covers the meeting', async () => {
			sidenavMode.set(SidenavMode.OVER);
			await render();

			expect(element('.panel-close-button')).toBeNull();

			element('.panel-back-button').click();

			expect(togglePanel).toHaveBeenCalledOnceWith(PanelType.CHAT);
			expect(showChat).not.toHaveBeenCalled();
		});

		it('is titled Chat, with no list or arrow to one', async () => {
			await render();

			expect(text('.panel-title')).toBe('PANEL.CHAT.TITLE');
			expect(element('ov-chat-list')).toBeNull();
			expect(element('.chat-icon')).toBeNull();
		});
	});

	it('shows the chat with everyone below its header', async () => {
		await render();

		expect(element('#chat-container > ov-chat-conversation')).not.toBeNull();
	});

	describe('with two chats', () => {
		beforeEach(() => readable.set(['all', 'moderators']));

		it('shows the list, titled Chat, with the close button, while no chat is open', async () => {
			active.set(undefined);
			await render();

			expect(element('#chat-container > ov-chat-list')).not.toBeNull();
			expect(element('ov-chat-conversation')).toBeNull();
			expect(text('.panel-title')).toBe('PANEL.CHAT.TITLE');
			expect(element('.panel-back-button')).toBeNull();

			element('.panel-close-button').click();

			expect(togglePanel).toHaveBeenCalledOnceWith(PanelType.CHAT);
		});

		it('on a phone, goes from the list to the meeting with the back arrow', async () => {
			sidenavMode.set(SidenavMode.OVER);
			active.set(undefined);
			await render();

			element('.panel-back-button').click();

			expect(togglePanel).toHaveBeenCalledOnceWith(PanelType.CHAT);
			expect(showChat).not.toHaveBeenCalled();
		});

		it('shows the chat with everyone with its name and an arrow to the list', async () => {
			await render();

			expect(element('#chat-container > ov-chat-conversation')).not.toBeNull();
			expect(text('.panel-title')).toBe('PANEL.CHAT.EVERYONE');
			expect(element('.chat-subtitle')).toBeNull();

			element('.panel-back-button').click();

			expect(showChat).toHaveBeenCalledOnceWith();
			expect(togglePanel).not.toHaveBeenCalled();
		});

		it('shows the moderators chat with its name and the label that says who reads it', async () => {
			active.set('moderators');
			await render();

			expect(text('.panel-title')).toBe('PANEL.CHAT.MODERATORS');
			expect(text('.chat-subtitle')).toBe('PANEL.CHAT.MODERATORS_ONLY');
			expect(element('.chat-icon')!.dataset['channel']).toBe('moderators');
		});

		it('gives the conversation the chat it shows', async () => {
			active.set('moderators');
			await render();

			expect(
				fixture.debugElement.query((node) => node.name === 'ov-chat-conversation').componentInstance.channel()
			).toBe('moderators');
		});

		it('carries on the arrow what the participant has not read in the other chat', async () => {
			unread.moderators.set(2);
			unread.all.set(5);
			await render();

			expect(text('.unread-elsewhere')).toBe('2');
			expect(element('.panel-back-button')!.getAttribute('aria-label')).toBe('PANEL.CHAT.BACK_TO_CHATS_UNREAD 2');

			unread.moderators.set(0);
			await update();

			expect(element('.unread-elsewhere')).toBeNull();
		});

		it('on a phone, goes from a chat to the list, and has no close button', async () => {
			sidenavMode.set(SidenavMode.OVER);
			await render();

			expect(element('.panel-close-button')).toBeNull();

			element('.panel-back-button').click();

			expect(showChat).toHaveBeenCalledOnceWith();
			expect(togglePanel).not.toHaveBeenCalled();
		});

		it('follows the chat on screen when it changes', async () => {
			active.set(undefined);
			await render();

			active.set('moderators');
			await update();

			expect(element('ov-chat-list')).toBeNull();
			expect(text('.panel-title')).toBe('PANEL.CHAT.MODERATORS');
		});
	});

	it('shows the chat with everyone, with no list or arrow, once the participant stops reading the other', async () => {
		readable.set(['all', 'moderators']);
		active.set('moderators');
		await render();

		readable.set(['all']);
		active.set('all');
		await update();

		expect(element('.chat-icon')).toBeNull();
		expect(element('.panel-back-button')).toBeNull();
		expect(text('.panel-title')).toBe('PANEL.CHAT.TITLE');
	});

	it('closes the emoji picker when Escape is pressed on a button of the header', async () => {
		await render();

		element('.panel-close-button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

		expect(closeEmojiPicker).toHaveBeenCalledTimes(1);
	});
});
