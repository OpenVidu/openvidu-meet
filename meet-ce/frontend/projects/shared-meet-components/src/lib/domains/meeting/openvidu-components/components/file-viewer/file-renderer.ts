import {
	afterNextRender,
	DestroyRef,
	Directive,
	ElementRef,
	inject,
	input,
	OnInit,
	output,
	signal
} from '@angular/core';
import { MeetChatFile } from '@openvidu-meet/typings';
import { FILE_CONTENT_SOURCE } from '../../models/file-content-source.model';
import { fileReadProblemOf } from '../../services/chat/chat-files.service';

/**
 * Why the viewer cannot show a file: it is gone, too large to read here, it cannot be read (damaged, locked) or, in an
 * encrypted meeting, it does not decrypt.
 */
export type FileViewerProblem = 'unavailable' | 'too-large' | 'unreadable' | 'undecryptable';

/** The most a Markdown, text or CSV file may weigh to be shown. */
export const MAX_VIEWED_TEXT_BYTES = 2 * 1024 * 1024;

/**
 * What every renderer of the viewer takes: the file and the URL that serves it, and what it says when it cannot show it.
 * In an encrypted meeting the URL serves what cannot be shown as it is, so each renderer reads the file decrypted
 * instead.
 * @internal
 */
/** Focuses an element of the viewer unless the participant has moved the focus out of it, to the chat for example. */
export const focusUnlessElsewhere = (element: HTMLElement): void => {
	const active = (element.getRootNode() as Document | ShadowRoot).activeElement;

	if (!active || active === element.ownerDocument.body || element.closest('.viewer')?.contains(active)) {
		element.focus();
	}
};

@Directive()
export abstract class FileRenderer {
	readonly file = input.required<MeetChatFile>();
	readonly url = input.required<string>();
	readonly failed = output<FileViewerProblem>();

	protected readonly contentSource = inject(FILE_CONTENT_SOURCE);

	constructor() {
		const host: HTMLElement = inject(ElementRef).nativeElement;

		afterNextRender(() => focusUnlessElsewhere(host));
	}

	/** What the viewer says of an error that stopped reading the file. */
	protected problemOf(error: unknown): FileViewerProblem {
		const gone = (error as { status?: number })?.status === 404;

		return fileReadProblemOf(error) ?? (gone ? 'unavailable' : 'unreadable');
	}
}

/**
 * A renderer of a text file: it reads the file as UTF-8 unless its size is over {@link MAX_VIEWED_TEXT_BYTES}, and stops
 * reading at that many bytes whatever the size says, and shows what {@link text} holds.
 * @internal
 */
@Directive({ host: { tabindex: '0' } })
export abstract class TextFileRenderer extends FileRenderer implements OnInit {
	protected readonly text = signal<string | undefined>(undefined);

	private readonly aborted = new AbortController();

	constructor() {
		super();
		inject(DestroyRef).onDestroy(() => this.aborted.abort());
	}

	async ngOnInit(): Promise<void> {
		if (this.file().size > MAX_VIEWED_TEXT_BYTES) {
			this.failed.emit('too-large');
			return;
		}

		try {
			const read = await this.read();

			if ('text' in read) this.text.set(read.text);
			else this.failed.emit(read.problem);
		} catch (error) {
			if (!this.aborted.signal.aborted) this.failed.emit(this.problemOf(error));
		}
	}

	private async read(): Promise<{ text: string } | { problem: FileViewerProblem }> {
		if (this.contentSource.encrypted()) {
			return {
				text: await (await this.contentSource.decryptedBlob(this.file(), undefined, this.aborted.signal)).text()
			};
		}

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
