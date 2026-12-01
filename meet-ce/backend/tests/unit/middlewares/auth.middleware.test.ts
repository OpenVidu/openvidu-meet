import { beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { MeetRoom, MeetRoomConfig, MeetRoomMember, MeetUser } from '@openvidu-meet/typings';
import { MeetUserRole } from '@openvidu-meet/typings';
import type { NextFunction, Request, Response } from 'express';
import { container, registerDependencies } from '../../../src/config/dependency-injector.config.js';
import {
	accessTokenValidator,
	allowAnonymous,
	apiKeyValidator,
	pendingPasswordChangeTokenValidator,
	roomMemberTokenValidator,
	withAuth,
	type AuthValidator
} from '../../../src/middlewares/auth.middleware.js';
import { errorInsufficientPermissions } from '../../../src/models/error.model.js';
import { TokenType } from '../../../src/models/token.model.js';
import { RoomMemberRepository } from '../../../src/repositories/room-member.repository.js';
import { RoomRepository } from '../../../src/repositories/room.repository.js';
import { UserRepository } from '../../../src/repositories/user.repository.js';
import { ApiKeyService } from '../../../src/services/api-key.service.js';
import { LoggerService } from '../../../src/services/logger.service.js';
import { MutexService } from '../../../src/services/mutex.service.js';
import { RedisService } from '../../../src/services/redis.service.js';
import { RequestSessionService } from '../../../src/services/request-session.service.js';
import { TokenService } from '../../../src/services/token.service.js';
import { UserTokenRevocationService } from '../../../src/services/user-token-revocation.service.js';
import { UserService } from '../../../src/services/user.service.js';

/**
 * Who a request is allowed to be is decided here, and the integration suites can only reach the
 * decisions their fixtures can build: they send one credential at a time, and they cannot put a
 * token and the change that invalidates it in the same millisecond. Both are exactly where this
 * middleware gets interesting, and a token minted the instant a role changes is a real race: the
 * `iat` of the token and the `*UpdatedAt` of the record are both server milliseconds.
 */

const ISSUED_AT = 1_700_000_000_000;

type ResponseMock = Response & { status: jest.Mock; json: jest.Mock };

const mockResponse = (): ResponseMock => {
	const res = {
		status: jest.fn(() => res),
		json: jest.fn(() => res)
	} as unknown as ResponseMock;

	return res;
};

const answered = (res: ResponseMock) => ({
	status: res.status.mock.calls[0]?.[0],
	body: res.json.mock.calls[0]?.[0]
});

const requestWith = (headers: Record<string, string> = {}, path = '/rooms'): Request =>
	({ headers, path, query: {} }) as unknown as Request;

let logger: LoggerService;
let apiKeyService: ApiKeyService;
let tokenService: TokenService;
let userService: UserService;
let userRepository: UserRepository;
let roomRepository: RoomRepository;
let roomMemberRepository: RoomMemberRepository;
let requestSessionService: RequestSessionService;
const redisStore = new Map<string, string>();
const redisService = {
	get: async () => null,
	getMany: async (keys: string[]) => keys.map((key) => redisStore.get(key) ?? null),
	set: async (key: string, value: unknown) => redisStore.set(key, String(value)),
	setIfNotExists: async (key: string, value: string) => !redisStore.has(key) && !!redisStore.set(key, value)
} as unknown as RedisService;

beforeAll(() => {
	registerDependencies();
	// The unit job has no Redis, and RedisService exits the process when it cannot connect.
	container.rebind(RedisService).toConstantValue(redisService);
	container.rebind(MutexService).toConstantValue({} as MutexService);
	logger = container.get(LoggerService);
	apiKeyService = container.get(ApiKeyService);
	tokenService = container.get(TokenService);
	userService = container.get(UserService);
	userRepository = container.get(UserRepository);
	roomRepository = container.get(RoomRepository);
	roomMemberRepository = container.get(RoomMemberRepository);
	requestSessionService = container.get(RequestSessionService);
	jest.spyOn(logger, 'debug').mockImplementation(() => {});
});

describe('withAuth', () => {
	const validator = (priority: number, isPresent: boolean, failure?: Error): AuthValidator => ({
		getPriority: () => priority,
		isPresent: () => isPresent,
		validate: jest.fn(async () => {
			if (failure) throw failure;
		})
	});

	// Every route happens to list its validators in priority order today, so this sort is the only
	// thing keeping the next route that does not from silently changing which credential wins.
	it('lets the validator with the highest priority decide, whatever order the route lists them in', async () => {
		const lower = validator(2, true, new Error('should never run'));
		const higher = validator(4, true);
		const res = mockResponse();
		const next = jest.fn() as NextFunction;

		await withAuth(lower, higher)(requestWith(), res, next);

		expect(next).toHaveBeenCalled();
		expect(lower.validate).not.toHaveBeenCalled();
		expect(res.status).not.toHaveBeenCalled();
	});

	it('answers with the failure of the credential that decided, without falling back to the next one', async () => {
		const lower = validator(2, true);
		const higher = validator(4, true, errorInsufficientPermissions());
		const res = mockResponse();
		const next = jest.fn() as NextFunction;

		await withAuth(lower, higher)(requestWith(), res, next);

		expect(next).not.toHaveBeenCalled();
		expect(lower.validate).not.toHaveBeenCalled();
		expect(answered(res)).toEqual({
			status: 403,
			body: { error: 'Authorization Error', message: 'Insufficient permissions to access this resource' }
		});
	});

	it('skips a validator whose credential the request does not carry', async () => {
		const absent = validator(4, false, new Error('should never run'));
		const present = validator(2, true);
		const next = jest.fn() as NextFunction;

		await withAuth(absent, present)(requestWith(), mockResponse(), next);

		expect(absent.validate).not.toHaveBeenCalled();
		expect(present.validate).toHaveBeenCalled();
		expect(next).toHaveBeenCalled();
	});

	it('refuses a request that carries no credential at all', async () => {
		const res = mockResponse();
		const next = jest.fn() as NextFunction;

		await withAuth(validator(4, false), validator(2, false))(requestWith(), res, next);

		expect(next).not.toHaveBeenCalled();
		expect(answered(res)).toEqual({
			status: 401,
			body: { error: 'Authentication Error', message: 'Unauthorized' }
		});
	});

	it('answers 500, not 401, when authentication fails for a reason of its own, and says so in the log', async () => {
		const error = jest.spyOn(logger, 'error').mockImplementation(() => {});
		const res = mockResponse();
		const next = jest.fn() as NextFunction;

		await withAuth(validator(4, true, new Error('mongo down')))(requestWith(), res, next);

		expect(next).not.toHaveBeenCalled();
		expect(answered(res)).toEqual({
			status: 500,
			body: { error: 'Internal Server Error', message: 'Unexpected error while authenticating request' }
		});
		expect(error).toHaveBeenCalledWith('Unexpected error while authenticating request', expect.any(Error));
		error.mockRestore();
	});
});

describe('the validators, against a change made in the same millisecond as the token', () => {
	const user = (overrides: Partial<MeetUser> = {}): MeetUser =>
		({
			userId: 'user-1',
			name: 'Ana',
			role: MeetUserRole.ADMIN,
			roleUpdatedAt: ISSUED_AT,
			mustChangePassword: false,
			...overrides
		}) as MeetUser;

	const accessTokenRequest = (): Request => requestWith({ authorization: 'Bearer a-token' });
	const roomMemberTokenRequest = (): Request => requestWith({ 'x-room-member-token': 'Bearer a-token' });

	beforeEach(() => {
		// The spies live on container singletons, so their call history outlives a single test.
		jest.clearAllMocks();
		jest.spyOn(tokenService, 'verifyToken').mockResolvedValue({ sub: 'user-1', metadata: '{}' } as never);
		jest.spyOn(requestSessionService, 'setUser').mockImplementation(() => {});
		jest.spyOn(requestSessionService, 'setRoomMemberTokenInfo').mockImplementation(() => {});
		jest.spyOn(redisService, 'get').mockResolvedValue(null);
		redisStore.clear();
	});

	describe('accessTokenValidator', () => {
		const validateWith = (roleUpdatedAt: number): Promise<void> => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.ACCESS
			} as never);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user({ roleUpdatedAt }));

			return accessTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest());
		};

		it('accepts a token issued in the very millisecond the role changed', async () => {
			await validateWith(ISSUED_AT);

			expect(requestSessionService.setUser).toHaveBeenCalled();
		});

		it('refuses a token issued one millisecond before the role changed', async () => {
			await expect(validateWith(ISSUED_AT + 1)).rejects.toMatchObject({ statusCode: 401 });
		});

		it('refuses a token signed with the same credentials that carries no Meet metadata', async () => {
			jest.spyOn(tokenService, 'verifyToken').mockResolvedValue({ sub: 'user-1' } as never);

			await expect(accessTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest())).rejects.toMatchObject(
				{
					statusCode: 401,
					message: 'Invalid token'
				}
			);
		});

		it('refuses a refresh token used as an access token', async () => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.REFRESH
			} as never);

			await expect(accessTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest())).rejects.toMatchObject(
				{
					statusCode: 401,
					message: 'Invalid token'
				}
			);
		});

		it('refuses a token whose user is gone', async () => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.ACCESS
			} as never);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(null as never);

			await expect(accessTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest())).rejects.toMatchObject(
				{ statusCode: 403, message: 'Invalid token subject' }
			);
		});

		it('refuses a user whose role the route does not allow', async () => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.ACCESS
			} as never);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user({ role: MeetUserRole.ROOM_MEMBER }));

			await expect(accessTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest())).rejects.toMatchObject(
				{ statusCode: 403, message: 'Insufficient permissions to access this resource' }
			);
		});

		// A user who has to change their password, and a temporary token minted for that, may reach
		// only the routes that declare it, whatever the path of any other route looks like.
		it('holds a user who must change their password to the routes that admit it', async () => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.ACCESS
			} as never);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user({ mustChangePassword: true }));

			await pendingPasswordChangeTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest());

			for (const path of ['/rooms', '/me', '/change-password']) {
				await expect(
					accessTokenValidator(MeetUserRole.ADMIN).validate(
						requestWith({ authorization: 'Bearer a-token' }, path)
					)
				).rejects.toMatchObject({
					statusCode: 403,
					message: 'Password change required. Please change your password before accessing other resources.'
				});
			}
		});

		it('holds a temporary token to those same routes', async () => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.TEMPORARY
			} as never);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user());

			await pendingPasswordChangeTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest());

			await expect(
				accessTokenValidator(MeetUserRole.ADMIN).validate(
					requestWith({ authorization: 'Bearer a-token' }, '/me')
				)
			).rejects.toMatchObject({
				statusCode: 403,
				message: 'Password change required. Please change your password before accessing other resources.'
			});
		});

		describe('once the user ended the session the token belongs to', () => {
			const revocation = () => container.get(UserTokenRevocationService);

			const validateSessionToken = (sid: string, iat = ISSUED_AT): Promise<void> => {
				jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
					iat,
					tokenType: TokenType.ACCESS,
					sid
				});
				jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user());

				return accessTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest());
			};

			it('refuses a token of a session that logged out, and accepts the other sessions of the user', async () => {
				await revocation().revokeSession('session-1');

				await expect(validateSessionToken('session-1')).rejects.toMatchObject({
					statusCode: 401,
					message: 'Invalid token'
				});
				await validateSessionToken('session-2');
			});

			it('refuses a token issued before the user changed their password, and accepts one issued in that very millisecond', async () => {
				const now = jest.spyOn(Date, 'now').mockReturnValue(ISSUED_AT + 1);
				await revocation().revokeIssuedTokens('user-1');
				now.mockRestore();

				await expect(validateSessionToken('session-1', ISSUED_AT)).rejects.toMatchObject({
					statusCode: 401,
					message: 'Invalid token'
				});
				await validateSessionToken('session-1', ISSUED_AT + 1);
			});

			it('lets a refresh token be exchanged only once', async () => {
				expect(await revocation().claimRefreshToken('refresh-1')).toBe(true);
				expect(await revocation().claimRefreshToken('refresh-1')).toBe(false);
				expect(await revocation().claimRefreshToken('refresh-2')).toBe(true);
			});
		});

		it('refuses a refresh token used as an access token', async () => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.REFRESH
			} as never);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user());

			await expect(accessTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest())).rejects.toMatchObject(
				{ statusCode: 401, message: 'Invalid token' }
			);
		});
	});

	describe('roomMemberTokenValidator', () => {
		it('refuses a token signed with the same credentials that carries no Meet metadata', async () => {
			jest.spyOn(tokenService, 'verifyToken').mockResolvedValue({ sub: 'speaker-1' } as never);

			await expect(roomMemberTokenValidator.validate(roomMemberTokenRequest())).rejects.toMatchObject({
				statusCode: 401,
				message: 'Invalid token'
			});
		});

		const metadata = {
			iat: ISSUED_AT,
			issuedAfterRevocation: ISSUED_AT,
			roomId: 'room-1',
			memberId: 'member-1',
			userId: 'user-1'
		};
		const config = { reactions: { enabled: true } } as MeetRoomConfig;

		const validateWith = (updates: {
			rolesUpdatedAt: number;
			permissionsUpdatedAt: number;
			roleUpdatedAt: number;
			participantTokensRevokedAt: number;
		}): Promise<void> => {
			jest.spyOn(tokenService, 'parseRoomMemberTokenMetadata').mockReturnValue(metadata as never);
			jest.spyOn(roomRepository, 'findByRoomId').mockResolvedValue({
				roomId: 'room-1',
				rolesUpdatedAt: updates.rolesUpdatedAt,
				config
			} as MeetRoom);
			jest.spyOn(roomMemberRepository, 'findByRoomAndMemberId').mockResolvedValue({
				permissionsUpdatedAt: updates.permissionsUpdatedAt
			} as MeetRoomMember);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(
				user({ roleUpdatedAt: updates.roleUpdatedAt })
			);
			jest.spyOn(redisService, 'get').mockResolvedValue(String(updates.participantTokensRevokedAt));

			return roomMemberTokenValidator.validate(roomMemberTokenRequest());
		};

		const sameInstant = {
			rolesUpdatedAt: ISSUED_AT,
			permissionsUpdatedAt: ISSUED_AT,
			roleUpdatedAt: ISSUED_AT,
			participantTokensRevokedAt: ISSUED_AT
		};

		it('accepts a token issued in the very millisecond the room, the membership, the role and the participant role changed', async () => {
			await validateWith(sameInstant);

			expect(requestSessionService.setRoomMemberTokenInfo).toHaveBeenCalledWith(metadata as never, 'user-1');
		});

		it("refuses a token older than the room's roles", async () => {
			await expect(validateWith({ ...sameInstant, rolesUpdatedAt: ISSUED_AT + 1 })).rejects.toMatchObject({
				statusCode: 401
			});
		});

		it("refuses a token older than the member's permissions", async () => {
			await expect(validateWith({ ...sameInstant, permissionsUpdatedAt: ISSUED_AT + 1 })).rejects.toMatchObject({
				statusCode: 401
			});
		});

		it('looks the revocation up without waiting for the room, and refuses a revoked token', async () => {
			let answerRoomLookup: (room: MeetRoom) => void = () => {};
			jest.spyOn(tokenService, 'parseRoomMemberTokenMetadata').mockReturnValue(metadata as never);
			jest.spyOn(roomRepository, 'findByRoomId').mockReturnValue(
				new Promise((resolve) => (answerRoomLookup = resolve)) as never
			);
			jest.spyOn(roomMemberRepository, 'findByRoomAndMemberId').mockResolvedValue({
				permissionsUpdatedAt: ISSUED_AT
			} as MeetRoomMember);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user({ roleUpdatedAt: ISSUED_AT }));
			jest.spyOn(redisService, 'get').mockImplementation(async () => {
				answerRoomLookup({ rolesUpdatedAt: ISSUED_AT } as MeetRoom);
				return String(ISSUED_AT + 1);
			});

			await expect(roomMemberTokenValidator.validate(roomMemberTokenRequest())).rejects.toMatchObject({
				statusCode: 401
			});
		});

		// A token minted from an anonymous access link names neither a member nor a user, so the two
		// lookups behind those must not run for it.
		it('accepts a token that names neither a member nor a user', async () => {
			jest.spyOn(tokenService, 'parseRoomMemberTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				roomId: 'room-1'
			} as never);
			jest.spyOn(roomRepository, 'findByRoomId').mockResolvedValue({ rolesUpdatedAt: ISSUED_AT } as never);
			jest.spyOn(roomMemberRepository, 'findByRoomAndMemberId');
			jest.spyOn(userRepository, 'findByUserId');

			await roomMemberTokenValidator.validate(roomMemberTokenRequest());

			expect(roomMemberRepository.findByRoomAndMemberId).not.toHaveBeenCalled();
			expect(userRepository.findByUserId).not.toHaveBeenCalled();
		});

		it("refuses a token older than the user's role", async () => {
			await expect(validateWith({ ...sameInstant, roleUpdatedAt: ISSUED_AT + 1 })).rejects.toMatchObject({
				statusCode: 401
			});
		});

		it("refuses a token older than the participant's last role change in the meeting", async () => {
			await expect(
				validateWith({ ...sameInstant, participantTokensRevokedAt: ISSUED_AT + 1 })
			).rejects.toMatchObject({ statusCode: 401 });
		});

		// The handlers that gate a feature on the room config or its lock take them from the room the validator read,
		// so that read has to carry both, and a refused token must not leave a room behind for them.
		describe('the room it shares with the rest of the request', () => {
			const validateInRequest = (updates: typeof sameInstant) =>
				requestSessionService.run(async () => {
					const outcome = await validateWith(updates).then(
						() => 'accepted',
						() => 'refused'
					);
					return { outcome, room: requestSessionService.getRoom('room-1') };
				});

			it('keeps the room it read, config and access included, once it accepts the token', async () => {
				expect(await validateInRequest(sameInstant)).toEqual({
					outcome: 'accepted',
					room: { roomId: 'room-1', rolesUpdatedAt: ISSUED_AT, config }
				});
				expect(roomRepository.findByRoomId).toHaveBeenCalledWith('room-1', [
					'roomId',
					'roomName',
					'status',
					'owner',
					'roles',
					'rolesUpdatedAt',
					'config',
					'access'
				]);
			});

			it.each([
				["the room's roles", { rolesUpdatedAt: ISSUED_AT + 1 }],
				["the member's permissions", { permissionsUpdatedAt: ISSUED_AT + 1 }],
				["the participant's last role change in the meeting", { participantTokensRevokedAt: ISSUED_AT + 1 }]
			])('keeps no room when it refuses a token older than %s', async (_, update) => {
				expect(await validateInRequest({ ...sameInstant, ...update })).toEqual({
					outcome: 'refused',
					room: undefined
				});
			});
		});
	});

	// The refresh renews a token a few seconds past its expiry, and a demotion is the one change it lets through:
	// it reads the participant after the demotion, so the new token carries the restored permissions.
	describe('verifyRoomMemberToken, as the refresh calls it', () => {
		const refreshOptions = { clockToleranceSeconds: 10, ignoreDemotion: true };
		const metadata = {
			iat: ISSUED_AT,
			issuedAfterRevocation: ISSUED_AT,
			roomId: 'room-1',
			memberId: 'member-1',
			userId: 'user-1'
		};
		const sameInstant = {
			rolesUpdatedAt: ISSUED_AT,
			permissionsUpdatedAt: ISSUED_AT,
			roleUpdatedAt: ISSUED_AT,
			participantTokensRevokedAt: ISSUED_AT
		};

		const verifyWith = (updates: typeof sameInstant, options = refreshOptions) => {
			jest.spyOn(tokenService, 'parseRoomMemberTokenMetadata').mockReturnValue(metadata as never);
			jest.spyOn(roomRepository, 'findByRoomId').mockResolvedValue({
				rolesUpdatedAt: updates.rolesUpdatedAt
			} as MeetRoom);
			jest.spyOn(roomMemberRepository, 'findByRoomAndMemberId').mockResolvedValue({
				permissionsUpdatedAt: updates.permissionsUpdatedAt
			} as MeetRoomMember);
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(
				user({ roleUpdatedAt: updates.roleUpdatedAt })
			);
			jest.spyOn(redisService, 'get').mockResolvedValue(String(updates.participantTokensRevokedAt));

			return tokenService.verifyRoomMemberToken('a-token', options);
		};

		it('verifies the signature with the clock tolerance it is given', async () => {
			await verifyWith(sameInstant);

			expect(tokenService.verifyToken).toHaveBeenCalledWith('a-token', 10);
		});

		it("refuses a token older than the room's roles", async () => {
			await expect(verifyWith({ ...sameInstant, rolesUpdatedAt: ISSUED_AT + 1 })).rejects.toMatchObject({
				statusCode: 401,
				message: 'Invalid token'
			});
		});

		it("refuses a token older than the member's permissions", async () => {
			await expect(verifyWith({ ...sameInstant, permissionsUpdatedAt: ISSUED_AT + 1 })).rejects.toMatchObject({
				statusCode: 401,
				message: 'Invalid token'
			});
		});

		it("refuses a token older than the user's role", async () => {
			await expect(verifyWith({ ...sameInstant, roleUpdatedAt: ISSUED_AT + 1 })).rejects.toMatchObject({
				statusCode: 401,
				message: 'Invalid token'
			});
		});

		it('lets a database failure through instead of refusing the token', async () => {
			jest.spyOn(tokenService, 'parseRoomMemberTokenMetadata').mockReturnValue(metadata as never);
			jest.spyOn(roomRepository, 'findByRoomId').mockRejectedValue(new Error('mongo down'));

			await expect(tokenService.verifyRoomMemberToken('a-token', refreshOptions)).rejects.toThrow('mongo down');
		});

		it('answers 401 for a token whose claims cannot be parsed', async () => {
			jest.spyOn(tokenService, 'parseRoomMemberTokenMetadata').mockImplementation(() => {
				throw new Error('malformed');
			});

			await expect(tokenService.verifyRoomMemberToken('a-token', refreshOptions)).rejects.toMatchObject({
				statusCode: 401,
				message: 'Invalid token'
			});
		});

		it("accepts a token older than the participant's demotion, which every other endpoint refuses", async () => {
			const demoted = { ...sameInstant, participantTokensRevokedAt: ISSUED_AT + 1 };

			await expect(verifyWith(demoted)).resolves.toMatchObject({ metadata });
			await expect(
				verifyWith(demoted, { clockToleranceSeconds: 0, ignoreDemotion: false })
			).rejects.toMatchObject({ statusCode: 401 });
		});
	});

	// The routes list these two in priority order today, so only the sort keeps the credential that
	// wins from following the declaration instead.
	it('lets the API key decide over an access token that arrives with it', async () => {
		const apiUser = user({ userId: 'api-user' });
		jest.spyOn(apiKeyService, 'validateApiKey').mockResolvedValue(true);
		jest.spyOn(userService, 'getUserAssociatedWithApiKey').mockResolvedValue(apiUser);
		jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
			iat: ISSUED_AT,
			tokenType: TokenType.ACCESS
		} as never);
		jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user());
		const request = requestWith({ authorization: 'Bearer a-token', 'x-api-key': 'a-key' });
		const next = jest.fn() as NextFunction;

		await withAuth(accessTokenValidator(MeetUserRole.ADMIN), apiKeyValidator)(request, mockResponse(), next);

		expect(next).toHaveBeenCalled();
		expect(requestSessionService.setUser).toHaveBeenCalledWith(apiUser);
		expect(userRepository.findByUserId).not.toHaveBeenCalled();
	});

	it('lets the room member token decide over an access token that arrives with it', async () => {
		jest.spyOn(tokenService, 'parseRoomMemberTokenMetadata').mockReturnValue({
			iat: ISSUED_AT,
			roomId: 'room-1'
		} as never);
		jest.spyOn(roomRepository, 'findByRoomId').mockResolvedValue({ rolesUpdatedAt: ISSUED_AT } as never);
		jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user());
		const request = requestWith({ authorization: 'Bearer a-token', 'x-room-member-token': 'Bearer a-token' });
		const next = jest.fn() as NextFunction;

		await withAuth(accessTokenValidator(MeetUserRole.ADMIN), roomMemberTokenValidator)(
			request,
			mockResponse(),
			next
		);

		expect(next).toHaveBeenCalled();
		expect(requestSessionService.setRoomMemberTokenInfo).toHaveBeenCalled();
	});

	it('decides a request that carries only an access token by that token', async () => {
		jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
			iat: ISSUED_AT,
			tokenType: TokenType.ACCESS
		} as never);
		const signedIn = user();
		jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(signedIn);
		const next = jest.fn() as NextFunction;

		await withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN))(
			requestWith({ authorization: 'Bearer a-token' }),
			mockResponse(),
			next
		);

		expect(next).toHaveBeenCalled();
		expect(requestSessionService.setUser).toHaveBeenCalledWith(signedIn);
	});

	it('decides a request that carries only a room member token by that token', async () => {
		jest.spyOn(tokenService, 'parseRoomMemberTokenMetadata').mockReturnValue({
			iat: ISSUED_AT,
			roomId: 'room-1'
		} as never);
		jest.spyOn(roomRepository, 'findByRoomId').mockResolvedValue({ rolesUpdatedAt: ISSUED_AT } as never);
		const next = jest.fn() as NextFunction;

		await withAuth(apiKeyValidator, roomMemberTokenValidator)(
			requestWith({ 'x-room-member-token': 'Bearer a-token' }),
			mockResponse(),
			next
		);

		expect(next).toHaveBeenCalled();
		expect(requestSessionService.setRoomMemberTokenInfo).toHaveBeenCalled();
	});

	it('lets a request with no credential at all through an anonymous route', async () => {
		const next = jest.fn() as NextFunction;
		const res = mockResponse();

		await withAuth(allowAnonymous)(requestWith(), res, next);

		expect(next).toHaveBeenCalled();
		expect(res.status).not.toHaveBeenCalled();
	});

	/**
	 * A deployment's API key is the credential of the integrations built against it, so a key the
	 * server does not know must be refused as such, and not pass for a missing credential.
	 */
	describe('apiKeyValidator', () => {
		it('refuses a key the server does not know', async () => {
			jest.spyOn(apiKeyService, 'validateApiKey').mockResolvedValue(false);

			await expect(apiKeyValidator.validate(requestWith({ 'x-api-key': 'invalid-key' }))).rejects.toMatchObject({
				statusCode: 401,
				message: 'Invalid API key'
			});
		});

		it('refuses a stored key sent with a Bearer prefix', async () => {
			jest.restoreAllMocks();
			jest.spyOn(apiKeyService, 'getApiKeys').mockResolvedValue([{ key: 'a-key', creationDate: 1 }]);
			jest.spyOn(userService, 'getUserAssociatedWithApiKey').mockResolvedValue(user());

			await expect(apiKeyValidator.validate(requestWith({ 'x-api-key': 'a-key' }))).resolves.toBeUndefined();
			await expect(apiKeyValidator.validate(requestWith({ 'x-api-key': 'Bearer a-key' }))).rejects.toMatchObject({
				statusCode: 401,
				message: 'Invalid API key'
			});
		});

		it('refuses a valid key with no user behind it', async () => {
			jest.spyOn(apiKeyService, 'validateApiKey').mockResolvedValue(true);
			jest.spyOn(userService, 'getUserAssociatedWithApiKey').mockResolvedValue(null as never);

			await expect(apiKeyValidator.validate(requestWith({ 'x-api-key': 'a-key' }))).rejects.toMatchObject({
				statusCode: 403
			});
		});

		it('answers 500, not 401, when the stored API keys cannot be read', async () => {
			jest.restoreAllMocks();
			jest.spyOn(apiKeyService, 'getApiKeys').mockRejectedValue(new Error('mongo down'));
			const error = jest.spyOn(logger, 'error').mockImplementation(() => {});
			const res = mockResponse();

			await withAuth(apiKeyValidator)(requestWith({ 'x-api-key': 'a-key' }), res, jest.fn() as NextFunction);

			expect(answered(res).status).toBe(500);
			error.mockRestore();
		});
	});

	/**
	 * An anonymous route is not the same as an unidentified caller: a signed-in owner or admin
	 * opening a room through a shared link is still themselves, and that is what gives them their
	 * own permissions instead of the link's when the room member token is minted.
	 */
	describe('allowAnonymous', () => {
		beforeEach(() => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.ACCESS,
				sid: 'session-1'
			});
		});

		it('carries a signed-in user into an anonymous request', async () => {
			const signedIn = user();
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(signedIn);

			await allowAnonymous.validate(accessTokenRequest());

			expect(requestSessionService.setUser).toHaveBeenCalledWith(signedIn);
		});

		it('stays anonymous when the request carries no token', async () => {
			await allowAnonymous.validate(requestWith());

			expect(requestSessionService.setUser).not.toHaveBeenCalled();
		});

		it('stays anonymous, rather than failing, when the token riding along is stale', async () => {
			jest.spyOn(tokenService, 'verifyToken').mockRejectedValue(new Error('token expired'));

			await allowAnonymous.validate(accessTokenRequest());

			expect(requestSessionService.setUser).not.toHaveBeenCalled();
		});

		it('stays anonymous when the token riding along belongs to a session that logged out', async () => {
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user());
			await container.get(UserTokenRevocationService).revokeSession('session-1');

			await allowAnonymous.validate(accessTokenRequest());

			expect(requestSessionService.setUser).not.toHaveBeenCalled();
		});

		it('stays anonymous when the token names a user who no longer exists', async () => {
			jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(null as never);

			await allowAnonymous.validate(accessTokenRequest());

			expect(requestSessionService.setUser).not.toHaveBeenCalled();
		});
	});

	describe('reading the records a credential depends on', () => {
		const held = <T>(value: T) => {
			let release!: () => void;
			const promise = new Promise<T>((resolve) => (release = () => resolve(value)));
			return { promise, release };
		};
		const pending = () => new Promise(setImmediate);

		beforeEach(() => {
			jest.spyOn(tokenService, 'parseTokenMetadata').mockReturnValue({
				iat: ISSUED_AT,
				tokenType: TokenType.ACCESS
			} as never);
		});

		it('reads the user of an access token and its revocations at the same time', async () => {
			const userRead = held(user());
			jest.spyOn(userRepository, 'findByUserId').mockReturnValue(userRead.promise as never);
			const revocationsRead = jest.spyOn(redisService, 'getMany');

			const validation = accessTokenValidator(MeetUserRole.ADMIN).validate(accessTokenRequest());
			await pending();

			expect(revocationsRead).toHaveBeenCalled();
			userRead.release();
			await validation;
			expect(requestSessionService.setUser).toHaveBeenCalled();
		});

		it('reads the API keys and the user behind them at the same time', async () => {
			const keysRead = held(true);
			jest.spyOn(apiKeyService, 'validateApiKey').mockReturnValue(keysRead.promise);
			const userRead = jest.spyOn(userService, 'getUserAssociatedWithApiKey').mockResolvedValue(user());

			const validation = apiKeyValidator.validate(requestWith({ 'x-api-key': 'a-key' }));
			await pending();

			expect(userRead).toHaveBeenCalled();
			keysRead.release();
			await validation;
			expect(requestSessionService.setUser).toHaveBeenCalled();
		});

		it('reads the user of the access token riding along a room member token while it checks that token', async () => {
			const roomMemberTokenCheck = held({ participantIdentity: 'user-1', metadata: {}, room: {} });
			jest.spyOn(tokenService, 'verifyRoomMemberToken').mockReturnValue(roomMemberTokenCheck.promise as never);
			jest.spyOn(requestSessionService, 'setRoom').mockImplementation(() => {});
			const userRead = jest.spyOn(userRepository, 'findByUserId').mockResolvedValue(user());

			const validation = roomMemberTokenValidator.validate(
				requestWith({ 'x-room-member-token': 'Bearer a-token', authorization: 'Bearer a-token' })
			);
			await pending();

			expect(userRead).toHaveBeenCalled();
			roomMemberTokenCheck.release();
			await validation;
			expect(requestSessionService.setUser).toHaveBeenCalled();
		});
	});
});
