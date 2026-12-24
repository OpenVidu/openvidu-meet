import { DestroyRef, inject } from '@angular/core';

/**
 * Makes object URLs for blobs that last as long as the component or service that calls it, which revokes them all when
 * it is destroyed, and at once the ones made after that. Call it where `inject()` works.
 * @internal
 */
export const objectUrls = (): ((blob: Blob) => string) => {
	const urls = new Set<string>();
	let destroyed = false;

	inject(DestroyRef).onDestroy(() => {
		destroyed = true;
		urls.forEach((url) => URL.revokeObjectURL(url));
	});

	return (blob) => {
		const url = URL.createObjectURL(blob);

		if (destroyed) {
			URL.revokeObjectURL(url);
		} else {
			urls.add(url);
		}

		return url;
	};
};
