import type { Request, RequestHandler, Response } from 'express';
import path from 'path';
import {
	getWebcomponentBundleEtag,
	matchesIfNoneMatch,
	readBrotliBundle,
	WEBCOMPONENT_BUNDLE_CACHE_CONTROL
} from '../utils/webcomponent-bundle.utils.js';

/**
 * True for the download a browser makes. Anything else that accepts Brotli (`HEAD`, an `Accept-Encoding`
 * with weights) is answered as before, by the `compression` middleware.
 */
const downloadsWithBrotli = (req: Request): boolean =>
	req.method === 'GET' && !req.get('Accept-Encoding')?.includes('q=') && req.acceptsEncodings('br') === 'br';

/**
 * Serves an OpenVidu Meet WebComponent bundle from a STABLE url so host apps
 * auto-update to a freshly deployed version without redeploying themselves.
 * `no-cache` makes the browser revalidate BEFORE using the cached copy, so
 * every load runs the current version (no stale window vs. the backend); the
 * content-hash ETag keeps it cheap — a 304 with no body while unchanged, a 200
 * with the new bundle on the first load after a redeploy. See
 * webcomponent-bundle.utils.
 *
 * A browser that accepts Brotli gets the bundle the deploy step already compressed, whole, which is smaller
 * than what the `compression` middleware produces on the fly and costs no CPU per request.
 */
export const serveWebcomponentBundle =
	(bundlePath: string, allowOrigin?: string): RequestHandler =>
	(req: Request, res: Response) => {
		const etag = getWebcomponentBundleEtag(bundlePath);

		res.set('Cache-Control', WEBCOMPONENT_BUNDLE_CACHE_CONTROL);

		if (allowOrigin) {
			res.set('Access-Control-Allow-Origin', allowOrigin);
		}

		if (etag) {
			res.set('ETag', etag);

			if (matchesIfNoneMatch(req.headers['if-none-match'], etag)) {
				res.status(304).end();
				return;
			}

			const brotliBundle = downloadsWithBrotli(req) ? readBrotliBundle(bundlePath, etag) : null;

			if (brotliBundle) {
				res.type(path.extname(bundlePath))
					.set('Content-Encoding', 'br')
					.vary('Accept-Encoding')
					.send(brotliBundle);
				return;
			}
		}

		res.sendFile(path.basename(bundlePath), {
			root: path.dirname(bundlePath),
			etag: false,
			cacheControl: false,
			lastModified: false
		});
	};
