import { InjectionToken, Signal } from '@angular/core';
import { MeetChatFile } from '@openvidu-meet/typings';
import type { PdfRangeSource } from '../services/file-viewer/pdfjs.service';

/**
 * Where the renderers of the viewer read the content of the file they show from, which whoever places them provides:
 * the meeting its chat files, the console the files of a room.
 * @internal
 */
export interface FileContentSource {
	/** Whether the URL of a file serves it encrypted, so it is read with {@link decryptedBlob} or {@link pdfRange}. */
	readonly encrypted: Signal<boolean>;
	decryptedBlob(file: MeetChatFile, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Blob>;
	pdfRange(file: MeetChatFile, onError: (error: unknown) => void): PdfRangeSource;
	/** Whether the server still has a file, which a failed request does not say. */
	isAvailable(fileId: string): Promise<boolean>;
}

/**
 * The {@link FileContentSource} of the renderers below it.
 * @internal
 */
export const FILE_CONTENT_SOURCE = new InjectionToken<FileContentSource>('FILE_CONTENT_SOURCE');
