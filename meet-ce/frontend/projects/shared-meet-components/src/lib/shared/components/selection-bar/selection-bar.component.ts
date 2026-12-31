import { Component, input, output } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '../../pipes/translate.pipe';

/**
 * The bar a list shows while rows are ticked: how many, a way to untick them all and the actions on them, which
 * the list projects as buttons.
 */
@Component({
	selector: 'ov-selection-bar',
	imports: [MatIcon, MatIconButton, MatTooltip, TranslatePipe],
	template: `
		<button
			mat-icon-button
			type="button"
			class="clear-selection-btn"
			(click)="clear.emit()"
			[attr.aria-label]="'SELECTION.CLEAR' | translate"
			[matTooltip]="'SELECTION.CLEAR' | translate"
		>
			<mat-icon>close</mat-icon>
		</button>
		<span class="selection-summary" role="status">{{ 'SELECTION.COUNT' | translate: { count: count() } }}</span>
		<ng-content />
	`,
	styleUrl: './selection-bar.component.scss'
})
export class SelectionBarComponent {
	readonly count = input.required<number>();
	readonly clear = output<void>();
}
