import { BreakpointObserver } from '@angular/cdk/layout';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { provideTranslations } from '../../../../shared/models/translation-bundle.model';
import { LanguageService } from '../../../../shared/services/i18n/language.service';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { MeetStorageService } from '../../../../shared/services/storage.service';
import { ROOMS_TRANSLATIONS } from '../../lang/rooms-translations';
import { RoomWizardStateService } from '../../services/wizard-state.service';
import { WizardRoomSettingsComponent } from './wizard-room-settings.component';

/** The "Room settings" chip of the wizard header and the panel that sets the auto-deletion of the room. */
describe('WizardRoomSettingsComponent', () => {
	let fixture: ComponentFixture<WizardRoomSettingsComponent>;
	let wizard: RoomWizardStateService;

	const render = async (editMode = false, phone = false, existing = {}) => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				RoomWizardStateService,
				TranslateService,
				LanguageService,
				{ provide: MeetStorageService, useValue: { getLang: () => undefined, setLang: () => {} } },
				{
					provide: BreakpointObserver,
					useValue: { observe: () => of({ matches: phone }), isMatched: () => phone }
				},
				provideTranslations(ROOMS_TRANSLATIONS)
			]
		});
		wizard = TestBed.inject(RoomWizardStateService);
		wizard.initializeWizard(editMode, existing);
		fixture = TestBed.createComponent(WizardRoomSettingsComponent);
		// The panel closes on scroll: keep it in the viewport so focusing a control never scrolls the runner page
		Object.assign(fixture.nativeElement.style, { position: 'fixed', top: '0', left: '0' });
		await fixture.whenStable();
	};

	const chip = () => fixture.nativeElement.querySelector('#wizard-settings-chip') as HTMLElement;
	const panel = () => document.querySelector('.settings-panel') as HTMLElement | null;
	const inPanel = <T extends HTMLElement>(selector: string) => panel()!.querySelector<T>(selector)!;

	const openPanel = async () => {
		chip().click();
		await fixture.whenStable();
	};

	const deleteIn = async (hours: number) => {
		const at = new Date(Date.now() + hours * 3_600_000);

		wizard.roomSettingsForm.patchValue({
			autoDeletionDate: at,
			autoDeletionHour: at.getHours(),
			autoDeletionMinute: at.getMinutes()
		});
		await fixture.whenStable();
	};

	const escape = async () => {
		document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await fixture.whenStable();
	};

	afterEach(() => {
		wizard.roomSettingsForm.reset();
		fixture.destroy();
	});

	describe('while creating', () => {
		beforeEach(() => render());

		it('reads "Auto-deletion: Never" until a date is set', () => {
			expect(chip().textContent).toContain('Auto-deletion: Never');
			expect(panel()).toBeNull();
		});

		it('reads the date and the time of the deletion once set', async () => {
			wizard.roomSettingsForm.patchValue({
				autoDeletionDate: new Date(2027, 0, 15),
				autoDeletionHour: 18,
				autoDeletionMinute: 0
			});
			await fixture.whenStable();

			expect(chip().textContent).toContain('Deletes Jan 15, 2027 · 18:00');
		});

		it('opens a panel that is a dialog, announced by the chip', async () => {
			await openPanel();

			expect(chip().getAttribute('aria-haspopup')).toBe('dialog');
			expect(chip().getAttribute('aria-expanded')).toBe('true');
			expect(panel()!.getAttribute('role')).toBe('dialog');
			expect(inPanel('#wizard-settings-title').textContent).toContain('Delete this room automatically');
		});

		it('offers the two policies only once there is a date', async () => {
			await openPanel();
			expect(panel()!.querySelectorAll('.policy-group').length).toBe(0);
			expect(inPanel<HTMLButtonElement>('#wizard-settings-never').disabled).toBeTrue();

			await deleteIn(48);

			expect(panel()!.querySelectorAll('.policy-group').length).toBe(2);
			expect(panel()!.textContent).toContain('Keep the recordings');
			expect(panel()!.textContent).toContain('Wait until it ends');
		});

		it('keeps the date and the policies on Done, and puts the focus back on the chip', async () => {
			await openPanel();
			await deleteIn(48);
			(inPanel('.policy-option:last-child input') as HTMLInputElement).click();
			await fixture.whenStable();

			inPanel('#wizard-settings-done').click();
			await fixture.whenStable();

			expect(panel()).toBeNull();
			expect(wizard.roomOptions().autoDeletionDate).toBeDefined();
			expect(chip().getAttribute('aria-expanded')).toBe('false');
			expect(document.activeElement).toBe(chip());
		});

		it('does not let Done close the panel on a date less than an hour ahead, and says why', async () => {
			await openPanel();
			await deleteIn(0.5);

			expect(inPanel<HTMLButtonElement>('#wizard-settings-done').disabled).toBeTrue();
			expect(inPanel('#wizard-settings-error').textContent).toContain('at least one hour');
		});

		it('drops a date less than an hour ahead when the panel is dismissed', async () => {
			await openPanel();
			await deleteIn(0.5);

			await escape();

			expect(panel()).toBeNull();
			expect(wizard.roomSettingsForm.valid).toBeTrue();
			expect(wizard.roomOptions().autoDeletionDate).toBeUndefined();
			expect(chip().textContent).toContain('Auto-deletion: Never');
		});

		it('clears the date with "Never delete"', async () => {
			await openPanel();
			await deleteIn(48);

			inPanel('#wizard-settings-never').click();
			await fixture.whenStable();

			expect(panel()).toBeNull();
			expect(wizard.roomOptions().autoDeletionDate).toBeUndefined();
			expect(wizard.roomOptions().autoDeletionPolicy).toBeUndefined();
		});
	});

	describe('on a phone', () => {
		beforeEach(() => render(false, true));

		it('opens the panel in a bottom sheet', async () => {
			await openPanel();

			expect(document.querySelector('.ov-wizard-settings-sheet .settings-panel')).not.toBeNull();
			expect(document.querySelector('.settings-popover')).toBeNull();
		});
	});

	it('shows the auto-deletion of an edited room and offers no panel', async () => {
		await render(true, false, { autoDeletionDate: new Date(2027, 0, 15, 18, 0).getTime() });

		expect(chip().tagName).toBe('SPAN');
		expect(chip().textContent).toContain('Deletes Jan 15, 2027 · 18:00');
	});
});
