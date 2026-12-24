import type {
	MeetChatChannel,
	MeetChatFileEntry,
	MeetChatFileFilters,
	MeetChatFileType,
	MeetChatHistoryMessage,
	MeetChatMessage,
	MeetChatMessageSender
} from '@openvidu-meet/typings';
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
 * Serves the saved chat of a room to the participants of its meeting in progress and to the integrator.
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
	 * message whose sender no longer has access to the room carries `sender.formerMember`.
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
		const messages = await this.readHistory(roomId, participantIdentity, channel, (meetingId) =>
			this.chatMessageRepository.findPage({ roomId, meetingId, channel }, page)
		);

		return { ...messages, items: await this.markFormerMembers(roomId, messages.items) };
	}

	/**
	 * Returns a page of every saved message of a room, newest first, whatever `chat.history` says: none when the
	 * room's config does not save its chat.
	 *
	 * @param roomId - The ID of the room
	 * @param query - The chat and the meeting to narrow to, the page size and the token of the page to continue from
	 * @throws A 404 error when the room does not exist and a 400 error when the page token is not one this API issued
	 */
	async listRoomMessages(
		roomId: string,
		{
			meetingId,
			channel,
			...page
		}: { meetingId?: string; channel?: MeetChatChannel; maxItems: number; nextPageToken?: string }
	): Promise<PaginatedResult<MeetChatMessage>> {
		const { config } = await this.roomService.getMeetRoom(roomId, ['config']);

		if (!MeetRoomHelper.savesChat(config)) {
			return { items: [], isTruncated: false };
		}

		return this.chatMessageRepository.findPage({ roomId, meetingId, channel }, page);
	}

	/**
	 * Returns a page of the files of every saved message of a room, newest message first, whatever `chat.history` says:
	 * none when the room's config does not save its chat. The senders are labelled as {@link listMessages} does.
	 *
	 * @param roomId - The ID of the room
	 * @param filters - The name, type and chat to narrow to, the page size and the token of the page to continue from
	 * @throws The errors of {@link listRoomMessages}
	 */
	async listRoomFiles(
		roomId: string,
		{ channel, ...filters }: Omit<MeetChatFileFilters, 'maxItems'> & { maxItems: number }
	): Promise<PaginatedResult<MeetChatFileEntry>> {
		const { config } = await this.roomService.getMeetRoom(roomId, ['config']);

		if (!MeetRoomHelper.savesChat(config)) {
			return { items: [], isTruncated: false };
		}

		const files = await this.chatMessageRepository.findFiles({ roomId, channel }, filters);

		return { ...files, items: await this.markFormerMembers(roomId, files.items) };
	}

	/**
	 * Returns a page of the files of the saved messages of a chat that {@link listMessages} shows, newest message first
	 * and the files of a message in the order it lists them, with the same checks, the same empty page and the senders
	 * labelled the same.
	 *
	 * @param roomId - The ID of the room
	 * @param participantIdentity - The identity of the participant who reads the files
	 * @param channel - The chat whose files are read
	 * @param page - The type of the files, the page size and the token of the page to continue from
	 * @throws The errors of {@link listMessages}
	 */
	async listFiles(
		roomId: string,
		participantIdentity: string,
		channel: MeetChatChannel,
		{ type, ...page }: { type?: MeetChatFileType; maxItems: number; nextPageToken?: string }
	): Promise<PaginatedResult<MeetChatFileEntry>> {
		const files = await this.readHistory(roomId, participantIdentity, channel, (meetingId) =>
			this.chatMessageRepository.findFiles({ roomId, channel, meetingId }, { type, ...page })
		);

		return { ...files, items: await this.markFormerMembers(roomId, files.items) };
	}

	/**
	 * Runs a read of the stored chat, given the id of the meeting in progress with `current_meeting` and none with
	 * `all_meetings`. Nothing is read, and the result is empty, when the meeting does not save its chat or
	 * `chat.history` is `none`.
	 */
	private async readHistory<T>(
		roomId: string,
		participantIdentity: string,
		channel: MeetChatChannel,
		read: (meetingId?: string) => Promise<PaginatedResult<T>>
	): Promise<PaginatedResult<T>> {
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

		return read(history === MeetChatHistory.ALL_MEETINGS ? undefined : meetingRoom.sid);
	}

	/**
	 * Labels the messages whose sender no longer has access to the room. A sender whose identity is a member's
	 * keeps it; otherwise only a user can still have access, through an account that is the room's owner or an
	 * administrator, or while the room's user access is on. Anonymous and system senders never lose it.
	 */
	protected async markFormerMembers<T extends { sender: MeetChatMessageSender }>(
		roomId: string,
		items: T[]
	): Promise<T[]> {
		const identities = [
			...new Set(
				items
					.filter(({ sender }) => this.mayBeFormerMember(sender.type))
					.map(({ sender }) => sender.participantIdentity!)
			)
		];

		if (identities.length === 0) {
			return items;
		}

		const [members, users, room] = await Promise.all([
			this.roomMemberRepository.findByRoomAndMemberIds(roomId, identities, ['memberId']),
			this.userRepository.findByUserIds(identities, ['userId', 'role']),
			this.roomService.getMeetRoom(roomId, ['owner', 'access'])
		]);
		const memberIds = new Set(members.map(({ memberId }) => memberId));
		const userRoles = new Map(users.map(({ userId, role }) => [userId, role]));

		const hasAccess = ({ type, participantIdentity }: MeetChatMessageSender): boolean => {
			if (memberIds.has(participantIdentity!)) return true;

			if (type !== MeetParticipantType.USER) return false;

			const role = userRoles.get(participantIdentity!);
			return (
				role !== undefined &&
				(room.access.user.enabled || participantIdentity === room.owner || role === MeetUserRole.ADMIN)
			);
		};

		return items.map((item) =>
			this.mayBeFormerMember(item.sender.type) && !hasAccess(item.sender)
				? { ...item, sender: { ...item.sender, formerMember: true } }
				: item
		);
	}

	protected mayBeFormerMember(type: MeetChatMessageSender['type']): boolean {
		return type === MeetParticipantType.USER || type === MeetParticipantType.IDENTIFIED_GUEST;
	}
}
