import { afterRenderEffect, Component, ElementRef, input, viewChildren } from '@angular/core';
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

	private readonly captionTextContainers = viewChildren<ElementRef<HTMLElement>>('captionTextContainer');

	constructor() {
		afterRenderEffect(() => {
			this.captions();

			for (const { nativeElement } of this.captionTextContainers()) {
				nativeElement.scrollTop = nativeElement.scrollHeight;
			}
		});
	}
}
