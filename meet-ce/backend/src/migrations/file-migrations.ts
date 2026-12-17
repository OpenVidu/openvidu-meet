import type { SchemaMigrationMap } from '../models/migration.model.js';
import type { MeetFileDocument } from '../models/mongoose-schemas/file.schema.js';

/**
 * Schema migrations for MeetFile.
 * Key format: schema_{collection}_v{from}_to_v{to}
 */
export const fileMigrations: SchemaMigrationMap<MeetFileDocument> = new Map([
	// [fileMigrationV1ToV2Name, fileMigrationV1ToV2Transform]
]);
