import { beforeAll, describe, expect, it } from '@jest/globals';
import { MeetRecordingLayout } from '@openvidu-meet/typings';
import type { Schema } from 'mongoose';
import type { z } from 'zod';
import { configureZodErrorMessages } from '../../../src/config/zod-config.js';
import { MeetRecordingModel } from '../../../src/models/mongoose-schemas/recording.schema.js';
import { MeetRoomModel } from '../../../src/models/mongoose-schemas/room.schema.js';
import { RecordingLayouts } from '../../../src/models/recording-layout.model.js';
import { BroadcastConfigSchema } from '../../../src/models/zod-schemas/broadcast.schema.js';
import { StartRecordingReqSchema } from '../../../src/models/zod-schemas/recording.schema.js';
import { RoomOptionsSchema } from '../../../src/models/zod-schemas/room.schema.js';

const issues = (schema: z.ZodType, input: unknown): string[] => {
	const result = schema.safeParse(input);

	return result.success ? [] : result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
};

interface ValidatedPath {
	doValidateSync(value: unknown, scope: unknown): Error | undefined;
}

const layoutPathOf = (schema: Schema, ...subdocuments: string[]) => {
	const owner = subdocuments.reduce(
		(current, name) => (current.path(name) as unknown as { schema: Schema }).schema,
		schema
	);
	return owner.path('layout') as unknown as ValidatedPath;
};

const roomRecordingLayout = () => layoutPathOf(MeetRoomModel.schema, 'config', 'recording');
const roomBroadcastLayout = () => layoutPathOf(MeetRoomModel.schema, 'config', 'broadcast');
const storedRecordingLayout = () => layoutPathOf(MeetRecordingModel.schema);

const registered = 'registered-layout';
const unregistered = 'unregistered-layout';

beforeAll(() => {
	configureZodErrorMessages();
});

describe('RecordingLayouts', () => {
	it('starts with the layouts of MeetRecordingLayout', () => {
		expect(RecordingLayouts.values()).toEqual(['grid', 'speaker', 'single-speaker']);
		expect(RecordingLayouts.has(MeetRecordingLayout.GRID)).toBe(true);
		expect(RecordingLayouts.has(unregistered)).toBe(false);
		expect(RecordingLayouts.has(undefined)).toBe(false);
	});

	it('knows a layout from the moment it is registered', () => {
		RecordingLayouts.register(registered);

		expect(RecordingLayouts.has(registered)).toBe(true);
		expect(RecordingLayouts.values()).toContain(registered);
	});
});

describe('the recording layout of a request', () => {
	beforeAll(() => RecordingLayouts.register(registered));

	it('is refused with the message it always had when it is not registered', () => {
		const config = { recording: { enabled: true, layout: unregistered } };

		expect(issues(StartRecordingReqSchema, { roomId: 'room-1', config: { layout: unregistered } })).toEqual([
			`config.layout: Invalid enum value. Expected 'grid' | 'speaker' | 'single-speaker' | '${registered}', received '${unregistered}'`
		]);
		expect(issues(RoomOptionsSchema, { config })).toEqual([
			`config.recording.layout: Invalid enum value. Expected 'grid' | 'speaker' | 'single-speaker' | '${registered}', received '${unregistered}'`
		]);
	});

	it('is refused like any enum value when it is not a string', () => {
		expect(issues(StartRecordingReqSchema, { roomId: 'room-1', config: { layout: 3 } })).toEqual([
			`config.layout: Invalid enum value. Expected 'grid' | 'speaker' | 'single-speaker' | '${registered}', received '3'`
		]);
	});

	it('is accepted and kept when it is registered', () => {
		expect(StartRecordingReqSchema.parse({ roomId: 'room-1', config: { layout: registered } })).toEqual({
			roomId: 'room-1',
			config: { layout: registered }
		});
		expect(
			RoomOptionsSchema.parse({ config: { recording: { enabled: true, layout: registered } } }).config?.recording
		).toMatchObject({ layout: registered });
	});

	it('stays closed for the broadcast of a room', () => {
		expect(issues(BroadcastConfigSchema, { enabled: false, layout: registered })).toEqual([
			`layout: Invalid enum value. Expected 'grid' | 'speaker' | 'single-speaker', received '${registered}'`
		]);
	});
});

describe('the recording layout a document stores', () => {
	beforeAll(() => RecordingLayouts.register(registered));

	it.each([
		['the recording config of a room', roomRecordingLayout],
		['a recording', storedRecordingLayout]
	])('in %s is refused when it is not registered and accepted when it is', (_name, layoutPath) => {
		expect(layoutPath().doValidateSync(unregistered, {})).toMatchObject({
			message: `\`${unregistered}\` is not a valid enum value for path \`layout\`.`
		});
		expect(layoutPath().doValidateSync(MeetRecordingLayout.GRID, {})).toBeUndefined();
		expect(layoutPath().doValidateSync(registered, {})).toBeUndefined();
	});

	it('in the broadcast config of a room stays closed', () => {
		expect(roomBroadcastLayout().doValidateSync(registered, {})).toBeInstanceOf(Error);
		expect(roomBroadcastLayout().doValidateSync(MeetRecordingLayout.GRID, {})).toBeUndefined();
	});

	it('is stored as given by a recording that names a registered layout, with no encoding', async () => {
		const recording = new MeetRecordingModel({
			recordingId: 'room-1--EG_1--uid1',
			roomId: 'room-1',
			roomName: 'Room 1',
			roomOwner: 'admin',
			roomUserAccess: false,
			status: 'complete',
			layout: registered,
			accessSecrets: { public: 'a', private: 'b', publicPlay: 'c', privatePlay: 'd' }
		});

		await expect(recording.validate()).resolves.toBeUndefined();
		expect(recording.layout).toBe(registered);
		expect(recording.encoding).toBeUndefined();
	});
});
