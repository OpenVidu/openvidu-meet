import { BreakpointObserver } from '@angular/cdk/layout';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input, output, TemplateRef, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatBottomSheet, MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { map } from 'rxjs/operators';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { WizardStep, WizardStepId, WizardStepSummary } from '../../models';

const WIDE = '(min-width: 1200px)';

@Component({
	selector: 'ov-step-indicator',
	imports: [MatButtonModule, MatIconModule, NgTemplateOutlet, TranslatePipe],
	templateUrl: './step-indicator.component.html',
	styleUrl: './step-indicator.component.scss'
})
export class StepIndicatorComponent {
	steps = input.required<WizardStep[]>();
	currentStepIndex = input.required<number>();
	allowNavigation = input<boolean>(true);
	/** Under each step, its summary or the reason of its warning. */
	summaries = input<Partial<Record<WizardStepId, WizardStepSummary>>>({});

	stepClick = output<{ index: number; step: WizardStep }>();

	private readonly bottomSheet = inject(MatBottomSheet);
	private readonly sheetTemplate = viewChild.required<TemplateRef<unknown>>('stepsSheet');
	private sheet?: MatBottomSheetRef<unknown>;

	private readonly breakpointObserver = inject(BreakpointObserver);
	/** A vertical list from 1200 px, a progress header that opens the steps sheet below. */
	wide = toSignal(this.breakpointObserver.observe(WIDE).pipe(map(({ matches }) => matches)), { requireSync: true });

	hasWarning = computed(() => Object.values(this.summaries()).some((summary) => summary?.warning));

	currentStep = computed(() => this.steps()[this.currentStepIndex()]);

	private readonly closeSheetOnWiderScreen = effect(() => {
		if (this.wide()) this.sheet?.dismiss();
	});

	/** A step shows its number until the user has been through it, then the edit icon. */
	showsEditIcon(step: WizardStep, index: number): boolean {
		return step.isCompleted && index !== this.currentStepIndex();
	}

	onStepClick(index: number) {
		this.sheet?.dismiss();

		if (!this.allowNavigation()) return;

		const step = this.steps()[index];

		if (step) this.stepClick.emit({ index, step });
	}

	openSheet() {
		this.sheet = this.bottomSheet.open(this.sheetTemplate(), { panelClass: 'ov-wizard-steps-sheet' });
	}

	closeSheet() {
		this.sheet?.dismiss();
	}
}
