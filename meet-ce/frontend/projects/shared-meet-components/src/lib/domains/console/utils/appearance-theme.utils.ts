import { MeetRoomTheme, MeetRoomThemeMode } from '@openvidu-meet/typings';
import { ColorField, ThemeColors } from '../../../shared/models';
import {
	MEETING_DARK_THEME,
	MEETING_LIGHT_THEME,
	MeetingThemeVariables
} from '../../meeting/openvidu-components/models/theme.model';

export const COLOR_FIELDS: readonly ColorField[] = [
	'backgroundColor',
	'primaryColor',
	'secondaryColor',
	'accentColor',
	'surfaceColor'
];

/** The expression `configUpdateRoomsAppearance` validates a color with. */
const HEX_COLOR = /^#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})$/i;

export const colorsFrom = (colorOf: (field: ColorField) => string): ThemeColors =>
	COLOR_FIELDS.reduce((colors, field) => ({ ...colors, [field]: colorOf(field) }), {} as ThemeColors);

const defaultsOf = (theme: MeetingThemeVariables): ThemeColors => ({
	backgroundColor: theme['--ov-background-color']!,
	primaryColor: theme['--ov-primary-action-color']!,
	secondaryColor: theme['--ov-secondary-action-color']!,
	accentColor: theme['--ov-accent-action-color']!,
	surfaceColor: theme['--ov-surface-color']!
});

export const DEFAULT_THEME_COLORS: Record<MeetRoomThemeMode, ThemeColors> = {
	[MeetRoomThemeMode.LIGHT]: defaultsOf(MEETING_LIGHT_THEME),
	[MeetRoomThemeMode.DARK]: defaultsOf(MEETING_DARK_THEME)
};

export const withDefaultColors = (colors: Partial<ThemeColors>, baseTheme: MeetRoomThemeMode): ThemeColors =>
	colorsFrom((field) => colors[field] ?? DEFAULT_THEME_COLORS[baseTheme][field]);

export const isHexColor = (value: string): boolean => HEX_COLOR.test(value);

export const isSameColor = (color: string, other: string): boolean => color.toLowerCase() === other.toLowerCase();

export const haveSameColors = (colors: ThemeColors, others: ThemeColors): boolean =>
	COLOR_FIELDS.every((field) => isSameColor(colors[field], others[field]));

/** The opaque `#rrggbb` a browser color picker can hold. */
export const toPickerColor = (color: string): string => {
	const digits = color.slice(1);
	const rgb = digits.length < 6 ? digits.slice(0, 3).replace(/./g, '$&$&') : digits.slice(0, 6);
	return `#${rgb.toLowerCase()}`;
};

/** Each color still at the default of `from` becomes the default of `to`. */
export const colorsAfterBaseChange = (
	colors: ThemeColors,
	from: MeetRoomThemeMode,
	to: MeetRoomThemeMode
): ThemeColors =>
	colorsFrom((field) =>
		isSameColor(colors[field], DEFAULT_THEME_COLORS[from][field]) ? DEFAULT_THEME_COLORS[to][field] : colors[field]
	);

export const themeToStore = (theme: Omit<MeetRoomTheme, 'name'>): MeetRoomTheme => ({
	name: 'default',
	enabled: theme.enabled,
	baseTheme: theme.baseTheme,
	...withDefaultColors(theme, theme.baseTheme)
});
