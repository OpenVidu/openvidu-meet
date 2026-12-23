import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, inject, input, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { map } from 'rxjs/operators';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import type { WizardNavigationConfig, WizardNavigationEvent } from '../../models';

@Component({
    selector: 'ov-wizard-nav',
    imports: [MatButton, MatIcon, MatTooltip, TranslatePipe],
    templateUrl: './wizard-nav.component.html',
    styleUrl: './wizard-nav.component.scss'
})
export class WizardNavComponent {
	/** On phones Previous is an icon, so its label goes in a tooltip. */
	readonly iconOnly = toSignal(
		inject(BreakpointObserver)
			.observe('(max-width: 767.98px)')
			.pipe(map(({ matches }) => matches)),
		{ requireSync: true }
	);

	/**
	 * Navigation configuration with default values
	 */
	config = input<WizardNavigationConfig>({
		showPrevious: false,
		showNext: true,
		showFinish: false,
		showSkipAndFinish: false,
		disableFinish: false,
		nextLabel: 'Next',
		previousLabel: 'Previous',
		finishLabel: 'Finish'
	});

	/**
	 * Current step identifier for context
	 */
	currentStepId = input<number | undefined>(undefined);

	/**
	 * Id of the element that tells why Save and Finish and Finish are disabled
	 */
	disabledReasonId = input<string | null>(null);

	/**
	 * Event emitters for navigation actions
	 */
	previous = output<WizardNavigationEvent>();
	next = output<WizardNavigationEvent>();
	finish = output<WizardNavigationEvent>();

	/**
	 * Generic navigation event for centralized handling
	 */
	navigate = output<WizardNavigationEvent>();

	onPrevious() {
		if (!this.config().showPrevious) return;

		const event: WizardNavigationEvent = {
			action: 'previous',
			currentStepIndex: this.currentStepId()
		};
		this.previous.emit(event);
		this.navigate.emit(event);
	}

	onNext() {
		if (!this.config().showNext) return;

		const event: WizardNavigationEvent = {
			action: 'next',
			currentStepIndex: this.currentStepId()
		};
		this.next.emit(event);
		this.navigate.emit(event);
	}

	onFinish() {
		if (!this.config().showFinish) return;

		const event: WizardNavigationEvent = {
			action: 'finish',
			currentStepIndex: this.currentStepId()
		};
		this.finish.emit(event);
		this.navigate.emit(event);
	}

	skipAndFinish() {
		if (!this.config().showSkipAndFinish) return;

		const event: WizardNavigationEvent = {
			action: 'finish',
			currentStepIndex: this.currentStepId()
		};
		this.finish.emit(event);
		this.navigate.emit(event);
	}
}
