import { beforeAll, describe, expect, it } from '@jest/globals';
import { MeetReaction } from '@openvidu-meet/typings';
import type { z } from 'zod';
import { configureZodErrorMessages } from '../../../src/config/zod-config.js';
import { INTERNAL_CONFIG } from '../../../src/config/internal-config.js';
import {
	BulkRejectWaitingParticipantsReqSchema,
	GetMeetingQuerySchema,
	WaitingParticipantLeaveReqSchema,
	ListChatMessagesQuerySchema,
	LowerAllHandsReqSchema,
	MuteParticipantMediaReqSchema,
	SendChatSystemMessageReqSchema,
	SendParticipantReactionReqSchema,
	UpdateParticipantHandReqSchema,
	UpdateParticipantRoleReqSchema
} from '../../../src/models/zod-schemas/meeting.schema.js';

const issues = (schema: z.ZodType, input: unknown): string[] => {
	const result = schema.safeParse(input);

	if (result.success) {
		return [];
	}

	return result.error.issues.map(({ path, message }) =>
		path.length > 0 ? `${path.join('.')}: ${message}` : message
	);
};

beforeAll(() => {
	configureZodErrorMessages();
});

describe('GetMeetingQuerySchema', () => {
	it('reads the extra fields of the meeting once each, ignoring the unknown names', () => {
		expect(
			GetMeetingQuerySchema.parse({ extraFields: ' waitingParticipants,foo,participants,participants' })
		).toEqual({
			extraFields: ['waitingParticipants', 'participants']
		});
	});

	it('reads a list with no usable name, or none, as no extra field', () => {
		expect(GetMeetingQuerySchema.parse({ extraFields: 'foo, ,' })).toEqual({ extraFields: undefined });
		expect(GetMeetingQuerySchema.parse({})).toEqual({ extraFields: undefined });
	});
});

describe('ListChatMessagesQuerySchema', () => {
	it('reads the chat with everyone by default and the moderators chat when asked', () => {
		expect(ListChatMessagesQuerySchema.parse({}).channel).toBe('all');
		expect(ListChatMessagesQuerySchema.parse({ channel: 'moderators' }).channel).toBe('moderators');
	});

	it('rejects a chat that does not exist', () => {
		expect(issues(ListChatMessagesQuerySchema, { channel: 'speakers' })).toHaveLength(1);
	});
});

describe('SendChatSystemMessageReqSchema', () => {
	const { CHAT_MESSAGE_MAX_LENGTH } = INTERNAL_CONFIG;

	it('keeps the text trimmed', () => {
		expect(SendChatSystemMessageReqSchema.parse({ text: '  The session ends  ' })).toEqual({
			channel: 'all',
			text: 'The session ends'
		});
	});

	it('sends to the chat with everyone by default and takes the moderators chat', () => {
		expect(SendChatSystemMessageReqSchema.parse({ text: 'hi' }).channel).toBe('all');
		expect(SendChatSystemMessageReqSchema.parse({ text: 'hi', channel: 'moderators' }).channel).toBe('moderators');
	});

	it('rejects a chat that does not exist', () => {
		expect(issues(SendChatSystemMessageReqSchema, { text: 'hi', channel: 'speakers' })).toHaveLength(1);
	});

	it('accepts a text of the longest length after trimming, and no longer', () => {
		expect(issues(SendChatSystemMessageReqSchema, { text: ` ${'a'.repeat(CHAT_MESSAGE_MAX_LENGTH)} ` })).toEqual(
			[]
		);
		expect(issues(SendChatSystemMessageReqSchema, { text: 'a'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1) })).toHaveLength(
			1
		);
	});

	it('rejects a blank or missing text', () => {
		expect(issues(SendChatSystemMessageReqSchema, { text: '   ' })).toHaveLength(1);
		expect(issues(SendChatSystemMessageReqSchema, {})).toHaveLength(1);
	});
});

describe('UpdateParticipantRoleReqSchema', () => {
	it('accepts the upgrade and downgrade actions', () => {
		expect(UpdateParticipantRoleReqSchema.parse({ action: 'upgrade' })).toEqual({ action: 'upgrade' });
		expect(UpdateParticipantRoleReqSchema.parse({ action: 'downgrade' })).toEqual({ action: 'downgrade' });
	});

	it('rejects an action that does not exist and a missing action', () => {
		expect(issues(UpdateParticipantRoleReqSchema, { action: 'promote' })).toEqual([
			"action: Invalid enum value. Expected 'upgrade' | 'downgrade', received 'promote'"
		]);
		expect(issues(UpdateParticipantRoleReqSchema, {})).toEqual(['action: Required']);
	});
});

describe('MuteParticipantMediaReqSchema', () => {
	const noMedia = 'At least one of audioActive, videoActive or screenShareActive must be set to false';

	it.each(['audioActive', 'videoActive', 'screenShareActive'])('accepts turning only %s off', (key) => {
		expect(MuteParticipantMediaReqSchema.parse({ [key]: false })).toEqual({ [key]: false });
	});

	it('accepts turning several devices off at once', () => {
		const body = { audioActive: false, videoActive: false, screenShareActive: false };

		expect(MuteParticipantMediaReqSchema.parse(body)).toEqual(body);
	});

	it('rejects turning a device on', () => {
		expect(issues(MuteParticipantMediaReqSchema, { audioActive: true })).toEqual([
			"audioActive: Invalid enum value. Expected 'false', received 'true'"
		]);
		expect(issues(MuteParticipantMediaReqSchema, { audioActive: false, videoActive: true })).toEqual([
			"videoActive: Invalid enum value. Expected 'false', received 'true'"
		]);
	});

	it('rejects a body with nothing to turn off', () => {
		expect(issues(MuteParticipantMediaReqSchema, {})).toEqual([noMedia]);
		expect(issues(MuteParticipantMediaReqSchema, { unknown: false })).toEqual([noMedia]);
		expect(issues(MuteParticipantMediaReqSchema, { audioActive: undefined })).toEqual([noMedia]);
	});

	it('rejects a value that is not a boolean', () => {
		expect(issues(MuteParticipantMediaReqSchema, { screenShareActive: 'false' })).toHaveLength(1);
	});
});

describe('hand schemas', () => {
	it('UpdateParticipantHandReqSchema accepts raising and lowering', () => {
		expect(UpdateParticipantHandReqSchema.parse({ handRaised: true })).toEqual({ handRaised: true });
		expect(UpdateParticipantHandReqSchema.parse({ handRaised: false })).toEqual({ handRaised: false });
		expect(issues(UpdateParticipantHandReqSchema, {})).toEqual(['handRaised: Required']);
		expect(issues(UpdateParticipantHandReqSchema, { handRaised: 'true' })).toEqual([
			'handRaised: Expected boolean, received string'
		]);
	});

	it('LowerAllHandsReqSchema accepts only lowering', () => {
		expect(LowerAllHandsReqSchema.parse({ handRaised: false })).toEqual({ handRaised: false });
		expect(issues(LowerAllHandsReqSchema, { handRaised: true })).toEqual([
			"handRaised: Invalid enum value. Expected 'false', received 'true'"
		]);
		expect(issues(LowerAllHandsReqSchema, {})).toEqual(['handRaised: Required']);
	});
});

describe('SendParticipantReactionReqSchema', () => {
	it.each(Object.values(MeetReaction))('accepts the reaction %s', (reaction) => {
		expect(SendParticipantReactionReqSchema.parse({ reaction })).toEqual({ reaction });
	});

	it('rejects a reaction that does not exist and a missing reaction', () => {
		expect(issues(SendParticipantReactionReqSchema, { reaction: 'sparkles' })).toEqual([
			expect.stringMatching(/^reaction: Invalid enum value\. Expected '.*', received 'sparkles'$/)
		]);
		expect(issues(SendParticipantReactionReqSchema, {})).toEqual(['reaction: Required']);
	});
});

describe('WaitingParticipantLeaveReqSchema', () => {
	it('needs the ticket of the wait', () => {
		expect(WaitingParticipantLeaveReqSchema.parse({ waitingTicket: 'q8d1u3Zr0m6ZxVwK9tHc2A' })).toEqual({
			waitingTicket: 'q8d1u3Zr0m6ZxVwK9tHc2A'
		});
		expect(issues(WaitingParticipantLeaveReqSchema, {})).toHaveLength(1);
		expect(issues(WaitingParticipantLeaveReqSchema, { waitingTicket: '' })).toHaveLength(1);
	});
});

describe('BulkRejectWaitingParticipantsReqSchema', () => {
	const identities = (count: number): string => Array.from({ length: count }, (_, i) => `p-${i}`).join(',');

	it('reads the comma-separated identities, trimmed and without repetitions', () => {
		expect(BulkRejectWaitingParticipantsReqSchema.parse({ participantIdentities: ' ana, ben,,ana ' })).toEqual({
			participantIdentities: ['ana', 'ben']
		});
	});

	it('needs at least one identity', () => {
		expect(issues(BulkRejectWaitingParticipantsReqSchema, {})).toEqual([
			'participantIdentities: At least one participantIdentity is required'
		]);
		expect(issues(BulkRejectWaitingParticipantsReqSchema, { participantIdentities: ' , ' })).toHaveLength(1);
	});

	it('accepts as many distinct identities as one bulk operation may take, and no more', () => {
		const max = INTERNAL_CONFIG.BULK_DELETE_MAX_ITEMS;

		expect(issues(BulkRejectWaitingParticipantsReqSchema, { participantIdentities: identities(max) })).toEqual([]);
		expect(issues(BulkRejectWaitingParticipantsReqSchema, { participantIdentities: identities(max + 1) })).toEqual([
			`participantIdentities: participantIdentities cannot exceed ${max} items`
		]);
		expect(
			issues(BulkRejectWaitingParticipantsReqSchema, {
				participantIdentities: Array.from({ length: max + 1 }, () => 'ana').join(',')
			})
		).toEqual([]);
	});
});
