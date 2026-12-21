import type { WebhookEvent } from 'livekit-server-sdk';
import { RedisLockName, RedisLockPrefix } from '../models/redis.model.js';

export class MeetLock {
	private constructor() {
		// Prevent instantiation of this utility class
	}

	static getRecordingActiveLock(roomId: string): string {
		if (!roomId) {
			throw new Error('roomId must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.RECORDING_ACTIVE}_${roomId}`;
	}

	static getRecordingStopLock(roomId: string): string {
		if (!roomId) {
			throw new Error('roomId must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.RECORDING_STOP}_${roomId}`;
	}

	/**
	 * Serializes every change to a room's broadcast: starting or stopping it, changing its
	 * destinations and applying what LiveKit reports about it.
	 */
	static getBroadcastLock(roomId: string): string {
		if (!roomId) {
			throw new Error('roomId must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.BROADCAST}_${roomId}`;
	}

	static getRegistryLock(lockName: string): string {
		if (!lockName) {
			throw new Error('lockName must be a non-empty string');
		}

		return `${RedisLockPrefix.REGISTRY}${lockName}`;
	}

	static getScheduledTaskLock(taskName: string): string {
		if (!taskName) {
			throw new Error('taskName must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.SCHEDULED_TASK}_${taskName}`;
	}

	static getDurationLimitEndLock(roomId: string): string {
		if (!roomId) {
			throw new Error('roomId must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.MEETING_DURATION_LIMIT_END}_${roomId}`;
	}

	static getStorageInitializationLock(): string {
		return `${RedisLockPrefix.BASE}${RedisLockName.STORAGE_INITIALIZATION}`;
	}

	static getMigrationLock(): string {
		return `${RedisLockPrefix.BASE}${RedisLockName.MIGRATION}`;
	}

	static getWebhookLock(webhookEvent: WebhookEvent) {
		if (!webhookEvent || !webhookEvent.event) {
			throw new Error('event must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.WEBHOOK}_${webhookEvent.event}_${webhookEvent.id}`;
	}

	static getWebhookRegistrationLock(): string {
		return `${RedisLockPrefix.BASE}${RedisLockName.WEBHOOK_REGISTRATION}`;
	}

	static getApiKeyLock(): string {
		return `${RedisLockPrefix.BASE}${RedisLockName.API_KEY}`;
	}

	static getAiAssistantLock(roomId: string, capabilityName: string): string {
		if (!roomId) {
			throw new Error('roomId must be a non-empty string');
		}

		if (!capabilityName) {
			throw new Error('capabilityName must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.AI_ASSISTANT}_${roomId}_${capabilityName}`;
	}

	static getParticipantMetadataLock(roomId: string, participantIdentity: string): string {
		if (!roomId) {
			throw new Error('roomId must be a non-empty string');
		}

		if (!participantIdentity) {
			throw new Error('participantIdentity must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.PARTICIPANT_METADATA}_${roomId}_${participantIdentity}`;
	}

	static getHandLock(roomId: string, participantIdentity: string): string {
		if (!roomId) {
			throw new Error('roomId must be a non-empty string');
		}

		if (!participantIdentity) {
			throw new Error('participantIdentity must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.HAND}_${roomId}_${participantIdentity}`;
	}

	static getChatFilesLock(roomId: string, participantIdentity: string): string {
		if (!roomId) {
			throw new Error('roomId must be a non-empty string');
		}

		if (!participantIdentity) {
			throw new Error('participantIdentity must be a non-empty string');
		}

		return `${RedisLockPrefix.BASE}${RedisLockName.CHAT_FILES}_${roomId}_${participantIdentity}`;
	}
}
