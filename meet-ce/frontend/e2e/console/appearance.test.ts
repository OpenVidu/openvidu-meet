import { MeetAppearanceConfig, MeetRoomTheme, MeetRoomThemeMode } from '@openvidu-meet/typings';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { signInAdminBeforeEach } from '../helpers/console.helper';
import { MEET_BASE_URL } from '../helpers/meet-api.helper';

type ColorKey = 'backgroundColor' | 'primaryColor' | 'secondaryColor' | 'accentColor' | 'surfaceColor';

const COLOR_LABELS: Record<ColorKey, string> = {
	backgroundColor: 'Meeting background',
	primaryColor: 'Main controls',
	secondaryColor: 'Secondary elements',
	accentColor: 'Highlights & accents',
	surfaceColor: 'Panels & dialogs'
};

const LIGHT_DEFAULTS: Record<ColorKey, string> = {
	backgroundColor: '#f5f5f5',
	primaryColor: '#d6d6d6ff',
	secondaryColor: '#d6d6d6ff',
	accentColor: '#a9e3f0ff',
	surfaceColor: '#ffffff'
};

const DARK_DEFAULTS: Record<ColorKey, string> = {
	backgroundColor: '#1f2020',
	primaryColor: '#4a4e4e',
	secondaryColor: '#5c5c5cff',
	accentColor: '#009ab9',
	surfaceColor: '#2d2d2d'
};

/** What the swatch of a color shows for a stored color: the opaque `rgb()` form the browser computes. */
const rgb = (hex: string): string => {
	const [red, green, blue] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
	return `rgb(${red}, ${green}, ${blue})`;
};

const storedColors: Record<ColorKey, string> = {
	backgroundColor: '#112233',
	primaryColor: '#223344',
	secondaryColor: '#334455',
	accentColor: '#445566',
	surfaceColor: '#556677'
};

const storedTheme: MeetRoomTheme = {
	name: 'default',
	enabled: true,
	baseTheme: MeetRoomThemeMode.LIGHT,
	...storedColors
};

const colorRow = (page: Page, key: ColorKey): Locator => page.locator(`[data-color="${key}"]`);
const picker = (page: Page, key: ColorKey): Locator => colorRow(page, key).locator('input[type="color"]');
const hexField = (page: Page, key: ColorKey): Locator =>
	page.getByRole('textbox', { name: COLOR_LABELS[key], exact: true });
const baseRadio = (page: Page, name: string): Locator => page.getByRole('radio', { name });
/** The card around a base radio, which is what a user clicks: the radio itself is visually hidden. */
const baseChoice = (page: Page, name: string): Locator =>
	page.getByRole('radiogroup').locator('label', { hasText: name });

const expectColor = async (page: Page, key: ColorKey, hex: string): Promise<void> => {
	await expect(colorRow(page, key).locator('.swatch-color')).toHaveCSS('background-color', rgb(hex));
};

const expectColors = async (page: Page, colors: Record<ColorKey, string>): Promise<void> => {
	for (const key of Object.keys(colors) as ColorKey[]) {
		await expectColor(page, key, colors[key]);
	}
};

const pickColor = (page: Page, key: ColorKey, hex: string): Promise<void> => picker(page, key).fill(hex);

/** Where each color lands in the preview. */
const PREVIEW_AREAS: Record<ColorKey, string> = {
	backgroundColor: '.preview-screen',
	primaryColor: '.preview-control:not(.is-active)',
	secondaryColor: '.preview-name',
	accentColor: '.preview-item.is-active',
	surfaceColor: '.preview-panel'
};

const previewArea = (page: Page, selector: string): Locator =>
	page.locator(`ov-appearance-preview ${selector}`).first();

const expectPreview = async (page: Page, colors: Record<ColorKey, string>): Promise<void> => {
	for (const key of Object.keys(colors) as ColorKey[]) {
		await expect(previewArea(page, PREVIEW_AREAS[key])).toHaveCSS('background-color', rgb(colors[key]));
	}
};

const APPEARANCE_URL = /\/internal-api\/v1\/config\/rooms\/appearance$/;

/**
 * Serves the appearance the Configuration page reads from a state of its own and keeps what it saves, so
 * the deployment's stored theme is never touched. The server stores one theme at least, so only a fake can
 * show a deployment where none was ever saved. `intercept` can hold a request back, and fails it by
 * returning a status.
 */
const fakeAppearance = async (
	page: Page,
	themes: MeetRoomTheme[],
	intercept: (method: string) => Promise<number | void> = async () => {}
) => {
	const saved: MeetAppearanceConfig[] = [];
	let stored = themes;

	await page.route(APPEARANCE_URL, async (route) => {
		const method = route.request().method();
		const sent =
			method === 'PUT'
				? (route.request().postDataJSON() as { appearance: MeetAppearanceConfig }).appearance
				: undefined;

		if (sent) saved.push(sent);

		const errorStatus = await intercept(method);

		if (errorStatus) {
			await route.fulfill({ status: errorStatus, json: { message: 'Unexpected error' } });
		} else if (sent) {
			stored = sent.themes;
			await route.fulfill({ json: { message: 'Rooms appearance config updated successfully' } });
		} else {
			await route.fulfill({ json: { appearance: { themes: stored } } });
		}
	});

	return saved;
};

const customDesignSwitch = (page: Page): Locator => page.getByRole('switch');

const gotoConfiguration = async (page: Page): Promise<void> => {
	await page.goto(`${MEET_BASE_URL}/config`, { waitUntil: 'domcontentloaded' });
	await expect(customDesignSwitch(page)).toBeVisible({ timeout: 20_000 });
};

const saveButton = (page: Page): Locator => page.getByRole('button', { name: 'Save Changes' });
const resetButton = (page: Page): Locator => page.getByRole('button', { name: 'Reset Colors' });
const notification = (page: Page, text: string): Locator =>
	page.locator('.ov-notification[data-kind="message"]', { hasText: text });

/** A request held back until `release` is called. */
const gate = () => {
	let release!: () => void;
	const opened = new Promise<void>((resolve) => (release = resolve));
	return { opened, release };
};

signInAdminBeforeEach();

test.describe('Console Configuration page E2E Tests', () => {
	test('with no theme stored the switch is off, and turning it on shows the light defaults', async ({ page }) => {
		await fakeAppearance(page, []);
		await gotoConfiguration(page);

		await expect(customDesignSwitch(page)).not.toBeChecked();
		await expect(colorRow(page, 'primaryColor')).toHaveCount(0);

		await customDesignSwitch(page).click();

		await expect(baseRadio(page, 'Light')).toBeChecked();
		await expectColors(page, LIGHT_DEFAULTS);
	});

	test('saving stores a complete default theme with the picked color and the base defaults for the rest', async ({
		page
	}) => {
		const saved = await fakeAppearance(page, []);
		await gotoConfiguration(page);
		await customDesignSwitch(page).click();

		await pickColor(page, 'primaryColor', '#ff0000');
		await saveButton(page).click();

		await expect(notification(page, 'Visual settings saved successfully')).toBeVisible();
		expect(saved).toEqual([
			{
				themes: [
					{
						name: 'default',
						enabled: true,
						baseTheme: MeetRoomThemeMode.LIGHT,
						...LIGHT_DEFAULTS,
						primaryColor: '#ff0000'
					}
				]
			}
		]);
		await expect(saveButton(page)).toBeDisabled();
	});

	test('switching off a stored enabled theme saves at once and keeps its colors', async ({ page }) => {
		const saved = await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);
		await expect(customDesignSwitch(page)).toBeChecked();
		await pickColor(page, 'accentColor', '#abcdef');

		await customDesignSwitch(page).click();

		await expect(customDesignSwitch(page)).not.toBeChecked();
		await expect.poll(() => saved).toEqual([{ themes: [{ ...storedTheme, enabled: false }] }]);
	});

	test('changing the base replaces only the colors still at the previous base default', async ({ page }) => {
		await fakeAppearance(page, []);
		await gotoConfiguration(page);
		await customDesignSwitch(page).click();
		await pickColor(page, 'primaryColor', '#ff0000');

		await baseChoice(page, 'Dark').click();

		await expectColors(page, { ...DARK_DEFAULTS, primaryColor: '#ff0000' });
	});

	test('resetting the colors restores the stored ones and disables the action', async ({ page }) => {
		await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);
		await expect(resetButton(page)).toBeDisabled();
		await expect(saveButton(page)).toBeDisabled();

		await pickColor(page, 'backgroundColor', '#ff0000');
		await pickColor(page, 'surfaceColor', '#00ff00');
		await expectColor(page, 'backgroundColor', '#ff0000');
		await expect(resetButton(page)).toBeEnabled();
		await expect(saveButton(page)).toBeEnabled();

		await resetButton(page).click();

		await expectColors(page, storedColors);
		await expect(resetButton(page)).toBeDisabled();
		await expect(saveButton(page)).toBeDisabled();
	});

	test('the two base choices are named in the console language', async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem('ovMeet-lang', JSON.stringify({ item: 'es' })));
		await fakeAppearance(page, []);
		await gotoConfiguration(page);

		await customDesignSwitch(page).click();

		await expect(baseRadio(page, 'Claro')).toBeChecked();
		await expect(baseRadio(page, 'Oscuro')).toBeVisible();
	});

	test('pressing save twice sends one request and disables the form until it is answered', async ({ page }) => {
		const answer = gate();
		const saved = await fakeAppearance(page, [storedTheme], async (method) => {
			if (method === 'PUT') await answer.opened;
		});
		await gotoConfiguration(page);
		await hexField(page, 'primaryColor').fill('#ff0000');

		await saveButton(page).dblclick();

		await expect(customDesignSwitch(page)).toBeDisabled();
		await expect(baseRadio(page, 'Light')).toBeDisabled();
		await expect(baseRadio(page, 'Dark')).toBeDisabled();

		for (const key of Object.keys(COLOR_LABELS) as ColorKey[]) {
			await expect(picker(page, key)).toBeDisabled();
			await expect(hexField(page, key)).toBeDisabled();
		}

		await expect(resetButton(page)).toBeDisabled();
		await expect(saveButton(page)).toBeDisabled();

		answer.release();

		await expect(customDesignSwitch(page)).toBeEnabled();
		expect(saved).toHaveLength(1);
	});

	test('a failed save is reported and keeps the form as it was left', async ({ page }) => {
		await fakeAppearance(page, [storedTheme], async (method) => (method === 'PUT' ? 500 : undefined));
		await gotoConfiguration(page);
		await hexField(page, 'primaryColor').fill('#ff0000');
		await hexField(page, 'accentColor').fill('#00ff00');

		await saveButton(page).click();

		await expect(notification(page, 'Failed to save visual settings')).toBeVisible();
		await expect(hexField(page, 'primaryColor')).toHaveValue('#ff0000');
		await expect(hexField(page, 'accentColor')).toHaveValue('#00ff00');
		await expect(saveButton(page)).toBeEnabled();
	});

	test('a failed switch-off turns the switch on again with the stored theme', async ({ page }) => {
		const answer = gate();
		await fakeAppearance(page, [storedTheme], async (method) => {
			if (method !== 'PUT') return;

			await answer.opened;
			return 500;
		});
		await gotoConfiguration(page);
		await hexField(page, 'accentColor').fill('#abcdef');

		await customDesignSwitch(page).click();
		await expect(customDesignSwitch(page)).toBeDisabled();
		answer.release();

		await expect(notification(page, 'Failed to save visual settings')).toBeVisible();
		await expect(customDesignSwitch(page)).toBeChecked();
		await expectColors(page, storedColors);
		await expect(saveButton(page)).toBeDisabled();
	});

	test('a brand color typed paints its swatch and enables saving', async ({ page }) => {
		await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);
		await expect(saveButton(page)).toBeDisabled();

		await hexField(page, 'primaryColor').fill('#e30613');

		await expectColor(page, 'primaryColor', '#e30613');
		await expect(saveButton(page)).toBeEnabled();
	});

	test('a color with transparency is stored as typed, and the picker holds its opaque color', async ({ page }) => {
		const saved = await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);

		await hexField(page, 'primaryColor').fill('#1976d2cc');
		await expect(picker(page, 'primaryColor')).toHaveValue('#1976d2');
		await saveButton(page).click();

		await expect(notification(page, 'Visual settings saved successfully')).toBeVisible();
		expect(saved).toEqual([{ themes: [{ ...storedTheme, primaryColor: '#1976d2cc' }] }]);
	});

	test('an invalid value marks its field and blocks saving', async ({ page }) => {
		await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);
		await hexField(page, 'primaryColor').fill('#ff0000');
		await expect(saveButton(page)).toBeEnabled();

		for (const value of ['red', '']) {
			await hexField(page, 'backgroundColor').fill(storedColors.backgroundColor);
			await expect(hexField(page, 'backgroundColor')).toHaveAttribute('aria-invalid', 'false');

			await hexField(page, 'backgroundColor').fill(value);

			await expect(hexField(page, 'backgroundColor')).toHaveAttribute('aria-invalid', 'true');
			await expect(colorRow(page, 'backgroundColor').getByText('Invalid hex color')).toBeVisible();
			await expect(saveButton(page)).toBeDisabled();
			await expectPreview(page, { ...storedColors, primaryColor: '#ff0000' });
		}
	});

	test('a color picked with the picker is written in its field', async ({ page }) => {
		await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);

		await pickColor(page, 'accentColor', '#abcdef');

		await expect(hexField(page, 'accentColor')).toHaveValue('#abcdef');
	});

	test('the preview shows each color where the meeting paints it', async ({ page }) => {
		await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);

		await expectPreview(page, storedColors);
		await expect(previewArea(page, '.preview-logo')).toHaveCSS(
			'background-color',
			rgb(storedColors.secondaryColor)
		);
		await expect(previewArea(page, '.preview-control.is-active')).toHaveCSS(
			'background-color',
			rgb(storedColors.accentColor)
		);
	});

	test('the preview follows a color change before anything is saved', async ({ page }) => {
		const saved = await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);

		await hexField(page, 'backgroundColor').fill('#101828');

		await expectPreview(page, { ...storedColors, backgroundColor: '#101828' });
		expect(saved).toEqual([]);
	});

	test('the preview follows a change of base', async ({ page }) => {
		await fakeAppearance(page, []);
		await gotoConfiguration(page);
		await customDesignSwitch(page).click();
		await expectPreview(page, LIGHT_DEFAULTS);

		await baseChoice(page, 'Dark').click();

		await expectPreview(page, DARK_DEFAULTS);
	});

	test('a change of base keeps an invalid value', async ({ page }) => {
		await fakeAppearance(page, []);
		await gotoConfiguration(page);
		await customDesignSwitch(page).click();
		await hexField(page, 'primaryColor').fill('red');

		await baseChoice(page, 'Dark').click();

		await expect(hexField(page, 'surfaceColor')).toHaveValue(DARK_DEFAULTS.surfaceColor);
		await expect(hexField(page, 'primaryColor')).toHaveValue('red');
		await expect(hexField(page, 'primaryColor')).toHaveAttribute('aria-invalid', 'true');
	});

	test('resetting the colors clears an invalid value', async ({ page }) => {
		await fakeAppearance(page, [storedTheme]);
		await gotoConfiguration(page);
		await hexField(page, 'primaryColor').fill('red');
		await expect(resetButton(page)).toBeEnabled();

		await resetButton(page).click();

		await expect(hexField(page, 'primaryColor')).toHaveValue(storedColors.primaryColor);
		await expect(hexField(page, 'primaryColor')).toHaveAttribute('aria-invalid', 'false');
		await expect(resetButton(page)).toBeDisabled();
	});

	test('resetting the colors with nothing stored returns to the defaults of the selected base', async ({ page }) => {
		await fakeAppearance(page, []);
		await gotoConfiguration(page);
		await customDesignSwitch(page).click();
		await baseChoice(page, 'Dark').click();
		await hexField(page, 'primaryColor').fill('#ff0000');

		await resetButton(page).click();

		await expectColors(page, DARK_DEFAULTS);
		await expect(resetButton(page)).toBeDisabled();
	});

	test('a theme that cannot be read shows an error with a retry instead of the form', async ({ page }) => {
		let failing = true;
		await fakeAppearance(page, [storedTheme], async () => (failing ? 500 : undefined));
		await page.goto(`${MEET_BASE_URL}/config`, { waitUntil: 'domcontentloaded' });
		const retry = page.getByRole('button', { name: 'Retry' });

		await expect(retry).toBeVisible({ timeout: 20_000 });
		await expect(page.getByRole('alert').filter({ hasText: 'Failed to load visual settings' })).toBeVisible();
		await expect(customDesignSwitch(page)).toHaveCount(0);
		await expect(colorRow(page, 'primaryColor')).toHaveCount(0);
		await expect(saveButton(page)).toHaveCount(0);

		failing = false;
		await retry.click();

		await expect(customDesignSwitch(page)).toBeChecked();
		await expectColors(page, storedColors);
	});
});
