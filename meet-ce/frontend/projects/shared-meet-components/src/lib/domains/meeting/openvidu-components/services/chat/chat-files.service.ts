import { HttpEventType } from '@angular/common/http';
import { inject, Service, untracked } from '@angular/core';
import {
	MEET_FILE_NAME_HEADER,
	MeetChatFile,
	MeetChatFilesSendRequest,
	MeetChatFilesSendResponse,
	MeetFileLimits
} from '@openvidu-meet/typings';
import { fromEvent, lastValueFrom, mergeMap, takeUntil, throwError } from 'rxjs';
import { FileDownloadService } from '../../../../../shared/services/file-download.service';
import { HttpService } from '../../../../../shared/services/http.service';
import { RuntimeConfigService } from '../../../../../shared/services/runtime-config.service';
import { RoomMemberContextService } from '../../../../room-members/services/room-member-context.service';
import { MeetingContextService } from '../../../services/meeting-context.service';

/** What asking for a file to be saved gave: it was, it is no longer there, or the request failed. */
export type FileDownloadResult = 'saved' | 'unavailable' | 'failed';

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
	 * rejects with an `AbortError`.
	 */
	upload(file: File, onProgress: (loaded: number) => void, signal: AbortSignal): Promise<MeetChatFile> {
		return new Promise((resolve, reject) => {
			const subscription = this.httpService.http
				.post<MeetChatFile>(this.runtimeConfig.resolveUrl(this.path('')), file, {
					headers: {
						'Content-Type': 'application/octet-stream',
						[MEET_FILE_NAME_HEADER]: encodeURIComponent(file.name)
					},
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
	async download({ fileId, name }: MeetChatFile): Promise<FileDownloadResult> {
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

	/** Whether the server still has a file, which a failed request does not say. */
	async isAvailable(fileId: string): Promise<boolean> {
		try {
			return (await this.statusOf(this.fileUrl(fileId))) !== 404;
		} catch {
			return true;
		}
	}

	/** Uploads the preview of an uploaded file that was not sent. Aborting `signal` cuts the request and rejects with an `AbortError`. */
	async uploadPreview(fileId: string, preview: Blob, signal: AbortSignal): Promise<void> {
		signal.throwIfAborted();

		const aborted = fromEvent(signal, 'abort').pipe(mergeMap(() => throwError(() => signal.reason)));

		await lastValueFrom(
			this.httpService.http
				.put(this.runtimeConfig.resolveUrl(this.path(`/${fileId}/preview`)), preview, {
					headers: { 'Content-Type': 'application/octet-stream' }
				})
				.pipe(takeUntil(aborted))
		);
	}

	/** The URL that serves the content of a file, which a media element, an `<img>` or pdf.js can use as it is. */
	fileUrl(fileId: string): string {
		return this.urlOf(`${HttpService.API_PATH_PREFIX}/rooms/${this.roomId()}/files/${fileId}`);
	}

	/** The URL that serves the preview of an image or a PDF, which answers `404` when the file has none. */
	previewUrl(fileId: string): string {
		return this.urlOf(this.path(`/${fileId}/preview`));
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
		return `${HttpService.INTERNAL_API_PATH_PREFIX}/rooms/${this.roomId()}/files${path}`;
	}

	private roomId(): string {
		const roomId = untracked(this.meetingContext.roomId);

		if (!roomId) throw new Error('There is no meeting to share files in');

		return roomId;
	}
}
