import { describe, expect, it } from '@jest/globals';
import {
	chatAccessOf,
	MEET_CHAT_CHANNELS,
	MEET_CHAT_TOPIC_PREFIXES,
	MeetDataTopicPrefix,
	MeetRoomMemberUIBadge
} from '@openvidu-meet/typings';

describe('chatAccessOf', () => {
	const { ADMIN, MODERATOR, OTHER, OWNER } = MeetRoomMemberUIBadge;
	const readAndWrite = { chatRead: true, chatWrite: true };
	const both = { read: true, write: true };
	const none = { read: false, write: false };

	it('gives the chat with everyone to whoever holds the permissions, whatever their role', () => {
		for (const badge of [OWNER, ADMIN, MODERATOR, OTHER, undefined]) {
			expect(chatAccessOf('all', { badge, permissions: readAndWrite })).toEqual(both);
		}
	});

	it('gives the moderators chat only to the badges of the moderator role', () => {
		for (const badge of [OWNER, ADMIN, MODERATOR]) {
			expect(chatAccessOf('moderators', { badge, permissions: readAndWrite })).toEqual(both);
		}

		for (const badge of [OTHER, undefined]) {
			expect(chatAccessOf('moderators', { badge, permissions: readAndWrite })).toEqual(none);
		}
	});

	it.each(MEET_CHAT_CHANNELS)('reads %s with chatRead alone, and writes only with both permissions', (channel) => {
		const accessWith = (chatRead: boolean, chatWrite: boolean) =>
			chatAccessOf(channel, { badge: MODERATOR, permissions: { chatRead, chatWrite } });

		expect(accessWith(true, false)).toEqual({ read: true, write: false });
		expect(accessWith(false, true)).toEqual(none);
		expect(accessWith(false, false)).toEqual(none);
		expect(chatAccessOf(channel, { badge: MODERATOR })).toEqual(none);
	});
});

describe('MEET_CHAT_TOPIC_PREFIXES', () => {
	it('puts each chat on topics of its own', () => {
		expect(MEET_CHAT_TOPIC_PREFIXES).toEqual({
			all: MeetDataTopicPrefix.CHAT,
			moderators: MeetDataTopicPrefix.CHAT_MODERATORS
		});
	});
});
