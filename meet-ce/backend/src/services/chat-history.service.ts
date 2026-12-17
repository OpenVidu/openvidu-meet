import type { MeetChatChannel, MeetChatHistoryMessage, MeetChatMessage } from '@openvidu-meet/typings';
import { MeetChatHistory, MeetParticipantType, MeetUserRole } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import type { PaginatedResult } from '../models/database.model.js';
import { errorChatReaderNotInMeeting } from '../models/error.model.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { RoomMemberRepository } from '../repositories/room-member.repository.js';
import { UserRepository } from '../repositories/user.repository.js';
import { LiveKitService } from './livekit.service.js';
import { MeetingService } from './meeting.service.js';
import { RoomService } from './room.service.js';

/**
 * Serves the saved chat of a room to the participants of its meeting in progress.
 */
@injectable()
export class ChatHistoryService {
	constructor(
		@inject(MeetingService) protected meetingService: MeetingService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(RoomService) protected roomService: RoomService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(RoomMemberRepository) protected roomMemberRepository: RoomMemberRepository,
		@inject(UserRepository) protected userRepository: UserRepository
	) {}

	/**
	 * Returns a page of the saved messages of a chat the meeting in progress of a room shows, newest first: none with
	 * `chat.history` `none`, the meeting's with `current_meeting` and the room's with `all_meetings`. The page is
	 * empty when the meeting does not save its chat. Whether the reader may read the chat is up to the caller. A
	 * message whose sender no longer has access to the room carries `participant.formerMember`.
	 *
	 * @param roomId - The ID of the room
	 * @param participantIdentity - The identity of the participant who reads the history
	 * @param channel - The chat whose history is read
	 * @param page - The page size and the token of the page to continue from
	 * @throws A 403 error when the participant is not in the meeting (no meeting in progress included), a 503
	 * error when LiveKit refuses the connection and a 400 error when the page token is not one this API issued
	 */
	async listMessages(
		roomId: string,
		participantIdentity: string,
		channel: MeetChatChannel,
		page: { maxItems: number; nextPageToken?: string }
	): Promise<PaginatedResult<MeetChatHistoryMessage>> {
		if (!(await this.meetingService.isInMeeting(roomId, participantIdentity))) {
			throw errorChatReaderNotInMeeting(participantIdentity, roomId);
		}

		const meetingRoom = await this.livekitService.findRoomOrUnavailable(roomId);

		if (!meetingRoom) {
			throw errorChatReaderNotInMeeting(participantIdentity, roomId);
		}

		const history = MeetRoomHelper.metadataChatHistory(meetingRoom.metadata);

		if (!MeetRoomHelper.metadataSavesChat(meetingRoom.metadata) || history === MeetChatHistory.NONE) {
			return { items: [], isTruncated: false };
		}

		const messages =
			history === MeetChatHistory.ALL_MEETINGS
				? await this.chatMessageRepository.findByRoom(roomId, channel, page)
				: await this.chatMessageRepository.findByMeeting(roomId, meetingRoom.sid, channel, page);

		return { ...messages, items: await this.markFormerMembers(roomId, messages.items) };
	}

	/**
	 * Labels the messages whose sender no longer has access to the room. A sender whose identity is a member's
	 * keeps it; otherwise only a user can still have access, through an account that is the room's owner or an
	 * administrator, or while the room's user access is on. Anonymous and system senders never lose it.
	 */
	protected async markFormerMembers(roomId: string, messages: MeetChatMessage[]): Promise<MeetChatHistoryMessage[]> {
		const identities = [
			...new Set(
				messages
					.filter(({ participant }) => this.mayBeFormerMember(participant.type))
					.map(({ participant }) => participant.participantIdentity!)
			)
		];

		if (identities.length === 0) {
			return messages;
		}

		const [members, users, room] = await Promise.all([
			this.roomMemberRepository.findByRoomAndMemberIds(roomId, identities, ['memberId']),
			this.userRepository.findByUserIds(identities, ['userId', 'role']),
			this.roomService.getMeetRoom(roomId, ['owner', 'access'])
		]);
		const memberIds = new Set(members.map(({ memberId }) => memberId));
		const userRoles = new Map(users.map(({ userId, role }) => [userId, role]));

		const hasAccess = ({ type, participantIdentity }: MeetChatMessage['participant']): boolean => {
			if (memberIds.has(participantIdentity!)) return true;

			if (type !== MeetParticipantType.USER) return false;

			const role = userRoles.get(participantIdentity!);
			return (
				role !== undefined &&
				(room.access.user.enabled || participantIdentity === room.owner || role === MeetUserRole.ADMIN)
			);
		};

		return messages.map((message) =>
			this.mayBeFormerMember(message.participant.type) && !hasAccess(message.participant)
				? { ...message, participant: { ...message.participant, formerMember: true } }
				: message
		);
	}

	protected mayBeFormerMember(type: MeetChatMessage['participant']['type']): boolean {
		return type === MeetParticipantType.USER || type === MeetParticipantType.IDENTIFIED_GUEST;
	}
}
