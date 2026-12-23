import {
	MEET_PERMISSION_KEYS,
	MeetAppearanceConfig,
	MeetRoomConfig,
	MeetRoomMemberPermissions,
	MeetRoomThemeMode
} from '@openvidu-meet/typings';
import { InitialMediaRequest, RoomFeatures } from '../models/features.model';
import { FeatureCalculator } from './features.utils';

const buildPermissions = (overrides: Partial<MeetRoomMemberPermissions> = {}): MeetRoomMemberPermissions => {
	const permissions = {} as Record<string, boolean>;

	for (const key of MEET_PERMISSION_KEYS) {
		permissions[key] = true;
	}

	return { ...(permissions as unknown as MeetRoomMemberPermissions), ...overrides };
};

/**
 * Pins the permission → feature wiring of `FeatureCalculator.applyPermissions`, with special care for
 * the split recording keys: `showViewRecordings` follows `recordingList` alone and the in-meeting
 * recording controls follow `recordingControl` alone — a swap between the recording keys must fail
 * here, not in production.
 */
describe('FeatureCalculator.applyPermissions', () => {
	/** Only the fields `applyPermissions` reads or writes matter; room-config gates start open. */
	const buildFeatures = (): RoomFeatures =>
		({
			showStartStopRecording: true,
			showBroadcastControls: true,
			showChat: true,
			showFileSharing: true,
			showReactions: true,
			showBackgrounds: true
		}) as RoomFeatures;

	const featuresFor = (overrides: Partial<MeetRoomMemberPermissions> = {}): RoomFeatures => {
		const features = buildFeatures();
		FeatureCalculator.applyPermissions(features, buildPermissions(overrides));

		return features;
	};

	// Each permission drives exactly these feature flags, and no other permission does.
	const DIRECT_MAPPINGS: [keyof MeetRoomMemberPermissions, (keyof RoomFeatures)[]][] = [
		['mediaPublishVideo', ['showCamera']],
		['mediaPublishAudio', ['showMicrophone']],
		['mediaShareScreen', ['showScreenShare']],
		['roomShareAccessLinks', ['showShareAccessLinks']],
		['participantPromote', ['showMakeModerator']],
		['meetingEnd', ['showEndMeeting']],
		['participantKick', ['showKickParticipants']],
		['recordingList', ['showViewRecordings']],
		['meetingJoin', ['showJoinMeeting']]
	];

	for (const [permissionKey, featureKeys] of DIRECT_MAPPINGS) {
		it(`should map '${permissionKey}' onto ${featureKeys.join(' + ')}`, () => {
			const granted = featuresFor();
			const denied = featuresFor({ [permissionKey]: false });

			for (const featureKey of featureKeys) {
				expect(granted[featureKey]).withContext(`${featureKey} when granted`).toBeTrue();
				expect(denied[featureKey]).withContext(`${featureKey} when denied`).toBeFalse();
			}
		});
	}

	it('should gate the recording controls on recordingControl alone', () => {
		expect(featuresFor({ recordingControl: false }).showStartStopRecording).toBeFalse();
		// The other recording keys don't hide the controls...
		expect(
			featuresFor({
				recordingList: false,
				recordingPlay: false,
				recordingDownload: false,
				recordingDelete: false
			}).showStartStopRecording
		).toBeTrue();
	});

	it('should gate the broadcast controls on broadcastControl alone, never on the recording keys', () => {
		expect(featuresFor({ broadcastControl: false }).showBroadcastControls).toBeFalse();
		expect(featuresFor({ recordingControl: false }).showBroadcastControls).toBeTrue();
	});

	it('should offer adding destinations only together with broadcastControl', () => {
		expect(featuresFor().showBroadcastAddDestinations).toBeTrue();
		expect(featuresFor({ broadcastControl: false }).showBroadcastAddDestinations).toBeFalse();
		expect(featuresFor({ broadcastEdit: false }).showBroadcastAddDestinations).toBeFalse();
	});

	it('should keep showViewRecordings on recordingList even when play and download are denied', () => {
		const features = featuresFor({ recordingPlay: false, recordingDownload: false });

		expect(features.showViewRecordings).toBeTrue();
	});

	it('should not gate permissions whose room feature is already off', () => {
		const features = buildFeatures();
		features.showStartStopRecording = false;
		features.showBroadcastControls = false;
		features.showChat = false;
		features.showReactions = false;
		features.showBackgrounds = false;

		FeatureCalculator.applyPermissions(features, buildPermissions());

		expect(features.showStartStopRecording).toBeFalse();
		expect(features.showBroadcastControls).toBeFalse();
		expect(features.showBroadcastAddDestinations).toBeFalse();
		expect(features.showChat).toBeFalse();
		expect(features.showReactions).toBeFalse();
		expect(features.showBackgrounds).toBeFalse();
	});

	it('should gate the chat panel on chatRead and the input on chatRead AND chatWrite', () => {
		const readOnly = featuresFor({ chatWrite: false });
		expect(readOnly.showChat).toBeTrue();
		expect(readOnly.showChatInput).toBeFalse();

		const noRead = featuresFor({ chatRead: false });
		expect(noRead.showChat).toBeFalse();
		expect(noRead.showChatInput).toBeFalse();
	});

	it('should gate the reaction picker on participantSendReaction', () => {
		expect(featuresFor().showReactions).toBeTrue();
		expect(featuresFor({ participantSendReaction: false }).showReactions).toBeFalse();
	});

	it('should gate the virtual backgrounds on mediaChangeVirtualBackground AND mediaPublishVideo', () => {
		expect(featuresFor().showBackgrounds).toBeTrue();
		expect(featuresFor({ mediaChangeVirtualBackground: false }).showBackgrounds).toBeFalse();
		expect(featuresFor({ mediaPublishVideo: false }).showBackgrounds).toBeFalse();
	});
});

/**
 * Pins the precedence of `FeatureCalculator.resolveInitialMediaState`: permission above the embedding
 * application's request, request above the room-wide default, and `true` when nothing says anything.
 */
describe('file sharing of the meeting', () => {
	const roomConfig = (overrides: Partial<MeetRoomConfig> = {}): MeetRoomConfig =>
		({
			recording: { enabled: true },
			broadcast: { enabled: true },
			chat: { enabled: true },
			file: { enabled: true },
			e2ee: { enabled: false },
			virtualBackground: { enabled: true },
			captions: { enabled: true },
			raiseHand: { enabled: true },
			reactions: { enabled: true },
			...overrides
		}) as MeetRoomConfig;

	const sharesFiles = (config: MeetRoomConfig, permissions: Partial<MeetRoomMemberPermissions> = {}): boolean => {
		const features = {} as RoomFeatures;

		FeatureCalculator.applyRoomConfig(features, config, true);
		FeatureCalculator.applyPermissions(features, buildPermissions(permissions));

		return features.showFileSharing;
	};

	it('is on when the room has chat and files and the participant holds chatRead, chatWrite and fileShare', () => {
		expect(sharesFiles(roomConfig())).toBeTrue();
	});

	it('is on with end-to-end encryption, which encrypts the files in the browser', () => {
		expect(sharesFiles(roomConfig({ e2ee: { enabled: true } }))).toBeTrue();
	});

	it('is off when the room has files off or chat off', () => {
		expect(sharesFiles(roomConfig({ file: { enabled: false } }))).toBeFalse();
		expect(sharesFiles(roomConfig({ chat: { enabled: false } as MeetRoomConfig['chat'] }))).toBeFalse();
		expect(sharesFiles(roomConfig({ e2ee: { enabled: true }, file: { enabled: false } }))).toBeFalse();
	});

	it('is off without fileShare, and without chatRead or chatWrite although the participant holds fileShare', () => {
		expect(sharesFiles(roomConfig(), { fileShare: false })).toBeFalse();
		expect(sharesFiles(roomConfig(), { chatWrite: false })).toBeFalse();
		expect(sharesFiles(roomConfig(), { chatRead: false })).toBeFalse();
	});
});

describe('FeatureCalculator.resolveInitialMediaState', () => {
	const stateFor = (
		request: InitialMediaRequest,
		roomConfig?: Partial<MeetRoomConfig>,
		permissions: Partial<MeetRoomMemberPermissions> = {}
	) =>
		FeatureCalculator.resolveInitialMediaState(
			request,
			buildPermissions(permissions),
			roomConfig as MeetRoomConfig | undefined
		);

	it('should open what the request asks for', () => {
		expect(stateFor({ audioActive: false, videoActive: false })).toEqual({ microphone: false, camera: false });
		expect(stateFor({ audioActive: true, videoActive: true })).toEqual({ microphone: true, camera: true });
	});

	it('should default to enabled when nothing is set anywhere', () => {
		expect(stateFor({})).toEqual({ microphone: true, camera: true });
	});

	it('should default to enabled while the permissions have not arrived yet', () => {
		expect(FeatureCalculator.resolveInitialMediaState({})).toEqual({ microphone: true, camera: true });
	});

	it('should never open a device its permission denies', () => {
		const state = stateFor({ audioActive: true, videoActive: true }, undefined, { mediaPublishVideo: false });

		expect(state).toEqual({ microphone: true, camera: false });
	});

	it('should apply the room-wide config.initial*Active when the request says nothing', () => {
		const state = stateFor({}, { initialAudioActive: false, initialVideoActive: false });

		expect(state).toEqual({ microphone: false, camera: false });
	});

	it('should treat an absent room-wide initial media config as enabled', () => {
		expect(stateFor({}, {})).toEqual({ microphone: true, camera: true });
	});

	// The precedence rule holds in both directions, so the next two tests are not the same test twice.
	it('should let an explicit request raise a room default of false', () => {
		const state = stateFor(
			{ audioActive: true, videoActive: true },
			{
				initialAudioActive: false,
				initialVideoActive: false
			}
		);

		expect(state).toEqual({ microphone: true, camera: true });
	});

	it('should let an explicit request lower a room default of true', () => {
		const state = stateFor(
			{ audioActive: false, videoActive: false },
			{
				initialAudioActive: true,
				initialVideoActive: true
			}
		);

		expect(state).toEqual({ microphone: false, camera: false });
	});

	it('should resolve each device independently', () => {
		// Audio: the request decides (on, over a room default of off).
		// Video: the request says nothing, so the room decides (off).
		const state = stateFor({ audioActive: true }, { initialAudioActive: false, initialVideoActive: false });

		expect(state).toEqual({ microphone: true, camera: false });
	});

	it('should keep a denying permission above an explicit request and the room config', () => {
		const state = stateFor({ audioActive: true }, { initialAudioActive: true }, { mediaPublishAudio: false });

		expect(state.microphone).toBeFalse();
	});
});

/**
 * An enabled theme owns the meeting's look, so the participant gets no theme selector; no theme or a
 * disabled one leaves the selector as it was.
 */
describe('FeatureCalculator.applyAppearanceConfig', () => {
	const themeConfig = (enabled?: boolean): MeetAppearanceConfig => ({
		themes:
			enabled === undefined
				? []
				: [
						{
							name: 'default',
							enabled,
							baseTheme: MeetRoomThemeMode.LIGHT,
							primaryColor: '#e30613'
						}
					]
	});

	const showThemeSelector = (appearanceConfig: MeetAppearanceConfig): boolean => {
		const features = { showThemeSelector: true } as RoomFeatures;
		FeatureCalculator.applyAppearanceConfig(features, appearanceConfig);

		return features.showThemeSelector;
	};

	it('should hide the theme selector while the stored theme is enabled', () => {
		expect(showThemeSelector(themeConfig(true))).toBeFalse();
	});

	it('should keep the theme selector when the stored theme is disabled', () => {
		expect(showThemeSelector(themeConfig(false))).toBeTrue();
	});

	it('should keep the theme selector when no theme is stored', () => {
		expect(showThemeSelector(themeConfig())).toBeTrue();
	});
});
