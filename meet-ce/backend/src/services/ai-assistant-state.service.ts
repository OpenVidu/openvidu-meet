import type { MeetAssistantCapabilityName } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import ms from 'ms';
import { RedisKeyName } from '../models/redis.model.js';
import { RedisService } from './redis.service.js';

/**
 * The participants using an assistant capability in a room, as a Redis set shared by every replica. A member is
 * the LiveKit session (`sid`) of a participant in the meeting, or the identity of a caller who is not in it.
 */
@injectable()
export class AiAssistantStateService {
	// Defensive TTL on the set so a missed cleanup doesn't leak forever.
	private readonly PARTICIPANT_SET_TTL_MS = ms('24h');

	constructor(@inject(RedisService) protected redisService: RedisService) {}

	/** Adds the member to the set and refreshes the TTL on the key. */
	async addParticipant(roomId: string, capability: MeetAssistantCapabilityName, member: string): Promise<void> {
		await this.redisService.addToSet(this.getSetKey(roomId, capability), member, this.PARTICIPANT_SET_TTL_MS);
	}

	/** @returns 1 if the member was previously in the set, 0 otherwise. */
	async removeParticipant(roomId: string, capability: MeetAssistantCapabilityName, member: string): Promise<number> {
		return this.redisService.removeFromSet(this.getSetKey(roomId, capability), member);
	}

	async isParticipant(roomId: string, capability: MeetAssistantCapabilityName, member: string): Promise<boolean> {
		return this.redisService.isSetMember(this.getSetKey(roomId, capability), member);
	}

	async countParticipants(roomId: string, capability: MeetAssistantCapabilityName): Promise<number> {
		return this.redisService.getCardinality(this.getSetKey(roomId, capability));
	}

	async clearParticipants(roomId: string, capability: MeetAssistantCapabilityName): Promise<void> {
		await this.redisService.delete(this.getSetKey(roomId, capability));
	}

	protected getSetKey(roomId: string, capability: MeetAssistantCapabilityName): string {
		return `${RedisKeyName.AI_ASSISTANT_PARTICIPANTS}${roomId}:${capability}`;
	}
}
