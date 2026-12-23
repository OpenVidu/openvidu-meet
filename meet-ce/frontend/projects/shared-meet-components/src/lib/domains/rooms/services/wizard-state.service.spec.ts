import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	MEET_PERMISSION_KEYS,
	MeetChatHistory,
	MeetRecordingAudioCodec,
	MeetRecordingAutoStartMode,
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout,
	MeetRecordingVideoCodec,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings,
	MeetRoomMemberPermissions
} from '@openvidu-meet/typings';
import { provideTranslations } from '../../../shared/models/translation-bundle.model';
import { LanguageService } from '../../../shared/services/i18n/language.service';
import { TranslateService } from '../../../shared/services/i18n/translate.service';
import { MeetStorageService } from '../../../shared/services/storage.service';
import { ROOMS_TRANSLATIONS } from '../lang/rooms-translations';
import { RECORDING_LAYOUT_OPTIONS } from '../models/layout-option.model';
import { WizardStepId } from '../models/wizard.model';
import { RoomWizardStateService } from './wizard-state.service';

const CUSTOM_ENCODING: MeetRecordingEncodingOptions = {
	video: {
		width: 1920,
		height: 1080,
		framerate: 25,
		codec: MeetRecordingVideoCodec.H264_HIGH,
		bitrate: 5000,
		keyFrameInterval: 2,
		depth: 24
	},
	audio: { codec: MeetRecordingAudioCodec.OPUS, bitrate: 128, frequency: 48000 }
};

/**
 * RoomWizardStateService is a root singleton with no reset on every wizard entry — only on Cancel
 * and on the create/update `finally`. Leaving the wizard any other way (browser-back, a navbar link)
 * skips those, so `initializeWizard`'s merge-onto-stale-state lets a previous, abandoned session's
 * choices ride into the next one.
 */
describe('RoomWizardStateService.initializeWizard (stale state does not leak across wizard entries)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
	});

	it('does not leak a stale autoStart selection into a brand-new create-mode session', () => {
		// First "session": the user reaches the recording trigger and picks a threshold...
		service.initializeWizard(false);
		service.updateStepData({
			config: { recording: { autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS } }
		});
		expect(service.roomOptions().config?.recording?.autoStart).toBe(
			MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS
		);

		// ...then leaves via browser-back / a navbar link instead of Cancel or Create, so
		// resetWizard() never runs. Returning to the wizard re-enters create mode with no
		// existingData — this should start from defaults, not from what was left behind.
		service.initializeWizard(false, undefined);

		expect(service.roomOptions().config?.recording?.autoStart).toBeUndefined();
	});

	it('does not leak a stale field that the edited room genuinely omits', () => {
		service.initializeWizard(false);
		service.updateStepData({
			config: { recording: { autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS } }
		});

		// Now entering EDIT mode for a real room that has no auto-start configured at all — the
		// key is genuinely absent from the fetched room, not an explicit null.
		service.initializeWizard(true, {
			roomName: 'Existing room',
			config: {
				chat: { enabled: true },
				virtualBackground: { enabled: true },
				e2ee: { enabled: false },
				captions: { enabled: true },
				raiseHand: { enabled: true },
				reactions: { enabled: true },
				recording: { enabled: false }
			}
		});

		expect(service.roomOptions().config?.recording?.autoStart).toBeUndefined();
	});
});

/**
 * `recordingAutoStartUnreachable` evaluates the same reachability rule the backend enforces between
 * `maxParticipants` and the recording auto-start trigger, from the same shared typings preset data,
 * so Finish can be blocked before a request the backend can only reject is ever sent.
 */
describe('RoomWizardStateService.recordingAutoStartUnreachable (cross-field guard against an unreachable auto-start trigger)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	it('flags a maxParticipants limit below the trigger threshold and blocks Finish', () => {
		service.updateStepData({
			config: {
				maxParticipants: 1,
				recording: { autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS }
			}
		});

		expect(service.recordingAutoStartUnreachable()).toBe(true);
		expect(service.getNavigationConfig().disableFinish).toBe(true);
	});

	it('does not flag a limit that the trigger can reach', () => {
		service.updateStepData({
			config: {
				maxParticipants: 2,
				recording: { autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS }
			}
		});

		expect(service.recordingAutoStartUnreachable()).toBe(false);
		expect(service.getNavigationConfig().disableFinish).toBe(false);
	});

	it('does not flag an unlimited room regardless of the trigger', () => {
		service.updateStepData({
			config: {
				maxParticipants: null,
				recording: { autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS }
			}
		});

		expect(service.recordingAutoStartUnreachable()).toBe(false);
	});

	it('does not flag a limited room with no auto-start trigger configured', () => {
		service.updateStepData({ config: { maxParticipants: 1 } });

		expect(service.recordingAutoStartUnreachable()).toBe(false);
	});
});

/**
 * One step per concept of the product: the room itself, the meetings held in it, their recording,
 * their live broadcast, and who may do what. Room access comes last because its permissions depend
 * on the features the earlier steps turn on.
 */
describe('RoomWizardStateService (end-to-end encryption excludes recording, live broadcast and live captions)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	const e2eeControl = () => service.getStepById(WizardStepId.MEETING)!.formGroup.controls.e2eeEnabled;
	const featureControl = (feature: 'recording' | 'broadcast') =>
		feature === 'recording'
			? service.getStepById(WizardStepId.RECORDING)!.formGroup.controls.recordingEnabled
			: service.getStepById(WizardStepId.BROADCAST)!.formGroup.controls.broadcastEnabled;

	// Each step syncs its form into the room options, as the step components do.
	const toggleFeature = (feature: 'recording' | 'broadcast', enabled: boolean) => {
		featureControl(feature).setValue(enabled);
		service.updateStepData({ config: { [feature]: { enabled } } });
		service.setFeatureEnabled(feature, enabled);
	};

	const toggleE2EE = (enabled: boolean) => {
		e2eeControl().setValue(enabled);
		service.updateStepData({ config: { e2ee: { enabled } } });
		service.setE2EEEnabled(enabled);
	};

	const saved = () => {
		const { e2ee, recording, broadcast } = service.roomOptions().config ?? {};
		return { e2ee: e2ee?.enabled, recording: recording?.enabled, broadcast: broadcast?.enabled };
	};

	for (const [first, second] of [
		['recording', 'broadcast'],
		['broadcast', 'recording']
	] as const) {
		it(`keeps encryption off while ${second} is still on after ${first}, which turned it off, goes off`, () => {
			toggleE2EE(true);
			toggleFeature(first, true);
			toggleFeature(second, true);

			toggleFeature(first, false);
			expect(e2eeControl().value).toBeFalse();
			expect(saved()).toEqual(jasmine.objectContaining({ e2ee: false, [second]: true }));

			toggleFeature(second, false);
			expect(e2eeControl().value).toBeTrue();
			expect(saved()).toEqual({ e2ee: true, recording: false, broadcast: false });
		});
	}

	it('turns live captions off while encryption is on, and back on when it goes off', () => {
		const captions = service.getStepById(WizardStepId.MEETING)!.formGroup.controls.captionsEnabled;
		const savedCaptions = () => service.roomOptions().config?.captions?.enabled;
		captions.setValue(true);

		toggleE2EE(true);
		expect(captions.value).toBeFalse();
		expect(savedCaptions()).toBeFalse();

		toggleE2EE(false);
		expect(captions.value).toBeTrue();
		expect(savedCaptions()).toBeTrue();
	});

	it('gives live captions and the chat saving back when allowing recording turns encryption off, and takes them again when it is disallowed', () => {
		const { captionsEnabled, chatPersistEnabled } = service.getStepById(WizardStepId.MEETING)!.formGroup.controls;
		const savedConfig = () => service.roomOptions().config;

		toggleE2EE(true);
		toggleFeature('recording', true);

		expect(e2eeControl().value).toBeFalse();
		expect([captionsEnabled.value, chatPersistEnabled.value]).toEqual([true, true]);
		expect(savedConfig()?.captions?.enabled).toBeTrue();
		expect(savedConfig()?.chat?.persist).toBeTrue();

		toggleFeature('recording', false);

		expect(e2eeControl().value).toBeTrue();
		expect([captionsEnabled.value, chatPersistEnabled.value]).toEqual([false, false]);
		expect(savedConfig()?.captions?.enabled).toBeFalse();
		expect(savedConfig()?.chat?.persist).toBeFalse();
	});
});

describe('RoomWizardStateService.initializeWizard (steps)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
	});

	it('orders the steps meeting, recording, broadcast, room access', () => {
		service.initializeWizard(false);

		expect(service.steps().map((step) => step.id)).toEqual([
			WizardStepId.MEETING,
			WizardStepId.RECORDING,
			WizardStepId.BROADCAST,
			WizardStepId.ROOM_ACCESS
		]);
		expect(service.currentStep()?.id).toBe(WizardStepId.MEETING);
	});

	it('opens an edited room on the Meeting step too', () => {
		service.initializeWizard(true, { roomName: 'Existing room' });

		expect(service.currentStep()?.id).toBe(WizardStepId.MEETING);
	});

	it('prefills the whole recording step, trigger and layout included, from the edited room', () => {
		service.initializeWizard(true, {
			roomName: 'Existing room',
			config: {
				recording: {
					enabled: true,
					autoStart: MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS,
					layout: MeetRecordingLayout.SPEAKER
				}
			},
			access: { anonymous: { recording: { enabled: false } } }
		});

		expect(service.getStepById(WizardStepId.RECORDING)!.formGroup.getRawValue()).toEqual({
			recordingEnabled: true,
			trigger: MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS,
			layout: MeetRecordingLayout.SPEAKER,
			encoding: MeetRecordingEncodingPreset.H264_720P_30,
			anonymousRecordingEnabled: false
		});
	});

	it('prefills the locked room switch and message of the Room Access step from the edited room', () => {
		service.initializeWizard(true, {
			roomName: 'Existing room',
			access: { lock: { enabled: true, message: 'The host will let you in' } }
		});

		const { lockedEnabled, lockedMessage } = service.getStepById(WizardStepId.ROOM_ACCESS)!.formGroup.controls;

		expect(lockedEnabled.value).toBeTrue();
		expect(lockedMessage.value).toBe('The host will let you in');
	});

	it('starts the Room Access step with the locked room off and no message', () => {
		service.initializeWizard(false);

		const { lockedEnabled, lockedMessage } = service.getStepById(WizardStepId.ROOM_ACCESS)!.formGroup.controls;

		expect(lockedEnabled.value).toBeFalse();
		expect(lockedMessage.value).toBe('');
	});

	it('refuses a locked room message longer than the server accepts', () => {
		service.initializeWizard(false);

		const { lockedMessage } = service.getStepById(WizardStepId.ROOM_ACCESS)!.formGroup.controls;

		lockedMessage.setValue('a'.repeat(500));
		expect(lockedMessage.valid).toBeTrue();

		lockedMessage.setValue('a'.repeat(501));
		expect(lockedMessage.hasError('maxlength')).toBeTrue();
	});

	it('prefills the broadcast step, destinations and layout included, from the edited room', () => {
		const destinations = [{ id: 'dest1', name: 'YouTube', url: 'rtmp://a.rtmp.youtube.com/live2/********' }];
		service.initializeWizard(true, {
			roomName: 'Existing room',
			config: { broadcast: { enabled: true, destinations, layout: MeetRecordingLayout.SPEAKER } }
		});

		expect(service.getStepById(WizardStepId.BROADCAST)!.formGroup.getRawValue()).toEqual({
			broadcastEnabled: true,
			destinations,
			layout: MeetRecordingLayout.SPEAKER,
			encoding: MeetRecordingEncodingPreset.H264_720P_30
		});
	});

	it('prefills the format of each step from the edited room, custom options kept as they are', () => {
		service.initializeWizard(true, {
			roomName: 'Existing room',
			config: {
				recording: { enabled: true, encoding: CUSTOM_ENCODING },
				broadcast: { enabled: true, destinations: [], encoding: MeetRecordingEncodingPreset.H264_1080P_30 }
			}
		});

		expect(service.getStepById(WizardStepId.RECORDING)!.formGroup.controls.encoding.value).toEqual(CUSTOM_ENCODING);
		expect(service.roomOptions().config?.recording?.encoding).toEqual(CUSTOM_ENCODING);
		expect(service.getStepById(WizardStepId.BROADCAST)!.formGroup.controls.encoding.value).toBe(
			MeetRecordingEncodingPreset.H264_1080P_30
		);
	});
});

/**
 * A live broadcast needs somewhere to stream to: the step refuses to enable it with no destination,
 * which is the same rule the server applies to the room configuration.
 */
describe('RoomWizardStateService.getStepById (broadcast step)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	const broadcastForm = () => service.getStepById(WizardStepId.BROADCAST)!.formGroup;

	it('accepts live broadcast off with no destination', () => {
		expect(broadcastForm().valid).toBe(true);
	});

	it('rejects live broadcast on with nowhere to stream to', () => {
		broadcastForm().controls.broadcastEnabled.setValue(true);

		expect(broadcastForm().valid).toBe(false);
		expect(broadcastForm().hasError('destinationsRequired')).toBe(true);
	});

	it('accepts live broadcast on once a destination is set', () => {
		broadcastForm().controls.broadcastEnabled.setValue(true);
		broadcastForm().controls.destinations.setValue([
			{ name: 'YouTube', url: 'rtmp://a.rtmp.youtube.com/live2/abcd-1234' }
		]);

		expect(broadcastForm().valid).toBe(true);
	});
});

describe('RoomWizardStateService.getStepById (maxDurationMinutes control bounds)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	const maxDurationMinutesControl = () =>
		service.getStepById(WizardStepId.MEETING)!.formGroup.controls.maxDurationMinutes;

	it('rejects a duration below one minute, which no limit can express', () => {
		maxDurationMinutesControl().setValue(0);

		expect(maxDurationMinutesControl().valid).toBe(false);
	});

	it('accepts a one-minute duration, the room being the only judge of how short is useful', () => {
		maxDurationMinutesControl().setValue(1);

		expect(maxDurationMinutesControl().valid).toBe(true);
	});

	it('accepts an empty value as unlimited', () => {
		maxDurationMinutesControl().setValue(null);

		expect(maxDurationMinutesControl().valid).toBe(true);
	});
});

describe('RoomWizardStateService.getStepById (maxParticipants control bounds)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	const maxParticipantsControl = () => service.getStepById(WizardStepId.MEETING)!.formGroup.controls.maxParticipants;

	[0, 31, 2.5].forEach((limit) => {
		it(`rejects ${limit} participants and blocks Finish`, () => {
			maxParticipantsControl().setValue(limit);

			expect(maxParticipantsControl().valid).toBe(false);
			expect(service.getNavigationConfig().disableFinish).toBe(true);
		});
	});

	[1, 30].forEach((limit) => {
		it(`accepts ${limit} participants, the edge of the range`, () => {
			maxParticipantsControl().setValue(limit);

			expect(maxParticipantsControl().valid).toBe(true);
			expect(service.getNavigationConfig().disableFinish).toBe(false);
		});
	});

	it('accepts an empty value as unlimited', () => {
		maxParticipantsControl().setValue(null);

		expect(maxParticipantsControl().valid).toBe(true);
	});
});

describe('RoomWizardStateService.roomSettingsForm (name and auto-deletion in the room options)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	it('proposes the room "Room" with no auto-deletion', () => {
		expect(service.roomOptions().roomName).toBe('Room');
		expect(service.roomOptions().autoDeletionDate).toBeUndefined();
		expect(service.roomSettingsForm.controls.autoDeletionDate.value).toBeUndefined();
	});

	it('follows the name', () => {
		service.roomSettingsForm.patchValue({ roomName: 'Product Team' });

		expect(service.roomOptions().roomName).toBe('Product Team');
	});

	it('follows the auto-deletion date, its time and its two policies', () => {
		service.roomSettingsForm.patchValue({
			autoDeletionDate: new Date(2027, 0, 15),
			autoDeletionHour: 18,
			autoDeletionMinute: 30,
			autoDeletionPolicyWithMeeting: MeetRoomDeletionPolicyWithMeeting.FORCE,
			autoDeletionPolicyWithRecordings: MeetRoomDeletionPolicyWithRecordings.FORCE
		});

		expect(service.roomOptions().autoDeletionDate).toBe(new Date(2027, 0, 15, 18, 30).getTime());
		expect(service.roomOptions().autoDeletionPolicy).toEqual({
			withMeeting: MeetRoomDeletionPolicyWithMeeting.FORCE,
			withRecordings: MeetRoomDeletionPolicyWithRecordings.FORCE
		});
	});

	it('keeps no auto-deletion settings once the date is cleared', () => {
		service.roomSettingsForm.patchValue({ autoDeletionDate: new Date(2027, 0, 15) });
		expect(service.roomOptions().autoDeletionDate).toBeDefined();
		expect(service.roomOptions().autoDeletionPolicy).toBeDefined();

		service.roomSettingsForm.patchValue({ autoDeletionDate: undefined });

		expect(service.roomOptions().autoDeletionDate).toBeUndefined();
		expect(service.roomOptions().autoDeletionPolicy).toBeUndefined();
	});

	it('shows the settings of an edited room and does not let them be edited', () => {
		const deletionAt = new Date(2027, 0, 15, 18, 30).getTime();
		service.initializeWizard(true, {
			roomName: 'Existing room',
			autoDeletionDate: deletionAt,
			autoDeletionPolicy: {
				withMeeting: MeetRoomDeletionPolicyWithMeeting.FORCE,
				withRecordings: MeetRoomDeletionPolicyWithRecordings.FORCE
			}
		});

		expect(service.roomSettingsForm.disabled).toBeTrue();
		expect(service.roomSettingsForm.getRawValue()).toEqual(
			jasmine.objectContaining({ roomName: 'Existing room', autoDeletionHour: 18, autoDeletionMinute: 30 })
		);
		expect(service.roomOptions().autoDeletionDate).toBe(deletionAt);
	});
});

describe('RoomWizardStateService.roomSettingsForm (auto-deletion date bound)', () => {
	const MINUTE_MS = 60_000;
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	const detailsForm = () => service.roomSettingsForm;

	const deleteIn = (minutes: number) => {
		const at = new Date(Date.now() + minutes * MINUTE_MS);
		detailsForm().patchValue({
			autoDeletionDate: at,
			autoDeletionHour: at.getHours(),
			autoDeletionMinute: at.getMinutes()
		});
	};

	it('rejects a date less than an hour ahead', () => {
		deleteIn(30);

		expect(detailsForm().hasError('minFutureDateTime')).toBe(true);
	});

	it('accepts a date more than an hour ahead', () => {
		deleteIn(120);

		expect(detailsForm().valid).toBe(true);
	});

	it('accepts no date', () => {
		expect(detailsForm().valid).toBe(true);
	});
});

describe('RoomWizardStateService.getStepById (initial media state controls)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
	});

	const meetingControls = () => service.getStepById(WizardStepId.MEETING)!.formGroup.controls;

	it('starts a create-mode session with both devices active, matching the backend creation default', () => {
		service.initializeWizard(false);

		expect(meetingControls().initialAudioActive.value).toBe(true);
		expect(meetingControls().initialVideoActive.value).toBe(true);
	});

	it('prefills the toggles from the edited room rather than the creation default', () => {
		service.initializeWizard(true, {
			roomName: 'Existing room',
			config: { initialAudioActive: false, initialVideoActive: false }
		});

		expect(meetingControls().initialAudioActive.value).toBe(false);
		expect(meetingControls().initialVideoActive.value).toBe(false);
	});
});

/**
 * The wizard is where a room's permissions and configuration are decided, and it proposes them
 * before the user reads a single toggle: whatever these defaults say is what most rooms are
 * created with. They are meant to match the room the backend creates when nobody configures one,
 * which is a claim that has to be held somewhere.
 */
describe('RoomWizardStateService.initializeWizard (the room it proposes)', () => {
	let service: RoomWizardStateService;

	const everyPermission = (granted: boolean): MeetRoomMemberPermissions =>
		MEET_PERMISSION_KEYS.reduce(
			(permissions, key) => ({ ...permissions, [key]: granted }),
			{} as MeetRoomMemberPermissions
		);

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	it('proposes a moderator who may do everything and a speaker who may not moderate', () => {
		expect(service.roomOptions().roles).toEqual({
			moderator: { permissions: everyPermission(true) },
			speaker: {
				permissions: {
					...everyPermission(true),
					recordingControl: false,
					recordingDelete: false,
					chatAdmin: false,
					broadcastControl: false,
					broadcastEdit: false,
					roomShareAccessLinks: false,
					participantPromote: false,
					participantKick: false,
					participantMute: false,
					participantLowerHand: false,
					meetingEnd: false,
					accessBypassLock: false,
					waitingParticipantAdmin: false
				}
			}
		});
	});

	it('proposes recording, chat, captions and virtual backgrounds on, and live broadcast and end-to-end encryption off', () => {
		expect(service.roomOptions().config).toEqual({
			recording: {
				enabled: true,
				layout: MeetRecordingLayout.GRID,
				encoding: MeetRecordingEncodingPreset.H264_720P_30
			},
			broadcast: {
				enabled: false,
				destinations: [],
				layout: MeetRecordingLayout.GRID,
				encoding: MeetRecordingEncodingPreset.H264_720P_30
			},
			chat: { enabled: true, persist: true, history: MeetChatHistory.CURRENT_MEETING },
			file: { enabled: true },
			virtualBackground: { enabled: true },
			e2ee: { enabled: false },
			captions: { enabled: true },
			raiseHand: { enabled: true },
			reactions: { enabled: true },
			initialAudioActive: true,
			initialVideoActive: true
		});
	});

	it('proposes an unlocked room anyone with a link can join, and no access for registered users', () => {
		expect(service.roomOptions().access).toEqual({
			anonymous: {
				moderator: { enabled: true },
				speaker: { enabled: true },
				recording: { enabled: true }
			},
			user: { enabled: false },
			lock: { enabled: false }
		});
	});
});

/**
 * The step overview of the wizard reads a short summary under each step, or the reason of its warning.
 * Each step writes its form into the room options as its component does, so these specs patch the
 * controls and the options together.
 */
describe('RoomWizardStateService.stepSummaries (the overview of the steps)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				TranslateService,
				LanguageService,
				{ provide: MeetStorageService, useValue: { getLang: () => undefined, setLang: () => {} } },
				provideTranslations(ROOMS_TRANSLATIONS)
			]
		});
		service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);
	});

	const summary = (id: WizardStepId) => service.stepSummaries()[id];
	const text = (id: WizardStepId) => summary(id).text;

	const meetingForm = () => service.getStepById(WizardStepId.MEETING)!.formGroup;
	const recordingForm = () => service.getStepById(WizardStepId.RECORDING)!.formGroup;
	const broadcastForm = () => service.getStepById(WizardStepId.BROADCAST)!.formGroup;
	const accessForm = () => service.getStepById(WizardStepId.ROOM_ACCESS)!.formGroup;

	const setLimits = (maxParticipants: number | null, maxDurationMinutes: number | null = null) => {
		meetingForm().patchValue({ maxParticipants, maxDurationMinutes });
		service.updateStepData({
			config: meetingForm().invalid ? {} : { maxParticipants, maxDurationMinutes }
		});
	};

	const setTrigger = (autoStart: MeetRecordingAutoStartMode) => {
		recordingForm().patchValue({ trigger: autoStart });
		service.updateStepData({ config: { recording: { autoStart } } });
	};

	it('summarizes a new room by the defaults of each step', () => {
		expect(text(WizardStepId.MEETING)).toBe('No participant limit · No time limit');
		expect(text(WizardStepId.RECORDING)).toBe('On · Manually · Grid Layout');
		expect(text(WizardStepId.BROADCAST)).toBe('Off');
		expect(text(WizardStepId.ROOM_ACCESS)).toBe('Moderator and speaker links');
		expect(Object.values(service.stepSummaries()).some(({ warning }) => warning)).toBeFalse();
	});

	it('follows the meeting limits of the form, singular for one person', () => {
		setLimits(10, 60);
		expect(text(WizardStepId.MEETING)).toBe('Up to 10 people · 60 min');

		setLimits(1);
		expect(text(WizardStepId.MEETING)).toBe('Up to 1 person · No time limit');
	});

	it('names the trigger and the layout of the recording, or that it is off', () => {
		setTrigger(MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS);
		service.updateStepData({ config: { recording: { layout: MeetRecordingLayout.SPEAKER } } });
		expect(text(WizardStepId.RECORDING)).toBe('On · A moderator joins · Speaker Layout');

		service.updateStepData({ config: { recording: { enabled: false } } });
		expect(text(WizardStepId.RECORDING)).toBe('Off');
	});

	it('counts the destinations of the live broadcast with its layout', () => {
		const destination = (id: string) => ({ id, name: id, url: 'rtmp://a.rtmp.youtube.com/live2/********' });

		const broadcast = (destinations: ReturnType<typeof destination>[]) => {
			broadcastForm().patchValue({ broadcastEnabled: true, destinations });
			service.updateStepData({
				config: { broadcast: { enabled: true, destinations, layout: MeetRecordingLayout.SINGLE_SPEAKER } }
			});
		};

		broadcast([destination('a')]);
		expect(text(WizardStepId.BROADCAST)).toBe('1 destination · Single Speaker');

		broadcast([destination('a'), destination('b')]);
		expect(text(WizardStepId.BROADCAST)).toBe('2 destinations · Single Speaker');
	});

	it('says that a locked room is locked and which anonymous links it has', () => {
		accessForm().patchValue({ lockedEnabled: true, anonymousModeratorEnabled: false });
		service.updateStepData({
			access: { lock: { enabled: true }, anonymous: { moderator: { enabled: false } } }
		});

		expect(text(WizardStepId.ROOM_ACCESS)).toBe('Locked · Speaker link');

		service.updateStepData({
			access: {
				lock: { enabled: false },
				anonymous: { moderator: { enabled: true }, speaker: { enabled: false } }
			}
		});
		expect(text(WizardStepId.ROOM_ACCESS)).toBe('Moderator link');

		service.updateStepData({ access: { anonymous: { moderator: { enabled: false } } } });
		expect(text(WizardStepId.ROOM_ACCESS)).toBe('No anonymous links');
	});

	it('replaces the summary of the Meeting and Recording steps by the reason of an unreachable trigger', () => {
		setLimits(1);
		setTrigger(MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS);

		for (const id of [WizardStepId.MEETING, WizardStepId.RECORDING]) {
			expect(summary(id)).toEqual({ text: 'Trigger unreachable', warning: true });
		}

		expect(summary(WizardStepId.BROADCAST).warning).toBeFalse();
	});

	it('asks for a destination while live broadcast is allowed without one', () => {
		broadcastForm().patchValue({ broadcastEnabled: true });
		service.updateStepData({ config: { broadcast: { enabled: true, destinations: [] } } });

		expect(summary(WizardStepId.BROADCAST)).toEqual({ text: 'Add a destination', warning: true });
	});

	it('shows invalid fields for any other invalid step, and the unreachable trigger before them', () => {
		setLimits(31);
		expect(summary(WizardStepId.MEETING)).toEqual({ text: 'Invalid fields', warning: true });

		setLimits(1);
		setTrigger(MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS);
		setLimits(31);

		expect(summary(WizardStepId.MEETING)).toEqual({ text: 'Trigger unreachable', warning: true });
	});

	it('goes back to the summary once the warning is fixed', () => {
		setLimits(31);
		setLimits(5);

		expect(summary(WizardStepId.MEETING)).toEqual({ text: 'Up to 5 people · No time limit', warning: false });
	});

	it('names the format of a recording and of a broadcast only when it is not the default one', () => {
		const setEncoding = (encoding: MeetRecordingEncodingPreset) =>
			service.updateStepData({ config: { recording: { encoding }, broadcast: { enabled: true, encoding } } });

		setEncoding(MeetRecordingEncodingPreset.PORTRAIT_H264_720P_60);
		expect(text(WizardStepId.RECORDING)).toBe('On · Manually · Grid Layout · Portrait 720p 60 fps');
		expect(text(WizardStepId.BROADCAST)).toBe('0 destinations · Grid Layout · Portrait 720p 60 fps');

		setEncoding(MeetRecordingEncodingPreset.H264_1080P_30);
		expect(text(WizardStepId.RECORDING)).toBe('On · Manually · Grid Layout · 1080p 30 fps');

		setEncoding(MeetRecordingEncodingPreset.H264_720P_30);
		expect(text(WizardStepId.RECORDING)).toBe('On · Manually · Grid Layout');
		expect(text(WizardStepId.BROADCAST)).toBe('0 destinations · Grid Layout');
	});

	it('reads "Custom" for encoding options', () => {
		service.updateStepData({ config: { recording: { encoding: CUSTOM_ENCODING } } });

		expect(text(WizardStepId.RECORDING)).toBe('On · Manually · Grid Layout · Custom');
	});

	describe('blockingReason (what the action bar says blocks Save and Finish)', () => {
		const allowBroadcastWithoutDestination = () => {
			broadcastForm().patchValue({ broadcastEnabled: true });
			service.updateStepData({ config: { broadcast: { enabled: true, destinations: [] } } });
		};

		it('is none while nothing blocks', () => {
			expect(service.blockingReason()).toBeNull();
		});

		it('asks for a destination on the Live broadcast step', () => {
			allowBroadcastWithoutDestination();

			expect(service.blockingReason()).toEqual({
				warning: 'ADD_DESTINATION',
				stepId: WizardStepId.BROADCAST,
				message: 'Live broadcast needs a destination.',
				action: 'Add one',
				hint: 'Add a destination above'
			});
		});

		it('names the step that has invalid fields', () => {
			setLimits(31);

			expect(service.blockingReason()).toEqual(
				jasmine.objectContaining({
					warning: 'INVALID_FIELDS',
					stepId: WizardStepId.MEETING,
					message: 'Meeting has invalid fields.'
				})
			);
		});

		it('sends an unreachable trigger to the Recording step, where the trigger is chosen', () => {
			setLimits(1);
			setTrigger(MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS);

			expect(service.blockingReason()).toEqual(
				jasmine.objectContaining({ warning: 'TRIGGER_UNREACHABLE', stepId: WizardStepId.RECORDING })
			);
		});

		it('gives the unreachable trigger precedence over a missing destination and invalid fields', () => {
			allowBroadcastWithoutDestination();
			setLimits(31);
			expect(service.blockingReason()?.warning).toBe('ADD_DESTINATION');

			setLimits(1);
			setTrigger(MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS);

			expect(service.blockingReason()?.warning).toBe('TRIGGER_UNREACHABLE');
		});

		it('is gone once the warning is fixed, and enables the finish actions', () => {
			allowBroadcastWithoutDestination();
			expect(service.getNavigationConfig().disableFinish).toBeTrue();

			broadcastForm().patchValue({ broadcastEnabled: false });
			service.updateStepData({ config: { broadcast: { enabled: false } } });

			expect(service.blockingReason()).toBeNull();
			expect(service.getNavigationConfig().disableFinish).toBeFalse();
		});
	});
});

describe('RoomWizardStateService.stepSummaries (a layout that is not encoded)', () => {
	it('leaves the format of the recording out', () => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => 0, translate: (key: string) => key }
				},
				{
					provide: RECORDING_LAYOUT_OPTIONS,
					useValue: [{ value: 'raw', titleKey: 'RAW', descriptionKey: 'D', image: {}, encoded: false }]
				}
			]
		});
		const service = TestBed.inject(RoomWizardStateService);
		service.initializeWizard(false);

		service.updateStepData({ config: { recording: { encoding: MeetRecordingEncodingPreset.H264_1080P_30 } } });
		expect(service.stepSummaries()[WizardStepId.RECORDING].text).toContain('ROOMS.WIZARD.SUMMARY.FORMAT');

		service.updateStepData({ config: { recording: { layout: 'raw' as MeetRecordingLayout } } });
		expect(service.stepSummaries()[WizardStepId.RECORDING].text).not.toContain('FORMAT');
	});
});

/**
 * Save and Finish is the navigation config's `showSkipAndFinish` action: it finishes the wizard from any
 * step but the last, where Finish does the same.
 */
describe('RoomWizardStateService.getNavigationConfig (Save and Finish)', () => {
	let service: RoomWizardStateService;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				TranslateService,
				LanguageService,
				{ provide: MeetStorageService, useValue: { getLang: () => undefined, setLang: () => {} } },
				provideTranslations(ROOMS_TRANSLATIONS)
			]
		});
		service = TestBed.inject(RoomWizardStateService);
	});

	for (const editMode of [false, true]) {
		const mode = editMode ? 'edit' : 'create';

		it(`is offered on every step but the last in ${mode} mode`, () => {
			service.initializeWizard(editMode, editMode ? { roomName: 'Existing room' } : undefined);

			const lastIndex = service.steps().length - 1;

			for (let index = editMode ? 1 : 0; index < lastIndex; index++) {
				service.goToStep(index);

				const config = service.getNavigationConfig();

				expect(config.showSkipAndFinish).withContext(`step ${index}`).toBeTrue();
				expect(config.showFinish).toBeFalse();
				expect(config.skipAndFinishLabel).toBe('Save and Finish');
			}

			service.goToStep(lastIndex);

			const last = service.getNavigationConfig();

			expect(last.showSkipAndFinish).toBeFalse();
			expect(last.showFinish).toBeTrue();
		});
	}

	it('is disabled whenever Finish is', () => {
		service.initializeWizard(false);
		service.goToStep(2);
		expect(service.getNavigationConfig().disableFinish).toBeFalse();

		const meeting = service.getStepById(WizardStepId.MEETING)!.formGroup;
		meeting.patchValue({ maxParticipants: 31 });
		service.updateStepData({ config: { maxParticipants: 31 } });

		for (const index of [0, 2, 3, 4]) {
			service.goToStep(index);
			expect(service.getNavigationConfig().disableFinish).withContext(`step ${index}`).toBeTrue();
		}
	});
});
