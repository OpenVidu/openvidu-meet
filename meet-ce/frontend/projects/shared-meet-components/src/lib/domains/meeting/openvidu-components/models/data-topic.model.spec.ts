import {
	MEET_CHAT_CHANNELS,
	MEET_CHAT_TOPIC_PREFIXES,
	MeetDataTopicPrefix,
	MeetSignalType
} from '@openvidu-meet/typings';
import { ChatTopicKind, chatTopicOf } from './data-topic.model';

describe('data topics', () => {
	it('every chat topic starts with the prefix of its chat', () => {
		for (const channel of MEET_CHAT_CHANNELS) {
			for (const kind of Object.values(ChatTopicKind)) {
				expect(chatTopicOf(channel, kind).startsWith(MEET_CHAT_TOPIC_PREFIXES[channel]))
					.withContext(`${channel} ${kind}`)
					.toBeTrue();
			}
		}
	});

	it('the topics of the two chats are different', () => {
		expect(chatTopicOf('all', ChatTopicKind.MESSAGE)).toBe('chat.all.message');
		expect(chatTopicOf('moderators', ChatTopicKind.MESSAGE)).toBe('chat.moderators.message');
	});

	it('every signal starts with the prefix of its audience', () => {
		const prefixOf: Record<MeetSignalType, MeetDataTopicPrefix> = {
			[MeetSignalType.MEET_RECORDING_UPDATED]: MeetDataTopicPrefix.SIGNALS,
			[MeetSignalType.MEET_BROADCAST_UPDATED]: MeetDataTopicPrefix.SIGNALS,
			[MeetSignalType.MEET_PARTICIPANT_PERMISSIONS_UPDATED]: MeetDataTopicPrefix.SIGNALS,
			[MeetSignalType.MEET_PARTICIPANT_MEDIA_MUTED]: MeetDataTopicPrefix.SIGNALS,
			[MeetSignalType.MEET_PARTICIPANT_REACTION_SENT]: MeetDataTopicPrefix.SIGNALS,
			[MeetSignalType.MEET_WAITING_PARTICIPANT_LIST_UPDATED]: MeetDataTopicPrefix.WAITING_ADMINS,
			[MeetSignalType.MEET_WAITING_PARTICIPANT_STATUS_CHANGED]: MeetDataTopicPrefix.WAITING_ADMINS,
			[MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE]: MeetDataTopicPrefix.CHAT,
			[MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_MESSAGE]: MeetDataTopicPrefix.CHAT_MODERATORS,
			[MeetSignalType.MEET_CHAT_SYSTEM_DELETE]: MeetDataTopicPrefix.CHAT,
			[MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_DELETE]: MeetDataTopicPrefix.CHAT_MODERATORS,
			[MeetSignalType.MEET_CHAT_SYSTEM_FILE_DELETE]: MeetDataTopicPrefix.CHAT,
			[MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_FILE_DELETE]: MeetDataTopicPrefix.CHAT_MODERATORS
		};

		for (const topic of Object.values(MeetSignalType)) {
			expect(topic.startsWith(prefixOf[topic])).withContext(topic).toBeTrue();
		}
	});

	it('no prefix is the start of another', () => {
		const prefixes = Object.values(MeetDataTopicPrefix);

		for (const prefix of prefixes) {
			expect(prefixes.filter((other) => other.startsWith(prefix)))
				.withContext(prefix)
				.toEqual([prefix]);
		}
	});
});
