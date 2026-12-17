import { RecordingHelper } from '../../../../helpers/recording.helper.js';
import type { StorageKeyBuilder } from '../../storage.interface.js';

export class S3KeyBuilder implements StorageKeyBuilder {
	buildBinaryRecordingKey(recordingId: string): string {
		const { roomId, uid } = RecordingHelper.extractInfoFromRecordingId(recordingId);
		return `${this.buildRecordingOutputKey(roomId, `${roomId}--${uid}`)}.mp4`;
	}

	buildRecordingOutputKey(roomId: string, recordingName: string): string {
		return `recordings/${roomId}/${recordingName}`;
	}

	buildFileKey(roomId: string, fileId: string): string {
		return `${this.buildRoomFilesPrefix(roomId)}${fileId}`;
	}

	buildRoomFilesPrefix(roomId: string): string {
		return `files/${roomId}/`;
	}
}
