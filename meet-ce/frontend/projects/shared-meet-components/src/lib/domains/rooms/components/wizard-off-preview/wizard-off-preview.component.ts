import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { RoomsMaterialSymbol } from '../../icons/rooms-material-symbols';

export interface WizardOffPreviewItem {
	icon: RoomsMaterialSymbol;
	titleKey: string;
	descriptionKey: string;
}

/** What a switched-off wizard step would let the user choose, as a short list under its master switch. */
@Component({
	selector: 'ov-wizard-off-preview',
	imports: [MatIconModule, TranslatePipe],
	templateUrl: './wizard-off-preview.component.html',
	styleUrl: './wizard-off-preview.component.scss'
})
export class WizardOffPreviewComponent {
	readonly items = input.required<WizardOffPreviewItem[]>();
}
