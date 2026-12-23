import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { provideTranslations } from '../../../../shared/models/translation-bundle.model';
import { LanguageService } from '../../../../shared/services/i18n/language.service';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { MeetStorageService } from '../../../../shared/services/storage.service';
import { ROOMS_TRANSLATIONS } from '../../lang/rooms-translations';
import { WizardNavigationConfig } from '../../models';
import { WizardNavComponent } from './wizard-nav.component';

@Component({
	imports: [WizardNavComponent],
	template: `
		<ov-wizard-nav [config]="config" [disabledReasonId]="reasonId">
			<span id="reason">Live broadcast needs a destination.</span>
		</ov-wizard-nav>
	`
})
class HostComponent {
	config: WizardNavigationConfig = {
		showPrevious: true,
		showNext: false,
		showFinish: true,
		showSkipAndFinish: false,
		disableFinish: true,
		finishLabel: 'Finish'
	};
	reasonId: string | null = 'reason';
}

/** Navigation of the wizard: what the disabled finish actions point at while something blocks them. */
describe('WizardNavComponent (blocked finish actions)', () => {
	let fixture: ComponentFixture<HostComponent>;

	const render = async (config: Partial<WizardNavigationConfig>, reasonId: string | null) => {
		fixture = TestBed.createComponent(HostComponent);
		Object.assign(fixture.componentInstance.config, config);
		fixture.componentInstance.reasonId = reasonId;
		await fixture.whenStable();
	};

	const root = (): HTMLElement => fixture.nativeElement;
	const button = (id: string) => root().querySelector<HTMLButtonElement>(`#${id}`)!;

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				TranslateService,
				LanguageService,
				{ provide: MeetStorageService, useValue: { getLang: () => undefined, setLang: () => {} } },
				{ provide: BreakpointObserver, useValue: { observe: () => of({ matches: false }) } },
				provideTranslations(ROOMS_TRANSLATIONS)
			]
		});
	});

	it('shows what it is given between Previous and the actions', async () => {
		await render({}, 'reason');

		const spacer = root().querySelector('.spacer')!;

		expect(spacer.querySelector('#reason')!.textContent).toBe('Live broadcast needs a destination.');
	});

	it('points the disabled Finish at the reason', async () => {
		await render({}, 'reason');

		expect(button('wizard-finish-btn').disabled).toBeTrue();
		expect(button('wizard-finish-btn').getAttribute('aria-describedby')).toBe('reason');
	});

	it('points the disabled Save and Finish at the reason', async () => {
		await render({ showSkipAndFinish: true, showFinish: false, showNext: true }, 'reason');

		expect(button('wizard-quick-create-btn').disabled).toBeTrue();
		expect(button('wizard-quick-create-btn').getAttribute('aria-describedby')).toBe('reason');
		expect(button('wizard-next-btn').hasAttribute('aria-describedby')).toBeFalse();
	});

	it('points at nothing while no reason is given', async () => {
		await render({}, null);

		expect(button('wizard-finish-btn').hasAttribute('aria-describedby')).toBeFalse();
	});
});
