import { HttpErrorResponse } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import {
	MeetChatFile,
	MeetChatFileFilters,
	MeetChatFilesBulkDeleteResponse,
	MeetChatFilesPage,
	MeetChatMessage
} from '@openvidu-meet/typings';
import { lastValueFrom } from 'rxjs';
import { FileDownloadService } from '../../../shared/services/file-download.service';
import { HttpService } from '../../../shared/services/http.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { TokenStorageService } from '../../../shared/services/token-storage.service';
import { appendQuery } from '../../../shared/utils/url.utils';

/** The files of the saved chat of a room, as whoever manages the room reviews, downloads and deletes them. */
@Service()
export class RoomFilesService {
	protected readonly httpService = inject(HttpService);
	protected readonly runtimeConfig = inject(RuntimeConfigService);
	protected readonly tokenStorage = inject(TokenStorageService);
	protected readonly fileDownload = inject(FileDownloadService);

	listFiles(roomId: string, filters: MeetChatFileFilters = {}): Promise<MeetChatFilesPage> {
		const params = Object.fromEntries(Object.entries(filters).map(([key, value]) => [key, value?.toString()]));

		return this.httpService.getRequest(appendQuery(this.path(roomId), params));
	}

	deleteFile(roomId: string, fileId: string): Promise<MeetChatMessage> {
		return this.httpService.deleteRequest(this.filePath(roomId, fileId));
	}

	/** Rejects when any file could not be deleted, with the same body in the error. */
	bulkDeleteFiles(roomId: string, fileIds: string[]): Promise<MeetChatFilesBulkDeleteResponse> {
		return this.httpService.deleteRequest(appendQuery(this.path(roomId), { fileIds: fileIds.join(',') }));
	}

	/** The URL that serves the content of a file, which a media element, an `<img>` or pdf.js can use as it is. */
	fileUrl(roomId: string, fileId: string): string {
		return this.authorizedUrl(this.filePath(roomId, fileId));
	}

	/**
	 * Whether the server still has a file, which a failed request does not say. Asked through the interceptors, so an
	 * expired access token is renewed here: whoever follows a {@link fileUrl} cannot renew it.
	 */
	async isAvailable(roomId: string, fileId: string): Promise<boolean> {
		const url = this.runtimeConfig.resolveUrl(this.filePath(roomId, fileId));
		const options = { headers: { Range: 'bytes=0-0' }, responseType: 'blob' as const };

		try {
			await lastValueFrom(this.httpService.http.get(url, options));

			return true;
		} catch (error) {
			return (error as HttpErrorResponse).status !== 404;
		}
	}

	download(roomId: string, { fileId, name }: Pick<MeetChatFile, 'fileId' | 'name'>): Promise<void> {
		return this.fileDownload.download(this.fileUrl(roomId, fileId), name);
	}

	/** Has the browser save several files of the room as one ZIP. */
	downloadAsZip(roomId: string, fileIds: string[]): void {
		const url = this.authorizedUrl(this.path(roomId, '/download'), { fileIds: fileIds.join(',') });

		this.fileDownload.clickLink(url, 'files.zip');
	}

	private authorizedUrl(path: string, params: Record<string, string> = {}): string {
		const accessToken = this.tokenStorage.getAccessToken() ?? undefined;

		return this.runtimeConfig.resolveUrl(appendQuery(path, { ...params, accessToken }));
	}

	private path(roomId: string, rest = ''): string {
		return `${HttpService.API_PATH_PREFIX}/rooms/${encodeURIComponent(roomId)}/chat/files${rest}`;
	}

	private filePath(roomId: string, fileId: string): string {
		return this.path(roomId, `/${encodeURIComponent(fileId)}`);
	}
}
