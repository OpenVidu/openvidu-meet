import type {
	MeetChatChangeMissing,
	MeetChatChannel,
	MeetChatDeleteChange,
	MeetChatEditChange,
	MeetChatReactionChange,
	MeetChatSaveConfirmation,
	MeetReaction,
	MeetWebSocketMessage
} from '@openvidu-meet/typings';
import { chatMessageIdOf, MEET_CHAT_SAVE_CREDENTIAL, MeetChatSaveMessageType } from '@openvidu-meet/typings';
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
	/** The changes the server answered with `chat.missing`. */
	readonly missing: string[] = [];
	private readonly socket: WebSocket;

	constructor(replica: WebSocketReplica, token: string, onSaved: (id: string) => void) {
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
					const confirmation = message.data as MeetChatSaveConfirmation;
					onSaved('messageId' in confirmation ? confirmation.messageId : confirmation.changeId);
				}

				if (message.type === MeetChatSaveMessageType.MISSING) {
					this.missing.push((message.data as MeetChatChangeMissing).changeId);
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

	/** Sends the reaction change to be stored; a connection that is not open sends nothing. */
	react(change: Partial<MeetChatReactionChange>): void {
		if (this.isOpen) {
			this.socket.send(JSON.stringify({ type: MeetChatSaveMessageType.REACT, data: change }));
		}
	}

	/** Sends the edit to be stored; a connection that is not open sends nothing. */
	edit(change: Partial<MeetChatEditChange>): void {
		if (this.isOpen) {
			this.socket.send(JSON.stringify({ type: MeetChatSaveMessageType.EDIT, data: change }));
		}
	}

	/** Sends the deletion to be stored; a connection that is not open sends nothing. */
	delete(change: Partial<MeetChatDeleteChange>): void {
		if (this.isOpen) {
			this.socket.send(JSON.stringify({ type: MeetChatSaveMessageType.DELETE, data: change }));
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
	attributes?: Record<string, unknown>;
}

interface EditOptions {
	changeId?: string;
	/** The chat of the message the change names, the one with everyone when absent. */
	channel?: MeetChatChannel;
}

interface EditMessageOptions extends EditOptions {
	/** The whole list of mentions after the edit. */
	mentions?: MeetChatEditChange['mentions'];
	/** The time the editing browser stamped. */
	editDate?: number;
}

interface DeleteOptions extends EditOptions {
	/** The time the deleting browser stamped. */
	deleteDate?: number;
}

interface ReactOptions extends EditOptions {
	remove?: boolean;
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

	/** An id of a message of this client, as the chat gives it. */
	newMessageId(): string {
		return chatMessageIdOf(this.identity, randomUUID());
	}

	/** Sends a text the way the chat does, on the saving connection. */
	async send(text: string, { messageId = this.newMessageId(), attributes = {} }: SendOptions = {}): Promise<string> {
		this.saving?.save(messageId, text, attributes);
		return messageId;
	}

	/** Sends a reaction change to the message of `sender` the way the chat does, on the saving connection. */
	react(
		sender: string,
		messageId: string,
		reaction: MeetReaction,
		{ changeId = randomUUID(), remove = false, channel }: ReactOptions = {}
	): string {
		this.saving?.react({ changeId, messageId, channel, sender, reaction, remove });
		return changeId;
	}

	/** Sends the deletion of the message of `sender` the way the chat does, on the saving connection. */
	delete(
		sender: string,
		messageId: string,
		{ changeId = randomUUID(), deleteDate, channel }: DeleteOptions = {}
	): string {
		this.saving?.delete({ changeId, messageId, channel, sender, deleteDate });
		return changeId;
	}

	/** Sends an edit of one of its messages the way the chat does, on the saving connection. */
	edit(
		messageId: string,
		text: string,
		{ changeId = randomUUID(), mentions, editDate, channel }: EditMessageOptions = {}
	): string {
		this.saving?.edit({ changeId, messageId, channel, text, mentions, editDate });
		return changeId;
	}

	async waitUntilConfirmed(id: string): Promise<void> {
		await pollUntil(async () => this.confirmed.includes(id), {
			errorMessage: `'${id}' was not confirmed`
		});
	}

	/** Sends the message again, as the chat does while the server has not confirmed it. */
	async sendUntilConfirmed(
		text: string,
		{ messageId = this.newMessageId(), ...options }: SendOptions = {}
	): Promise<string> {
		await this.resendUntilConfirmed(messageId, () => this.send(text, { messageId, ...options }));
		return messageId;
	}

	/** Sends the reaction change again, as the chat does while the server has not confirmed it. */
	async reactUntilConfirmed(
		sender: string,
		messageId: string,
		reaction: MeetReaction,
		{ changeId = randomUUID(), ...options }: ReactOptions = {}
	): Promise<string> {
		await this.resendUntilConfirmed(changeId, async () =>
			this.react(sender, messageId, reaction, { changeId, ...options })
		);
		return changeId;
	}

	/** Sends the edit again, as the chat does while the server has not confirmed it. */
	async editUntilConfirmed(
		messageId: string,
		text: string,
		{ changeId = randomUUID(), ...options }: EditMessageOptions = {}
	): Promise<string> {
		await this.resendUntilConfirmed(changeId, async () => this.edit(messageId, text, { changeId, ...options }));
		return changeId;
	}

	/** Sends the deletion again, as the chat does while the server has not confirmed it. */
	async deleteUntilConfirmed(
		sender: string,
		messageId: string,
		{ changeId = randomUUID(), ...options }: DeleteOptions = {}
	): Promise<string> {
		await this.resendUntilConfirmed(changeId, async () => this.delete(sender, messageId, { changeId, ...options }));
		return changeId;
	}

	private async resendUntilConfirmed(id: string, send: () => Promise<unknown>): Promise<void> {
		const deadline = Date.now() + RESEND_DEADLINE_MS;

		while (!this.confirmed.includes(id)) {
			if (Date.now() > deadline) throw new Error(`'${id}' was not confirmed`);

			await send();
			await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
		}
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
