import { describe, expect, it } from '@jest/globals';
import { MeetParticipantType } from '@openvidu-meet/typings';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import { chatMessageMigrations } from '../../../src/migrations/chat-message-migrations.js';
import { generateSchemaMigrationName } from '../../../src/models/migration.model.js';
import type { MeetChatMessageDocument } from '../../../src/models/mongoose-schemas/chat-message.schema.js';
import { meetChatMessageCollectionName } from '../../../src/models/mongoose-schemas/chat-message.schema.js';

describe('chat message migrations', () => {
	it('moves a message stored before reactions to the current version without giving it reactions', () => {
		const transform = chatMessageMigrations.get(generateSchemaMigrationName(meetChatMessageCollectionName, 1, 2))!;
		const messageV1 = {
			schemaVersion: 1,
			roomId: 'room-1',
			meetingId: 'RM_1',
			messageId: 'id-1',
			channel: 'all',
			sendDate: 9000,
			meetingStartDate: 5000,
			text: 'hello',
			participant: { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER }
		} as MeetChatMessageDocument;

		expect(transform({ ...messageV1 })).toEqual(messageV1);
	});

	it('dates a message stored before `storedDate` by its send date, keeping the rest of the document', () => {
		const transform = chatMessageMigrations.get(generateSchemaMigrationName(meetChatMessageCollectionName, 2, 3))!;
		const messageV2 = {
			schemaVersion: 2,
			roomId: 'room-1',
			meetingId: 'RM_1',
			messageId: 'id-1',
			channel: 'all',
			sendDate: 9000,
			meetingStartDate: 5000,
			text: 'hello',
			participant: { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER }
		} as MeetChatMessageDocument;

		expect(transform({ ...messageV2 })).toEqual({ ...messageV2, storedDate: 9000 });
	});

	it('moves a message stored before the moderators chat to the current version, which only adds a value of `channel`, unchanged', () => {
		const transform = chatMessageMigrations.get(generateSchemaMigrationName(meetChatMessageCollectionName, 3, 4))!;
		const messageV3 = {
			schemaVersion: 3,
			roomId: 'room-1',
			meetingId: 'RM_1',
			messageId: 'id-1',
			channel: 'all',
			sendDate: 9000,
			storedDate: 9000,
			meetingStartDate: 5000,
			text: 'hello',
			participant: { participantIdentity: 'alice', participantName: 'Alice', type: MeetParticipantType.USER }
		} as MeetChatMessageDocument;

		expect(transform({ ...messageV3 })).toEqual(messageV3);
	});

	it('has a step for every version up to the current one', () => {
		const steps = Array.from({ length: INTERNAL_CONFIG.CHAT_MESSAGE_SCHEMA_VERSION - 1 }, (_, index) =>
			generateSchemaMigrationName(meetChatMessageCollectionName, index + 1, index + 2)
		);

		expect([...chatMessageMigrations.keys()]).toEqual(steps);
	});
});
