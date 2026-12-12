import { Component, effect, ElementRef, inject, input, output, signal, ViewEncapsulation } from '@angular/core';
import 'emoji-picker-element';
import type { Picker } from 'emoji-picker-element';
import type { EmojiClickEvent, I18n } from 'emoji-picker-element/shared';
import { AssetsService } from '../../../../../../../shared/services/assets.service';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { MeetingThemeMode } from '../../../../models/theme.model';
import { TranslatePipe } from '../../../../pipes/translate.pipe';
import { MeetingThemeService } from '../../../../services/theme/meeting-theme.service';
import { emojiDataOf } from './chat-emoji-data';

/** The interface strings of the picker for each language of Meet but English, which the picker ships with. */
const PICKER_I18N: Record<string, () => Promise<{ default: I18n }>> = {
	es: () => import('emoji-picker-element/i18n/es'),
	de: () => import('emoji-picker-element/i18n/de'),
	fr: () => import('emoji-picker-element/i18n/fr'),
	it: () => import('emoji-picker-element/i18n/it'),
	pt: () => import('emoji-picker-element/i18n/pt_PT'),
	nl: () => import('emoji-picker-element/i18n/nl'),
	ja: () => import('emoji-picker-element/i18n/ja'),
	cn: () => import('emoji-picker-element/i18n/zh_CN'),
	hi: () => import('emoji-picker-element/i18n/hi')
};

/**
 * The emoji picker of the chat input: all Unicode emoji by category, with search, skin tone and the favourites
 * the participant uses most. Its data, in the language of Meet, comes from the Meet server the first time it
 * opens and stays in the browser (IndexedDB) after that.
 */
@Component({
	selector: 'ov-chat-emoji-picker',
	imports: [TranslatePipe],
	template: `@if (failed()) {
		<p class="emoji-picker-error" role="alert">{{ 'PANEL.CHAT.EMOJI_UNAVAILABLE' | translate }}</p>
	}`,
	styleUrl: './chat-emoji-picker.component.scss',
	encapsulation: ViewEncapsulation.None,
	host: {
		'(document:pointerdown)': 'closeOnOutsidePointer($event)'
	}
})
export class ChatEmojiPickerComponent {
	/** The element that opens the picker, where a pointer press is not a press outside. */
	readonly anchor = input<HTMLElement>();
	readonly picked = output<string>();
	readonly closed = output<void>();

	private readonly host: HTMLElement = inject(ElementRef).nativeElement;
	private readonly themeService = inject(MeetingThemeService);
	private readonly translate = inject(TranslateService);
	private readonly assets = inject(AssetsService);
	private readonly picker = signal<Picker | undefined>(undefined);
	protected readonly failed = signal(false);

	private readonly themeEffect = effect(() => {
		const picker = this.picker();
		const dark = this.themeService.currentTheme() === MeetingThemeMode.Dark;

		picker?.classList.toggle('dark', dark);
		picker?.classList.toggle('light', !dark);
	});

	constructor() {
		this.create().catch(() => this.failed.set(true));
	}

	closeOnOutsidePointer(event: PointerEvent): void {
		const path = event.composedPath();
		const anchor = this.anchor();

		if (path.includes(this.host) || (anchor && path.includes(anchor))) return;

		this.closed.emit();
	}

	private async create(): Promise<void> {
		const { locale, url } = emojiDataOf(this.translate.selectedLanguageOption().lang, this.assets);
		const i18n = await PICKER_I18N[locale]?.();
		const picker = document.createElement('emoji-picker');

		picker.locale = locale;
		picker.dataSource = url;

		if (i18n) picker.i18n = i18n.default;

		picker.addEventListener('emoji-click', (event: EmojiClickEvent) => {
			if (event.detail.unicode) this.picked.emit(event.detail.unicode);
		});
		this.host.appendChild(picker);
		this.picker.set(picker);
	}
}
