import { provideZonelessChangeDetection } from '@angular/core';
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
});
