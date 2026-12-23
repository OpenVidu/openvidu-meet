import { Component, inject, output } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { RoomWizardStateService } from '../../services';

@Component({
	selector: 'ov-room-basic-creation',
	imports: [
		ReactiveFormsModule,
		MatButtonModule,
		MatIconModule,
		MatInputModule,
		MatFormFieldModule,
		MatTooltipModule,
		TranslatePipe
	],
	templateUrl: './room-basic-creation.component.html',
	styleUrl: './room-basic-creation.component.scss'
})
export class RoomBasicCreationComponent {
	private readonly wizardService = inject(RoomWizardStateService);

	readonly createRoom = output<string | undefined>();
	readonly openAdvancedMode = output<void>();

	readonly roomSettingsForm = this.wizardService.roomSettingsForm;

	onCreateRoom() {
		if (this.roomSettingsForm.valid) {
			const formValue = this.roomSettingsForm.value;
			this.createRoom.emit(formValue.roomName || undefined);
		}
	}

	onOpenAdvancedMode() {
		this.openAdvancedMode.emit();
	}

	get isFormValid(): boolean {
		return this.roomSettingsForm.valid && !this.roomSettingsForm.pending;
	}
}
