import type { MeetChatChannel } from '@openvidu-meet/typings';
import { chatAccessOf } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';

/**
 * What the server decides before it stores what a participant sent through their saving connection: `allowed`,
 * `refused` (the participant is listed without the right) or `unconfirmed` (LiveKit cannot be read, or does not list
 * the participant, so nothing is known).
 */
export type ChatWriteVerdict = 'allowed' | 'refused' | 'unconfirmed';

/**
 * Tells whether a participant writes in a chat from what LiveKit, which every replica shares, lists of them now, so a
 * promotion or a demotion counts at once on any replica. Nothing is kept between requests.
 */
@injectable()
export class ChatAccessService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(LiveKitService) protected livekitService: LiveKitService
	) {}

	/**
	 * Whether the participant writes in `channel` and, with `chatAdmin`, also holds `chatAdmin`. The chat with
	 * everyone asks nothing of LiveKit unless `chatAdmin` is needed: the saving connection already checked the token.
	 */
	async canWrite(
		roomId: string,
		participantIdentity: string,
		channel: MeetChatChannel,
		{ chatAdmin = false } = {}
	): Promise<ChatWriteVerdict> {
		if (channel === 'all' && !chatAdmin) return 'allowed';

		try {
			const participant = await this.livekitService.findParticipant(roomId, participantIdentity);
			const live = participant && MeetParticipantHelper.parseMeetingMetadata(participant);

			if (!live) return 'unconfirmed';

			return chatAccessOf(channel, live).write && (!chatAdmin || live.permissions.chatAdmin)
				? 'allowed'
				: 'refused';
		} catch (error) {
			this.logger.error(
				`Error checking the permissions of '${participantIdentity}' to write in the '${channel}' chat of room '${roomId}':`,
				error
			);
			return 'unconfirmed';
		}
	}
}
