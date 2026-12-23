import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslations } from '../../../../shared/models/translation-bundle.model';
import { LanguageService } from '../../../../shared/services/i18n/language.service';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { MeetStorageService } from '../../../../shared/services/storage.service';
import { ROOMS_TRANSLATIONS } from '../../lang/rooms-translations';
import { RoomWizardStateService } from '../../services/wizard-state.service';
import { WizardRoomNameComponent } from './wizard-room-name.component';

/** The room name of the wizard header: kept on Enter or blur, reverted on Escape, "Room" when emptied. */
describe('WizardRoomNameComponent', () => {
	let fixture: ComponentFixture<WizardRoomNameComponent>;
	let wizard: RoomWizardStateService;

	const render = async (editMode = false, existing?: { roomName: string }) => {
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
		wizard = TestBed.inject(RoomWizardStateService);
		wizard.initializeWizard(editMode, existing);
		fixture = TestBed.createComponent(WizardRoomNameComponent);
		await fixture.whenStable();
	};

	const input = () => fixture.nativeElement.querySelector('input') as HTMLInputElement;

	const type = async (value: string) => {
		input().value = value;
		input().dispatchEvent(new Event('input'));
		await fixture.whenStable();
	};

	const press = async (key: string) => {
		input().dispatchEvent(new KeyboardEvent('keydown', { key }));
		await fixture.whenStable();
	};

	describe('while creating', () => {
		beforeEach(() => render());

		it('is a field named "Room name" holding the proposed name', () => {
			expect(input().value).toBe('Room');
			expect(input().getAttribute('aria-label')).toBe('Room name');
		});

		it('keeps what is typed on Enter', async () => {
			await type('Product Team');
			expect(wizard.roomOptions().roomName).toBe('Room');

			await press('Enter');

			expect(wizard.roomOptions().roomName).toBe('Product Team');
		});

		it('keeps what is typed on blur', async () => {
			await type('Product Team');

			input().dispatchEvent(new Event('blur'));

			expect(wizard.roomOptions().roomName).toBe('Product Team');
		});

		it('goes back to the kept name on Escape', async () => {
			await type('Product Team');

			await press('Escape');

			expect(input().value).toBe('Room');
			expect(wizard.roomOptions().roomName).toBe('Room');
		});

		it('falls back to "Room" when emptied', async () => {
			await type('Product Team');
			await press('Enter');
			await type('   ');

			await press('Enter');
			await fixture.whenStable();

			expect(wizard.roomOptions().roomName).toBe('Room');
			expect(input().value).toBe('Room');
		});

		it('shows the kept name when Enter or Escape comes before the typing is rendered', async () => {
			input().value = '';
			input().dispatchEvent(new Event('input'));
			await press('Enter');

			expect(input().value).toBe('Room');

			input().value = 'Discarded';
			input().dispatchEvent(new Event('input'));
			await press('Escape');

			expect(input().value).toBe('Room');
		});

		it('does not take more than 50 characters', () => {
			expect(input().maxLength).toBe(50);
		});
	});

	it('shows the name of an edited room as text, which cannot be changed', async () => {
		await render(true, { roomName: 'Existing room' });

		expect(input()).toBeNull();
		expect(fixture.nativeElement.textContent).toContain('Existing room');
	});
});
