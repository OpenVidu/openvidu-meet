import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '../../../../../../shared/services/i18n/translate.service';
import { AuthService } from '../../../../../auth/services/auth.service';
import { RECORDING_LAYOUT_OPTIONS } from '../../../../models/layout-option.model';
import { RoomWizardStateService } from '../../../../services/wizard-state.service';
import { BroadcastConfigComponent } from './broadcast-config.component';

describe('BroadcastConfigComponent (layouts)', () => {
	let fixture: ComponentFixture<BroadcastConfigComponent>;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				{
					provide: RECORDING_LAYOUT_OPTIONS,
					useValue: [{ value: 'extra', titleKey: 'T', descriptionKey: 'D', image: { light: 'l', dark: 'd' } }]
				},
				{ provide: AuthService, useValue: { getUserId: async () => 'admin' } },
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
	});

	it('keeps the three default layouts when there are further recording layouts', async () => {
		TestBed.inject(RoomWizardStateService).initializeWizard(false);
		fixture = TestBed.createComponent(BroadcastConfigComponent);
		fixture.componentInstance.broadcastForm.controls.broadcastEnabled.setValue(true);
		await fixture.whenStable();

		const titles = Array.from<HTMLElement>(
			fixture.nativeElement.querySelectorAll('ov-layout-picker .layout-title')
		).map((title) => title.textContent!.trim());

		expect(titles).toEqual([
			'ROOMS.WIZARD.RECORDING_LAYOUT.GRID_TITLE',
			'ROOMS.WIZARD.RECORDING_LAYOUT.SPEAKER_TITLE',
			'ROOMS.WIZARD.RECORDING_LAYOUT.SINGLE_SPEAKER_TITLE'
		]);
	});

	it('lists what gets configured while live broadcast is not allowed, and the choices once it is', async () => {
		TestBed.inject(RoomWizardStateService).initializeWizard(false);
		fixture = TestBed.createComponent(BroadcastConfigComponent);
		await fixture.whenStable();

		const preview = () => fixture.nativeElement.querySelector('#broadcast-off-preview');

		expect(preview()).not.toBeNull();
		expect(preview().querySelectorAll('.off-preview-item').length).toBe(3);
		expect(fixture.nativeElement.querySelector('ov-layout-picker')).toBeNull();

		fixture.componentInstance.broadcastForm.controls.broadcastEnabled.setValue(true);
		await fixture.whenStable();

		expect(preview()).toBeNull();
		expect(fixture.nativeElement.querySelector('ov-layout-picker')).not.toBeNull();
	});
});
