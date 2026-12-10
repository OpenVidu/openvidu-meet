import { Room as RtcRoom } from '@livekit/rtc-node';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { MEET_CHAT_SAVER_IDENTITY, MeetChatStreamAttribute, MeetSignalType } from '@openvidu-meet/typings';
import { jwtDecode } from 'jwt-decode';
import type { ClaimGrants } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import { MEET_ENV } from '../../src/environment.js';
import { pollUntil } from './wait-helpers.js';

export const RESEND_INTERVAL_MS = 500;
const RESEND_DEADLINE_MS = 20_000;

/** A participant of the meeting that sends chat as the browser does and hears the server confirm each message. */
export class ChatClient {
	readonly confirmed: string[] = [];
	readonly systemMessages: MeetChatMessage[] = [];

	private constructor(
		readonly identity: string,
		private readonly room: RtcRoom
	) {
		room.on('dataReceived', (payload, _participant, _kind, topic) => {
			if (topic === MeetSignalType.MEET_CHAT_MESSAGE_SAVED) {
				this.confirmed.push((JSON.parse(new TextDecoder().decode(payload)) as { messageId: string }).messageId);
			}

			if (topic === MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE) {
				this.systemMessages.push(JSON.parse(new TextDecoder().decode(payload)) as MeetChatMessage);
			}
		});
	}

	static async connect(jwt: string): Promise<ChatClient> {
		const room = new RtcRoom();
		await room.connect(MEET_ENV.LIVEKIT_URL_PRIVATE, jwt, { autoSubscribe: false, dynacast: false });
		return new ChatClient(jwtDecode<ClaimGrants>(jwt).sub!, room);
	}

	/** Sends a text the way the chat does: to the saver only, unless told otherwise. */
	async send(
		text: string,
		{
			messageId = randomUUID() as string,
			attributes = {} as Record<string, string>,
			to = [MEET_CHAT_SAVER_IDENTITY]
		} = {}
	): Promise<string> {
		await this.room.localParticipant!.sendText(text, {
			topic: 'chat',
			destinationIdentities: to,
			attributes: { [MeetChatStreamAttribute.MESSAGE_ID]: messageId, ...attributes }
		});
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
	async sendUntilConfirmed(text: string, { messageId = randomUUID() as string, ...options } = {}): Promise<string> {
		const deadline = Date.now() + RESEND_DEADLINE_MS;

		while (!this.confirmed.includes(messageId)) {
			if (Date.now() > deadline) throw new Error(`Message '${messageId}' was not confirmed`);

			await this.send(text, { messageId, ...options });
			await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
		}

		return messageId;
	}

	disconnect(): Promise<void> {
		return this.room.disconnect();
	}
}
