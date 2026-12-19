import type {
	MeetChatChannel,
	MeetChatFile,
	MeetChatMessage,
	MeetChatMessageMention,
	MeetChatMessageReplyTo,
	MeetChatSaveRequest
} from '@openvidu-meet/typings';
import {
	isChatMessageIdOf,
	isSenderlessChatMessageId,
	MEET_CHAT_CHANNELS,
	MEET_CHAT_MAX_FILES
} from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { toChatFile } from '../models/file.model.js';
import type { ChatMessageToSave } from '../repositories/chat-message.repository.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { FileRepository } from '../repositories/file.repository.js';
import { ChatAccessService } from './chat-access.service.js';
import { LoggerService } from './logger.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

/** What every message of a meeting shares. */
export interface ChatMeeting {
	roomId: string;
	meetingId: string;
	meetingStartDate: number;
}

const isBoundedString = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= INTERNAL_CONFIG.CHAT_FIELD_MAX_LENGTH;

/**
 * The reply a client sent, as it is kept: the id of a message of the identity it names (or a UUID alone, the id of a
 * system message or of one stored by a development build), with the identity of a sane length; anything else is no
 * reply.
 */
function validReplyTo(replyTo: unknown): MeetChatMessageReplyTo | undefined {
	const { messageId, participantIdentity } = (replyTo ?? {}) as Record<string, unknown>;

	return typeof messageId === 'string' &&
		isBoundedString(participantIdentity) &&
		(isChatMessageIdOf(messageId, participantIdentity) || isSenderlessChatMessageId(messageId))
		? { messageId, participantIdentity }
		: undefined;
}

function validMention(mention: unknown): MeetChatMessageMention | undefined {
	const { type, participantIdentity, participantName } = (mention ?? {}) as Record<string, unknown>;

	if (type === 'meeting') return { type };

	return type === 'participant' && isBoundedString(participantIdentity) && isBoundedString(participantName)
		? { type, participantIdentity, participantName }
		: undefined;
}

/**
 * The mentions a client sent, as they are kept: the well-formed entries, duplicates collapsed, each with its fields
 * in the order of the typings so that two equal mentions are equal in MongoDB too. A list over the limits, or anything
 * that is not a list, is no mentions.
 */
export function validMentions(mentions: unknown): MeetChatMessageMention[] {
	if (!Array.isArray(mentions) || mentions.length > INTERNAL_CONFIG.CHAT_MENTIONS_MAX_COUNT) return [];

	const valid = new Map<string, MeetChatMessageMention>();

	for (const mention of mentions.map(validMention)) {
		if (mention) valid.set(JSON.stringify(mention), mention);
	}

	const kept = [...valid.values()];

	return Buffer.byteLength(JSON.stringify(kept)) > INTERNAL_CONFIG.CHAT_MENTIONS_MAX_BYTES ? [] : kept;
}

/** The date a client sent when the server can bound it; any other value is undefined, stored as the server's time. */
export const validDate = (value: unknown): number | undefined =>
	Number.isSafeInteger(value) ? (value as number) : undefined;

/** The chat a client named, `all` when it named none; undefined for any other value, which is never stored. */
export const validChannel = (value: unknown): MeetChatChannel | undefined =>
	value === undefined ? 'all' : MEET_CHAT_CHANNELS.find((channel) => channel === value);

/** The ids of the files a client sent, without duplicates; none when it sent anything but a list of up to the limit. */
const validFileIds = (fileIds: unknown): string[] =>
	Array.isArray(fileIds) && fileIds.length <= MEET_CHAT_MAX_FILES && fileIds.every((id) => typeof id === 'string')
		? [...new Set(fileIds)]
		: [];

interface QueuedMessage {
	message: ChatMessageToSave;
	confirm: (confirmed: boolean) => void;
}

/**
 * Stores the chat messages the participants of the meetings that save their chat send through their saving
 * connection, and confirms each one to its sender.
 */
@injectable()
export class ChatMessageStoreService {
	private queue: QueuedMessage[] = [];
	private flushing = false;

	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(WebhookDispatcherService) protected webhookDispatcher: WebhookDispatcherService,
		@inject(ChatAccessService) protected chatAccess: ChatAccessService,
		@inject(FileRepository) protected fileRepository: FileRepository
	) {}

	/**
	 * Stores the message a participant sent and sends its `chatMessageReceived` webhook when this call stored it.
	 * Messages that arrive while a write is in flight are written together.
	 * A message without a valid message id, or whose write fails, is left unconfirmed, for its sender to send
	 * again. One whose text is refused is confirmed without being stored, so it does not hold the sender's next
	 * ones back. A malformed `replyTo` is dropped and the message stored without it; so are the malformed
	 * entries of `mentions`, the whole list when it is over the limit, and a `sendDate` that is not an integer
	 * (the server's time dates the message then). One for a chat that does not exist is confirmed without being stored,
	 * and so is one for the moderators chat whose sender LiveKit lists without the right to write there; while LiveKit
	 * cannot say, it stays unconfirmed. The files it lists are the ones this server recorded as sent in that very
	 * message by its sender, whatever the client says of them; a message without text is stored only when one is
	 * found, and once it is stored they are kept for as long as it is.
	 *
	 * @param meeting - The meeting the participant is in
	 * @param participant - The sender, as the server authenticated them
	 * @returns Whether the message has to be confirmed to its sender
	 */
	async store(
		{ roomId, meetingId, meetingStartDate }: ChatMeeting,
		participant: MeetChatMessage['participant'],
		{ messageId, channel: requestedChannel, text, fileIds, replyTo, mentions, sendDate }: MeetChatSaveRequest
	): Promise<boolean> {
		if (!isChatMessageIdOf(messageId, participant.participantIdentity!)) {
			this.logger.debug(
				`Dropped a chat message of '${participant.participantIdentity}' in room '${roomId}': not an id of its sender`
			);
			return false;
		}

		const channel = validChannel(requestedChannel);

		const sentFileIds = validFileIds(fileIds);

		if (
			!channel ||
			(!text.trim() && sentFileIds.length === 0) ||
			text.length > INTERNAL_CONFIG.CHAT_MESSAGE_MAX_LENGTH
		) {
			return true;
		}

		const verdict = await this.chatAccess.canWrite(roomId, participant.participantIdentity!, channel);

		if (verdict !== 'allowed') return verdict === 'refused';

		let files: MeetChatFile[];

		try {
			files = await this.findFiles({ roomId, meetingId, messageId, channel }, participant, sentFileIds);
		} catch (error) {
			this.logger.error(`Error reading the files of chat message '${messageId}' of room '${roomId}':`, error);
			return false;
		}

		if (!text.trim() && files.length === 0) return true;

		const reply = validReplyTo(replyTo);
		const mentioned = validMentions(mentions);

		const confirmed = await new Promise<boolean>((resolve) => {
			this.queue.push({
				message: {
					roomId,
					meetingId,
					meetingStartDate,
					messageId,
					channel,
					text: text.trim() ? text : '',
					participant,
					sendDate: validDate(sendDate),
					...(files.length > 0 && { files }),
					...(reply && { replyTo: reply }),
					...(mentioned.length > 0 && { mentions: mentioned })
				},
				confirm: resolve
			});
			void this.flush();
		});

		return confirmed && (await this.keep(roomId, participant.participantIdentity!, messageId, files));
	}

	/**
	 * The files recorded as sent in the message by its sender, in the order the client listed them.
	 */
	protected async findFiles(
		message: { roomId: string; meetingId: string; messageId: string; channel: MeetChatChannel },
		{ participantIdentity }: MeetChatMessage['participant'],
		fileIds: string[]
	): Promise<MeetChatFile[]> {
		if (fileIds.length === 0) return [];

		const recorded = await this.fileRepository.findSentOfMessage({ ...message, sender: participantIdentity });
		const byId = new Map(recorded.map((file) => [file.fileId, toChatFile(file)]));

		return fileIds.flatMap((fileId) => byId.get(fileId) ?? []);
	}

	/**
	 * Marks as kept the files the stored message lists, which a repeat of the message does again. A message stored
	 * earlier lists the files it was stored with, whatever this repeat lists.
	 *
	 * @returns Whether it did
	 */
	protected async keep(roomId: string, sender: string, messageId: string, files: MeetChatFile[]): Promise<boolean> {
		if (files.length === 0) return true;

		try {
			const listed = await Promise.all(
				files.map(async ({ fileId }) =>
					(await this.chatMessageRepository.messageHasFile(roomId, sender, messageId, fileId)) ? [fileId] : []
				)
			);
			await this.fileRepository.markKept(listed.flat());
			return true;
		} catch (error) {
			this.logger.error(`Error keeping the files of chat message '${messageId}':`, error);
			return false;
		}
	}

	/**
	 * Writes what is queued, one write at a time: whatever arrives while one is in flight goes in the next,
	 * so a lone message is written at once and a group forms only under load.
	 */
	protected async flush(): Promise<void> {
		if (this.flushing) return;

		this.flushing = true;

		try {
			while (this.queue.length > 0) {
				await this.write(this.queue.splice(0));
			}
		} finally {
			this.flushing = false;
		}
	}

	/**
	 * Writes a group, one message once however many callers sent it, and answers each caller.
	 */
	protected async write(group: QueuedMessage[]): Promise<void> {
		const callers = [
			...Map.groupBy(group, ({ message: { roomId, participant, messageId } }) =>
				JSON.stringify([roomId, participant.participantIdentity, messageId])
			).values()
		];
		let inserted: MeetChatMessage[] = [];
		let failedIndexes = new Set<number>();

		try {
			if (callers.length === 1) {
				const stored = await this.chatMessageRepository.save(callers[0][0].message);
				inserted = stored ? [stored] : [];
			} else {
				({ inserted, failedIndexes } = await this.chatMessageRepository.saveMany(
					callers.map(([{ message }]) => message)
				));
			}
		} catch {
			failedIndexes = new Set(callers.keys());
		}

		this.webhookDispatcher.sendChatMessageReceivedWebhooks(inserted);
		callers.forEach((sameMessage, index) =>
			sameMessage.forEach(({ confirm }) => confirm(!failedIndexes.has(index)))
		);
	}
}
