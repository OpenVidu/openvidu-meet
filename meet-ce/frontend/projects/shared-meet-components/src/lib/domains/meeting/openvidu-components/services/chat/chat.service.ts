import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { Subject } from 'rxjs';
import {
	MEET_CHAT_SAVE_CREDENTIAL,
	MEET_CHAT_SAVER_IDENTITY,
	MeetChatHistory,
	MeetChatHistoryMessage,
	MeetChatMessage,
	MeetChatSaveConfirmation,
	MeetChatSaveMessageType,
	MeetChatSaveRequest,
	MeetChatSaveTransport,
	MeetChatStreamAttribute,
	MeetParticipantType
} from '@openvidu-meet/typings';
import { ChatMessage, ChatSender } from '../../models/chat.model';
import { DataTopic } from '../../models/data-topic.model';
import { PanelType } from '../../models/panel.model';
import {
	parseMeetingChatHistory,
	parseMeetingChatSaveTransport,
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
import { NotificationService } from '../../../../../shared/services/notification.service';
import type { ILogger } from '../../../../../shared/models/logger.model';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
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
/** The newest unconfirmed messages a participant who starts reading the chat gets from their sender. */
export const MAX_FORWARDED_CHAT_MESSAGES = HISTORY_PAGE_SIZE;

interface ChatHistoryPage {
	items: MeetChatHistoryMessage[];
	pagination: { isTruncated: boolean; nextPageToken?: string; maxItems: number };
}

/** The messages of a page of the history, newest first, and the token of the next older page if any. */
interface LoadedPage {
	messages: ChatMessage[];
	next?: string;
}

/** A message this participant sent that the server has not confirmed storing. */
interface UnconfirmedMessage {
	messageId: string;
	text: string;
}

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
	private readonly newMessages = signal(0);
	private readonly nextPageToken = signal<string | undefined>(undefined);
	private readonly loadingPage = signal(false);

	/** The messages of the chat, in the order they are shown. */
	readonly chatMessages = this.messages.asReadonly();
	/** How many messages arrived live, not loaded and not quiet, in the meeting so far. */
	readonly newMessageCount = this.newMessages.asReadonly();
	/** Whether a page of the history is loading, the first one included. */
	readonly loadingHistory = this.loadingPage.asReadonly();
	/**
	 * Whether the participant may send a message: the chat is readable and its input enabled, which
	 * `chatRead` and `chatWrite` turn on.
	 */
	readonly canSend = computed(() => this.uiConfig.chatPanelButtonSignal() && this.uiConfig.chatInputEnabledSignal());
	/** Whether the history holds messages older than the ones shown. */
	readonly hasEarlierMessages = computed(() => this.nextPageToken() !== undefined);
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
	/** Whether the meeting's messages reach the server over the saving connection, fixed for the meeting like {@link savesChat}. */
	private readonly savesOverWebSocket = computed(
		() => parseMeetingChatSaveTransport(this.metadata()) === MeetChatSaveTransport.WEBSOCKET
	);
	/** Whether the participant sent a message since they joined or were given `chatWrite`. */
	private readonly hasSent = signal(false);
	/** Whether the participant's connection to have their messages saved should be open. */
	private readonly savesOverConnection = computed(
		() =>
			this.savesChat() &&
			this.savesOverWebSocket() &&
			this.canSend() &&
			this.hasSent() &&
			this.meetingLiveKit.isConnected()
	);
	/** When the meeting started, in server time. */
	readonly meetingStartDate = computed(() => parseMeetingStartDate(this.metadata()));

	private readonly newMessage = new Subject<ChatMessage>();
	/** The messages that are new to the participant: arrived live or sent by them, never loaded or quiet ones. */
	readonly newMessage$ = this.newMessage.asObservable();

	private messageSound?: HTMLAudioElement;
	private shownId: number | undefined;
	private unconfirmed: UnconfirmedMessage[] = [];
	private resendTimer?: ReturnType<typeof setTimeout>;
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

	constructor() {
		this.saveSocket.messages$(MeetChatSaveMessageType.READY).subscribe(() => {
			this.tokenRenewedAfterForbidden = false;

			if (this.unconfirmed.length === 0) this.saveSocket.answered();

			void this.sendOldest();
		});
		this.saveSocket
			.messages$<MeetChatSaveConfirmation>(MeetChatSaveMessageType.SAVED)
			.subscribe(({ messageId }) => {
				this.saveSocket.answered();
				this.confirmSaved(messageId);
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
	 */
	addRemoteMessage(message: string, sender: ChatSender, attributes: Record<string, string> = {}): void {
		const received: ChatMessage = {
			isLocal: false,
			participantName: sender.name || sender.identity || 'Unknown',
			message,
			sentAt: Date.now(),
			messageId: attributes[MeetChatStreamAttribute.MESSAGE_ID],
			identity: sender.identity,
			anonymous: sender.isAnonymous
		};

		this.receive(received, attributes[MeetChatStreamAttribute.FORWARDED] === 'true');
	}

	/**
	 * Adds a message the integrator sent through the REST API, shown once however many times it arrives, live
	 * or from the history. As for {@link addRemoteMessage}, a participant whose chat is not shown yet gets it
	 * when it appears.
	 */
	addSystemMessage({ messageId, text }: MeetChatMessage): void {
		this.receive(
			{ isLocal: false, participantName: '', message: text, sentAt: Date.now(), messageId, system: true },
			false
		);
	}

	/**
	 * Sends a chat message as a text stream to the participants holding `chatRead`, so the media server
	 * never delivers it to anyone else, even when the meeting is encrypted. In a meeting that saves its
	 * chat it also goes to the server, which confirms it once stored; until then it is kept to be sent again.
	 *
	 * @param message The message text to send
	 */
	async sendMessage(message: string) {
		const plainTextMessage = message.replace(/ +(?= )/g, '');

		if (plainTextMessage !== '' && plainTextMessage !== ' ') {
			try {
				const messageId = crypto.randomUUID();
				const saves = this.savesChat();
				const identity = this.participantService.getMyIdentity()!;

				const sendToSaver = saves && this.unconfirmed.length === 0;

				if (saves) {
					this.keepUntilConfirmed({ messageId, text: plainTextMessage });
					this.hasSent.set(true);
				}

				try {
					await this.deliver(plainTextMessage, messageId, sendToSaver);
				} catch (error) {
					if (saves) this.release(messageId);

					throw error;
				}

				this.append(
					{
						isLocal: true,
						participantName: this.participantService.getMyName()!,
						message: plainTextMessage,
						sentAt: Date.now(),
						messageId,
						identity
					},
					false
				);

				if (saves) await this.rememberSent(messageId, identity);
			} catch (error) {
				this.log.e('Error sending chat message:', error);
				throw error;
			}
		}
	}

	/** The server stored the message: its sender stops sending it again, and the next one goes. */
	confirmSaved(messageId: string): void {
		this.release(messageId);
	}

	/**
	 * Delivers the messages still unconfirmed, the newest {@link MAX_FORWARDED_CHAT_MESSAGES}, to a participant
	 * who starts reading the chat, since they never received them.
	 */
	async forwardUnconfirmedTo(identity: string): Promise<void> {
		if (!this.showsHistory()) return;

		for (const { messageId, text } of this.unconfirmed.slice(-MAX_FORWARDED_CHAT_MESSAGES)) {
			try {
				await this.participantService.sendText(text, {
					topic: DataTopic.CHAT,
					destinationIdentities: [identity],
					attributes: {
						[MeetChatStreamAttribute.MESSAGE_ID]: messageId,
						[MeetChatStreamAttribute.FORWARDED]: 'true'
					}
				});
			} catch (error) {
				this.log.w('Could not forward a chat message to a participant who started reading:', error);
				return;
			}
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
			const missed = await this.loadMissed(gap);

			if (epoch !== this.epoch) return;

			this.messages.update((shown) => {
				const at = gap.after ? shown.indexOf(gap.after) + 1 : 0;

				return [...shown.slice(0, at), ...this.notShown(missed, shown), ...shown.slice(at)];
			});
		} catch (error) {
			this.log.w('Could not load the chat messages missed while disconnected:', error);
		} finally {
			if (this.gap === gap) this.gap = undefined;
		}
	}

	/** Forgets the meeting's messages and its new-message notice, so the next meeting starts with an empty chat. */
	clear(): void {
		this.epoch++;
		this.messages.set([]);
		this.newMessages.set(0);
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
		const unconfirmed = new Set(this.unconfirmed.map(({ messageId }) => messageKey(identity, messageId)));
		const shown = this.messages();

		this.gap = {
			after: shown.at(-1),
			shown: new Set(shown.map(keyOf).filter((key): key is string => key !== undefined && !unconfirmed.has(key)))
		};
	}

	private append(message: ChatMessage, quiet: boolean) {
		this.messages.update((shown) => [...shown, message]);

		if (quiet) return;

		this.newMessages.update((count) => count + 1);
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

		if (key !== undefined && this.messages().some((shown) => keyOf(shown) === key)) return;

		const quiet = forwarded || this.gap !== undefined;
		this.append(message, quiet);

		if (!quiet && !this.panelService.isChatPanelOpened()) {
			this.announceMessage(message);
			this.playMessageSound();
		}
	}

	private showHeldMessages() {
		const held = this.held;
		this.held = [];

		for (const message of held) this.receive(message, true);
	}

	private async deliver(text: string, messageId: string, sendToSaver: boolean) {
		const readers = this.participantService
			.remoteParticipants()
			.filter((participant) => participant.canReadChat)
			.map((participant) => participant.identity);

		if (this.savesOverWebSocket()) {
			await this.sendStream({ messageId, text }, readers);

			if (sendToSaver) this.sendCopy({ messageId, text });
		} else {
			await this.sendStream({ messageId, text }, sendToSaver ? [...readers, MEET_CHAT_SAVER_IDENTITY] : readers);
		}
	}

	private async sendStream({ messageId, text }: UnconfirmedMessage, destinationIdentities: string[]) {
		if (destinationIdentities.length > 0) {
			await this.participantService.sendText(text, {
				topic: DataTopic.CHAT,
				destinationIdentities,
				attributes: { [MeetChatStreamAttribute.MESSAGE_ID]: messageId }
			});
		}
	}

	private sendCopy({ messageId, text }: UnconfirmedMessage) {
		this.saveSocket.send(MeetChatSaveMessageType.SAVE, { messageId, text } satisfies MeetChatSaveRequest);
	}

	private keepUntilConfirmed(message: UnconfirmedMessage) {
		this.unconfirmed.push(message);

		if (this.unconfirmed.length === 1) this.armResend();
	}

	/** Stops keeping a message, and when it was the oldest the next one goes to the server. */
	private release(messageId: string) {
		const index = this.unconfirmed.findIndex((unconfirmed) => unconfirmed.messageId === messageId);

		if (index === -1) return;

		this.unconfirmed.splice(index, 1);
		this.armResend();

		if (index === 0) void this.sendOldest();
	}

	private armResend() {
		clearTimeout(this.resendTimer);
		this.resendTimer =
			this.unconfirmed.length > 0 ? setTimeout(() => this.resendOldest(), RESEND_AFTER_MS) : undefined;
	}

	/** An open saving connection that did not confirm in time is taken for lost and opens again, which sends the oldest. */
	private resendOldest() {
		if (this.savesOverWebSocket() && this.saveSocket.isConnected()) {
			this.saveSocket.reopen();
		} else {
			void this.sendOldest();
		}
	}

	/** Sends the oldest unconfirmed message to the server only: the others already have it. */
	private async sendOldest() {
		const oldest = this.unconfirmed[0];

		if (!oldest) return;

		try {
			if (this.savesOverWebSocket()) {
				this.sendCopy(oldest);
			} else {
				await this.sendStream(oldest, [MEET_CHAT_SAVER_IDENTITY]);
			}
		} catch (error) {
			this.log.w('Could not send a chat message to be saved:', error);
		}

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
		this.armResend();
	}

	private async loadFirstPage() {
		try {
			await this.prependPage();
		} catch (error) {
			this.log.w('Could not load the chat history:', error);
		}
	}

	/** Puts a page of the history above the messages shown, unless the meeting ended while it loaded. */
	private async prependPage(pageToken?: string) {
		const epoch = this.epoch;

		this.loadingPage.set(true);

		try {
			const { messages, next } = await this.fetchPage(pageToken);

			if (epoch !== this.epoch) return;

			this.nextPageToken.set(next);
			this.messages.update((shown) => [...this.notShown(messages, shown), ...shown]);
		} finally {
			if (epoch === this.epoch) this.loadingPage.set(false);
		}
	}

	/** The messages stored since the panel last showed what `gap` holds, newest first. */
	private async loadMissed({ shown }: ConnectionGap): Promise<ChatMessage[]> {
		const missed: ChatMessage[] = [];
		let token: string | undefined;

		do {
			const page = await this.fetchPage(token);
			const known = page.messages.findIndex((message) => shown.has(keyOf(message)!));

			missed.push(...(known === -1 ? page.messages : page.messages.slice(0, known)));

			if (known !== -1) return missed;

			token = page.next;
		} while (token !== undefined && shown.size > 0);

		return missed;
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
			messages: items.map(({ participant, messageId, text, sendDate, meetingId, meetingStartDate }) => ({
				isLocal: participant.identity === myIdentity || sent.has(messageKey(participant.identity, messageId)),
				participantName: participant.name ?? '',
				message: text,
				sentAt: sendDate,
				messageId,
				identity: participant.identity,
				anonymous: participant.type === MeetParticipantType.ANONYMOUS,
				...(participant.type === 'system' && { system: true as const }),
				...(participant.formerMember && { formerMember: true }),
				...(meetingId !== currentMeetingId && { meeting: { id: meetingId, startDate: meetingStartDate } })
			})),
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
	private announceMessage({ system, message, participantName }: ChatMessage): void {
		this.dismissAnnouncement();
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

	private dismissAnnouncement(): void {
		if (this.shownId === undefined) return;

		this.notificationService.dismissNotification(this.shownId);
		this.shownId = undefined;
	}
}
