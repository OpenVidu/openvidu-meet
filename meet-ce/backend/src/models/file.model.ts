import type { MeetChatChannel, MeetChatFile } from '@openvidu-meet/typings';

/**
 * A file uploaded to the chat of a meeting. Its content lives in the blob storage under
 * `StorageKeyBuilder.buildFileKey(roomId, fileId)`; the name never reaches a storage key.
 */
export interface MeetFile {
	fileId: string;
	roomId: string;
	/** The LiveKit sid of the meeting it was uploaded in. */
	meetingId: string;
	participant: { participantIdentity: string; participantName: string };
	name: string;
	mimeType: string;
	sizeBytes: number;
	/** Set when its content is stored. */
	uploadDate?: number;
	/** Set when it is sent in a message. */
	messageId?: string;
	channel?: MeetChatChannel;
	/** True once the saved chat lists it: it then outlives its meeting. */
	kept: boolean;
	/** True while it is being deleted: no longer served. */
	deleting?: boolean;
}

/** The participant of a meeting an upload belongs to. */
export interface MeetFileOwner {
	roomId: string;
	meetingId: string;
	participantIdentity: string;
}

/** The file as a chat message lists it. */
export const toChatFile = ({ fileId, name, mimeType, sizeBytes }: MeetFile): MeetChatFile => ({
	fileId,
	name,
	mimeType,
	sizeBytes
});
