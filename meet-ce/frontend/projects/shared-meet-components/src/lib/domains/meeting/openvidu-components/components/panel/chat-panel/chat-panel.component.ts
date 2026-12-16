import { Component, computed, inject, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { PanelType } from '../../../models/panel.model';
import { TranslatePipe } from '../../../pipes/translate.pipe';
import { ChatService } from '../../../services/chat/chat.service';
import { PanelService } from '../../../services/panel/panel.service';
import { ChatConversationComponent } from './chat-conversation/chat-conversation.component';
import { ChatListComponent } from './chat-list/chat-list.component';

/**
 *
 * The **ChatPanelComponent** is an integral part of the {@link PanelComponent} and serves as the interface for displaying the session chat.
 * It shows the list of chats when the participant reads more than one and has not opened any, and the chat they opened otherwise.
 */
@Component({
	selector: 'ov-chat-panel',
	imports: [
		MatButtonModule,
		MatIconModule,
		MatTooltipModule,
		TranslatePipe,
		ChatConversationComponent,
		ChatListComponent
	],
	templateUrl: './chat-panel.component.html',
	styleUrls: ['../panel.component.scss', './chat-panel.component.scss']
})
export class ChatPanelComponent {
	private readonly panelService = inject(PanelService);
	private readonly chatService = inject(ChatService);
	private readonly conversation = viewChild<ChatConversationComponent>('conversation');

	/**
	 * The chat on screen, `undefined` while the list is.
	 * @ignore
	 */
	readonly active = this.chatService.activeChannel;

	/**
	 * Whether a chat is on screen next to others the participant reads, which the arrow of its header goes back from.
	 * @ignore
	 */
	readonly isOneOfSeveral = computed(
		() => this.active() !== undefined && this.chatService.readableChannels().length > 1
	);

	/**
	 * What the participant has not read in the other chats, which the arrow back to the list carries.
	 * @ignore
	 */
	readonly unreadElsewhere = computed(() =>
		this.chatService
			.readableChannels()
			.filter((channel) => channel !== this.active())
			.reduce((count, channel) => count + (this.chatService.stateOf(channel)?.unreadCount() ?? 0), 0)
	);

	/**
	 * Whether the panel covers the meeting, where a back arrow takes the place of the close button.
	 * @ignore
	 */
	readonly coversMeeting = this.panelService.coversMeeting;

	/**
	 * The arrow goes from a chat to the list and, on a phone, from the list to the meeting.
	 * @ignore
	 */
	goBack() {
		if (this.isOneOfSeveral()) this.chatService.showChat();
		else this.close();
	}

	/**
	 * @ignore
	 */
	close() {
		this.panelService.togglePanel(PanelType.CHAT);
	}

	/**
	 * Escape closes the emoji picker, wherever in the panel the focus is, before it does anything else.
	 * @ignore
	 */
	onEscape(event: Event) {
		this.conversation()?.closeEmojiPicker(event);
	}
}
