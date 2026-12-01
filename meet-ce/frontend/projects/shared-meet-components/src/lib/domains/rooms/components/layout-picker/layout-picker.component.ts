import { Component, computed, inject, input } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MeetRecordingLayout } from '@openvidu-meet/typings';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { ThemeService } from '../../../../shared/services/theme.service';
import { DEFAULT_LAYOUT_OPTIONS, LayoutOption } from '../../models/layout-option.model';

/** The layouts a composed stream can take, as tiles bound to one form control. */
@Component({
	selector: 'ov-layout-picker',
	imports: [ReactiveFormsModule, TranslatePipe],
	templateUrl: './layout-picker.component.html',
	styleUrl: './layout-picker.component.scss'
})
export class LayoutPickerComponent {
	readonly control = input.required<FormControl<MeetRecordingLayout>>();

	private readonly theme = inject(ThemeService).currentTheme;

	readonly options = input<LayoutOption[]>(DEFAULT_LAYOUT_OPTIONS);

	readonly tiles = computed(() =>
		this.options().map((option) => ({ ...option, imageUrl: option.image[this.theme()] }))
	);
}
