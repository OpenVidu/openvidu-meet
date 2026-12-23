import { Component } from '@angular/core';
import { TextFileRenderer } from '../file-renderer';

/**
 * Shows a text file as it is.
 * @internal
 */
@Component({
	selector: 'ov-text-viewer',
	template: `<pre class="text">{{ text() }}</pre>`,
	styleUrl: '../text-renderer.scss'
})
export class TextViewerComponent extends TextFileRenderer {}
