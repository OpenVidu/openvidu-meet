import { describe, expect, it, jest } from '@jest/globals';
import type { NextFunction, Request, Response } from 'express';
import { validateGetRecordingsReq } from '../../../src/middlewares/request-validators/recording-validator.middleware.js';
import { validateGetRoomMembersReq } from '../../../src/middlewares/request-validators/room-member-validator.middleware.js';
import { validateGetRoomsReq } from '../../../src/middlewares/request-validators/room-validator.middleware.js';
import { validateGetUsersReq } from '../../../src/middlewares/request-validators/user-validator.middleware.js';

describe('page size of the list requests', () => {
	it.each([
		['rooms', validateGetRoomsReq],
		['room members', validateGetRoomMembersReq],
		['recordings', validateGetRecordingsReq],
		['users', validateGetUsersReq]
	])('reaches the controller of the %s list as a number', (_list, validate) => {
		const res = { locals: {} } as Response & { locals: { validatedQuery?: { maxItems?: unknown } } };
		const next = jest.fn() as unknown as NextFunction;

		validate({ query: { maxItems: '10' }, headers: {} } as unknown as Request, res, next);

		expect(next).toHaveBeenCalledWith();
		expect(res.locals.validatedQuery?.maxItems).toBe(10);
	});
});
