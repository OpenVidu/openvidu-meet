import { Component, computed, inject, linkedSignal, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { ErrorStateMatcher } from '@angular/material/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MeetRoomTheme, MeetRoomThemeMode } from '@openvidu-meet/typings';
import { ColorField, ThemeColors } from '../../../../shared/models';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { GlobalConfigService, NotificationService, TranslateService } from '../../../../shared/services';
import { AppearancePreviewComponent } from '../../components/appearance-preview/appearance-preview.component';
import {
	COLOR_FIELDS,
	colorsAfterBaseChange,
	colorsFrom,
	DEFAULT_THEME_COLORS,
	haveSameColors,
	isHexColor,
	themeToStore,
	toPickerColor,
	withDefaultColors
} from '../../utils/appearance-theme.utils';

type PageStatus = 'loading' | 'failed' | 'ready' | 'saving';

const NOTHING_STORED: MeetRoomTheme = { name: 'default', enabled: false, baseTheme: MeetRoomThemeMode.LIGHT };

@Component({
	selector: 'ov-config',
	imports: [
		MatCardModule,
		MatButtonModule,
		MatIconModule,
		MatInputModule,
		MatFormFieldModule,
		MatSlideToggleModule,
		MatProgressSpinnerModule,
		FormsModule,
		TranslatePipe,
		AppearancePreviewComponent
	],
	templateUrl: './config.component.html',
	styleUrl: './config.component.scss'
})
export class ConfigComponent implements OnInit {
	protected configService = inject(GlobalConfigService);
	protected notificationService = inject(NotificationService);
	private readonly translateService = inject(TranslateService);

	protected readonly baseThemes = [
		{
			mode: MeetRoomThemeMode.LIGHT,
			label: 'CONFIG.BASE_LIGHT',
			colors: DEFAULT_THEME_COLORS[MeetRoomThemeMode.LIGHT]
		},
		{
			mode: MeetRoomThemeMode.DARK,
			label: 'CONFIG.BASE_DARK',
			colors: DEFAULT_THEME_COLORS[MeetRoomThemeMode.DARK]
		}
	];

	// `label`/`description` hold translation keys; the template pipes them through `translate`.
	protected readonly colorFields: Array<{ key: ColorField; label: string; description: string }> = [
		{
			key: 'backgroundColor',
			label: 'CONFIG.COLORS.BACKGROUND_LABEL',
			description: 'CONFIG.COLORS.BACKGROUND_DESC'
		},
		{
			key: 'primaryColor',
			label: 'CONFIG.COLORS.PRIMARY_LABEL',
			description: 'CONFIG.COLORS.PRIMARY_DESC'
		},
		{
			key: 'secondaryColor',
			label: 'CONFIG.COLORS.SECONDARY_LABEL',
			description: 'CONFIG.COLORS.SECONDARY_DESC'
		},
		{
			key: 'accentColor',
			label: 'CONFIG.COLORS.ACCENT_LABEL',
			description: 'CONFIG.COLORS.ACCENT_DESC'
		},
		{
			key: 'surfaceColor',
			label: 'CONFIG.COLORS.SURFACE_LABEL',
			description: 'CONFIG.COLORS.SURFACE_DESC'
		}
	];

	protected readonly status = signal<PageStatus>('loading');
	protected readonly saving = computed(() => this.status() === 'saving');

	protected readonly enabled = signal(NOTHING_STORED.enabled);
	protected readonly baseTheme = signal(NOTHING_STORED.baseTheme);
	/** The five colors as typed, valid or not. */
	protected readonly colors = signal(DEFAULT_THEME_COLORS[NOTHING_STORED.baseTheme]);
	private readonly stored = signal(NOTHING_STORED);

	/** The last valid value of each color, which is what the swatches and the preview paint. */
	protected readonly validColors = linkedSignal<ThemeColors, ThemeColors>({
		source: this.colors,
		computation: (typed, previous) =>
			colorsFrom((field) => (isHexColor(typed[field]) || !previous ? typed[field] : previous.value[field]))
	});
	protected readonly pickerColors = computed(() => colorsFrom((field) => toPickerColor(this.validColors()[field])));

	private readonly resetColorsTarget = computed(() => withDefaultColors(this.stored(), this.baseTheme()));
	protected readonly canReset = computed(() => !haveSameColors(this.colors(), this.resetColorsTarget()));

	private readonly differsFromStored = computed(() => {
		const stored = this.stored();
		return (
			this.enabled() !== stored.enabled ||
			this.baseTheme() !== stored.baseTheme ||
			!haveSameColors(this.colors(), withDefaultColors(stored, stored.baseTheme))
		);
	});
	protected readonly canSave = computed(
		() =>
			this.status() === 'ready' &&
			this.differsFromStored() &&
			COLOR_FIELDS.every((field) => isHexColor(this.colors()[field]))
	);

	protected readonly invalidColor: ErrorStateMatcher = {
		isErrorState: (control) => typeof control?.value === 'string' && !isHexColor(control.value)
	};

	async ngOnInit() {
		await this.loadStoredTheme();
	}

	protected async loadStoredTheme(): Promise<void> {
		this.status.set('loading');

		try {
			const { appearance } = await this.configService.getRoomsAppearanceConfig();
			this.stored.set(appearance.themes[0] ?? NOTHING_STORED);
			this.showTheme(this.stored());
			this.status.set('ready');
		} catch (error) {
			console.error('Error loading appearance config:', error);
			this.status.set('failed');
		}
	}

	protected async toggleCustomDesign(enabled: boolean): Promise<void> {
		if (enabled || !this.stored().enabled) {
			this.enabled.set(enabled);
			return;
		}

		const disabledTheme = themeToStore({ ...this.stored(), enabled });
		this.showTheme(disabledTheme);

		if (!(await this.store(disabledTheme))) {
			this.showTheme(this.stored());
		}
	}

	protected selectBaseTheme(baseTheme: MeetRoomThemeMode): void {
		this.colors.update((colors) => colorsAfterBaseChange(colors, this.baseTheme(), baseTheme));
		this.baseTheme.set(baseTheme);
	}

	protected setColor(field: ColorField, color: string): void {
		this.colors.update((colors) => ({ ...colors, [field]: color }));
	}

	protected resetColors(): void {
		this.colors.set(this.resetColorsTarget());
	}

	protected async save(): Promise<void> {
		if (!this.canSave()) return;

		await this.store(themeToStore({ enabled: this.enabled(), baseTheme: this.baseTheme(), ...this.colors() }));
	}

	private showTheme(theme: MeetRoomTheme): void {
		this.enabled.set(theme.enabled);
		this.baseTheme.set(theme.baseTheme);
		this.colors.set(withDefaultColors(theme, theme.baseTheme));
	}

	private async store(theme: MeetRoomTheme): Promise<boolean> {
		this.status.set('saving');

		try {
			await this.configService.saveRoomsAppearanceConfig({ themes: [theme] });
			this.stored.set(theme);
			this.notify('CONFIG.ERRORS.SAVED');
			return true;
		} catch (error) {
			console.error('Error saving appearance config:', error);
			this.notify('CONFIG.ERRORS.SAVE_FAILED');
			return false;
		} finally {
			this.status.set('ready');
		}
	}

	private notify(key: string): void {
		this.notificationService.showMessage(this.translateService.translate(key));
	}
}
