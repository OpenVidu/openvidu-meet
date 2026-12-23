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

/** A size as "812 B", "312 KB" or "4.1 MB", in the number format of `locale`: a MB is 1,048,576 bytes. */
export const formatFileSize = (bytes: number, locale?: string): string => {
	const units = ['B', 'KB', 'MB', 'GB'];
	const unit = Math.min(Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)), units.length - 1);
	const number = new Intl.NumberFormat(locale, { maximumFractionDigits: unit < 2 ? 0 : 1 });

	return `${number.format(bytes / 1024 ** unit)} ${units[unit]}`;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Calendar days from `from` to `date`: 0 for the same day, negative for a day before it. */
export const daysUntil = (date: number | Date, from: Date): number =>
	Math.round((startOfDay(new Date(date)) - startOfDay(from)) / DAY_MS);

/** The time of day as "09:05", 24 hours, in the format of `locale`. */
export const formatTimeOfDay = (date: number | Date, locale?: string): string =>
	new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);

/** The day and short month of a date, with the year when it is not that of `now`. */
export const formatShortDate = (date: number, now: Date, locale?: string): string =>
	new Intl.DateTimeFormat(locale, {
		day: 'numeric',
		month: 'short',
		...(new Date(date).getFullYear() !== now.getFullYear() && { year: 'numeric' })
	}).format(date);

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text that a template renders as HTML, such as a dialog message, so it shows as written. */
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
