import { Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MeetRoomThemeMode } from '@openvidu-meet/typings';
import { ThemeColors } from '../../../../shared/models';
import { MEETING_DARK_THEME, MEETING_LIGHT_THEME } from '../../../meeting/openvidu-components/models/theme.model';

/** A drawing of a meeting that shows where each color of a theme lands. */
@Component({
	selector: 'ov-appearance-preview',
	imports: [MatIconModule],
	templateUrl: './appearance-preview.component.html',
	styleUrl: './appearance-preview.component.scss',
	host: {
		'aria-hidden': 'true',
		'[style.--preview-background]': 'colors().backgroundColor',
		'[style.--preview-primary]': 'colors().primaryColor',
		'[style.--preview-secondary]': 'colors().secondaryColor',
		'[style.--preview-accent]': 'colors().accentColor',
		'[style.--preview-surface]': 'colors().surfaceColor',
		'[style.--preview-text]': "baseDefaults()['--ov-text-primary-color']",
		'[style.--preview-surface-text]': "baseDefaults()['--ov-text-surface-color']",
		'[style.--preview-leave]': "baseDefaults()['--ov-error-color']"
	}
})
export class AppearancePreviewComponent {
	readonly baseTheme = input.required<MeetRoomThemeMode>();
	readonly colors = input.required<ThemeColors>();

	protected readonly baseDefaults = computed(() =>
		this.baseTheme() === MeetRoomThemeMode.DARK ? MEETING_DARK_THEME : MEETING_LIGHT_THEME
	);
}
