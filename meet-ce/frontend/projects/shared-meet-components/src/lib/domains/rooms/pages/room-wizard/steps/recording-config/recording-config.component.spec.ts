import { provideZonelessChangeDetection } from '@angular/core';
import { MeetRecordingAutoStartMode } from '@openvidu-meet/typings';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { AuthService } from '../../../../../auth/services/auth.service';
import { LayoutOption, RECORDING_LAYOUT_OPTIONS } from '../../../../models/layout-option.model';
import { RoomWizardStateService } from '../../../../services/wizard-state.service';
import { RecordingConfigComponent } from './recording-config.component';

const DEFAULT_TITLES = [
	'ROOMS.WIZARD.RECORDING_LAYOUT.GRID_TITLE',
	'ROOMS.WIZARD.RECORDING_LAYOUT.SPEAKER_TITLE',
	'ROOMS.WIZARD.RECORDING_LAYOUT.SINGLE_SPEAKER_TITLE'
];

describe('RecordingConfigComponent (layouts)', () => {
	let fixture: ComponentFixture<RecordingConfigComponent>;

	const extra: LayoutOption = {
		value: 'extra',
		titleKey: 'EXTRA.TITLE',
		descriptionKey: 'EXTRA.DESC',
		image: { light: './extra_light.png', dark: './extra_dark.png' }
	};

	const render = async () => {
		TestBed.inject(RoomWizardStateService).initializeWizard(false);
		fixture = TestBed.createComponent(RecordingConfigComponent);
		fixture.componentInstance.recordingForm.controls.recordingEnabled.setValue(true);
		await fixture.whenStable();
	};

	const layouts = (): string[] =>
		Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('ov-layout-picker .layout-title')).map((title) =>
			title.textContent!.trim()
		);

	const configure = (extraOptions: LayoutOption[]) =>
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: RECORDING_LAYOUT_OPTIONS, useValue: extraOptions },
				{ provide: AuthService, useValue: { getUserId: async () => 'admin' } },
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});

	it('offers the three default layouts and no more by default', async () => {
		configure([]);
		await render();

		expect(layouts()).toEqual(DEFAULT_TITLES);
	});

	it('offers the further recording layouts after the default ones', async () => {
		configure([extra]);
		await render();

		expect(layouts()).toEqual([...DEFAULT_TITLES, 'EXTRA.TITLE']);
	});

	it('hides format and quality while the selected layout is not encoded', async () => {
		configure([{ ...extra, encoded: false }]);
		await render();

		const format = () => fixture.nativeElement.querySelector('#recording-encoding-section');
		const tiles = fixture.nativeElement.querySelectorAll('ov-layout-picker .layout-radio');

		expect(format()).not.toBeNull();

		tiles[3].click();
		await fixture.whenStable();
		expect(format()).toBeNull();

		tiles[0].click();
		await fixture.whenStable();
		expect(format()).not.toBeNull();
	});

	it('leaves format and quality out of the off preview while the selected layout is not encoded', async () => {
		configure([{ ...extra, encoded: false }]);
		await render();

		const previewsFormat = () =>
			fixture.componentInstance.offPreview.some(({ titleKey }) => titleKey === 'ROOMS.WIZARD.ENCODING.TITLE');

		expect(previewsFormat()).toBeTrue();

		fixture.nativeElement.querySelectorAll('ov-layout-picker .layout-radio')[3].click();
		await fixture.whenStable();
		expect(previewsFormat()).toBeFalse();
	});
});

describe('RecordingConfigComponent (trigger cards)', () => {
	let fixture: ComponentFixture<RecordingConfigComponent>;
	let wizard: RoomWizardStateService;

	const TRIGGERS = [
		'manual',
		MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS,
		MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS,
		MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS
	];

	beforeEach(async () => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{ provide: AuthService, useValue: { getUserId: async () => 'admin' } },
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
		wizard = TestBed.inject(RoomWizardStateService);
		wizard.initializeWizard(false);
		fixture = TestBed.createComponent(RecordingConfigComponent);
		await fixture.whenStable();
	});

	const card = (trigger: string) =>
		fixture.nativeElement.querySelector(`#recording-trigger-${trigger}`) as HTMLElement;
	const selected = () => TRIGGERS.filter((trigger) => card(trigger).classList.contains('selected'));

	it('shows every trigger as a card with its title and description, all at once', () => {
		expect(TRIGGERS.map((trigger) => card(trigger) !== null)).toEqual([true, true, true, true]);
		expect(card('manual').querySelector('.trigger-title')!.textContent).toBe(
			'ROOMS.WIZARD.RECORDING_TRIGGER.MANUAL_TITLE'
		);
		expect(
			card(MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS).querySelector('.trigger-description')!.textContent
		).toBe('ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_MODE_MODERATOR_DESC');
		expect(fixture.nativeElement.querySelector('mat-select')).toBeNull();
	});

	it('marks the manual trigger as selected for a new room', () => {
		expect(selected()).toEqual(['manual']);
	});

	it('marks only the chosen card and saves its trigger in the room options', async () => {
		card(MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS).click();
		await fixture.whenStable();

		expect(selected()).toEqual([MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS]);
		expect(wizard.roomOptions().config?.recording?.autoStart).toBe(MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS);

		card('manual').click();
		await fixture.whenStable();

		expect(selected()).toEqual(['manual']);
		expect(wizard.roomOptions().config?.recording?.autoStart).toBeNull();
	});

	it('marks the trigger of an edited room as selected', async () => {
		wizard.initializeWizard(true, {
			roomName: 'Existing room',
			config: { recording: { enabled: true, autoStart: MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS } }
		});
		fixture = TestBed.createComponent(RecordingConfigComponent);
		await fixture.whenStable();

		expect(selected()).toEqual([MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS]);
	});

	it('lists what gets configured while recording is not allowed, and the choices once it is', async () => {
		const preview = () => fixture.nativeElement.querySelector('#recording-off-preview');

		fixture.componentInstance.recordingForm.controls.recordingEnabled.setValue(false);
		await fixture.whenStable();

		expect(preview()).not.toBeNull();
		expect(preview().querySelectorAll('.off-preview-item').length).toBe(4);
		expect(fixture.nativeElement.querySelector('#recording-trigger-section')).toBeNull();

		fixture.componentInstance.recordingForm.controls.recordingEnabled.setValue(true);
		await fixture.whenStable();

		expect(preview()).toBeNull();
		expect(fixture.nativeElement.querySelector('#recording-trigger-section')).not.toBeNull();
	});
});
