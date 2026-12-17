import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import {
	MeetAppearanceConfig,
	MeetBroadcastConfig,
	MeetRecordingConfig,
	MeetRoomConfig,
	MeetRoomLock,
	MeetRoomMemberPermissions
} from '@openvidu-meet/typings';
import type { InitialMediaState } from '../../meeting/openvidu-components';
import { GlobalConfigService } from '../../../shared/services/global-config.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { RoomMemberContextService } from '../../room-members/services/room-member-context.service';
import { InitialMediaRequest, RoomFeatures } from '../models/features.model';
import { FeatureCalculator } from '../utils/features.utils';
import { LoggerService } from '../../../shared/services/logger.service';
import type { ILogger } from '../../../shared/models/logger.model';

/**
 * Base configuration for features, used as a starting point before applying room-specific and user-specific configurations
 */
const DEFAULT_FEATURES: RoomFeatures = {
	showCamera: true,
	showMicrophone: true,
	showScreenShare: true,
	showStartStopRecording: true,
	showViewRecordings: true,
	showBroadcastControls: true,
	showBroadcastAddDestinations: true,
	showFullscreen: true,
	showBackgrounds: true,
	showCaptionsControls: true,
	showCaptionsControlsDisabled: false,
	showRaiseHand: true,
	showReactions: true,
	showChat: true,
	showChatInput: true,
	showFileSharing: false,
	showParticipantList: true,
	showSettings: true,
	showThemeSelector: true,
	showLayoutSelector: true,
	showShareAccessLinks: false,
	showEndMeeting: false,
	showMakeModerator: false,
	showKickParticipants: false,
	showJoinMeeting: true
};

/**
 * Service responsible for calculating and providing the current set of enabled features in the meeting
 * based on room configuration, user permissions, and global settings.
 * This service acts as a single source of truth for feature availability across the app.
 */
@Service()
export class RoomFeatureService {
	protected log: ILogger = inject(LoggerService).get('OpenVidu Meet - RoomFeatureService');
	protected globalConfigService = inject(GlobalConfigService);
	protected roomMemberContextService = inject(RoomMemberContextService);
	private readonly runtimeConfigService = inject(RuntimeConfigService);

	// Signals to handle reactive state
	protected roomConfig = signal<MeetRoomConfig | undefined>(undefined);
	protected lock = signal<MeetRoomLock | undefined>(undefined);
	protected initialMediaRequest = signal<InitialMediaRequest>({});
	permissions = this.roomMemberContextService.permissions;

	// Computed signal to derive features based on current configurations
	public readonly features = computed<RoomFeatures>(() =>
		this.calculateFeatures(
			this.roomConfig(),
			this.permissions(),
			this.globalConfigService.roomAppearanceConfig(),
			this.globalConfigService.captionsGlobalEnabled()
		)
	);

	/**
	 * Which local devices the participant starts with. A seed consumed once per entry when the local
	 * tracks are created, not live state.
	 */
	public readonly initialMediaState = computed<InitialMediaState>(() =>
		FeatureCalculator.resolveInitialMediaState(this.initialMediaRequest(), this.permissions(), this.roomConfig())
	);

	/** The room's recording configuration (trigger, layout), for UI that needs to describe it. */
	public readonly recordingConfig = computed<MeetRecordingConfig | undefined>(() => this.roomConfig()?.recording);

	/** The room's live broadcast configuration (its saved destinations), for the activity that offers them. */
	public readonly broadcastConfig = computed<MeetBroadcastConfig | undefined>(() => this.roomConfig()?.broadcast);

	/** The room's lock, for the participants who let others in. */
	public readonly roomLock = this.lock.asReadonly();

	/** The room's participant limit; `null` without one. */
	public readonly maxParticipants = computed(() => this.roomConfig()?.maxParticipants ?? null);

	/**
	 * Loads global feature configuration once the service is ready for requests.
	 * This ensures HTTP requests don't fire with an empty URL (race condition in webcomponent mode).
	 */
	private readonly loadConfigEffect = effect(() => {
		if (this.runtimeConfigService.isReadyForRequests()) {
			untracked(() => {
				void this.loadGlobalFeatureConfigs();
			});
		}
	});

	/**
	 * Updates room config
	 */
	setRoomConfig(config: MeetRoomConfig): void {
		this.log.d('Updating room config', config);
		this.roomConfig.set(config);
	}

	setRoomLock(lock: MeetRoomLock): void {
		this.lock.set(lock);
	}

	setInitialMediaRequest(request: InitialMediaRequest): void {
		this.log.d('Updating initial media request', request);
		this.initialMediaRequest.set(request);
	}

	protected async loadGlobalFeatureConfigs(): Promise<void> {
		const [appearanceResult, captionsResult] = await Promise.allSettled([
			this.globalConfigService.loadRoomsAppearanceConfig(),
			this.globalConfigService.loadCaptionsConfig()
		]);

		if (appearanceResult.status === 'rejected') {
			this.log.e('Could not load room appearance config for features:', appearanceResult.reason);
		}

		if (captionsResult.status === 'rejected') {
			this.log.e('Could not load captions config for features:', captionsResult.reason);
		}
	}

	/**
	 * Core logic to calculate features based on all configurations
	 */
	protected calculateFeatures(
		roomConfig?: MeetRoomConfig,
		permissions?: MeetRoomMemberPermissions,
		appearanceConfig?: MeetAppearanceConfig,
		captionsGlobalEnabled = false
	): RoomFeatures {
		const features = structuredClone(DEFAULT_FEATURES);

		if (roomConfig) {
			FeatureCalculator.applyRoomConfig(features, roomConfig, captionsGlobalEnabled);
		}

		if (permissions) {
			FeatureCalculator.applyPermissions(features, permissions);
		}

		if (appearanceConfig) {
			FeatureCalculator.applyAppearanceConfig(features, appearanceConfig);
		}

		this.log.d('Calculated features', features);
		return features;
	}

	/**
	 * Resets all configurations to their initial values
	 */
	reset(): void {
		this.roomConfig.set(undefined);
		this.lock.set(undefined);
	}
}
