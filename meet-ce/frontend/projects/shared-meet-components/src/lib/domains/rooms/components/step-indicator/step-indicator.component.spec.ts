import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormGroup } from '@angular/forms';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { provideTranslations } from '../../../../shared/models/translation-bundle.model';
import { LanguageService } from '../../../../shared/services/i18n/language.service';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { MeetStorageService } from '../../../../shared/services/storage.service';
import { ROOMS_TRANSLATIONS } from '../../lang/rooms-translations';
import { WizardStep, WizardStepId, WizardStepSummary } from '../../models';
import { StepIndicatorComponent } from './step-indicator.component';

const WIDE = '(min-width: 1200px)';

const STEPS: [WizardStepId, string][] = [
	[WizardStepId.MEETING, 'Meeting'],
	[WizardStepId.RECORDING, 'Recording'],
	[WizardStepId.BROADCAST, 'Live broadcast'],
	[WizardStepId.ROOM_ACCESS, 'Room Access']
];

/**
 * The step overview: the steps as buttons with their summary or the reason of their warning, a vertical
 * list on wide screens and, below 1200 px, a progress header that opens a sheet.
 */
describe('StepIndicatorComponent', () => {
	let fixture: ComponentFixture<StepIndicatorComponent>;
	let breakpoints: BehaviorSubject<BreakpointState>;
	let openSheetSpy: jasmine.Spy<MatBottomSheet['open']>;

	const stepsOf = (completed: number): WizardStep[] =>
		STEPS.map(([id, label], index) => ({
			id,
			label,
			isCompleted: index < completed,
			formGroup: new FormGroup({})
		}));

	const summaries: Partial<Record<WizardStepId, WizardStepSummary>> = {
		[WizardStepId.ROOM_ACCESS]: { text: 'Moderator link', warning: false },
		[WizardStepId.MEETING]: { text: 'Trigger unreachable', warning: true },
		[WizardStepId.RECORDING]: { text: 'On · Manually · Grid Layout', warning: false }
	};

	const setScreen = (screen: 'wide' | 'narrow') => {
		const wide = screen === 'wide';

		breakpoints.next({ matches: wide, breakpoints: { [WIDE]: wide } });
	};

	const render = async (screen: 'wide' | 'narrow', currentStepIndex = 2, stepSummaries = summaries) => {
		breakpoints = new BehaviorSubject<BreakpointState>({ matches: false, breakpoints: {} });
		setScreen(screen);
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				TranslateService,
				LanguageService,
				{ provide: MeetStorageService, useValue: { getLang: () => undefined, setLang: () => {} } },
				{ provide: BreakpointObserver, useValue: { observe: () => breakpoints, isMatched: () => false } },
				provideTranslations(ROOMS_TRANSLATIONS)
			]
		});
		openSheetSpy = spyOn(TestBed.inject(MatBottomSheet), 'open').and.callThrough();
		fixture = TestBed.createComponent(StepIndicatorComponent);
		fixture.componentRef.setInput('steps', stepsOf(2));
		fixture.componentRef.setInput('currentStepIndex', currentStepIndex);
		fixture.componentRef.setInput('summaries', stepSummaries);
		await fixture.whenStable();
	};

	const root = (): HTMLElement => fixture.nativeElement;
	const step = (id: WizardStepId) => root().querySelector<HTMLButtonElement>(`#wizard-step-${id}`)!;
	const sheet = () => document.querySelector<HTMLElement>('.ov-wizard-steps-sheet');
	const inSheet = <T extends HTMLElement>(selector: string) => sheet()!.querySelector<T>(selector)!;

	/** Resolves once the sheet opened last has finished closing. */
	const sheetDismissed = () => firstValueFrom(openSheetSpy.calls.mostRecent().returnValue.afterDismissed());

	afterEach(() => TestBed.inject(MatBottomSheet).dismiss());

	describe('on a wide screen', () => {
		beforeEach(() => render('wide'));

		it('lists the four steps as buttons with their label and summary', () => {
			const buttons = root().querySelectorAll<HTMLButtonElement>('nav button.step-item');

			expect(Array.from(buttons, (button) => button.id)).toEqual(STEPS.map(([id]) => `wizard-step-${id}`));
			expect(step(WizardStepId.ROOM_ACCESS).querySelector('.step-label')!.textContent).toBe('Room Access');
			expect(step(WizardStepId.ROOM_ACCESS).querySelector('.step-summary')!.textContent).toBe('Moderator link');
			expect(step(WizardStepId.RECORDING).querySelector('.step-summary')!.textContent).toBe(
				'On · Manually · Grid Layout'
			);
		});

		it('marks the current step with aria-current and no other', () => {
			const current = root().querySelectorAll('[aria-current="step"]');

			expect(current.length).toBe(1);
			expect(current[0]).toBe(step(WizardStepId.BROADCAST));
		});

		it('shows the edit icon on a step already visited, a number on the others and on the current one', () => {
			const dot = (id: WizardStepId) => step(id).querySelector('.step-dot')!;

			expect(dot(WizardStepId.RECORDING).querySelector('mat-icon')!.textContent).toBe('edit');
			expect(dot(WizardStepId.BROADCAST).querySelector('mat-icon')).toBeNull();
			expect(dot(WizardStepId.BROADCAST).textContent!.trim()).toBe('3');
			expect(dot(WizardStepId.ROOM_ACCESS).textContent!.trim()).toBe('4');
		});

		it('shows the warning icon and the reason in place of the summary of a step with a warning', () => {
			const meeting = step(WizardStepId.MEETING);

			expect(meeting.classList).toContain('warning');
			expect(meeting.querySelector('.step-dot mat-icon')!.textContent).toBe('warning');
			expect(meeting.querySelector('.step-summary')!.textContent).toBe('Trigger unreachable');
		});

		it('emits the step and its index when a step is chosen', () => {
			const clicks: { index: number; id: WizardStepId }[] = [];
			fixture.componentInstance.stepClick.subscribe(({ index, step: { id } }) => clicks.push({ index, id }));

			step(WizardStepId.BROADCAST).click();

			expect(clicks).toEqual([{ index: 2, id: WizardStepId.BROADCAST }]);
		});

		it('does not emit when navigation is not allowed', async () => {
			fixture.componentRef.setInput('allowNavigation', false);
			await fixture.whenStable();
			let emitted = false;
			fixture.componentInstance.stepClick.subscribe(() => (emitted = true));

			step(WizardStepId.BROADCAST).click();

			expect(emitted).toBeFalse();
		});

		it('has no progress header', () => {
			expect(root().querySelector('.steps-header')).toBeNull();
		});
	});

	describe('below 1200 px', () => {
		beforeEach(() => render('narrow'));

		it('shows the step number, its name and a progress bar instead of the list', () => {
			const header = root().querySelector<HTMLElement>('#wizard-steps-header')!;

			expect(header.querySelector('.steps-progress')!.textContent).toBe('Step 3 of 4');
			expect(header.querySelector('.steps-current')!.textContent).toBe('Live broadcast');
			expect(header.querySelectorAll('.steps-bar-segment.reached').length).toBe(3);
			expect(header.querySelectorAll('.steps-bar-segment').length).toBe(4);
			expect(root().querySelector('nav button.step-item')).toBeNull();
		});

		it('flags the "All steps" control while a step has a warning, so a blocked Finish has a visible cause', () => {
			const all = root().querySelector('#wizard-steps-header .steps-all')!;

			expect(all.classList).toContain('warning');
			expect(all.querySelector('.steps-warning-icon')!.textContent).toBe('warning');
		});

		it('colours the progress bar segment of each step with a warning', () => {
			const segments = [...root().querySelectorAll('#wizard-steps-header .steps-bar-segment')];

			expect(segments.map((segment) => segment.classList.contains('warning'))).toEqual([
				true,
				false,
				false,
				false
			]);
		});

		it('does not flag the "All steps" control when no step has a warning', async () => {
			TestBed.resetTestingModule();
			await render('narrow', 2, { [WizardStepId.MEETING]: { text: 'No limits', warning: false } });

			const all = root().querySelector('#wizard-steps-header .steps-all')!;

			expect(all.classList).not.toContain('warning');
			expect(all.querySelector('.steps-warning-icon')).toBeNull();
		});

		it('opens a sheet with the four steps and their summaries from the header', async () => {
			root().querySelector<HTMLButtonElement>('#wizard-steps-header')!.click();
			await fixture.whenStable();

			expect(sheet()).not.toBeNull();
			expect(sheet()!.querySelectorAll('button.step-item').length).toBe(4);
			expect(inSheet(`#wizard-step-${WizardStepId.MEETING} .step-summary`).textContent).toBe(
				'Trigger unreachable'
			);
		});

		it('emits the chosen step and closes the sheet', async () => {
			const clicks: WizardStepId[] = [];
			fixture.componentInstance.stepClick.subscribe(({ step: { id } }) => clicks.push(id));
			root().querySelector<HTMLButtonElement>('#wizard-steps-header')!.click();
			await fixture.whenStable();

			const dismissed = sheetDismissed();

			inSheet(`#wizard-step-${WizardStepId.BROADCAST}`).click();
			await dismissed;

			expect(clicks).toEqual([WizardStepId.BROADCAST]);
			expect(sheet()).toBeNull();
		});

		it('has no exit action: Back to simple mode and Cancel belong to the wizard header', async () => {
			root().querySelector<HTMLButtonElement>('#wizard-steps-header')!.click();
			await fixture.whenStable();

			expect(sheet()!.querySelectorAll('.steps-sheet button:not(.step-item)').length).toBe(1);
			expect(inSheet('#wizard-steps-close-btn')).not.toBeNull();
		});
	});

	describe('when the screen grows while the sheet is open', () => {
		it('closes the sheet and shows the list', async () => {
			await render('narrow');
			root().querySelector<HTMLButtonElement>('#wizard-steps-header')!.click();
			await fixture.whenStable();

			const dismissed = sheetDismissed();

			setScreen('wide');
			await dismissed;

			expect(sheet()).toBeNull();
			await fixture.whenStable();
			expect(root().querySelectorAll('nav button.step-item').length).toBe(4);
		});
	});
});
