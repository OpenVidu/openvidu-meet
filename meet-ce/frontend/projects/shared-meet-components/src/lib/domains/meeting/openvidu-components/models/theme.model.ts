/**
 * Represents the possible theme modes for the meeting UI
 * @internal
 */
export enum MeetingThemeMode {
	Light = 'light',
	Dark = 'dark'
}

/**
 * Interface representing the complete set of theme variables for the meeting UI
 * @internal
 */
export interface MeetingThemeVariables {
	// === Core Background Colors ===
	'--ov-background-color'?: string;
	'--ov-surface-color'?: string;
	'--ov-surface-container-color'?: string;

	// === Action Colors ===
	'--ov-primary-action-color'?: string;
	'--ov-secondary-action-color'?: string;
	'--ov-accent-action-color'?: string;
	'--ov-text-on-accent-color'?: string;

	// === State Colors ===
	'--ov-error-color'?: string;
	'--ov-warn-color'?: string;
	'--ov-success-color'?: string;

	// === Text Colors ===
	'--ov-text-primary-color'?: string;
	'--ov-text-surface-color'?: string;
	'--ov-text-secondary-color'?: string;
	'--ov-text-disabled-color'?: string;

	// === Interactive States ===
	'--ov-hover-color'?: string;
	'--ov-disabled-background'?: string;
	'--ov-disabled-border-color'?: string;

	// === Input & Form Colors ===
	'--ov-border-color'?: string;

	// === Layout & Spacing ===
	'--ov-toolbar-buttons-radius'?: string;
	'--ov-leave-button-radius'?: string;
	'--ov-video-radius'?: string;
	'--ov-surface-radius'?: string;
	'--ov-input-radius'?: string;

	// === Special Colors ===
	'--ov-recording-color'?: string;
	'--ov-recording-start-color'?: string;
	'--ov-broadcast-color'?: string;
	'--ov-broadcast-accent-color'?: string;
	'--ov-selection-color'?: string;
	'--ov-selection-color-btn'?: string;
	'--ov-activity-status-color'?: string;

	// === Video/Media Specific ===
	'--ov-video-background'?: string;

	// Allow for custom variables
	[key: string]: string | undefined;
}

/**
 * Predefined theme configurations
 * @internal
 */
export const MEETING_LIGHT_THEME: MeetingThemeVariables = {
	'--ov-background-color': '#f5f5f5',
	'--ov-surface-color': '#ffffff',
	'--ov-surface-container-color': '#f8f9fa',
	'--ov-primary-action-color': '#d6d6d6ff',
	'--ov-secondary-action-color': '#d6d6d6ff',
	'--ov-accent-action-color': '#a9e3f0ff',
	'--ov-text-on-accent-color': '#0d1b1e',
	'--ov-error-color': '#dc3545',
	'--ov-warn-color': '#eea300',
	'--ov-success-color': '#28a745',
	'--ov-text-primary-color': '#4e4f50',
	'--ov-text-surface-color': '#212529',
	'--ov-text-secondary-color': '#6c757d',
	'--ov-text-disabled-color': '#adb5bd',
	'--ov-hover-color': '#f8f9fa',
	'--ov-disabled-background': '#f8f9fa',
	'--ov-disabled-border-color': '#dee2e6',
	'--ov-border-color': '#ced4da',
	'--ov-activity-status-color': '#c8cdd6',
	'--ov-video-background': '#000000',
	'--ov-recording-start-color': '#00758f',
	'--ov-broadcast-color': '#5c6bc0',
	'--ov-broadcast-accent-color': '#3949ab',

	'--ov-toolbar-buttons-radius': '50%',
	'--ov-leave-button-radius': '10px',
	'--ov-video-radius': '5px',
	'--ov-surface-radius': '5px'
};

/**
 * Predefined dark theme configuration
 * @internal
 */
export const MEETING_DARK_THEME: MeetingThemeVariables = {
	'--ov-background-color': '#1f2020',
	'--ov-surface-color': '#2d2d2d',
	'--ov-surface-container-color': '#3a3a3a',
	'--ov-primary-action-color': '#4a4e4e',
	'--ov-secondary-action-color': '#5c5c5cff',
	'--ov-accent-action-color': '#009ab9',
	'--ov-text-on-accent-color': '#0d1b1e',
	'--ov-error-color': '#dc3545',
	'--ov-warn-color': '#eea300',
	'--ov-success-color': '#69db7c',
	'--ov-text-primary-color': '#ffffff',
	'--ov-text-surface-color': '#f0f0f0',
	'--ov-text-secondary-color': '#b3b3b3',
	'--ov-text-disabled-color': '#666666',
	'--ov-hover-color': '#4a4a4a',
	'--ov-disabled-background': '#3a3a3a',
	'--ov-disabled-border-color': '#555555',
	'--ov-border-color': '#555555',
	'--ov-activity-status-color': '#c8cdd6',
	'--ov-video-background': '#000000',
	'--ov-recording-start-color': '#00758f',
	'--ov-broadcast-color': '#5c6bc0',
	'--ov-broadcast-accent-color': '#9fa8da',

	'--ov-toolbar-buttons-radius': '50%',
	'--ov-leave-button-radius': '10px',
	'--ov-video-radius': '5px',
	'--ov-surface-radius': '5px'
};
