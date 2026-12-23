/**
 * Enum representing the possible status of a recording
 */
export enum RecordingState {
	STARTING = 'STARTING',
	STARTED = 'STARTED',
	STOPPING = 'STOPPING',
	STOPPED = 'STOPPED',
	FAILED = 'FAILED',
	READY = 'READY'
}

/**
 * Interface representing information related to the recording status
 */
export interface RecordingStateInfo {
	id?: string;
	status: RecordingState;
	/**
	 * Time the recording has been running, as a `Date` offset from zero rather than an instant, so
	 * it can be formatted with the `date` pipe. Not the moment the recording started.
	 */
	elapsed?: Date;
	error?: string;
}

/**
 * Interface representing a recording
 */
export interface RecordingInfo {
	id: string;
	roomName: string;
	roomId: string;
	status: RecordingState;
	filename?: string;
	startedAt?: number;
	endedAt?: number;
	duration?: number;
	size?: number;
	location?: string;
	// Frontend only property to mark the recording as deleted
	markedForDeletion?: boolean;
}

/**
 * Interface representing a recording event.
 *
 * Exported because the aliases below name it: a public output typed with an unexported
 * name cannot be emitted into the library's declaration files (TS4029).
 */
export interface RecordingEvent {
	roomName: string;
	recordingId?: string;
}

// Distinct names for the same payload, so each output documents what it emits.
export type RecordingStartRequestedEvent = RecordingEvent;
export type RecordingStopRequestedEvent = RecordingEvent;

export const RECORDING_ID = '[\\w-]+';

/**
 * The id of the recording a link leads to, when it leads to a recording view page of this deployment, by its URL or
 * by its path.
 *
 * @param href - The address of the link
 * @param pageUrl - The absolute URL of the recording view pages of this deployment, ending in `/recording/`
 */
export const recordingIdOfLink = (href: string, pageUrl: string): string | undefined => {
	const pagePath = new URL(pageUrl).pathname;
	const prefix = [pageUrl, pagePath].find((start) => href.startsWith(start));
	const recordingId = prefix && href.slice(prefix.length);
	return recordingId && new RegExp(`^${RECORDING_ID}$`).test(recordingId) ? recordingId : undefined;
};
