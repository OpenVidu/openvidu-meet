import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type {
	MeetRoom,
	MeetRoomAccess,
	MeetRoomAccessConfig,
	MeetRoomConfig,
	MeetRoomMemberTokenMetadata,
	MeetRoomOptions,
	MeetRoomRoles
} from '@openvidu-meet/typings';
import {
	MEET_PERMISSION_KEYS,
	MeetingEndAction,
	MeetRoomDeletionErrorCode,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings,
	MeetRoomDeletionSuccessCode,
	MeetRoomStatus
} from '@openvidu-meet/typings';
import type { RoomRepository } from '../../../src/repositories/room.repository.js';
import type { LoggerService } from '../../../src/services/logger.service.js';
import { RequestSessionService } from '../../../src/services/request-session.service.js';
import { RoomService } from '../../../src/services/room.service.js';

/**
 * A request has already read its room when it was authenticated or authorized against it, so the fields of that room
 * it asks for come from there. Any other request, or another room, still reads the room from MongoDB.
 */
describe('RoomService.getRequestRoom', () => {
	const sharedConfig = { reactions: { enabled: true } } as MeetRoomConfig;
	const storedConfig = { reactions: { enabled: false } } as MeetRoomConfig;

	let findByRoomId: jest.Mock<(roomId: string, fields: readonly string[]) => Promise<Partial<MeetRoom> | null>>;
	let requestSessionService: RequestSessionService;
	let roomService: RoomService;

	const configOf = async (roomId: string) => (await roomService.getRequestRoom(roomId, ['config'])).config;
	const nameOf = async (roomId: string) => (await roomService.getRequestRoom(roomId, ['roomName'])).roomName;

	const inRequestValidatedAgainst = <T>(roomId: string, read: () => Promise<T>) =>
		requestSessionService.run(() => {
			requestSessionService.setRoom({
				roomId,
				roomName: 'Shared name',
				status: MeetRoomStatus.OPEN,
				owner: 'owner-1',
				roles: {} as MeetRoomRoles,
				rolesUpdatedAt: 0,
				config: sharedConfig,
				access: {} as MeetRoomAccess
			} as MeetRoom);
			return read();
		});

	beforeEach(() => {
		const logger = { debug: () => {} } as unknown as LoggerService;
		findByRoomId = jest.fn(async () => ({ config: storedConfig, roomName: 'Stored name' }));
		requestSessionService = new RequestSessionService(logger);
		roomService = new RoomService(
			logger,
			{ findByRoomId } as unknown as RoomRepository,
			{} as never,
			{} as never,
			{} as never,
			requestSessionService,
			{} as never,
			{} as never,
			{} as never
		);
	});

	it('takes the config of the room the request was validated against without reading it again', async () => {
		const config = await inRequestValidatedAgainst('room-1', () => configOf('room-1'));

		expect(config).toBe(sharedConfig);
		expect(findByRoomId).not.toHaveBeenCalled();
	});

	it('reads the config of any other room', async () => {
		const config = await inRequestValidatedAgainst('room-2', () => configOf('room-1'));

		expect(config).toBe(storedConfig);
		expect(findByRoomId).toHaveBeenCalledWith('room-1', ['config']);
	});

	it('reads the config when no room member token authenticated the request', async () => {
		const config = await requestSessionService.run(() => configOf('room-1'));

		expect(config).toBe(storedConfig);
		expect(findByRoomId).toHaveBeenCalledWith('room-1', ['config']);
	});

	it('answers 404 for a room that does not exist', async () => {
		findByRoomId.mockResolvedValue(null);

		await expect(inRequestValidatedAgainst('room-2', () => configOf('room-1'))).rejects.toMatchObject({
			statusCode: 404
		});
	});

	it('takes the name of the room the request was validated against without reading it again', async () => {
		const name = await inRequestValidatedAgainst('room-1', () => nameOf('room-1'));

		expect(name).toBe('Shared name');
		expect(findByRoomId).not.toHaveBeenCalled();
	});

	it('gives only the fields asked for of the room the request was validated against', async () => {
		const room = await inRequestValidatedAgainst('room-1', () =>
			roomService.getRequestRoom('room-1', ['roomId', 'roomName'])
		);

		expect(room).toEqual({ roomId: 'room-1', roomName: 'Shared name' });
		expect(findByRoomId).not.toHaveBeenCalled();
	});

	it.each([
		[
			'the order asked for to a room member token that asks only for the fields every token request used to read',
			true,
			['status', 'roomName'],
			['status', 'roomName']
		],
		[
			'the stored order to a room member token that asks for any other field',
			true,
			['creationDate', 'roomId'],
			['roomId', 'creationDate']
		],
		['the stored order to any other request', false, ['status', 'roomName'], ['roomName', 'status']]
	] as const)('lists the fields in %s', async (_case, withToken, asked, listed) => {
		const room = await requestSessionService.run(() => {
			if (withToken) {
				requestSessionService.setRoomMemberTokenInfo({ roomId: 'room-1' } as MeetRoomMemberTokenMetadata);
			}

			requestSessionService.setRoom({
				roomId: 'room-1',
				roomName: 'Shared name',
				creationDate: 1,
				status: MeetRoomStatus.OPEN
			} as MeetRoom);
			return roomService.getRequestRoom('room-1', asked);
		});

		expect(Object.keys(room)).toEqual(listed);
		expect(findByRoomId).not.toHaveBeenCalled();
	});

	it('reads the name of any other room', async () => {
		const name = await inRequestValidatedAgainst('room-2', () => nameOf('room-1'));

		expect(name).toBe('Stored name');
		expect(findByRoomId).toHaveBeenCalledWith('room-1', ['roomName']);
	});
});

describe('RoomService.updateMeetRoomAccess (lock)', () => {
	const storedAccess = {
		anonymous: {},
		user: { enabled: false },
		lock: { enabled: true, message: 'Please wait' }
	} as unknown as MeetRoomAccess;

	const buildAccessService = (stored: MeetRoomAccess[], writesMatching: boolean[] = []) => {
		const updateIdleRoomAccess = jest.fn(async (_roomId: string, access: MeetRoomAccess) =>
			(writesMatching.shift() ?? true) ? { access } : null
		);
		const letEveryoneIn = jest.fn(async (_roomId: string) => {});
		const roomService = new RoomService(
			{ debug: () => {} } as unknown as LoggerService,
			{
				findByRoomId: async () => ({ access: stored.shift() ?? storedAccess, status: MeetRoomStatus.OPEN }),
				updateIdleRoomAccess
			} as unknown as RoomRepository,
			{} as never,
			{} as never,
			{} as never,
			{} as never,
			{ letEveryoneIn } as never,
			{} as never,
			{} as never
		);
		return { roomService, updateIdleRoomAccess, letEveryoneIn };
	};

	const updateWith = async (access: MeetRoomAccessConfig) => {
		const { roomService, updateIdleRoomAccess } = buildAccessService([]);

		await roomService.updateMeetRoomAccess('room-1', access);
		return updateIdleRoomAccess.mock.calls[0][1];
	};

	it('keeps the stored message when the update leaves it out', async () => {
		expect((await updateWith({ lock: { enabled: true } })).lock).toEqual({
			enabled: true,
			message: 'Please wait'
		});
	});

	it('replaces the stored message with the one sent', async () => {
		expect((await updateWith({ lock: { enabled: true, message: 'Soon' } })).lock.message).toBe('Soon');
	});

	it('removes the stored message when the update sends null', async () => {
		const { lock } = await updateWith({ lock: { enabled: true, message: null } });

		expect(lock.enabled).toBe(true);
		expect(lock).toHaveProperty('message', undefined);
	});

	it('lets everyone waiting in when the update unlocks the room', async () => {
		const { roomService, letEveryoneIn } = buildAccessService([]);

		await roomService.updateMeetRoomAccess('room-1', { lock: { enabled: false } });

		expect(letEveryoneIn).toHaveBeenCalledWith('room-1');
	});

	it('lets nobody in when the room stays locked, or was already unlocked', async () => {
		const unlocked = { ...storedAccess, lock: { enabled: false } } as MeetRoomAccess;
		const { roomService, letEveryoneIn } = buildAccessService([storedAccess, unlocked]);

		await roomService.updateMeetRoomAccess('room-1', { lock: { enabled: true } });
		await roomService.updateMeetRoomAccess('room-1', { lock: { enabled: false } });

		expect(letEveryoneIn).not.toHaveBeenCalled();
	});

	it('reads the room again when the conditional write finds a meeting started', async () => {
		const { roomService, updateIdleRoomAccess } = buildAccessService([], [false]);

		await roomService.updateMeetRoomAccess('room-1', { lock: { enabled: true } });

		expect(updateIdleRoomAccess).toHaveBeenCalledTimes(2);
	});
});

describe('RoomService.createMeetRoom (default roles)', () => {
	const createWithRoles = async (roles?: MeetRoomOptions['roles']) => {
		const create = jest.fn(async (room: MeetRoom) => room);
		const requestSessionService = {
			getAuthenticatedUser: () => ({ userId: 'owner-1' })
		} as unknown as RequestSessionService;
		const roomService = new RoomService(
			{ info: () => {} } as unknown as LoggerService,
			{ create } as unknown as RoomRepository,
			{} as never,
			{} as never,
			{} as never,
			requestSessionService,
			{} as never,
			{} as never,
			{} as never
		);

		return (
			await roomService.createMeetRoom({
				roomName: 'room',
				roles,
				config: { broadcast: { enabled: false, destinations: [] } }
			} as unknown as MeetRoomOptions)
		).roles;
	};

	it('grants every permission to the moderator role, chatAdmin included, and chatAdmin to no other role', async () => {
		const roles = await createWithRoles();

		expect(Object.keys(roles.moderator.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
		expect(Object.values(roles.moderator.permissions).every(Boolean)).toBe(true);
		expect(roles.speaker.permissions.chatAdmin).toBe(false);
		expect(Object.keys(roles.speaker.permissions).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
	});

	it('grants fileShare to both roles', async () => {
		const roles = await createWithRoles();

		expect(roles.moderator.permissions.fileShare).toBe(true);
		expect(roles.speaker.permissions.fileShare).toBe(true);
	});

	it('lets a request override chatAdmin in a role', async () => {
		const roles = await createWithRoles({
			moderator: { permissions: { chatAdmin: false } },
			speaker: { permissions: { chatAdmin: true } }
		});

		expect(roles.moderator.permissions.chatAdmin).toBe(false);
		expect(roles.speaker.permissions.chatAdmin).toBe(true);
	});
});

describe('RoomService.deleteMeetRoom (a meeting that starts or ends while the room is deleted)', () => {
	const buildDeletionService = (statuses: MeetRoomStatus[], repository: Record<string, unknown>) => {
		const deleteAllByRoomId = jest.fn(async (_roomId: string) => {});
		const deleteChatMessages = jest.fn(async (_roomId: string) => {});
		const deleteFiles = jest.fn(async (_roomId: string) => {});
		const roomService = new RoomService(
			{ verbose: () => {}, debug: () => {} } as unknown as LoggerService,
			{ findByRoomId: async () => ({ status: statuses.shift() }), ...repository } as unknown as RoomRepository,
			{ deleteAllByRoomId } as never,
			{ hasRoomRecordings: async () => false } as never,
			{} as never,
			{} as never,
			{ closeRoom: async () => {} } as never,
			{ deleteAllByRoomId: deleteChatMessages } as never,
			{ deleteOfRoom: deleteFiles } as never
		);
		return { roomService, deleteAllByRoomId, deleteChatMessages, deleteFiles };
	};

	it('deletes the room at once when its meeting ended before the deletion could be scheduled', async () => {
		const deleteIdleRoom = jest.fn(async (_roomId: string) => true);
		const { roomService, deleteAllByRoomId, deleteChatMessages, deleteFiles } = buildDeletionService(
			[MeetRoomStatus.ACTIVE_MEETING, MeetRoomStatus.OPEN],
			{ scheduleMeetingEndAction: async () => null, deleteIdleRoom }
		);

		const response = await roomService.deleteMeetRoom('room-1', {
			withMeeting: MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS
		});

		expect(response.successCode).toBe(MeetRoomDeletionSuccessCode.ROOM_DELETED);
		expect(deleteIdleRoom).toHaveBeenCalledWith('room-1');
		expect(deleteAllByRoomId).toHaveBeenCalledWith('room-1');
		expect(deleteChatMessages).toHaveBeenCalledWith('room-1');
		expect(deleteFiles).toHaveBeenCalledWith('room-1');
	});

	it('answers 409 and keeps the room when its meeting started before the deletion was written', async () => {
		const { roomService, deleteAllByRoomId, deleteChatMessages, deleteFiles } = buildDeletionService(
			[MeetRoomStatus.OPEN, MeetRoomStatus.ACTIVE_MEETING],
			{ deleteIdleRoom: async () => false }
		);

		await expect(roomService.deleteMeetRoom('room-1')).rejects.toMatchObject({
			statusCode: 409,
			name: MeetRoomDeletionErrorCode.ROOM_HAS_ACTIVE_MEETING
		});
		expect(deleteAllByRoomId).not.toHaveBeenCalled();
		expect(deleteChatMessages).not.toHaveBeenCalled();
		expect(deleteFiles).not.toHaveBeenCalled();
	});
});

/**
 * Every combination of the room's state and the two deletion policies: what the deletion does to the
 * room, its meeting, its recordings and its members, and what it answers.
 */
describe('RoomService.deleteMeetRoom policies', () => {
	const { FORCE: M_FORCE, WHEN_MEETING_ENDS: M_WHEN_ENDS, FAIL: M_FAIL } = MeetRoomDeletionPolicyWithMeeting;
	const { FORCE: R_FORCE, CLOSE: R_CLOSE, FAIL: R_FAIL } = MeetRoomDeletionPolicyWithRecordings;
	const room = { roomId: 'room-1', roomName: 'Room 1', status: MeetRoomStatus.CLOSED } as MeetRoom;

	const build = (state: { activeMeeting: boolean; recordings: boolean }) => {
		const actions: string[] = [];
		const roomService = new RoomService(
			{ verbose: () => {}, debug: () => {} } as unknown as LoggerService,
			{
				findByRoomId: async () => ({
					status: state.activeMeeting ? MeetRoomStatus.ACTIVE_MEETING : MeetRoomStatus.OPEN
				}),
				deleteIdleRoom: async () => {
					actions.push('deleteRoom');
					return true;
				},
				scheduleMeetingEndAction: async (_roomId: string, action: MeetingEndAction, options: object) => {
					actions.push(`schedule:${action}:${JSON.stringify(options)}`);
					return room;
				},
				updateIdleRoomStatus: async (_roomId: string, status: MeetRoomStatus) => {
					actions.push(`status:${status}`);
					return room;
				}
			} as unknown as RoomRepository,
			{ deleteAllByRoomId: async () => actions.push('deleteMembers') } as never,
			{
				hasRoomRecordings: async () => state.recordings,
				deleteAllRoomRecordings: async () => actions.push('deleteRecordings')
			} as never,
			{ deleteRoom: async () => actions.push('endMeeting') } as never,
			{} as never,
			{ closeRoom: async () => actions.push('endWaits') } as never,
			{ deleteAllByRoomId: async () => actions.push('deleteChatMessages') } as never,
			{ deleteOfRoom: async () => actions.push('deleteFiles') } as never
		);
		return { roomService, actions };
	};

	const idle = { activeMeeting: false, recordings: false };
	const withRecordings = { activeMeeting: false, recordings: true };
	const live = { activeMeeting: true, recordings: false };
	const liveWithRecordings = { activeMeeting: true, recordings: true };
	const replace = JSON.stringify({ replaceDeletion: true });

	it.each([
		[
			idle,
			M_FAIL,
			R_FAIL,
			MeetRoomDeletionSuccessCode.ROOM_DELETED,
			['deleteRoom', 'deleteMembers', 'deleteChatMessages', 'deleteFiles', 'endWaits'],
			false
		],
		[
			idle,
			M_FORCE,
			R_CLOSE,
			MeetRoomDeletionSuccessCode.ROOM_DELETED,
			['deleteRoom', 'deleteMembers', 'deleteChatMessages', 'deleteFiles', 'endWaits'],
			false
		],
		[
			withRecordings,
			M_FAIL,
			R_FORCE,
			MeetRoomDeletionSuccessCode.ROOM_AND_RECORDINGS_DELETED,
			['deleteRoom', 'deleteRecordings', 'deleteMembers', 'deleteChatMessages', 'deleteFiles', 'endWaits'],
			false
		],
		[withRecordings, M_FAIL, R_CLOSE, MeetRoomDeletionSuccessCode.ROOM_CLOSED, ['status:closed', 'endWaits'], true],
		[
			live,
			M_FORCE,
			R_FAIL,
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_DELETED,
			[`schedule:delete:${replace}`, 'endMeeting'],
			false
		],
		[
			live,
			M_WHEN_ENDS,
			R_CLOSE,
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_SCHEDULED_TO_BE_DELETED,
			[`schedule:delete:${replace}`],
			true
		],
		[
			liveWithRecordings,
			M_FORCE,
			R_FORCE,
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_AND_RECORDINGS_DELETED,
			[`schedule:delete:${replace}`, 'endMeeting'],
			false
		],
		[
			liveWithRecordings,
			M_FORCE,
			R_CLOSE,
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_CLOSED,
			[`schedule:close:${replace}`, 'endMeeting'],
			true
		],
		[
			liveWithRecordings,
			M_WHEN_ENDS,
			R_FORCE,
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_AND_RECORDINGS_SCHEDULED_TO_BE_DELETED,
			[`schedule:delete:${replace}`],
			true
		],
		[
			liveWithRecordings,
			M_WHEN_ENDS,
			R_CLOSE,
			MeetRoomDeletionSuccessCode.ROOM_WITH_ACTIVE_MEETING_SCHEDULED_TO_BE_CLOSED,
			[`schedule:close:${replace}`],
			true
		]
	])(
		'%j with meeting %s and recordings %s answers %s',
		async (state, withMeeting, withRecordingsPolicy, successCode, expectedActions, returnsRoom) => {
			const { roomService, actions } = build(state);

			const response = await roomService.deleteMeetRoom('room-1', {
				withMeeting,
				withRecordings: withRecordingsPolicy
			});

			expect(response.successCode).toBe(successCode);
			expect(response.message).toMatch(/^Room 'room-1'/);
			expect(response.room).toEqual(returnsRoom ? room : undefined);
			expect(actions).toEqual(expectedActions);
		}
	);

	it.each([
		[live, M_FAIL, R_FORCE, MeetRoomDeletionErrorCode.ROOM_HAS_ACTIVE_MEETING],
		[liveWithRecordings, M_FAIL, R_FORCE, MeetRoomDeletionErrorCode.ROOM_WITH_RECORDINGS_HAS_ACTIVE_MEETING],
		[withRecordings, M_FORCE, R_FAIL, MeetRoomDeletionErrorCode.ROOM_HAS_RECORDINGS],
		[liveWithRecordings, M_FORCE, R_FAIL, MeetRoomDeletionErrorCode.ROOM_WITH_ACTIVE_MEETING_HAS_RECORDINGS],
		[
			liveWithRecordings,
			M_WHEN_ENDS,
			R_FAIL,
			MeetRoomDeletionErrorCode.ROOM_WITH_ACTIVE_MEETING_HAS_RECORDINGS_CANNOT_SCHEDULE_DELETION
		]
	])(
		'%j with meeting %s and recordings %s refuses with %s',
		async (state, withMeeting, withRecordingsPolicy, name) => {
			const { roomService, actions } = build(state);

			await expect(
				roomService.deleteMeetRoom('room-1', { withMeeting, withRecordings: withRecordingsPolicy })
			).rejects.toMatchObject({ statusCode: 409, name });
			expect(actions).toEqual([]);
		}
	);

	it('refuses by default to delete a room with an active meeting or with recordings', async () => {
		await expect(build(live).roomService.deleteMeetRoom('room-1')).rejects.toMatchObject({
			name: MeetRoomDeletionErrorCode.ROOM_HAS_ACTIVE_MEETING
		});
		await expect(build(withRecordings).roomService.deleteMeetRoom('room-1')).rejects.toMatchObject({
			name: MeetRoomDeletionErrorCode.ROOM_HAS_RECORDINGS
		});
	});

	it('returns only the requested fields of the room the deletion left', async () => {
		const { roomService } = build(withRecordings);

		const response = await roomService.deleteMeetRoom('room-1', {
			withRecordings: R_CLOSE,
			fields: ['roomId', 'status']
		});

		expect(response.room).toEqual({ roomId: 'room-1', status: MeetRoomStatus.CLOSED });
	});
});
