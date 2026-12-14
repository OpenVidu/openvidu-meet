import type { SchemaMigrationMap, SchemaTransform } from '../models/migration.model.js';
import { generateSchemaMigrationName } from '../models/migration.model.js';
import type { MeetChatMessageDocument } from '../models/mongoose-schemas/chat-message.schema.js';
import { meetChatMessageCollectionName } from '../models/mongoose-schemas/chat-message.schema.js';

const chatMessageMigrationV1ToV2Name = generateSchemaMigrationName(meetChatMessageCollectionName, 1, 2);

// v2 adds the optional `reactionEntries`: a message stored before it has no reactions, so only the version moves.
const chatMessageMigrationV1ToV2Transform: SchemaTransform<MeetChatMessageDocument> = (message) => message;

const chatMessageMigrationV2ToV3Name = generateSchemaMigrationName(meetChatMessageCollectionName, 2, 3);

// v3 adds `storedDate`, the time the server stored the message at: a message stored before it was dated by that time.
const chatMessageMigrationV2ToV3Transform: SchemaTransform<MeetChatMessageDocument> = (message) => ({
	...message,
	storedDate: message.sendDate
});

/**
 * Schema migrations for MeetChatMessage.
 * Key format: schema_{collection}_v{from}_to_v{to}
 */
export const chatMessageMigrations: SchemaMigrationMap<MeetChatMessageDocument> = new Map([
	[chatMessageMigrationV1ToV2Name, chatMessageMigrationV1ToV2Transform],
	[chatMessageMigrationV2ToV3Name, chatMessageMigrationV2ToV3Transform]
]);
