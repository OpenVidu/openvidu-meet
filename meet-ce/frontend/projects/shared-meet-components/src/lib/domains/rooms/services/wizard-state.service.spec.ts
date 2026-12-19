import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	MEET_PERMISSION_KEYS,
	MeetChatHistory,
	MeetRecordingAutoStartMode,
	MeetRecordingLayout,
	MeetRoomMemberPermissions
} from '@openvidu-meet/typings';
import { TranslateService } from '../../../shared/services/i18n/translate.service';
import { WizardStepId } from '../models/wizard.model';
import { RoomWizardStateService } from './wizard-state.service';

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

	it('flags the two steps that hold each side of the conflict', () => {
		service.updateStepData({
			config: {
				maxParticipants: 1,
				recording: { autoStart: MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS }
			}
		});

		expect(service.stepsWithAutoStartWarning()).toEqual([WizardStepId.MEETING, WizardStepId.RECORDING]);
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

	it('orders the steps room details, meeting, recording, broadcast, room access', () => {
		service.initializeWizard(false);

		expect(service.steps().map((step) => step.id)).toEqual([
			WizardStepId.ROOM_DETAILS,
			WizardStepId.MEETING,
			WizardStepId.RECORDING,
			WizardStepId.BROADCAST,
			WizardStepId.ROOM_ACCESS
		]);
		expect(service.currentStep()?.id).toBe(WizardStepId.ROOM_DETAILS);
	});

	it('opens an edited room on the Meeting step, since the room details cannot change', () => {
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
			layout: MeetRecordingLayout.SPEAKER
		});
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

describe('RoomWizardStateService.getStepById (auto-deletion date bound)', () => {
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

	const detailsForm = () => service.getStepById(WizardStepId.ROOM_DETAILS)!.formGroup;

	const deleteIn = (minutes: number) => {
		const at = new Date(Date.now() + minutes * MINUTE_MS);
		detailsForm().patchValue({
			autoDeletionDate: at,
			autoDeletionHour: at.getHours(),
			autoDeletionMinute: at.getMinutes()
		});
	};

	it('rejects a date less than an hour ahead and blocks Finish', () => {
		deleteIn(30);

		expect(detailsForm().hasError('minFutureDateTime')).toBe(true);
		expect(service.getNavigationConfig().disableFinish).toBe(true);
	});

	it('accepts a date more than an hour ahead', () => {
		deleteIn(120);

		expect(detailsForm().valid).toBe(true);
		expect(service.getNavigationConfig().disableFinish).toBe(false);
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
			recording: { enabled: true, layout: MeetRecordingLayout.GRID },
			broadcast: { enabled: false, destinations: [], layout: MeetRecordingLayout.GRID },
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
