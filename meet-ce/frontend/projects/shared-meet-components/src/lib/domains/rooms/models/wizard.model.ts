import { FormGroup } from '@angular/forms';

/**
 * Enumeration of wizard step identifiers
 */
/**
 * The features that end-to-end encryption excludes: enabling it turns them off. Recording and live
 * broadcast also turn it off when enabled; live captions and saving the chat cannot be enabled while it is on.
 */
export type E2EEExclusiveFeature = 'recording' | 'broadcast' | 'captions' | 'chatPersist';

export const E2EE_EXCLUSIVE_FEATURES: E2EEExclusiveFeature[] = ['recording', 'broadcast', 'captions', 'chatPersist'];

export enum WizardStepId {
	MEETING = 'meeting',
	RECORDING = 'recording',
	BROADCAST = 'broadcast',
	ROOM_ACCESS = 'roomAccess'
}

/**
 * Configuration interface for individual wizard steps
 */
export interface WizardStep<TStepId extends WizardStepId = WizardStepId, TFormGroup extends FormGroup = FormGroup> {
	id: TStepId;
	label: string;
	isCompleted: boolean;
	formGroup: TFormGroup;
}

/** What the step overview shows under a step: a summary of its settings, or the reason of its warning. */
export interface WizardStepSummary {
	text: string;
	warning: boolean;
}

/** Why a step has a warning, from the one that takes precedence: it is also the key of its text under `ROOMS.WIZARD.REASON`. */
export const WIZARD_WARNINGS = ['TRIGGER_UNREACHABLE', 'ADD_DESTINATION', 'INVALID_FIELDS'] as const;

export type WizardWarning = (typeof WIZARD_WARNINGS)[number];

/** The first warning that blocks Save and Finish, worded for the action bar, and the step that resolves it. */
export interface WizardBlockingReason {
	warning: WizardWarning;
	stepId: WizardStepId;
	message: string;
	action: string;
	hint: string;
}

/**
 * Configuration interface for wizard navigation controls
 */
export interface WizardNavigationConfig {
	// Button visibility flags
	showNext: boolean;
	showPrevious: boolean;
	showFinish: boolean;
	showSkipAndFinish: boolean; // Save and Finish: finishes from any step but the last
	disableFinish?: boolean;

	// Button labels
	nextLabel?: string;
	previousLabel?: string;
	finishLabel?: string;
	skipAndFinishLabel?: string;
}

/**
 * Event interface for wizard navigation actions
 */
export interface WizardNavigationEvent {
	action: 'next' | 'previous' | 'finish';
	currentStepIndex?: number;
}
