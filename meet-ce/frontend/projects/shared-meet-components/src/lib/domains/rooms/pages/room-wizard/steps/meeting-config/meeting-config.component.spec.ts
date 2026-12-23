import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetChatHistory, MeetRoomOptions } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { WizardStepId } from '../../../../models/wizard.model';
import { RoomWizardStateService } from '../../../../services/wizard-state.service';
import { MeetingConfigComponent } from './meeting-config.component';

/**
 * The Meeting step's "Save the room's chat" switch is bound to `config.chat.persist`. It follows the
 * chat switch and end-to-end encryption, which saves nothing, and gets its value back whenever
 * encryption goes off again, whichever step turned it off. The question under it, bound to
 * `config.chat.history`, is enabled only while saving is.
 */
describe('MeetingConfigComponent (saving the room chat)', () => {
	let wizardService: RoomWizardStateService;
	let fixture: ComponentFixture<MeetingConfigComponent>;

	const element = (): HTMLElement => fixture.nativeElement;

	const settle = async (): Promise<void> => {
		await fixture.whenStable();
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const openMeetingStep = async (): Promise<void> => {
		fixture?.destroy();
		fixture = TestBed.createComponent(MeetingConfigComponent);
		await settle();
	};

	const render = async (editMode = false, existingData?: MeetRoomOptions): Promise<void> => {
		wizardService.initializeWizard(editMode, existingData);
		await openMeetingStep();
	};

	const toggle = (row: string): HTMLButtonElement => element().querySelector(`#${row} button[role="switch"]`)!;

	const persistSwitch = () => toggle('room-feature-chat-persist');

	const press = async (row: string): Promise<void> => {
		toggle(row).click();
		await settle();
	};

	const savedPersist = () => wizardService.roomOptions().config?.chat?.persist;

	const expectPersist = (checked: boolean, enabled: boolean) => {
		expect(persistSwitch().getAttribute('aria-checked')).withContext('on').toBe(String(checked));
		expect(persistSwitch().disabled).withContext('disabled').toBe(!enabled);
		expect(savedPersist()).withContext('saved').toBe(checked);
	};

	const historyInput = (value: MeetChatHistory): HTMLInputElement =>
		element().querySelector(`#room-feature-chat-history input[type="radio"][value="${value}"]`)!;

	const chooseHistory = async (value: MeetChatHistory): Promise<void> => {
		historyInput(value).click();
		await settle();
	};

	const expectHistory = (answer: MeetChatHistory, enabled: boolean) => {
		for (const value of Object.values(MeetChatHistory)) {
			expect(historyInput(value).checked)
				.withContext(`${value} chosen`)
				.toBe(value === answer);
			expect(historyInput(value).disabled).withContext(`${value} disabled`).toBe(!enabled);
		}

		expect(wizardService.roomOptions().config?.chat?.history).withContext('saved').toBe(answer);
	};

	// The Recording step is another page: the Meeting step is opened again afterwards.
	const allowRecordingInRecordingStep = async (enabled: boolean): Promise<void> => {
		wizardService.getStepById(WizardStepId.RECORDING)!.formGroup.controls.recordingEnabled.setValue(enabled);
		wizardService.setFeatureEnabled('recording', enabled);
		await openMeetingStep();
	};

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
		wizardService = TestBed.inject(RoomWizardStateService);
	});

	it('starts on in a new room', async () => {
		await render();

		expectPersist(true, true);
	});

	it('says what people who join later or reconnect miss only while saving is off', async () => {
		const note = () => element().querySelector('#room-feature-chat-persist .feature-text')!.textContent;
		await render();

		expect(note()).not.toContain('ROOMS.WIZARD.MEETING.CHAT_PERSIST_OFF_NOTE');

		await press('room-feature-chat-persist');
		expect(note()).toContain('ROOMS.WIZARD.MEETING.CHAT_PERSIST_OFF_NOTE');

		await press('room-feature-chat-persist');
		expect(note()).not.toContain('ROOMS.WIZARD.MEETING.CHAT_PERSIST_OFF_NOTE');
	});

	it('is disabled and keeps its value while chat is off, and enabled again when chat is on', async () => {
		await render();

		await press('room-feature-chat');
		expectPersist(true, false);

		await press('room-feature-chat');
		expectPersist(true, true);
	});

	it('is disabled and off while encryption is on, and the restrictions say chat is not saved', async () => {
		await render();

		await press('room-feature-e2ee');

		expectPersist(false, false);
		expect(element().querySelector('#e2ee-restriction-features')!.textContent).toContain(
			'ROOMS.WIZARD.MEETING.E2EE_RESTRICTION_FEATURES_PREFIX'
		);
	});

	it('shows no chat restriction while encryption is off', async () => {
		await render();

		expect(element().querySelector('#e2ee-restriction-features')).toBeNull();
	});

	it('is enabled and on again when encryption is turned off from this step', async () => {
		await render();

		await press('room-feature-e2ee');
		await press('room-feature-e2ee');

		expectPersist(true, true);
	});

	it('stays off when it was off before encryption was turned on and off', async () => {
		await render();
		await press('room-feature-chat-persist');

		await press('room-feature-e2ee');
		await press('room-feature-e2ee');

		expectPersist(false, true);
	});

	it('keeps the value it had with chat off while encryption goes on and off', async () => {
		await render();
		await press('room-feature-chat');

		await press('room-feature-e2ee');
		expectPersist(false, false);

		await press('room-feature-e2ee');
		expectPersist(true, false);
	});

	it('is enabled and on again when allowing recording turns encryption off', async () => {
		await render();
		await press('room-feature-e2ee');

		await allowRecordingInRecordingStep(true);

		expect(wizardService.isE2EEEnabled()).toBeFalse();
		expectPersist(true, true);
	});

	it('is disabled and off when disallowing recording turns encryption back on', async () => {
		await render();
		await press('room-feature-e2ee');
		await allowRecordingInRecordingStep(true);

		await allowRecordingInRecordingStep(false);

		expect(wizardService.isE2EEEnabled()).toBeTrue();
		expectPersist(false, false);
	});

	it('shows the saved setting of an edited room', async () => {
		await render(true, { roomName: 'Existing room', config: { chat: { enabled: true, persist: false } } });

		expectPersist(false, true);
	});

	describe('the question "People who join the meeting see"', () => {
		it('answers what was said in this meeting in a new room', async () => {
			await render();

			expectHistory(MeetChatHistory.CURRENT_MEETING, true);
		});

		it('saves the answer chosen', async () => {
			await render();

			await chooseHistory(MeetChatHistory.ALL_MEETINGS);
			expectHistory(MeetChatHistory.ALL_MEETINGS, true);

			await chooseHistory(MeetChatHistory.NONE);
			expectHistory(MeetChatHistory.NONE, true);
		});

		it('is disabled and keeps its answer while saving is off, and enabled again when it is on', async () => {
			await render();
			await chooseHistory(MeetChatHistory.ALL_MEETINGS);

			await press('room-feature-chat-persist');
			expectHistory(MeetChatHistory.ALL_MEETINGS, false);

			await press('room-feature-chat-persist');
			expectHistory(MeetChatHistory.ALL_MEETINGS, true);
		});

		it('is disabled and keeps its answer while chat is off', async () => {
			await render();
			await chooseHistory(MeetChatHistory.NONE);

			await press('room-feature-chat');

			expectHistory(MeetChatHistory.NONE, false);
		});

		it('is disabled while encryption is on, and enabled again, with its answer, when it is off', async () => {
			await render();
			await chooseHistory(MeetChatHistory.ALL_MEETINGS);

			await press('room-feature-e2ee');
			expectHistory(MeetChatHistory.ALL_MEETINGS, false);

			await press('room-feature-e2ee');
			expectHistory(MeetChatHistory.ALL_MEETINGS, true);
		});

		it('shows the saved answer of an edited room, disabled while the room does not save', async () => {
			await render(true, {
				roomName: 'Existing room',
				config: { chat: { enabled: true, persist: false, history: MeetChatHistory.ALL_MEETINGS } }
			});

			expectHistory(MeetChatHistory.ALL_MEETINGS, false);
		});
	});
});

/** The Meeting step as three sections, the features grouped by what they are for. */
describe('MeetingConfigComponent (sections)', () => {
	let fixture: ComponentFixture<MeetingConfigComponent>;

	beforeEach(async () => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
		TestBed.inject(RoomWizardStateService).initializeWizard(false);
		fixture = TestBed.createComponent(MeetingConfigComponent);
		await fixture.whenStable();
	});

	const section = (id: string): HTMLElement => fixture.nativeElement.querySelector(`#${id}`);

	it('puts the limits, the way people join and the features in their own sections', () => {
		expect(section('meeting-limits-section').querySelector('#room-feature-max-participants')).not.toBeNull();
		expect(section('meeting-limits-section').querySelector('#room-feature-max-duration')).not.toBeNull();
		expect(section('meeting-join-section').querySelector('#room-feature-initial-audio')).not.toBeNull();
		expect(section('meeting-join-section').querySelector('#room-feature-initial-video')).not.toBeNull();

		for (const feature of ['chat', 'hand', 'reactions', 'captions', 'virtual-background', 'e2ee']) {
			expect(section('meeting-features-section').querySelector(`#room-feature-${feature}`))
				.withContext(feature)
				.not.toBeNull();
		}
	});

	it('names each limit by its label and unit, with no limit when empty', () => {
		const input = section('room-feature-max-participants').querySelector('input')!;

		expect(input.getAttribute('aria-label')).toBe('ROOMS.WIZARD.MEETING.MAX_PARTICIPANTS_LABEL');
		expect(input.placeholder).toBe('ROOMS.WIZARD.MEETING.MAX_PARTICIPANTS_PLACEHOLDER');
		expect(section('room-feature-max-participants').textContent).toContain('ROOMS.WIZARD.MEETING.UNIT_PEOPLE');
		expect(section('room-feature-max-duration').textContent).toContain('ROOMS.WIZARD.MEETING.UNIT_MINUTES');
	});
});

/**
 * The Meeting step's "Share files" switch is bound to `config.file.enabled`. It is disabled, keeping its value,
 * while chat is off, and stays available while end-to-end encryption is on, which encrypts the files too.
 */
describe('MeetingConfigComponent (sharing files)', () => {
	let wizardService: RoomWizardStateService;
	let fixture: ComponentFixture<MeetingConfigComponent>;

	const element = (): HTMLElement => fixture.nativeElement;

	const settle = async (): Promise<void> => {
		await fixture.whenStable();
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const render = async (editMode = false, existingData?: MeetRoomOptions): Promise<void> => {
		wizardService.initializeWizard(editMode, existingData);
		fixture = TestBed.createComponent(MeetingConfigComponent);
		await settle();
	};

	const toggle = (row: string): HTMLButtonElement => element().querySelector(`#${row} button[role="switch"]`)!;

	const filesSwitch = () => toggle('room-feature-files');

	const press = async (row: string): Promise<void> => {
		toggle(row).click();
		await settle();
	};

	const savedFiles = () => wizardService.roomOptions().config?.file?.enabled;

	const expectFiles = (checked: boolean, enabled: boolean) => {
		expect(filesSwitch().getAttribute('aria-checked')).withContext('on').toBe(String(checked));
		expect(filesSwitch().disabled).withContext('disabled').toBe(!enabled);
		expect(savedFiles()).withContext('saved').toBe(checked);
	};

	const warning = () => element().querySelector('#files-e2ee-warning');

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
		wizardService = TestBed.inject(RoomWizardStateService);
	});

	it('starts on in a new room, with no warning', async () => {
		await render();

		expectFiles(true, true);
		expect(warning()).toBeNull();
	});

	it('saves what the user chooses', async () => {
		await render();

		await press('room-feature-files');
		expectFiles(false, true);

		await press('room-feature-files');
		expectFiles(true, true);
	});

	it('is disabled and keeps its value while chat is off, and available again when chat is on', async () => {
		await render();
		await press('room-feature-chat');

		expectFiles(true, false);

		await press('room-feature-chat');

		expectFiles(true, true);
	});

	it('stays on and available, with no warning beside it, while encryption is on and after', async () => {
		await render();
		await press('room-feature-e2ee');

		expectFiles(true, true);
		expect(warning()).toBeNull();

		await press('room-feature-e2ee');

		expectFiles(true, true);
		expect(warning()).toBeNull();
	});

	it('can be turned off and on while encryption is on', async () => {
		await render();
		await press('room-feature-e2ee');
		await press('room-feature-files');

		expectFiles(false, true);

		await press('room-feature-files');

		expectFiles(true, true);
	});

	it('lists that the files are encrypted and deleted when the meeting ends as restrictions of encryption only', async () => {
		const restriction = (id: string) => element().querySelector(`#${id}`)?.textContent;

		await render();

		expect(restriction('e2ee-restriction-files-encrypted')).toBeUndefined();
		expect(restriction('e2ee-restriction-files-deleted')).toBeUndefined();

		await press('room-feature-e2ee');

		expect(restriction('e2ee-restriction-files-encrypted')).toContain(
			'ROOMS.WIZARD.MEETING.E2EE_RESTRICTION_FILES_ENCRYPTED'
		);
		expect(restriction('e2ee-restriction-files-deleted')).toContain(
			'ROOMS.WIZARD.MEETING.E2EE_RESTRICTION_FILES_DELETED'
		);

		await press('room-feature-e2ee');

		expect(restriction('e2ee-restriction-files-encrypted')).toBeUndefined();
		expect(restriction('e2ee-restriction-files-deleted')).toBeUndefined();
	});

	it('keeps a value turned off through encryption going on and off', async () => {
		await render();
		await press('room-feature-files');
		await press('room-feature-e2ee');
		await press('room-feature-e2ee');

		expectFiles(false, true);
	});

	it('shows the value of an edited room', async () => {
		await render(true, {
			roomName: 'Existing room',
			config: { chat: { enabled: true }, file: { enabled: false } }
		});

		expectFiles(false, true);
	});
});
