import { describe, expect, it } from '@jest/globals';
import {
	MEET_PERMISSION_KEYS,
	MEET_RECORDING_SORT_FIELDS,
	MEET_ROOM_MEMBER_SORT_FIELDS,
	MEET_ROOM_SORT_FIELDS,
	MEET_USER_SORT_FIELDS
} from '@openvidu-meet/typings';
import type { Schema } from 'mongoose';
import { MeetApiKeyModel } from '../../../src/models/mongoose-schemas/api-key.schema.js';
import { MeetChatMessageModel } from '../../../src/models/mongoose-schemas/chat-message.schema.js';
import { MeetFileModel } from '../../../src/models/mongoose-schemas/file.schema.js';
import { MeetGlobalConfigModel } from '../../../src/models/mongoose-schemas/global-config.schema.js';
import { MeetRecordingModel } from '../../../src/models/mongoose-schemas/recording.schema.js';
import { MeetRoomMemberModel } from '../../../src/models/mongoose-schemas/room-member.schema.js';
import { MeetRoomModel } from '../../../src/models/mongoose-schemas/room.schema.js';
import { MeetUserModel } from '../../../src/models/mongoose-schemas/user.schema.js';
import { MeetWebhookModel } from '../../../src/models/mongoose-schemas/webhook.schema.js';

/**
 * Mongoose drops what a schema does not declare and defaults what it does not require, both without
 * a word, so a field lost from a schema or a `required` flag flipped reads as "the caller did not
 * send it". These tests pin what each collection stores, which of it a document cannot be without,
 * and the indexes the list endpoints sort and filter on.
 */

const describePaths = (schema: Schema, prefix = ''): Record<string, string> =>
	Object.entries(schema.paths).reduce<Record<string, string>>((paths, [name, type]) => {
		const path = `${prefix}${name}`;
		const declaration = type as unknown as { isRequired?: boolean; instance?: string; schema?: Schema };
		paths[path] = `${declaration.instance ?? 'Unknown'}${declaration.isRequired ? ' required' : ''}`;
		const subSchema = declaration.schema;

		if (subSchema) {
			Object.assign(paths, describePaths(subSchema, `${path}.`));
		}

		return paths;
	}, {});

const permissionPaths = (prefix: string, declaration: string): Record<string, string> =>
	Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [`${prefix}.${key}`, declaration]));

const roomPaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	broadcastDestinationUrls: 'Mixed required',
	roomId: 'String required',
	roomName: 'String required',
	owner: 'String required',
	creationDate: 'Number required',
	autoDeletionDate: 'Number',
	autoDeletionPolicy: 'Embedded',
	'autoDeletionPolicy.withMeeting': 'String required',
	'autoDeletionPolicy.withRecordings': 'String required',
	config: 'Embedded required',
	'config.maxParticipants': 'Number',
	'config.maxDurationMinutes': 'Number',
	'config.initialAudioActive': 'Boolean',
	'config.initialVideoActive': 'Boolean',
	'config.chat': 'Embedded required',
	'config.chat.enabled': 'Boolean required',
	'config.chat.persist': 'Boolean required',
	'config.chat.history': 'String required',
	'config.recording': 'Embedded required',
	'config.recording.enabled': 'Boolean required',
	'config.recording.autoStart': 'String',
	'config.recording.layout': 'String required',
	'config.recording.encoding': 'Mixed required',
	'config.broadcast': 'Embedded required',
	'config.broadcast.enabled': 'Boolean required',
	'config.broadcast.layout': 'String required',
	'config.broadcast.encoding': 'Mixed required',
	'config.broadcast.destinations': 'Array required',
	'config.broadcast.destinations.id': 'String required',
	'config.broadcast.destinations.name': 'String required',
	'config.broadcast.destinations.url': 'String required',
	'config.virtualBackground': 'Embedded required',
	'config.virtualBackground.enabled': 'Boolean required',
	'config.e2ee': 'Embedded required',
	'config.e2ee.enabled': 'Boolean required',
	'config.file': 'Embedded required',
	'config.file.enabled': 'Boolean required',
	'config.captions': 'Embedded required',
	'config.captions.enabled': 'Boolean required',
	'config.raiseHand': 'Embedded required',
	'config.raiseHand.enabled': 'Boolean required',
	'config.reactions': 'Embedded required',
	'config.reactions.enabled': 'Boolean required',
	roles: 'Embedded required',
	'roles.moderator.permissions': 'Embedded required',
	...permissionPaths('roles.moderator.permissions', 'Boolean required'),
	'roles.speaker.permissions': 'Embedded required',
	...permissionPaths('roles.speaker.permissions', 'Boolean required'),
	access: 'Embedded required',
	'access.anonymous.moderator.enabled': 'Boolean required',
	'access.anonymous.moderator.url': 'String required',
	'access.anonymous.speaker.enabled': 'Boolean required',
	'access.anonymous.speaker.url': 'String required',
	'access.anonymous.recording.enabled': 'Boolean required',
	'access.anonymous.recording.url': 'String required',
	'access.user.enabled': 'Boolean required',
	'access.user.url': 'String required',
	'access.lock': 'Embedded required',
	'access.lock.enabled': 'Boolean required',
	'access.lock.message': 'String',
	status: 'String required',
	rolesUpdatedAt: 'Number required',
	meetingEndAction: 'String required',
	meetingId: 'String'
};

const roomMemberPaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	memberId: 'String required',
	roomId: 'String required',
	type: 'String required',
	name: 'String required',
	membershipDate: 'Number required',
	accessUrl: 'String required',
	baseRole: 'String required',
	customPermissions: 'Embedded',
	...permissionPaths('customPermissions', 'Boolean'),
	effectivePermissions: 'Embedded required',
	...permissionPaths('effectivePermissions', 'Boolean required'),
	permissionsUpdatedAt: 'Number required'
};

const recordingPaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	recordingId: 'String required',
	roomId: 'String required',
	roomName: 'String required',
	roomOwner: 'String required',
	roomUserAccess: 'Boolean required',
	status: 'String required',
	layout: 'String required',
	encoding: 'Mixed',
	filename: 'String',
	startDate: 'Number',
	endDate: 'Number',
	duration: 'Number',
	size: 'Number',
	errorCode: 'Number',
	error: 'String',
	details: 'String',
	'accessSecrets.public': 'String required',
	'accessSecrets.private': 'String required',
	'accessSecrets.publicPlay': 'String required',
	'accessSecrets.privatePlay': 'String required'
};

const userPaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	userId: 'String required',
	name: 'String required',
	registrationDate: 'Number required',
	role: 'String required',
	roleUpdatedAt: 'Number required',
	passwordHash: 'String required',
	mustChangePassword: 'Boolean required'
};

const apiKeyPaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	key: 'String required',
	creationDate: 'Number required'
};

const globalConfigPaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	securityConfig: 'Embedded required',
	'securityConfig.authentication': 'Embedded required',
	'securityConfig.authentication.oauthProviders': 'Array required',
	'securityConfig.authentication.oauthProviders.provider': 'String required',
	'securityConfig.authentication.oauthProviders.clientId': 'String required',
	'securityConfig.authentication.oauthProviders.clientSecret': 'String required',
	'securityConfig.authentication.oauthProviders.redirectUri': 'String required',
	roomsConfig: 'Embedded required',
	'roomsConfig.appearance': 'Embedded required',
	'roomsConfig.appearance.themes': 'Array required',
	'roomsConfig.appearance.themes.name': 'String required',
	'roomsConfig.appearance.themes.enabled': 'Boolean required',
	'roomsConfig.appearance.themes.baseTheme': 'String required',
	'roomsConfig.appearance.themes.backgroundColor': 'String',
	'roomsConfig.appearance.themes.primaryColor': 'String',
	'roomsConfig.appearance.themes.secondaryColor': 'String',
	'roomsConfig.appearance.themes.accentColor': 'String',
	'roomsConfig.appearance.themes.surfaceColor': 'String'
};

const webhookPaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	webhookId: 'String required',
	url: 'String required',
	events: 'Array',
	roomId: 'String',
	enabled: 'Boolean required',
	creationDate: 'Number required'
};

const chatMessagePaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	roomId: 'String required',
	meetingId: 'String required',
	messageId: 'String required',
	channel: 'String required',
	sendDate: 'Number required',
	storedDate: 'Number required',
	editDate: 'Number',
	deleteDate: 'Number',
	'deletedBy.participantIdentity': 'String',
	'deletedBy.participantName': 'String',
	'deletedBy.type': 'String',
	meetingStartDate: 'Number required',
	text: 'String required',
	'sender.participantIdentity': 'String',
	'sender.participantName': 'String',
	'sender.type': 'String required',
	reactionEntries: 'Array',
	'reactionEntries.reaction': 'String required',
	'replyTo.messageId': 'String',
	'replyTo.participantIdentity': 'String',
	mentions: 'Array',
	'mentions.type': 'String required',
	'mentions.participantIdentity': 'String',
	'mentions.participantName': 'String',
	'reactionEntries.participantIdentity': 'String required',
	'reactionEntries.participantName': 'String',
	files: 'Array',
	'files.fileId': 'String required',
	'files.name': 'String required',
	'files.mimeType': 'String required',
	'files.size': 'Number required',
	'files.deleteDate': 'Number'
};

const filePaths = {
	_id: 'ObjectId',
	schemaVersion: 'Number required',
	fileId: 'String required',
	roomId: 'String required',
	meetingId: 'String required',
	'sender.participantIdentity': 'String required',
	'sender.participantName': 'String required',
	name: 'String required',
	mimeType: 'String required',
	size: 'Number required',
	uploadDate: 'Number',
	messageId: 'String',
	channel: 'String',
	kept: 'Boolean required',
	deleting: 'Boolean'
};

const schemas: [string, { schema: Schema; modelName: string }, Record<string, string>, unknown[]][] = [
	[
		'MeetRoom',
		MeetRoomModel,
		roomPaths,
		[
			[{ roomId: 1 }, { unique: true }],
			[{ creationDate: -1, _id: -1 }, {}],
			[{ roomId: 1, creationDate: -1, _id: -1 }, {}],
			[{ roomName: 1, creationDate: -1, _id: -1 }, {}],
			[{ roomName: 1, _id: 1 }, {}],
			[{ status: 1, creationDate: -1, _id: -1 }, {}],
			[{ owner: 1, creationDate: -1, _id: -1 }, {}],
			[{ 'access.user.enabled': 1, creationDate: -1, _id: -1 }, {}],
			[{ autoDeletionDate: 1, _id: 1 }, {}],
			[{ schemaVersion: 1 }, {}]
		]
	],
	[
		'MeetRoomMember',
		MeetRoomMemberModel,
		roomMemberPaths,
		[
			[{ roomId: 1, memberId: 1 }, { unique: true }],
			[{ roomId: 1, membershipDate: -1, _id: -1 }, {}],
			[{ roomId: 1, name: 1, membershipDate: -1, _id: -1 }, {}],
			[{ roomId: 1, name: 1, _id: 1 }, {}],
			[{ memberId: 1, 'effectivePermissions.recordingList': 1 }, {}],
			[{ schemaVersion: 1 }, {}]
		]
	],
	[
		'MeetRecording',
		MeetRecordingModel,
		recordingPaths,
		[
			[{ recordingId: 1 }, { unique: true }],
			[{ startDate: -1, _id: -1 }, {}],
			[{ roomId: 1, startDate: -1, _id: -1 }, {}],
			[{ roomName: 1, startDate: -1, _id: -1 }, {}],
			[{ roomName: 1, _id: 1 }, {}],
			[{ roomOwner: 1, startDate: -1, _id: -1 }, {}],
			[{ roomUserAccess: 1, startDate: -1, _id: -1 }, {}],
			[{ status: 1, startDate: -1, _id: -1 }, {}],
			[{ duration: -1, _id: -1 }, {}],
			[{ size: -1, _id: -1 }, {}],
			[{ schemaVersion: 1 }, {}]
		]
	],
	[
		'MeetUser',
		MeetUserModel,
		userPaths,
		[
			[{ userId: 1 }, { unique: true }],
			[{ registrationDate: -1, _id: -1 }, {}],
			[{ name: 1, _id: 1 }, {}],
			[{ role: 1, registrationDate: -1, _id: -1 }, {}],
			[{ role: 1, name: 1, _id: 1 }, {}],
			[{ schemaVersion: 1 }, {}]
		]
	],
	['MeetApiKey', MeetApiKeyModel, apiKeyPaths, [[{ key: 1 }, { unique: true }]]],
	[
		'MeetChatMessage',
		MeetChatMessageModel,
		chatMessagePaths,
		[
			[{ roomId: 1, 'sender.participantIdentity': 1, messageId: 1 }, { unique: true }],
			[{ roomId: 1, meetingId: 1, channel: 1, storedDate: 1, _id: 1 }, {}],
			[{ roomId: 1, channel: 1, storedDate: 1, _id: 1 }, {}],
			[
				{ roomId: 1, meetingId: 1, channel: 1, storedDate: -1, _id: -1 },
				{ partialFilterExpression: { 'files.0': { $exists: true } } }
			],
			[
				{ roomId: 1, channel: 1, storedDate: -1, _id: -1 },
				{ partialFilterExpression: { 'files.0': { $exists: true } } }
			],
			[{ roomId: 1, 'files.fileId': 1 }, { partialFilterExpression: { 'files.0': { $exists: true } } }],
			[{ schemaVersion: 1 }, {}]
		]
	],
	[
		'MeetFile',
		MeetFileModel,
		filePaths,
		[
			[{ fileId: 1 }, { unique: true }],
			[{ roomId: 1, meetingId: 1, messageId: 1 }, {}],
			[{ kept: 1, _id: 1 }, { partialFilterExpression: { kept: false } }],
			[{ schemaVersion: 1 }, {}]
		]
	],
	['MeetGlobalConfig', MeetGlobalConfigModel, globalConfigPaths, []],
	['MeetWebhook', MeetWebhookModel, webhookPaths, [[{ webhookId: 1 }, { unique: true }]]]
];

describe.each(schemas)('%s mongoose schema', (name, model, paths, indexes) => {
	it('declares every persisted field, and which of them a document cannot be without', () => {
		expect(describePaths(model.schema)).toEqual(paths);
	});

	it('declares the indexes its queries sort and filter on', () => {
		expect(model.schema.indexes()).toEqual(indexes);
	});

	it('is registered under the collection name the migrations are keyed on', () => {
		expect(model.modelName).toBe(name);
	});
});

const sortedLists: [string, { schema: Schema }, readonly string[]][] = [
	['MeetRoom', MeetRoomModel, MEET_ROOM_SORT_FIELDS],
	['MeetRoomMember', MeetRoomMemberModel, MEET_ROOM_MEMBER_SORT_FIELDS],
	['MeetRecording', MeetRecordingModel, MEET_RECORDING_SORT_FIELDS],
	['MeetUser', MeetUserModel, MEET_USER_SORT_FIELDS]
];

describe.each(sortedLists)('%s list sort', (_name, model, sortFields) => {
	const indexTails = model.schema.indexes().map(([keys]) => Object.entries(keys).slice(-2));

	it.each(sortFields)('is served by an index ending in { %s, _id }, the order the list pages by', (sortField) => {
		const servesSort = indexTails.some(
			([field, id]) => field?.[0] === sortField && id?.[0] === '_id' && field[1] === id[1]
		);

		expect(servesSort).toBe(true);
	});
});

describe('MeetChatMessage channel', () => {
	const validate = (channel: string) =>
		new MeetChatMessageModel({
			roomId: 'room-1',
			meetingId: 'RM_1',
			messageId: 'id-1',
			channel,
			sendDate: 1,
			storedDate: 1,
			meetingStartDate: 1,
			text: 'hello',
			sender: { type: 'system' }
		}).validateSync()?.errors.channel;

	it.each(['all', 'moderators'])('stores the chat %s', (channel) => {
		expect(validate(channel)).toBeUndefined();
	});

	it('stores no other chat', () => {
		expect(validate('speakers')).toBeDefined();
	});
});
