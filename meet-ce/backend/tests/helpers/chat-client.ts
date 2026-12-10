import type { MeetChatSaveConfirmation, MeetWebSocketMessage } from '@openvidu-meet/typings';
import { MEET_CHAT_SAVE_CREDENTIAL, MeetChatSaveMessageType } from '@openvidu-meet/typings';
import { jwtDecode } from 'jwt-decode';
import type { ClaimGrants } from 'livekit-server-sdk';
import { RoomServiceClient } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { MEET_ENV } from '../../src/environment.js';
import { joinFakeParticipant, leaveFakeParticipant } from './livekit-cli-helpers.js';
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
	/** Extra fields of the copy sent on the saving connection. */
	attributes?: Record<string, string>;
}

/**
 * A participant in the meeting, joined with the `lk` CLI under the identity and metadata of a token, that saves
 * its chat the way the browser does: through its saving connection, whose confirmations it hears.
 */
export class ChatClient {
	readonly confirmed: string[] = [];
	saving?: SavingConnection;

	private constructor(
		readonly identity: string,
		private readonly roomId: string,
		readonly jwt: string
	) {}

	/** Joins the meeting, and opens the saving connection on the replica when one is given. */
	static async connect(jwt: string, savingReplica?: WebSocketReplica): Promise<ChatClient> {
		const { sub, name, metadata, video } = jwtDecode<ClaimGrants>(jwt);
		const roomId = video!.room!;

		await joinFakeParticipant(roomId, sub!, metadata, { publishDemo: false });

		if (name) {
			const roomService = new RoomServiceClient(
				MEET_ENV.LIVEKIT_URL_PRIVATE.replace(/^ws/, 'http'),
				MEET_ENV.LIVEKIT_API_KEY,
				MEET_ENV.LIVEKIT_API_SECRET
			);
			await roomService.updateParticipant(roomId, sub!, { name });
		}

		const client = new ChatClient(sub!, roomId, jwt);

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

	/** Sends a text the way the chat does, on the saving connection. */
	async send(text: string, { messageId = randomUUID(), attributes = {} }: SendOptions = {}): Promise<string> {
		this.saving?.save(messageId, text, attributes);
		return messageId;
	}

	async waitUntilConfirmed(messageId: string): Promise<void> {
		await pollUntil(async () => this.confirmed.includes(messageId), {
			errorMessage: `Message '${messageId}' was not confirmed`
		});
	}

	/** Sends the message again, as the chat does while the server has not confirmed it. */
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
		return leaveFakeParticipant(this.roomId, this.identity);
	}
}
