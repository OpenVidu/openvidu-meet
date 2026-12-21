import { Pipe, PipeTransform } from '@angular/core';
import { RECORDING_ID } from '../models/recording.model';

/**
 * Turns the paths of recording view pages in a message, already as HTML with its links found, into links.
 *
 * @internal
 */
@Pipe({ name: 'recordingLinks' })
export class RecordingLinksPipe implements PipeTransform {
	/**
	 * @param html - The message as HTML
	 * @param pageUrl - The absolute URL of the recording view pages of this deployment, ending in `/recording/`
	 */
	transform(html: string, pageUrl: string): string {
		const pagePath = new URL(pageUrl).pathname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		return html.replace(
			new RegExp(`(^|\\s)(${pagePath})(${RECORDING_ID})(?=\\s|$)`, 'g'),
			(_match, space: string, path: string, recordingId: string) =>
				`${space}<a href="${pageUrl}${recordingId}" target="_blank" rel="noopener noreferrer">${path}${recordingId}</a>`
		);
	}
}
