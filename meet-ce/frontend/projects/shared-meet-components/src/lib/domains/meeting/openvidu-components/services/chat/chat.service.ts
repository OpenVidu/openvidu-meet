import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject } from 'rxjs';
import {
	chatAccessOf,
	chatMessageIdOf,
	isChatMessageIdOf,
	MEET_CHAT_CHANNELS,
	MEET_CHAT_MAX_FILES,
	MEET_CHAT_SAVE_CREDENTIAL,
	MeetChatChannel,
	MeetChatFile,
	MeetChatHistory,
	MeetChatMessage,
	MeetChatMessageMention,
	MeetChatMessageSender,
	MeetChatMessageReaction,
	MeetChatMessageReactionParticipant,
	MeetChatMessageReplyTo,
	MeetChatReactionChange,
	MeetChatSystemFileDeletePayload,
	MeetChatSaveMessageType,
	fileExtensionOf,
	FILE_HEAD_BYTES,
	headMatchesExtension,
	MeetChatStreamAttribute,
	MeetFileLimits,
	MeetReaction,
	MeetRoomMemberRole,
	normalizeFileName,
	participantRoleOf
} from '@openvidu-meet/typings';
import {
	ChatMessage,
	ChatSender,
	filesSummaryOf,
	hasChatFilePreview,
	isChatTextValid,
	mentionsFrom,
	normalizeChatText,
	sameMentions,
	withReaction
} from '../../models/chat.model';
import { ChatTopicKind, chatTopicOf } from '../../models/data-topic.model';
import { PanelType } from '../../models/panel.model';
import {
	parseMeetingChatHistory,
	parseMeetingFilesEnabled,
	parseMeetingSavesChat,
	parseMeetingStartDate
} from '../../../utils/room-metadata.utils';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { PanelService } from '../panel/panel.service';
import { DifferentKeyParticipant, ParticipantService } from '../participant/participant.service';
import { HTTP_HEADERS } from '../../../../../shared/constants/http-headers.constants';
import { AssetsService } from '../../../../../shared/services/assets.service';
import { TranslateService } from '../../../../../shared/services/i18n/translate.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { NotificationService } from '../../../../../shared/services/notification.service';
import type { ILogger } from '../../../../../shared/models/logger.model';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { ChatSaveWebSocketService } from '../../../services/websocket.service';
import {
	ChatChannelState,
	DraftFile,
	DraftFilePreview,
	DraftFileReason,
	FileRefusedError,
	keyOf,
	MessageDeletion,
	messageKey
} from './chat-channel-state';
import { ChatFilePreviewService } from './chat-file-preview.service';
import { ChatFilesService } from './chat-files.service';
import { ChatHistoryService, HISTORY_PAGE_SIZE } from './chat-history.service';
import { ChatNotices } from './chat-notices';
import { ChatTyping } from './chat-typing';
import { ChatSaveQueue, RESEND_AFTER_MS } from './chat-save-queue';
import {
	attributesOf,
	channelOf,
	dateOf,
	filesOfAttributes,
	isDeleteChange,
	isEdit,
	isEditChange,
	isReaction,
	isReactionChange,
	isTypingChange,
	mentionsOfAttributes,
	participantInfo,
	PendingChange,
	PendingEdit,
	PendingReaction,
	reactionParticipant,
	replyToOf,
	streamHeaderBytes,
	streamOfChange,
	typingBody,
	Unconfirmed,
	UnconfirmedMessage,
	withChannel
} from './chat-wire';

/** Failed attempts in a row to open the saving connection after which the console says where it could not connect. */
const SAVE_ATTEMPTS_BEFORE_WARNING = 3;
/** How far above its estimate of the server's time a browser leaves a date unchanged: the estimate lags by a request's latency. */
const DATE_TOLERANCE_MS = 5_000;
/** How long leaving the meeting, or ending it, waits for the participant's messages still being saved. */
export const LEAVE_SETTLE_MS = 5_000;

/** The bytes the header of a text stream holds, shared by the attributes of a message and the identity of each reader. */
const MAX_STREAM_HEADER_BYTES = 15_000;
/** How long the preview of a file may take to be made once the file uploaded, and then to upload, after which it is given up. */
const PREVIEW_WAIT_MS = 10_000;
/** The newest unconfirmed messages a participant who starts reading the chat gets from their sender. */
export const MAX_FORWARDED_CHAT_MESSAGES = HISTORY_PAGE_SIZE;

/** The message after a deletion that was applied and emitted, with when and by whom. */
export interface ChatMessageDeleted {
	message: ChatMessage;
	deletion: MessageDeletion;
}

/**
 * The message after an edit, the deletion of one of its files or a reaction change that was applied and emitted, with
 * what the browser shows of it.
 */
export interface ChatMessageChanged {
	message: ChatMessage;
	text: string;
	files?: MeetChatFile[];
	mentions?: readonly MeetChatMessageMention[];
	editedAt?: number;
	reactions: readonly MeetChatMessageReaction[];
}

/**
 * What the quote above a reply shows, resolved against the messages the chat shows: the original, deleted or not,
 * the name of its sender while it is in history not loaded yet, or nothing when it cannot be shown.
 */
export type ReplyQuote =
	| { state: 'shown' | 'deleted'; original: ChatMessage }
	| { state: 'earlier'; name?: string }
	| { state: 'unavailable' };

/**
 * @internal
 */
@Service()
export class ChatService {
	private readonly participantService = inject(ParticipantService);
	private readonly panelService = inject(PanelService);
	private readonly uiConfig = inject(MeetingUiConfigService);
	private readonly meetingLiveKit = inject(MeetingLiveKitService);
	private readonly meetingContext = inject(MeetingContextService);
	private readonly history = inject(ChatHistoryService);
	private readonly saveSocket = inject(ChatSaveWebSocketService);
	private readonly roomMemberContext = inject(RoomMemberContextService);
	private readonly chatFiles = inject(ChatFilesService);
	private readonly filePreviews = inject(ChatFilePreviewService);
	private readonly translate = inject(TranslateService);
	private readonly queue = new ChatSaveQueue(this.saveSocket);
	private settling?: Promise<void>;
	private readonly notices = new ChatNotices(
		inject(NotificationService),
		inject(AssetsService),
		this.participantService,
		{
			open: (channel) => this.showChat(channel),
			reply: (message, text) => void this.replyFromMentionNotice(message, text).catch(() => undefined),
			typing: (channel, text) => this.typed(channel, text)
		}
	);
	private log: ILogger = inject(LoggerService).get('ChatService');
	private readonly typing = new ChatTyping((channel, typing) => void this.sendTyping(channel, typing));

	private readonly all = new ChatChannelState('all');
	/** The chats the participant reads: the chat with everyone always, the others while the token gives their role. */
	private readonly states = signal<ReadonlyMap<MeetChatChannel, ChatChannelState>>(new Map([['all', this.all]]));
	/** Whether the participant reads each chat: the chat button is on and, for the others, the token gives their role. */
	private readonly readsChannel = new Map(
		MEET_CHAT_CHANNELS.map((channel) => [
			channel,
			computed(
				() => this.uiConfig.chatPanelButtonSignal() && (channel === 'all' || this.tokenAccessIn(channel).read)
			)
		])
	);
	/** The chats the participant reads, in the order the list shows them. */
	readonly readableChannels = computed(() => MEET_CHAT_CHANNELS.filter((channel) => this.reads(channel)));
	/** The chat the participant opened from the list, which closing the panel forgets. */
	private readonly chosen = signal<MeetChatChannel | undefined>(undefined);
	/** The only chat the participant read the last time their access was looked at, if they read just one. */
	private soleChat?: MeetChatChannel;
	/** The chat on screen when the panel is open: the only one they read, or the one they chose; `undefined` for the list. */
	readonly activeChannel = computed(() => {
		const readable = this.readableChannels();
		const chosen = this.chosen();

		if (readable.length === 1) return readable[0];

		return chosen && readable.includes(chosen) ? chosen : undefined;
	});

	/**
	 * Whether the participant may send a message: the chat is readable and its input enabled, which
	 * `chatRead` and `chatWrite` turn on.
	 */
	readonly canSend = computed(() => this.uiConfig.chatPanelButtonSignal() && this.uiConfig.chatInputEnabledSignal());
	/** The limits of the deployment for the files, once known. */
	readonly fileLimits = signal<MeetFileLimits | undefined>(undefined);
	/** How many unread messages the participant has in every chat: those the chat button counts. */
	readonly unreadMessages = computed(() =>
		[...this.states().values()].reduce((count, state) => count + state.unreadCount(), 0)
	);
	/** Whether an unread message of any chat mentions the participant: the chat button's mark. */
	readonly hasUnreadMention = computed(() => [...this.states().values()].some((state) => state.hasUnreadMention()));
	/** The metadata of the meeting's LiveKit room, which carries the room config the meeting started with. */
	private readonly metadata = computed(() => {
		this.meetingLiveKit.connectionState();

		return this.meetingLiveKit.isInitialized() ? this.meetingLiveKit.getRoom().metadata : undefined;
	});
	/**
	 * Whether the meeting saves its chat, by the room config its LiveKit room carries, which is fixed
	 * for the meeting and readable once the connection is up.
	 */
	readonly savesChat = computed(() => parseMeetingSavesChat(this.metadata()));
	/** Whether the room has files on, by the config its LiveKit room carries, whoever may share them. */
	readonly filesEnabled = computed(() => parseMeetingFilesEnabled(this.metadata()));
	/** Whether a participant who joins finds the saved messages, which `chat.history` `none` turns off. */
	readonly showsHistory = computed(
		() => this.savesChat() && parseMeetingChatHistory(this.metadata()) !== MeetChatHistory.NONE
	);
	/** Whether the participant sent a message since they joined or were given `chatWrite`. */
	private readonly hasSent = signal(false);
	/** Whether the participant's connection to have their messages saved should be open. */
	private readonly savesOverConnection = computed(
		() => this.savesChat() && this.canSend() && this.hasSent() && this.meetingLiveKit.isConnected()
	);
	/** When the meeting started, in server time. */
	readonly meetingStartDate = computed(() => parseMeetingStartDate(this.metadata()));

	private readonly newMessage = new Subject<ChatMessage>();
	/** The messages that are new to the participant: arrived live or sent by them, never loaded or quiet ones. */
	readonly newMessage$ = this.newMessage.asObservable();
	private readonly reactionsChange = new Subject<ChatMessageChanged>();
	/** Each message after a change of its reactions applied live, the participant's own included. */
	readonly reactionsChanged$ = this.reactionsChange.asObservable();
	private readonly messageUpdate = new Subject<ChatMessageChanged>();
	/** Each message after an edit, the participant's own included, or the deletion of one of its files applied live. */
	readonly messageUpdated$ = this.messageUpdate.asObservable();
	private readonly messageDelete = new Subject<ChatMessageDeleted>();
	/** Each message after a deletion applied live, the participant's own included. */
	readonly messageDeleted$ = this.messageDelete.asObservable();
	private readonly deletionReceived = new Subject<{ channel: MeetChatChannel; key: string }>();
	private readonly fileDeletionReceived = new Subject<{ channel: MeetChatChannel; fileId: string }>();
	/** The `messageKey` of each message deleted in a chat, as soon as the deletion arrives, whether the chat shows the message or not. */
	readonly deletionReceived$ = this.deletionReceived.asObservable();
	/** Each file deleted on its own that the meeting tells of, whether or not the chat holds its message. */
	readonly fileDeletionReceived$ = this.fileDeletionReceived.asObservable();

	/** The chats the participant read the last time their access was looked at. */
	private readonly reading = new Set<MeetChatChannel>();
	/** What arrived for a chat that is not shown yet, in the order it did, replayed when it appears. */
	private readonly held = new Map<MeetChatChannel, (() => void)[]>();
	/** Changes when the meeting ends, so an answer that arrives later is discarded. */
	private epoch = 0;
	private tokenRenewedAfterForbidden = false;
	private saveFailureWarned = false;
	/** The uploads under way, by the id of the draft file they upload. */
	private readonly uploads = new Map<string, AbortController>();
	/** The request that discards what an earlier page of the participant left uploaded, made once per meeting. */
	private leftoversDiscarded?: Promise<void>;

	/** Each chat appears when the participant starts reading it and goes when they stop. */
	private readonly chatAppearsEffects = MEET_CHAT_CHANNELS.map((channel) =>
		effect(() => {
			const canRead = this.reads(channel);
			const inMeeting = this.meetingLiveKit.isSessionActive();

			untracked(() => (canRead ? this.chatAppears(channel, inMeeting) : this.chatDisappears(channel)));
		})
	);
	private readonly differentKeyEffect = effect(() => {
		const participants = this.participantService.differentKeyParticipants();

		for (const [channel, state] of this.states()) {
			if (this.reads(channel)) {
				const eligible = participants.filter(({ identity }) => this.isNoticedIn(identity, channel));

				untracked(() => this.noticeDifferentKeys(state, eligible));
			}
		}
	});
	private readonly saveConnectionEffect = effect(() => {
		const open = this.savesOverConnection();
		const token = this.roomMemberContext.roomMemberToken();

		untracked(() => {
			if (open && token) {
				this.saveSocket.connect(
					{ name: MEET_CHAT_SAVE_CREDENTIAL, value: token },
					{ openedBy: MeetChatSaveMessageType.READY }
				);
			} else {
				this.saveSocket.disconnect();
			}
		});
	});
	private readonly saveForbiddenEffect = effect(() => {
		if (this.saveSocket.stopReason() === 'forbidden') untracked(() => void this.renewTokenAfterForbidden());
	});
	private readonly saveFailureEffect = effect(() => {
		if (this.saveSocket.failedAttempts() >= SAVE_ATTEMPTS_BEFORE_WARNING) {
			untracked(() => this.warnSaveConnectionBlocked());
		}
	});
	private readonly unansweredConnectionEffect = effect((onCleanup) => {
		if (!this.saveSocket.isAwaitingAnswer()) return;

		const timer = setTimeout(() => this.saveSocket.reopen(), RESEND_AFTER_MS);
		onCleanup(() => clearTimeout(timer));
	});
	private readonly writeLostEffect = effect(() => {
		const writable = this.writable();

		untracked(() => {
			for (const channel of MEET_CHAT_CHANNELS) {
				if (writable.includes(channel)) continue;

				this.typing.cancel(channel);
				this.queue.drop(channel);
			}

			if (writable.length === 0) this.stopSending();
		});
	});
	/**
	 * The files attached to a chat the participant can no longer share in are discarded, their text stays: the ones of a
	 * message on its way once it has gone, so that the message does not arrive with files that were deleted.
	 */
	private readonly fileShareLostEffect = effect(() => {
		const attachable = MEET_CHAT_CHANNELS.filter((channel) => this.canAttachTo(channel));
		const idle = MEET_CHAT_CHANNELS.filter((channel) => !this.stateOf(channel)?.sending());

		untracked(() => {
			for (const channel of idle) {
				if (!attachable.includes(channel)) this.discardDraftFiles(channel);
			}

			if (attachable.length > 0) void this.loadFileLimits();
		});
	});
	/** The mention notice on screen has its field to reply only while the participant can send in its chat. */
	private readonly mentionNoticeReplyEffect = effect(() => {
		const writable = this.writable();

		untracked(() => this.notices.allowReplyIn(writable));
	});
	/**
	 * A participant who starts reading a second chat with the panel open stays on the one they were reading, which gains
	 * the arrow to the list; one who stops reading the chat they chose is back to the list the next time they have two.
	 */
	private readonly keepChatOnPromotionEffect = effect(() => {
		const readable = this.readableChannels();
		const open = this.panelService.isChatPanelOpened();

		untracked(() => {
			if (open && readable.length > 1 && this.chosen() === undefined) this.chosen.set(this.soleChat);

			if (this.chosen() && !readable.includes(this.chosen()!)) this.chosen.set(undefined);

			this.soleChat = readable.length === 1 ? readable[0] : undefined;
		});
	});
	/** Opening the panel closes the mention notice. */
	private readonly panelOpenedEffect = effect(() => {
		const open = this.panelService.isChatPanelOpened();

		untracked(() => {
			if (open) this.notices.dismissMention();
			else this.chosen.set(undefined);
		});
	});
	/**
	 * Opening a chat reads what arrived in it: its count and its mark go, and the mention notice of its messages. Opening
	 * the list closes the mention notice of either.
	 */
	private readonly chatOpenedEffect = effect(() => {
		const open = this.panelService.isChatPanelOpened();
		const active = this.activeChannel();

		untracked(() => {
			if (!open) return;

			this.notices.dismissMention(active);

			const state = active && this.stateOf(active);

			if (state) {
				state.clearUnread();
				state.clearUnreadMentions();
			}
		});
	});

	constructor() {
		this.saveSocket.messages$(MeetChatSaveMessageType.READY).subscribe(() => {
			this.tokenRenewedAfterForbidden = false;
		});
	}

	/** What the browser holds of a chat the participant reads, or `undefined` when they do not read it. */
	stateOf(channel: MeetChatChannel): ChatChannelState | undefined {
		return this.states().get(channel);
	}

	/** The state of the chat a message belongs to. */
	private stateOfMessage(message: ChatMessage): ChatChannelState {
		return this.stateOf(channelOf(message)) ?? this.all;
	}

	/**
	 * Shows a chat, or the list of chats when none is named, opening the panel if it is closed. A participant who
	 * reads only one chat is always shown it.
	 */
	showChat(channel?: MeetChatChannel): void {
		this.chosen.set(channel);

		if (!this.panelService.isChatPanelOpened()) this.panelService.togglePanel(PanelType.CHAT);
	}

	/** Whether the participant may send in the chat: `chatWrite` with the room's chat and, for the others, the role of the token. */
	canSendTo(channel: MeetChatChannel): boolean {
		return this.writable().includes(channel);
	}

	private readonly writable = computed(() => MEET_CHAT_CHANNELS.filter((channel) => this.writes(channel)));

	/** What the token the participant holds lets them do in a chat other than the one with everyone. */
	private tokenAccessIn(channel: MeetChatChannel) {
		return chatAccessOf(channel, {
			badge: this.roomMemberContext.badge(),
			permissions: this.roomMemberContext.permissions()
		});
	}

	/** The chat button is on exactly when the room has chat and the token gives `chatRead`: the other chats ask for the role too. */
	private reads(channel: MeetChatChannel): boolean {
		return this.readsChannel.get(channel)!();
	}

	private writes(channel: MeetChatChannel): boolean {
		return this.canSend() && (channel === 'all' || this.tokenAccessIn(channel).write);
	}

	private remoteOf(identity: string) {
		return this.participantService.remoteParticipants().find((remote) => remote.identity === identity);
	}

	/** Whether the remote participant reads the chat; whoever the caller found a reader of the chat with everyone does. */
	private isReaderOf(identity: string, channel: MeetChatChannel): boolean {
		return channel === 'all' || this.remoteOf(identity)?.chatAccessIn(channel).read === true;
	}

	/** Whether a different-key notice about the participant belongs in the chat: the moderators chat takes only moderators'. */
	private isNoticedIn(identity: string, channel: MeetChatChannel): boolean {
		const participant = this.remoteOf(identity);

		return (
			channel === 'all' ||
			(participant !== undefined && participantRoleOf(participant.getBadge()) === MeetRoomMemberRole.MODERATOR)
		);
	}

	/**
	 * Adds a message from a remote participant. A participant whose chat is not shown yet gets nothing
	 * until it appears, and then no notice or sound either, like for a message forwarded because it was
	 * still unconfirmed when they started reading.
	 *
	 * @param attributes The attributes of the text stream the message came in
	 * @param streamDate The time the stream header carries, the date of a message whose sender sent none
	 */
	addRemoteMessage(
		message: string,
		sender: ChatSender,
		attributes: Record<string, string> = {},
		streamDate = Date.now(),
		channel: MeetChatChannel = 'all'
	): void {
		const messageId = attributes[MeetChatStreamAttribute.MESSAGE_ID];

		if (typeof messageId !== 'string' || !isChatMessageIdOf(messageId, sender.identity)) {
			this.log.w('Discarding a chat message whose id is not that of its sender', sender.identity);
			return;
		}

		const replyTo = replyToOf(attributes);
		const mentions = mentionsOfAttributes(attributes);
		const files = filesOfAttributes(attributes)?.map((file) => ({
			...file,
			name: normalizeFileName(encodeURIComponent(file.name))
		}));
		const blank = normalizeChatText(message) === '';

		if (blank && !files) {
			this.log.w('Discarding a chat message with neither text nor files', sender.identity);
			return;
		}

		const received: ChatMessage = {
			isLocal: false,
			participantName: sender.name || sender.identity || 'Unknown',
			message: blank ? '' : message,
			sentAt: this.bounded(dateOf(attributes[MeetChatStreamAttribute.SEND_DATE], streamDate)),
			...withChannel(channel),
			messageId,
			identity: sender.identity,
			type: sender.type,
			...(replyTo && { replyTo }),
			...(mentions && { mentions }),
			...(files && { files })
		};

		this.receive(channel, received, attributes[MeetChatStreamAttribute.FORWARDED] === 'true');
	}

	/**
	 * Adds a message the integrator sent through the REST API, shown once however many times it arrives, live
	 * or from the history. As for {@link addRemoteMessage}, a participant whose chat is not shown yet gets it
	 * when it appears.
	 */
	addSystemMessage({ messageId, text, sendDate, channel }: MeetChatMessage): void {
		this.receive(
			channel,
			{
				isLocal: false,
				participantName: '',
				message: text,
				sentAt: sendDate,
				...withChannel(channel),
				messageId,
				system: true
			},
			false
		);
	}

	/**
	 * Applies the deletion of a message the integrator made through the REST API as one a participant made. A system
	 * message is named by its id alone.
	 */
	addSystemDelete({ messageId, sender, channel, deletedBy, deleteDate }: MeetChatMessage): void {
		this.receiveDeletion(channel, messageId, sender.participantIdentity, deletedBy!, deleteDate!, false);
	}

	/** Applies the deletion of one file of a message the integrator or a room manager made through the REST API. */
	addSystemFileDelete({ messageId, sender, channel, fileId, deleteDate }: MeetChatSystemFileDeletePayload): void {
		this.fileDeletionReceived.next({ channel, fileId });
		this.receiveChange(
			channel,
			(state, quiet) =>
				this.applyFileDelete(state, messageId, sender.participantIdentity, fileId, deleteDate, quiet),
			false
		);
	}

	/**
	 * Sends a chat message as a text stream to the participants holding `chatRead`, so the media server
	 * never delivers it to anyone else, even when the meeting is encrypted. In a meeting that saves its
	 * chat it also goes to the server, which confirms it once stored; until then it is kept to be sent again.
	 *
	 * @returns The message appended to the chat, `undefined` when the text is blank or the participant does not read the chat
	 */
	sendMessage(
		message: string,
		replyTo?: MeetChatMessageReplyTo,
		mentions?: MeetChatMessageMention[],
		channel: MeetChatChannel = 'all'
	): Promise<ChatMessage | undefined> {
		return this.send(channel, message, [], undefined, replyTo, mentions);
	}

	/**
	 * Sends what the input of a chat holds: the text, which may be blank when it has files, and the files uploaded to it,
	 * in the order they were attached. Nothing is sent while a file uploads or has failed, nor while a message with files
	 * is being sent. While that one is on its way the draft of the chat cannot change; when it goes, the draft loses the
	 * text and the files it took, those kept out of it included, and when it does not, the draft stays as it was and the
	 * chat says so.
	 *
	 * @returns The message appended to the chat, `undefined` when there was nothing to send
	 */
	async sendDraft(
		message: string,
		replyTo?: MeetChatMessageReplyTo,
		mentions?: MeetChatMessageMention[],
		channel: MeetChatChannel = 'all'
	): Promise<ChatMessage | undefined> {
		const state = this.stateOf(channel);

		if (!state?.readyToSend()) return undefined;

		const taken = state.files();
		const files = taken.flatMap(({ uploaded }) => uploaded ?? []);
		const withFiles = files.length > 0;
		const epoch = this.epoch;

		state.setSendFailed(false);

		if (withFiles) state.setSending(true);

		try {
			const sent = await this.send(
				channel,
				message,
				files,
				withFiles ? state.draftMessageId : undefined,
				replyTo,
				mentions
			);

			if (sent && epoch === this.epoch) {
				taken.forEach(({ id }) => state.removeFile(id));

				if (withFiles) {
					state.draft = '';
					state.draftMentions = new Map();
				}
			}

			return sent;
		} catch (error) {
			if (epoch === this.epoch) state.setSendFailed(true);

			throw error;
		} finally {
			if (withFiles && epoch === this.epoch) state.setSending(false);
		}
	}

	private async send(
		channel: MeetChatChannel,
		message: string,
		files: MeetChatFile[],
		draftMessageId: string | undefined,
		replyTo?: MeetChatMessageReplyTo,
		mentions?: MeetChatMessageMention[]
	): Promise<ChatMessage | undefined> {
		const plainTextMessage = normalizeChatText(message);
		const state = this.stateOf(channel);
		const epoch = this.epoch;

		if ((plainTextMessage !== '' || files.length > 0) && state) {
			this.typing.cancel(channel);

			try {
				const identity = this.participantService.getMyIdentity()!;
				const messageId = draftMessageId ?? chatMessageIdOf(identity, crypto.randomUUID());
				const saves = this.savesChat();
				const mentioned = mentionsFrom(mentions);
				const draft: UnconfirmedMessage = {
					messageId,
					...withChannel(channel),
					text: plainTextMessage,
					sendDate: Date.now(),
					...(replyTo && { replyTo }),
					...(mentioned && { mentions: mentioned }),
					...(files.length > 0 && { files })
				};
				const sent = files.length > 0 ? { ...draft, files: await this.giveFiles(draft, epoch) } : draft;

				const sendToServer = saves && this.queue.isIdle();

				if (saves) {
					this.queue.keep(sent);
					this.hasSent.set(true);
				}

				try {
					await this.deliver(sent, sendToServer, epoch);
				} catch (error) {
					if (saves) this.queue.release(messageId);

					throw error;
				}

				const appended: ChatMessage = {
					isLocal: true,
					participantName: this.participantService.getMyName()!,
					message: plainTextMessage,
					sentAt: this.bounded(sent.sendDate),
					...withChannel(channel),
					messageId,
					identity,
					type: this.participantService.getMyType(),
					...(replyTo && { replyTo }),
					...(mentioned && { mentions: mentioned }),
					...(sent.files && { files: sent.files })
				};
				this.append(state, appended, false);

				if (saves) await this.history.rememberSent(messageId, identity);

				return appended;
			} catch (error) {
				this.log.e('Error sending chat message:', error);
				throw error;
			}
		}

		return undefined;
	}

	/**
	 * Gives the files to the message, which the server confirms as it knows them. A message whose header would not fit
	 * in a text stream is not given anything, nor is one whose participant left the meeting or lost the right to write
	 * in the chat while the server answered.
	 */
	private async giveFiles(message: UnconfirmedMessage, epoch: number): Promise<MeetChatFile[]> {
		const channel = channelOf(message);
		const header = streamHeaderBytes(attributesOf(message), this.readers(channel));

		if (header > MAX_STREAM_HEADER_BYTES) throw new Error(`The header of the message is ${header} bytes`);

		const files = await this.chatFiles.send({
			messageId: message.messageId,
			channel,
			fileIds: message.files!.map(({ fileId }) => fileId)
		});

		if (epoch !== this.epoch || !this.canSendTo(channel)) throw new Error('The message cannot be sent any more');

		return this.chatFiles.encrypted() ? message.files! : files;
	}

	/** Whether the participant may attach files to the chat: the room shares them, they may write in it and hold `fileShare`. */
	canAttachTo(channel: MeetChatChannel): boolean {
		return this.meetingContext.meetingUI().showFileSharing && this.writes(channel);
	}

	/**
	 * Attaches files to the message being written in a chat. Each is checked against the limits of the deployment, which
	 * leaves out the ones that do not comply with their reason, and uploads at once.
	 *
	 * @returns Whether some were not attached because the message already holds {@link MEET_CHAT_MAX_FILES}
	 */
	async attachFiles(channel: MeetChatChannel, files: readonly File[]): Promise<boolean> {
		const state = this.stateOf(channel);

		if (!state || state.sending() || !this.canAttachTo(channel) || files.length === 0) return false;

		const limits = await this.chatFiles.limits().catch(() => undefined);
		let leftOut = false;

		if (state.sending() || !this.canAttachTo(channel)) return false;

		for (const file of files) {
			if (state.files().length >= MEET_CHAT_MAX_FILES) {
				leftOut = true;
				break;
			}

			state.draftMessageId ??= chatMessageIdOf(this.participantService.getMyIdentity()!, crypto.randomUUID());

			const entry = this.draftFileOf(file, limits);

			state.addFile(entry);

			if (entry.status === 'uploading') this.upload(state, entry.id);
		}

		return leftOut;
	}

	/**
	 * The reason the first of the files cannot go in a message by the limits of the deployment, if there is one. Rejects
	 * when the limits cannot be read.
	 */
	async refusalOfFiles(files: readonly File[]): Promise<DraftFileReason | undefined> {
		const limits = await this.chatFiles.limits();

		return files.map((file) => this.refusalOf(file, limits)).find(Boolean);
	}

	/**
	 * Sends a message with files that were not attached in the input, whose draft it leaves alone. It uploads the files one
	 * after the other, each with its preview, and sends the message once they have. When an upload or the send fails it
	 * discards what it uploaded and rejects.
	 *
	 * @returns The message appended to the chat
	 */
	async sendFiles(
		channel: MeetChatChannel,
		text: string,
		files: readonly File[],
		replyTo?: MeetChatMessageReplyTo,
		mentions?: MeetChatMessageMention[]
	): Promise<ChatMessage> {
		const { signal } = new AbortController();
		const messageId = chatMessageIdOf(this.participantService.getMyIdentity()!, crypto.randomUUID());
		const uploaded: MeetChatFile[] = [];

		try {
			for (const file of files) {
				const made = hasChatFilePreview(file) ? this.filePreviews.make(file, signal) : undefined;
				const sent = await this.uploadChecked(file, () => {}, signal);

				uploaded.push(sent);

				if (made) await this.uploadPreview(sent, made, signal);
			}

			const message = await this.send(channel, text, uploaded, messageId, replyTo, mentions);

			if (!message) throw new Error(`The ${channel} chat is no longer shown`);

			return message;
		} catch (error) {
			uploaded.forEach(({ fileId }) =>
				this.chatFiles.discard(fileId).catch((error) => this.log.w('Could not discard a file:', error))
			);

			throw error;
		}
	}

	/** Takes a file out of the message being written, cutting its upload or discarding what it uploaded. */
	removeFile(channel: MeetChatChannel, id: string): void {
		const state = this.stateOf(channel);
		const file = state?.fileOf(id);

		if (!state || state.sending() || !file) return;

		state.removeFile(id);
		this.dropUpload(file);
	}

	/** Uploads a file that failed once more, if the message does not already hold {@link MEET_CHAT_MAX_FILES} in transit. */
	retryFile(channel: MeetChatChannel, id: string): void {
		const state = this.stateOf(channel);

		if (state?.sending() || state?.fileOf(id)?.status !== 'failed') return;

		state.updateFile(id, {
			status: 'uploading',
			preview: hasChatFilePreview(state.fileOf(id)!.file) ? 'making' : 'none',
			loaded: 0,
			reason: undefined
		});
		this.upload(state, id);
	}

	private draftFileOf(file: File, limits?: MeetFileLimits): DraftFile {
		const reason = this.refusalOf(file, limits);

		return {
			id: crypto.randomUUID(),
			file,
			loaded: 0,
			...(reason
				? { status: reason.kind === 'failed' ? 'failed' : 'refused', preview: 'none', reason }
				: { status: 'uploading', preview: hasChatFilePreview(file) ? 'making' : 'none' })
		};
	}

	/**
	 * Why the file cannot go, by the limits of the deployment. The server cannot check an encrypted file, so without the
	 * limits an encrypted one fails to upload, to be tried again, where a plain one is left to the server.
	 */
	private refusalOf({ name, size }: File, limits?: MeetFileLimits): DraftFileReason | undefined {
		if (!limits && this.chatFiles.encrypted()) return { kind: 'failed' };

		if (limits && !limits.allowedTypes.includes(fileExtensionOf(name))) return { kind: 'type' };

		if (size === 0) return { kind: 'empty' };

		if (limits && size > limits.maxSizeBytes) {
			return { kind: 'too-large', size, limitBytes: limits.maxSizeBytes };
		}

		return undefined;
	}

	/**
	 * Uploads an attached file, which counts with the others of both drafts that are in transit: past
	 * {@link MEET_CHAT_MAX_FILES} it is marked as failed without a request.
	 */
	private upload(state: ChatChannelState, id: string): void {
		if (this.filesInTransit() > MEET_CHAT_MAX_FILES) {
			state.updateFile(id, { status: 'failed', reason: { kind: 'failed' } });
			return;
		}

		const abort = new AbortController();

		this.uploads.set(id, abort);
		void this.runUpload(state, state.fileOf(id)!, abort).finally(() => this.uploads.delete(id));
	}

	private async runUpload(
		state: ChatChannelState,
		{ id, file, preview }: DraftFile,
		abort: AbortController
	): Promise<void> {
		const made = preview === 'making' ? this.filePreviews.make(file, abort.signal) : undefined;
		let uploaded: MeetChatFile;

		try {
			uploaded = await this.uploadChecked(
				file,
				(loaded) => state.updateFile(id, { loaded: Math.min(loaded, file.size) }),
				abort.signal
			);

			state.updateFile(id, { status: 'uploaded', uploaded, loaded: file.size });
		} catch (error) {
			if (!abort.signal.aborted) state.updateFile(id, { ...this.failureOf(error, file), preview: 'none' });

			return;
		}

		if (made) {
			await this.uploadPreview(uploaded, made, abort.signal, (preview) => state.updateFile(id, { preview }));
		}
	}

	/**
	 * Uploads a file once what an earlier page left uploaded is discarded. Rejects with a {@link FileRefusedError} when, in
	 * an encrypted meeting, the browser finds the file does not comply with "Accepted files".
	 */
	private async uploadChecked(
		file: File,
		onProgress: (loaded: number) => void,
		signal: AbortSignal
	): Promise<MeetChatFile> {
		await this.discardLeftovers();
		signal.throwIfAborted();

		const refusal = this.chatFiles.encrypted() ? await this.encryptedRefusalOf(file) : undefined;

		if (refusal) throw new FileRefusedError(refusal);

		return this.chatFiles.upload(file, onProgress, signal);
	}

	/**
	 * Applies "Accepted files" to a file the server cannot read, once the limits are known: the type, the size and the
	 * start of its content. Rejects when the limits cannot be read, which fails the upload.
	 */
	private async encryptedRefusalOf(file: File): Promise<DraftFileReason | undefined> {
		const refusal = this.refusalOf(file, await this.chatFiles.limits());

		if (refusal) return refusal;

		const head = new Uint8Array(await file.slice(0, FILE_HEAD_BYTES).arrayBuffer());

		return headMatchesExtension(fileExtensionOf(file.name), head) ? undefined : { kind: 'content' };
	}

	/**
	 * Uploads the preview of an uploaded file that was not sent once it is made, telling where it is. A preview not ready
	 * {@link PREVIEW_WAIT_MS} after its file uploaded, whose upload takes longer than that or fails, is given up: the file
	 * goes without one.
	 */
	private async uploadPreview(
		uploaded: MeetChatFile,
		made: Promise<Blob | undefined>,
		signal: AbortSignal,
		onPreview: (preview: DraftFilePreview) => void = () => {}
	): Promise<void> {
		const preview = await new Promise<Blob | undefined>((resolve) => {
			const timer = setTimeout(resolve, PREVIEW_WAIT_MS);

			void made.finally(() => clearTimeout(timer)).then(resolve);
		});

		if (!preview || signal.aborted) {
			onPreview('none');
			return;
		}

		onPreview('uploading');

		const tooLong = new AbortController();
		const timer = setTimeout(() => tooLong.abort(), PREVIEW_WAIT_MS);

		try {
			await this.chatFiles.uploadPreview(uploaded, preview, AbortSignal.any([signal, tooLong.signal]));

			onPreview('done');
		} catch (error) {
			if (!signal.aborted) {
				this.log.w('Could not upload the preview of a file:', error);
				onPreview('none');
			}
		} finally {
			clearTimeout(timer);
		}
	}

	private failureOf(error: unknown, file: File): Pick<DraftFile, 'status' | 'reason'> {
		if (error instanceof FileRefusedError) return { status: 'refused', reason: error.reason };

		const status = error instanceof HttpErrorResponse ? error.status : 0;

		if (status === 413) {
			return {
				status: 'refused',
				reason: { kind: 'too-large', size: file.size, limitBytes: this.fileLimits()?.maxSizeBytes }
			};
		}

		return status === 415
			? { status: 'refused', reason: { kind: 'content' } }
			: { status: 'failed', reason: { kind: 'failed' } };
	}

	/** How many files of both drafts are uploading or uploaded: the ones that count toward the limit of the participant. */
	private filesInTransit(): number {
		return [...this.states().values()].reduce(
			(count, state) =>
				count + state.files().filter(({ status }) => status === 'uploading' || status === 'uploaded').length,
			0
		);
	}

	/**
	 * Asks the server to discard what an earlier page of the participant left uploaded, which would use up their places:
	 * once for each meeting the participant enters, not for each reconnection. When the server does not answer, the
	 * uploads that waited for it fail and retrying asks again.
	 */
	private discardLeftovers(): Promise<void> {
		this.leftoversDiscarded ??= this.chatFiles.discardAll().catch((error) => {
			this.leftoversDiscarded = undefined;
			this.log.w('Could not discard the files left uploaded:', error);

			throw error;
		});

		return this.leftoversDiscarded;
	}

	/** Cuts the upload of a file taken out of a draft, or discards what it uploaded. */
	private dropUpload({ id, uploaded }: DraftFile): void {
		this.uploads.get(id)?.abort();

		if (uploaded) {
			this.chatFiles.discard(uploaded.fileId).catch((error) => this.log.w('Could not discard a file:', error));
		}
	}

	private discardDraftFiles(channel: MeetChatChannel): void {
		const state = this.stateOf(channel);

		state?.files().forEach((file) => this.dropUpload(file));
		state?.clearFiles();
	}

	private async loadFileLimits(): Promise<void> {
		try {
			this.fileLimits.set(await this.chatFiles.limits());
		} catch (error) {
			this.log.w('Could not load the limits of the files:', error);
		}
	}

	/** Deletes the files of a message in a room that does not save its chat, asking again once if the server fails. */
	private async deleteFilesOf(messageId: string): Promise<void> {
		for (const attempt of [1, 2]) {
			try {
				await this.chatFiles.deleteOfMessage(messageId);
				return;
			} catch (error) {
				if (attempt === 2) this.log.w('Could not delete the files of a deleted message:', error);
			}
		}
	}

	/**
	 * Waits for the server to confirm the participant's messages still being saved, for `timeoutMs` at most. A wait
	 * already in progress is joined.
	 */
	settle(timeoutMs: number): Promise<void> {
		this.settling ??= new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, timeoutMs);

			void this.queue.settled().then(() => {
				clearTimeout(timer);
				resolve();
			});
		}).finally(() => (this.settling = undefined));

		return this.settling;
	}

	/** The participant changed the text of the input of a chat: the readers of the chat see them typing while it holds text. */
	typed(channel: MeetChatChannel, text: string): void {
		if (this.canSendTo(channel)) this.typing.typed(channel, text);
	}

	/** The participant stopped typing in a chat without sending: they closed it, or started an edit. */
	stopTyping(channel: MeetChatChannel): void {
		this.typing.end(channel);
	}

	/** Notes that a participant, who is not this one, is or is no longer typing in a chat. */
	addRemoteTyping(change: unknown, sender: ChatSender, channel: MeetChatChannel = 'all'): void {
		const state = this.stateOf(channel);

		if (state && this.reads(channel) && isTypingChange(change)) state.setTyping(sender.identity, change.typing);
	}

	/** The names of who is typing in a chat among those in the meeting, in the order they started. */
	typingNames(channel: MeetChatChannel): string[] {
		const present = this.participantService.remoteParticipants();

		return (this.stateOf(channel)?.typing() ?? []).flatMap((identity) => {
			const typist = present.find((remote) => remote.identity === identity);

			return typist ? [typist.name || identity] : [];
		});
	}

	/** The reactions of a message, in the order each was first added. */
	reactionsOf(message: ChatMessage): readonly MeetChatMessageReaction[] {
		return this.stateOfMessage(message).reactionsOf(message);
	}

	/** The text of a message: the one it was sent with, or the one of its last edit; none once it is deleted. */
	textOf(message: ChatMessage): string {
		return this.stateOfMessage(message).textOf(message);
	}

	/**
	 * What stands for the message where its text does: the text, or when it has none the name of its first file and how
	 * many more it has; none once it is deleted.
	 */
	summaryOf(message: ChatMessage): string {
		const text = this.textOf(message);

		if (text || this.isDeleted(message)) return text;

		this.translate.translationsLoaded();

		return filesSummaryOf(this.filesOf(message), (key, params) => this.translate.translate(key, params));
	}

	/** The files the message carries, in order, those deleted on their own as deleted entries. */
	filesOf(message: ChatMessage): MeetChatFile[] | undefined {
		return this.stateOfMessage(message).filesOf(message);
	}

	/** Who the message mentions: the ones it was sent with, or the ones of its last edit; none once it is deleted. */
	mentionsOf(message: ChatMessage): readonly MeetChatMessageMention[] | undefined {
		return this.stateOfMessage(message).mentionsOf(message);
	}

	/** Whether the message, sent by another participant, mentions the local one, by name or with `@all`. */
	mentionsMe(message: ChatMessage): boolean {
		const me = this.participantService.getMyIdentity();

		return (
			!message.isLocal &&
			(this.mentionsOf(message) ?? []).some(
				(mention) => mention.type === 'all' || mention.participantIdentity === me
			)
		);
	}

	/** When and by whom the message was deleted, or `undefined` when it was not. */
	deletionOf(message: ChatMessage): MessageDeletion | undefined {
		return this.stateOfMessage(message).deletionOf(message);
	}

	/** Whether the message was deleted. */
	isDeleted(message: ChatMessage): boolean {
		return this.stateOfMessage(message).isDeleted(message);
	}

	/**
	 * The translation key of what a deleted message reads, which tells its author's deletion from a moderator's and from
	 * the integrator's.
	 */
	deletionTextKeyOf(message: ChatMessage): string | undefined {
		const deletion = this.deletionOf(message);

		if (!deletion) return undefined;

		if (deletion.deletedBy.type === 'system') return 'PANEL.CHAT.DELETED_BY_SYSTEM';

		return deletion.deletedBy.participantIdentity === message.identity
			? 'PANEL.CHAT.DELETED'
			: 'PANEL.CHAT.DELETED_BY_MODERATOR';
	}

	/** When the message was last edited, in milliseconds since epoch, or `undefined` when it never was. */
	editedAtOf(message: ChatMessage): number | undefined {
		return this.stateOfMessage(message).editedAtOf(message);
	}

	/**
	 * Whether the participant can edit the message: it is one they sent with their current identity (a message
	 * this browser sent under an earlier identity is not), and they may write in the chat.
	 */
	canEdit(message: ChatMessage): boolean {
		return this.canReactTo(message) && this.isOwn(message);
	}

	/**
	 * Whether the participant can delete the message: it is a message of a participant, not deleted, they may write
	 * in the chat and it is one they sent with their current identity or they hold `chatAdmin`.
	 */
	canDelete(message: ChatMessage): boolean {
		return (
			this.canReactTo(message) &&
			(this.isOwn(message) || this.roomMemberContext.permissions()?.chatAdmin === true)
		);
	}

	/** Whether the participant can react to the message: it is not deleted, has a sender and they may write in the chat. */
	canReactTo(message: ChatMessage): boolean {
		return this.canSendTo(channelOf(message)) && message.identity !== undefined && !this.isDeleted(message);
	}

	private isOwn({ identity }: ChatMessage): boolean {
		return identity === this.participantService.getMyIdentity();
	}

	/** Whether the participant has reacted to the message with the reaction. */
	hasReacted(message: ChatMessage, reaction: MeetReaction): boolean {
		const me = this.participantService.getMyIdentity();

		return this.reactionsOf(message).some(
			(entry) =>
				entry.reaction === reaction &&
				entry.participants.some(({ participantIdentity }) => participantIdentity === me)
		);
	}

	/** Reacts with the reaction, or removes the participant's own when they already have it. */
	toggleReaction(message: ChatMessage, reaction: MeetReaction): Promise<void> {
		return this.react(message, reaction, this.hasReacted(message, reaction));
	}

	/**
	 * Adds a reaction change another participant made, to the message it names once the chat shows it. A change
	 * that is not well formed, or names a message the chat does not show, is dropped.
	 *
	 * @param reactor The participant the stream came from, who is the one reacting
	 * @param forwarded Whether the change came forwarded because it was still unconfirmed when this participant
	 * started reading
	 */
	addRemoteReaction(change: unknown, reactor: ChatSender, forwarded = false, channel: MeetChatChannel = 'all'): void {
		if (!isReactionChange(change)) return;

		const participant = reactionParticipant(reactor.identity, reactor.name);

		this.receiveChange(channel, (state, quiet) => this.applyReaction(state, change, participant, quiet), forwarded);
	}

	/**
	 * Adds, or with `remove` removes, the participant's reaction to a message and does nothing when that
	 * changes nothing. The participants holding `chatRead` get the change as a text stream; in a meeting that saves
	 * its chat it also goes to the server, which confirms it once stored.
	 */
	async react(message: ChatMessage, reaction: MeetReaction, remove: boolean): Promise<void> {
		if (!this.canReactTo(message)) return;

		const change: MeetChatReactionChange = {
			messageId: message.messageId!,
			...withChannel(channelOf(message)),
			sender: message.identity!,
			reaction,
			remove
		};

		if (!this.applyReaction(this.stateOfMessage(message), change, this.localReactor(), false)) return;

		await this.publish({ ...change, changeId: crypto.randomUUID() }, 'a reaction');
	}

	/**
	 * Replaces the text and the mentions of one of the participant's own messages, which stay when `mentions` is left
	 * out, and does nothing when that changes nothing: a text that is blank or too long, or the text and mentions the
	 * message has. The participants holding `chatRead` get the edit as a text stream; in a meeting that saves its chat it
	 * also goes to the server, which confirms it once stored. An edit never notifies.
	 */
	async edit(
		message: ChatMessage,
		text: string,
		mentions: readonly MeetChatMessageMention[] = this.mentionsOf(message) ?? []
	): Promise<void> {
		const normalized = normalizeChatText(text);

		if (!this.canEdit(message) || !isChatTextValid(normalized)) return;

		const { messageId, identity: sender } = message;
		const mentioned = mentionsFrom(mentions) ?? [];

		const editDate = Date.now();

		if (
			!this.applyEdit(this.stateOfMessage(message), messageId!, sender!, normalized, mentioned, editDate, false)
		) {
			return;
		}

		await this.publish(
			{
				changeId: crypto.randomUUID(),
				messageId: messageId!,
				...withChannel(channelOf(message)),
				text: normalized,
				mentions: mentioned,
				editDate,
				sender: sender!
			},
			'an edit'
		);
	}

	/**
	 * Deletes a message, one of the participant's own or, with `chatAdmin`, another participant's, and does nothing
	 * when they cannot or it is deleted already. The participants holding `chatRead` get the deletion as a text
	 * stream; in a meeting that saves its chat it also goes to the server, which confirms it once stored.
	 */
	async delete(message: ChatMessage): Promise<void> {
		if (!this.canDelete(message)) return;

		const { messageId, identity: sender } = message;

		const deleteDate = Date.now();

		this.deletionReceived.next({ channel: channelOf(message), key: messageKey(sender, messageId!) });

		if (
			!this.applyDelete(
				this.stateOfMessage(message),
				messageId!,
				sender!,
				this.localParticipantInfo(),
				deleteDate,
				false
			)
		) {
			return;
		}

		await this.publish(
			{
				changeId: crypto.randomUUID(),
				messageId: messageId!,
				...withChannel(channelOf(message)),
				sender: sender!,
				deleteDate
			},
			'a deletion'
		);

		if (!this.savesChat() && message.files) await this.deleteFilesOf(messageId!);
	}

	/**
	 * Keeps a change this participant made until the server confirms it, delivers it to the participants holding
	 * `chatRead` and, in a meeting that saves its chat, sends it to the server.
	 */
	private async publish(change: PendingChange, what: string): Promise<void> {
		const saves = this.savesChat();
		const sendToServer = saves && this.queue.keepChange(change);

		if (saves) this.hasSent.set(true);

		try {
			await this.sendChange(change, this.readers(channelOf(change)));
		} catch (error) {
			this.log.w(`Could not deliver ${what} to the participants:`, error);
		}

		if (sendToServer) this.queue.send(change);
	}

	/**
	 * Adds an edit another participant made, to the message it names once the chat shows it. An edit that is not
	 * well formed, or names a message the editor did not send or the chat does not show, is dropped.
	 *
	 * @param editor The participant the stream came from, who is the one editing
	 * @param forwarded Whether the edit came forwarded because it was still unconfirmed when this participant
	 * started reading
	 * @param streamDate The time the stream header carries, the date of an edit its editor sent none for
	 */
	addRemoteEdit(
		change: unknown,
		editor: ChatSender,
		forwarded = false,
		streamDate = Date.now(),
		channel: MeetChatChannel = 'all'
	): void {
		if (!isEditChange(change)) return;

		const mentions = mentionsFrom(change.mentions) ?? [];
		const editDate = dateOf(change.editDate, streamDate);

		this.receiveChange(
			channel,
			(state, quiet) =>
				this.applyEdit(state, change.messageId, editor.identity, change.text, mentions, editDate, quiet),
			forwarded
		);
	}

	/**
	 * Adds a deletion another participant made, to the message it names once the chat shows it. A deletion that is not
	 * well formed, names a message the chat does not show or, unless it is of the deleter's own message, comes from
	 * someone who does not hold `chatAdmin`, is dropped.
	 *
	 * @param deleter The participant the stream came from, who is the one deleting
	 * @param forwarded Whether the deletion came forwarded because it was still unconfirmed when this participant
	 * started reading
	 * @param streamDate The time the stream header carries, the date of a deletion its deleter sent none for
	 */
	addRemoteDelete(
		change: unknown,
		deleter: ChatSender,
		forwarded = false,
		streamDate = Date.now(),
		channel: MeetChatChannel = 'all'
	): void {
		if (!isDeleteChange(change) || (change.sender !== deleter.identity && !deleter.canAdminChat)) return;

		const deletedBy = participantInfo(deleter.identity, deleter.name, deleter.type);
		const deleteDate = dateOf(change.deleteDate, streamDate);

		this.receiveDeletion(channel, change.messageId, change.sender, deletedBy, deleteDate, forwarded);
	}

	/**
	 * Delivers the messages and changes (reactions, edits and deletions) still unconfirmed, the newest
	 * {@link MAX_FORWARDED_CHAT_MESSAGES} of each, to a participant who starts reading the chat, since they never
	 * received them.
	 */
	async forwardUnconfirmedTo(identity: string): Promise<void> {
		if (!this.showsHistory()) return;

		const forwarded = { [MeetChatStreamAttribute.FORWARDED]: 'true' };
		const readable = (item: Unconfirmed) => this.isReaderOf(identity, channelOf(item));
		const messages = this.queue.messages().filter(readable);
		const changes = this.queue.changes().filter(readable);

		try {
			for (const message of messages.slice(-MAX_FORWARDED_CHAT_MESSAGES)) {
				await this.participantService.sendText(message.text, {
					topic: chatTopicOf(channelOf(message), ChatTopicKind.MESSAGE),
					destinationIdentities: [identity],
					attributes: { ...attributesOf(message), ...forwarded }
				});
			}

			for (const change of changes.slice(-MAX_FORWARDED_CHAT_MESSAGES)) {
				await this.sendChange(change, [identity], forwarded);
			}
		} catch (error) {
			this.log.w('Could not forward a chat message to a participant who started reading:', error);
		}
	}

	/** Loads the next older page of the history of a chat. */
	async loadEarlier(state: ChatChannelState): Promise<void> {
		const token = state.nextPageToken();

		if (token === undefined || state.loading()) return;

		try {
			await this.prependPage(state, token);
		} catch (error) {
			this.log.w('Could not load earlier chat messages:', error);
		}
	}

	/** Whether the participant can reply to the message, on the same grounds as they can react to it. */
	canReplyTo(message: ChatMessage): boolean {
		return this.canReactTo(message);
	}

	/**
	 * What the quote above a reply shows, or `undefined` when the message replies to nothing or is deleted, which
	 * drops its `replyTo`. The original is looked for among the messages the chat shows, so an edited one quotes its
	 * current text; one that is not shown is in history not loaded yet unless there is none left to load.
	 */
	replyQuoteOf(message: ChatMessage): ReplyQuote | undefined {
		const { replyTo } = message;

		if (!replyTo || this.isDeleted(message)) return undefined;

		const state = this.stateOfMessage(message);
		const original = state.messageOf(replyTo.messageId, replyTo.participantIdentity);

		if (original) return { state: this.isDeleted(original) ? 'deleted' : 'shown', original };

		const historyEnded = !this.showsHistory() || (state.firstPageLoaded() && !state.hasEarlierMessages());

		return historyEnded
			? { state: 'unavailable' }
			: { state: 'earlier', name: this.nameOf(state, replyTo.participantIdentity) };
	}

	/** The name of a participant of the meeting, or of the sender of a message shown, if the browser knows it. */
	private nameOf(state: ChatChannelState, identity: string): string | undefined {
		if (identity === this.participantService.getMyIdentity()) return this.participantService.getMyName();

		return (
			this.remoteOf(identity)?.name ??
			state.messages().find((message) => message.identity === identity)?.participantName
		);
	}

	/**
	 * The connection dropped: notes where the panel stands, so what was sent meanwhile goes there once
	 * the history is loaded again, and what arrives until then raises no notice.
	 */
	connectionLost(): void {
		for (const state of this.states().values()) {
			state.clearTyping();

			if (this.reads(state.channel)) this.startGap(state);
		}
	}

	/**
	 * The connection came back, or the participant was granted `chatRead` again: loads the history from the
	 * newest until it reaches what the panel showed when the gap began, and puts what is new there.
	 */
	async connectionRestored(): Promise<void> {
		await Promise.all([...this.states().values()].map((state) => this.restoreGap(state)));
	}

	private async restoreGap(state: ChatChannelState): Promise<void> {
		const gap = state.gap;

		if (!gap || !this.reads(state.channel)) return;

		const epoch = this.epoch;

		try {
			const { missed, fetched, served } = await this.history.loadMissed(state.channel, gap);

			if (epoch !== this.epoch) return;

			state.fill(gap, missed, fetched, served);
			this.reapplyOwnChanges(state, fetched);
			served.deletions.forEach((_, key) => this.deletionReceived.next({ channel: state.channel, key }));
			served.fileDeletions.forEach((_, fileId) =>
				this.fileDeletionReceived.next({ channel: state.channel, fileId })
			);
		} catch (error) {
			this.log.w('Could not load the chat messages missed while disconnected:', error);
		} finally {
			if (state.gap === gap) state.gap = undefined;

			if (epoch === this.epoch) this.settleWaiting(state);
		}
	}

	/** Forgets the meeting's messages and its notices, so the next meeting starts with an empty chat. */
	clear(): void {
		this.epoch++;
		this.uploads.forEach((abort) => abort.abort());
		this.uploads.clear();
		this.leftoversDiscarded = undefined;
		this.all.reset();
		this.states.set(new Map([['all', this.all]]));
		this.reading.clear();
		this.held.clear();
		this.stopSending();
		this.typing.cancelAll();
		this.saveSocket.disconnect();
		this.tokenRenewedAfterForbidden = false;
		this.saveFailureWarned = false;
		this.notices.dismissWhere(() => true);
	}

	/** The participant starts reading a chat: its state is created if it is new, what was held shows and its history loads. */
	private chatAppears(channel: MeetChatChannel, inMeeting: boolean) {
		const state = this.stateOf(channel) ?? this.createState(channel);
		const held = this.held.get(channel) ?? [];

		this.reading.add(channel);
		this.held.delete(channel);

		for (const replay of held) replay();

		if (state.gap) {
			void this.restoreGap(state);
		} else if (inMeeting && this.showsHistory()) {
			void this.loadFirstPage(state);
		}
	}

	private createState(channel: MeetChatChannel): ChatChannelState {
		const state = new ChatChannelState(channel);

		this.states.update((states) => new Map(states).set(channel, state));

		return state;
	}

	/**
	 * The participant stops reading a chat. Losing `chatRead` is the start of a gap that granting it again closes, as a
	 * lost connection's is; any other chat is forgotten whole, with its notices.
	 */
	private chatDisappears(channel: MeetChatChannel) {
		if (!this.reading.delete(channel)) return;

		this.stateOf(channel)?.clearTyping();

		if (channel === 'all') {
			this.startGap(this.all);
			return;
		}

		this.discardDraftFiles(channel);
		this.states.update((states) => new Map([...states].filter(([entry]) => entry !== channel)));
		this.notices.dismissWhere((message) => channelOf(message) === channel);
	}

	private startGap(state: ChatChannelState) {
		if (state.gap || !this.showsHistory()) return;

		const identity = this.participantService.getMyIdentity();

		state.startGap(
			new Set(
				this.queue
					.messages()
					.filter((message) => channelOf(message) === state.channel)
					.map(({ messageId }) => messageKey(identity, messageId))
			)
		);
	}

	private append(state: ChatChannelState, message: ChatMessage, quiet: boolean) {
		state.append(message);

		if (quiet) return;

		this.newMessage.next(message);
	}

	/** Adds the notice of each participant who joined with another key, and one for all of those present at the join. */
	private noticeDifferentKeys(state: ChatChannelState, participants: DifferentKeyParticipant[]) {
		for (const { identity, presentAtJoin } of participants) {
			if (state.noticedDifferentKeys.has(identity)) continue;

			state.noticedDifferentKeys.add(identity);

			if (presentAtJoin && state.joinNoticed) continue;

			state.joinNoticed ||= presentAtJoin;
			this.append(
				state,
				{ isLocal: false, participantName: '', message: '', sentAt: Date.now(), notice: 'different-key' },
				true
			);
		}
	}

	/** The media server lists the participant as a reader of the chat, as the metadata it wrote says. */
	private isListedReaderOf(channel: MeetChatChannel): boolean {
		return channel === 'all' || this.participantService.localParticipant()?.chatAccessIn(channel).read === true;
	}

	/**
	 * Keeps what arrives for a chat that is not shown yet, to replay it when the chat appears. Nothing is kept for a chat
	 * the server does not list the participant as a reader of.
	 */
	private hold(channel: MeetChatChannel, replay: () => void) {
		if (this.isListedReaderOf(channel)) this.held.set(channel, [...(this.held.get(channel) ?? []), replay]);
	}

	/** The participant is no longer listed as a reader of a chat: what was held for it is never shown. */
	forgetHeldOfUnlistedChats(): void {
		for (const channel of this.held.keys()) {
			if (!this.isListedReaderOf(channel)) this.held.delete(channel);
		}
	}

	/** Shows a message in its chat, or holds it until the chat appears. */
	private receive(channel: MeetChatChannel, message: ChatMessage, forwarded: boolean) {
		const state = this.stateOf(channel);

		if (!state || !this.reads(channel)) {
			this.hold(channel, () => this.receive(channel, message, true));
			return;
		}

		if (message.identity !== undefined) state.setTyping(message.identity, false);

		if (state.shows(message)) return;

		const quiet = forwarded || state.gap !== undefined;
		this.append(state, message, quiet);

		if (!quiet && !this.isViewing(channel)) {
			state.markUnread(message);
			this.notify(state, message);
		}
	}

	/** Whether the panel is open on the chat. */
	private isViewing(channel: MeetChatChannel): boolean {
		return this.panelService.isChatPanelOpened() && this.activeChannel() === channel;
	}

	/**
	 * Raises the notice of a new message the participant is not reading: a message that mentions them raises the
	 * mention notice, and any other raises none while a mention notice is on screen or the panel is open, where it
	 * only counts.
	 */
	private notify(state: ChatChannelState, message: ChatMessage) {
		const mentioned = this.mentionsMe(message);

		if (!mentioned && (this.panelService.isChatPanelOpened() || this.notices.mentionOnScreen())) return;

		if (mentioned) {
			state.markUnreadMention(message);
			this.notices.announceMention(message, this.canSendTo(state.channel));
		} else {
			this.notices.announceMessage(message);
		}
	}

	private readers(channel: MeetChatChannel): string[] {
		return this.participantService
			.remoteParticipants()
			.filter((participant) => participant.chatAccessIn(channel).read)
			.map((participant) => participant.identity);
	}

	private localParticipantInfo(): MeetChatMessageSender {
		return participantInfo(
			this.participantService.getMyIdentity()!,
			this.participantService.getMyName(),
			this.participantService.getMyType()
		);
	}

	private localReactor(): MeetChatMessageReactionParticipant {
		return reactionParticipant(this.participantService.getMyIdentity()!, this.participantService.getMyName());
	}

	private async deliver(message: UnconfirmedMessage, sendToServer: boolean, epoch: number) {
		const channel = channelOf(message);
		const readers = this.readers(channel);

		if (readers.length > 0) {
			await this.participantService.sendText(message.text, {
				topic: chatTopicOf(channel, ChatTopicKind.MESSAGE),
				destinationIdentities: readers,
				attributes: attributesOf(message)
			});
		}

		if (epoch !== this.epoch) throw new Error('The meeting of the message is over');

		if (sendToServer) this.queue.send(message);
	}

	/** Delivers a change as a text stream, on the topic of its kind, to the participants who read the chat. */
	private async sendChange(change: PendingChange, identities: string[], attributes?: Record<string, string>) {
		if (identities.length === 0) return;

		const [kind, body] = streamOfChange(change);

		await this.participantService.sendText(body, {
			topic: chatTopicOf(channelOf(change), kind),
			destinationIdentities: identities,
			...(attributes && { attributes })
		});
	}

	/** Tells the readers of a chat whether this participant is typing in it; a failure is logged and forgotten. */
	private async sendTyping(channel: MeetChatChannel, typing: boolean) {
		const readers = this.readers(channel);

		if (readers.length === 0) return;

		try {
			await this.participantService.sendText(typingBody(typing), {
				topic: chatTopicOf(channel, ChatTopicKind.TYPING),
				destinationIdentities: readers
			});
		} catch (error) {
			this.log.w('Could not tell that the participant is typing:', error);
		}
	}

	/**
	 * Renews the room member token after the server closed the saving connection as forbidden, once until a
	 * connection opens again, which the new token opens. It calls `refreshToken` and never `updateTokenInMeeting`: a
	 * refusal leaves the participant in the meeting with the connection closed, and its fallback must not sign them
	 * out, which a participant being kicked would be.
	 */
	private async renewTokenAfterForbidden() {
		const roomId = this.meetingContext.roomId();

		if (this.tokenRenewedAfterForbidden || !roomId || !this.savesOverConnection()) return;

		this.tokenRenewedAfterForbidden = true;

		try {
			await this.roomMemberContext.refreshToken(roomId, { [HTTP_HEADERS.SKIP_AUTH_RECOVERY]: 'true' });
		} catch (error) {
			this.log.w('Could not renew the room member token to reopen the chat saving connection:', error);
		}
	}

	private warnSaveConnectionBlocked() {
		if (this.saveFailureWarned) return;

		this.saveFailureWarned = true;
		console.warn(
			`[OpenVidu Meet] The chat could not connect to ${this.saveSocket.endpoint()} to be saved. ` +
				'A proxy or network between this browser and OpenVidu Meet may be blocking WebSocket connections.'
		);
	}

	private stopSending() {
		this.hasSent.set(false);
		this.queue.drop();
	}

	private async loadFirstPage(state: ChatChannelState) {
		const epoch = this.epoch;

		try {
			await this.prependPage(state);
		} catch (error) {
			this.log.w('Could not load the chat history:', error);
		} finally {
			if (epoch === this.epoch) {
				state.setFirstPageLoaded();
				this.settleWaiting(state);
			}
		}
	}

	/** Tells that a message of a chat is deleted, and applies it as any change that arrives. */
	private receiveDeletion(
		channel: MeetChatChannel,
		messageId: string,
		sender: string | undefined,
		deletedBy: MeetChatMessageSender,
		deleteDate: number,
		quiet: boolean
	) {
		this.deletionReceived.next({ channel, key: messageKey(sender, messageId) });
		this.receiveChange(
			channel,
			(state, waitedQuiet) => this.applyDelete(state, messageId, sender, deletedBy, deleteDate, waitedQuiet),
			quiet
		);
	}

	/**
	 * Applies a change another participant made, or keeps it until the chat appears or the history it may belong to is in
	 * place.
	 */
	private receiveChange(
		channel: MeetChatChannel,
		apply: (state: ChatChannelState, quiet: boolean) => unknown,
		quiet: boolean
	) {
		const state = this.stateOf(channel);

		if (!state) {
			this.hold(channel, () => this.receiveChange(channel, apply, true));
			return;
		}

		const canRead = this.reads(channel);
		const historyPending = !canRead || state.gap !== undefined || !state.firstPageLoaded();

		if (this.showsHistory() && historyPending) {
			state.waiting.push((waitedQuiet) => apply(state, waitedQuiet));
		} else if (canRead) {
			apply(state, quiet);
		}
	}

	/** Applies the changes that waited for the history, in the order they arrived. */
	private settleWaiting(state: ChatChannelState) {
		const waiting = state.waiting;
		state.waiting = [];

		for (const apply of waiting) apply(true);
	}

	/**
	 * Applies a change to the message it names when the chat shows it.
	 *
	 * @returns Whether the message's reactions changed
	 */
	private applyReaction(
		state: ChatChannelState,
		{ messageId, sender, reaction, remove }: MeetChatReactionChange,
		participant: MeetChatMessageReactionParticipant,
		quiet: boolean
	): boolean {
		const target = state.messageOf(messageId, sender);

		if (!target || state.isDeleted(target)) return false;

		const before = state.reactionsOf(target);
		const after = withReaction(before, reaction, participant, remove);

		if (after === before) return false;

		state.setReactions(messageKey(sender, messageId), after);

		if (!quiet) this.reactionsChange.next(this.changedMessageOf(state, target));

		return true;
	}

	/**
	 * Applies an edit to the message the editor sent that the chat shows. An edit notifies nobody: new mentions only
	 * highlight the message.
	 *
	 * @returns Whether the text or the mentions of the message changed
	 */
	private applyEdit(
		state: ChatChannelState,
		messageId: string,
		sender: string,
		text: string,
		mentions: MeetChatMessageMention[],
		editDate: number,
		quiet: boolean
	): boolean {
		const target = state.messageOf(messageId, sender);

		if (!target || state.isDeleted(target)) return false;

		if (state.textOf(target) === text && sameMentions(state.mentionsOf(target), mentions)) return false;

		const editedAt = this.bounded(editDate, target.sentAt);

		state.setEdit(messageKey(sender, messageId), { text, editedAt, ...(mentions.length > 0 && { mentions }) });

		if (!quiet) this.messageUpdate.next(this.changedMessageOf(state, target));

		return true;
	}

	private changedMessageOf(state: ChatChannelState, message: ChatMessage): ChatMessageChanged {
		const mentions = state.mentionsOf(message);
		const editedAt = state.editedAtOf(message);
		const files = state.filesOf(message);

		return {
			message,
			text: state.textOf(message),
			...(files && { files }),
			...(mentions && { mentions }),
			...(editedAt !== undefined && { editedAt }),
			reactions: state.reactionsOf(message)
		};
	}

	/**
	 * Applies a deletion to the message of the sender that the chat shows: it loses its text, reactions and edit, and
	 * the notice and the unread count of it go.
	 *
	 * @returns Whether the message was deleted by this
	 */
	private applyDelete(
		state: ChatChannelState,
		messageId: string,
		sender: string | undefined,
		deletedBy: MeetChatMessageSender,
		deleteDate: number,
		quiet: boolean
	): boolean {
		const target = state.messageOf(messageId, sender);

		if (!target || state.isDeleted(target)) return false;

		const deletion = { deletedAt: this.bounded(deleteDate, target.sentAt), deletedBy };

		state.setDeletion(messageKey(sender, messageId), deletion);

		this.notices.dismissWhere((message) => message === target);

		if (!quiet) this.messageDelete.next({ message: target, deletion });

		return true;
	}

	/**
	 * Marks a file of a message as deleted, also of one the chat does not show, as a page being loaded may still bring it
	 * without the mark. The host is told of a message the chat shows, as it is now.
	 */
	private applyFileDelete(
		state: ChatChannelState,
		messageId: string,
		sender: string | undefined,
		fileId: string,
		deleteDate: number,
		quiet: boolean
	): void {
		const target = state.messageOf(messageId, sender);
		const file = target && state.filesOf(target)?.find((entry) => entry.fileId === fileId);

		if (target && (!file || file.deleteDate !== undefined || state.isDeleted(target))) return;

		state.setFileDeletion(fileId, deleteDate);

		if (target && !quiet) this.messageUpdate.next(this.changedMessageOf(state, target));
	}

	/**
	 * A date no earlier than `notBefore`, the meeting's start by default, and no later than this browser's estimate
	 * of the server's time, which it leaves unchanged when it is at most {@link DATE_TOLERANCE_MS} above.
	 */
	private bounded(date: number, notBefore = this.meetingStartDate() ?? date): number {
		const serverNow = Date.now() + this.roomMemberContext.serverTimeSkewMs();
		const atLeast = Math.max(date, notBefore);

		return atLeast > serverNow + DATE_TOLERANCE_MS ? serverNow : atLeast;
	}

	/**
	 * Puts the participant's own changes that the server has not confirmed back on top of what it served, and drops
	 * the ones of a message that is deleted.
	 */
	private reapplyOwnChanges(state: ChatChannelState, fetched: ChatMessage[]) {
		const keys = new Set(fetched.map(keyOf));

		for (const change of this.queue.changes()) {
			if (channelOf(change) !== state.channel || !keys.has(messageKey(change.sender, change.messageId))) continue;

			if (isReaction(change)) {
				if (!this.applyReaction(state, change, this.localReactor(), true)) this.dropIfDeleted(state, change);
			} else if (isEdit(change)) {
				const { messageId, sender, text, mentions, editDate } = change;

				if (!this.applyEdit(state, messageId, sender, text, mentions, editDate, true)) {
					this.dropIfDeleted(state, change);
				}
			} else {
				this.applyDelete(
					state,
					change.messageId,
					change.sender,
					this.localParticipantInfo(),
					change.deleteDate,
					true
				);
			}
		}
	}

	/** Stops keeping a change of a message that is deleted: the server would store nothing of it. */
	private dropIfDeleted(state: ChatChannelState, { changeId, messageId, sender }: PendingReaction | PendingEdit) {
		const target = state.messageOf(messageId, sender);

		if (target && state.isDeleted(target)) this.queue.release(changeId);
	}

	/** Puts a page of the history above the messages shown, unless the meeting ended while it loaded. */
	private async prependPage(state: ChatChannelState, pageToken?: string) {
		const epoch = this.epoch;

		state.setLoading(true);

		try {
			const { messages, next, ...served } = await this.history.fetchPage(state.channel, pageToken);

			if (epoch !== this.epoch) return;

			state.prepend(messages, served, next);
			this.reapplyOwnChanges(state, messages);
		} finally {
			if (epoch === this.epoch) state.setLoading(false);
		}
	}

	/** Answers the message of a mention notice in its chat: the mark goes and the message counts as read. */
	private async replyFromMentionNotice(message: ChatMessage, text: string): Promise<void> {
		const channel = channelOf(message);

		this.typing.cancel(channel);
		this.notices.dismissMention();
		this.stateOf(channel)?.clearUnreadMentions();
		this.stateOf(channel)?.markRead(message);

		if (this.canSendTo(channel)) {
			await this.sendMessage(
				text,
				{ messageId: message.messageId!, participantIdentity: message.identity! },
				undefined,
				channel
			);
		}
	}
}
