import { DisconnectReason } from '@livekit/protocol';
import type {
	ContinualGatheringPolicy,
	IceTransportType,
	Room,
	RtcConfiguration,
	TextStreamReader
} from '@livekit/rtc-node';
import {
	MEET_CHAT_SAVER_IDENTITY,
	MeetChatSaveTransport,
	MeetChatStreamAttribute,
	participantTypeOf
} from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { AccessToken, RoomConfiguration } from 'livekit-server-sdk';
import ms from 'ms';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MEET_ENV } from '../environment.js';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import { withTimeout } from '../utils/concurrency.utils.js';
import { ChatMessageStoreService } from './chat-message-store.service.js';
import type { ChatMeeting } from './chat-message-store.service.js';
import { ChatSaveLimiter } from './chat-save-limiter.js';
import { FrontendEventService } from './frontend-event.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';

const CHAT_TOPIC = 'chat';

/**
 * The binding's enums are values of its native module, which loads only when a saver joins, so these are their
 * numbers, which the compiler checks.
 */
const SAVER_RTC_CONFIGURATION: RtcConfiguration = {
	continualGatheringPolicy: 0 satisfies ContinualGatheringPolicy.GATHER_ONCE,
	iceTransportType: 2 satisfies IceTransportType.TRANSPORT_ALL,
	iceServers: []
};

/** A meeting this replica saves the chat of: the connection and what every message it stores shares. */
interface SaverConnection extends ChatMeeting {
	room: Room;
	/** The senders this connection already warned about for exceeding the saving limit. */
	limited: Set<string>;
}

interface BindingRoomInternals {
	onFfiEvent: (...args: unknown[]) => void;
	ffiHandle?: { dispose(): void };
}

interface BindingGlobal {
	_ffiClientInstance?: { removeListener(event: string, listener: (...args: unknown[]) => void): unknown };
}

/**
 * Stores the chat of the meetings that save it. For each one, one replica holds a hidden, subscribe-only
 * participant (the chat saver) that receives the chat text streams a browser sends it, stores each message
 * and confirms it to its sender.
 */
@injectable()
export class ChatSaverService {
	protected readonly connections = new Map<string, SaverConnection>();
	/** The rooms with an ensureSaver running, and whether another trigger arrived meanwhile. */
	protected readonly opening = new Map<string, boolean>();
	protected readonly checks = new Set<Promise<void>>();
	protected stopping = false;

	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(FrontendEventService) protected frontendEventService: FrontendEventService,
		@inject(ChatMessageStoreService) protected chatMessageStore: ChatMessageStoreService,
		@inject(ChatSaveLimiter) protected chatSaveLimiter: ChatSaveLimiter
	) {}

	/**
	 * Joins the meeting of a room as its chat saver when the meeting saves its chat, a person is connected
	 * to it and no saver, of this replica or another, is. A trigger that arrives while one for the same room runs
	 * checks the room again once that one ends. Nothing joins once the replica is stopping. A failure is
	 * logged, never thrown: the meeting goes on unsaved until the next trigger.
	 *
	 * @param roomId - The ID of the room, which is the name of its LiveKit room
	 * @param roomMetadata - The metadata of the LiveKit room when the caller already has it, read from LiveKit otherwise
	 */
	async ensureSaver(roomId: string, roomMetadata?: string): Promise<void> {
		if (this.stopping) return;

		if (this.opening.has(roomId)) {
			this.opening.set(roomId, true);
			return;
		}

		this.opening.set(roomId, false);

		const check = this.joinIfNeeded(roomId, roomMetadata);
		this.checks.add(check);

		try {
			await check;
		} catch (error) {
			this.logger.error(`The chat saver could not join the meeting of room '${roomId}'`, error);
		} finally {
			this.checks.delete(check);
			const triggeredAgain = this.opening.get(roomId);
			this.opening.delete(roomId);

			if (triggeredAgain) void this.ensureSaver(roomId);
		}
	}

	/**
	 * Stops joining meetings and leaves every meeting this replica saves, the ones it was joining included,
	 * so that LiveKit reports each departure at once and another replica takes them over.
	 */
	async leaveAll(): Promise<void> {
		this.stopping = true;
		await Promise.allSettled(this.checks);
		await Promise.all([...this.connections.keys()].map((roomId) => this.leave(roomId)));
	}

	/**
	 * Leaves the meeting of a room, if this replica saves it.
	 *
	 * @param roomId - The ID of the room
	 * @param meetingId - The meeting to leave; the one this replica saves, whichever it is, when omitted
	 */
	async leave(roomId: string, meetingId?: string): Promise<void> {
		const connection = this.connections.get(roomId);

		if (!connection || (meetingId && connection.meetingId !== meetingId)) return;

		await this.disconnect(connection);
	}

	/** Forgets a connection unless a newer one of its room replaced it. */
	protected unregister({ room, roomId }: SaverConnection): void {
		if (this.connections.get(roomId)?.room === room) {
			this.connections.delete(roomId);
		}
	}

	/**
	 * Disconnects a connection this replica made, forgetting it unless a newer one replaced it.
	 */
	protected async disconnect(connection: SaverConnection): Promise<void> {
		const { room, roomId } = connection;
		this.unregister(connection);

		try {
			await room.disconnect();
		} catch (error) {
			this.logger.warn(`Error disconnecting the chat saver of room '${roomId}'`, error);
		}
	}

	/**
	 * The meeting saves its chat through the hidden participant when its LiveKit room is Meet's and the config
	 * and the transport in its metadata, the ones the meeting started with, say so.
	 */
	protected savesChat(roomMetadata?: string): boolean {
		return (
			MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet(roomMetadata) &&
			MeetRoomHelper.metadataSavesChat(roomMetadata) &&
			MeetRoomHelper.metadataChatSaveTransport(roomMetadata) === MeetChatSaveTransport.PARTICIPANT
		);
	}

	/**
	 * What the media server lists says nothing about who is in a meeting after a restart, so the saver joins
	 * only where its own identity is not connected and the person who joined last is: it is then never the
	 * first to enter the room, which a join with its own room configuration would create.
	 */
	protected async joinIfNeeded(roomId: string, roomMetadata?: string): Promise<void> {
		const metadata = roomMetadata || (await this.livekitService.findRoom(roomId))?.metadata;

		if (!this.savesChat(metadata)) return;

		if (await this.livekitService.isParticipantConnected(roomId, MEET_CHAT_SAVER_IDENTITY)) return;

		if (!(await this.livekitService.roomHasConnectedParticipant(roomId))) return;

		if (this.connections.has(roomId)) {
			this.logger.warn(`The chat saver of room '${roomId}' is not connected any more. Replacing its connection`);
			await this.leave(roomId);
		}

		await this.join(roomId);
	}

	protected async join(roomId: string): Promise<void> {
		const room = await this.createRoom();
		room.once('disconnected', () => this.releaseBindingRoom(room));

		try {
			await room.connect(MEET_ENV.LIVEKIT_URL_PRIVATE, await this.createToken(roomId), {
				autoSubscribe: false,
				dynacast: false,
				dataStream: { maxPayloadByteLength: INTERNAL_CONFIG.CHAT_SAVER_MAX_STREAM_BYTES },
				rtcConfig: SAVER_RTC_CONFIGURATION
			});
			const meetingId = await room.getSid();

			if (!room.isConnected) return;

			if (this.stopping) {
				await room.disconnect();
				return;
			}

			if (!this.savesChat(room.metadata)) {
				this.logger.info(`The chat saver found no meeting of Meet that saves its chat in room '${roomId}'`);
				await room.disconnect();
				return;
			}

			const connection: SaverConnection = {
				room,
				limited: new Set(),
				roomId,
				meetingId,
				meetingStartDate:
					MeetRoomHelper.extractMeetingStartDateFromMetadata(room.metadata) ?? room.creationTime.getTime()
			};
			this.connections.set(roomId, connection);
			room.registerTextStreamHandler(CHAT_TOPIC, (reader, { identity }) => {
				this.saveMessage(connection, reader, identity).catch((error: unknown) =>
					this.logger.error(`Error saving a chat message of room '${roomId}'`, error)
				);
			});
			room.on('reconnecting', () => {
				this.logger.info(`The chat saver of room '${roomId}' lost the media server. Leaving`);
				void this.disconnect(connection);
			});
			room.on('disconnected', (reason) => this.forget(connection, reason));
			this.logger.info(`The chat saver joined the meeting '${meetingId}' of room '${roomId}'`);
		} catch (error) {
			await room.disconnect().catch(() => this.releaseBindingRoom(room));
			throw error;
		}
	}

	/**
	 * The `Room` of the native binding, loaded when a meeting first needs it.
	 */
	protected async createRoom(): Promise<Room> {
		const { Room } = await import('@livekit/rtc-node');
		return new Room();
	}

	/**
	 * Hidden and subscribe-only, as an egress is, but of the `agent` kind, so the room is not reported as
	 * recording. Its room configuration only applies when its join creates the LiveKit room, which closes
	 * by itself a second later, and marks that room as not being a meeting of Meet.
	 */
	protected createToken(roomId: string): Promise<string> {
		const token = new AccessToken(MEET_ENV.LIVEKIT_API_KEY, MEET_ENV.LIVEKIT_API_SECRET, {
			identity: MEET_CHAT_SAVER_IDENTITY,
			attributes: { ...MeetParticipantHelper.CHAT_SAVER_ATTRIBUTES }
		});
		token.kind = 'agent';
		token.addGrant({
			roomJoin: true,
			room: roomId,
			hidden: true,
			agent: true,
			canSubscribe: true,
			canPublish: false,
			canPublishData: false
		});
		token.roomConfig = new RoomConfiguration({
			metadata: MeetRoomHelper.CHAT_SAVER_ROOM_METADATA,
			emptyTimeout: 1
		});
		return token.toJwt();
	}

	protected forget(connection: SaverConnection, reason: number): void {
		this.unregister(connection);
		this.logger.debug(`The chat saver left room '${connection.roomId}': ${DisconnectReason[reason]}`);
	}

	/**
	 * `@livekit/rtc-node` 1.2.3 releases a room only in `disconnect()`, which does nothing once the server
	 * has disconnected it: the room would stay subscribed to every event of the binding and keep its
	 * native handle for as long as the process lives.
	 */
	protected releaseBindingRoom(room: Room): void {
		const { onFfiEvent, ffiHandle } = room as unknown as BindingRoomInternals;
		(globalThis as BindingGlobal)._ffiClientInstance?.removeListener('ffi_event', onFfiEvent);
		room.removeAllListeners();
		ffiHandle?.dispose();
	}

	/**
	 * Stores the message a text stream carries and confirms it to its sender. A message is left
	 * unconfirmed, for its sender to send again, when its sender is over the saving limit, its stream does
	 * not end in time or in error, its sender is unknown or {@link ChatMessageStoreService.store} leaves it so.
	 */
	protected async saveMessage(
		{ room, roomId, meetingId, meetingStartDate, limited }: SaverConnection,
		reader: TextStreamReader,
		senderIdentity: string
	): Promise<void> {
		if (!this.chatSaveLimiter.take(roomId, senderIdentity)) {
			if (!limited.has(senderIdentity)) {
				limited.add(senderIdentity);
				this.logger.warn(
					`'${senderIdentity}' exceeds the chat saving limit in room '${roomId}'. Its messages over it are not saved`
				);
			}

			await reader.close();
			return;
		}

		const text = await this.readText(reader);
		const messageId = reader.info.attributes?.[MeetChatStreamAttribute.MESSAGE_ID];

		if (text === undefined || !messageId) {
			this.logger.debug(`Dropped a chat stream of '${senderIdentity}' in room '${roomId}': unreadable or no id`);
			return;
		}

		const sender = room.remoteParticipants.get(senderIdentity);
		const senderMetadata = sender && MeetParticipantHelper.parseMeetingMetadata(sender);

		if (!sender || !senderMetadata) {
			this.logger.debug(`Dropped a chat message of unknown sender '${senderIdentity}' in room '${roomId}'`);
			return;
		}

		const confirmed = await this.chatMessageStore.store(
			{ roomId, meetingId, meetingStartDate },
			{
				identity: senderIdentity,
				...(sender.name && { name: sender.name }),
				type: participantTypeOf(senderMetadata)
			},
			{ messageId, text }
		);

		if (confirmed) {
			await this.frontendEventService.sendChatMessageSavedSignal(roomId, senderIdentity, messageId);
		}
	}

	/**
	 * Reads a text stream to its end.
	 *
	 * @returns The text, or undefined when the stream ended in error (a message over the size the saver
	 * reads, a disconnection) or had not ended in time
	 */
	protected async readText(reader: TextStreamReader): Promise<string | undefined> {
		const text = await withTimeout(
			reader.readAll().catch(() => undefined),
			ms(INTERNAL_CONFIG.CHAT_SAVER_STREAM_TIMEOUT),
			undefined
		);

		if (text === undefined) {
			await reader.close();
		}

		return text;
	}
}
