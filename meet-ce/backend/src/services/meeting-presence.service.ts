import { inject, injectable } from 'inversify';
import ms from 'ms';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { RedisKeyName } from '../models/redis.model.js';
import { RedisService } from './redis.service.js';

export interface ActiveMeetingPresence {
	roomId: string;
	participantIdentity: string;
}

/**
 * Which users are in the meeting of which rooms, and as which participant. Each mapping is a field of two
 * hashes, one per user and one per room, so either side is read or cleared in one call whatever the size of
 * the keyspace. A hash expires after `MEETING_PRESENCE_TTL` without a new mapping.
 */
@injectable()
export class MeetingPresenceService {
	private readonly PRESENCE_TTL_MS = ms(INTERNAL_CONFIG.MEETING_PRESENCE_TTL);

	constructor(@inject(RedisService) protected redisService: RedisService) {}

	/**
	 * Stores or refreshes the mapping between a user and an active room, along with
	 * the participant identity currently used in that room.
	 *
	 * @param userId User identifier.
	 * @param roomId Room identifier.
	 * @param participantIdentity LiveKit participant identity for this user in the room.
	 */
	async upsertUserInRoom(userId: string, roomId: string, participantIdentity: string): Promise<void> {
		await Promise.all([
			this.redisService.setHashField(this.getUserKey(userId), roomId, participantIdentity, this.PRESENCE_TTL_MS),
			this.redisService.setHashField(this.getRoomKey(roomId), userId, participantIdentity, this.PRESENCE_TTL_MS)
		]);
	}

	/**
	 * Removes the presence mapping for a specific user-room pair in both directions.
	 *
	 * @param userId User identifier.
	 * @param roomId Room identifier.
	 */
	async removeUserFromRoom(userId: string, roomId: string): Promise<void> {
		await Promise.all([
			this.redisService.removeHashField(this.getUserKey(userId), roomId),
			this.redisService.removeHashField(this.getRoomKey(roomId), userId)
		]);
	}

	/**
	 * Retrieves all active room mappings for a user.
	 *
	 * @param userId User identifier.
	 * @returns List of active room-presence entries for the user.
	 */
	async getUserMeetings(userId: string): Promise<ActiveMeetingPresence[]> {
		const meetings = await this.redisService.getHash(this.getUserKey(userId));
		return Object.entries(meetings).map(([roomId, participantIdentity]) => ({ roomId, participantIdentity }));
	}

	/**
	 * Removes all user-presence entries associated with a room, when its meeting ends.
	 *
	 * @param roomId Room identifier.
	 */
	async removeRoomFromAllUsers(roomId: string): Promise<void> {
		const userIds = await this.redisService.getHashFieldNames(this.getRoomKey(roomId));
		await Promise.all(userIds.map((userId) => this.removeUserFromRoom(userId, roomId)));
	}

	/**
	 * Removes all room-presence entries associated with a user, when the account is deleted.
	 *
	 * @param userId User identifier.
	 */
	async removeUserFromAllRooms(userId: string): Promise<void> {
		const roomIds = await this.redisService.getHashFieldNames(this.getUserKey(userId));
		await Promise.all(roomIds.map((roomId) => this.removeUserFromRoom(userId, roomId)));
	}

	private getUserKey(userId: string): string {
		return `${RedisKeyName.USER_ACTIVE_MEETINGS}${userId}`;
	}

	private getRoomKey(roomId: string): string {
		return `${RedisKeyName.ROOM_ACTIVE_USERS}${roomId}`;
	}
}
