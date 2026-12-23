import type { MeetChatMessageParticipant, MeetChatSaveRequest } from '@openvidu-meet/typings';
import {
	MEET_CHAT_SAVE_CREDENTIAL,
	MeetChatSaveMessageType,
	MeetWebSocketCloseCode,
	participantTypeOf
} from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import ms from 'ms';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import { OpenViduMeetError } from '../models/error.model.js';
import type { WebSocketConnection, WebSocketFeature, WebSocketResolution } from '../models/websocket.model.js';
import { withTimeout } from '../utils/concurrency.utils.js';
import type { ChatChangeOutcome } from './chat-change-store.service.js';
import { ChatChangeStoreService } from './chat-change-store.service.js';
import { ChatMessageStoreService } from './chat-message-store.service.js';
import type { ChatMeeting } from './chat-message-store.service.js';
import { ChatSaveLimiter } from './chat-save-limiter.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { TokenService } from './token.service.js';
import { WebSocketService } from './websocket.service.js';

/** What the connection of a participant keeps of the check that opened it. */
export interface ChatSaveContext {
	token: string;
	meeting: ChatMeeting;
	participant: MeetChatMessageParticipant;
	nextCheckAt: number;
}

type ChatSaveConnection = WebSocketConnection<ChatSaveContext>;

const CHECK_TIMED_OUT = Symbol('check timed out');
const SAVE_MESSAGE: string = MeetChatSaveMessageType.SAVE;
const REACT_MESSAGE: string = MeetChatSaveMessageType.REACT;
const EDIT_MESSAGE: string = MeetChatSaveMessageType.EDIT;
const DELETE_MESSAGE: string = MeetChatSaveMessageType.DELETE;

/**
 * The saving connection of a participant, opened with their room member token and addressed by their
 * identity, in a meeting that saves its chat. It stores the messages, the reaction changes, the edits and the
 * deletions its participant sends as the participant the server authenticated, and confirms each on the connection.
 *
 * It stores one frame at a time: a message or a change that arrives while the previous one is being
 * stored is ignored and its sender sends it again. So is one over the limit saved per participant (`ChatSaveLimiter`).
 *
 * The right to open one is checked when it opens and again when `WebSocketService.recheck` names it (one asked for
 * while a check runs is made once it ends) and, whatever happens, at the ping cycle that follows each
 * `CHAT_SAVE_RECHECK_INTERVAL`. A check that cannot be made changes nothing: the connection stays open and is checked
 * again later.
 */
@injectable()
export class ChatSaveRealtimeHandler implements WebSocketFeature<ChatSaveContext> {
	readonly credential = MEET_CHAT_SAVE_CREDENTIAL;
	protected readonly checking = new WeakSet<ChatSaveConnection>();
	protected readonly checkAgain = new WeakSet<ChatSaveConnection>();
	protected readonly storing = new WeakSet<ChatSaveConnection>();
	protected readonly limited = new WeakSet<ChatSaveConnection>();

	constructor(
		@inject(WebSocketService) webSocketService: WebSocketService,
		@inject(TokenService) protected tokenService: TokenService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(ChatMessageStoreService) protected chatMessageStore: ChatMessageStoreService,
		@inject(ChatChangeStoreService) protected chatChangeStore: ChatChangeStoreService,
		@inject(LoggerService) protected logger: LoggerService,
		@inject(ChatSaveLimiter) protected chatSaveLimiter: ChatSaveLimiter
	) {
		webSocketService.register(this);
	}

	/**
	 * @returns The connection the token opens, or null when it is refused, the `401` of a token that is no
	 * longer valid included
	 * @throws A failure to check: LiveKit, MongoDB or Redis not answering
	 */
	async resolve(token: string): Promise<WebSocketResolution<ChatSaveContext> | null> {
		const context = await this.check(token);
		return (
			context && { roomId: context.meeting.roomId, address: context.participant.participantIdentity!, context }
		);
	}

	onOpen(connection: ChatSaveConnection): void {
		connection.send(MeetChatSaveMessageType.READY);
	}

	onPong(connection: ChatSaveConnection): Promise<void> | void {
		if (Date.now() >= connection.context.nextCheckAt) return this.onRecheck(connection);
	}

	async onMessage(connection: ChatSaveConnection, type: string, data: unknown): Promise<void> {
		if (!this.chatSaveLimiter.take(connection.roomId, connection.context.participant.participantIdentity!)) {
			if (!this.limited.has(connection)) {
				this.limited.add(connection);
				this.logger.warn(
					`The saving connection of '${connection.context.participant.participantIdentity}' in room '${connection.roomId}' exceeds the chat saving limit. Its messages over it are not saved`
				);
			}

			return;
		}

		const process = this.processorOf(connection, type, data);

		if (!process || this.storing.has(connection)) return;

		this.storing.add(connection);

		try {
			await process();
		} finally {
			this.storing.delete(connection);
		}
	}

	/** What stores the frame, or undefined when it is none the connection takes. */
	protected processorOf(
		connection: ChatSaveConnection,
		type: string,
		data: unknown
	): (() => Promise<void>) | undefined {
		const { meeting, participant } = connection.context;
		const {
			changeId,
			messageId,
			channel,
			text,
			fileIds,
			sender,
			reaction,
			remove,
			replyTo,
			mentions,
			sendDate,
			editDate,
			deleteDate
		} = (data ?? {}) as Record<string, unknown>;

		if (type === SAVE_MESSAGE && typeof messageId === 'string' && typeof text === 'string') {
			return async () => {
				if (
					await this.chatMessageStore.store(meeting, participant, {
						messageId,
						channel: channel as MeetChatSaveRequest['channel'],
						text,
						fileIds: fileIds as MeetChatSaveRequest['fileIds'],
						replyTo: replyTo as MeetChatSaveRequest['replyTo'],
						mentions: mentions as MeetChatSaveRequest['mentions'],
						sendDate: sendDate as MeetChatSaveRequest['sendDate']
					})
				) {
					connection.send(MeetChatSaveMessageType.SAVED, { messageId });
				}
			};
		}

		if (typeof changeId !== 'string') return;

		let change: () => Promise<ChatChangeOutcome>;

		if (type === REACT_MESSAGE) {
			change = () =>
				this.chatChangeStore.react(meeting, participant, { messageId, channel, sender, reaction, remove });
		} else if (type === EDIT_MESSAGE) {
			change = () =>
				this.chatChangeStore.edit(meeting, participant, { messageId, channel, text, mentions, editDate });
		} else if (type === DELETE_MESSAGE) {
			change = () =>
				this.chatChangeStore.delete(meeting, participant, { messageId, channel, sender, deleteDate });
		} else {
			return;
		}

		return async () => {
			const outcome = await change();

			if (outcome === 'confirmed') {
				connection.send(MeetChatSaveMessageType.SAVED, { changeId });
			} else if (outcome === 'missing') {
				connection.send(MeetChatSaveMessageType.MISSING, { changeId });
			}
		};
	}

	async onRecheck(connection: ChatSaveConnection): Promise<void> {
		if (this.checking.has(connection)) {
			this.checkAgain.add(connection);
			return;
		}

		this.checking.add(connection);

		try {
			do {
				this.checkAgain.delete(connection);
				connection.context.nextCheckAt = this.nextCheckAt();
				await this.recheck(connection);
			} while (this.checkAgain.has(connection));
		} finally {
			this.checking.delete(connection);
		}
	}

	private async recheck(connection: ChatSaveConnection): Promise<void> {
		try {
			const context = await withTimeout(
				this.check(connection.context.token),
				ms(INTERNAL_CONFIG.WEBSOCKET_CREDENTIAL_TIMEOUT),
				CHECK_TIMED_OUT
			);

			if (context === CHECK_TIMED_OUT) {
				this.logger.warn(`Could not check a chat saving connection of room '${connection.roomId}' in time`);
			} else if (context?.meeting.meetingId !== connection.context.meeting.meetingId) {
				connection.close(MeetWebSocketCloseCode.FORBIDDEN);
			}
		} catch (error) {
			this.logger.warn(`Could not check a chat saving connection of room '${connection.roomId}'`, error);
		}
	}

	/** Slightly short of the interval, so that the ping cycle that follows still checks within it. */
	protected nextCheckAt(): number {
		return Date.now() + ms(INTERNAL_CONFIG.CHAT_SAVE_RECHECK_INTERVAL) * (0.8 + Math.random() * 0.1);
	}

	/**
	 * Whether the token's participant may save the chat of the meeting they are in: the token is valid and
	 * holds `chatRead` and `chatWrite`, and LiveKit lists the participant in a meeting of Meet that saves its
	 * chat.
	 */
	protected async check(token: string): Promise<ChatSaveContext | null> {
		const verified = await this.verifyToken(token);

		if (!verified) return null;

		const { participantIdentity: identity, metadata } = verified;
		const { roomId, permissions } = metadata;

		if (!identity || !permissions.chatRead || !permissions.chatWrite) return null;

		const room = await this.livekitService.findRoom(roomId);

		if (
			!room ||
			!MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet(room.metadata) ||
			!MeetRoomHelper.metadataSavesChat(room.metadata)
		) {
			return null;
		}

		const participant = await this.livekitService.findParticipant(roomId, identity);
		const participantMetadata = participant && MeetParticipantHelper.parseMeetingMetadata(participant);

		if (!participant || !MeetParticipantHelper.isStandardParticipant(participant) || !participantMetadata) {
			return null;
		}

		return {
			token,
			meeting: {
				roomId,
				meetingId: room.sid,
				meetingStartDate:
					MeetRoomHelper.extractMeetingStartDateFromMetadata(room.metadata) ??
					Number(room.creationTime) * 1000
			},
			participant: {
				participantIdentity: identity,
				...(participant.name && { participantName: participant.name }),
				type: participantTypeOf(participantMetadata)
			},
			nextCheckAt: this.nextCheckAt()
		};
	}

	protected async verifyToken(
		token: string
	): Promise<Awaited<ReturnType<TokenService['verifyRoomMemberToken']>> | null> {
		try {
			return await this.tokenService.verifyRoomMemberToken(token);
		} catch (error) {
			if (error instanceof OpenViduMeetError && error.statusCode === 401) return null;

			throw error;
		}
	}
}
