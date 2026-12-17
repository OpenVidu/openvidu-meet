import { Service, inject, signal } from '@angular/core';
import { AiAssistantService } from '../../../shared/services/ai-assistant.service';
import { Caption, CaptionSegment } from '../models/captions.model';
import type { TextStreamReader } from '../openvidu-components';
import { ParticipantModel, ParticipantService, Room, RoomEvent } from '../openvidu-components';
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

	private static readonly SILENCE_TIMEOUT_MS = 5000;
	// Every caption takes at least one of the three lines the band shows
	private static readonly MAX_CAPTIONS = 3;
	private static readonly MAX_SEGMENTS_PER_CAPTION = 10;

	// Store room reference for dynamic subscription
	private room: Room | null = null;

	// Reactive state
	private readonly _captions = signal<Caption[]>([]);
	private readonly _areCaptionsEnabledByUser = signal<boolean>(false);
	private readonly _captionsAgentId = signal<string | null>(null);
	// LiveKit session the server counts as using captions: only a full reconnection changes it
	private countedSessionSid?: string;

	/**
	 * Current list of active captions
	 */
	readonly captions = this._captions.asReadonly();
	/**
	 * Whether captions are enabled by the user
	 */
	readonly areCaptionsEnabledByUser = this._areCaptionsEnabledByUser.asReadonly();

	private silenceTimeout?: ReturnType<typeof setTimeout>;

	// Sentence still being transcribed, by speech segment
	private readonly openSegmentIds = new Map<string, string>();

	constructor() {
		this.logger = this.loggerService.get('OpenVidu Meet - MeetingCaptionsService');
	}

	/**
	 * Initializes the captions service with the room whose transcriptions it shows.
	 */
	initialize(room: Room): void {
		if (!room) {
			this.logger.e('Cannot initialize captions: room is undefined');
			return;
		}

		this.room = room;
		room.on(RoomEvent.Reconnected, this.askAssistantAfterFullReconnection);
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

		const sessionSid = room.localParticipant.sid;

		try {
			const agent = await this.aiAssistantService.createLiveCaptionsAssistant();

			if (room !== this.room || this._areCaptionsEnabledByUser()) return;

			this._captionsAgentId.set(agent.id);
			this.countedSessionSid = sessionSid;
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

		const agentId = this.turnOff();

		if (agentId) await this.cancelAssistant(agentId);

		this.logger.d('Captions disabled');
	}

	private turnOff(): string | null {
		const agentId = this._captionsAgentId();
		this.clearAllCaptions();
		this._areCaptionsEnabledByUser.set(false);
		this._captionsAgentId.set(null);
		this.room?.unregisterTextStreamHandler('lk.transcription');

		return agentId;
	}

	/**
	 * A full reconnection is a new LiveKit session: the server saw the old one leave and stopped counting it as
	 * using captions, so the assistant is asked for again. A resume keeps the session, and with it the captions.
	 */
	private readonly askAssistantAfterFullReconnection = async (): Promise<void> => {
		const room = this.room;

		if (!room || !this._areCaptionsEnabledByUser() || room.localParticipant.sid === this.countedSessionSid) return;

		const sessionSid = room.localParticipant.sid;

		try {
			const agent = await this.aiAssistantService.createLiveCaptionsAssistant();

			if (room !== this.room || !this._areCaptionsEnabledByUser()) {
				await this.cancelAssistant(agent.id);
				return;
			}

			this._captionsAgentId.set(agent.id);
			this.countedSessionSid = sessionSid;
		} catch (error) {
			this.logger.e('Error asking for the captions assistant after reconnecting:', error);
			const agentId = this.turnOff();

			if (agentId) await this.cancelAssistant(agentId);
		}
	};

	/** The server's cancel recomputes what the participant receives, so a failed one is tried once more. */
	private async cancelAssistant(agentId: string): Promise<void> {
		for (const attempt of [1, 2]) {
			try {
				await this.aiAssistantService.cancelAssistant(agentId);
				return;
			} catch (error) {
				if (attempt === 2) this.logger.e('Error cancelling the captions assistant:', error);
			}
		}
	}

	/**
	 * Cleans up all captions and timers.
	 */
	destroy(): void {
		this.clearAllCaptions();
		this.room?.off(RoomEvent.Reconnected, this.askAssistantAfterFullReconnection);
		this.room = null;
		this._areCaptionsEnabledByUser.set(false);
		this._captionsAgentId.set(null);
		this.logger.d('Meeting Captions service destroyed');
	}

	/**
	 * Manually clears all active captions.
	 */
	clearAllCaptions(): void {
		clearTimeout(this.silenceTimeout);
		this.openSegmentIds.clear();
		this._captions.set([]);
		this.logger.d('All captions cleared');
	}

	/**
	 * Handles incoming transcription data. Interim and final texts of the same speech segment
	 * are one sentence, updated in place until its final text arrives.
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
			const participant = this.participantService.getParticipantByIdentity(participantIdentity) as
				ParticipantModel | undefined;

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
		const openSegmentId = this.openSegmentIds.get(segmentKey);
		const segment: CaptionSegment = { id: openSegmentId ?? this.generateId('segment'), text, isFinal };
		const speaker = {
			participantName: participant.name || participant.identity,
			participantColor: participant.colorProfile
		};

		this._captions.update((captions) => {
			const withSegment = (caption: Caption, segments: CaptionSegment[]): Caption => ({
				...caption,
				...speaker,
				segments: segments.slice(-MeetingCaptionsService.MAX_SEGMENTS_PER_CAPTION)
			});
			const openCaption =
				openSegmentId && captions.find((caption) => caption.segments.some(({ id }) => id === openSegmentId));

			if (openCaption) {
				const segments = openCaption.segments.map((current) => (current.id === segment.id ? segment : current));
				return captions.map((caption) => (caption === openCaption ? withSegment(caption, segments) : caption));
			}

			const last = captions.at(-1);

			if (last?.participantIdentity === participant.identity && last.trackId === trackId) {
				return [...captions.slice(0, -1), withSegment(last, [...last.segments, segment])];
			}

			const caption: Caption = {
				id: this.generateId('caption'),
				participantIdentity: participant.identity,
				trackId,
				...speaker,
				segments: [segment]
			};
			return [...captions, caption].slice(-MeetingCaptionsService.MAX_CAPTIONS);
		});

		if (isFinal) {
			this.openSegmentIds.delete(segmentKey);
		} else {
			this.openSegmentIds.set(segmentKey, segment.id);
		}

		clearTimeout(this.silenceTimeout);
		this.silenceTimeout = setTimeout(() => this.clearAllCaptions(), MeetingCaptionsService.SILENCE_TIMEOUT_MS);
	}

	private generateId(prefix: string): string {
		return `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
	}
}
