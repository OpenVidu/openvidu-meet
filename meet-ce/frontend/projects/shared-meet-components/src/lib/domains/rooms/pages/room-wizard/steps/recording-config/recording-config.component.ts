import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '../../../../../../shared/pipes/translate.pipe';
import { E2eeExclusionWarningComponent } from '../../../../components/e2ee-exclusion-warning/e2ee-exclusion-warning.component';
import {
	WizardOffPreviewComponent,
	WizardOffPreviewItem
} from '../../../../components/wizard-off-preview/wizard-off-preview.component';
import { LayoutPickerComponent } from '../../../../components/layout-picker/layout-picker.component';
import { WizardEncodingComponent } from '../../../../components/wizard-encoding/wizard-encoding.component';
import { isLayoutEncoded } from '../../../../models/layout-option.model';
import {
	RECORDING_TRIGGER_OPTIONS,
	RecordingFormGroup,
	RecordingFormValue
} from '../../../../models/wizard-forms.model';
import { WizardStepId } from '../../../../models/wizard.model';
import { RoomWizardStateService } from '../../../../services/wizard-state.service';

@Component({
	selector: 'ov-recording-config',
	imports: [
		ReactiveFormsModule,
		MatIconModule,
		MatSlideToggleModule,
		E2eeExclusionWarningComponent,
		LayoutPickerComponent,
		WizardEncodingComponent,
		WizardOffPreviewComponent,
		TranslatePipe
	],
	templateUrl: './recording-config.component.html',
	styleUrl: './recording-config.component.scss'
})
export class RecordingConfigComponent {
	private wizardService = inject(RoomWizardStateService);

	readonly layoutOptions = this.wizardService.layoutOptions;

	recordingForm: RecordingFormGroup;

	/** Set when the selected trigger can never fire at the room's configured participant limit. */
	autoStartWarningMessage = this.wizardService.recordingAutoStartWarningMessage;

	readonly triggerOptions = RECORDING_TRIGGER_OPTIONS;

	private readonly allOffPreview: WizardOffPreviewItem[] = [
		{
			icon: 'play_circle',
			titleKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.TITLE',
			descriptionKey: 'ROOMS.WIZARD.RECORDING_TRIGGER.DESCRIPTION'
		},
		{
			icon: 'dashboard',
			titleKey: 'ROOMS.WIZARD.RECORDING_LAYOUT.TITLE',
			descriptionKey: 'ROOMS.WIZARD.RECORDING_LAYOUT.DESCRIPTION'
		},
		{
			icon: 'high_quality',
			titleKey: 'ROOMS.WIZARD.ENCODING.TITLE',
			descriptionKey: 'ROOMS.WIZARD.ENCODING.RECORDING_DESC'
		},
		{
			icon: 'share',
			titleKey: 'ROOMS.WIZARD.RECORDING.SHARING',
			descriptionKey: 'ROOMS.WIZARD.RECORDING.SHARING_DESC'
		}
	];

	constructor() {
		const recordingStep = this.wizardService.getStepById(WizardStepId.RECORDING);

		if (!recordingStep) {
			throw new Error('recording step not found in wizard state');
		}

		this.recordingForm = recordingStep.formGroup;

		this.recordingForm.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
			this.saveFormData(this.recordingForm.getRawValue());
		});
	}

	private saveFormData(formValue: RecordingFormValue) {
		this.wizardService.updateStepData({
			config: {
				recording: {
					enabled: formValue.recordingEnabled,
					// null, not undefined, so the wizard's deep-merge stores "manual" instead of keeping the last preset
					autoStart: formValue.trigger === 'manual' ? null : formValue.trigger,
					layout: formValue.layout,
					encoding: formValue.encoding
				}
			},
			access: {
				anonymous: {
					recording: {
						enabled: formValue.anonymousRecordingEnabled
					}
				}
			}
		});
	}

	onRecordingToggleChange(event: MatSlideToggleChange): void {
		this.wizardService.setFeatureEnabled('recording', event.checked);
	}

	get isRecordingEnabled(): boolean {
		return this.recordingForm.controls.recordingEnabled.value;
	}

	/** What the step offers once recording is allowed, listed while it is not. */
	get offPreview(): WizardOffPreviewItem[] {
		return this.isLayoutEncoded
			? this.allOffPreview
			: this.allOffPreview.filter(({ titleKey }) => titleKey !== 'ROOMS.WIZARD.ENCODING.TITLE');
	}

	get isLayoutEncoded(): boolean {
		return isLayoutEncoded(this.layoutOptions, this.recordingForm.controls.layout.value);
	}

	get isE2EEEnabled(): boolean {
		return this.wizardService.isE2EEEnabled();
	}
}
