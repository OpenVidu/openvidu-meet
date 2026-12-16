import { MEET_CHAT_TOPIC_PREFIXES, MeetChatChannel } from '@openvidu-meet/typings';

/**
 * What a chat data topic carries: a message, a reaction to one, an edit of one or a deletion of one.
 * @internal
 */
export enum ChatTopicKind {
	MESSAGE = 'message',
	REACTION = 'reaction',
	EDIT = 'edit',
	DELETE = 'delete'
}

/**
 * The data topic a chat carries a kind of change on.
 * @internal
 */
export const chatTopicOf = (channel: MeetChatChannel, kind: ChatTopicKind): string =>
	`${MEET_CHAT_TOPIC_PREFIXES[channel]}${kind}`;
