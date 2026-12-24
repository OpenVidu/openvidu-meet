import { HttpEventType } from '@angular/common/http';
import { inject, Service, untracked } from '@angular/core';
import {
	encryptedFileSize,
	fileExtensionOf,
	MEET_ENCRYPTED_FILE_CHUNK_BYTES,
	MEET_ENCRYPTED_FILE_HEADER_BYTES,
	MEET_FILE_NAME_HEADER,
	MeetChatFile,
	MeetChatFilesSendRequest,
	MeetChatFilesSendResponse,
	MeetFileLimits,
	mimeTypeOfExtension,
	normalizeFileName
} from '@openvidu-meet/typings';
import { fromEvent, lastValueFrom, mergeMap, takeUntil, throwError } from 'rxjs';
import { FileDownloadService } from '../../../../../shared/services/file-download.service';
import { HttpService } from '../../../../../shared/services/http.service';
import { RuntimeConfigService } from '../../../../../shared/services/runtime-config.service';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { MeetingContextService } from '../../../services/meeting-context.service';
import type { PdfRangeSource } from '../file-viewer/pdfjs.service';
import { ChatFileCryptoService, encryptedChunkOffset, SEALED_CHUNK_BYTES } from './chat-file-crypto.service';

/** What asking for a file to be saved gave: it was, it is no longer there, it cannot be decrypted, or the request failed. */
export type FileDownloadResult = 'saved' | 'unavailable' | 'undecryptable' | 'failed';

/** Why a file of an encrypted meeting could not be read: it is gone, or what the server stores is not what its message says. */
export type FileReadProblem = 'unavailable' | 'undecryptable';

/**
 * A file of an encrypted meeting that cannot be read. Anything else a read throws, such as a network failure, is a
 * request that failed and may be made again.
 * @internal
 */
export class FileReadError extends Error {
	constructor(readonly problem: FileReadProblem) {
		super(`The file cannot be read: ${problem}`);
	}
}

/** What stopped a read, if it was not the request failing. */
export const fileReadProblemOf = (error: unknown): FileReadProblem | undefined =>
	error instanceof FileReadError ? error.problem : undefined;

/**
 * The requests the meeting makes about the files of the chat: uploading one, giving some to a message, discarding or
 * deleting them and downloading them, and the limits the deployment sets on them.
 * @internal
 */
@Service()
export class ChatFilesService {
	private readonly httpService = inject(HttpService);
	private readonly runtimeConfig = inject(RuntimeConfigService);
	private readonly meetingContext = inject(MeetingContextService);
	private readonly roomMemberContext = inject(RoomMemberContextService);
	private readonly fileDownload = inject(FileDownloadService);
	private readonly fileCrypto = inject(ChatFileCryptoService);

	/** Whether the files of the meeting are encrypted in the browser, which is how they are uploaded and read. */
	readonly encrypted = this.fileCrypto.enabled;

	private fileLimits?: Promise<MeetFileLimits>;

	/** The limits of the deployment, asked for once: a failed request is asked again the next time. */
	limits(): Promise<MeetFileLimits> {
		this.fileLimits ??= this.httpService
			.getRequest<MeetFileLimits>(`${HttpService.INTERNAL_API_PATH_PREFIX}/config/files`)
			.catch((error) => {
				this.fileLimits = undefined;
				throw error;
			});

		return this.fileLimits;
	}

	/**
	 * Uploads a file, telling how many bytes the server received as it goes. Aborting `signal` cuts the request and
	 * rejects with an `AbortError`. In an encrypted meeting the file is encrypted first, the server never learns its name
	 * and the answer carries the name, type and size the message will hold.
	 */
	async upload(file: File, onProgress: (loaded: number) => void, signal: AbortSignal): Promise<MeetChatFile> {
		if (!this.encrypted()) {
			return this.post(file, { [MEET_FILE_NAME_HEADER]: encodeURIComponent(file.name) }, onProgress, signal);
		}

		const name = normalizeFileName(encodeURIComponent(file.name));
		const meta = { name, mimeType: mimeTypeOfExtension(fileExtensionOf(name)), size: file.size };
		const sealed = await this.fileCrypto.encrypt(file, meta);

		signal.throwIfAborted();

		return { ...(await this.post(sealed, {}, onProgress, signal)), ...meta };
	}

	private post(
		body: Blob,
		headers: Record<string, string>,
		onProgress: (loaded: number) => void,
		signal: AbortSignal
	): Promise<MeetChatFile> {
		return new Promise((resolve, reject) => {
			const subscription = this.httpService.http
				.post<MeetChatFile>(this.runtimeConfig.resolveUrl(this.path('')), body, {
					headers: { 'Content-Type': 'application/octet-stream', ...headers },
					observe: 'events',
					reportProgress: true
				})
				.subscribe({
					next: (event) => {
						if (event.type === HttpEventType.UploadProgress) onProgress(event.loaded);
						else if (event.type === HttpEventType.Response) resolve(event.body!);
					},
					error: reject
				});

			signal.addEventListener(
				'abort',
				() => {
					subscription.unsubscribe();
					reject(new DOMException('Upload aborted', 'AbortError'));
				},
				{ once: true }
			);
		});
	}

	/** Gives uploaded files to a message that is about to be sent; the server answers with them as it knows them. */
	async send(request: MeetChatFilesSendRequest): Promise<MeetChatFile[]> {
		const { files } = await this.httpService.postRequest<MeetChatFilesSendResponse>(this.path('/send'), request);

		return files;
	}

	/** Discards an uploaded file that was not sent. */
	async discard(fileId: string): Promise<void> {
		await this.httpService.deleteRequest(this.path(`/${fileId}`));
	}

	/** Discards every file of the participant that was uploaded and not sent. */
	async discardAll(): Promise<void> {
		await this.httpService.deleteRequest(this.path(''));
	}

	/** Deletes the files of a message, in a room that does not save its chat. */
	async deleteOfMessage(messageId: string): Promise<void> {
		await this.httpService.deleteRequest(this.path(`/messages/${encodeURIComponent(messageId)}`));
	}

	/**
	 * Has the browser save a file of a message. The browser cannot see the answer of a download, so it first asks
	 * for the first byte, which says whether the file is still there.
	 */
	async download(file: MeetChatFile): Promise<FileDownloadResult> {
		if (this.encrypted()) return this.saveDecrypted(file);

		const { fileId, name } = file;
		const url = this.fileUrl(fileId);

		try {
			const status = await this.statusOf(url);

			if (status === 404) return 'unavailable';

			if (status !== 200 && status !== 206) return 'failed';

			await this.fileDownload.download(url, name);

			return 'saved';
		} catch {
			return 'failed';
		}
	}

	/**
	 * The content of a file of an encrypted meeting: it downloads whole, telling how far as it goes, and decrypts. Rejects
	 * with a {@link FileReadError} when the file is gone or cannot be decrypted.
	 */
	async decryptedBlob(
		file: MeetChatFile,
		onProgress?: (fraction: number) => void,
		signal?: AbortSignal
	): Promise<Blob> {
		const stored = await this.fetchWhole(
			this.fileUrl(file.fileId),
			encryptedFileSize(file.size),
			onProgress,
			signal
		);
		const type = mimeTypeOfExtension(fileExtensionOf(file.name));

		return this.undecryptableIfFails(() => this.fileCrypto.decrypt(stored, file, type));
	}

	/** The preview of a file of an encrypted meeting, decrypted; rejects like {@link decryptedBlob}. */
	async decryptedPreview(file: MeetChatFile, signal?: AbortSignal): Promise<Blob> {
		const stored = await this.fetchWhole(this.previewUrl(file.fileId), undefined, undefined, signal);

		return this.undecryptableIfFails(() => this.fileCrypto.decrypt(stored, file, '', 'preview'));
	}

	/**
	 * Where pdf.js reads a PDF of an encrypted meeting from: each range it asks for downloads and decrypts only the chunks
	 * that cover it. `onError` hears what stopped a read, which is a {@link FileReadError} when the file is gone or does not
	 * decrypt.
	 */
	pdfRange(file: MeetChatFile, onError: (error: unknown) => void): PdfRangeSource {
		const url = this.fileUrl(file.fileId);
		const total = encryptedFileSize(file.size);
		let opening: ReturnType<ChatFileCryptoService['reader']> | undefined;

		const reader = async (signal: AbortSignal) => {
			const { bytes, totalBytes } = await this.fetchRange(url, 0, MEET_ENCRYPTED_FILE_HEADER_BYTES - 1, signal);

			if (totalBytes !== total) throw new FileReadError('undecryptable');

			return this.undecryptableIfFails(() => this.fileCrypto.reader(bytes, total, file));
		};

		return {
			length: file.size,
			onError,
			read: async (begin, end, signal) => {
				opening ??= reader(signal);
				opening.catch(() => (opening = undefined));

				const open = await opening;
				const first = Math.floor(begin / MEET_ENCRYPTED_FILE_CHUNK_BYTES);
				const last = Math.floor((end - 1) / MEET_ENCRYPTED_FILE_CHUNK_BYTES);
				const from = encryptedChunkOffset(first);
				const to = Math.min(encryptedChunkOffset(last + 1), total) - 1;
				const { bytes } = await this.fetchRange(url, from, to, signal);

				if (bytes.length !== to - from + 1) throw new FileReadError('undecryptable');

				const plain = await this.undecryptableIfFails(async () => {
					const chunks: Uint8Array[] = [];

					for (let index = first; index <= last; index++) {
						const start = encryptedChunkOffset(index) - from;

						chunks.push(await open.chunk(index, bytes.subarray(start, start + SEALED_CHUNK_BYTES)));
					}

					return new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
				});
				const offset = first * MEET_ENCRYPTED_FILE_CHUNK_BYTES;

				return plain.subarray(begin - offset, end - offset);
			}
		};
	}

	/** Whether the server still has a file, which a failed request does not say. */
	async isAvailable(fileId: string): Promise<boolean> {
		try {
			return (await this.statusOf(this.fileUrl(fileId))) !== 404;
		} catch {
			return true;
		}
	}

	/**
	 * Uploads the preview of an uploaded file that was not sent, encrypted in an encrypted meeting. Aborting `signal` cuts
	 * the request and rejects with an `AbortError`.
	 */
	async uploadPreview(file: MeetChatFile, preview: Blob, signal: AbortSignal): Promise<void> {
		signal.throwIfAborted();

		const body = this.encrypted() ? await this.fileCrypto.encrypt(preview, file, 'preview') : preview;

		signal.throwIfAborted();

		const aborted = fromEvent(signal, 'abort').pipe(mergeMap(() => throwError(() => signal.reason)));

		await lastValueFrom(
			this.httpService.http
				.put(this.runtimeConfig.resolveUrl(this.path(`/${file.fileId}/preview`)), body, {
					headers: { 'Content-Type': 'application/octet-stream' }
				})
				.pipe(takeUntil(aborted))
		);
	}

	/** The URL that serves the content of a file, which a media element, an `<img>` or pdf.js can use as it is. */
	fileUrl(fileId: string): string {
		return this.urlOf(
			`${HttpService.API_PATH_PREFIX}/rooms/${this.roomId()}/chat/files/${encodeURIComponent(fileId)}`
		);
	}

	/** The URL that serves the preview of an image or a PDF, which answers `404` when the file has none. */
	previewUrl(fileId: string): string {
		return this.urlOf(this.path(`/${encodeURIComponent(fileId)}/preview`));
	}

	private async saveDecrypted(file: MeetChatFile): Promise<FileDownloadResult> {
		try {
			this.fileDownload.save(await this.decryptedBlob(file), file.name);

			return 'saved';
		} catch (error) {
			return fileReadProblemOf(error) ?? 'failed';
		}
	}

	private async undecryptableIfFails<T>(decrypt: () => Promise<T>): Promise<T> {
		try {
			return await decrypt();
		} catch {
			throw new FileReadError('undecryptable');
		}
	}

	/** Downloads a stored file whole, telling the fraction of `expectedBytes` received; it must be that long when given. */
	private async fetchWhole(
		url: string,
		expectedBytes: number | undefined,
		onProgress: ((fraction: number) => void) | undefined,
		signal: AbortSignal | undefined
	): Promise<Uint8Array> {
		const response = await fetch(url, { signal });

		this.throwUnlessOk(response);

		const reader = response.body!.getReader();
		const parts: Uint8Array<ArrayBuffer>[] = [];
		let received = 0;

		for (let part = await reader.read(); !part.done; part = await reader.read()) {
			received += part.value.length;

			if (expectedBytes !== undefined && received > expectedBytes) {
				void reader.cancel();
				throw new FileReadError('undecryptable');
			}

			parts.push(part.value);

			if (expectedBytes) onProgress?.(received / expectedBytes);
		}

		if (expectedBytes !== undefined && received !== expectedBytes) throw new FileReadError('undecryptable');

		return new Uint8Array(await new Blob(parts).arrayBuffer());
	}

	/** Downloads the bytes `from` to `to` of a stored file, and its whole length as the server says it. */
	private async fetchRange(
		url: string,
		from: number,
		to: number,
		signal: AbortSignal
	): Promise<{ bytes: Uint8Array; totalBytes: number }> {
		const response = await fetch(url, { headers: { Range: `bytes=${from}-${to}` }, signal });

		this.throwUnlessOk(response);

		return {
			bytes: new Uint8Array(await response.arrayBuffer()),
			totalBytes: Number(response.headers.get('Content-Range')?.split('/')[1])
		};
	}

	private throwUnlessOk(response: Response): void {
		if (response.status === 404) throw new FileReadError('unavailable');

		if (!response.ok) throw new Error(`The server answered ${response.status}`);
	}

	/** What the server answers to the first byte of a file. */
	private async statusOf(url: string): Promise<number> {
		return (await fetch(url, { headers: { Range: 'bytes=0-0' } })).status;
	}

	private urlOf(path: string): string {
		const token = untracked(this.roomMemberContext.roomMemberToken);
		const query = token ? `?${new URLSearchParams({ roomMemberToken: token })}` : '';

		return this.runtimeConfig.resolveUrl(`${path}${query}`);
	}

	private path(path: string): string {
		return `${HttpService.INTERNAL_API_PATH_PREFIX}/meetings/${this.roomId()}/chat/files${path}`;
	}

	private roomId(): string {
		const roomId = untracked(this.meetingContext.roomId);

		if (!roomId) throw new Error('There is no meeting to share files in');

		return roomId;
	}
}
