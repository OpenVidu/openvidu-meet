import { Room as RtcRoom, RoomEvent } from '@livekit/rtc-node';
import type { MeetChatMessage, MeetChatSaveConfirmation, MeetWebSocketMessage } from '@openvidu-meet/typings';
import {
	MEET_CHAT_SAVE_CREDENTIAL,
	MEET_CHAT_SAVER_IDENTITY,
	MeetChatSaveMessageType,
	MeetChatStreamAttribute,
	MeetSignalType
} from '@openvidu-meet/typings';
import { jwtDecode } from 'jwt-decode';
import type { ClaimGrants } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { MEET_ENV } from '../../src/environment.js';
import { pollUntil } from './wait-helpers.js';
import type { WebSocketReplica } from './websocket-replica.js';

export const RESEND_INTERVAL_MS = 500;
const RESEND_DEADLINE_MS = 20_000;

/** The saving connection of a participant, opened with their room member token on a replica this process plays. */
export class SavingConnection {
	/** Settles when the server accepts the connection, and fails with the close code when it closes it first. */
	readonly ready: Promise<void>;
	/** The close code of the connection. */
	readonly closed: Promise<number>;
	/** Everything the server sent but heartbeats. */
	readonly messages: MeetWebSocketMessage[] = [];
	private readonly socket: WebSocket;

	constructor(replica: WebSocketReplica, token: string, onSaved: (messageId: string) => void) {
		this.socket = new WebSocket(replica.url(`${MEET_CHAT_SAVE_CREDENTIAL}=${encodeURIComponent(token)}`));
		this.socket.on('error', () => {});
		this.closed = new Promise((resolve) => this.socket.on('close', resolve));
		this.ready = new Promise<void>((resolve, reject) => {
			this.socket.on('message', (frame) => {
				const message = JSON.parse(String(frame)) as MeetWebSocketMessage;

				if (message.type === 'heartbeat') return;

				this.messages.push(message);

				if (message.type === MeetChatSaveMessageType.READY) resolve();

				if (message.type === MeetChatSaveMessageType.SAVED) {
					onSaved((message.data as MeetChatSaveConfirmation).messageId);
				}
			});
			void this.closed.then((code) =>
				reject(new Error(`The saving connection closed with ${code} before it was ready`))
			);
		});
		this.ready.catch(() => {});
	}

	get isOpen(): boolean {
		return this.socket.readyState === WebSocket.OPEN;
	}

	/** Sends the message to be stored; a connection that is not open sends nothing. */
	save(messageId: string, text: string, extra: Record<string, unknown> = {}): void {
		if (this.isOpen) {
			this.socket.send(
				JSON.stringify({ type: MeetChatSaveMessageType.SAVE, data: { messageId, text, ...extra } })
			);
		}
	}

	/** Sends the message the moment the socket opens, before the server has had the chance to close it. */
	saveOnOpen(messageId: string, text: string): void {
		this.socket.once('open', () => this.save(messageId, text));
	}

	close(): void {
		this.socket.terminate();
	}
}

interface SendOptions {
	messageId?: string;
	/** Extra attributes of the stream, and fields of the copy sent on the saving connection. */
	attributes?: Record<string, string>;
	/** Who the text goes to through the media server. */
	to?: string[];
}

/**
 * A participant of the meeting that sends chat as the browser does and hears the server confirm each message:
 * through the hidden participant, or, once it has opened its saving connection, through that.
 */
export class ChatClient {
	readonly confirmed: string[] = [];
	readonly systemMessages: MeetChatMessage[] = [];
	readonly received: { identity: string; text: string }[] = [];
	/** The changes of a participant the media server told this client of, in the order it did. */
	readonly participantChanges: string[] = [];
	saving?: SavingConnection;

	private constructor(
		readonly identity: string,
		private readonly room: RtcRoom,
		readonly jwt: string
	) {
		room.registerTextStreamHandler('chat', async (reader, { identity: sender }) => {
			this.received.push({ identity: sender, text: await reader.readAll() });
		});
		for (const event of [
			RoomEvent.ParticipantMetadataChanged,
			RoomEvent.ParticipantNameChanged,
			RoomEvent.ParticipantAttributesChanged
		]) {
			room.on(event, () => this.participantChanges.push(event));
		}

		room.on('dataReceived', (payload, _participant, _kind, topic) => {
			if (topic === MeetSignalType.MEET_CHAT_MESSAGE_SAVED) {
				this.confirmed.push((JSON.parse(new TextDecoder().decode(payload)) as { messageId: string }).messageId);
			}

			if (topic === MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE) {
				this.systemMessages.push(JSON.parse(new TextDecoder().decode(payload)) as MeetChatMessage);
			}
		});
	}

	/** Joins the meeting, and opens the saving connection on the replica when one is given. */
	static async connect(jwt: string, savingReplica?: WebSocketReplica): Promise<ChatClient> {
		const room = new RtcRoom();
		await room.connect(MEET_ENV.LIVEKIT_URL_PRIVATE, jwt, { autoSubscribe: false, dynacast: false });
		const client = new ChatClient(jwtDecode<ClaimGrants>(jwt).sub!, room, jwt);

		if (savingReplica) await client.openSaving(savingReplica);

		return client;
	}

	/** Opens a saving connection with the token given, the one the client joined with by default, and sends what it saves on it from now on. */
	async openSaving(replica: WebSocketReplica, token = this.jwt): Promise<SavingConnection> {
		this.saving?.close();
		this.saving = new SavingConnection(replica, token, (messageId) => this.confirmed.push(messageId));
		await this.saving.ready;
		return this.saving;
	}

	/**
	 * Sends a text the way the chat does: to the saver only, unless told otherwise. With a saving connection
	 * the saver is not addressed: the copy goes on the connection and the text only to who `to` names.
	 */
	async send(
		text: string,
		{
			messageId = randomUUID(),
			attributes = {},
			to = this.saving ? [] : [MEET_CHAT_SAVER_IDENTITY]
		}: SendOptions = {}
	): Promise<string> {
		this.saving?.save(messageId, text, attributes);

		if (to.length > 0) {
			await this.room.localParticipant!.sendText(text, {
				topic: 'chat',
				destinationIdentities: to,
				attributes: { [MeetChatStreamAttribute.MESSAGE_ID]: messageId, ...attributes }
			});
		}

		return messageId;
	}

	async waitUntilConfirmed(messageId: string): Promise<void> {
		await pollUntil(async () => this.confirmed.includes(messageId), {
			errorMessage: `Message '${messageId}' was not confirmed`
		});
	}

	async waitUntilSystemMessage(messageId: string): Promise<MeetChatMessage> {
		await pollUntil(async () => this.systemMessages.some((message) => message.messageId === messageId), {
			errorMessage: `System message '${messageId}' was not received`
		});
		return this.systemMessages.find((message) => message.messageId === messageId)!;
	}

	/**
	 * Sends the message again, as the chat does while the server has not confirmed it. The saver learns of a
	 * participant a moment after they join, and drops what it cannot attribute yet, so the first message of a
	 * test is stored by a resend.
	 */
	async sendUntilConfirmed(
		text: string,
		{ messageId = randomUUID(), ...options }: SendOptions = {}
	): Promise<string> {
		const deadline = Date.now() + RESEND_DEADLINE_MS;

		while (!this.confirmed.includes(messageId)) {
			if (Date.now() > deadline) throw new Error(`Message '${messageId}' was not confirmed`);

			await this.send(text, { messageId, ...options });
			await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
		}

		return messageId;
	}

	disconnect(): Promise<void> {
		this.saving?.close();
		return this.leaveMeeting();
	}

	/** Leaves the meeting and keeps the saving connection, as a modified client would. */
	leaveMeeting(): Promise<void> {
		return this.room.disconnect();
	}
}
