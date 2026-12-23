import { Service } from '@angular/core';

/**
 * Hands a file the server streams to the browser, which saves it under the name given.
 */
@Service()
export class FileDownloadService {
	/**
	 * Triggers a browser download for the given URL.
	 *
	 * The `<a download>` attribute is honored only for same-origin URLs. When the element is embedded as a
	 * webcomponent the file lives on the (cross-origin) Meet server, so the browser would ignore `download` and
	 * navigate to it instead. In that case fetch the file and download it through a same-origin object URL.
	 */
	async download(url: string, filename: string): Promise<void> {
		if (!this.isCrossOriginUrl(url)) {
			this.clickLink(url, filename);
			return;
		}

		const response = await fetch(url);

		if (!response.ok) {
			throw new Error(`Download request failed with status ${response.status}`);
		}

		this.save(await response.blob(), this.filenameFrom(response) ?? filename);
	}

	/** Saves a blob the browser holds as `filename`. */
	save(blob: Blob, filename: string): void {
		const objectUrl = URL.createObjectURL(blob);

		this.clickLink(objectUrl, filename);

		// Defer revocation so the browser has captured the blob for the download.
		// FIXME: This may lead to increased memory usage if the user triggers many downloads in a short period of time.
		setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
	}

	/** Clicks a link to `href` that saves what it serves as `filename`. */
	clickLink(href: string, filename: string): void {
		const link = document.createElement('a');
		link.href = href;
		link.download = filename;
		link.click();
	}

	private filenameFrom(response: Response): string | undefined {
		const header = response.headers.get('Content-Disposition') ?? '';
		const encoded = header.match(/filename\*=[^']*'[^']*'([^;]+)/i)?.[1].trim();

		return encoded ? decodeURIComponent(encoded) : header.match(/filename="?([^";]+)"?/i)?.[1].trim();
	}

	private isCrossOriginUrl(url: string): boolean {
		try {
			return new URL(url, window.location.href).origin !== window.location.origin;
		} catch {
			return false;
		}
	}
}
