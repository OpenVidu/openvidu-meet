import { MeetDataTopicPrefix, MeetSignalType } from '@openvidu-meet/typings';
import { DataTopic } from './data-topic.model';

describe('data topics', () => {
	it('every chat topic starts with the prefix of the chat', () => {
		for (const topic of Object.values(DataTopic)) {
			expect(topic.startsWith(MeetDataTopicPrefix.CHAT)).withContext(topic).toBeTrue();
		}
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
			[MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE]: MeetDataTopicPrefix.CHAT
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
