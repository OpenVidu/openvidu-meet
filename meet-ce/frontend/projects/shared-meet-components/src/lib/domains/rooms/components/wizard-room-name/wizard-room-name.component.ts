import { Component, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { DEFAULT_ROOM_NAME, MAX_ROOM_NAME_LENGTH, RoomWizardStateService } from '../../services/wizard-state.service';

/** The room name of the wizard header: an inline field while creating, plain text while editing. */
@Component({
	selector: 'ov-wizard-room-name',
	imports: [MatIconModule, TranslatePipe],
	templateUrl: './wizard-room-name.component.html',
	styleUrl: './wizard-room-name.component.scss'
})
export class WizardRoomNameComponent {
	private readonly wizardService = inject(RoomWizardStateService);

	protected readonly editMode = this.wizardService.editMode;
	protected readonly maxLength = MAX_ROOM_NAME_LENGTH;
	private readonly control = this.wizardService.roomSettingsForm.controls.roomName;

	/** What is typed, until it is kept; the field shows the kept name otherwise. */
	private readonly typed = signal<string | null>(null);
	protected readonly name = computed(() => this.wizardService.roomOptions().roomName ?? '');
	protected readonly shown = computed(() => this.typed() ?? this.name());

	protected type(value: string): void {
		this.typed.set(value);
	}

	/**
	 * Keeps what is typed, or the default name when it is empty. The field is written here too: the
	 * binding sees no change when the kept name equals the one rendered before the typing.
	 */
	protected keep(input: HTMLInputElement): void {
		const typed = this.typed()?.trim();

		if (typed === undefined) return;

		this.control.setValue(typed || DEFAULT_ROOM_NAME);
		this.typed.set(null);
		input.value = this.name();
	}

	protected revert(input: HTMLInputElement): void {
		this.typed.set(null);
		input.value = this.name();
	}
}
