import { DestroyRef, Directive, inject, input, OnInit, output, signal } from '@angular/core';
import { MeetChatFile } from '@openvidu-meet/typings';

/** Why the viewer cannot show a file: it is gone, too large to read here, or it cannot be read (damaged, locked). */
export type FileViewerProblem = 'unavailable' | 'too-large' | 'unreadable';

/** The most a Markdown, text or CSV file may weigh to be shown. */
export const MAX_VIEWED_TEXT_BYTES = 2 * 1024 * 1024;

/**
 * What every renderer of the viewer takes: the file and the URL that serves it, and what it says when it cannot show it.
 * @internal
 */
@Directive()
export abstract class FileRenderer {
	readonly file = input.required<MeetChatFile>();
	readonly url = input.required<string>();
	readonly failed = output<FileViewerProblem>();
}

/**
 * A renderer of a text file: it reads the file as UTF-8 unless its size is over {@link MAX_VIEWED_TEXT_BYTES}, and stops
 * reading at that many bytes whatever the size says, and shows what {@link text} holds.
 * @internal
 */
@Directive()
export abstract class TextFileRenderer extends FileRenderer implements OnInit {
	protected readonly text = signal<string | undefined>(undefined);

	private readonly aborted = new AbortController();

	constructor() {
		super();
		inject(DestroyRef).onDestroy(() => this.aborted.abort());
	}

	async ngOnInit(): Promise<void> {
		if (this.file().sizeBytes > MAX_VIEWED_TEXT_BYTES) {
			this.failed.emit('too-large');
			return;
		}

		try {
			const read = await this.read();

			if ('text' in read) this.text.set(read.text);
			else this.failed.emit(read.problem);
		} catch {
			if (!this.aborted.signal.aborted) this.failed.emit('unreadable');
		}
	}

	private async read(): Promise<{ text: string } | { problem: FileViewerProblem }> {
		const response = await fetch(this.url(), { signal: this.aborted.signal });

		if (!response.ok) return { problem: response.status === 404 ? 'unavailable' : 'unreadable' };

		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let text = '';
		let bytes = 0;

		for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
			bytes += chunk.value.byteLength;

			if (bytes > MAX_VIEWED_TEXT_BYTES) {
				void reader.cancel();
				return { problem: 'too-large' };
			}

			text += decoder.decode(chunk.value, { stream: true });
		}

		return { text: text + decoder.decode() };
	}
}
