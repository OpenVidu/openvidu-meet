import { A11yModule } from '@angular/cdk/a11y';
import { DatePipe, DOCUMENT } from '@angular/common';
import {
	afterNextRender,
	AfterViewInit,
	Component,
	computed,
	DestroyRef,
	effect,
	ElementRef,
	inject,
	Injector,
	input,
	linkedSignal,
	OnInit,
	signal,
	untracked,
	viewChild,
	viewChildren
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
	MEET_CHAT_MAX_FILES,
	MeetChatChannel,
	MeetChatMessageMention,
	MeetChatMessageReaction,
	MeetParticipantType,
	MeetReaction
} from '@openvidu-meet/typings';
import {
	ChatMessage,
	isOnlyEmoji,
	MAX_CHAT_MESSAGE_LENGTH,
	mentionableReaders,
	normalizeMentions,
	textHoldsMention,
	typingNoticeOf
} from '../../../../models/chat.model';
import { REACTION_EMOJI, REACTION_NAME_KEYS } from '../../../../models/reaction.model';
import { LinkifyPipe } from '../../../../pipes/linkify.pipe';
import { MentionsPipe } from '../../../../pipes/mentions.pipe';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { AssetsService } from '../../../../../../../shared/services/assets.service';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { formatFileSize } from '../../../../../../../shared/utils/format.utils';
import { RoomMemberUiUtils } from '../../../../../../room-members/utils/ui';
import { isDraftFileBusy } from '../../../../services/chat/chat-channel-state';
import { ChatService, ReplyQuote } from '../../../../services/chat/chat.service';
import { E2eeService } from '../../../../services/e2ee/e2ee.service';
import { PanelService } from '../../../../services/panel/panel.service';
import { ParticipantService } from '../../../../services/participant/participant.service';
import { ParticipantModel } from '../../../../models/participant.model';
import { ParticipantAvatarComponent } from '../../../participant-avatar/participant-avatar.component';
import { emojiDataOf, pickerI18nOf, preloadEmojiData } from '../chat-emoji-picker/chat-emoji-data';
import { ChatAttachmentsComponent } from '../chat-attachments/chat-attachments.component';
import { ChatEmojiPickerComponent } from '../chat-emoji-picker/chat-emoji-picker.component';
import { ChatFileComponent } from '../chat-file/chat-file.component';
import { ChatMessageActionsComponent } from '../chat-message-actions/chat-message-actions.component';
import { ChatTypingDotsComponent } from '../chat-typing-dots/chat-typing-dots.component';

/** Avatar color of a sender who is no longer in the meeting. */
const FORMER_PARTICIPANT_AVATAR_COLOR = '#d5dae0';

const DAY_MS = 86_400_000;

/** A message of the list, under the divider of its meeting when it is the first one of it shown. */
interface ChatRow {
	message: ChatMessage;
	divider?: string;
}

/** A participant, or the whole meeting, the `@` list offers to mention. */
interface MentionOption {
	mention: MeetChatMessageMention;
	name: string;
	color?: string;
	/** What tells it from another of the same name: its role, or when it joined. */
	detail?: string;
}

/** What the `@` list is for: where the `@` stands in the text and what follows it up to the caret. */
interface MentionQuery {
	start: number;
	text: string;
}

/** Most entries the `@` list shows. */
const MAX_MENTION_OPTIONS = 8;

/** The text without case or accents, to compare names as they are heard. */
const folded = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

/** Whether the query is the start of the name or of any word of it. */
const startsAWordOf = (name: string, query: string): boolean => ` ${folded(name)}`.includes(` ${folded(query)}`);

const listFormats = new Map<string, Intl.ListFormat>();

/** The formatter that joins names in a language, made once per language. */
const listFormatOf = (locale: string): Intl.ListFormat => {
	let format = listFormats.get(locale);

	if (!format) {
		format = new Intl.ListFormat(locale, { type: 'conjunction' });
		listFormats.set(locale, format);
	}

	return format;
};

/** From how many characters the input shows how many it holds. */
const COUNTER_FROM = 450;

/** How long the original of a reply stays highlighted after its quote is used. */
const HIGHLIGHT_MS = 2_000;

/** How far from the end of the list, in pixels, the participant still counts as reading the newest message. */
const AT_END_TOLERANCE_PX = 4;

/**
 * The conversation of one chat: its messages, the input to write in it and the questions that come with them.
 * @internal
 */
@Component({
	selector: 'ov-chat-conversation',
	imports: [
		A11yModule,
		MatButtonModule,
		MatIconModule,
		MatProgressSpinnerModule,
		MatTooltipModule,
		TranslatePipe,
		LinkifyPipe,
		MentionsPipe,
		DatePipe,
		ParticipantAvatarComponent,
		ChatMessageActionsComponent,
		ChatAttachmentsComponent,
		ChatEmojiPickerComponent,
		ChatFileComponent,
		ChatTypingDotsComponent
	],
	host: {
		'(keydown.escape)': 'closeEmojiPicker($event)',
		'(dragenter)': 'onDragEnter($event)',
		'(dragover)': 'onDragOver($event)',
		'(dragleave)': 'onDragLeave($event)',
		'(drop)': 'onDrop($event)'
	},
	templateUrl: './chat-conversation.component.html',
	styleUrls: ['../../panel.component.scss', './chat-conversation.component.scss']
})
export class ChatConversationComponent implements OnInit, AfterViewInit {
	/** The chat it shows. */
	readonly channel = input.required<MeetChatChannel>();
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
	readonly emojiButton = viewChild('emojiBtn', { read: ElementRef<HTMLElement> });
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
	 * The message the panel asks about deleting, if any.
	 * @ignore
	 */
	readonly pendingDeletion = signal<ChatMessage | undefined>(undefined);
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
	/**
	 * Whether the emoji picker is open.
	 * @ignore
	 */
	readonly emojiPickerOpen = signal(false);
	/**
	 * Whether files are being dragged over the chat to be attached.
	 * @ignore
	 */
	readonly dragging = signal(false);
	/**
	 * Whether the last files attached did not all fit in the message.
	 * @ignore
	 */
	readonly filesLeftOut = signal(false);
	/**
	 * Whether the message could not be sent and its text and files were kept.
	 * @ignore
	 */
	readonly sendFailed = computed(() => this.state().sendFailed());
	/** How many elements the drag over the chat has entered and not left, which tells when it leaves the chat. */
	private dragDepth = 0;
	/** Whether the message with files was being sent when the chat was last drawn. */
	private wasSending = false;
	/** The locales whose emoji data and picker strings were already asked for. */
	private readonly preloadedEmojiLocales = new Set<string>();
	/** How many characters the input held when the picker refused an emoji that did not fit, until the text gets shorter. */
	private readonly refusedAt = linkedSignal<number, number | undefined>({
		source: () => this.message().length,
		computation: (length, previous) =>
			previous?.value !== undefined && length >= previous.value ? previous.value : undefined
	});
	/** What the input held when an edit began, to put back when it ends. */
	private setAside = '';
	/** Where the caret is in the input, which tells whether the participant is mentioning someone. */
	private readonly caret = signal(0);
	/** The participants chosen from the `@` list, by identity: the message mentions those whose `@name` it still holds. */
	private inserted = new Map<string, MeetChatMessageMention>();
	/** What `inserted` held when an edit began, to put back when it ends. */
	private setAsideInserted = new Map<string, MeetChatMessageMention>();
	/** The `@` the participant closed the list of, with what the input held up to the caret, which stays closed while they type on. */
	private readonly dismissed = signal<{ start: number; typed: string } | undefined>(undefined);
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
	 * How many characters the input holds, shown from {@link COUNTER_FROM}.
	 * @ignore
	 */
	readonly charactersUsed = computed(() =>
		this.message().length >= COUNTER_FROM ? this.message().length : undefined
	);
	/**
	 * Whether the input is full, or the picker refused an emoji that did not fit and the text has not got shorter.
	 * @ignore
	 */
	readonly counterAtLimit = computed(
		() => this.message().length >= MAX_CHAT_MESSAGE_LENGTH || this.refusedAt() !== undefined
	);
	private readonly state = computed(() => this.chatService.stateOf(this.channel())!);
	/**
	 * @ignore
	 */
	readonly messageList = computed(() => this.state().messages());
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
	 * Whether the local participant may send messages in the chat: `chatWrite`, and the moderator role in the
	 * moderators chat.
	 */
	readonly canWrite = computed(() => this.chatService.canSendTo(this.channel()));
	/**
	 * Whether the local participant may attach files to the messages of the chat.
	 * @ignore
	 */
	readonly canAttach = computed(() => this.chatService.canAttachTo(this.channel()));
	/**
	 * Whether the message with its files is being sent, while which the input and the files cannot be changed.
	 * @ignore
	 */
	readonly sending = computed(() => this.state().sending());
	/** Whether files may be attached now: the participant may share them and the message is not being sent. */
	private readonly attachableNow = computed(() => this.canAttach() && !this.sending());
	/**
	 * The files attached to the message being written.
	 * @ignore
	 */
	readonly draftFiles = computed(() => this.state().files());
	/**
	 * @ignore
	 */
	readonly maxFiles = MEET_CHAT_MAX_FILES;
	/**
	 * Whether the draft may be sent: none is being sent, no file is uploading and none failed to upload.
	 * @ignore
	 */
	readonly readyToSend = computed(() => this.state().readyToSend());
	/**
	 * What the input says of the files attached: how many have uploaded of those that will go, or how many are.
	 * @ignore
	 */
	readonly filesStatus = computed((): { key: string; params: Record<string, number> } | undefined => {
		const files = this.draftFiles().filter(({ status }) => status === 'uploading' || status === 'uploaded');
		const uploaded = files.filter((file) => file.status === 'uploaded' && !isDraftFileBusy(file)).length;

		if (files.length === 0) return undefined;

		return uploaded < files.length
			? { key: 'PANEL.CHAT.FILES_UPLOADING_COUNT', params: { done: uploaded, total: files.length } }
			: { key: 'PANEL.CHAT.FILES_COUNT', params: { count: files.length } };
	});
	/**
	 * What the input says of the limits of the deployment for the files, once they are known.
	 * @ignore
	 */
	readonly limits = computed(() => {
		const limits = this.chatService.fileLimits();

		return (
			limits && {
				max: MEET_CHAT_MAX_FILES,
				size: formatFileSize(limits.maxSizeBytes, this.translate.locale),
				types: limits.allowedTypes.join(', ')
			}
		);
	});
	/**
	 * Whether it is the moderators chat, which says who reads it and has its own placeholder.
	 * @ignore
	 */
	readonly isModeratorsChat = computed(() => this.channel() === 'moderators');
	/**
	 * What the input asks for: who the message goes to when the participant has more than one chat, a plain message
	 * otherwise.
	 * @ignore
	 */
	readonly placeholderKey = computed(() => {
		if (this.isModeratorsChat()) return 'PANEL.CHAT.PLACEHOLDER_MODERATORS';

		return this.chatService.readableChannels().length > 1
			? 'PANEL.CHAT.PLACEHOLDER_EVERYONE'
			: 'PANEL.CHAT.PLACEHOLDER';
	});
	/**
	 * What says who is typing, cut into the text and the names it holds so the names can be set apart; `undefined` when
	 * nobody is.
	 * @ignore
	 */
	readonly typingNotice = computed(() => {
		this.translate.translationsLoaded();

		const notice = typingNoticeOf(this.chatService.typingNames(this.channel()));

		return (
			notice &&
			this.translate
				.translate(notice.key)
				.split(/\{(\w+)\}/)
				.map((part, index) => (index % 2 ? { text: notice.params?.[part] ?? '', name: true } : { text: part }))
				.filter(({ text }) => text !== '')
		);
	});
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
	/** The `@` before the caret and what follows it, when the participant is typing one. */
	private readonly mentionQuery = computed<MentionQuery | undefined>(() => {
		const caret = this.caret();
		const found = /(?:^|\s)@([^@\n]*)$/.exec(this.message().slice(0, caret));

		return found ? { start: caret - found[1].length - 1, text: found[1] } : undefined;
	});
	/** The participants who can read the chat, but oneself, with what tells equal names apart. */
	private readonly mentionCandidates = computed<MentionOption[]>(() => {
		this.translate.translationsLoaded();

		const readers = mentionableReaders(this.participantService.remoteParticipants(), this.channel());
		const badgeKeyOf = (reader: ParticipantModel) =>
			RoomMemberUiUtils.getParticipantBadgeTooltip(reader.getBadge());

		return readers.map((reader): MentionOption => {
			const name = reader.name!;
			const equal = readers.filter((other) => folded(other.name!) === folded(name));
			const roleTellsApart = new Set(equal.map(badgeKeyOf)).size > 1 && badgeKeyOf(reader) !== '';

			return {
				mention: { type: 'participant', participantIdentity: reader.identity, participantName: name },
				name,
				color: reader.colorProfile,
				...(equal.length > 1 && {
					detail: roleTellsApart ? this.translate.translate(badgeKeyOf(reader)) : this.joinedAtOf(reader)
				})
			};
		});
	});
	/**
	 * What the `@` list offers: the meeting and then the participants, those whose name starts, or has a word that
	 * starts, with what follows the `@`.
	 * @ignore
	 */
	readonly mentionOptions = computed<MentionOption[]>(() => {
		const query = this.mentionQuery();

		if (!query || this.isDismissed(query)) return [];

		const meeting: MentionOption = { mention: { type: 'meeting' }, name: 'meeting' };

		return [meeting, ...this.mentionCandidates()]
			.filter(({ name }) => startsAWordOf(name, query.text))
			.slice(0, MAX_MENTION_OPTIONS);
	});
	/**
	 * The option of the `@` list the arrows are on, always one that exists.
	 * @ignore
	 */
	readonly mentionIndex = linkedSignal<MentionOption[], number>({
		source: this.mentionOptions,
		computation: (options, previous) => Math.max(0, Math.min(previous?.value ?? 0, options.length - 1))
	});
	/**
	 * @ignore
	 */
	readonly anonymousType = MeetParticipantType.ANONYMOUS;
	/**
	 * @ignore
	 */
	readonly reactionEmoji = REACTION_EMOJI;
	/** The messages that arrived below what the participant is reading, deleted ones included, and whether each mentioned them. */
	private readonly arrivedBelow = signal<readonly { message: ChatMessage; mentioned: boolean }[]>([]);
	private readonly standingBelow = computed(() =>
		this.arrivedBelow().filter(({ message }) => !this.chatService.isDeleted(message))
	);
	/**
	 * @ignore
	 */
	readonly newMessagesBelow = computed(() => this.standingBelow().length);
	/**
	 * Whether one of the new messages below mentioned the participant when it arrived.
	 * @ignore
	 */
	readonly mentionedBelow = computed(() => this.standingBelow().some(({ mentioned }) => mentioned));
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
	private readonly chatService = inject(ChatService);
	private readonly panelService = inject(PanelService);
	private readonly e2eeService = inject(E2eeService);
	private readonly participantService = inject(ParticipantService);
	private readonly translate = inject(TranslateService);
	private readonly assets = inject(AssetsService);
	private readonly document = inject(DOCUMENT);

	/**
	 * Whether the panel covers the meeting, where the send hint is left out.
	 * @ignore
	 */
	readonly coversMeeting = this.panelService.coversMeeting;
	private readonly injector = inject(Injector);
	private readonly destroyRef = inject(DestroyRef);
	/** The avatar color of each participant in the meeting, by identity. */
	private readonly avatarColors = computed(
		() =>
			new Map<string | undefined, string | undefined>(
				this.participantService
					.remoteParticipants()
					.map(({ identity, colorProfile }) => [identity, colorProfile])
			)
	);
	/** Whether each message shown is only emoji, for the text it had when last asked. */
	private readonly onlyEmoji = new WeakMap<ChatMessage, { text: string; value: boolean }>();
	private lastMessage?: ChatMessage;
	/** The reply whose original is being looked for in earlier history, so as to go to it. */
	private seeking?: ChatMessage;
	private highlightTimer?: ReturnType<typeof setTimeout>;

	/**
	 * @ignore
	 */
	readonly savesChat = this.chatService.savesChat;
	/**
	 * Whether the room has files on, which the notice of a chat that is not saved says.
	 * @ignore
	 */
	readonly filesEnabled = this.chatService.filesEnabled;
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
	readonly loadingEarlier = computed(() => this.state().loading() && this.messageList().length > 0);
	/**
	 * @ignore
	 */
	readonly isEmpty = computed(
		() =>
			(this.savesChat() || this.isModeratorsChat()) && !this.state().loading() && this.messageList().length === 0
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
				this.arrivedBelow.update((below) => [
					...below,
					...added
						.filter(({ notice }) => !notice)
						.map((message) => ({ message, mentioned: this.chatService.mentionsMe(message) }))
				]);
			}
		});
	});

	/** The `@` list and the emoji picker are never open together, and the picker goes when writing is taken away. */
	private readonly closePickerEffect = effect(() => {
		if (this.mentionOptions().length > 0 || !this.canWrite()) untracked(() => this.emojiPickerOpen.set(false));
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

	/** The question about deleting ends when its message can no longer be deleted, because someone else deleted it first or `chatWrite` was taken away. */
	private readonly deleteGuardEffect = effect(() => {
		const target = this.pendingDeletion();

		if (target && !this.chatService.canDelete(target)) untracked(() => this.pendingDeletion.set(undefined));
	});

	/**
	 * When a message with files stops being sent, the input shows what the draft holds: the text is gone if the message
	 * went, whichever panel sent it, and it gets the focus back.
	 */
	private readonly sendEndedEffect = effect(() => {
		const sending = this.sending();

		untracked(() => {
			if (this.wasSending && !sending) {
				this.restoreDraft();
				this.focusInput();
			}

			this.wasSending = sending;
		});
	});

	/**
	 * A reaction under the message the participant is reading at the end of the list grows the list down: the
	 * end stays in view, and nothing is counted as new.
	 */
	private readonly reactionsEffect = effect(() => {
		this.state().reactions();

		untracked(() => {
			if (!this.seeking && this.isAtEnd()) this.scrollToBottom();
		});
	});

	constructor() {
		this.destroyRef.onDestroy(() => {
			this.keepDraft();
			this.chatService.stopTyping(this.channel());
		});
	}

	/**
	 * @ignore
	 */
	ngOnInit() {
		this.restoreDraft();
	}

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
		return this.avatarColors().get(identity) ?? FORMER_PARTICIPANT_AVATAR_COLOR;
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
	mentionsOf(message: ChatMessage): readonly MeetChatMessageMention[] | undefined {
		return this.chatService.mentionsOf(message);
	}

	/**
	 * Whether the message mentions the local participant, which highlights it.
	 * @ignore
	 */
	mentionsMe(message: ChatMessage): boolean {
		return this.chatService.mentionsMe(message);
	}

	/**
	 * What stands for the message where its text does: its text, or its files when it has none.
	 * @ignore
	 */
	summaryOf(message: ChatMessage): string {
		return this.chatService.summaryOf(message);
	}

	/**
	 * @ignore
	 */
	firstLineOf(message: ChatMessage): string {
		return this.summaryOf(message).split('\n')[0];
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
	 * Asks, inside the panel, before deleting a message, which cannot be undone.
	 * @ignore
	 */
	askToDelete(message: ChatMessage): void {
		this.pendingDeletion.set(message);
	}

	/**
	 * @ignore
	 */
	deleteConfirmed(): void {
		const message = this.pendingDeletion();

		this.pendingDeletion.set(undefined);

		if (message) void this.chatService.delete(message);

		this.focusInput();
	}

	/**
	 * Closes the question without deleting; Escape closes only the question, not the panel.
	 * @ignore
	 */
	cancelDeletion(event?: Event): void {
		event?.stopPropagation();
		this.pendingDeletion.set(undefined);
		this.focusInput();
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

		return listFormatOf(this.translate.locale).format(names);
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
	 * Whether the message is only emoji, which show at double size.
	 * @ignore
	 */
	hasOnlyEmoji(message: ChatMessage): boolean {
		const text = this.textOf(message);
		const known = this.onlyEmoji.get(message);

		if (known?.text === text) return known.value;

		const value = isOnlyEmoji(text);

		this.onlyEmoji.set(message, { text, value });

		return value;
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
	 * The arrows choose from the `@` list, Enter or Tab insert the one chosen and Escape closes it.
	 * @returns Whether the key was for the list
	 */
	private navigateMentions(event: KeyboardEvent): boolean {
		const options = this.mentionOptions();

		if (options.length === 0) return false;

		const keys: Record<string, () => void> = {
			ArrowDown: () => this.mentionIndex.set((this.mentionIndex() + 1) % options.length),
			ArrowUp: () => this.mentionIndex.set((this.mentionIndex() + options.length - 1) % options.length),
			Enter: () => this.insertMention(options[this.mentionIndex()]),
			Tab: () => this.insertMention(options[this.mentionIndex()]),
			Escape: () => this.closeMentions()
		};

		if (!(event.key in keys)) return false;

		event.preventDefault();
		event.stopPropagation();
		keys[event.key]();

		return true;
	}

	/**
	 * Escape cancels an edit or a reply, unless the emoji picker is open, which closes first; the up arrow opens the
	 * last message for editing from an empty input, and the one before it while the edit is unchanged.
	 * @ignore
	 */
	onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape' && this.emojiPickerOpen()) return;

		if (this.navigateMentions(event)) return;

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
		if (this.sending() || !this.chatService.canEdit(message)) return;

		this.chatService.stopTyping(this.channel());

		if (!this.editing()) {
			this.setAside = this.message();
			this.setAsideInserted = this.inserted;
		}

		this.replyingTo.set(undefined);
		this.editing.set(message);
		this.setMessage(this.textOf(message));
		this.inserted = new Map(
			(this.mentionsOf(message) ?? []).flatMap((mention) =>
				mention.type === 'participant' ? [[mention.participantIdentity, mention] as const] : []
			)
		);
		this.focusInput();
	}

	/**
	 * Ends the edit without changing the message and brings the draft back.
	 * @ignore
	 */
	endEdit(): void {
		this.editing.set(undefined);
		this.setMessage(this.setAside);
		this.inserted = this.setAsideInserted;
		this.setAside = '';
		this.setAsideInserted = new Map();
		this.focusInput();
	}

	/**
	 * Quotes a message above the input, which the next message sent replies to; an edit in progress ends.
	 * @ignore
	 */
	startReply(message: ChatMessage): void {
		if (this.sending() || !this.chatService.canReplyTo(message)) return;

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
		const mentions = this.mentionsIn(text);
		this.emojiPickerOpen.set(false);
		this.endEdit();
		await this.chatService.edit(editing, text, mentions);
	}

	/**
	 * Sends the text and the files the input holds, none while a file uploads or has failed. A message that could not be
	 * sent stays in the input.
	 * @ignore
	 */
	async sendMessage(): Promise<void> {
		if (!this.canWrite() || !this.readyToSend()) return;

		if (this.message() || this.draftFiles().length > 0) {
			const original = this.replyingTo();

			this.emojiPickerOpen.set(false);
			this.keepDraft();

			try {
				await this.chatService.sendDraft(
					this.message(),
					original && { messageId: original.messageId!, participantIdentity: original.identity! },
					this.mentionsIn(this.message()),
					this.channel()
				);
			} catch {
				return;
			}

			this.filesLeftOut.set(false);
			this.setMessage('');
			this.reportTyping();
			this.inserted = new Map();
			this.replyingTo.set(undefined);
		}
	}

	/**
	 * Attaches files to the message being written.
	 * @ignore
	 */
	async attachFiles(files: readonly File[]): Promise<void> {
		this.state().setSendFailed(false);
		this.filesLeftOut.set(await this.chatService.attachFiles(this.channel(), files));
	}

	/**
	 * Attaches the files the participant chose with the file picker, which can then choose the same ones again.
	 * @ignore
	 */
	onFilesPicked(input: HTMLInputElement): void {
		const files = [...(input.files ?? [])];

		input.value = '';
		void this.attachFiles(files);
	}

	/**
	 * Files pasted into the input are attached when the participant may share them and the clipboard holds no text, as
	 * the spreadsheets and documents put an image beside the text they copy.
	 * @ignore
	 */
	onPaste(event: ClipboardEvent): void {
		const files = [...(event.clipboardData?.files ?? [])];
		const types = event.clipboardData?.types ?? [];

		if (files.length > 0 && !types.includes('text/plain') && this.attachableNow()) {
			event.preventDefault();
			void this.attachFiles(files);
		}
	}

	/**
	 * @ignore
	 */
	retryFile(id: string): void {
		this.chatService.retryFile(this.channel(), id);
	}

	/**
	 * @ignore
	 */
	removeFile(id: string): void {
		this.filesLeftOut.set(false);
		this.state().setSendFailed(false);
		this.chatService.removeFile(this.channel(), id);
	}

	/**
	 * @ignore
	 */
	onDragEnter(event: DragEvent): void {
		if (!this.isDraggingFiles(event)) return;

		event.preventDefault();
		this.dragDepth++;
		this.dragging.set(this.attachableNow());
	}

	/**
	 * @ignore
	 */
	onDragOver(event: DragEvent): void {
		if (!this.isDraggingFiles(event)) return;

		event.preventDefault();
		event.dataTransfer!.dropEffect = this.attachableNow() ? 'copy' : 'none';
	}

	/**
	 * @ignore
	 */
	onDragLeave(event: DragEvent): void {
		if (!this.isDraggingFiles(event)) return;

		this.dragDepth = Math.max(0, this.dragDepth - 1);

		if (this.dragDepth === 0) this.dragging.set(false);
	}

	/**
	 * Dropped files are attached when the participant may share them; either way the browser does not open them.
	 * @ignore
	 */
	onDrop(event: DragEvent): void {
		if (!this.isDraggingFiles(event)) return;

		event.preventDefault();
		this.dragDepth = 0;
		this.dragging.set(false);

		if (this.attachableNow()) void this.attachFiles([...event.dataTransfer!.files]);
	}

	private isDraggingFiles(event: DragEvent): boolean {
		return event.dataTransfer?.types.includes('Files') === true;
	}

	/**
	 * Opens the emoji picker, asking at its first opening in a language for its emoji data and its strings at once, or
	 * closes it.
	 * @ignore
	 */
	toggleEmojiPicker(): void {
		if (!this.emojiPickerOpen()) {
			const { locale, url } = emojiDataOf(this.translate.selectedLanguageOption().lang, this.assets);

			this.closeMentions();

			if (!this.preloadedEmojiLocales.has(locale)) {
				this.preloadedEmojiLocales.add(locale);
				void pickerI18nOf(locale).catch(() => undefined);
				void preloadEmojiData(locale, url, this.document);
			}
		}

		this.emojiPickerOpen.update((open) => !open);
	}

	/**
	 * Escape closes the emoji picker, wherever in the panel the focus is, without closing the panel or ending an edit
	 * or a reply.
	 * @ignore
	 */
	closeEmojiPicker(event: Event): void {
		if (!this.emojiPickerOpen()) return;

		event.stopPropagation();
		this.emojiPickerOpen.set(false);
		this.chatInput()?.nativeElement.focus({ preventScroll: true });
	}

	/**
	 * Puts a picked emoji over the selection of the input, where the caret is, when it fits whole, and gives the focus
	 * back to the input with the caret after it. One that does not fit turns the counter red.
	 * @ignore
	 */
	insertEmoji(emoji: string): void {
		const input: HTMLTextAreaElement | undefined = this.chatInput()?.nativeElement;

		if (!input) return;

		const { value, selectionStart, selectionEnd } = input;

		if (value.length - (selectionEnd - selectionStart) + emoji.length > MAX_CHAT_MESSAGE_LENGTH) {
			this.refusedAt.set(value.length);
			return;
		}

		input.setRangeText(emoji, selectionStart, selectionEnd, 'end');
		input.focus({ preventScroll: true });
		this.onInput(input);
	}

	/**
	 * Keeps what the input holds and where its caret is, which decides whether the `@` list is open.
	 * @ignore
	 */
	onInput(input: HTMLTextAreaElement): void {
		this.state().setSendFailed(false);
		this.message.set(input.value);
		this.reportTyping();
		this.syncCaret(input);
		this.mentionIndex.set(0);

		if (!this.mentionQuery()) this.dismissed.set(undefined);
	}

	/**
	 * @ignore
	 */
	syncCaret(input: HTMLTextAreaElement): void {
		this.caret.set(input.selectionStart);
	}

	/**
	 * Puts the `@` and the name of the option where the participant was typing the `@`, and remembers the mention.
	 * @ignore
	 */
	insertMention({ mention, name }: MentionOption): void {
		const query = this.mentionQuery();
		const text = this.message();

		if (!query) return;

		const mentioned = `@${name} `;
		const caret = query.start + mentioned.length;
		const inserted = text.slice(0, query.start) + mentioned + text.slice(this.caret());

		if (inserted.length > MAX_CHAT_MESSAGE_LENGTH) return;

		if (mention.type === 'participant') this.inserted.set(mention.participantIdentity, mention);

		this.dismissed.set({ start: query.start, typed: inserted.slice(0, caret) });
		this.message.set(inserted);
		this.reportTyping();
		this.caret.set(caret);
		this.focusInput(caret);
	}

	/**
	 * Closes the `@` list, which stays closed until the participant types another `@`.
	 * @ignore
	 */
	closeMentions(): void {
		const query = this.mentionQuery();

		if (query) this.dismissed.set({ start: query.start, typed: this.message().slice(0, this.caret()) });
	}

	private isDismissed(query: MentionQuery): boolean {
		const dismissed = this.dismissed();

		return (
			dismissed !== undefined &&
			dismissed.start === query.start &&
			this.message().slice(0, this.caret()).startsWith(dismissed.typed)
		);
	}

	/**
	 * @ignore
	 */
	onScroll(): void {
		const chatScroll = this.chatScroll()?.nativeElement;

		if (chatScroll && chatScroll.scrollTop <= chatScroll.clientHeight) {
			void this.chatService.loadEarlier(this.state());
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

		if (quote?.state === 'earlier' && this.state().hasEarlierMessages()) {
			void this.chatService.loadEarlier(this.state());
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

	/** Tells the readers of the chat what the input holds, unless it holds the text of an edit, which nobody is told about. */
	private reportTyping(): void {
		if (!this.editing()) this.chatService.typed(this.channel(), this.message());
	}

	/** Takes the unsent text of the input back from the chat's state, where it waited since the panel was last closed. */
	private restoreDraft(): void {
		const { draft, draftMentions } = this.state();

		this.setMessage(draft);
		this.inserted = new Map(draftMentions);
	}

	/** Leaves the unsent text in the chat's state, which keeps it while the participant reads the chat; an edit leaves the text it set aside. */
	private keepDraft(): void {
		const state = this.chatService.stateOf(this.channel());

		if (!state) return;

		state.draft = this.editing() ? this.setAside : this.message();
		state.draftMentions = new Map(this.editing() ? this.setAsideInserted : this.inserted);
	}

	/** The text of the input, with the caret at its end. */
	private setMessage(text: string): void {
		this.message.set(text);
		this.caret.set(text.length);
	}

	/** Gives the input the focus, with the caret where it is told or at the end. */
	private focusInput(caret?: number): void {
		afterNextRender(
			() => {
				const input: HTMLTextAreaElement | undefined = this.chatInput()?.nativeElement;
				const position = caret ?? input?.value.length ?? 0;

				input?.focus({ preventScroll: true });
				input?.setSelectionRange(position, position);
				this.caret.set(position);
			},
			{ injector: this.injector }
		);
	}

	/** Who the text mentions: the whole meeting when it holds `@meeting`, and each inserted participant it holds the `@name` of. */
	private mentionsIn(text: string): MeetChatMessageMention[] {
		const meeting: MeetChatMessageMention[] = textHoldsMention(text, { type: 'meeting' })
			? [{ type: 'meeting' }]
			: [];

		return normalizeMentions([
			...meeting,
			...[...this.inserted.values()].filter((mention) => textHoldsMention(text, mention))
		]);
	}

	/** The time of day the participant joined at, as the `@` list tells equal names apart. */
	private joinedAtOf(participant: ParticipantModel): string | undefined {
		const joinedAt = participant.joinedAt;

		return (
			joinedAt &&
			this.translate.translate('PANEL.CHAT.MENTION_JOINED_AT', {
				time: new Intl.DateTimeFormat(this.translate.locale, {
					hour: '2-digit',
					minute: '2-digit',
					hourCycle: 'h23'
				}).format(joinedAt)
			})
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

				if (chatScroll.scrollHeight <= chatScroll.clientHeight) void this.chatService.loadEarlier(this.state());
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
}
