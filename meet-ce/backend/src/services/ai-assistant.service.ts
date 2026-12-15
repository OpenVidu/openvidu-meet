import type { MeetCreateAssistantResponse } from '@openvidu-meet/typings';
import { MeetAssistantCapabilityName } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import ms from 'ms';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MEET_ENV } from '../environment.js';
import { MeetLock } from '../helpers/redis.helper.js';
import {
	errorAiAssistantAlreadyStarting,
	errorAiAssistantCannotBeStopped,
	errorCaptionsDisabled,
	errorCaptionsDisabledInDeployment
} from '../models/error.model.js';
import { AiAssistantStateService } from './ai-assistant-state.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { MutexService } from './mutex.service.js';
import { RoomMemberService } from './room-member.service.js';
import { RoomService } from './room.service.js';

@injectable()
export class AiAssistantService {
	private readonly ASSISTANT_STATE_LOCK_TTL = ms(INTERNAL_CONFIG.ASSISTANT_STATE_LOCK_TTL);

	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(RoomService) protected roomService: RoomService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(MutexService) protected mutexService: MutexService,
		@inject(AiAssistantStateService) protected stateService: AiAssistantStateService,
		@inject(RoomMemberService) protected roomMemberService: RoomMemberService
	) {}

	/**
	 * Creates a live captions assistant for the specified room.
	 * If an assistant already exists for the room, it will be reused.
	 *
	 * A caller in the meeting is counted by their LiveKit session and, once counted, has the transcription added to
	 * their data topics; if that fails they are not counted and the assistant stops when nobody else uses it.
	 */
	async createLiveCaptionsAssistant(
		roomId: string,
		participantIdentity: string
	): Promise<MeetCreateAssistantResponse> {
		// ! For now, we are assuming that the only capability is live captions.
		const capability = MeetAssistantCapabilityName.LIVE_CAPTIONS;
		const lockKey = MeetLock.getAiAssistantLock(roomId, capability);

		try {
			await this.validateCreateConditions(roomId, capability);

			const session = await this.findSession(roomId, participantIdentity);
			const executionResult = await this.mutexService.withRetryLock(
				lockKey,
				this.ASSISTANT_STATE_LOCK_TTL,
				async () => {
					// Recorded first, so a cleanup arriving meanwhile finds the participant and waits for this turn.
					await this.stateService.addParticipant(roomId, capability, session.member);

					try {
						const existingDispatch = await this.getActiveAiAssistant(roomId, capability);

						if (existingDispatch) {
							return { id: existingDispatch.id, status: 'active' as const };
						}

						const { id: assistantId } = await this.livekitService.createAgent(
							roomId,
							INTERNAL_CONFIG.CAPTIONS_AGENT_NAME
						);

						this.logger.info(`Live captions assistant '${assistantId}' started for room '${roomId}'`);
						return { id: assistantId, status: 'active' as const };
					} catch (error) {
						// Roll back the state write so a failed dispatch creation does not
						// keep the participant counted as active.
						await this.stateService.removeParticipant(roomId, capability, session.member);
						throw error;
					}
				}
			);

			if (executionResult === null) {
				throw errorAiAssistantAlreadyStarting(roomId);
			}

			if (session.inMeeting) {
				await this.applyDataTopicsOrUndo(roomId, participantIdentity, session.member, capability);
			}

			return executionResult;
		} catch (error) {
			this.logger.debug(`Error creating live captions assistant for room '${roomId}'`, error);
			throw error;
		}
	}

	/**
	 * Stops the assistant for the given participant and takes the transcription off their data topics, also when
	 * they were not counted, so a retry repairs an earlier failure.
	 * If no other participants are using the assistant, it will be stopped in LiveKit.
	 *
	 * The caller-supplied assistantId is intentionally ignored: it could be stale (e.g.
	 * after a rapid disable/enable cycle that produced a new dispatch). The active
	 * dispatch is always resolved through LiveKit inside the lock.
	 */
	async cancelAssistant(_assistantId: string, roomId: string, participantIdentity: string): Promise<void> {
		const capability = MeetAssistantCapabilityName.LIVE_CAPTIONS;

		try {
			const session = await this.findSession(roomId, participantIdentity);
			await this.deactivateParticipant(roomId, [session.member, participantIdentity], capability);

			if (session.inMeeting) {
				await this.roomMemberService.applyDataTopicsToLiveParticipant(roomId, participantIdentity);
			}
		} catch (error) {
			this.logger.debug(`Error cancelling assistant in room '${roomId}'`, error);
			throw error;
		}
	}

	/**
	 * Cleans up assistant state in a room triggered by a LiveKit webhook.
	 * - If sessionId is provided, removes the state of that LiveKit session, never of a newer one of the same
	 *   participant, and the entry of their identity: it exists only for a caller counted before joining the
	 *   meeting, which no session reads, so it is stale from their first join on.
	 * - If sessionId is omitted, removes all participant state in the room and stops the agent.
	 */
	async cleanupState(roomId: string, sessionId?: string, participantIdentity?: string): Promise<void> {
		const capability = MeetAssistantCapabilityName.LIVE_CAPTIONS;

		try {
			if (sessionId) {
				await this.deactivateParticipant(
					roomId,
					participantIdentity ? [sessionId, participantIdentity] : [sessionId],
					capability
				);
			} else {
				await this.cleanupRoom(roomId, capability);
			}
		} catch (error) {
			this.logger.error(`Error occurred while cleaning up assistant state for room '${roomId}'`, error);
		}
	}

	/**
	 * Atomically removes a participant's entries (their session and their identity) and stops the agent if no
	 * other participants remain with the capability enabled.
	 */
	protected async deactivateParticipant(
		roomId: string,
		members: string[],
		capability: MeetAssistantCapabilityName
	): Promise<void> {
		const tracked = await Promise.all(members.map((m) => this.stateService.isParticipant(roomId, capability, m)));

		if (!tracked.includes(true)) return;

		const lockKey = MeetLock.getAiAssistantLock(roomId, capability);

		const executionResult = await this.mutexService.withRetryLock(
			lockKey,
			this.ASSISTANT_STATE_LOCK_TTL,
			async () => {
				const removals = await Promise.all(
					members.map((m) => this.stateService.removeParticipant(roomId, capability, m))
				);

				if (removals.every((removed) => removed === 0)) {
					// Participant was not tracked as active. Nothing else to do.
					return;
				}

				const remainingCount = await this.stateService.countParticipants(roomId, capability);

				if (remainingCount > 0) {
					this.logger.debug(
						`Skipping agent stop for room '${roomId}'. Remaining active participants: ${remainingCount}`
					);
					return;
				}

				await this.stopCaptionsAssistantIfRunning(roomId);
			}
		);

		if (executionResult === null) {
			// Lock could not be acquired. Do NOT mutate state outside the lock — that would
			// break atomicity. Surface the failure so the caller (or the next webhook) can
			// reconcile. Webhook-driven cleanups already swallow this error.
			throw errorAiAssistantCannotBeStopped(roomId);
		}
	}

	/**
	 * Removes all participant states for a room and stops the agent.
	 * Called when a room_finished webhook is received.
	 */
	protected async cleanupRoom(roomId: string, capability: MeetAssistantCapabilityName): Promise<void> {
		const lockKey = MeetLock.getAiAssistantLock(roomId, capability);

		const executionResult = await this.mutexService.withRetryLock(
			lockKey,
			this.ASSISTANT_STATE_LOCK_TTL,
			async () => {
				await Promise.all([
					this.stateService.clearParticipants(roomId, capability),
					this.stopCaptionsAssistantIfRunning(roomId)
				]);
			}
		);

		if (executionResult === null) {
			this.logger.warn(
				`Could not acquire lock '${lockKey}' for room cleanup '${roomId}' after retries. ` +
					`Participant set has a TTL fallback, but the agent may still be running in LiveKit.`
			);
		}
	}

	protected async validateCreateConditions(roomId: string, capability: MeetAssistantCapabilityName): Promise<void> {
		if (capability === MeetAssistantCapabilityName.LIVE_CAPTIONS) {
			if (MEET_ENV.CAPTIONS_ENABLED !== 'true') {
				throw errorCaptionsDisabledInDeployment();
			}

			const { config } = await this.roomService.getMeetRoom(roomId, ['config']);

			if (!config.captions.enabled) {
				throw errorCaptionsDisabled(roomId);
			}
		}
	}

	/**
	 * Who counts a caller in the participant set: their LiveKit session when they are in the meeting, so a late
	 * leave of an older session of theirs never removes this one, and their identity otherwise.
	 */
	protected async findSession(
		roomId: string,
		participantIdentity: string
	): Promise<{ member: string; inMeeting: boolean }> {
		const participant = await this.livekitService.findParticipant(roomId, participantIdentity);

		return { member: participant?.sid ?? participantIdentity, inMeeting: participant !== undefined };
	}

	protected async applyDataTopicsOrUndo(
		roomId: string,
		participantIdentity: string,
		member: string,
		capability: MeetAssistantCapabilityName
	): Promise<void> {
		try {
			await this.roomMemberService.applyDataTopicsToLiveParticipant(roomId, participantIdentity);
		} catch (error) {
			await this.deactivateParticipant(roomId, [member], capability).catch((undoError: unknown) =>
				this.logger.warn(
					`Could not undo the captions of '${participantIdentity}' in room '${roomId}'`,
					undoError
				)
			);
			throw error;
		}
	}

	/**
	 * Gets the active LiveKit dispatch for the given room and capability, or null if no
	 * assistant is currently active.
	 */
	protected async getActiveAiAssistant(roomId: string, capability: MeetAssistantCapabilityName) {
		if (capability !== MeetAssistantCapabilityName.LIVE_CAPTIONS) {
			return null;
		}

		return this.livekitService.getAgentDispatch(roomId, INTERNAL_CONFIG.CAPTIONS_AGENT_NAME);
	}

	/**
	 * Resolves the active dispatch via LiveKit and stops it if present. No-op if no
	 * dispatch is active (e.g. room already torn down).
	 */
	protected async stopCaptionsAssistantIfRunning(roomId: string): Promise<void> {
		const dispatch = await this.getActiveAiAssistant(roomId, MeetAssistantCapabilityName.LIVE_CAPTIONS);

		if (!dispatch) return;

		await this.livekitService.stopAgent(dispatch.id, roomId);
		this.logger.info(`Live captions assistant stopped for room '${roomId}'`);
	}
}
