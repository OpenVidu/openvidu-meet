import { describe, expect, it, jest } from '@jest/globals';
import { ParticipantInfo_Kind } from '@livekit/protocol';
import type { MeetChatMessage } from '@openvidu-meet/typings';
import { MeetUserRole } from '@openvidu-meet/typings';
import type { ParticipantInfo, Room } from 'livekit-server-sdk';
import { ChatHistoryService } from '../../../src/services/chat-history.service.js';
import type { ChatMessageRepository } from '../../../src/repositories/chat-message.repository.js';
import type { RoomMemberRepository } from '../../../src/repositories/room-member.repository.js';
import type { UserRepository } from '../../../src/repositories/user.repository.js';
import type { RoomService } from '../../../src/services/room.service.js';
import type { OpenViduMeetError } from '../../../src/models/error.model.js';
import { LiveKitService } from '../../../src/services/livekit.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';
import { MeetingService } from '../../../src/services/meeting.service.js';

const ROOM_ID = 'room-1';
const IDENTITY = 'alice';
const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, verbose: () => {} };
const refused = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
const standardParticipant = { identity: IDENTITY, kind: ParticipantInfo_Kind.STANDARD } as ParticipantInfo;
const metadataWith = (chat: { enabled: boolean; persist: boolean; history?: string }) =>
	JSON.stringify({
		createdBy: 'openvidu-meet',
		roomOptions: { config: { chat, e2ee: { enabled: false } } }
	});
const savingMetadata = metadataWith({ enabled: true, persist: true });
const message = {
	messageId: 'm-1',
	text: 'hello',
	participant: { type: 'anonymous', participantIdentity: 'anon' }
} as MeetChatMessage;

const entry = {
	file: { fileId: 'f-1', name: 'plan.pdf', mimeType: 'application/pdf', sizeBytes: 10 },
	messageId: 'm-1',
	participantIdentity: 'bob',
	participantName: 'Bob',
	sendDate: 1000
};

type Collaborators = {
	room: { getParticipant: () => Promise<ParticipantInfo>; listRooms: () => Promise<Partial<Room>[]> };
	/** Identities that are members of the room */
	members?: string[];
	/** Accounts that exist, by user id */
	users?: Record<string, MeetUserRole>;
	owner?: string;
	userAccess?: boolean;
	stored?: MeetChatMessage[];
};

/** The service over a real LiveKitService whose client answers with what the test gives it. */
const buildService = ({
	room,
	members = [],
	users = {},
	owner = 'owner',
	userAccess = false,
	stored
}: Collaborators) => {
	const livekitService = new LiveKitService(logger as unknown as LoggerService);
	(livekitService as unknown as { lk: unknown }).lk = { room };
	const meetingService = new MeetingService(
		logger as unknown as LoggerService,
		livekitService,
		...(Array(9).fill({}) as [never, never, never, never, never, never, never, never, never])
	);
	const items = stored ?? [message];
	const findByMeeting = jest.fn(async (_roomId: string, _meetingId: string, _channel: string, _page: object) => ({
		items,
		isTruncated: false
	}));
	const findByRoom = jest.fn(async (_roomId: string, _channel: string, _page: object) => ({
		items,
		isTruncated: true,
		nextPageToken: 't'
	}));
	const findFiles = jest.fn(async (_window: object, _page: object) => ({
		items: [entry],
		isTruncated: true,
		nextPageToken: 'f'
	}));
	const findByRoomAndMemberIds = jest.fn(async (_roomId: string, ids: string[], _fields?: string[]) =>
		ids.filter((id) => members.includes(id)).map((memberId) => ({ memberId }))
	);
	const findByUserIds = jest.fn(async (ids: string[]) =>
		ids.filter((id) => id in users).map((userId) => ({ userId, role: users[userId] }))
	);
	const getMeetRoom = jest.fn(async () => ({ owner, access: { user: { enabled: userAccess } } }));
	const service = new ChatHistoryService(
		meetingService,
		livekitService,
		{ getMeetRoom } as unknown as RoomService,
		{ findByMeeting, findByRoom, findFiles } as unknown as ChatMessageRepository,
		{ findByRoomAndMemberIds } as unknown as RoomMemberRepository,
		{ findByUserIds } as unknown as UserRepository
	);

	return { service, findByMeeting, findByRoom, findFiles, findByRoomAndMemberIds, findByUserIds, getMeetRoom };
};

/** The service of a participant who is in the meeting `RM_1`, which saves its chat with the history given. */
const inMeeting = (history: string, extra: Partial<Collaborators> = {}) =>
	buildService({
		room: {
			getParticipant: async () => standardParticipant,
			listRooms: async () => [{ sid: 'RM_1', metadata: metadataWith({ enabled: true, persist: true, history }) }]
		},
		...extra
	});

const outcome = (call: Promise<unknown>) =>
	call.then(
		() => 'served',
		(error: OpenViduMeetError) => `${error.statusCode} ${error.message}`
	);

describe('ChatHistoryService.listMessages', () => {
	const page = { maxItems: 20 };

	it('answers 503 when the media server refuses the connection while looking for the participant', async () => {
		const { service, findByMeeting } = buildService({
			room: {
				getParticipant: async () => {
					throw refused();
				},
				listRooms: async () => []
			}
		});

		expect(await outcome(service.listMessages(ROOM_ID, IDENTITY, 'all', page))).toBe(
			'503 LiveKit is not available'
		);
		expect(findByMeeting).not.toHaveBeenCalled();
	});

	it('answers 503 when the media server refuses the connection while reading the meeting room', async () => {
		const { service, findByMeeting } = buildService({
			room: {
				getParticipant: async () => standardParticipant,
				listRooms: async () => {
					throw refused();
				}
			}
		});

		expect(await outcome(service.listMessages(ROOM_ID, IDENTITY, 'all', page))).toBe(
			'503 LiveKit is not available'
		);
		expect(findByMeeting).not.toHaveBeenCalled();
	});

	it('answers 403 when the participant is in no meeting', async () => {
		const { service } = buildService({
			room: {
				getParticipant: async () => {
					throw Object.assign(new Error('not found'), { status: 404, code: 'not_found' });
				},
				listRooms: async () => []
			}
		});

		expect(await outcome(service.listMessages(ROOM_ID, IDENTITY, 'all', page))).toBe(
			"403 Participant 'alice' is not in the meeting of room 'room-1'"
		);
	});

	it('answers 403 when the meeting ended after the participant was found in it', async () => {
		const { service } = buildService({
			room: { getParticipant: async () => standardParticipant, listRooms: async () => [] }
		});

		expect(await outcome(service.listMessages(ROOM_ID, IDENTITY, 'all', page))).toBe(
			"403 Participant 'alice' is not in the meeting of room 'room-1'"
		);
	});

	it('reads the messages of the meeting the media server reports, by its sid', async () => {
		const { service, findByMeeting } = buildService({
			room: {
				getParticipant: async () => standardParticipant,
				listRooms: async () => [{ sid: 'RM_1', metadata: savingMetadata }]
			}
		});

		const result = await service.listMessages(ROOM_ID, IDENTITY, 'all', { maxItems: 5, nextPageToken: 'token' });

		expect(result.items).toEqual([message]);
		expect(findByMeeting).toHaveBeenCalledWith(ROOM_ID, 'RM_1', 'all', { maxItems: 5, nextPageToken: 'token' });
	});

	it('answers an empty page, without reading the messages, for a meeting that does not save its chat', async () => {
		const notSaving = metadataWith({ enabled: true, persist: false, history: 'all_meetings' });
		const { service, findByMeeting } = buildService({
			room: {
				getParticipant: async () => standardParticipant,
				listRooms: async () => [{ sid: 'RM_1', metadata: notSaving }]
			}
		});

		expect(await service.listMessages(ROOM_ID, IDENTITY, 'all', page)).toEqual({ items: [], isTruncated: false });
		expect(findByMeeting).not.toHaveBeenCalled();
	});

	it('answers an empty page, without reading the messages, with history none', async () => {
		const { service, findByMeeting, findByRoom } = inMeeting('none');

		expect(await service.listMessages(ROOM_ID, IDENTITY, 'all', page)).toEqual({ items: [], isTruncated: false });
		expect(findByMeeting).not.toHaveBeenCalled();
		expect(findByRoom).not.toHaveBeenCalled();
	});

	it('reads only the meeting with history current_meeting and, in a meeting that started before the setting, by default', async () => {
		const { service, findByMeeting, findByRoom } = inMeeting('current_meeting');
		await service.listMessages(ROOM_ID, IDENTITY, 'all', page);
		const legacy = buildService({
			room: {
				getParticipant: async () => standardParticipant,
				listRooms: async () => [{ sid: 'RM_1', metadata: savingMetadata }]
			}
		});
		await legacy.service.listMessages(ROOM_ID, IDENTITY, 'all', page);

		expect(findByMeeting).toHaveBeenCalledWith(ROOM_ID, 'RM_1', 'all', page);
		expect(legacy.findByMeeting).toHaveBeenCalledWith(ROOM_ID, 'RM_1', 'all', page);
		expect(findByRoom).not.toHaveBeenCalled();
	});

	it('reads the messages of the whole room with history all_meetings and keeps its page token', async () => {
		const { service, findByMeeting, findByRoom } = inMeeting('all_meetings');

		const result = await service.listMessages(ROOM_ID, IDENTITY, 'all', { maxItems: 5, nextPageToken: 'token' });

		expect(findByRoom).toHaveBeenCalledWith(ROOM_ID, 'all', { maxItems: 5, nextPageToken: 'token' });
		expect(findByMeeting).not.toHaveBeenCalled();
		expect(result).toMatchObject({ items: [message], isTruncated: true, nextPageToken: 't' });
	});

	it.each([
		['current_meeting', 'findByMeeting', [ROOM_ID, 'RM_1', 'moderators', page]],
		['all_meetings', 'findByRoom', [ROOM_ID, 'moderators', page]]
	] as const)('reads the moderators chat apart from the other with history %s', async (history, read, args) => {
		const collaborators = inMeeting(history);

		await collaborators.service.listMessages(ROOM_ID, IDENTITY, 'moderators', page);

		expect(collaborators[read]).toHaveBeenCalledWith(...args);
	});

	describe('former members', () => {
		const sent = (type: string, identity?: string): MeetChatMessage =>
			({
				messageId: `m-${type}-${identity}`,
				text: 'hi',
				participant: { type, participantIdentity: identity, participantName: 'Sender' }
			}) as MeetChatMessage;
		const formerMemberOf = async (stored: MeetChatMessage, extra: Partial<Collaborators> = {}) => {
			const { service } = inMeeting('all_meetings', { stored: [stored], ...extra });
			const { items } = await service.listMessages(ROOM_ID, IDENTITY, 'all', page);

			return items[0].participant.formerMember;
		};

		it('labels an identified guest whose member was removed and not one who is still a member', async () => {
			expect(await formerMemberOf(sent('identified_guest', 'guest-1'))).toBe(true);
			expect(await formerMemberOf(sent('identified_guest', 'guest-1'), { members: ['guest-1'] })).toBeUndefined();
		});

		it('labels a user whose account was deleted, even when the owner is their identity', async () => {
			expect(await formerMemberOf(sent('user', 'eva'), { members: [] })).toBe(true);
			expect(await formerMemberOf(sent('user', 'owner'), { owner: 'owner' })).toBe(true);
		});

		it('labels a user who is no longer a member while the room user access is off', async () => {
			const users = { ines: MeetUserRole.ROOM_MEMBER };

			expect(await formerMemberOf(sent('user', 'ines'), { users })).toBe(true);
			expect(await formerMemberOf(sent('user', 'ines'), { users, members: ['ines'] })).toBeUndefined();
		});

		it('does not label a user who enters through the room user access, until it is turned off', async () => {
			const users = { ines: MeetUserRole.ROOM_MEMBER };

			expect(await formerMemberOf(sent('user', 'ines'), { users, userAccess: true })).toBeUndefined();
			expect(await formerMemberOf(sent('user', 'ines'), { users, userAccess: false })).toBe(true);
		});

		it('never labels the owner or an administrator while their account exists', async () => {
			const users = { boss: MeetUserRole.ROOM_MANAGER, root: MeetUserRole.ADMIN };

			expect(await formerMemberOf(sent('user', 'boss'), { users, owner: 'boss' })).toBeUndefined();
			expect(await formerMemberOf(sent('user', 'root'), { users })).toBeUndefined();
		});

		it('never labels a logged-in user who sent with the member id of a guest link', async () => {
			expect(await formerMemberOf(sent('user', 'guest-1'), { members: ['guest-1'] })).toBeUndefined();
		});

		it('never labels an anonymous or a system sender, and reads no member nor user for them', async () => {
			const { service, findByRoomAndMemberIds, findByUserIds, getMeetRoom } = inMeeting('all_meetings', {
				stored: [sent('anonymous', 'anon-1'), sent('system')]
			});

			const { items } = await service.listMessages(ROOM_ID, IDENTITY, 'all', page);

			expect(items.map((item) => item.participant.formerMember)).toEqual([undefined, undefined]);
			expect(findByRoomAndMemberIds).not.toHaveBeenCalled();
			expect(findByUserIds).not.toHaveBeenCalled();
			expect(getMeetRoom).not.toHaveBeenCalled();
		});

		it('resolves a page of senders with two lookups and one room read', async () => {
			const { service, findByRoomAndMemberIds, findByUserIds, getMeetRoom } = inMeeting('all_meetings', {
				stored: [sent('user', 'a'), sent('user', 'a'), sent('identified_guest', 'b'), sent('user', 'c')]
			});

			await service.listMessages(ROOM_ID, IDENTITY, 'all', page);

			expect(findByRoomAndMemberIds).toHaveBeenCalledTimes(1);
			expect(findByRoomAndMemberIds).toHaveBeenCalledWith(ROOM_ID, ['a', 'b', 'c'], ['memberId']);
			expect(findByUserIds).toHaveBeenCalledTimes(1);
			expect(getMeetRoom).toHaveBeenCalledTimes(1);
		});

		it('never writes the label into the stored message', async () => {
			const stored = sent('identified_guest', 'guest-1');
			await formerMemberOf(stored);

			expect(stored.participant).not.toHaveProperty('formerMember');
		});
	});
});

describe('ChatHistoryService.listFiles', () => {
	const page = { maxItems: 30 };
	const notInMeeting = "403 Participant 'alice' is not in the meeting of room 'room-1'";

	it('answers 503 when the media server refuses the connection, as the messages do', async () => {
		const { service, findFiles } = buildService({
			room: {
				getParticipant: async () => standardParticipant,
				listRooms: async () => {
					throw refused();
				}
			}
		});

		expect(await outcome(service.listFiles(ROOM_ID, IDENTITY, 'all', page))).toBe('503 LiveKit is not available');
		expect(findFiles).not.toHaveBeenCalled();
	});

	it('answers 403 when the participant is in no meeting, or the meeting ended after they were found in it', async () => {
		const left = buildService({
			room: {
				getParticipant: async () => {
					throw Object.assign(new Error('not found'), { status: 404, code: 'not_found' });
				},
				listRooms: async () => []
			}
		});
		const ended = buildService({
			room: { getParticipant: async () => standardParticipant, listRooms: async () => [] }
		});

		expect(await outcome(left.service.listFiles(ROOM_ID, IDENTITY, 'all', page))).toBe(notInMeeting);
		expect(await outcome(ended.service.listFiles(ROOM_ID, IDENTITY, 'all', page))).toBe(notInMeeting);
		expect(left.findFiles).not.toHaveBeenCalled();
		expect(ended.findFiles).not.toHaveBeenCalled();
	});

	it('answers an empty page, without reading, for a meeting that does not save its chat', async () => {
		const notSaving = metadataWith({ enabled: true, persist: false, history: 'all_meetings' });
		const { service, findFiles } = buildService({
			room: {
				getParticipant: async () => standardParticipant,
				listRooms: async () => [{ sid: 'RM_1', metadata: notSaving }]
			}
		});

		expect(await service.listFiles(ROOM_ID, IDENTITY, 'all', page)).toEqual({ items: [], isTruncated: false });
		expect(findFiles).not.toHaveBeenCalled();
	});

	it('answers an empty page, without reading, with history none', async () => {
		const { service, findFiles } = inMeeting('none');

		expect(await service.listFiles(ROOM_ID, IDENTITY, 'all', page)).toEqual({ items: [], isTruncated: false });
		expect(findFiles).not.toHaveBeenCalled();
	});

	it.each([
		['current_meeting', { roomId: ROOM_ID, channel: 'all', meetingId: 'RM_1' }],
		['all_meetings', { roomId: ROOM_ID, channel: 'all', meetingId: undefined }]
	] as const)('reads the files of the window history %s shows and keeps the page', async (history, window) => {
		const { service, findFiles } = inMeeting(history);

		const result = await service.listFiles(ROOM_ID, IDENTITY, 'all', {
			type: 'images',
			maxItems: 5,
			nextPageToken: 'token'
		});

		expect(findFiles).toHaveBeenCalledWith(window, { type: 'images', maxItems: 5, nextPageToken: 'token' });
		expect(result).toEqual({ items: [entry], isTruncated: true, nextPageToken: 'f' });
	});

	it('reads the files of the moderators chat apart from the other', async () => {
		const { service, findFiles } = inMeeting('current_meeting');

		await service.listFiles(ROOM_ID, IDENTITY, 'moderators', page);

		expect(findFiles).toHaveBeenCalledWith({ roomId: ROOM_ID, channel: 'moderators', meetingId: 'RM_1' }, page);
	});
});
