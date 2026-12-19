import { Component, effect, ElementRef, viewChild } from '@angular/core';
import { TextFileRenderer } from '../file-renderer';
import { renderMarkdown } from './markdown';

/**
 * Shows a Markdown file with its format.
 * @internal
 */
@Component({
	selector: 'ov-markdown-viewer',
	template: `<div class="markdown" #content></div>`,
	styleUrl: './markdown-viewer.component.scss'
})
export class MarkdownViewerComponent extends TextFileRenderer {
	private readonly content = viewChild.required<ElementRef<HTMLElement>>('content');

	constructor() {
		super();

		effect(() => {
			const text = this.text();

			if (text === undefined) return;

			try {
				this.content().nativeElement.replaceChildren(renderMarkdown(text));
			} catch {
				this.failed.emit('unreadable');
			}
		});
	}
}
