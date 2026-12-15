import type {
	MeetBroadcastInfo,
	MeetChatMessage,
	MeetWaitingParticipantStatusChangedPayload,
	MeetMeetingEndedPayload,
	MeetParticipantJoinedPayload,
	MeetWaitingParticipantKnockedPayload,
	MeetParticipantLeftPayload,
	MeetParticipantHandChangedPayload,
	MeetParticipantRoleChangedPayload,
	MeetRecordingInfo,
	MeetRoom,
	MeetWebhook,
	MeetWebhookEvent,
	MeetWebhookPayload,
	MeetWebhookTestEvent
} from '@openvidu-meet/typings';
import { MeetMeetingEndedReason, MeetWebhookEventType } from '@openvidu-meet/typings';
import crypto from 'crypto';
import { inject, injectable } from 'inversify';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { roomToWire } from '../helpers/permission-naming.helper.js';
import { extractWebhookRoomId, webhookMatchesEvent } from '../helpers/webhook.helper.js';
import {
	errorApiKeyNotConfiguredForWebhooks,
	errorInvalidWebhookUrl,
	OpenViduMeetError
} from '../models/error.model.js';
import { WebhookRepository } from '../repositories/webhook.repository.js';
import { runConcurrently } from '../utils/concurrency.utils.js';
import { ApiKeyService } from './api-key.service.js';
import { LoggerService } from './logger.service.js';

/** The events of the chat, as frequent as its messages: their deliveries are logged at debug level. */
const CHAT_EVENTS: readonly MeetWebhookEventType[] = [
	MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
	MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED,
	MeetWebhookEventType.CHAT_MESSAGE_UPDATED,
	MeetWebhookEventType.CHAT_MESSAGE_DELETED
];

/** What every event raised together reads once: the webhooks that receive events and the key that signs them. */
export interface WebhookDelivery {
	enabledWebhooks: () => Promise<MeetWebhook[]>;
	apiKey: () => Promise<string>;
}

@injectable()
export class WebhookDispatcherService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(WebhookRepository) protected webhookRepository: WebhookRepository,
		@inject(ApiKeyService) protected apiKeyService: ApiKeyService
	) {}

	/**
	 * Sends a webhook notification when a meeting has started.
	 *
	 * This method triggers a background webhook event to notify external systems
	 * that a meeting session has begun for the specified room.
	 *
	 * @param room - The meeting room object containing room details
	 */
	sendMeetingStartedWebhook(room: MeetRoom) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.MEETING_STARTED,
			roomToWire(room),
			`Room ID: ${room.roomId}`
		);
	}

	/**
	 * Sends a webhook notification when a meeting has ended.
	 *
	 * This method triggers a background webhook event to notify external systems
	 * that a meeting session has concluded for the specified room.
	 *
	 * @param room - The MeetRoom object containing details of the ended meeting
	 * @param reason - Set when the meeting was force-ended rather than ended normally (a moderator
	 * ending it, or the room emptying out). See {@link MeetMeetingEndedReason} for details
	 */
	sendMeetingEndedWebhook(room: MeetRoom, reason?: MeetMeetingEndedReason) {
		const payload: MeetMeetingEndedPayload = { ...roomToWire(room), ...(reason && { reason }) };
		this.sendWebhookEventInBackground(MeetWebhookEventType.MEETING_ENDED, payload, `Room ID: ${room.roomId}`);
	}

	/**
	 * Sends a webhook notification when a participant joins a meeting.
	 *
	 * @param payload - The joined participant's snapshot, plus the room it joined
	 */
	sendParticipantJoinedWebhook(payload: MeetParticipantJoinedPayload) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.PARTICIPANT_JOINED,
			payload,
			`Room ID: ${payload.roomId}, Participant: ${payload.participant.participantIdentity}`
		);
	}

	/**
	 * Sends a webhook notification when a participant leaves a meeting.
	 *
	 * @param payload - The departing participant's snapshot, plus the room it left and how long it stayed
	 */
	sendParticipantLeftWebhook(payload: MeetParticipantLeftPayload) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.PARTICIPANT_LEFT,
			payload,
			`Room ID: ${payload.roomId}, Participant: ${payload.participant.participantIdentity}`
		);
	}

	/**
	 * Sends a webhook notification when a participant is promoted to moderator or demoted back.
	 *
	 * @param payload - The participant's snapshot carrying its new role, plus the room it is in
	 */
	sendParticipantRoleChangedWebhook(payload: MeetParticipantRoleChangedPayload) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.PARTICIPANT_ROLE_CHANGED,
			payload,
			`Room ID: ${payload.roomId}, Participant: ${payload.participant.participantIdentity}`
		);
	}

	/**
	 * Sends a webhook notification when a participant's hand is raised or lowered.
	 *
	 * @param payload - The participant's snapshot, the room, the new hand state and who changed it
	 */
	sendParticipantHandChangedWebhook(payload: MeetParticipantHandChangedPayload) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.PARTICIPANT_HAND_CHANGED,
			payload,
			`Room ID: ${payload.roomId}, Participant: ${payload.participant.participantIdentity}`
		);
	}

	/**
	 * Sends a webhook notification when a participant asks to join and waits.
	 *
	 * @param payload - The room and the participant who waits
	 */
	sendWaitingParticipantKnockedWebhook(payload: MeetWaitingParticipantKnockedPayload) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.WAITING_PARTICIPANT_KNOCKED,
			payload,
			`Room ID: ${payload.roomId}, Participant: ${payload.participant.participantIdentity}`
		);
	}

	/**
	 * Sends a webhook notification when a wait changes after it started.
	 *
	 * @param payload - The room, the participant, the new status of the wait and who caused it
	 */
	sendWaitingParticipantStatusChangedWebhook(payload: MeetWaitingParticipantStatusChangedPayload) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.WAITING_PARTICIPANT_STATUS_CHANGED,
			payload,
			`Room ID: ${payload.roomId}, Participant: ${payload.participant.participantIdentity}, Status: ${payload.status}`
		);
	}

	/**
	 * Sends a webhook event notification when a recording has started.
	 *
	 * This method triggers a background webhook event to notify external systems
	 * that a meeting recording has been initiated.
	 *
	 * @param recordingInfo - The recording information containing details about the started recording
	 */
	sendRecordingUpdatedWebhook(recordingInfo: MeetRecordingInfo) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.RECORDING_UPDATED,
			recordingInfo,
			`Recording ID: ${recordingInfo.recordingId}`
		);
	}

	/**
	 * Sends a webhook notification when a recording has started.
	 *
	 * This method triggers a background webhook event to notify external services
	 * that a meeting recording has begun. The webhook includes the recording
	 * information and uses the recording ID for identification purposes.
	 *
	 * @param recordingInfo - The recording information containing details about the started recording
	 */
	sendRecordingStartedWebhook(recordingInfo: MeetRecordingInfo) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.RECORDING_STARTED,
			recordingInfo,
			`Recording ID: ${recordingInfo.recordingId}`
		);
	}

	/**
	 * Sends a webhook notification when a recording has ended.
	 *
	 * This method triggers a background webhook event to notify external systems
	 * that a meeting recording has completed.
	 *
	 * @param recordingInfo - The recording information containing details about the ended recording
	 */
	sendRecordingEndedWebhook(recordingInfo: MeetRecordingInfo) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.RECORDING_ENDED,
			recordingInfo,
			`Recording ID: ${recordingInfo.recordingId}`
		);
	}

	/**
	 * Sends a webhook notification when a live broadcast has started.
	 *
	 * @param broadcastInfo - The broadcast as it starts
	 */
	sendBroadcastStartedWebhook(broadcastInfo: MeetBroadcastInfo) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.BROADCAST_STARTED,
			broadcastInfo,
			`Broadcast ID: ${broadcastInfo.broadcastId}`
		);
	}

	/**
	 * Sends a webhook notification when a live broadcast has changed: it went active, or it started
	 * ending.
	 *
	 * @param broadcastInfo - The broadcast after the change
	 */
	sendBroadcastUpdatedWebhook(broadcastInfo: MeetBroadcastInfo) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.BROADCAST_UPDATED,
			broadcastInfo,
			`Broadcast ID: ${broadcastInfo.broadcastId}`
		);
	}

	/**
	 * Sends a webhook notification when a live broadcast has ended.
	 *
	 * @param broadcastInfo - The broadcast in its final state
	 */
	sendBroadcastEndedWebhook(broadcastInfo: MeetBroadcastInfo) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.BROADCAST_ENDED,
			broadcastInfo,
			`Broadcast ID: ${broadcastInfo.broadcastId}`
		);
	}

	/**
	 * Sends a webhook notification for each chat message stored, reading the registered webhooks and the
	 * signing key once for all of them.
	 *
	 * @param messages - The messages as stored, with the time the server stored them at
	 */
	sendChatMessageReceivedWebhooks(messages: MeetChatMessage[]) {
		const delivery = this.readDelivery();
		messages.forEach((message) =>
			this.sendWebhookEventInBackground(
				MeetWebhookEventType.CHAT_MESSAGE_RECEIVED,
				message,
				`Room ID: ${message.roomId}, Message ID: ${message.messageId}`,
				delivery
			)
		);
	}

	/**
	 * Sends the webhook of a stored change of the reactions of a chat message, with their whole state.
	 *
	 * @param message - The message as stored after the change, of the meeting it was sent in
	 */
	sendChatMessageReactionsChangedWebhook({ roomId, meetingId, messageId, channel, reactions = [] }: MeetChatMessage) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED,
			{ roomId, meetingId, messageId, channel, reactions },
			`Room ID: ${roomId}, Message ID: ${messageId}`
		);
	}

	/**
	 * Sends the webhook of a stored edit of a chat message, with the message as stored.
	 *
	 * @param message - The message as stored after the edit, of the meeting it was sent in
	 */
	sendChatMessageUpdatedWebhook(message: MeetChatMessage) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.CHAT_MESSAGE_UPDATED,
			message,
			`Room ID: ${message.roomId}, Message ID: ${message.messageId}`
		);
	}

	/**
	 * Sends the webhook of a stored deletion of a chat message, with the message as stored: emptied, with who deleted it.
	 *
	 * @param message - The message as stored after the deletion, of the meeting it was sent in
	 */
	sendChatMessageDeletedWebhook(message: MeetChatMessage) {
		this.sendWebhookEventInBackground(
			MeetWebhookEventType.CHAT_MESSAGE_DELETED,
			message,
			`Room ID: ${message.roomId}, Message ID: ${message.messageId}`
		);
	}

	/**
	 * Tests a webhook URL by sending a test event to it.
	 *
	 * This method sends a test event to the specified webhook URL to verify if it is reachable and functioning correctly.
	 * If the request fails, it throws an error indicating that the webhook URL is unreachable.
	 *
	 * @param url - The webhook URL to test
	 */
	async testWebhookUrl(url: string) {
		const creationDate = Date.now();
		const data: MeetWebhookTestEvent = {
			event: 'testEvent',
			creationDate,
			data: {
				message: 'This is a test webhook event'
			}
		};

		try {
			const body = JSON.stringify(data);
			const signature = await this.generateWebhookSignature(creationDate, body);

			await this.sendTestRequest(url, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'X-Timestamp': creationDate.toString(),
					'X-Signature': signature
				},
				body
			});
		} catch (error) {
			this.logger.warn(`Error sending test webhook to URL '${url}'`, error);
			throw error;
		}
	}

	/**
	 * Sends a webhook event asynchronously in the background without blocking the main execution flow.
	 * If the webhook fails, logs a warning message with the error details and optional context information.
	 *
	 * @param event - The type of webhook event to send
	 * @param payload - The data payload to include with the webhook event
	 * @param context - Optional context string to include in error messages for debugging purposes
	 */
	protected sendWebhookEventInBackground(
		event: MeetWebhookEventType,
		payload: MeetWebhookPayload,
		context?: string,
		delivery?: WebhookDelivery
	): void {
		this.sendWebhookEvent(event, payload, delivery).catch((error) => {
			const contextInfo = context ? ` (${context})` : '';
			this.logger.warn(`Background webhook '${event}' failed${contextInfo}`, error);
		});
	}

	/**
	 * Delivers an event to every registered webhook that matches it (enabled, event-type filter,
	 * room scope). The envelope and its signature are computed once and shared: the HMAC secret is
	 * global (the deployment's first API key), so per-endpoint signatures would be identical.
	 *
	 * Deliveries run concurrently and each endpoint retries in isolation: one endpoint being slow or
	 * down never delays or drops the others, and its failure is logged per webhook instead of
	 * rejecting the whole send.
	 */
	protected async sendWebhookEvent(
		event: MeetWebhookEventType,
		payload: MeetWebhookPayload,
		delivery = this.readDelivery()
	) {
		const creationDate = Date.now();
		const enabledWebhooks = await delivery.enabledWebhooks();
		const roomId = extractWebhookRoomId(payload);
		const webhooks = enabledWebhooks.filter((webhook) => webhookMatchesEvent(webhook, event, roomId));

		if (webhooks.length === 0) return;

		const data: MeetWebhookEvent = {
			event,
			creationDate,
			data: payload
		};
		const body = JSON.stringify(data);
		const signature = await this.generateWebhookSignature(creationDate, body, delivery.apiKey());

		const level = CHAT_EVENTS.includes(event) ? 'debug' : 'info';
		this.logger[level](`Sending webhook event ${event} to ${webhooks.length} endpoint(s)`);

		const requestInit: RequestInit = {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'X-Timestamp': creationDate.toString(),
				'X-Signature': signature
			},
			body
		};
		const deliveries = await runConcurrently(webhooks, (webhook) => this.fetchWithRetry(webhook.url, requestInit), {
			concurrency: INTERNAL_CONFIG.WEBHOOK_MAX_ENDPOINTS
		});

		deliveries.forEach((delivery, index) => {
			if (delivery.status === 'rejected') {
				const { webhookId, url } = webhooks[index];
				this.logger.warn(
					`Webhook event ${data.event} could not be delivered to '${webhookId}' (${url})`,
					delivery.reason
				);
			}
		});
	}

	/**
	 * Signs the serialized event envelope with the global webhook secret (the deployment's first
	 * API key). Takes the payload already serialized so the signed bytes are exactly the bytes sent.
	 */
	protected async generateWebhookSignature(
		timestamp: number,
		serializedPayload: string,
		apiKey = this.getApiKey()
	): Promise<string> {
		return crypto
			.createHmac('sha256', await apiKey)
			.update(`${timestamp}.${serializedPayload}`)
			.digest('hex');
	}

	protected readDelivery(): WebhookDelivery {
		let enabledWebhooks: Promise<MeetWebhook[]> | undefined;
		let apiKey: Promise<string> | undefined;
		return {
			enabledWebhooks: () => (enabledWebhooks ??= this.webhookRepository.findEnabled()),
			apiKey: () => (apiKey ??= this.getApiKey())
		};
	}

	protected async fetchWithRetry(
		url: string,
		options: RequestInit,
		retries = INTERNAL_CONFIG.WEBHOOK_RETRY_ATTEMPTS,
		delay = INTERNAL_CONFIG.WEBHOOK_RETRY_INITIAL_DELAY
	): Promise<void> {
		try {
			await this.sendRequest(url, options);
		} catch (error) {
			if (retries <= 0) {
				throw new Error(`Request failed: ${error instanceof Error ? error.message : String(error)}`, {
					cause: error
				});
			}

			this.logger.warn(`Retrying in ${delay / 1000} seconds... (${retries} retries left)`);
			await new Promise((resolve) => setTimeout(resolve, delay));
			// Retry the request after a delay with exponential backoff
			return this.fetchWithRetry(url, options, retries - 1, delay * 2);
		}
	}

	protected async sendRequest(url: string, options: RequestInit): Promise<void> {
		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), INTERNAL_CONFIG.WEBHOOK_REQUEST_TIMEOUT);

		try {
			const response = await fetch(url, {
				...options,
				signal: controller.signal
			});

			clearTimeout(timeoutId);

			if (!response.ok) {
				throw new Error(`Request failed with status ${response.status}`);
			}
		} catch (error) {
			clearTimeout(timeoutId);

			// Handle timeout error specifically
			if (error instanceof Error && error.name === 'AbortError') {
				throw new Error(`Request timed out after ${INTERNAL_CONFIG.WEBHOOK_REQUEST_TIMEOUT / 1000} seconds`, {
					cause: error
				});
			}

			// Re-throw other errors
			throw error;
		}
	}

	/**
	 * Sends a test request to a webhook URL with specific error handling for testing purposes.
	 *
	 * @param url - The webhook URL to test
	 * @param options - Request options
	 */
	protected async sendTestRequest(url: string, options: RequestInit): Promise<void> {
		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), INTERNAL_CONFIG.WEBHOOK_REQUEST_TIMEOUT);

		try {
			const response = await fetch(url, {
				...options,
				signal: controller.signal
			});

			clearTimeout(timeoutId);

			if (!response.ok) {
				const reason =
					response.status >= 500
						? `Server error (${response.status} ${response.statusText})`
						: response.status >= 400
							? `Client error (${response.status} ${response.statusText})`
							: `Unexpected response (${response.status})`;

				throw errorInvalidWebhookUrl(url, reason);
			}

			// Success case
			this.logger.verbose(`Webhook test successful for URL: ${url}`);
		} catch (error) {
			clearTimeout(timeoutId);

			// If it's already our webhook error, re-throw it
			if (error instanceof OpenViduMeetError && error.name === 'Webhook Error') {
				throw error;
			}

			// Handle specific error types
			let reason: string;
			const errorName = error instanceof Error ? error.name : '';
			const errorMessage = error instanceof Error ? error.message : String(error);

			if (errorName === 'AbortError') {
				reason = `Request timed out after ${INTERNAL_CONFIG.WEBHOOK_REQUEST_TIMEOUT / 1000} seconds`;
			} else if (errorName === 'TypeError' && errorMessage.includes('fetch')) {
				// Network errors
				const errorCode =
					error instanceof Error ? (error.cause as { code?: string } | undefined)?.code : undefined;

				switch (errorCode) {
					case 'ENOTFOUND':
						reason = 'Domain name could not be resolved';
						break;
					case 'ECONNREFUSED':
						reason = 'Connection refused by server';
						break;
					case 'ECONNRESET':
						reason = 'Connection reset by server';
						break;
					case 'CERT_HAS_EXPIRED':
					case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
					case 'SELF_SIGNED_CERT_IN_CHAIN':
						reason = 'SSL/TLS certificate error';
						break;
					default:
						reason = `Network error: ${errorMessage}`;
				}
			} else {
				reason = `Connection failed: ${errorMessage}`;
			}

			throw errorInvalidWebhookUrl(url, reason);
		}
	}

	protected async getApiKey(): Promise<string> {
		const apiKeys = await this.apiKeyService.getApiKeys();

		if (apiKeys.length === 0) {
			throw errorApiKeyNotConfiguredForWebhooks();
		}

		// Return the first API key
		return apiKeys[0].key;
	}
}
