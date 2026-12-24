import { Service, inject } from '@angular/core';
import {
	MeetChatChannel,
	MeetChatFileType,
	MeetChatFilesPage,
	MeetChatHistoryMessage,
	MeetChatMessageReaction
} from '@openvidu-meet/typings';
import { ChatMessage } from '../../models/chat.model';
import { HTTP_HEADERS } from '../../../../../shared/constants/http-headers.constants';
import { BrowserStorageService } from '../../../../../shared/services/browser-storage.service';
import { HttpService } from '../../../../../shared/services/http.service';
import type { ILogger } from '../../../../../shared/models/logger.model';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { ParticipantService } from '../participant/participant.service';
import { ConnectionGap, keyOf, MessageDeletion, MessageEdit, messageKey, Served } from './chat-channel-state';
import { withChannel } from './chat-wire';

export const HISTORY_PAGE_SIZE = 20;

interface ChatHistoryPage {
	items: MeetChatHistoryMessage[];
	pagination: { isTruncated: boolean; nextPageToken?: string; maxItems: number };
}

/** The messages of a page of the history, newest first, what the server serves for them and the token of the next older page. */
interface LoadedPage extends Served {
	messages: ChatMessage[];
	next?: string;
}

/** The `[messageId, identity]` pairs this tab sent in a room's current meeting. */
interface SentMessages {
	meetingId: string;
	sent: [string, string][];
}

/**
 * Reads the saved chat of the meeting's room from the server, and remembers which messages this tab sent, which
 * the server does not tell from another tab's of the same participant.
 * @internal
 */
@Service()
export class ChatHistoryService {
	private readonly httpService = inject(HttpService);
	private readonly meetingContext = inject(MeetingContextService);
	private readonly meetingLiveKit = inject(MeetingLiveKitService);
	private readonly participantService = inject(ParticipantService);
	private readonly storage = inject(BrowserStorageService);
	private log: ILogger = inject(LoggerService).get('ChatHistoryService');

	/**
	 * Loads the pages of a chat down to what the panel showed when `gap` began: the messages stored since, newest first,
	 * and every message of the pages with what the server serves for it.
	 */
	async loadMissed(channel: MeetChatChannel, { shown }: ConnectionGap) {
		const missed: ChatMessage[] = [];
		const fetched: ChatMessage[] = [];
		const reactions = new Map<string, readonly MeetChatMessageReaction[]>();
		const edits = new Map<string, MessageEdit>();
		const deletions = new Map<string, MessageDeletion>();
		const fileDeletions = new Map<string, number>();
		let token: string | undefined;

		do {
			const page = await this.fetchPage(channel, token);
			const known = page.messages.findIndex((message) => shown.has(keyOf(message)!));

			missed.push(...(known === -1 ? page.messages : page.messages.slice(0, known)));
			fetched.push(...page.messages);
			page.reactions.forEach((served, key) => reactions.set(key, served));
			page.edits.forEach((edit, key) => edits.set(key, edit));
			page.deletions.forEach((deletion, key) => deletions.set(key, deletion));
			page.fileDeletions.forEach((deleteDate, fileId) => fileDeletions.set(fileId, deleteDate));

			if (known !== -1) break;

			token = page.next;
		} while (token !== undefined && shown.size > 0);

		return { missed, fetched, served: { reactions, edits, deletions, fileDeletions } };
	}

	async fetchPage(channel: MeetChatChannel, pageToken?: string): Promise<LoadedPage> {
		const roomId = this.meetingContext.roomId();

		if (!roomId) throw new Error('There is no meeting to read the chat history of');

		const query = new URLSearchParams({ maxItems: String(HISTORY_PAGE_SIZE) });

		if (pageToken !== undefined) query.set('nextPageToken', pageToken);

		if (channel !== 'all') query.set('channel', channel);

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
					.map(({ sender, messageId, reactions }) => [
						messageKey(sender.participantIdentity, messageId),
						reactions!
					])
			),
			edits: new Map(
				items
					.filter(({ editDate }) => editDate !== undefined)
					.map(({ sender, messageId, text, mentions, editDate }) => [
						messageKey(sender.participantIdentity, messageId),
						{ text, editedAt: editDate!, ...(mentions && mentions.length > 0 && { mentions }) }
					])
			),
			deletions: new Map(
				items
					.filter(({ deleteDate, deletedBy }) => deleteDate !== undefined && deletedBy)
					.map(({ sender, messageId, deleteDate, deletedBy }) => [
						messageKey(sender.participantIdentity, messageId),
						{ deletedAt: deleteDate!, deletedBy: deletedBy! }
					])
			),
			fileDeletions: new Map(
				items
					.flatMap(({ files }) => files ?? [])
					.filter(({ deleteDate }) => deleteDate !== undefined)
					.map(({ fileId, deleteDate }) => [fileId, deleteDate!])
			),
			messages: items.map(
				({ sender, messageId, text, sendDate, meetingId, meetingStartDate, replyTo, mentions, files }) => ({
					isLocal:
						sender.participantIdentity === myIdentity ||
						sent.has(messageKey(sender.participantIdentity, messageId)),
					participantName: sender.participantName ?? '',
					message: text,
					sentAt: sendDate,
					...withChannel(channel),
					messageId,
					identity: sender.participantIdentity,
					...(sender.type === 'system' ? { system: true as const } : { type: sender.type }),
					...(sender.formerMember && { formerMember: true }),
					...(replyTo && { replyTo }),
					...(mentions && mentions.length > 0 && { mentions }),
					...(files && files.length > 0 && { files }),
					...(meetingId !== currentMeetingId && { meeting: { id: meetingId, startDate: meetingStartDate } })
				})
			),
			next: pagination.isTruncated ? pagination.nextPageToken : undefined
		};
	}

	/** A page of the files of a chat's history, newest message first, of one type or of all when `type` is absent. */
	async fetchFilesPage(
		channel: MeetChatChannel,
		type?: MeetChatFileType,
		pageToken?: string
	): Promise<MeetChatFilesPage> {
		const roomId = this.meetingContext.roomId();

		if (!roomId) throw new Error('There is no meeting to read the chat files of');

		const query = new URLSearchParams();

		if (channel !== 'all') query.set('channel', channel);

		if (type) query.set('type', type);

		if (pageToken !== undefined) query.set('nextPageToken', pageToken);

		return this.httpService.getRequest<MeetChatFilesPage>(
			`${HttpService.INTERNAL_API_PATH_PREFIX}/meetings/${roomId}/chat/files?${query}`,
			{ [HTTP_HEADERS.SKIP_AUTH_RECOVERY]: 'true' }
		);
	}

	async rememberSent(messageId: string, identity: string) {
		try {
			const record = await this.sentMessages();

			this.storage.set(
				this.sentMessagesKey(),
				{ ...record, sent: [...record.sent, [messageId, identity]] },
				'session'
			);
		} catch (error) {
			this.log.w('Could not remember a sent chat message:', error);
		}
	}

	private async sentKeys(): Promise<Set<string>> {
		try {
			const { sent } = await this.sentMessages();

			return new Set(sent.map(([messageId, identity]) => messageKey(identity, messageId)));
		} catch (error) {
			this.log.w('Could not read the chat messages this tab sent:', error);
			return new Set();
		}
	}

	/** What this tab sent in the room's current meeting: a record of an earlier meeting does not count. */
	private async sentMessages(): Promise<SentMessages> {
		const meetingId = await this.meetingLiveKit.getRoom().getSid();
		const stored = this.storage.get<SentMessages>(this.sentMessagesKey(), 'session');

		return stored?.meetingId === meetingId ? stored : { meetingId, sent: [] };
	}

	private sentMessagesKey(): string {
		return `chatSent-${this.meetingContext.roomId()}`;
	}
}
