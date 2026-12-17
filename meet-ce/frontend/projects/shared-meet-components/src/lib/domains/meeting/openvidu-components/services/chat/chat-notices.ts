import type { MeetChatChannel } from '@openvidu-meet/typings';
import { ChatMessage, MAX_CHAT_MESSAGE_LENGTH } from '../../models/chat.model';
import type { NotificationOptions } from '../../../../../shared/models/notification.model';
import type { AssetsService } from '../../../../../shared/services/assets.service';
import type { NotificationService } from '../../../../../shared/services/notification.service';
import type { ParticipantService } from '../participant/participant.service';
import { channelOf } from './chat-wire';

/** Long enough to reach the button it offers, which three seconds was not. */
const CHAT_NOTIFICATION_DURATION_MS = 5_000;

/** What the notices do in the chat they are about. */
export interface ChatNoticeActions {
	/** Shows the chat. */
	open(channel: MeetChatChannel): void;
	/** Answers the message of a mention notice, in its chat. */
	reply(message: ChatMessage, text: string): void;
	/** The participant is typing, or no longer is when the text is empty, a reply in the chat of a mention notice. */
	typing(channel: MeetChatChannel, text: string): void;
}

/**
 * The notices of a message that arrived while the chat was closed: at most one of the new message, which a burst of
 * messages must not stack up, and one of a mention, with a field to reply to it.
 */
export class ChatNotices {
	private sound?: HTMLAudioElement;
	private announcement?: { id: number; message: ChatMessage };
	private mention?: { id: number; message: ChatMessage; canReply: boolean };

	constructor(
		private readonly notifications: NotificationService,
		private readonly assets: AssetsService,
		private readonly participants: ParticipantService,
		private readonly actions: ChatNoticeActions
	) {}

	/** Whether the mention notice is on screen. */
	mentionOnScreen(): boolean {
		return this.notifications.notifications().some(({ id }) => id === this.mention?.id);
	}

	/** Tells the participant a message arrived, offering to open its chat. */
	announceMessage(chatMessage: ChatMessage): void {
		const { system, message, participantName } = chatMessage;
		const channel = channelOf(chatMessage);

		this.dismissAnnouncement();
		this.announcement = {
			message: chatMessage,
			id: this.notifications.showNotification({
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
				...this.labelOf(channel),
				durationMs: CHAT_NOTIFICATION_DURATION_MS,
				action: { label: { key: 'PANEL.CHAT.OPEN_CHAT' }, run: () => this.actions.open(channel) }
			})
		};
		this.playSound();
	}

	/**
	 * Tells the participant a message mentions them, with a field to reply to it, which takes the place of the
	 * new-message notice and of the mention notice of an earlier message. The notice stays until it is used, closed,
	 * its message is deleted or the chat opens.
	 */
	announceMention(message: ChatMessage, canReply: boolean): void {
		this.dismissAnnouncement();
		this.dismissMention();
		this.mention = {
			message,
			canReply,
			id: this.notifications.showNotification(this.mentionOptions(message, canReply))
		};
		this.playSound();
	}

	/** Gives the mention notice its field to reply only while the participant can send in its chat. */
	allowReplyIn(writable: readonly MeetChatChannel[]): void {
		const notice = this.mention;
		const canReply = notice !== undefined && writable.includes(channelOf(notice.message));

		if (notice && notice.canReply !== canReply) {
			notice.canReply = canReply;
			this.notifications.updateNotification(notice.id, this.mentionOptions(notice.message, canReply));
		}
	}

	/** Takes away the notices of the messages that `isOfNotice` accepts. */
	dismissWhere(isOfNotice: (message: ChatMessage) => boolean): void {
		if (this.announcement && isOfNotice(this.announcement.message)) this.dismissAnnouncement();

		if (this.mention && isOfNotice(this.mention.message)) this.dismissMention();
	}

	/** Takes away the mention notice, or when a chat is named only if it is of a message of that chat. */
	dismissMention(channel?: MeetChatChannel): void {
		if (!this.mention || (channel !== undefined && channelOf(this.mention.message) !== channel)) return;

		this.notifications.dismissNotification(this.mention.id);
		this.mention = undefined;
	}

	private dismissAnnouncement(): void {
		if (!this.announcement) return;

		this.notifications.dismissNotification(this.announcement.id);
		this.announcement = undefined;
	}

	/** The label that tells a notice is of a chat that only some of the meeting read. */
	private labelOf(channel: MeetChatChannel): Pick<NotificationOptions, 'label'> {
		return channel === 'all' ? {} : { label: { key: 'PANEL.CHAT.MODERATORS_ONLY' } };
	}

	private playSound(): void {
		if (!this.sound) {
			this.sound = new Audio(this.assets.chatMessageSound);
			this.sound.volume = 0.6;
		}

		this.sound.play().catch(() => {});
	}

	private mentionOptions(message: ChatMessage, canReply: boolean): NotificationOptions {
		const { participantName, message: text, identity, mentions } = message;
		const channel = channelOf(message);
		const color = this.participants
			.remoteParticipants()
			.find((sender) => sender.identity === identity)?.colorProfile;

		return {
			kind: 'chat-mention',
			icon: 'chat',
			avatars: color ? [{ name: participantName, color }] : undefined,
			title: { key: 'PANEL.CHAT.MENTIONED_YOU', params: { name: participantName } },
			message: text,
			...this.labelOf(channel),
			mentions,
			preview: true,
			placement: 'bottom-corner',
			action: { label: { key: 'PANEL.CHAT.OPEN_CHAT' }, run: () => this.actions.open(channel) },
			...(canReply && {
				reply: {
					placeholder: { key: 'PANEL.CHAT.MENTION_REPLY_PLACEHOLDER', params: { name: participantName } },
					maxLength: MAX_CHAT_MESSAGE_LENGTH,
					send: (reply: string) => this.actions.reply(message, reply),
					typing: (reply: string) => this.actions.typing(channel, reply)
				}
			})
		};
	}
}
