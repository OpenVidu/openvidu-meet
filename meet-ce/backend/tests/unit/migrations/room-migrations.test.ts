import { describe, expect, it } from '@jest/globals';
import { roomMigrations } from '../../../src/migrations/room-migrations.js';
import { generateSchemaMigrationName } from '../../../src/models/migration.model.js';
import type { MeetRoomDocument } from '../../../src/models/mongoose-schemas/room.schema.js';
import { meetRoomCollectionName } from '../../../src/models/mongoose-schemas/room.schema.js';

describe('room migration v12 to v13 (the meeting a room last ran)', () => {
	const transform = roomMigrations.get(generateSchemaMigrationName(meetRoomCollectionName, 12, 13))!;

	it('leaves the document as it is: a room records its meeting when the next one starts', () => {
		const room = { schemaVersion: 12, roomId: 'room-v12', status: 'active_meeting' } as unknown as MeetRoomDocument;

		const migratedRoom = transform({ ...room });

		expect(migratedRoom).toEqual(room);
		expect(migratedRoom).not.toHaveProperty('meetingId');
	});
});
