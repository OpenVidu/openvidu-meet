import { Component, computed, input, provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatChannel } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { SidenavMode } from '../../../models/layout/layout.model';
import { PanelType } from '../../../models/panel.model';
import { ChatService } from '../../../services/chat/chat.service';
import { PanelService } from '../../../services/panel/panel.service';
import { ChatFileListComponent } from './chat-file-list/chat-file-list.component';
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

@Component({ selector: 'ov-chat-file-list', template: '' })
class FileListStub {
	readonly channel = input.required<MeetChatChannel>();
}

describe('ChatPanelComponent', () => {
	let fixture: ComponentFixture<ChatPanelComponent>;
	let sidenavMode: WritableSignal<SidenavMode>;
	let togglePanel: jasmine.Spy;
	let showChat: jasmine.Spy;
	let readable: WritableSignal<MeetChatChannel[]>;
	let active: WritableSignal<MeetChatChannel | undefined>;
	let unread: Record<MeetChatChannel, WritableSignal<number>>;
	let filesEnabled: WritableSignal<boolean>;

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
		filesEnabled = signal(false);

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
						filesEnabled,
						showChat,
						stateOf: (channel: MeetChatChannel) => ({ unreadCount: unread[channel] })
					}
				}
			]
		}).overrideComponent(ChatPanelComponent, {
			remove: { imports: [ChatConversationComponent, ChatListComponent, ChatFileListComponent] },
			add: { imports: [ConversationStub, ListStub, FileListStub] }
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

	describe('list of shared files', () => {
		const fileList = () => element('#chat-container > ov-chat-file-list');

		it('offers no list while the room has files off', async () => {
			await render();

			expect(element('.panel-files-button')).toBeNull();
		});

		it('offers the list from the header of a chat while the room has files on, and not from the list of chats', async () => {
			filesEnabled.set(true);
			readable.set(['all', 'moderators']);
			await render();

			expect(element('.panel-files-button')).not.toBeNull();

			active.set(undefined);
			await update();

			expect(element('.panel-files-button')).toBeNull();
		});

		it('shows the list of the chat in place of the conversation, titled Shared files, with an arrow back to the chat', async () => {
			filesEnabled.set(true);
			await render();

			element('.panel-files-button').click();
			await update();

			expect(fileList()).not.toBeNull();
			expect(element('ov-chat-conversation')).toBeNull();
			expect(element('.panel-files-button')).toBeNull();
			expect(text('.panel-title')).toBe('PANEL.CHAT.FILES');
			expect(element('.panel-back-button').getAttribute('aria-label')).toBeNull();

			element('.panel-back-button').click();
			await update();

			expect(fileList()).toBeNull();
			expect(element('#chat-container > ov-chat-conversation')).not.toBeNull();
			expect(togglePanel).not.toHaveBeenCalled();
			expect(showChat).not.toHaveBeenCalled();
		});

		it('gives the list the chat it shows, and says who reads the list of the moderators chat', async () => {
			filesEnabled.set(true);
			readable.set(['all', 'moderators']);
			active.set('moderators');
			await render();

			element('.panel-files-button').click();
			await update();

			expect(
				fixture.debugElement.query((node) => node.name === 'ov-chat-file-list').componentInstance.channel()
			).toBe('moderators');
			expect(text('.chat-subtitle')).toBe('PANEL.CHAT.MODERATORS_ONLY');
		});

		it('goes back to its chat, not to the list of chats, with the arrow', async () => {
			filesEnabled.set(true);
			readable.set(['all', 'moderators']);
			await render();

			element('.panel-files-button').click();
			await update();
			element('.panel-back-button').click();
			await update();

			expect(showChat).not.toHaveBeenCalled();
			expect(element('#chat-container > ov-chat-conversation')).not.toBeNull();
		});

		it('is lost with the chat it shows', async () => {
			filesEnabled.set(true);
			readable.set(['all', 'moderators']);
			active.set('moderators');
			await render();

			element('.panel-files-button').click();
			await update();

			readable.set(['all']);
			active.set('all');
			await update();

			expect(fileList()).toBeNull();
			expect(element('#chat-container > ov-chat-conversation')).not.toBeNull();
		});
	});
});
