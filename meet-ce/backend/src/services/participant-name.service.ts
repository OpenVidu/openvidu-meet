import { inject, injectable } from 'inversify';
import ms from 'ms';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { RedisKeyName } from '../models/redis.model.js';
import { LoggerService } from './logger.service.js';
import { RedisService } from './redis.service.js';

// Takes the requested name when it is free or held by the same identity (returns 0), otherwise the smallest
// free numbered name (returns its number); a reserved name is never free
const RESERVE_UNIQUE_NAME_SCRIPT = `
local function reserve(key, member)
	redis.call('SET', key, ARGV[2], 'PX', ARGV[3])
	redis.call('SADD', KEYS[2], member)
	redis.call('PEXPIRE', KEYS[2], ARGV[3])
end

local current = redis.call('GET', KEYS[1])
local available = not current
if current then
	local ok, reservation = pcall(cjson.decode, current)
	available = ok and type(reservation) == 'table' and reservation.identity == ARGV[1]
end
if available and ARGV[7] ~= '1' then
	reserve(KEYS[1], ARGV[4])
	return 0
end

local number = 1
while redis.call('EXISTS', ARGV[5] .. number) == 1 do
	number = number + 1
end
reserve(ARGV[5] .. number, ARGV[6] .. number)
return number
`;

const RELEASE_NAME_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if not current then
	return 0
end
local ok, reservation = pcall(cjson.decode, current)
if ok and type(reservation) == 'table' and (reservation.identity ~= ARGV[1] or reservation.reservedAt > tonumber(ARGV[2])) then
	return 0
end
redis.call('DEL', KEYS[1])
redis.call('SREM', KEYS[2], ARGV[3])
return 1
`;

const RELEASE_ALL_NAMES_SCRIPT = `
local names = redis.call('SMEMBERS', KEYS[1])
for _, name in ipairs(names) do
	redis.call('DEL', ARGV[1] .. name)
end
redis.call('DEL', KEYS[1])
return #names
`;

@injectable()
export class ParticipantNameService {
	private readonly PARTICIPANT_NAME_TTL = ms(INTERNAL_CONFIG.PARTICIPANT_NAME_RESERVATION_TTL);

	constructor(
		@inject(RedisService) protected redisService: RedisService,
		@inject(LoggerService) protected logger: LoggerService
	) {}

	/**
	 * Reserves a unique participant name for a room in one atomic Redis step.
	 * If the requested name is taken by another identity, it gets the smallest free numeric suffix. A name
	 * held by the same identity, an earlier session of the same member or user, is taken over. The reserved
	 * name always counts as taken, except in an encrypted room, whose names the server cannot read.
	 *
	 * @param roomId - The room identifier
	 * @param requestedName - The desired participant name
	 * @param participantIdentity - The identity of the participant the name is reserved for
	 * @param encrypted - Whether the room has end-to-end encryption
	 * @returns Promise<string> - The reserved unique name
	 */
	async reserveUniqueName(
		roomId: string,
		requestedName: string,
		participantIdentity: string,
		encrypted: boolean
	): Promise<string> {
		// Numbered from the base name, so "BOB_1" taken gives "BOB_2" rather than "BOB_1_1"
		const { baseName, originalCaseBase } = this.extractBaseName(requestedName);
		const normalizedBaseName = baseName.toLowerCase();
		const normalizedName = requestedName.toLowerCase();
		const isReserved = !encrypted && normalizedName === INTERNAL_CONFIG.RESERVED_NAME;
		const reservation = JSON.stringify({ identity: participantIdentity, reservedAt: Date.now() });

		const number = (await this.redisService.runScript(
			RESERVE_UNIQUE_NAME_SCRIPT,
			[this.getNameKey(roomId, normalizedName), this.getNamesKey(roomId)],
			[
				participantIdentity,
				reservation,
				this.PARTICIPANT_NAME_TTL,
				normalizedName,
				this.getNameKey(roomId, `${normalizedBaseName}_`),
				`${normalizedBaseName}_`,
				isReserved ? '1' : '0'
			]
		)) as number;
		const reservedName = number === 0 ? requestedName : `${originalCaseBase}_${number}`;

		this.logger.verbose(`Reserved name '${reservedName}' for room '${roomId}'`);
		return reservedName;
	}

	/**
	 * Releases the name a session of a participant reserved, making it and its number suffix available
	 * for others. A reservation taken over after that
	 * session joined belongs to a newer session of the same identity, so it is kept.
	 *
	 * @param roomId - The room identifier
	 * @param participantName - The name to release
	 * @param participantIdentity - The identity of the leaving session
	 * @param joinedAt - When the leaving session joined, in milliseconds since epoch
	 */
	async releaseName(
		roomId: string,
		participantName: string,
		participantIdentity: string,
		joinedAt: number
	): Promise<void> {
		const normalizedName = participantName.toLowerCase();

		try {
			const released = await this.redisService.runScript(
				RELEASE_NAME_SCRIPT,
				[this.getNameKey(roomId, normalizedName), this.getNamesKey(roomId)],
				[participantIdentity, joinedAt, normalizedName]
			);

			if (released !== 1) {
				this.logger.verbose(`Name '${participantName}' for room '${roomId}' is held by a newer session`);
				return;
			}

			this.logger.verbose(`Released name '${participantName}' for room '${roomId}'`);
		} catch (error) {
			this.logger.warn(`Error releasing name '${participantName}' for room '${roomId}':`, error);
		}
	}

	/**
	 * Checks if a participant name is currently reserved in a room.
	 *
	 * @param roomId - The room identifier
	 * @param participantName - The name to check
	 * @returns Promise<boolean> - True if the name is reserved
	 */
	async isNameReserved(roomId: string, participantName: string): Promise<boolean> {
		return await this.redisService.exists(this.getNameKey(roomId, participantName.toLowerCase()));
	}

	/**
	 * Releases every name reserved in a room, when its meeting ends.
	 *
	 * @param roomId - The room identifier
	 */
	async releaseAllNames(roomId: string): Promise<void> {
		try {
			const released = await this.redisService.runScript(
				RELEASE_ALL_NAMES_SCRIPT,
				[this.getNamesKey(roomId)],
				[`${RedisKeyName.ROOM_PARTICIPANTS}${roomId}:`]
			);
			this.logger.verbose(`Released ${String(released)} participant names of room '${roomId}'`);
		} catch (error) {
			this.logger.warn(`Error releasing the participant names of room '${roomId}'`, error);
		}
	}

	private getNameKey(roomId: string, normalizedName: string): string {
		return `${RedisKeyName.ROOM_PARTICIPANTS}${roomId}:${normalizedName}`;
	}

	private getNamesKey(roomId: string): string {
		return `${RedisKeyName.ROOM_PARTICIPANT_NAMES}${roomId}`;
	}

	/**
	 * Extracts the base name from a participant name that may have a numeric suffix.
	 * This prevents infinite concatenation of suffixes (e.g., "BOB_1_1_1...").
	 *
	 * Examples:
	 * - "BOB" -> { baseName: "BOB", originalCaseBase: "BOB" }
	 * - "BOB_1" -> { baseName: "BOB", originalCaseBase: "BOB" }
	 * - "Alice_42" -> { baseName: "Alice", originalCaseBase: "Alice" }
	 * - "John_Doe_5" -> { baseName: "John_Doe", originalCaseBase: "John_Doe" }
	 *
	 * @private
	 * @param name - The participant name to extract base from
	 * @returns Object with baseName (lowercase) and originalCaseBase (original case)
	 */
	private extractBaseName(name: string): { baseName: string; originalCaseBase: string } {
		// Match pattern: anything ending with underscore followed by one or more digits
		const match = name.match(/^(.+)_(\d+)$/);

		if (match) {
			// Name has a numeric suffix, extract the base name
			const originalCaseBase = match[1];
			return {
				baseName: originalCaseBase.toLowerCase(),
				originalCaseBase: originalCaseBase
			};
		}

		// No numeric suffix, the whole name is the base
		return {
			baseName: name.toLowerCase(),
			originalCaseBase: name
		};
	}
}
