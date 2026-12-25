import { MeetRoomThemeMode } from '@openvidu-meet/typings';
import {
	colorsAfterBaseChange,
	DEFAULT_THEME_COLORS,
	haveSameColors,
	isHexColor,
	isSameColor,
	themeToStore,
	toPickerColor
} from './appearance-theme.utils';

describe('Appearance theme rules', () => {
	const light = DEFAULT_THEME_COLORS[MeetRoomThemeMode.LIGHT];
	const dark = DEFAULT_THEME_COLORS[MeetRoomThemeMode.DARK];

	it('takes the default colors of each base from the meeting themes', () => {
		expect(light).toEqual({
			backgroundColor: '#f5f5f5',
			primaryColor: '#d6d6d6ff',
			secondaryColor: '#d6d6d6ff',
			accentColor: '#a9e3f0ff',
			surfaceColor: '#ffffff'
		});
		expect(dark).toEqual({
			backgroundColor: '#1f2020',
			primaryColor: '#4a4e4e',
			secondaryColor: '#5c5c5cff',
			accentColor: '#009ab9',
			surfaceColor: '#2d2d2d'
		});
	});

	it('accepts the four hexadecimal forms the API accepts', () => {
		for (const color of ['#abc', '#ABCD', '#a1b2c3', '#A1B2C3D4']) {
			expect(isHexColor(color)).withContext(color).toBeTrue();
		}
	});

	it('refuses any other value, an empty one included', () => {
		for (const value of ['red', '', '#12345', '#ggg', 'abc', ' #abc', '#abc ']) {
			expect(isHexColor(value)).withContext(`"${value}"`).toBeFalse();
		}
	});

	it('compares colors without regard to letter case', () => {
		expect(isSameColor('#FFFFFF', '#ffffff')).toBeTrue();
		expect(isSameColor('#fff', '#ffffff')).toBeFalse();
		expect(haveSameColors(light, { ...light, surfaceColor: '#FFFFFF' })).toBeTrue();
		expect(haveSameColors(light, { ...light, surfaceColor: '#000000' })).toBeFalse();
	});

	it('gives the picker the opaque color of each form', () => {
		expect(toPickerColor('#d6d6d6ff')).toBe('#d6d6d6');
		expect(toPickerColor('#abc')).toBe('#aabbcc');
		expect(toPickerColor('#ABCD')).toBe('#aabbcc');
		expect(toPickerColor('#A1B2C3')).toBe('#a1b2c3');
	});

	it('replaces on a change of base only the colors at the previous base default', () => {
		const colors = { ...light, primaryColor: '#ff0000', surfaceColor: '#FFFFFF' };

		expect(colorsAfterBaseChange(colors, MeetRoomThemeMode.LIGHT, MeetRoomThemeMode.DARK)).toEqual({
			...dark,
			primaryColor: '#ff0000'
		});
	});

	it('keeps an invalid value on a change of base', () => {
		const colors = { ...light, backgroundColor: 'red' };

		expect(colorsAfterBaseChange(colors, MeetRoomThemeMode.LIGHT, MeetRoomThemeMode.DARK).backgroundColor).toBe(
			'red'
		);
	});

	it('stores a theme named default with all five colors', () => {
		expect(themeToStore({ enabled: true, baseTheme: MeetRoomThemeMode.DARK, primaryColor: '#1976d2cc' })).toEqual({
			name: 'default',
			enabled: true,
			baseTheme: MeetRoomThemeMode.DARK,
			...dark,
			primaryColor: '#1976d2cc'
		});
	});
});
