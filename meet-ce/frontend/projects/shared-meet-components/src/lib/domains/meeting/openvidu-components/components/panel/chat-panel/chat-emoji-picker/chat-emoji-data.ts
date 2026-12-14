import type { I18n } from 'emoji-picker-element/shared';
import { AssetsService } from '../../../../../../../shared/services/assets.service';

/** The languages of Meet that have emoji data of their own, as files of the Meet server. */
const EMOJI_LOCALES = ['en', 'es', 'de', 'fr', 'it', 'pt', 'nl', 'ja', 'cn', 'hi'];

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

/** The data the emoji picker shows in a language: its locale, which names its database, and its URL. English stands in for a language without data. */
export const emojiDataOf = (language: string, assets: AssetsService): { locale: string; url: string } => {
	const locale = EMOJI_LOCALES.includes(language) ? language : 'en';

	return { locale, url: assets.resolve(`assets/emoji/${locale}.json`) };
};

/** The interface strings of the picker in a locale, none for English. */
export const pickerI18nOf = async (locale: string): Promise<I18n | undefined> =>
	(await PICKER_I18N[locale]?.())?.default;

/**
 * Requests the emoji data while the picker's code loads, so the first opening in a language waits for one round trip
 * and not two: the picker finds the request already made. Does nothing when the browser holds the data already.
 */
export const preloadEmojiData = async (locale: string, url: string, document: Document): Promise<void> => {
	const databases = await indexedDB.databases?.().catch(() => undefined);

	if (!databases || databases.some(({ name }) => name === `emoji-picker-element-${locale}`)) return;

	const link = document.createElement('link');

	link.rel = 'preload';
	link.as = 'fetch';
	link.crossOrigin = 'anonymous';
	link.href = url;
	link.onload = link.onerror = () => link.remove();
	document.head.append(link);
};
