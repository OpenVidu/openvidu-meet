import { Service, inject, signal } from '@angular/core';
import { AiAssistantService } from '../../../shared/services/ai-assistant.service';
import { Caption, CaptionsConfig } from '../models/captions.model';
import type { TextStreamReader } from '../openvidu-components';
import { ParticipantModel, ParticipantService, Room } from '../openvidu-components';
import { LoggerService } from '../../../shared/services/logger.service';
import type { ILogger } from '../../../shared/models/logger.model';

/**
 * Service responsible for managing live transcription captions.
 *
 * This service:
 * - Registers text stream handlers for LiveKit transcriptions
 * - Manages caption lifecycle (creation, updates, expiration)
 * - Handles both interim and final transcriptions
 * - Provides reactive signals for UI consumption
 *
 * Follows the single responsibility principle by focusing solely on caption management.
 */
@Service()
export class MeetingCaptionsService {
	private readonly participantService = inject(ParticipantService);
	private readonly loggerService = inject(LoggerService);
	private readonly logger: ILogger;
	private readonly aiAssistantService = inject(AiAssistantService);

	// Configuration with defaults
	private readonly defaultConfig: Required<CaptionsConfig> = {
		maxVisibleCaptions: 3,
		finalCaptionDuration: 5000,
		interimCaptionDuration: 3000,
		showInterimTranscriptions: true
	};

	private config: Required<CaptionsConfig> = { ...this.defaultConfig };

	// Store room reference for dynamic subscription
	private room: Room | null = null;

	// Reactive state
	private readonly _captions = signal<Caption[]>([]);
	private readonly _areCaptionsEnabledByUser = signal<boolean>(false);
	private readonly _captionsAgentId = signal<string | null>(null);

	/**
	 * Current list of active captions
	 */
	readonly captions = this._captions.asReadonly();
	/**
	 * Whether captions are enabled by the user
	 */
	readonly areCaptionsEnabledByUser = this._areCaptionsEnabledByUser.asReadonly();

	// Map to track expiration timeouts
	private readonly expirationTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

	// Caption still being transcribed, by speech segment
	private readonly openCaptionIds = new Map<string, string>();

	constructor() {
		this.logger = this.loggerService.get('OpenVidu Meet - MeetingCaptionsService');
	}

	/**
	 * Initializes the captions service by registering text stream handlers.
	 *
	 * @param room The LiveKit Room instance
	 * @param config Optional configuration for caption behavior
	 */
	initialize(room: Room, config?: CaptionsConfig): void {
		if (!room) {
			this.logger.e('Cannot initialize captions: room is undefined');
			return;
		}

		// Store room reference
		this.room = room;

		// Merge provided config with defaults
		this.config = { ...this.defaultConfig, ...config };

		this.logger.d('Meeting Captions service initialized (ready to subscribe)');
	}

	/**
	 * Enables captions by registering the transcription handler.
	 * This is called when the user activates captions.
	 */
	async enable(): Promise<void> {
		const room = this.room;

		if (!room) {
			this.logger.e('Cannot enable captions: room is not initialized');
			return;
		}

		if (this._areCaptionsEnabledByUser()) {
			this.logger.d('Captions already enabled');
			return;
		}

		try {
			const agent = await this.aiAssistantService.createLiveCaptionsAssistant();

			if (room !== this.room || this._areCaptionsEnabledByUser()) return;

			this._captionsAgentId.set(agent.id);
			room.registerTextStreamHandler('lk.transcription', this.handleTranscription.bind(this));
			this._areCaptionsEnabledByUser.set(true);
			this.logger.d('Captions enabled');
		} catch (error) {
			this.logger.e('Error enabling captions:', error);
		}
	}

	/**
	 * Disables captions by clearing all captions and stopping transcription.
	 * This is called when the user deactivates captions.
	 */
	async disable(): Promise<void> {
		if (!this._areCaptionsEnabledByUser()) {
			this.logger.d('Captions already disabled');
			return;
		}

		const agentId = this._captionsAgentId();
		this.clearAllCaptions();
		this._areCaptionsEnabledByUser.set(false);
		this._captionsAgentId.set(null);
		this.room?.unregisterTextStreamHandler('lk.transcription');

		try {
			if (agentId) {
				await this.aiAssistantService.cancelAssistant(agentId);
			}

			this.logger.d('Captions disabled');
		} catch (error) {
			this.logger.e('Error disabling captions:', error);
		}
	}

	/**
	 * Cleans up all captions and timers.
	 */
	destroy(): void {
		this.clearAllCaptions();
		this.room = null;
		this._areCaptionsEnabledByUser.set(false);
		this._captionsAgentId.set(null);
		this.logger.d('Meeting Captions service destroyed');
	}

	/**
	 * Manually clears all active captions.
	 */
	clearAllCaptions(): void {
		// Clear all expiration timers
		this.expirationTimeouts.forEach((timeout) => clearTimeout(timeout));
		this.expirationTimeouts.clear();
		this.openCaptionIds.clear();

		// Clear captions
		this._captions.set([]);
		this.logger.d('All captions cleared');
	}

	/**
	 * Handles incoming transcription data. Interim and final texts of the same speech segment
	 * share one caption, which is updated in place until its final text arrives.
	 */
	private async handleTranscription(
		reader: TextStreamReader,
		{ identity: participantIdentity }: { identity: string }
	): Promise<void> {
		try {
			const text = await reader.readAll();

			if (!this._areCaptionsEnabledByUser() || !text.trim()) return;

			const attributes = reader.info.attributes ?? {};
			const isFinal = attributes['lk.transcription_final'] === 'true';

			if (!isFinal && !this.config.showInterimTranscriptions) return;

			const participant = this.participantService.getParticipantByIdentity(participantIdentity) as
				| ParticipantModel
				| undefined;

			if (!participant) {
				this.logger.w(`Participant with identity ${participantIdentity} not found for transcription`);
				return;
			}

			const trackId = attributes['lk.transcribed_track_id'] ?? '';
			const segmentKey = `${participantIdentity}-${attributes['lk.segment_id'] ?? trackId}`;
			this.showTranscription(segmentKey, participant, text, trackId, isFinal);
		} catch (error) {
			this.logger.e('Error reading transcription stream:', error);
		}
	}

	private showTranscription(
		segmentKey: string,
		participant: ParticipantModel,
		text: string,
		trackId: string,
		isFinal: boolean
	): void {
		const update = {
			participantName: participant.name || participant.identity,
			participantColor: participant.colorProfile,
			text,
			isFinal,
			timestamp: Date.now()
		};
		let captionId = this.openCaptionIds.get(segmentKey);

		if (captionId) {
			this._captions.update((captions) =>
				captions.map((caption) => (caption.id === captionId ? { ...caption, ...update } : caption))
			);
		} else {
			captionId = this.generateCaptionId();
			const captions = [
				...this._captions(),
				{ id: captionId, participantIdentity: participant.identity, trackId, ...update }
			];
			const overflow = Math.max(0, captions.length - this.config.maxVisibleCaptions);
			captions.slice(0, overflow).forEach(({ id }) => this.forgetCaption(id));
			this._captions.set(captions.slice(overflow));
		}

		if (isFinal) {
			this.openCaptionIds.delete(segmentKey);
		} else {
			this.openCaptionIds.set(segmentKey, captionId);
		}

		const duration = isFinal ? this.config.finalCaptionDuration : this.config.interimCaptionDuration;
		this.setExpirationTimer(captionId, duration);
	}

	/**
	 * Sets an expiration timer for a caption.
	 *
	 * @param captionId Caption ID
	 * @param duration Duration in milliseconds
	 */
	private setExpirationTimer(captionId: string, duration: number): void {
		// Clear existing timer if any
		this.clearExpirationTimer(captionId);

		// Set new timer
		const timeout = setTimeout(() => {
			this.removeCaption(captionId);
		}, duration);

		this.expirationTimeouts.set(captionId, timeout);
	}

	/**
	 * Clears the expiration timer for a caption.
	 *
	 * @param captionId Caption ID
	 */
	private clearExpirationTimer(captionId: string): void {
		const timeout = this.expirationTimeouts.get(captionId);

		if (timeout) {
			clearTimeout(timeout);
			this.expirationTimeouts.delete(captionId);
		}
	}

	private removeCaption(captionId: string): void {
		this.forgetCaption(captionId);
		this._captions.update((captions) => captions.filter((caption) => caption.id !== captionId));
	}

	private forgetCaption(captionId: string): void {
		this.clearExpirationTimer(captionId);

		for (const [segmentKey, id] of this.openCaptionIds) {
			if (id === captionId) {
				this.openCaptionIds.delete(segmentKey);
				break;
			}
		}
	}

	/**
	 * Generates a unique caption ID.
	 *
	 * @returns Unique caption ID
	 */
	private generateCaptionId(): string {
		return `caption-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
	}
}
