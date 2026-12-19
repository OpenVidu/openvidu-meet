import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MeetChatChannel } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { ChatMessage, typingNoticeOf } from '../../../../models/chat.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { ChatService } from '../../../../services/chat/chat.service';
import { ChatTypingDotsComponent } from '../chat-typing-dots/chat-typing-dots.component';

/** What a row of the list tells of a chat. */
interface ChatListRow {
	channel: MeetChatChannel;
	last?: ChatMessage;
	/** What the last message reads, with the name of whoever wrote it. */
	preview: string;
	/** Who is typing in the chat, in place of the last message, when someone is. */
	typing?: string;
	unread: number;
	mentioned: boolean;
}

/**
 * The chats the participant reads, one row each with its latest message and what they have not read, from which they
 * open one.
 * @internal
 */
@Component({
	selector: 'ov-chat-list',
	imports: [MatIconModule, TranslatePipe, DatePipe, ChatTypingDotsComponent],
	templateUrl: './chat-list.component.html',
	styleUrls: ['./chat-list.component.scss']
})
export class ChatListComponent {
	private readonly chatService = inject(ChatService);
	private readonly translate = inject(TranslateService);

	/**
	 * @ignore
	 */
	readonly rows = computed<ChatListRow[]>(() => {
		this.translate.translationsLoaded();

		return this.chatService.readableChannels().map((channel) => {
			const state = this.chatService.stateOf(channel)!;
			const last = state
				.messages()
				.filter(({ notice }) => !notice)
				.at(-1);

			const typing = typingNoticeOf(this.chatService.typingNames(channel));

			return {
				channel,
				last,
				typing: typing && this.translate.translate(typing.key, typing.params),
				preview: last ? this.previewOf(last) : this.translate.translate('PANEL.CHAT.EMPTY'),
				unread: state.unreadCount(),
				mentioned: state.hasUnreadMention()
			};
		});
	});

	/**
	 * @ignore
	 */
	open(channel: MeetChatChannel): void {
		this.chatService.showChat(channel);
	}

	private previewOf(message: ChatMessage): string {
		const deletionKey = this.chatService.deletionTextKeyOf(message);

		if (deletionKey) return this.translate.translate(deletionKey);

		const text = this.chatService.summaryOf(message).split('\n')[0];

		if (message.system) return text;

		const name = message.isLocal ? this.translate.translate('PANEL.CHAT.YOU') : message.participantName;

		return `${name}: ${text}`;
	}
}
