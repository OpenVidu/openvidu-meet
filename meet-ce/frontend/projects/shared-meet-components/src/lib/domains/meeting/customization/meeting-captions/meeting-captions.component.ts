import { afterRenderEffect, Component, ElementRef, input, viewChild } from '@angular/core';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { Caption } from '../../models/captions.model';

@Component({
	selector: 'ov-meeting-captions',
	imports: [TranslatePipe],
	templateUrl: './meeting-captions.component.html',
	styleUrl: './meeting-captions.component.scss'
})
export class MeetingCaptionsComponent {
	captions = input<Caption[]>([]);

	private readonly column = viewChild.required<ElementRef<HTMLElement>>('column');

	constructor() {
		afterRenderEffect(() => {
			this.captions();
			const column = this.column().nativeElement;
			const lines = column.firstElementChild as HTMLElement;
			column.classList.toggle('overflowing', lines.offsetHeight > column.clientHeight + 1);
		});
	}
}
