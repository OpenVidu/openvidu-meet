import { MEET_ENV } from '../environment.js';
import { getBasePath } from './html-dynamic-base-path.utils.js';
import { getCurrentRequestOrigin } from './request-context.utils.js';

/**
 * Returns the address Meet is reached at, with the configured base path and no trailing slash: `MEET_BASE_URL`
 * (without default ports) when set, otherwise the origin the current request was addressed to.
 *
 * @returns The public base URL (e.g., 'https://example.com/meet'), undefined outside a request without `MEET_BASE_URL`
 */
const getPublicBaseUrl = (): string | undefined => {
	const hostUrl = MEET_ENV.BASE_URL
		? MEET_ENV.BASE_URL.replace(/\/$/, '')
				.replace(/^(https:\/\/[^/]+):443(?=\/|$)/, '$1')
				.replace(/^(http:\/\/[^/]+):80(?=\/|$)/, '$1')
		: getCurrentRequestOrigin();

	return hostUrl === undefined ? undefined : withBasePath(hostUrl);
};

/**
 * Returns the base URL for the application: the public one, or this server's local address outside a request
 * without `MEET_BASE_URL` (schedulers, LiveKit webhooks).
 *
 * @returns The base URL as a string (e.g., 'https://example.com/meet').
 */
export const getBaseUrl = (): string => getPublicBaseUrl() ?? withBasePath(`http://localhost:${MEET_ENV.SERVER_PORT}`);

/**
 * Combines the public base URL with the provided path, or gives the path after the base path alone when Meet does not
 * know its public address.
 *
 * @param path - An absolute path (e.g., '/recording/abc')
 * @returns The URL or the path (e.g., 'https://example.com/meet/recording/abc' or '/meet/recording/abc')
 */
export const getPublicUrlOrPath = (path: string): string => `${getPublicBaseUrl() ?? withBasePath('')}${path}`;

const withBasePath = (hostUrl: string): string => {
	const basePath = getBasePath();
	return basePath === '/' ? hostUrl : `${hostUrl}${basePath.slice(0, -1)}`;
};

/**
 * Combines the base URL (including the configured base path) with the provided path,
 * ensuring there is exactly one slash between them.
 *
 * @param path - The path to append to the base URL (e.g., '/api/endpoint')
 * @returns  The full URL as a string (e.g., 'https://example.com/meet/api/endpoint')
 */
export const addBaseUrlToPath = (path: string): string => {
	const baseUrl = getBaseUrl();
	return `${baseUrl}${path.startsWith('/') ? '' : '/'}${path}`;
};

/**
 * Extracts the path from a URL, removing the configured basePath when present.
 * If the input is a relative path, it is returned with the basePath stripped if applicable.
 *
 * @param url - The full URL or absolute path to extract the path from
 * @return The extracted path with the basePath removed if it was present
 */
export const extractPathFromUrl = (url: string): string => {
	// If the URL is an absolute path, strip basePath and return
	if (url.startsWith('/')) {
		return stripBasePath(url);
	}

	try {
		const urlObject = new URL(url);
		const pathname = stripBasePath(urlObject.pathname);
		return pathname + urlObject.search + urlObject.hash;
	} catch {
		// If URL parsing fails, preserve the original value.
		return url;
	}
};

/**
 * Strips the configured basePath from a given absolute path when present.
 *
 * @param path - The absolute path to strip the basePath from
 * @return The path with the basePath removed if it was present, otherwise the original path
 */
export const stripBasePath = (path: string): string => {
	const basePath = getBasePath();
	const basePathWithoutTrailingSlash = basePath.endsWith('/') ? basePath.slice(0, -1) : basePath;

	if (
		basePathWithoutTrailingSlash &&
		(path === basePathWithoutTrailingSlash || path.startsWith(`${basePathWithoutTrailingSlash}/`))
	) {
		return path.slice(basePathWithoutTrailingSlash.length) || '/';
	}

	return path;
};
