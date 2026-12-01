import { inject, Service, untracked } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MeetRecordingFilters, MeetRecordingInfo, MeetRecordingsSummary } from '@openvidu-meet/typings';
import { HttpService } from '../../../shared/services/http.service';
import { NavigationService } from '../../../shared/services/navigation.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { TokenStorageService } from '../../../shared/services/token-storage.service';
import { MeetingContextService } from '../../meeting/services/meeting-context.service';
import { RoomMemberContextService } from '../../room-members/services/room-member-context.service';
import { LoggerService } from '../../../shared/services/logger.service';

@Service()
export class RecordingService {
	private httpService = inject(HttpService);
	private navigationService = inject(NavigationService);
	private runtimeConfigService = inject(RuntimeConfigService);
	protected tokenStorageService = inject(TokenStorageService);
	protected roomMemberContextService = inject(RoomMemberContextService);
	protected meetingContextService = inject(MeetingContextService);
	protected dialog = inject(MatDialog);
	protected loggerService = inject(LoggerService);
	protected log = this.loggerService.get('OpenVidu Meet - RecordingManagerService');

	protected readonly RECORDINGS_API = `${HttpService.API_PATH_PREFIX}/recordings`;
	protected readonly INTERNAL_RECORDINGS_API = `${HttpService.INTERNAL_API_PATH_PREFIX}/recordings`;

	/**
	 * Starts recording for a room
	 *
	 * @param roomId - The ID of the room to start recording
	 * @return A promise that resolves to the recording information
	 */
	async startRecording(roomId: string): Promise<MeetRecordingInfo> {
		return this.httpService.postRequest(this.RECORDINGS_API, { roomId });
	}

	/**
	 * Stops recording by recording ID
	 *
	 * @param recordingId - The ID of the recording to stop
	 * @return A promise that resolves to the updated recording information
	 */
	async stopRecording(recordingId?: string): Promise<MeetRecordingInfo> {
		if (!recordingId) {
			throw new Error('Recording ID not found when stopping recording');
		}

		return this.httpService.postRequest(`${this.RECORDINGS_API}/${recordingId}/stop`, {});
	}

	/**
	 * Lists recordings with optional filters for pagination and room ID
	 *
	 * @param filters - Optional filters for pagination and room ID
	 * @return A promise that resolves to an object containing recordings and pagination info
	 */
	async listRecordings(filters?: MeetRecordingFilters): Promise<{
		recordings: MeetRecordingInfo[];
		pagination: {
			isTruncated: boolean;
			nextPageToken?: string;
			maxItems: number;
		};
	}> {
		let path = this.RECORDINGS_API;

		if (filters) {
			const queryParams = new URLSearchParams();

			Object.entries(filters).forEach(([key, value]) => {
				if (value) {
					const stringValue = Array.isArray(value) ? value.join(',') : value.toString();
					queryParams.set(key, stringValue);
				}
			});

			const queryString = queryParams.toString();

			if (queryString) {
				path += `?${queryString}`;
			}
		}

		return this.httpService.getRequest(path);
	}

	/**
	 * Gets the key figures of the recordings the caller can list
	 *
	 * @return A promise that resolves to the recordings summary
	 */
	async getRecordingsSummary(): Promise<MeetRecordingsSummary> {
		return this.httpService.getRequest(`${this.INTERNAL_RECORDINGS_API}/summary`);
	}

	/**
	 * Gets a specific recording by ID
	 *
	 * @param recordingId - The ID of the recording to retrieve
	 * @param recordingSecret - Optional recording secret for accessing the recording
	 * @param headers - Optional additional headers to include in the request
	 * @return A promise that resolves to the recording information
	 */
	async getRecording(
		recordingId: string,
		recordingSecret?: string,
		headers?: Record<string, string>
	): Promise<MeetRecordingInfo> {
		let path = `${this.RECORDINGS_API}/${recordingId}`;

		if (recordingSecret) {
			path += `?recordingSecret=${recordingSecret}`;
		}

		return this.httpService.getRequest(path, headers);
	}

	/**
	 * Checks a recording link's secret and tells what it grants
	 *
	 * @param recordingId - The ID of the recording
	 * @param recordingSecret - The secret of the recording link
	 * @param headers - Optional additional headers to include in the request
	 * @return A promise that resolves to whether the link also downloads the recording or only plays it
	 */
	async getRecordingLink(
		recordingId: string,
		recordingSecret: string,
		headers?: Record<string, string>
	): Promise<{ download: boolean }> {
		const path = `${this.INTERNAL_RECORDINGS_API}/${recordingId}/link?recordingSecret=${recordingSecret}`;
		return this.httpService.getRequest(path, headers);
	}

	/**
	 * Builds the URL of a resource of a recording, carrying the access parameters the server checks
	 * (`recordingSecret`, `accessToken` and `roomMemberToken`)
	 *
	 * @param recordingId - The ID of the recording
	 * @param path - The path of the resource under the recording, without a leading slash (e.g. `media`)
	 * @param recordingSecret - Optional recording secret for accessing the resource
	 * @return The URL to access the resource
	 */
	getRecordingResourceUrl(recordingId: string, path: string, recordingSecret?: string): string {
		const params = this.buildRecordingAccessParams(recordingSecret);
		return this.runtimeConfigService.resolveUrl(
			`${this.RECORDINGS_API}/${recordingId}/${path}?${params.toString()}`
		);
	}

	/**
	 * Gets the media URL for a recording
	 *
	 * @param recordingId - The ID of the recording
	 * @param recordingSecret - Optional recording secret for accessing recording media
	 * @return The URL to access the recording media
	 */
	getRecordingMediaUrl(recordingId: string, recordingSecret?: string): string {
		return this.getRecordingResourceUrl(recordingId, 'media', recordingSecret);
	}

	/**
	 * Builds the URL of the download endpoint for a recording. Downloads no longer reuse the /media
	 * playback URL: the server gates them with the `recordingDownload` permission (playback is
	 * `recordingPlay`), and it can only tell the intent apart on a dedicated endpoint.
	 */
	getRecordingDownloadUrl(recordingId: string, recordingSecret?: string): string {
		return this.getRecordingResourceUrl(recordingId, 'download', recordingSecret);
	}

	private buildRecordingAccessParams(recordingSecret?: string): URLSearchParams {
		const params = new URLSearchParams();

		// If recordingSecret is provided, use it (public/private access mode)
		if (recordingSecret) {
			params.append('recordingSecret', recordingSecret);
		}

		this.appendAccessTokens(params);
		params.append('t', Date.now().toString());
		return params;
	}

	private appendAccessTokens(params: URLSearchParams): void {
		const accessToken = this.tokenStorageService.getAccessToken();

		if (accessToken) {
			params.append('accessToken', accessToken);
		}

		const roomMemberToken = untracked(this.roomMemberContextService.roomMemberToken);

		if (roomMemberToken) {
			params.append('roomMemberToken', roomMemberToken);
		}
	}

	/**
	 * Generates a URL for accessing a recording
	 *
	 * @param recordingId - The ID of the recording
	 * @param privateAccess - Whether the access is private
	 * @return A promise that resolves to an object containing the URL
	 */
	async generateRecordingUrl(recordingId: string, privateAccess: boolean): Promise<{ url: string }> {
		const path = `${this.RECORDINGS_API}/${recordingId}/url?privateAccess=${privateAccess}`;
		return this.httpService.getRequest(path);
	}

	/**
	 * Deletes a recording by ID
	 *
	 * @param recordingId - The ID of the recording to delete
	 * @return A promise that resolves to the deletion response
	 */
	async deleteRecording(recordingId: string): Promise<any> {
		const path = `${this.RECORDINGS_API}/${recordingId}`;
		return this.httpService.deleteRequest(path);
	}

	/**
	 * Bulk deletes recordings by their IDs
	 *
	 * @param recordingIds - An array of recording IDs to delete
	 * @return A promise that resolves to the deletion response
	 */
	async bulkDeleteRecordings(recordingIds: string[]): Promise<{
		message: string;
		deleted: string[];
		failed: { recordingId: string; error: string; message: string }[];
	}> {
		if (recordingIds.length === 0) {
			throw new Error('No recording IDs provided for bulk deletion');
		}

		const path = `${this.RECORDINGS_API}?recordingIds=${recordingIds.join(',')}`;
		return this.httpService.deleteRequest(path);
	}

	/**
	 * Plays a recording by opening the recording route in a new tab
	 *
	 * @param recordingId - The ID of the recording to play
	 * @param recordingSecret - Optional recording secret the new tab opens the recording with
	 */
	async playRecording(recordingId: string, recordingSecret?: string) {
		this.navigationService.openInNewTab(`/recording/${recordingId}`, {
			secret: this.meetingContextService.roomSecret(),
			recordingSecret
		});
	}

	/**
	 * Downloads a recording by creating a link and triggering a click event
	 *
	 * @param recording - The recording information containing the ID and filename
	 * @param recordingSecret - Optional recording secret for accessing the recording
	 */
	downloadRecording(recording: MeetRecordingInfo, recordingSecret?: string): void {
		const recordingUrl = this.getRecordingDownloadUrl(recording.recordingId, recordingSecret);
		const filename = recording.filename || `${recording.recordingId}.mp4`;

		void this.triggerDownload(recordingUrl, filename).catch((error) => {
			this.log.e('Error downloading recording:', error);
		});
	}

	/**
	 * Triggers a browser download for the given URL.
	 *
	 * The `<a download>` attribute is honored only for same-origin URLs. When the
	 * element is embedded as a webcomponent the recording media lives on the
	 * (cross-origin) Meet server and the `/media` endpoint streams it inline, so the
	 * browser would ignore `download` and navigate to the video instead. In that
	 * case fetch the file and download it through a same-origin object URL.
	 */
	private async triggerDownload(url: string, filename: string): Promise<void> {
		if (!this.isCrossOriginUrl(url)) {
			this.clickDownloadLink(url, filename);
			return;
		}

		const response = await fetch(url);

		if (!response.ok) {
			throw new Error(`Download request failed with status ${response.status}`);
		}

		const objectUrl = URL.createObjectURL(await response.blob());
		this.clickDownloadLink(objectUrl, this.filenameFrom(response) ?? filename);

		// Defer revocation so the browser has captured the blob for the download.
		// FIXME: This may lead to increased memory usage if the user triggers many downloads in a short period of time.
		setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
	}

	private filenameFrom(response: Response): string | undefined {
		const header = response.headers.get('Content-Disposition') ?? '';
		const encoded = header.match(/filename\*=[^']*'[^']*'([^;]+)/i)?.[1].trim();

		return encoded ? decodeURIComponent(encoded) : header.match(/filename="?([^";]+)"?/i)?.[1].trim();
	}

	private clickDownloadLink(href: string, filename: string): void {
		const link = document.createElement('a');
		link.href = href;
		link.download = filename;
		link.click();
	}

	private isCrossOriginUrl(url: string): boolean {
		try {
			return new URL(url, window.location.href).origin !== window.location.origin;
		} catch {
			return false;
		}
	}

	/**
	 * Downloads multiple recordings as a ZIP file
	 *
	 * @param recordingIds - An array of recording IDs to download
	 */
	downloadRecordingsAsZip(recordingIds: string[]) {
		if (recordingIds.length === 0) {
			throw new Error('No recordings IDs provided for download');
		}

		const params = new URLSearchParams({ recordingIds: recordingIds.join(',') });
		this.appendAccessTokens(params);

		// Resolve against the Meet server URL for webcomponent embedding (no-op in the SPA).
		const downloadUrl = this.runtimeConfigService.resolveUrl(
			`${this.RECORDINGS_API}/download?${params.toString()}`
		);
		this.clickDownloadLink(downloadUrl, 'recordings.zip');
	}

	/**
	 * Opens a dialog to share a recording
	 *
	 * @param recordingId - The ID of the recording to share
	 * @param hasRecordingAccess - Optional flag indicating the current user is known to have access to this recording
	 * @param recordingSecret - Optional recording secret used to build a shareable recording-view URL
	 *   when the current user cannot request a signed URL from the backend (e.g. anonymous access in
	 *   webcomponent mode, where there are no routes to fall back on)
	 */
	async openShareRecordingDialog(recordingId: string, hasRecordingAccess = false, recordingSecret?: string) {
		const { RecordingShareDialogComponent } =
			await import('../components/recording-share-dialog/recording-share-dialog.component');
		this.dialog.open(RecordingShareDialogComponent, {
			width: '450px',
			data: {
				recordingId,
				hasRecordingAccess,
				recordingSecret
			},
			panelClass: 'ov-meet-dialog'
		});
	}
}
