import { MeetChatMessage, participantTypeOf } from '@openvidu-meet/typings';
import type { Room } from '../openvidu-components';
import { parseParticipantMetadata } from '../openvidu-components';
import type { ChatMessage } from '../openvidu-components/models/chat.model';

/**
 * What the `chatMessageReceived` event and the result of `chatSendMessage` carry for a message of the chat shown:
 * its sender is looked up among the participants of the room. `undefined` when the message has no id or sender, or
 * the room or the meeting's start is not known yet.
 */
export const toEmbeddedChatMessage = async (
	{ messageId, channel, message, sentAt, identity, system, replyTo, mentions, files }: ChatMessage,
	room: Room | undefined,
	roomId: string | undefined,
	meetingStartDate: number | undefined
): Promise<MeetChatMessage | undefined> => {
	const author = [room?.localParticipant, ...(room?.remoteParticipants.values() ?? [])].find(
		(participant) => participant?.identity === identity
	);
	const sender = author
		? {
				participantIdentity: author.identity,
				participantName: author.name,
				type: participantTypeOf(parseParticipantMetadata(author.metadata) ?? {})
			}
		: system && { type: 'system' as const };

	if (!room || !messageId || !sender || meetingStartDate === undefined) return undefined;

	return {
		messageId,
		roomId: roomId ?? '',
		meetingId: await room.getSid(),
		channel: channel ?? 'all',
		sendDate: sentAt,
		meetingStartDate,
		text: message,
		sender,
		...(replyTo && { replyTo }),
		...(mentions && { mentions }),
		...(files && { files })
	};
};
