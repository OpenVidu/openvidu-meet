import type { MeetRoomMemberPermissions, MeetRoomMemberUIBadge } from '@openvidu-meet/typings';

/** Participant attribute the media server reads to restrict the data topics a participant publishes and receives. */
export const DATA_PERMISSIONS_ATTRIBUTE = 'openvidu.data.permissions';

/** Topic of the live transcription, which the captions assistant publishes and a participant receives with captions on. */
export const TRANSCRIPTION_TOPIC = 'lk.transcription';

/** The topic patterns a participant may publish and receive, as the media server reads them. */
export interface DataTopics {
	publish: string[];
	subscribe: string[];
}

/** What the topics of a participant follow: their permissions and their role, from their badge. */
export interface DataTopicMember {
	permissions: MeetRoomMemberPermissions;
	badge?: MeetRoomMemberUIBadge;
}
