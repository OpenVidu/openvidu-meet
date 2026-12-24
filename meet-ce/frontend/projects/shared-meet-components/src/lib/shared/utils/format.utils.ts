export const formatDurationToHMS = (durationSeconds?: number): string => {
	if (!durationSeconds || durationSeconds === 0) return '-';

	const hours = Math.floor(durationSeconds / 3600);
	const minutes = Math.floor((durationSeconds % 3600) / 60);
	const seconds = Math.floor(durationSeconds % 60);

	if (hours > 0) {
		return `${hours}h ${minutes}m ${seconds}s`;
	} else if (minutes > 0) {
		return `${minutes}m ${seconds}s`;
	} else {
		return `${seconds}s`;
	}
};

export const formatBytes = (bytes?: number): string => {
	if (!bytes || bytes === 0) return '-';

	const k = 1024;
	const sizes = ['B', 'KB', 'MB', 'GB'];
	const i = Math.floor(Math.log(bytes) / Math.log(k));

	return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
};

/**
 * Building an `Intl` formatter costs far more than formatting with it, and these are asked for once per row of a
 * list, so each one is built once per locale.
 */
const formatterPerLocale = <F>(build: (locale: string | undefined, variant: boolean) => F) => {
	const formatters = new Map<string, F>();

	return (locale: string | undefined, variant = false): F => {
		const key = `${locale}|${variant}`;
		let formatter = formatters.get(key);

		if (!formatter) {
			formatter = build(locale, variant);
			formatters.set(key, formatter);
		}

		return formatter;
	};
};

const fileSizeFormat = formatterPerLocale(
	(locale, fractional) => new Intl.NumberFormat(locale, { maximumFractionDigits: fractional ? 1 : 0 })
);

/** A size as "812 B", "312 KB" or "4.1 MB", in the number format of `locale`: a MB is 1,048,576 bytes. */
export const formatFileSize = (bytes: number, locale?: string): string => {
	const units = ['B', 'KB', 'MB', 'GB'];
	const unit = Math.min(Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)), units.length - 1);
	return `${fileSizeFormat(locale, unit >= 2).format(bytes / 1024 ** unit)} ${units[unit]}`;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Calendar days from `from` to `date`: 0 for the same day, negative for a day before it. */
export const daysUntil = (date: number | Date, from: Date): number =>
	Math.round((startOfDay(new Date(date)) - startOfDay(from)) / DAY_MS);

const timeOfDayFormat = formatterPerLocale(
	(locale) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
);

/** The time of day as "09:05", 24 hours, in the format of `locale`. */
export const formatTimeOfDay = (date: number | Date, locale?: string): string => timeOfDayFormat(locale).format(date);

const shortDateFormat = formatterPerLocale(
	(locale, withYear) =>
		new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(withYear && { year: 'numeric' }) })
);

/** The day and short month of a date, with the year when it is not that of `now`. */
export const formatShortDate = (date: number, now: Date, locale?: string): string =>
	shortDateFormat(locale, new Date(date).getFullYear() !== now.getFullYear()).format(date);

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text that a template renders as HTML, such as a dialog message, so it shows as written. */
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
