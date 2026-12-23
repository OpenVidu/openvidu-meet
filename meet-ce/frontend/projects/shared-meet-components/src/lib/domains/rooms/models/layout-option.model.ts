import { InjectionToken } from '@angular/core';
import { MeetRecordingLayout } from '@openvidu-meet/typings';
import { Theme } from '../../../shared/services/theme.service';

/** A layout the wizard offers: its value, its title and description translation keys and its image per theme. */
export interface LayoutOption {
	value: string;
	titleKey: string;
	descriptionKey: string;
	image: Record<Theme, string>;
	/** `false` for a layout whose output takes no encoding, which hides the format choices. `true` when absent. */
	encoded?: boolean;
}

export const isLayoutEncoded = (options: LayoutOption[], value: string | undefined): boolean =>
	options.find((option) => option.value === value)?.encoded ?? true;

const layoutImage = (name: string): Record<Theme, string> => ({
	light: `./assets/layouts/${name}_light.png`,
	dark: `./assets/layouts/${name}_dark.png`
});

/** The layouts a composed stream of the meeting can take. */
export const DEFAULT_LAYOUT_OPTIONS: LayoutOption[] = [
	{
		value: MeetRecordingLayout.GRID,
		titleKey: 'ROOMS.WIZARD.RECORDING_LAYOUT.GRID_TITLE',
		descriptionKey: 'ROOMS.WIZARD.RECORDING_LAYOUT.GRID_DESC',
		image: layoutImage('grid')
	},
	{
		value: MeetRecordingLayout.SPEAKER,
		titleKey: 'ROOMS.WIZARD.RECORDING_LAYOUT.SPEAKER_TITLE',
		descriptionKey: 'ROOMS.WIZARD.RECORDING_LAYOUT.SPEAKER_DESC',
		image: layoutImage('speaker')
	},
	{
		value: MeetRecordingLayout.SINGLE_SPEAKER,
		titleKey: 'ROOMS.WIZARD.RECORDING_LAYOUT.SINGLE_SPEAKER_TITLE',
		descriptionKey: 'ROOMS.WIZARD.RECORDING_LAYOUT.SINGLE_SPEAKER_DESC',
		image: layoutImage('single_speaker')
	}
];

/** Further layouts of a recording, which the recording step offers after the default ones. */
export const RECORDING_LAYOUT_OPTIONS = new InjectionToken<LayoutOption[]>('RECORDING_LAYOUT_OPTIONS', {
	factory: () => []
});
