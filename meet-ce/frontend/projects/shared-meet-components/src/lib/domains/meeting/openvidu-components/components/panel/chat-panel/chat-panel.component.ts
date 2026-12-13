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
	viewChild,
	viewChildren
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MeetChatMessageReaction, MeetParticipantType, MeetReaction } from '@openvidu-meet/typings';
import { ChatMessage, MAX_CHAT_MESSAGE_LENGTH } from '../../../models/chat.model';
import { SidenavMode } from '../../../models/layout/layout.model';
import { PanelType } from '../../../models/panel.model';
import { REACTION_EMOJI, REACTION_NAME_KEYS } from '../../../models/reaction.model';
import { LinkifyPipe } from '../../../pipes/linkify.pipe';
import { TranslatePipe } from '../../../pipes/translate.pipe';
import { DialogService } from '../../../../../../shared/services/dialog.service';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { ChatService, ReplyQuote } from '../../../services/chat/chat.service';
import { MeetingUiConfigService } from '../../../services/config/meeting-ui-config.service';
import { E2eeService } from '../../../services/e2ee/e2ee.service';
import { PanelService } from '../../../services/panel/panel.service';
import { ParticipantService } from '../../../services/participant/participant.service';
import { ParticipantAvatarComponent } from '../../participant-avatar/participant-avatar.component';
import { ChatMessageActionsComponent } from './chat-message-actions/chat-message-actions.component';

/** Avatar color of a sender who is no longer in the meeting. */
const FORMER_PARTICIPANT_AVATAR_COLOR = '#d5dae0';

const DAY_MS = 86_400_000;

/** A message of the list, under the divider of its meeting when it is the first one of it shown. */
interface ChatRow {
	message: ChatMessage;
	divider?: string;
}

/** How long the original of a reply stays highlighted after its quote is used. */
const HIGHLIGHT_MS = 2_000;

/** How far from the end of the list, in pixels, the participant still counts as reading the newest message. */
const AT_END_TOLERANCE_PX = 4;

/**
 *
 * The **ChatPanelComponent** is an integral part of the {@link PanelComponent} and serves as the interface for displaying the session chat.
 */
@Component({
	selector: 'ov-chat-panel',
	imports: [
		MatButtonModule,
		MatIconModule,
		MatProgressSpinnerModule,
		MatTooltipModule,
		TranslatePipe,
		LinkifyPipe,
		DatePipe,
		ParticipantAvatarComponent,
		ChatMessageActionsComponent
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
	private readonly shownMessages = viewChildren(ChatMessageActionsComponent);
	/**
	 * @ignore
	 */
	readonly message = signal<string>('');
	/**
	 * The message the input is editing, if any.
	 * @ignore
	 */
	readonly editing = signal<ChatMessage | undefined>(undefined);
	/**
	 * The message the input is replying to, if any.
	 * @ignore
	 */
	readonly replyingTo = signal<ChatMessage | undefined>(undefined);
	/**
	 * The original of a reply that is highlighted for a moment.
	 * @ignore
	 */
	readonly highlighted = signal<ChatMessage | undefined>(undefined);
	/**
	 * Whether the keyboard focus is in the input.
	 * @ignore
	 */
	readonly inputFocused = signal(false);
	/** What the input held when an edit began, to put back when it ends. */
	private draft = '';
	/** The input grows with its text, one line at a time, up to its max-height, and scrolls beyond it. */
	private readonly fitInputEffect = effect(() => {
		this.message();
		const input: HTMLTextAreaElement | undefined = this.chatInput()?.nativeElement;

		if (!input) return;

		afterNextRender(
			() => {
				input.style.height = 'auto';
				input.style.height = `${input.scrollHeight}px`;
			},
			{ injector: this.injector }
		);
	});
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
				? {
						message,
						divider: this.meetingDivider(start, days.filter((day) => day === dayOf(start)).length > 1)
					}
				: { message };
		});
	});
	/**
	 * Whether the local participant may send messages (gated by the `chatWrite` permission).
	 */
	readonly canWrite = inject(MeetingUiConfigService).chatInputEnabledSignal;
	/** The messages the participant may edit, oldest first. */
	private readonly editable = computed(() =>
		this.messageList().filter((message) => this.chatService.canEdit(message))
	);
	/**
	 * Whether the up arrow would edit the last message: the focus is in the empty input and there is one to edit.
	 * @ignore
	 */
	readonly offersEditShortcut = computed(
		() => !this.editing() && this.inputFocused() && this.message() === '' && this.editable().length > 0
	);
	/**
	 * @ignore
	 */
	readonly anonymousType = MeetParticipantType.ANONYMOUS;
	/**
	 * @ignore
	 */
	readonly reactionEmoji = REACTION_EMOJI;
	/** The messages that arrived below what the participant is reading, deleted ones included. */
	private readonly arrivedBelow = signal<readonly ChatMessage[]>([]);
	/**
	 * @ignore
	 */
	readonly newMessagesBelow = computed(
		() => this.arrivedBelow().filter((message) => !this.chatService.isDeleted(message)).length
	);
	/**
	 * @ignore
	 */
	readonly focusedMessage = signal<ChatMessage | undefined>(undefined);
	/**
	 * The message Tab reaches: the last one the focus was on, or else the newest.
	 * @ignore
	 */
	readonly tabStop = computed(() => {
		const messages = this.messageList().filter(({ notice }) => !notice);
		const focused = this.focusedMessage();

		return focused && messages.includes(focused) ? focused : messages.at(-1);
	});
	/**
	 * Whether the panel covers the meeting, where a back arrow takes the place of the close button.
	 * @ignore
	 */
	readonly coversMeeting = computed(() => this.panelService.sidenavMode() === SidenavMode.OVER);

	private readonly chatService = inject(ChatService);
	private readonly panelService = inject(PanelService);
	private readonly e2eeService = inject(E2eeService);
	private readonly participantService = inject(ParticipantService);
	private readonly translate = inject(TranslateService);
	private readonly dialogService = inject(DialogService);
	private readonly injector = inject(Injector);
	private lastMessage?: ChatMessage;
	/** The reply whose original is being looked for in earlier history, so as to go to it. */
	private seeking?: ChatMessage;
	private highlightTimer?: ReturnType<typeof setTimeout>;

	/**
	 * @ignore
	 */
	readonly savesChat = this.chatService.savesChat;
	/**
	 * @ignore
	 */
	readonly showsHistory = this.chatService.showsHistory;
	/**
	 * @ignore
	 */
	readonly isEncrypted = (): boolean => this.e2eeService.isEnabled;
	/**
	 * @ignore
	 */
	readonly loadingEarlier = computed(() => this.chatService.loadingHistory() && this.messageList().length > 0);
	/**
	 * @ignore
	 */
	readonly isEmpty = computed(
		() => this.savesChat() && !this.chatService.loadingHistory() && this.messageList().length === 0
	);

	/**
	 * Messages added after the last one shown scroll to the bottom when the participant is reading it or sent
	 * them, and are counted otherwise; ones added before it, like a page of earlier messages, keep the list
	 * where the participant scrolled.
	 */
	private readonly scrollEffect = effect(() => {
		const messages = this.messageList();

		untracked(() => {
			const previous = this.lastMessage;
			this.lastMessage = messages.at(-1);

			if (!this.panelService.isChatPanelOpened()) return;

			if (this.lastMessage === previous) {
				if (!this.continueSeeking()) this.keepScrollPosition();

				return;
			}

			const added = messages.slice(previous ? messages.lastIndexOf(previous) + 1 : 0);

			if (this.isAtEnd() || added.some(({ isLocal }) => isLocal)) {
				this.scrollToBottom();
			} else {
				this.arrivedBelow.update((below) => [...below, ...added.filter(({ notice }) => !notice)]);
			}
		});
	});

	/** An edit ends when its message can no longer be edited, because `chatWrite` or `chatRead` was taken away. */
	private readonly editGuardEffect = effect(() => {
		const target = this.editing();

		if (target && !this.chatService.canEdit(target)) untracked(() => this.endEdit());
	});

	/** A reply ends when its message can no longer be replied to, because it was deleted or `chatWrite` taken away. */
	private readonly replyGuardEffect = effect(() => {
		const target = this.replyingTo();

		if (target && !this.chatService.canReplyTo(target)) untracked(() => this.replyingTo.set(undefined));
	});

	/**
	 * A reaction under the message the participant is reading at the end of the list grows the list down: the
	 * end stays in view, and nothing is counted as new.
	 */
	private readonly reactionsEffect = effect(() => {
		this.chatService.reactions();

		untracked(() => {
			if (!this.seeking && this.isAtEnd()) this.scrollToBottom();
		});
	});

	/**
	 * @ignore
	 */
	ngAfterViewInit() {
		this.scrollToBottom();
		afterNextRender(() => this.chatInput()?.nativeElement.focus({ preventScroll: true }), {
			injector: this.injector
		});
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
	textOf(message: ChatMessage): string {
		return this.chatService.textOf(message);
	}

	/**
	 * @ignore
	 */
	firstLineOf(message: ChatMessage): string {
		return this.textOf(message).split('\n')[0];
	}

	/**
	 * What the quote above a reply shows; `undefined` for a message that replies to nothing.
	 * @ignore
	 */
	quoteOf(message: ChatMessage): ReplyQuote | undefined {
		return this.chatService.replyQuoteOf(message);
	}

	/**
	 * @ignore
	 */
	editedAtOf(message: ChatMessage): number | undefined {
		return this.chatService.editedAtOf(message);
	}

	/**
	 * What a deleted message reads, as a translation key; `undefined` for a message that is not deleted.
	 * @ignore
	 */
	deletionTextKeyOf(message: ChatMessage): string | undefined {
		return this.chatService.deletionTextKeyOf(message);
	}

	/**
	 * Asks before deleting a message, which cannot be undone.
	 * @ignore
	 */
	confirmDelete(message: ChatMessage): void {
		this.dialogService.showDialog({
			title: this.translate.translate('PANEL.CHAT.DELETE_TITLE'),
			message: this.translate.translate('PANEL.CHAT.DELETE_BODY'),
			confirmText: this.translate.translate('PANEL.CHAT.DELETE'),
			cancelText: this.translate.translate('PANEL.CHAT.DELETE_CANCEL'),
			destructive: true,
			confirmCallback: () => void this.chatService.delete(message)
		});
	}

	/**
	 * @ignore
	 */
	reactionsOf(message: ChatMessage): readonly MeetChatMessageReaction[] {
		return this.chatService.reactionsOf(message);
	}

	/**
	 * @ignore
	 */
	hasReacted(message: ChatMessage, reaction: MeetReaction): boolean {
		return this.chatService.hasReacted(message, reaction);
	}

	/**
	 * @ignore
	 */
	toggleReaction(message: ChatMessage, reaction: MeetReaction): void {
		void this.chatService.toggleReaction(message, reaction);
	}

	/**
	 * The names of who reacted, the local participant last as "you".
	 * @ignore
	 */
	reactionNames({ participants }: MeetChatMessageReaction): string {
		const me = this.participantService.getMyIdentity();
		const others = participants
			.filter(({ participantIdentity }) => participantIdentity !== me)
			.map(({ participantName, participantIdentity }) => participantName ?? participantIdentity);
		const names =
			participants.length > others.length
				? [...others, this.translate.translate('PANEL.CHAT.REACTED_YOU')]
				: others;

		return new Intl.ListFormat(this.translate.locale, { type: 'conjunction' }).format(names);
	}

	/**
	 * @ignore
	 */
	reactionLabel({ reaction, participants }: MeetChatMessageReaction): string {
		return this.translate.translate('PANEL.CHAT.REACTION_COUNT', {
			reaction: this.translate.translate(REACTION_NAME_KEYS[reaction]),
			count: participants.length
		});
	}

	/**
	 * @ignore
	 */
	eventKeyPress(event: KeyboardEvent): void {
		// Pressed 'Enter' key
		if (event && event.key === 'Enter') {
			event.preventDefault();
			void this.submit();
		}
	}

	/**
	 * Escape cancels an edit or a reply; the up arrow opens the last message for editing from an empty input, and the
	 * one before it while the edit is unchanged.
	 * @ignore
	 */
	onKeydown(event: KeyboardEvent): void {
		const editing = this.editing();

		if (event.key === 'Escape' && (editing || this.replyingTo())) {
			event.preventDefault();
			event.stopPropagation();

			if (editing) this.endEdit();
			else this.cancelReply();
		} else if (event.key === 'ArrowUp' && (editing ? this.message() === this.textOf(editing) : !this.message())) {
			const editable = this.editable();
			const target = editing ? editable[editable.indexOf(editing) - 1] : editable.at(-1);

			if (target) {
				event.preventDefault();
				this.startEdit(target);
			}
		}
	}

	/**
	 * Puts a message in the input to be edited, setting aside what the input held until the edit ends.
	 * @ignore
	 */
	startEdit(message: ChatMessage): void {
		if (!this.chatService.canEdit(message)) return;

		if (!this.editing()) this.draft = this.message();

		this.replyingTo.set(undefined);
		this.editing.set(message);
		this.message.set(this.textOf(message));
		this.focusInput();
	}

	/**
	 * Ends the edit without changing the message and brings the draft back.
	 * @ignore
	 */
	endEdit(): void {
		this.editing.set(undefined);
		this.message.set(this.draft);
		this.draft = '';
		this.focusInput();
	}

	/**
	 * Quotes a message above the input, which the next message sent replies to; an edit in progress ends.
	 * @ignore
	 */
	startReply(message: ChatMessage): void {
		if (!this.chatService.canReplyTo(message)) return;

		if (this.editing()) this.endEdit();

		this.replyingTo.set(message);
		this.focusInput();
	}

	/**
	 * @ignore
	 */
	cancelReply(): void {
		this.replyingTo.set(undefined);
		this.focusInput();
	}

	/**
	 * Saves the edit or sends the message, whichever the input holds. A blank edit stays open.
	 * @ignore
	 */
	async submit(): Promise<void> {
		const editing = this.editing();

		if (!editing) return this.sendMessage();

		if (!this.canWrite() || !this.message().trim()) return;

		const text = this.message();
		this.endEdit();
		await this.chatService.edit(editing, text);
	}

	/**
	 * @ignore
	 */
	async sendMessage(): Promise<void> {
		if (!this.canWrite()) return;

		if (this.message()) {
			const original = this.replyingTo();

			await this.chatService.sendMessage(
				this.message(),
				original && { messageId: original.messageId!, participantIdentity: original.identity! }
			);
			this.message.set('');
			this.replyingTo.set(undefined);
		}
	}

	/**
	 * @ignore
	 */
	onScroll(): void {
		const chatScroll = this.chatScroll()?.nativeElement;

		if (chatScroll && chatScroll.scrollTop <= chatScroll.clientHeight) {
			void this.chatService.loadEarlier();
		}

		if (this.isAtEnd()) this.arrivedBelow.set([]);
	}

	/**
	 * Scrolls to the original of a reply and highlights it for a moment. An original in history not loaded yet is
	 * looked for by loading earlier pages, until it is shown, there is no page left or the participant scrolls.
	 * @ignore
	 */
	goToOriginal(reply: ChatMessage): void {
		this.seeking = reply;
		this.continueSeeking();
	}

	/**
	 * @ignore
	 */
	stopSeeking(): void {
		this.seeking = undefined;
	}

	/**
	 * @ignore
	 */
	showNewMessages(): void {
		const chatScroll = this.chatScroll()?.nativeElement;

		if (chatScroll) chatScroll.scrollTop = chatScroll.scrollHeight;

		this.arrivedBelow.set([]);
	}

	/** Goes on looking for the original of the reply being sought; true once it scrolled to it. */
	private continueSeeking(): boolean {
		const quote = this.seeking && this.chatService.replyQuoteOf(this.seeking);

		if (quote?.state === 'earlier' && this.chatService.hasEarlierMessages()) {
			void this.chatService.loadEarlier();
			return false;
		}

		if (!quote || !('original' in quote)) {
			this.seeking = undefined;

			return false;
		}

		this.highlight(quote.original);

		return true;
	}

	private highlight(original: ChatMessage): void {
		clearTimeout(this.highlightTimer);
		this.highlighted.set(original);
		this.highlightTimer = setTimeout(() => this.highlighted.set(undefined), HIGHLIGHT_MS);
		afterNextRender(
			() => {
				this.shownMessages()
					.find((shown) => shown.message() === original)
					?.scrollIntoView();
				this.seeking = undefined;
			},
			{ injector: this.injector }
		);
	}

	private focusInput(): void {
		afterNextRender(
			() => {
				const input: HTMLTextAreaElement | undefined = this.chatInput()?.nativeElement;

				input?.focus({ preventScroll: true });
				input?.setSelectionRange(input.value.length, input.value.length);
			},
			{ injector: this.injector }
		);
	}

	private isAtEnd(): boolean {
		const chatScroll = this.chatScroll()?.nativeElement;

		return (
			!chatScroll ||
			chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight <= AT_END_TOLERANCE_PX
		);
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
	 * The day a meeting started, "Today", "Yesterday" or "Meeting of" its date, with the time of day when
	 * another meeting shown started on the same day.
	 */
	private meetingDivider(start: number, withTime: boolean): string {
		const locale = this.translate.locale;
		const now = new Date();
		const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
		const daysAgo = Math.round((startOfDay(now) - startOfDay(new Date(start))) / DAY_MS);
		const day =
			daysAgo === 0
				? this.translate.translate('PANEL.CHAT.TODAY')
				: daysAgo === 1
					? this.translate.translate('PANEL.CHAT.YESTERDAY')
					: this.translate.translate('PANEL.CHAT.MEETING_OF', {
							date: new Intl.DateTimeFormat(locale, {
								day: 'numeric',
								month: 'short',
								...(new Date(start).getFullYear() !== now.getFullYear() && { year: 'numeric' })
							}).format(start)
						});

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
}
