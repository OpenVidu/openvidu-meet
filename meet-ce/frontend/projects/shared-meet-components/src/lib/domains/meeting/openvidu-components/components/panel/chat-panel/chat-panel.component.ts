import { DatePipe } from '@angular/common';
import {
	afterNextRender,
	AfterViewInit,
	Component,
	computed,
	effect,
	ElementRef,
	inject,
	Injector,
	signal,
	untracked,
	viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ChatMessage, MAX_CHAT_MESSAGE_LENGTH } from '../../../models/chat.model';
import { PanelType } from '../../../models/panel.model';
import { LinkifyPipe } from '../../../pipes/linkify.pipe';
import { TranslatePipe } from '../../../pipes/translate.pipe';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { ChatService } from '../../../services/chat/chat.service';
import { MeetingUiConfigService } from '../../../services/config/meeting-ui-config.service';
import { E2eeService } from '../../../services/e2ee/e2ee.service';
import { PanelService } from '../../../services/panel/panel.service';
import { ParticipantService } from '../../../services/participant/participant.service';
import { ParticipantAvatarComponent } from '../../participant-avatar/participant-avatar.component';

/** Avatar color of a sender who is no longer in the meeting. */
const FORMER_PARTICIPANT_AVATAR_COLOR = '#d5dae0';

const DAY_MS = 86_400_000;

/** A message of the list, under the chip of its meeting when it is the first one of it shown. */
interface ChatRow {
	message: ChatMessage;
	chip?: string;
}

/** How close to the top of the list, in pixels, the participant must scroll to ask for earlier messages. */
const EARLIER_MESSAGES_SCROLL_THRESHOLD_PX = 24;

/**
 *
 * The **ChatPanelComponent** is an integral part of the {@link PanelComponent} and serves as the interface for displaying the session chat.
 */
@Component({
	selector: 'ov-chat-panel',
	imports: [
		FormsModule,
		MatButtonModule,
		MatIconModule,
		MatTooltipModule,
		TranslatePipe,
		LinkifyPipe,
		DatePipe,
		ParticipantAvatarComponent
	],
	templateUrl: './chat-panel.component.html',
	styleUrls: ['../panel.component.scss', './chat-panel.component.scss']
})
export class ChatPanelComponent implements AfterViewInit {
	/**
	 * @ignore
	 */
	readonly chatScroll = viewChild<ElementRef>('chatScroll');
	/**
	 * @ignore
	 */
	readonly chatInput = viewChild<ElementRef>('chatInput');
	/**
	 * @ignore
	 */
	readonly message = signal<string>('');
	/**
	 * @ignore
	 */
	readonly maxMessageLength = MAX_CHAT_MESSAGE_LENGTH;
	/**
	 * @ignore
	 */
	readonly messageList = computed(() => this.chatService.chatMessages());
	/**
	 * @ignore
	 */
	readonly rows = computed<ChatRow[]>(() => {
		this.translate.translationsLoaded();

		const messages = this.messageList();

		if (!messages.some(({ meeting }) => meeting)) return messages.map((message) => ({ message }));

		const starts = new Map<string | undefined, number | undefined>(
			messages.map(({ meeting }) => [meeting?.id, meeting?.startDate ?? this.chatService.meetingStartDate()])
		);
		const dayOf = (start: number) => new Date(start).toDateString();
		const days = [...starts.values()].filter((start) => start !== undefined).map(dayOf);

		return messages.map((message, index) => {
			const meetingId = message.meeting?.id;
			const start = starts.get(meetingId);
			const firstOfMeeting = index === 0 || messages[index - 1].meeting?.id !== meetingId;

			return firstOfMeeting && start !== undefined
				? { message, chip: this.meetingChip(start, days.filter((day) => day === dayOf(start)).length > 1) }
				: { message };
		});
	});
	/**
	 * Whether the local participant may send messages (gated by the `chatWrite` permission).
	 */
	readonly canWrite = inject(MeetingUiConfigService).chatInputEnabledSignal;

	private readonly chatService = inject(ChatService);
	private readonly panelService = inject(PanelService);
	private readonly e2eeService = inject(E2eeService);
	private readonly participantService = inject(ParticipantService);
	private readonly translate = inject(TranslateService);
	private readonly injector = inject(Injector);
	private lastMessage?: ChatMessage;

	/**
	 * @ignore
	 */
	readonly savesChat = this.chatService.savesChat;
	/**
	 * @ignore
	 */
	readonly isEncrypted = (): boolean => this.e2eeService.isEnabled;

	/**
	 * A message added after the last one shown scrolls to the bottom; one added before it, like a page of
	 * earlier messages, keeps the list where the participant scrolled.
	 */
	private readonly scrollEffect = effect(() => {
		const lastMessage = this.messageList().at(-1);

		untracked(() => {
			const appended = lastMessage !== this.lastMessage;
			this.lastMessage = lastMessage;

			if (!this.panelService.isChatPanelOpened()) return;

			if (appended) {
				this.scrollToBottom();
			} else {
				this.keepScrollPosition();
			}
		});
	});

	/**
	 * @ignore
	 */
	ngAfterViewInit() {
		this.scrollToBottom();
		afterNextRender(() => this.chatInput()?.nativeElement.focus(), { injector: this.injector });
	}

	/**
	 * @ignore
	 */
	avatarColor({ identity }: ChatMessage): string {
		const sender = this.participantService
			.remoteParticipants()
			.find((participant) => participant.identity === identity);

		return sender?.colorProfile ?? FORMER_PARTICIPANT_AVATAR_COLOR;
	}

	/**
	 * @ignore
	 */
	eventKeyPress(event: KeyboardEvent): void {
		// Pressed 'Enter' key
		if (event && event.key === 'Enter') {
			event.preventDefault();
			this.sendMessage();
		}
	}

	/**
	 * @ignore
	 */
	async sendMessage(): Promise<void> {
		if (!this.canWrite()) return;

		if (this.message()) {
			await this.chatService.sendMessage(this.message());
			this.message.set('');
		}
	}

	/**
	 * @ignore
	 */
	onScroll(): void {
		const chatScroll = this.chatScroll()?.nativeElement;

		if (chatScroll && chatScroll.scrollTop <= EARLIER_MESSAGES_SCROLL_THRESHOLD_PX) {
			void this.chatService.loadEarlier();
		}
	}

	private scrollToBottom(): void {
		const chatScroll = this.chatScroll()?.nativeElement;

		if (!chatScroll) return;

		afterNextRender(() => (chatScroll.scrollTop = chatScroll.scrollHeight), { injector: this.injector });
	}

	/**
	 * Keeps the distance to the bottom of the list through the render that follows, which moves the
	 * messages the participant was reading down when earlier ones are added above them, and asks for
	 * earlier messages while the list is too short to scroll.
	 */
	private keepScrollPosition(): void {
		const chatScroll = this.chatScroll()?.nativeElement;

		if (!chatScroll) return;

		const distanceFromBottom = chatScroll.scrollHeight - chatScroll.scrollTop;

		afterNextRender(
			() => {
				chatScroll.scrollTop = chatScroll.scrollHeight - distanceFromBottom;

				if (chatScroll.scrollHeight <= chatScroll.clientHeight) void this.chatService.loadEarlier();
			},
			{ injector: this.injector }
		);
	}

	/**
	 * The day a meeting started, "Today", "Yesterday" or its date, with the time of day when another
	 * meeting shown started on the same day.
	 */
	private meetingChip(start: number, withTime: boolean): string {
		const locale = this.translate.locale;
		const now = new Date();
		const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
		const daysAgo = Math.round((startOfDay(now) - startOfDay(new Date(start))) / DAY_MS);
		const day =
			daysAgo === 0
				? this.translate.translate('PANEL.CHAT.TODAY')
				: daysAgo === 1
					? this.translate.translate('PANEL.CHAT.YESTERDAY')
					: new Intl.DateTimeFormat(locale, {
							day: 'numeric',
							month: 'short',
							...(new Date(start).getFullYear() !== now.getFullYear() && { year: 'numeric' })
						}).format(start);

		if (!withTime) return day;

		const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

		return `${day} \u00b7 ${time.format(start)}`;
	}

	/**
	 * @ignore
	 */
	close() {
		this.panelService.togglePanel(PanelType.CHAT);
	}

	/**
	 * @ignore
	 */
	hasEncryptionKeyMismatch = computed(() => {
		if (!this.e2eeService.isEnabled) {
			return false;
		}

		return this.participantService.hasRemoteEncryptionErrorsSignal();
	});
}
