import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { Subject } from 'rxjs';
import {
	chatMessageIdOf,
	isChatMessageIdOf,
	isSenderlessChatMessageId,
	MEET_CHAT_SAVE_CREDENTIAL,
	MeetChatDeleteChange,
	MeetChatHistory,
	MeetChatEditChange,
	MeetChatHistoryMessage,
	MeetChatMessage,
	MeetChatMessageMention,
	MeetChatMessageParticipant,
	MeetChatMessageReaction,
	MeetChatMessageReactionParticipant,
	MeetChatMessageReplyTo,
	MeetChatReactionChange,
	MeetChatChangeMissing,
	MeetChatSaveConfirmation,
	MeetChatSaveMessageType,
	MeetChatSaveRequest,
	MeetChatStreamAttribute,
	MeetParticipantType,
	MeetReaction
} from '@openvidu-meet/typings';
import {
	ChatMessage,
	ChatSender,
	isBoundedString,
	isChatTextValid,
	MAX_CHAT_MESSAGE_LENGTH,
	mentionsFrom,
	normalizeChatText,
	sameMentions,
	withReaction
} from '../../models/chat.model';
import { DataTopic } from '../../models/data-topic.model';
import { PanelType } from '../../models/panel.model';
import {
	parseMeetingChatHistory,
	parseMeetingSavesChat,
	parseMeetingStartDate
} from '../../../utils/room-metadata.utils';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { PanelService } from '../panel/panel.service';
import { DifferentKeyParticipant, ParticipantService } from '../participant/participant.service';
import { HTTP_HEADERS } from '../../../../../shared/constants/http-headers.constants';
import { AssetsService } from '../../../../../shared/services/assets.service';
import { BrowserStorageService } from '../../../../../shared/services/browser-storage.service';
import { HttpService } from '../../../../../shared/services/http.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import type { NotificationOptions } from '../../../../../shared/models/notification.model';
import { NotificationService } from '../../../../../shared/services/notification.service';
import type { ILogger } from '../../../../../shared/models/logger.model';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { safeJsonParse } from '../../utils/utils';
import { ChatSaveWebSocketService } from '../../../services/websocket.service';

/** Long enough to reach the button it offers, which three seconds was not. */
const CHAT_NOTIFICATION_DURATION_MS = 5_000;
/**
 * How long the oldest unconfirmed message waits for the server's confirmation before it is sent again, and how
 * long the server has to announce a saving connection ready before it is taken for lost.
 */
const RESEND_AFTER_MS = 5_000;
/** Failed attempts in a row to open the saving connection after which the console says where it could not connect. */
const SAVE_ATTEMPTS_BEFORE_WARNING = 3;
const HISTORY_PAGE_SIZE = 20;
/** How far above its estimate of the server's time a browser leaves a date unchanged: the estimate lags by a request's latency. */
const DATE_TOLERANCE_MS = 5_000;
/** The newest unconfirmed messages a participant who starts reading the chat gets from their sender. */
export const MAX_FORWARDED_CHAT_MESSAGES = HISTORY_PAGE_SIZE;

interface ChatHistoryPage {
	items: MeetChatHistoryMessage[];
	pagination: { isTruncated: boolean; nextPageToken?: string; maxItems: number };
}

/** The reactions the server serves, by `messageKey` of the message that has them. */
type ServedReactions = ReadonlyMap<string, readonly MeetChatMessageReaction[]>;

/** The text and mentions of a message that was edited, and when. */
interface MessageEdit {
	text: string;
	mentions?: MeetChatMessageMention[];
	editedAt: number;
}

/** The edits the server serves, by `messageKey` of the message that has one. */
type ServedEdits = ReadonlyMap<string, MessageEdit>;

/** When a message was deleted, and by whom. */
export interface MessageDeletion {
	deletedAt: number;
	deletedBy: MeetChatMessageParticipant;
}

/** The deletions the server serves, by `messageKey` of the message that was deleted. */
type ServedDeletions = ReadonlyMap<string, MessageDeletion>;

/** What the server serves for the messages of a page of the history. */
interface Served {
	reactions: ServedReactions;
	edits: ServedEdits;
	deletions: ServedDeletions;
}

/** The messages of a page of the history, newest first, what the server serves for them and the token of the next older page. */
interface LoadedPage extends Served {
	messages: ChatMessage[];
	next?: string;
}

/** A message this participant sent that the server has not confirmed storing. */
interface UnconfirmedMessage {
	messageId: string;
	text: string;
	sendDate: number;
	replyTo?: MeetChatMessageReplyTo;
	mentions?: MeetChatMessageMention[];
}

/** A reaction change this participant made that the server has not confirmed storing. */
type PendingReaction = MeetChatReactionChange & { changeId: string };

/** An edit this participant made that the server has not confirmed storing, of the message `sender` sent. */
type PendingEdit = Required<MeetChatEditChange> & { sender: string };

/** A deletion this participant made that the server has not confirmed storing, of the message `sender` sent. */
type PendingDeletion = Required<MeetChatDeleteChange>;

/** A change to a message this participant made that the server has not confirmed storing. */
type PendingChange = PendingReaction | PendingEdit | PendingDeletion;

/** What the server has not confirmed storing, in the order it was made. */
type Unconfirmed = UnconfirmedMessage | PendingChange;

/** The reactions of a message after a change that was applied and emitted. */
export interface ChatReactionsChanged {
	messageId: string;
	/** The meeting the message was sent in; absent for the current meeting's messages. */
	meetingId?: string;
	reactions: readonly MeetChatMessageReaction[];
}

/** The message after a deletion that was applied and emitted, with when and by whom. */
export interface ChatMessageDeleted {
	message: ChatMessage;
	deletion: MessageDeletion;
}

/** The message after an edit that was applied and emitted, with what the browser shows of it. */
export interface ChatMessageEdited {
	message: ChatMessage;
	text: string;
	mentions?: MeetChatMessageMention[];
	editedAt: number;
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

/** What the panel showed when the connection was lost: where the messages missed meanwhile go, and what to look for. */
interface ConnectionGap {
	after?: ChatMessage;
	shown: Set<string>;
}

/** The `[messageId, identity]` pairs this browser sent in a room's current meeting. */
interface SentMessages {
	meetingId: string;
	sent: [string, string][];
}

const messageKey = (identity: string | undefined, messageId: string): string => `${identity}|${messageId}`;

const keyOf = (message: ChatMessage): string | undefined =>
	message.messageId === undefined ? undefined : messageKey(message.identity, message.messageId);

const reactionParticipant = (
	participantIdentity: string,
	participantName?: string
): MeetChatMessageReactionParticipant =>
	participantName ? { participantIdentity, participantName } : { participantIdentity };

const participantInfo = (
	participantIdentity: string,
	participantName?: string,
	type: MeetParticipantType = MeetParticipantType.ANONYMOUS
): MeetChatMessageParticipant => ({
	participantIdentity,
	...(participantName && { participantName }),
	type
});

const replyAttributesOf = ({ messageId, participantIdentity }: MeetChatMessageReplyTo): Record<string, string> => ({
	[MeetChatStreamAttribute.REPLY_TO_MESSAGE_ID]: messageId,
	[MeetChatStreamAttribute.REPLY_TO_PARTICIPANT_IDENTITY]: participantIdentity
});

/** The attributes of the text stream a message travels in. */
const attributesOf = ({ messageId, sendDate, replyTo, mentions }: UnconfirmedMessage): Record<string, string> => ({
	[MeetChatStreamAttribute.MESSAGE_ID]: messageId,
	[MeetChatStreamAttribute.SEND_DATE]: String(sendDate),
	...(replyTo && replyAttributesOf(replyTo)),
	...(mentions?.length ? { [MeetChatStreamAttribute.MENTIONS]: JSON.stringify(mentions) } : {})
});

/** The message a text stream replies to, when its attributes name one well. */
const replyToOf = (attributes: Record<string, string>): MeetChatMessageReplyTo | undefined => {
	const messageId = attributes[MeetChatStreamAttribute.REPLY_TO_MESSAGE_ID];
	const participantIdentity = attributes[MeetChatStreamAttribute.REPLY_TO_PARTICIPANT_IDENTITY];

	return isBoundedString(participantIdentity) &&
		typeof messageId === 'string' &&
		(isChatMessageIdOf(messageId, participantIdentity) || isSenderlessChatMessageId(messageId))
		? { messageId, participantIdentity }
		: undefined;
};

/** The mentions a text stream carries, when its attributes hold a well-formed list of them. */
const mentionsOfAttributes = (attributes: Record<string, string>): MeetChatMessageMention[] | undefined =>
	mentionsFrom(safeJsonParse(attributes[MeetChatStreamAttribute.MENTIONS]));

/** A date a stream or a change carries, as a number or a decimal string, or `fallback` when it holds none. */
const dateOf = (value: unknown, fallback: number): number =>
	(typeof value === 'number' || typeof value === 'string') && value !== '' && Number.isFinite(Number(value))
		? Number(value)
		: fallback;

const NO_REACTIONS: readonly MeetChatMessageReaction[] = [];

const isPendingChange = (item: Unconfirmed): item is PendingChange => 'changeId' in item;

const isReaction = (change: PendingChange): change is PendingReaction => 'reaction' in change;

const isEdit = (change: PendingChange): change is PendingEdit => 'text' in change;

const idOf = (item: Unconfirmed): string => (isPendingChange(item) ? item.changeId : item.messageId);

const sameTarget = (a: PendingChange, b: PendingChange): boolean =>
	a.messageId === b.messageId && a.sender === b.sender;

const isReactionChange = (change: unknown): change is MeetChatReactionChange => {
	const { messageId, sender, reaction, remove } = (change ?? {}) as Partial<MeetChatReactionChange>;

	return (
		typeof messageId === 'string' &&
		typeof sender === 'string' &&
		typeof remove === 'boolean' &&
		Object.values(MeetReaction).includes(reaction as MeetReaction)
	);
};

const isEditChange = (change: unknown): change is MeetChatEditChange => {
	const { messageId, text } = (change ?? {}) as Partial<MeetChatEditChange>;

	return typeof messageId === 'string' && typeof text === 'string' && isChatTextValid(text);
};

const isDeleteChange = (change: unknown): change is MeetChatDeleteChange => {
	const { messageId, sender } = (change ?? {}) as Partial<MeetChatDeleteChange>;

	return typeof messageId === 'string' && typeof sender === 'string';
};

/** A copy of the map where each key holds what `served` holds for it, or nothing when it holds nothing. */
const withServed = <T>(map: ReadonlyMap<string, T>, keys: string[], served: ReadonlyMap<string, T>) => {
	const next = new Map(map);

	for (const key of keys) {
		const value = served.get(key);

		if (value) next.set(key, value);
		else next.delete(key);
	}

	return next;
};

/** A copy of the map without the key. */
const without = <T>(map: ReadonlyMap<string, T>, key: string) => new Map([...map].filter(([entry]) => entry !== key));

/** Sets the reactions of a message in a map, or removes them when it has none. */
const setReactions = (
	map: Map<string, readonly MeetChatMessageReaction[]>,
	key: string,
	reactions: readonly MeetChatMessageReaction[] | undefined
) => (reactions && reactions.length > 0 ? map.set(key, reactions) : map.delete(key));

/**
 * @internal
 */
@Service()
export class ChatService {
	private readonly participantService = inject(ParticipantService);
	private readonly panelService = inject(PanelService);
	private readonly uiConfig = inject(MeetingUiConfigService);
	private readonly notificationService = inject(NotificationService);
	private readonly assets = inject(AssetsService);
	private readonly meetingLiveKit = inject(MeetingLiveKitService);
	private readonly meetingContext = inject(MeetingContextService);
	private readonly httpService = inject(HttpService);
	private readonly saveSocket = inject(ChatSaveWebSocketService);
	private readonly roomMemberContext = inject(RoomMemberContextService);
	private readonly storage = inject(BrowserStorageService);
	private log: ILogger = inject(LoggerService).get('ChatService');

	private readonly messages = signal<ChatMessage[]>([]);
	private readonly nextPageToken = signal<string | undefined>(undefined);
	private readonly loadingPage = signal(false);
	private readonly reactionMap = signal<ServedReactions>(new Map());
	private readonly editMap = signal<ServedEdits>(new Map());
	private readonly deleteMap = signal<ServedDeletions>(new Map());
	private readonly firstPageLoaded = signal(false);
	/** The messages that mention the participant that arrived while the chat was closed, until it opens or they reply. */
	private readonly unreadMentions = signal<readonly ChatMessage[]>([]);

	/** The messages shown, by sender and id. */
	private readonly messagesByKey = computed(() => {
		const index = new Map<string, ChatMessage>();

		for (const message of this.messages()) {
			const key = keyOf(message);

			if (key !== undefined && !index.has(key)) index.set(key, message);
		}

		return index;
	});

	/** The messages of the chat, in the order they are shown. */
	readonly chatMessages = this.messages.asReadonly();
	/** Whether a page of the history is loading, the first one included. */
	readonly loadingHistory = this.loadingPage.asReadonly();
	/**
	 * Whether the participant may send a message: the chat is readable and its input enabled, which
	 * `chatRead` and `chatWrite` turn on.
	 */
	readonly canSend = computed(() => this.uiConfig.chatPanelButtonSignal() && this.uiConfig.chatInputEnabledSignal());
	/** Whether an unread message, one that is not deleted, mentions the participant: the chat button's mark. */
	readonly hasUnreadMention = computed(() => this.unreadMentions().some((message) => !this.isDeleted(message)));
	/** Whether the history holds messages older than the ones shown. */
	readonly hasEarlierMessages = computed(() => this.nextPageToken() !== undefined);
	/** The reactions of the messages shown, by message: read them through {@link reactionsOf}. */
	readonly reactions = this.reactionMap.asReadonly();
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
	private readonly reactionsChange = new Subject<ChatReactionsChanged>();
	/** The reactions of a message after each change applied live, the participant's own included. */
	readonly reactionsChanged$ = this.reactionsChange.asObservable();
	private readonly messageEdit = new Subject<ChatMessageEdited>();
	/** Each message after an edit applied live, the participant's own included. */
	readonly messageEdited$ = this.messageEdit.asObservable();
	private readonly messageDelete = new Subject<ChatMessageDeleted>();
	/** Each message after a deletion applied live, the participant's own included. */
	readonly messageDeleted$ = this.messageDelete.asObservable();

	private messageSound?: HTMLAudioElement;
	private shownId: number | undefined;
	/** The message the notice on screen announces. */
	private announced?: ChatMessage;
	/** The mention notice, apart from the new-message one, its message and whether it offers a field to reply. */
	private mentionNotice?: { id: number; message: ChatMessage; canReply: boolean };
	private unconfirmed: Unconfirmed[] = [];
	private resendTimer?: ReturnType<typeof setTimeout>;
	/** Changes whose message the server has not stored yet, sent again one at a time. */
	private parked: PendingChange[] = [];
	/** The parked change on the server alone, awaiting its answer. */
	private probe?: PendingChange;
	private parkedTimer?: ReturnType<typeof setTimeout>;
	/** Changes received before the history they may belong to is in place, applied quietly once it is. */
	private waiting: ((quiet: boolean) => unknown)[] = [];
	/** Messages that arrived before the participant's chat appeared. */
	private held: ChatMessage[] = [];
	private gap?: ConnectionGap;
	private readingChat = false;
	private noticedDifferentKeys = new Set<string>();
	private joinNoticed = false;
	/** Changes when the meeting ends, so an answer that arrives later is discarded. */
	private epoch = 0;
	private tokenRenewedAfterForbidden = false;
	private saveFailureWarned = false;

	private readonly chatAppearsEffect = effect(() => {
		const canRead = this.uiConfig.chatPanelButtonSignal();
		const inMeeting = this.meetingLiveKit.isSessionActive();

		untracked(() => {
			if (!canRead) {
				this.chatDisappears();
				return;
			}

			this.readingChat = true;
			this.showHeldMessages();

			if (this.gap) {
				void this.connectionRestored();
			} else if (inMeeting && this.showsHistory()) {
				void this.loadFirstPage();
			}
		});
	});
	private readonly differentKeyEffect = effect(() => {
		const participants = this.participantService.differentKeyParticipants();
		const canRead = this.uiConfig.chatPanelButtonSignal();

		if (canRead) untracked(() => this.noticeDifferentKeys(participants));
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
	private readonly unconfirmedLimitEffect = effect(() => {
		if (!this.canSend()) {
			untracked(() => this.stopSending());
		}
	});
	/** The mention notice on screen has its field to reply only while the participant can send. */
	private readonly mentionNoticeReplyEffect = effect(() => {
		const canReply = this.canSend();

		untracked(() => {
			const notice = this.mentionNotice;

			if (notice && notice.canReply !== canReply) {
				notice.canReply = canReply;
				this.notificationService.updateNotification(notice.id, this.mentionNoticeOf(notice.message, canReply));
			}
		});
	});
	/** Opening the chat shows the mentions: the notice closes and the mark goes. */
	private readonly chatOpenedEffect = effect(() => {
		if (this.panelService.isChatPanelOpened()) untracked(() => this.clearMentions());
	});

	constructor() {
		this.saveSocket.messages$(MeetChatSaveMessageType.READY).subscribe(() => {
			this.tokenRenewedAfterForbidden = false;
			this.probe = undefined;

			if (this.unconfirmed.length === 0) this.saveSocket.answered();

			this.sendOldest();
		});
		this.saveSocket.messages$<MeetChatSaveConfirmation>(MeetChatSaveMessageType.SAVED).subscribe((confirmation) => {
			this.saveSocket.answered();
			this.release('changeId' in confirmation ? confirmation.changeId : confirmation.messageId);
		});
		this.saveSocket.messages$<MeetChatChangeMissing>(MeetChatSaveMessageType.MISSING).subscribe(({ changeId }) => {
			this.saveSocket.answered();
			this.park(changeId);
		});
	}

	/**
	 * Adds a message from a remote participant. A participant whose chat is not shown yet gets nothing
	 * until it appears, and then no notice or sound either, like for a message forwarded because it was
	 * still unconfirmed when they started reading.
	 *
	 * @param message
	 * @param sender
	 * @param attributes The attributes of the text stream the message came in
	 * @param streamDate The time the stream header carries, the date of a message whose sender sent none
	 */
	addRemoteMessage(
		message: string,
		sender: ChatSender,
		attributes: Record<string, string> = {},
		streamDate = Date.now()
	): void {
		const messageId = attributes[MeetChatStreamAttribute.MESSAGE_ID];

		if (typeof messageId !== 'string' || !isChatMessageIdOf(messageId, sender.identity)) {
			this.log.w('Discarding a chat message whose id is not that of its sender', sender.identity);
			return;
		}

		const replyTo = replyToOf(attributes);
		const mentions = mentionsOfAttributes(attributes);
		const received: ChatMessage = {
			isLocal: false,
			participantName: sender.name || sender.identity || 'Unknown',
			message,
			sentAt: this.bounded(dateOf(attributes[MeetChatStreamAttribute.SEND_DATE], streamDate)),
			messageId,
			identity: sender.identity,
			type: sender.type,
			...(replyTo && { replyTo }),
			...(mentions && { mentions })
		};

		this.receive(received, attributes[MeetChatStreamAttribute.FORWARDED] === 'true');
	}

	/**
	 * Adds a message the integrator sent through the REST API, shown once however many times it arrives, live
	 * or from the history. As for {@link addRemoteMessage}, a participant whose chat is not shown yet gets it
	 * when it appears.
	 */
	addSystemMessage({ messageId, text, sendDate }: MeetChatMessage): void {
		this.receive(
			{ isLocal: false, participantName: '', message: text, sentAt: sendDate, messageId, system: true },
			false
		);
	}

	/**
	 * Sends a chat message as a text stream to the participants holding `chatRead`, so the media server
	 * never delivers it to anyone else, even when the meeting is encrypted. In a meeting that saves its
	 * chat it also goes to the server, which confirms it once stored; until then it is kept to be sent again.
	 *
	 * @param message The message text to send
	 * @param replyTo The message it replies to, if any
	 * @param mentions Who it mentions, if anyone
	 * @returns The message appended to the chat, `undefined` when the text is blank
	 */
	async sendMessage(
		message: string,
		replyTo?: MeetChatMessageReplyTo,
		mentions?: MeetChatMessageMention[]
	): Promise<ChatMessage | undefined> {
		const plainTextMessage = normalizeChatText(message);

		if (plainTextMessage !== '') {
			try {
				const identity = this.participantService.getMyIdentity()!;
				const messageId = chatMessageIdOf(identity, crypto.randomUUID());
				const saves = this.savesChat();
				const mentioned = mentionsFrom(mentions);
				const sent: UnconfirmedMessage = {
					messageId,
					text: plainTextMessage,
					sendDate: Date.now(),
					...(replyTo && { replyTo }),
					...(mentioned && { mentions: mentioned })
				};

				const sendToServer = saves && this.serverIsIdle();

				if (saves) {
					this.keepUntilConfirmed(sent);
					this.hasSent.set(true);
				}

				try {
					await this.deliver(sent, sendToServer);
				} catch (error) {
					if (saves) this.release(messageId);

					throw error;
				}

				const appended: ChatMessage = {
					isLocal: true,
					participantName: this.participantService.getMyName()!,
					message: plainTextMessage,
					sentAt: this.bounded(sent.sendDate),
					messageId,
					identity,
					type: this.participantService.getMyType(),
					...(replyTo && { replyTo }),
					...(mentioned && { mentions: mentioned })
				};
				this.append(appended, false);

				if (saves) await this.rememberSent(messageId, identity);

				return appended;
			} catch (error) {
				this.log.e('Error sending chat message:', error);
				throw error;
			}
		}

		return undefined;
	}

	/** The reactions of a message, in the order each was first added. */
	reactionsOf(message: ChatMessage): readonly MeetChatMessageReaction[] {
		const key = keyOf(message);

		return (key !== undefined && this.reactionMap().get(key)) || NO_REACTIONS;
	}

	/** The text of a message: the one it was sent with, or the one of its last edit; none once it is deleted. */
	textOf(message: ChatMessage): string {
		if (this.isDeleted(message)) return '';

		const key = keyOf(message);

		return (key !== undefined && this.editMap().get(key)?.text) || message.message;
	}

	/** Who the message mentions: the ones it was sent with, or the ones of its last edit; none once it is deleted. */
	mentionsOf(message: ChatMessage): readonly MeetChatMessageMention[] | undefined {
		if (this.isDeleted(message)) return undefined;

		const key = keyOf(message);
		const edit = key === undefined ? undefined : this.editMap().get(key);

		return edit ? edit.mentions : message.mentions;
	}

	/** Whether the message, sent by another participant, mentions the local one, by name or with the whole meeting. */
	mentionsMe(message: ChatMessage): boolean {
		const me = this.participantService.getMyIdentity();

		return (
			!message.isLocal &&
			(this.mentionsOf(message) ?? []).some(
				(mention) => mention.type === 'meeting' || mention.participantIdentity === me
			)
		);
	}

	/** When and by whom the message was deleted, or `undefined` when it was not. */
	deletionOf(message: ChatMessage): MessageDeletion | undefined {
		const key = keyOf(message);

		return key === undefined ? undefined : this.deleteMap().get(key);
	}

	/** Whether the message was deleted. */
	isDeleted(message: ChatMessage): boolean {
		return this.deletionOf(message) !== undefined;
	}

	/** The translation key of what a deleted message reads, which tells its author's deletion from a moderator's. */
	deletionTextKeyOf(message: ChatMessage): string | undefined {
		const deletion = this.deletionOf(message);

		if (!deletion) return undefined;

		return deletion.deletedBy.participantIdentity === message.identity
			? 'PANEL.CHAT.DELETED'
			: 'PANEL.CHAT.DELETED_BY_MODERATOR';
	}

	/** When the message was last edited, in milliseconds since epoch, or `undefined` when it never was. */
	editedAtOf(message: ChatMessage): number | undefined {
		const key = keyOf(message);

		return key === undefined ? undefined : this.editMap().get(key)?.editedAt;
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
		return this.canSend() && message.identity !== undefined && !this.isDeleted(message);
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
	 * @param change What the text stream of the change carried
	 * @param reactor The participant the stream came from, who is the one reacting
	 * @param forwarded Whether the change came forwarded because it was still unconfirmed when this participant
	 * started reading
	 */
	addRemoteReaction(change: unknown, reactor: ChatSender, forwarded = false): void {
		if (!isReactionChange(change)) return;

		const participant = reactionParticipant(reactor.identity, reactor.name);

		this.receiveChange((quiet) => this.applyReaction(change, participant, quiet), forwarded);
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
			sender: message.identity!,
			reaction,
			remove
		};

		if (!this.applyReaction(change, this.localReactor(), false)) return;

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

		if (!this.applyEdit(messageId!, sender!, normalized, mentioned, editDate, false)) return;

		await this.publish(
			{
				changeId: crypto.randomUUID(),
				messageId: messageId!,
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

		if (!this.applyDelete(messageId!, sender!, this.localParticipantInfo(), deleteDate, false)) return;

		await this.publish(
			{ changeId: crypto.randomUUID(), messageId: messageId!, sender: sender!, deleteDate },
			'a deletion'
		);
	}

	/**
	 * Keeps a change this participant made until the server confirms it, delivers it to the participants holding
	 * `chatRead` and, in a meeting that saves its chat, sends it to the server.
	 */
	private async publish(change: PendingChange, what: string): Promise<void> {
		const saves = this.savesChat();
		const sendToServer = saves && this.keepChange(change);

		if (saves) this.hasSent.set(true);

		try {
			await this.sendChange(change, this.readers());
		} catch (error) {
			this.log.w(`Could not deliver ${what} to the participants:`, error);
		}

		if (sendToServer) this.sendCopy(change);
	}

	/**
	 * Adds an edit another participant made, to the message it names once the chat shows it. An edit that is not
	 * well formed, or names a message the editor did not send or the chat does not show, is dropped.
	 *
	 * @param change What the text stream of the edit carried
	 * @param editor The participant the stream came from, who is the one editing
	 * @param forwarded Whether the edit came forwarded because it was still unconfirmed when this participant
	 * started reading
	 * @param streamDate The time the stream header carries, the date of an edit its editor sent none for
	 */
	addRemoteEdit(change: unknown, editor: ChatSender, forwarded = false, streamDate = Date.now()): void {
		if (!isEditChange(change)) return;

		const mentions = mentionsFrom(change.mentions) ?? [];
		const editDate = dateOf(change.editDate, streamDate);

		this.receiveChange(
			(quiet) => this.applyEdit(change.messageId, editor.identity, change.text, mentions, editDate, quiet),
			forwarded
		);
	}

	/**
	 * Adds a deletion another participant made, to the message it names once the chat shows it. A deletion that is not
	 * well formed, names a message the chat does not show or, unless it is of the deleter's own message, comes from
	 * someone who does not hold `chatAdmin`, is dropped.
	 *
	 * @param change What the text stream of the deletion carried
	 * @param deleter The participant the stream came from, who is the one deleting
	 * @param forwarded Whether the deletion came forwarded because it was still unconfirmed when this participant
	 * started reading
	 * @param streamDate The time the stream header carries, the date of a deletion its deleter sent none for
	 */
	addRemoteDelete(change: unknown, deleter: ChatSender, forwarded = false, streamDate = Date.now()): void {
		if (!isDeleteChange(change) || (change.sender !== deleter.identity && !deleter.canAdminChat)) return;

		const deletedBy = participantInfo(deleter.identity, deleter.name, deleter.type);
		const deleteDate = dateOf(change.deleteDate, streamDate);

		this.receiveChange(
			(quiet) => this.applyDelete(change.messageId, change.sender, deletedBy, deleteDate, quiet),
			forwarded
		);
	}

	/**
	 * Delivers the messages and changes (reactions, edits and deletions) still unconfirmed, the newest
	 * {@link MAX_FORWARDED_CHAT_MESSAGES} of each, to a participant who starts reading the chat, since they never
	 * received them.
	 */
	async forwardUnconfirmedTo(identity: string): Promise<void> {
		if (!this.showsHistory()) return;

		const forwarded = { [MeetChatStreamAttribute.FORWARDED]: 'true' };
		const messages = this.unconfirmed.filter((item): item is UnconfirmedMessage => !isPendingChange(item));
		const changes = this.unconfirmedChanges();

		try {
			for (const message of messages.slice(-MAX_FORWARDED_CHAT_MESSAGES)) {
				await this.participantService.sendText(message.text, {
					topic: DataTopic.CHAT,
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

	/** Loads the next older page of the history. */
	async loadEarlier(): Promise<void> {
		const token = this.nextPageToken();

		if (token === undefined || this.loadingPage()) return;

		try {
			await this.prependPage(token);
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

		const original = this.messageOf(replyTo.messageId, replyTo.participantIdentity);

		if (original) return { state: this.isDeleted(original) ? 'deleted' : 'shown', original };

		const historyEnded = !this.showsHistory() || (this.firstPageLoaded() && !this.hasEarlierMessages());

		return historyEnded
			? { state: 'unavailable' }
			: { state: 'earlier', name: this.nameOf(replyTo.participantIdentity) };
	}

	/** The name of a participant of the meeting, or of the sender of a message shown, if the browser knows it. */
	private nameOf(identity: string): string | undefined {
		if (identity === this.participantService.getMyIdentity()) return this.participantService.getMyName();

		return (
			this.participantService.remoteParticipants().find((participant) => participant.identity === identity)
				?.name ?? this.messages().find((message) => message.identity === identity)?.participantName
		);
	}

	/**
	 * The connection dropped: notes where the panel stands, so what was sent meanwhile goes there once
	 * the history is loaded again, and what arrives until then raises no notice.
	 */
	connectionLost(): void {
		if (this.uiConfig.chatPanelButtonSignal()) this.startGap();
	}

	/**
	 * The connection came back, or the participant was granted `chatRead` again: loads the history from the
	 * newest until it reaches what the panel showed when the gap began, and puts what is new there.
	 */
	async connectionRestored(): Promise<void> {
		const gap = this.gap;

		if (!gap || !this.uiConfig.chatPanelButtonSignal()) return;

		const epoch = this.epoch;

		try {
			const { missed, fetched, served } = await this.loadMissed(gap);

			if (epoch !== this.epoch) return;

			this.messages.update((shown) => {
				const at = gap.after ? shown.indexOf(gap.after) + 1 : 0;

				return [...shown.slice(0, at), ...this.notShown(missed, shown), ...shown.slice(at)];
			});
			this.serve(fetched, served);
			this.reapplyOwnChanges(fetched);
		} catch (error) {
			this.log.w('Could not load the chat messages missed while disconnected:', error);
		} finally {
			if (this.gap === gap) this.gap = undefined;

			if (epoch === this.epoch) this.settleWaiting();
		}
	}

	/** Forgets the meeting's messages and its notices, so the next meeting starts with an empty chat. */
	clear(): void {
		this.epoch++;
		this.messages.set([]);
		this.reactionMap.set(new Map());
		this.editMap.set(new Map());
		this.deleteMap.set(new Map());
		this.waiting = [];
		this.firstPageLoaded.set(false);
		this.nextPageToken.set(undefined);
		this.loadingPage.set(false);
		this.noticedDifferentKeys.clear();
		this.joinNoticed = false;
		this.held = [];
		this.gap = undefined;
		this.readingChat = false;
		this.stopSending();
		this.saveSocket.disconnect();
		this.tokenRenewedAfterForbidden = false;
		this.saveFailureWarned = false;
		this.dismissAnnouncement();
		this.clearMentions();
	}

	/** Losing `chatRead` is the start of a gap that granting it again closes, as a lost connection's is. */
	private chatDisappears() {
		if (!this.readingChat) return;

		this.readingChat = false;
		this.startGap();
	}

	private startGap() {
		if (this.gap || !this.showsHistory()) return;

		const identity = this.participantService.getMyIdentity();
		const unconfirmed = new Set(
			this.unconfirmed
				.filter((item) => !isPendingChange(item))
				.map(({ messageId }) => messageKey(identity, messageId))
		);
		const shown = this.messages();

		this.gap = {
			after: shown.at(-1),
			shown: new Set(shown.map(keyOf).filter((key): key is string => key !== undefined && !unconfirmed.has(key)))
		};
	}

	private append(message: ChatMessage, quiet: boolean) {
		this.messages.update((shown) => [...shown, message]);

		if (quiet) return;

		this.newMessage.next(message);
	}

	/** Adds the notice of each participant who joined with another key, and one for all of those present at the join. */
	private noticeDifferentKeys(participants: DifferentKeyParticipant[]) {
		for (const { identity, presentAtJoin } of participants) {
			if (this.noticedDifferentKeys.has(identity)) continue;

			this.noticedDifferentKeys.add(identity);

			if (presentAtJoin && this.joinNoticed) continue;

			this.joinNoticed ||= presentAtJoin;
			this.append(
				{ isLocal: false, participantName: '', message: '', sentAt: Date.now(), notice: 'different-key' },
				true
			);
		}
	}

	private receive(message: ChatMessage, forwarded: boolean) {
		if (!this.uiConfig.chatPanelButtonSignal()) {
			this.held.push(message);
			return;
		}

		const key = keyOf(message);

		if (key !== undefined && this.messagesByKey().has(key)) return;

		const quiet = forwarded || this.gap !== undefined;
		this.append(message, quiet);

		if (!quiet && !this.panelService.isChatPanelOpened()) this.notify(message);
	}

	/**
	 * Raises the notice of a new message with the chat closed: a message that mentions the participant raises the
	 * mention notice, and any other raises none while a mention notice is on screen, where it only counts.
	 */
	private notify(message: ChatMessage) {
		const mentioned = this.mentionsMe(message);

		if (!mentioned && this.mentionNoticeOnScreen()) return;

		if (mentioned) this.announceMention(message);
		else this.announceMessage(message);

		this.playMessageSound();
	}

	private showHeldMessages() {
		const held = this.held;
		this.held = [];

		for (const message of held) this.receive(message, true);
	}

	private readers(): string[] {
		return this.participantService
			.remoteParticipants()
			.filter((participant) => participant.canReadChat)
			.map((participant) => participant.identity);
	}

	private localParticipantInfo(): MeetChatMessageParticipant {
		return participantInfo(
			this.participantService.getMyIdentity()!,
			this.participantService.getMyName(),
			this.participantService.getMyType()
		);
	}

	private localReactor(): MeetChatMessageReactionParticipant {
		return reactionParticipant(this.participantService.getMyIdentity()!, this.participantService.getMyName());
	}

	private async deliver(message: UnconfirmedMessage, sendToServer: boolean) {
		const readers = this.readers();

		if (readers.length > 0) {
			await this.participantService.sendText(message.text, {
				topic: DataTopic.CHAT,
				destinationIdentities: readers,
				attributes: attributesOf(message)
			});
		}

		if (sendToServer) this.sendCopy(message);
	}

	/** Delivers a change as a text stream, on the topic of its kind, to the participants who read the chat. */
	private async sendChange(change: PendingChange, identities: string[], attributes?: Record<string, string>) {
		if (identities.length === 0) return;

		const [topic, body] = isReaction(change)
			? [
					DataTopic.CHAT_REACTION,
					{
						messageId: change.messageId,
						sender: change.sender,
						reaction: change.reaction,
						remove: change.remove
					} satisfies MeetChatReactionChange
				]
			: isEdit(change)
				? [
						DataTopic.CHAT_EDIT,
						{
							messageId: change.messageId,
							text: change.text,
							mentions: change.mentions,
							editDate: change.editDate
						} satisfies MeetChatEditChange
					]
				: [
						DataTopic.CHAT_DELETE,
						{
							messageId: change.messageId,
							sender: change.sender,
							deleteDate: change.deleteDate
						} satisfies MeetChatDeleteChange
					];

		await this.participantService.sendText(JSON.stringify(body), {
			topic,
			destinationIdentities: identities,
			...(attributes && { attributes })
		});
	}

	private sendCopy(item: Unconfirmed) {
		if (!isPendingChange(item)) {
			this.saveSocket.send(MeetChatSaveMessageType.SAVE, item satisfies MeetChatSaveRequest);
		} else if (isReaction(item)) {
			this.saveSocket.send(MeetChatSaveMessageType.REACT, item satisfies MeetChatReactionChange);
		} else if (isEdit(item)) {
			const { changeId, messageId, text, mentions, editDate } = item;

			this.saveSocket.send(MeetChatSaveMessageType.EDIT, {
				changeId,
				messageId,
				text,
				mentions,
				editDate
			} satisfies MeetChatEditChange);
		} else {
			this.saveSocket.send(MeetChatSaveMessageType.DELETE, item satisfies MeetChatDeleteChange);
		}
	}

	/** The changes the server has not confirmed, the parked ones last. */
	private unconfirmedChanges(): PendingChange[] {
		return [...this.unconfirmed.filter(isPendingChange), ...this.parked];
	}

	/** Whether the server has no frame of this participant to answer, so the next one can go at once. */
	private serverIsIdle(): boolean {
		return this.unconfirmed.length === 0 && !this.probe;
	}

	private keepUntilConfirmed(item: Unconfirmed) {
		this.unconfirmed.push(item);

		if (this.unconfirmed.length === 1) this.armResend();
	}

	/**
	 * Keeps a change until the server confirms it. It waits parked, unsent, behind a change of the same
	 * message that is parked, so the server applies them in the order they were made.
	 *
	 * @returns Whether the change is to be sent to the server now
	 */
	private keepChange(change: PendingChange): boolean {
		if (this.parked.some((parked) => sameTarget(parked, change))) {
			this.parked.push(change);
			return false;
		}

		const idle = this.serverIsIdle();

		this.keepUntilConfirmed(change);

		return idle;
	}

	/** Stops keeping what the server confirmed, and when it was the one on the server the next one goes. */
	private release(id: string) {
		const parked = this.parked.findIndex(({ changeId }) => changeId === id);

		if (parked !== -1) {
			this.parked.splice(parked, 1);

			if (this.probe?.changeId === id) this.probeAnswered();

			return;
		}

		const index = this.unconfirmed.findIndex((unconfirmed) => idOf(unconfirmed) === id);

		if (index === -1) return;

		this.unconfirmed.splice(index, 1);
		this.armResend();

		if (index === 0) this.sendOldest();
	}

	/**
	 * The server has not stored the message of a change. The change leaves the queue, with the later changes of
	 * that message, for the parked ones, so the participant's own messages go on; and one that was a retry
	 * goes behind the other parked ones.
	 */
	private park(changeId: string) {
		const queued = this.unconfirmed.findIndex((item) => isPendingChange(item) && item.changeId === changeId);

		if (queued !== -1) {
			const [change] = this.unconfirmed.splice(queued, 1) as [PendingChange];
			const isFollower = (item: Unconfirmed): item is PendingChange =>
				isPendingChange(item) && sameTarget(item, change);

			this.parked.push(change, ...this.unconfirmed.filter(isFollower));
			this.unconfirmed = this.unconfirmed.filter((item) => !isFollower(item));
			this.armResend();
			this.armParked();

			if (queued === 0) this.sendOldest();
		} else if (this.probe?.changeId === changeId) {
			const target = this.probe;

			this.parked = [
				...this.parked.filter((parked) => !sameTarget(parked, target)),
				...this.parked.filter((parked) => sameTarget(parked, target))
			];
			this.probeAnswered();
		}
	}

	private probeAnswered() {
		this.probe = undefined;
		this.sendOldest();
	}

	private armParked() {
		if (this.parkedTimer === undefined && this.parked.length > 0) {
			this.parkedTimer = setTimeout(() => this.retryParked(), RESEND_AFTER_MS);
		}
	}

	/** Sends the oldest parked change alone, when no other frame is on the server, and goes on until none is left. */
	private retryParked() {
		this.parkedTimer = undefined;
		this.probe = undefined;

		if (this.serverIsIdle() && this.parked.length > 0) {
			this.probe = this.parked[0];
			this.sendCopy(this.probe);
		}

		this.armParked();
	}

	private armResend() {
		clearTimeout(this.resendTimer);
		this.resendTimer =
			this.unconfirmed.length > 0 ? setTimeout(() => this.resendOldest(), RESEND_AFTER_MS) : undefined;
	}

	/** An open saving connection that did not confirm in time is taken for lost and opens again, which sends the oldest. */
	private resendOldest() {
		if (this.saveSocket.isConnected()) {
			this.saveSocket.reopen();
		} else {
			this.sendOldest();
		}
	}

	/** Sends the oldest unconfirmed message or change to the server only: the others already have it. */
	private sendOldest() {
		const oldest = this.unconfirmed[0];

		if (!oldest) return;

		this.sendCopy(oldest);
		this.armResend();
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
		this.unconfirmed = [];
		this.parked = [];
		this.probe = undefined;
		clearTimeout(this.parkedTimer);
		this.parkedTimer = undefined;
		this.armResend();
	}

	private async loadFirstPage() {
		const epoch = this.epoch;

		try {
			await this.prependPage();
		} catch (error) {
			this.log.w('Could not load the chat history:', error);
		} finally {
			if (epoch === this.epoch) {
				this.firstPageLoaded.set(true);
				this.settleWaiting();
			}
		}
	}

	/** Applies a change another participant made, or keeps it until the history it may belong to is in place. */
	private receiveChange(apply: (quiet: boolean) => unknown, quiet: boolean) {
		const canRead = this.uiConfig.chatPanelButtonSignal();
		const historyPending = !canRead || this.gap !== undefined || !this.firstPageLoaded();

		if (this.showsHistory() && historyPending) {
			this.waiting.push(apply);
		} else if (canRead) {
			apply(quiet);
		}
	}

	/** Applies the changes that waited for the history: to the message they name if it is shown, else dropped. */
	private settleWaiting() {
		const waiting = this.waiting;
		this.waiting = [];

		for (const apply of waiting) apply(true);
	}

	/**
	 * Applies a change to the message it names when the chat shows it.
	 *
	 * @returns Whether the message's reactions changed
	 */
	private applyReaction(
		{ messageId, sender, reaction, remove }: MeetChatReactionChange,
		participant: MeetChatMessageReactionParticipant,
		quiet: boolean
	): boolean {
		const target = this.messageOf(messageId, sender);

		if (!target || this.isDeleted(target)) return false;

		const key = messageKey(sender, messageId);
		const before = this.reactionMap().get(key) ?? NO_REACTIONS;
		const after = withReaction(before, reaction, participant, remove);

		if (after === before) return false;

		this.updateReactions((map) => setReactions(map, key, after));

		if (!quiet)
			this.reactionsChange.next({
				messageId,
				...(target.meeting && { meetingId: target.meeting.id }),
				reactions: after
			});

		return true;
	}

	/**
	 * Applies an edit to the message the editor sent that the chat shows. An edit notifies nobody: new mentions only
	 * highlight the message.
	 *
	 * @returns Whether the text or the mentions of the message changed
	 */
	private applyEdit(
		messageId: string,
		sender: string,
		text: string,
		mentions: MeetChatMessageMention[],
		editDate: number,
		quiet: boolean
	): boolean {
		const target = this.messageOf(messageId, sender);

		if (!target || this.isDeleted(target)) return false;

		if (this.textOf(target) === text && sameMentions(this.mentionsOf(target), mentions)) return false;

		const editedAt = this.bounded(editDate, target.sentAt);
		const mentioned = mentions.length > 0 ? mentions : undefined;

		this.editMap.update((map) =>
			new Map(map).set(messageKey(sender, messageId), {
				text,
				editedAt,
				...(mentioned && { mentions: mentioned })
			})
		);

		if (!quiet) {
			this.messageEdit.next({
				message: target,
				text,
				...(mentioned && { mentions: mentioned }),
				editedAt,
				reactions: this.reactionsOf(target)
			});
		}

		return true;
	}

	/**
	 * Applies a deletion to the message of the sender that the chat shows: it loses its text, reactions and edit, and
	 * the notice and the unread count of it go.
	 *
	 * @returns Whether the message was deleted by this
	 */
	private applyDelete(
		messageId: string,
		sender: string,
		deletedBy: MeetChatMessageParticipant,
		deleteDate: number,
		quiet: boolean
	): boolean {
		const target = this.messageOf(messageId, sender);

		if (!target || this.isDeleted(target)) return false;

		const key = messageKey(sender, messageId);
		const deletion = { deletedAt: this.bounded(deleteDate, target.sentAt), deletedBy };

		this.deleteMap.update((map) => new Map(map).set(key, deletion));
		this.reactionMap.update((map) => without(map, key));
		this.editMap.update((map) => without(map, key));

		if (target === this.announced) this.dismissAnnouncement();

		if (target === this.mentionNotice?.message) this.dismissMentionNotice();

		if (!quiet) this.messageDelete.next({ message: target, deletion });

		return true;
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

	/** The message of the sender the chat shows with that id. */
	private messageOf(messageId: string, sender: string): ChatMessage | undefined {
		const message = this.messagesByKey().get(messageKey(sender, messageId));

		return message?.identity === sender ? message : undefined;
	}

	private updateReactions(edit: (map: Map<string, readonly MeetChatMessageReaction[]>) => void) {
		this.reactionMap.update((map) => {
			const next = new Map(map);

			edit(next);

			return next;
		});
	}

	/** Gives each message the reactions, the edit and the deletion the server serves for it, none when it serves none. */
	private serve(messages: ChatMessage[], { reactions, edits, deletions }: Served) {
		const keys = messages.map(keyOf) as string[];

		this.reactionMap.update((map) => withServed(map, keys, reactions));
		this.editMap.update((map) => withServed(map, keys, edits));
		this.deleteMap.update((map) => withServed(map, keys, deletions));
	}

	/**
	 * Puts the participant's own changes that the server has not confirmed back on top of what it served, and drops
	 * the ones of a message that is deleted.
	 */
	private reapplyOwnChanges(fetched: ChatMessage[]) {
		const keys = new Set(fetched.map(keyOf));

		for (const change of this.unconfirmedChanges()) {
			if (!keys.has(messageKey(change.sender, change.messageId))) continue;

			if (isReaction(change)) {
				if (!this.applyReaction(change, this.localReactor(), true)) this.dropIfDeleted(change);
			} else if (isEdit(change)) {
				const { messageId, sender, text, mentions, editDate } = change;

				if (!this.applyEdit(messageId, sender, text, mentions, editDate, true)) this.dropIfDeleted(change);
			} else {
				this.applyDelete(change.messageId, change.sender, this.localParticipantInfo(), change.deleteDate, true);
			}
		}
	}

	/** Stops keeping a change of a message that is deleted: the server would store nothing of it. */
	private dropIfDeleted({ changeId, messageId, sender }: PendingReaction | PendingEdit) {
		const target = this.messageOf(messageId, sender);

		if (target && this.isDeleted(target)) this.release(changeId);
	}

	/** Puts a page of the history above the messages shown, unless the meeting ended while it loaded. */
	private async prependPage(pageToken?: string) {
		const epoch = this.epoch;

		this.loadingPage.set(true);

		try {
			const { messages, next, ...served } = await this.fetchPage(pageToken);

			if (epoch !== this.epoch) return;

			const earlier = this.notShown(messages, this.messages());

			this.nextPageToken.set(next);
			this.messages.update((shown) => [...earlier, ...shown]);
			this.serve(earlier, served);
		} finally {
			if (epoch === this.epoch) this.loadingPage.set(false);
		}
	}

	/**
	 * Loads the pages down to what the panel showed when `gap` began: the messages stored since, newest first,
	 * and every message of the pages with what the server serves for it.
	 */
	private async loadMissed({ shown }: ConnectionGap) {
		const missed: ChatMessage[] = [];
		const fetched: ChatMessage[] = [];
		const reactions = new Map<string, readonly MeetChatMessageReaction[]>();
		const edits = new Map<string, MessageEdit>();
		const deletions = new Map<string, MessageDeletion>();
		let token: string | undefined;

		do {
			const page = await this.fetchPage(token);
			const known = page.messages.findIndex((message) => shown.has(keyOf(message)!));

			missed.push(...(known === -1 ? page.messages : page.messages.slice(0, known)));
			fetched.push(...page.messages);
			page.reactions.forEach((served, key) => reactions.set(key, served));
			page.edits.forEach((edit, key) => edits.set(key, edit));
			page.deletions.forEach((deletion, key) => deletions.set(key, deletion));

			if (known !== -1) break;

			token = page.next;
		} while (token !== undefined && shown.size > 0);

		return { missed, fetched, served: { reactions, edits, deletions } };
	}

	/** Of messages from the history, newest first, the ones `shown` does not hold yet, oldest first. */
	private notShown(messages: ChatMessage[], shown: ChatMessage[]): ChatMessage[] {
		const keys = new Set(shown.map(keyOf));

		return messages.filter((message) => !keys.has(keyOf(message)!)).reverse();
	}

	private async fetchPage(pageToken?: string): Promise<LoadedPage> {
		const roomId = this.meetingContext.roomId();

		if (!roomId) throw new Error('There is no meeting to read the chat history of');

		const query = new URLSearchParams({ maxItems: String(HISTORY_PAGE_SIZE) });

		if (pageToken !== undefined) query.set('nextPageToken', pageToken);

		const [{ items, pagination }, sent, currentMeetingId] = await Promise.all([
			this.httpService.getRequest<ChatHistoryPage>(
				`${HttpService.INTERNAL_API_PATH_PREFIX}/meetings/${roomId}/chat/messages?${query}`,
				{ [HTTP_HEADERS.SKIP_AUTH_RECOVERY]: 'true' }
			),
			this.sentKeys(),
			this.meetingLiveKit.getRoom().getSid()
		]);
		const myIdentity = this.participantService.getMyIdentity();

		return {
			reactions: new Map(
				items
					.filter(({ reactions }) => reactions?.length)
					.map(({ participant, messageId, reactions }) => [
						messageKey(participant.participantIdentity, messageId),
						reactions!
					])
			),
			edits: new Map(
				items
					.filter(({ editDate }) => editDate !== undefined)
					.map(({ participant, messageId, text, mentions, editDate }) => [
						messageKey(participant.participantIdentity, messageId),
						{ text, editedAt: editDate!, ...(mentions && mentions.length > 0 && { mentions }) }
					])
			),
			deletions: new Map(
				items
					.filter(({ deleteDate, deletedBy }) => deleteDate !== undefined && deletedBy)
					.map(({ participant, messageId, deleteDate, deletedBy }) => [
						messageKey(participant.participantIdentity, messageId),
						{ deletedAt: deleteDate!, deletedBy: deletedBy! }
					])
			),
			messages: items.map(
				({ participant, messageId, text, sendDate, meetingId, meetingStartDate, replyTo, mentions }) => ({
					isLocal:
						participant.participantIdentity === myIdentity ||
						sent.has(messageKey(participant.participantIdentity, messageId)),
					participantName: participant.participantName ?? '',
					message: text,
					sentAt: sendDate,
					messageId,
					identity: participant.participantIdentity,
					...(participant.type === 'system' ? { system: true as const } : { type: participant.type }),
					...(participant.formerMember && { formerMember: true }),
					...(replyTo && { replyTo }),
					...(mentions && mentions.length > 0 && { mentions }),
					...(meetingId !== currentMeetingId && { meeting: { id: meetingId, startDate: meetingStartDate } })
				})
			),
			next: pagination.isTruncated ? pagination.nextPageToken : undefined
		};
	}

	private async rememberSent(messageId: string, identity: string) {
		try {
			const record = await this.sentMessages();

			this.storage.set(this.sentMessagesKey(), { ...record, sent: [...record.sent, [messageId, identity]] });
		} catch (error) {
			this.log.w('Could not remember a sent chat message:', error);
		}
	}

	private async sentKeys(): Promise<Set<string>> {
		try {
			const { sent } = await this.sentMessages();

			return new Set(sent.map(([messageId, identity]) => messageKey(identity, messageId)));
		} catch (error) {
			this.log.w('Could not read the chat messages this browser sent:', error);
			return new Set();
		}
	}

	/** What this browser sent in the room's current meeting: a record of an earlier meeting does not count. */
	private async sentMessages(): Promise<SentMessages> {
		const meetingId = await this.meetingLiveKit.getRoom().getSid();
		const stored = this.storage.get<SentMessages>(this.sentMessagesKey());

		return stored?.meetingId === meetingId ? stored : { meetingId, sent: [] };
	}

	private sentMessagesKey(): string {
		return `chatSent-${this.meetingContext.roomId()}`;
	}

	/**
	 * Tells the participant a message arrived while they had the chat closed, offering to open it.
	 * Only the latest message is announced: a burst of them must not stack up over the meeting.
	 */
	private announceMessage(chatMessage: ChatMessage): void {
		const { system, message, participantName } = chatMessage;

		this.dismissAnnouncement();
		this.announced = chatMessage;
		this.shownId = this.notificationService.showNotification({
			kind: 'chat-message',
			icon: 'chat',
			...(system
				? {
						title: { key: 'PANEL.CHAT.SYSTEM_MESSAGE_TITLE' },
						message,
						preview: true,
						placement: 'bottom-corner' as const
					}
				: {
						message: {
							key: 'PANEL.CHAT.MESSAGE_SENT_NOTIFICATION',
							params: { name: participantName.toUpperCase() }
						}
					}),
			durationMs: CHAT_NOTIFICATION_DURATION_MS,
			action: {
				label: { key: 'PANEL.CHAT.OPEN_CHAT' },
				run: () => this.panelService.togglePanel(PanelType.CHAT)
			}
		});
	}

	private playMessageSound(): void {
		if (!this.messageSound) {
			this.messageSound = new Audio(this.assets.chatMessageSound);
			this.messageSound.volume = 0.6;
		}

		this.messageSound.play().catch(() => {});
	}

	/**
	 * Tells the participant a message mentions them while they have the chat closed, with a field to reply to it, which
	 * takes the place of the new-message notice and of the mention notice of an earlier message. The notice stays
	 * until it is used, closed, its message is deleted or the chat opens.
	 */
	private announceMention(message: ChatMessage): void {
		this.dismissAnnouncement();
		this.dismissMentionNotice();
		this.unreadMentions.update((unread) => [...unread, message]);
		const canReply = this.canSend();

		this.mentionNotice = {
			message,
			canReply,
			id: this.notificationService.showNotification(this.mentionNoticeOf(message, canReply))
		};
	}

	private mentionNoticeOf(message: ChatMessage, canReply: boolean): NotificationOptions {
		const { participantName, message: text, identity, mentions } = message;
		const color = this.participantService
			.remoteParticipants()
			.find((sender) => sender.identity === identity)?.colorProfile;

		return {
			kind: 'chat-mention',
			icon: 'chat',
			avatars: color ? [{ name: participantName, color }] : undefined,
			title: { key: 'PANEL.CHAT.MENTIONED_YOU', params: { name: participantName } },
			message: text,
			mentions,
			preview: true,
			placement: 'bottom-corner',
			action: {
				label: { key: 'PANEL.CHAT.OPEN_CHAT' },
				run: () => this.panelService.togglePanel(PanelType.CHAT)
			},
			...(canReply && {
				reply: {
					placeholder: { key: 'PANEL.CHAT.MENTION_REPLY_PLACEHOLDER', params: { name: participantName } },
					maxLength: MAX_CHAT_MESSAGE_LENGTH,
					send: (reply: string) => void this.replyFromMentionNotice(message, reply)
				}
			})
		};
	}

	/** Answers the message of a mention notice: the mark goes, the unread count stays. */
	private async replyFromMentionNotice({ messageId, identity }: ChatMessage, text: string): Promise<void> {
		this.clearMentions();

		if (this.canSend()) await this.sendMessage(text, { messageId: messageId!, participantIdentity: identity! });
	}

	private mentionNoticeOnScreen(): boolean {
		return this.notificationService.notifications().some(({ id }) => id === this.mentionNotice?.id);
	}

	/** Takes the mention notice away, if it is on screen. */
	private dismissMentionNotice(): void {
		if (this.mentionNotice) this.notificationService.dismissNotification(this.mentionNotice.id);

		this.mentionNotice = undefined;
	}

	private clearMentions(): void {
		this.dismissMentionNotice();
		this.unreadMentions.set([]);
	}

	private dismissAnnouncement(): void {
		if (this.shownId === undefined) return;

		this.notificationService.dismissNotification(this.shownId);
		this.shownId = undefined;
		this.announced = undefined;
	}
}
