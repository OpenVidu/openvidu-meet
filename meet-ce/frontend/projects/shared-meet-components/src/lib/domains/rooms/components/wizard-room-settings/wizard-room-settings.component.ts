import { A11yModule } from '@angular/cdk/a11y';
import { BreakpointObserver } from '@angular/cdk/layout';
import { ConnectedPosition, Overlay, OverlayModule } from '@angular/cdk/overlay';
import { formatDate, NgTemplateOutlet } from '@angular/common';
import { Component, computed, ElementRef, inject, LOCALE_ID, signal, TemplateRef, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { MatBottomSheet, MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { MatButtonModule } from '@angular/material/button';
import { MatNativeDateModule } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MeetRoomDeletionPolicyWithMeeting, MeetRoomDeletionPolicyWithRecordings } from '@openvidu-meet/typings';
import { map } from 'rxjs/operators';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { RoomSettingsFormValue } from '../../models/wizard-forms.model';
import { RoomWizardStateService } from '../../services/wizard-state.service';

/**
 * The "Room settings" of the wizard header: a chip with the room's auto-deletion that opens a panel to set it,
 * a popover beside the chip or a bottom sheet on phones. While editing the chip only shows it.
 */
@Component({
	selector: 'ov-wizard-room-settings',
	imports: [
		A11yModule,
		OverlayModule,
		NgTemplateOutlet,
		ReactiveFormsModule,
		MatButtonModule,
		MatDatepickerModule,
		MatFormFieldModule,
		MatIconModule,
		MatInputModule,
		MatNativeDateModule,
		TranslatePipe
	],
	templateUrl: './wizard-room-settings.component.html',
	styleUrl: './wizard-room-settings.component.scss'
})
export class WizardRoomSettingsComponent {
	private readonly wizardService = inject(RoomWizardStateService);
	private readonly translateService = inject(TranslateService);
	private readonly bottomSheet = inject(MatBottomSheet);
	private readonly locale = inject(LOCALE_ID);

	protected readonly form = this.wizardService.roomSettingsForm;
	protected readonly editMode = this.wizardService.editMode;
	protected readonly scrollStrategy = inject(Overlay).scrollStrategies.close();
	protected readonly positions: ConnectedPosition[] = [
		{ originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 8 },
		{ originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -8 }
	];
	protected readonly meetingPolicies = [
		{ value: MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS, key: 'WAIT' },
		{ value: MeetRoomDeletionPolicyWithMeeting.FORCE, key: 'END' }
	];
	protected readonly recordingPolicies = [
		{ value: MeetRoomDeletionPolicyWithRecordings.CLOSE, key: 'KEEP' },
		{ value: MeetRoomDeletionPolicyWithRecordings.FORCE, key: 'DELETE' }
	];

	private readonly phone = toSignal(
		inject(BreakpointObserver)
			.observe('(max-width: 767.98px)')
			.pipe(map(({ matches }) => matches)),
		{ requireSync: true }
	);
	protected readonly expanded = signal(false);
	protected readonly popoverOpen = computed(() => this.expanded() && !this.phone());

	private readonly chip = viewChild<ElementRef<HTMLButtonElement>>('chip');
	private readonly panel = viewChild.required<TemplateRef<unknown>>('panel');
	private sheet?: MatBottomSheetRef;
	private opened?: RoomSettingsFormValue;

	protected readonly chipText = computed(() => {
		this.translateService.translationsLoaded();

		const deletionAt = this.wizardService.roomOptions().autoDeletionDate;

		return deletionAt
			? this.translateService.translate('ROOMS.WIZARD.SETTINGS.DELETES_ON', {
					date: formatDate(deletionAt, 'mediumDate', this.locale),
					time: formatDate(deletionAt, 'HH:mm', this.locale)
				})
			: this.translateService.translate('ROOMS.WIZARD.SETTINGS.NEVER_DELETED');
	});

	protected readonly scheduled = computed(() => !!this.wizardService.roomOptions().autoDeletionDate);

	protected get minDate(): Date {
		const date = new Date();
		date.setHours(date.getHours() + 1, 0, 0, 0);

		return date;
	}

	protected get hasDate(): boolean {
		return !!this.form.controls.autoDeletionDate.value;
	}

	protected get time(): string {
		const { autoDeletionHour, autoDeletionMinute } = this.form.getRawValue();

		return `${String(autoDeletionHour).padStart(2, '0')}:${String(autoDeletionMinute).padStart(2, '0')}`;
	}

	protected setTime(value: string): void {
		const [autoDeletionHour, autoDeletionMinute] = value.split(':').map(Number);

		if (Number.isNaN(autoDeletionHour) || Number.isNaN(autoDeletionMinute)) return;

		this.form.patchValue({ autoDeletionHour, autoDeletionMinute });
	}

	protected neverDelete(): void {
		this.form.patchValue({ autoDeletionDate: undefined, autoDeletionHour: 23, autoDeletionMinute: 59 });
		this.closePanel();
	}

	protected openPanel(): void {
		if (this.expanded()) return;

		this.opened = this.form.getRawValue();
		this.expanded.set(true);

		if (this.phone()) {
			this.sheet = this.bottomSheet.open(this.panel(), { panelClass: 'ov-wizard-settings-sheet' });
			this.sheet.afterDismissed().subscribe(() => {
				this.sheet = undefined;
				this.panelClosed();
			});
		}
	}

	protected closePanel(): void {
		if (this.sheet) {
			this.sheet.dismiss();
		} else if (this.expanded()) {
			this.panelClosed();
		}
	}

	/** The wizard never keeps a date it cannot create the room with: closing the panel on one drops what was changed. */
	private panelClosed(): void {
		this.expanded.set(false);

		if (this.form.invalid) this.form.reset(this.opened);

		this.chip()?.nativeElement.focus();
	}
}
