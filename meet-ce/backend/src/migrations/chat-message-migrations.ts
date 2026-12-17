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

const chatMessageMigrationV3ToV4Name = generateSchemaMigrationName(meetChatMessageCollectionName, 3, 4);

// v4 adds the `moderators` channel and puts `channel` in the history indexes: every message already carries `all`, so
// only the version moves, and the indexes are rebuilt at startup.
const chatMessageMigrationV3ToV4Transform: SchemaTransform<MeetChatMessageDocument> = (message) => message;

const chatMessageMigrationV4ToV5Name = generateSchemaMigrationName(meetChatMessageCollectionName, 4, 5);

// v5 adds the optional `files`: a message stored before it carries none, so only the version moves.
const chatMessageMigrationV4ToV5Transform: SchemaTransform<MeetChatMessageDocument> = (message) => message;

/**
 * Schema migrations for MeetChatMessage.
 * Key format: schema_{collection}_v{from}_to_v{to}
 */
export const chatMessageMigrations: SchemaMigrationMap<MeetChatMessageDocument> = new Map([
	[chatMessageMigrationV1ToV2Name, chatMessageMigrationV1ToV2Transform],
	[chatMessageMigrationV2ToV3Name, chatMessageMigrationV2ToV3Transform],
	[chatMessageMigrationV3ToV4Name, chatMessageMigrationV3ToV4Transform],
	[chatMessageMigrationV4ToV5Name, chatMessageMigrationV4ToV5Transform]
]);
