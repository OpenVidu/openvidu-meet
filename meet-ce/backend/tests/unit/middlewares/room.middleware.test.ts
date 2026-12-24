import { beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type {
	MeetRoom,
	MeetRoomMemberPermissions,
	MeetRoomMemberTokenMetadata,
	MeetUser
} from '@openvidu-meet/typings';
import type { NextFunction, Request, Response } from 'express';
import { container, registerDependencies } from '../../../src/config/dependency-injector.config.js';
import {
	authorizeRoomAccess,
	withHandUpdatePermission,
	withRoomPermission
} from '../../../src/middlewares/room.middleware.js';
import { RequestSessionService } from '../../../src/services/request-session.service.js';
import { RoomAccessService } from '../../../src/services/room-access.service.js';
import { RoomService } from '../../../src/services/room.service.js';

type ResponseMock = Response & { status: jest.Mock; json: jest.Mock };

const mockResponse = (): ResponseMock => {
	const res = {
		status: jest.fn(() => res),
		json: jest.fn(() => res)
	} as unknown as ResponseMock;

	return res;
};

const requestFor = (roomId: string): Request => ({ params: { roomId } }) as unknown as Request;

const roomService = {
	meetRoomExists: async () => true,
	getMeetRoom: async () => ({})
} as unknown as RoomService;
const roomAccessService = {
	getAuthenticatedRoomMemberPermissions: async () => ({}) as MeetRoomMemberPermissions,
	canUserAccessFetchedRoom: async () => true
} as unknown as RoomAccessService;
let requestSessionService: RequestSessionService;

const inRequestValidatedAgainst = (roomId: string, check: () => Promise<unknown>) =>
	requestSessionService.run(() => {
		requestSessionService.setRoomMemberTokenInfo({ roomId } as MeetRoomMemberTokenMetadata);
		requestSessionService.setRoom({ roomId } as MeetRoom);
		return check();
	});

beforeAll(() => {
	registerDependencies();
	container.rebind(RoomService).toConstantValue(roomService);
	container.rebind(RoomAccessService).toConstantValue(roomAccessService);
	requestSessionService = container.get(RequestSessionService);
});

describe('authorizeRoomAccess', () => {
	it.each([
		['shares the room it read with the rest of the request when the user can access it', true],
		['shares no room when the user cannot access it', false]
	])('%s', async (_case, canAccess) => {
		const room = { roomId: 'room-1' } as MeetRoom;
		jest.spyOn(roomService, 'getMeetRoom').mockResolvedValue(room);
		jest.spyOn(roomAccessService, 'canUserAccessFetchedRoom').mockResolvedValue(canAccess);

		const sharedRoom = await requestSessionService.run(async () => {
			requestSessionService.setUser({ userId: 'user-1' } as MeetUser);
			await authorizeRoomAccess(requestFor('room-1'), mockResponse(), jest.fn() as unknown as NextFunction);
			return requestSessionService.getRoom('room-1');
		});

		expect(sharedRoom).toBe(canAccess ? room : undefined);
	});
});

describe('withRoomPermission', () => {
	const checkChatWrite = withRoomPermission('chatWrite');

	beforeEach(() => {
		jest.restoreAllMocks();
		jest.spyOn(roomService, 'meetRoomExists').mockResolvedValue(true);
		jest.spyOn(roomAccessService, 'getAuthenticatedRoomMemberPermissions').mockResolvedValue({
			chatWrite: true
		} as MeetRoomMemberPermissions);
	});

	// The room member token validator has just found this room, or it would have refused the token.
	it('does not look the room up again for a room member token of that same room', async () => {
		const next = jest.fn() as unknown as NextFunction;

		await inRequestValidatedAgainst('room-1', () => checkChatWrite(requestFor('room-1'), mockResponse(), next));

		expect(roomService.meetRoomExists).not.toHaveBeenCalled();
		expect(next).toHaveBeenCalled();
	});

	// Answering by the room's existence first would tell that token which rooms exist.
	it('answers 403 to a room member token of another room without looking the room up, whether it exists or not', async () => {
		for (const exists of [true, false]) {
			jest.spyOn(roomService, 'meetRoomExists').mockResolvedValue(exists);
			const res = mockResponse();
			const next = jest.fn() as unknown as NextFunction;

			await inRequestValidatedAgainst('room-2', () => checkChatWrite(requestFor('room-1'), res, next));

			expect(res.status).toHaveBeenCalledWith(403);
			expect(next).not.toHaveBeenCalled();
		}

		expect(roomService.meetRoomExists).not.toHaveBeenCalled();
	});

	it('answers 404 for a missing room when no room member token authenticated the request', async () => {
		jest.spyOn(roomService, 'meetRoomExists').mockResolvedValue(false);
		const res = mockResponse();
		const next = jest.fn() as unknown as NextFunction;

		await requestSessionService.run(() => checkChatWrite(requestFor('room-1'), res, next));

		expect(res.status).toHaveBeenCalledWith(404);
		expect(next).not.toHaveBeenCalled();
	});

	it('answers 403 to a member of the room who lacks the permission', async () => {
		jest.spyOn(roomAccessService, 'getAuthenticatedRoomMemberPermissions').mockResolvedValue({
			chatWrite: false
		} as MeetRoomMemberPermissions);
		const res = mockResponse();
		const next = jest.fn() as unknown as NextFunction;

		await inRequestValidatedAgainst('room-1', () => checkChatWrite(requestFor('room-1'), res, next));

		expect(res.status).toHaveBeenCalledWith(403);
		expect(next).not.toHaveBeenCalled();
	});
});

describe('withHandUpdatePermission', () => {
	it.each([true, false])(
		'answers 403 to a token of another room for handRaised %s on the hand of its own identity',
		async (handRaised) => {
			const res = mockResponse();
			const next = jest.fn() as unknown as NextFunction;
			const req = {
				params: { roomId: 'room-B', participantIdentity: 'user-1' },
				body: { handRaised }
			} as unknown as Request;

			await requestSessionService.run(() => {
				requestSessionService.setRoomMemberTokenInfo(
					{ roomId: 'room-A' } as MeetRoomMemberTokenMetadata,
					'user-1'
				);
				return withHandUpdatePermission(req, res, next);
			});

			expect(res.status).toHaveBeenCalledWith(403);
			expect(next).not.toHaveBeenCalled();
		}
	);
});
