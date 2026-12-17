import { ParticipantInfo_Kind } from '@livekit/protocol';
import type { MeetRecordingInfo } from '@openvidu-meet/typings';
import { MeetingEndAction, MeetRecordingStatus, MeetRoomStatus } from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { EgressInfo, ParticipantInfo, Room, WebhookEvent } from 'livekit-server-sdk';
import { WebhookReceiver } from 'livekit-server-sdk';
import ms from 'ms';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MEET_ENV } from '../environment.js';
import { EgressHelper } from '../helpers/egress.helper.js';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
import { RecordingHelper } from '../helpers/recording.helper.js';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import type { EgressWebhookAction } from '../models/egress.model.js';
import { EGRESS_LOST_ERROR } from '../models/egress.model.js';
import { RedisKeyName } from '../models/redis.model.js';
import type { RequestRoomSnapshot } from '../models/request-context.model.js';
import { ChatMessageRepository } from '../repositories/chat-message.repository.js';
import { RecordingRepository } from '../repositories/recording.repository.js';
import { RoomMemberRepository } from '../repositories/room-member.repository.js';
import { RoomRepository } from '../repositories/room.repository.js';
import { AiAssistantService } from './ai-assistant.service.js';
import { BroadcastService } from './broadcast.service.js';
import { FileService } from './file.service.js';
import { FrontendEventService } from './frontend-event.service.js';
import { LiveKitService } from './livekit.service.js';
import { WaitingParticipantService } from './waiting-participants/waiting-participant.service.js';
import { WebSocketService } from './websocket.service.js';
import { LoggerService } from './logger.service.js';
import { MeetingDurationLimitService } from './meeting-duration-limit.service.js';
import { MeetingPresenceService } from './meeting-presence.service.js';
import { RecordingService } from './recording.service.js';
import { RedisService } from './redis.service.js';
import { RoomMemberService } from './room-member.service.js';
import { RoomService } from './room.service.js';
import { TokenService } from './token.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

@injectable()
export class LivekitWebhookService {
	protected webhookReceiver: WebhookReceiver;
	constructor(
		@inject(RecordingService) protected recordingService: RecordingService,
		@inject(RecordingRepository) protected recordingRepository: RecordingRepository,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(RoomService) protected roomService: RoomService,
		@inject(RoomRepository) protected roomRepository: RoomRepository,
		@inject(WebhookDispatcherService) protected webhookDispatcherService: WebhookDispatcherService,
		@inject(FrontendEventService) protected frontendEventService: FrontendEventService,
		@inject(RoomMemberService) protected roomMemberService: RoomMemberService,
		@inject(MeetingPresenceService) protected meetingPresenceService: MeetingPresenceService,
		@inject(RoomMemberRepository) protected roomMemberRepository: RoomMemberRepository,
		@inject(AiAssistantService) protected aiAssistantService: AiAssistantService,
		@inject(TokenService) protected tokenService: TokenService,
		@inject(RedisService) protected redisService: RedisService,
		@inject(LoggerService) protected logger: LoggerService,
		@inject(BroadcastService) protected broadcastService: BroadcastService,
		@inject(MeetingDurationLimitService) protected meetingDurationLimitService: MeetingDurationLimitService,
		@inject(WaitingParticipantService) protected waitingParticipantService: WaitingParticipantService,
		@inject(ChatMessageRepository) protected chatMessageRepository: ChatMessageRepository,
		@inject(WebSocketService) protected webSocketService: WebSocketService,
		@inject(FileService) protected fileService: FileService
	) {
		this.webhookReceiver = new WebhookReceiver(MEET_ENV.LIVEKIT_API_KEY, MEET_ENV.LIVEKIT_API_SECRET);
	}

	/**
	 * Retrieves a WebhookEvent from the provided request body and authentication token.
	 * @param body - The request body containing the webhook data.
	 * @param auth - The authentication token for verifying the webhook request.
	 * @returns The WebhookEvent extracted from the request body.
	 */
	async getEventFromWebhook(body: string, auth?: string): Promise<WebhookEvent> {
		try {
			return await this.webhookReceiver.receive(body, auth);
		} catch (error) {
			this.logger.warn('Error receiving webhook event', error);
			throw error;
		}
	}

	/**
	 * Checks if the webhook event belongs to OpenVidu Meet.
	 * Uses a systematic approach to verify through different sources.
	 * !KNOWN ISSUE: Room metadata may be empty when track_publish and track_unpublish events are received.
	 */
	async webhookEventBelongsToOpenViduMeet(webhookEvent: WebhookEvent): Promise<boolean> {
		// Extract relevant properties from the webhook event
		const { room, egressInfo, ingressInfo } = webhookEvent;
		this.logger.debug(`Checking if webhook event '${webhookEvent.event}' belongs to OpenVidu Meet`);

		// Case 1: Check using room object from the event
		if (room) {
			if (!room.metadata) {
				return this.liveRoomBelongsToOpenViduMeet(room.name);
			}

			const belongToOpenViduMeet = MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet(room.metadata);

			if (!belongToOpenViduMeet) {
				return false;
			}

			const roomExists = await this.roomService.meetRoomExists(room.name);

			if (!roomExists) {
				return false;
			}

			return true;
		}

		// Case 2: No room in event - use roomName from egress/ingress info
		const roomName = egressInfo?.roomName ?? ingressInfo?.roomName;

		if (!roomName) {
			this.logger.debug('Room name not found in webhook event');
			return false;
		}

		return this.liveRoomBelongsToOpenViduMeet(roomName);
	}

	/**
	 * Decides by the metadata LiveKit holds for the room, falling back on the Meet room existing.
	 */
	protected async liveRoomBelongsToOpenViduMeet(roomName: string): Promise<boolean> {
		const metadata = await this.livekitService.getRoomMetadata(roomName);

		if (MeetRoomHelper.checkIfMeetingBelogsToOpenViduMeet(metadata)) return true;

		const roomExists = await this.roomService.meetRoomExists(roomName);
		this.logger.debug(`Room '${roomName}' ${roomExists ? 'exists' : 'does not exist'} in OpenVidu Meet`);
		return roomExists;
	}

	/**
	 * Handles the 'room_created' event by sending a webhook notification indicating that the room has been created.
	 * If an error occurs while sending the webhook, it logs the error.
	 * @param room - Information about the room that was created.
	 */
	async handleEgressStarted(egressInfo: EgressInfo) {
		await this.processEgress(egressInfo, 'started');
	}

	/**
	 * Handles the 'egress_updated' event by gathering relevant room and recording information,
	 * updating the recording metadata, and sending a data payload with recording information to the room.
	 * @param egressInfo - Information about the updated recording egress.
	 */
	async handleEgressUpdated(egressInfo: EgressInfo) {
		await this.processEgress(egressInfo, 'updated');
	}

	/**
	 * Handles the 'egress_ended' event by gathering relevant room and recording information,
	 * updating the recording metadata, and sending a data payload with recording information to the room.
	 * @param egressInfo - Information about the ended recording egress.
	 */
	async handleEgressEnded(egressInfo: EgressInfo) {
		await this.processEgress(egressInfo, 'ended');
	}

	/**
	 * Routes an egress event to the feature that owns the egress: a stream-only egress is a live
	 * broadcast, a file-only one a recording.
	 */
	protected async processEgress(egressInfo: EgressInfo, webhookAction: EgressWebhookAction) {
		switch (EgressHelper.outputOf(egressInfo)) {
			case 'stream':
				await this.broadcastService.handleEgressEvent(egressInfo);
				break;
			case 'file':
				await this.processRecordingEgress(egressInfo, webhookAction);
				break;
		}
	}

	/**
	 * Handles the 'participant_joined' event by gathering relevant room and participant information,
	 * and syncing the active recording state to the new participant when needed.
	 * @param room - Information about the room where the participant joined.
	 * @param participant - Information about the newly joined participant.
	 */
	async handleParticipantJoined(room: Room, participant: ParticipantInfo) {
		if (!MeetParticipantHelper.isStandardParticipant(participant)) return;

		await this.waitingParticipantService.joined(room.name, participant.identity);

		const { removed, meetRoom } = await this.removeSessionWithRevokedToken(room, participant);

		if (removed) return;

		// The room's recording may be configured to start by itself.
		void this.recordingService.startAutoRecordingIfNeeded(room, participant, meetRoom?.config);

		try {
			const roomName = await this.roomService.getMeetRoomName(room);
			const payload = MeetParticipantHelper.toParticipantJoinedPayload(room.name, roomName, participant);
			this.webhookDispatcherService.sendParticipantJoinedWebhook(payload);

			const userId = this.getUserIdFromParticipant(participant);

			if (userId) {
				await this.meetingPresenceService.upsertUserInRoom(userId, room.name, participant.identity);
			}

			const [recording, broadcasts] = await Promise.all([
				this.findRecordingInProgress(room.name),
				this.broadcastService.getBroadcasts(room.name)
			]);

			if (recording) {
				await this.frontendEventService.sendRecordingUpdatedSignal(room.name, recording, participant.sid);
			}

			for (const broadcast of broadcasts) {
				await this.frontendEventService.sendBroadcastUpdatedSignal(room.name, broadcast, participant.sid);
			}
		} catch (error) {
			this.logger.error(
				`Error sending recording and broadcast state on participant join for room '${room.name}' and participant '${participant.identity}'`,
				error
			);
		}
	}

	/**
	 * Removes a session that joined the meeting with a room member token a later change revoked, such as a demotion
	 * or a member update: the media server accepts a token until it expires, and tells Meet of a session only once it
	 * joined. A session whose metadata the server updated since it joined is judged by that metadata, and a session
	 * whose token cannot be checked is kept.
	 *
	 * @returns Whether the session was removed, and the Meet room its token was checked against, when it was read
	 */
	protected async removeSessionWithRevokedToken(
		room: Room,
		joined: ParticipantInfo
	): Promise<{ removed: boolean; meetRoom?: RequestRoomSnapshot | null }> {
		try {
			const { room: meetRoom, outdatedReason } = await this.checkTokenCurrency(joined);

			if (!outdatedReason) return { removed: false, meetRoom };

			const participant = await this.livekitService.getParticipant(room.name, joined.identity);

			if (participant.sid !== joined.sid || !(await this.checkTokenCurrency(participant)).outdatedReason) {
				return { removed: false, meetRoom };
			}

			await this.redisService.set(
				`${RedisKeyName.REVOKED_TOKEN_SESSION}${joined.sid}`,
				true,
				ms(INTERNAL_CONFIG.REVOKED_TOKEN_SESSION_TTL)
			);
			await this.livekitService.deleteParticipant(room.name, joined.identity);
			this.logger.info(
				`Removed participant '${joined.identity}' from room '${room.name}': it joined with a revoked room member token`
			);
			return { removed: true };
		} catch (error) {
			this.logger.warn(
				`Could not check the room member token participant '${joined.identity}' joined room '${room.name}' with:`,
				error
			);
			return { removed: false };
		}
	}

	/**
	 * {@link TokenService.checkRoomMemberTokenCurrency} for the Meet metadata the participant carries, when it carries
	 * any.
	 */
	protected async checkTokenCurrency(
		participant: ParticipantInfo
	): Promise<{ room?: RequestRoomSnapshot | null; outdatedReason?: string }> {
		const metadata = MeetParticipantHelper.parseMeetingMetadata(participant);
		return metadata ? this.tokenService.checkRoomMemberTokenCurrency(metadata, participant.identity) : {};
	}

	/**
	 * The room's recording that a participant joining now has to be told about: one that is already
	 * recording, or one that is still starting, which is what a room whose participants publish
	 * nothing keeps doing until one of them turns a device on.
	 */
	protected async findRecordingInProgress(roomId: string): Promise<MeetRecordingInfo | undefined> {
		const recordings = await this.recordingRepository.findAllByRoomIdAndStatus(roomId, [
			MeetRecordingStatus.ACTIVE,
			MeetRecordingStatus.STARTING
		]);
		return recordings.find(({ status }) => status === MeetRecordingStatus.ACTIVE) ?? recordings[0];
	}

	/**
	 * Handles the 'participant_left' event of the participants Meet cares about: a person leaving the
	 * meeting, and an egress leaving the room.
	 * @param room - Information about the room where the participant left.
	 * @param participant - Information about the participant who left.
	 */
	async handleParticipantLeft(room: Room, participant: ParticipantInfo) {
		switch (participant.kind) {
			case ParticipantInfo_Kind.STANDARD:
				this.webSocketService.recheck(room.name, participant.identity);
				await this.handleMeetingParticipantLeft(room, participant);
				break;
			case ParticipantInfo_Kind.EGRESS:
				await this.handleEgressParticipantLeft(room.name, participant.identity);
				break;
		}
	}

	/**
	 * Routes the departure of an egress, whose identity is its egress id, to the feature that owns
	 * the egress, like {@link processEgress}.
	 */
	protected async handleEgressParticipantLeft(roomId: string, egressId: string) {
		const [egress] = await this.livekitService.getEgress(roomId, egressId);

		if (!egress) return;

		switch (EgressHelper.outputOf(egress)) {
			case 'stream':
				await this.broadcastService.handleEgressParticipantLeft(roomId, egressId);
				break;
			case 'file':
				await this.handleRecordingEgressLeft(egress);
				break;
		}
	}

	/**
	 * The egress of a recording leaves the room only after LiveKit reports it ended. One that leaves
	 * while its recording is still in progress and no longer answers died with its egress service,
	 * which LiveKit never reports: it keeps listing the egress as in progress forever. The recording
	 * is ended here instead, as failed, so the room can record again.
	 */
	protected async handleRecordingEgressLeft(egress: EgressInfo) {
		const recordingId = RecordingHelper.extractRecordingIdFromEgress(egress);
		const recording = await this.recordingRepository.findByRecordingId(recordingId);

		if (!recording || !RecordingHelper.isInProgress(recording.status)) return;

		if (await this.livekitService.isEgressReachable(egress.egressId)) return;

		this.logger.warn(`The egress of recording '${recordingId}' in room '${recording.roomId}' stopped responding`);
		await this.applyRecordingChange(
			{ ...recording, status: MeetRecordingStatus.FAILED, error: EGRESS_LOST_ERROR, endDate: Date.now() },
			'ended'
		);
	}

	/**
	 * Reports a person's departure from the meeting and releases their reserved participant name.
	 */
	protected async handleMeetingParticipantLeft(room: Room, participant: ParticipantInfo) {
		try {
			const removedAtJoin = await this.redisService.delete(
				`${RedisKeyName.REVOKED_TOKEN_SESSION}${participant.sid}`
			);

			if (!removedAtJoin) {
				const roomName = await this.roomService.getMeetRoomName(room);
				const payload = MeetParticipantHelper.toParticipantLeftPayload(
					room.name,
					roomName,
					participant,
					Date.now()
				);
				this.webhookDispatcherService.sendParticipantLeftWebhook(payload);
			}

			const userId = this.getUserIdFromParticipant(participant);

			if (userId) {
				await this.meetingPresenceService.removeUserFromRoom(userId, room.name);
			}

			await Promise.all([
				this.roomMemberService.releaseParticipantName(room.name, participant),
				this.aiAssistantService.cleanupState(room.name, participant.sid, participant.identity)
			]);
			this.logger.verbose(`Released name for participant '${participant.name}' in room '${room.name}'`);
		} catch (error) {
			this.logger.error(
				`Error releasing participant name on participant left for room '${room.name}' and participant '${participant.name}'`,
				error
			);
		}
	}

	/**
	 * Handles a room started event from LiveKit: the start of the meeting `room.sid`.
	 *
	 * A closed room is left closed and its LiveKit room deleted instead of reactivated: a still-valid
	 * room-member token can make LiveKit auto-create it again on a raw reconnect, bypassing Meet's own
	 * closed-room check. Otherwise the room is activated for that meeting (see
	 * {@link RoomRepository#activateMeeting}), which arms the timer that ends the meeting at its room's
	 * duration limit and sends the meeting-started webhook, and LiveKit is asked whether the meeting
	 * still runs, since its end may have been processed before this start.
	 *
	 * A room that cannot be activated ignores a start repeated for its last meeting or stale; otherwise
	 * the start is handled once more, after ending the meeting the room still records as active.
	 *
	 * @param {Room} room - The room object that has started.
	 */
	async handleRoomStarted(room: Room) {
		const { name: roomId } = room;

		try {
			this.logger.info(`Processing room_started event for room '${roomId}'`);
			await this.startMeeting(room, true);
		} catch (error) {
			this.logger.error(`Error handling room started event for room '${roomId}'`, error);
		}
	}

	private async startMeeting(room: Room, mayRepeat: boolean): Promise<void> {
		const { name: roomId, sid: meetingId } = room;
		const { status } = await this.roomService.getMeetRoom(roomId, ['status']);

		if (status === MeetRoomStatus.CLOSED) {
			this.logger.warn(
				`Room '${roomId}' is closed in OpenVidu Meet but LiveKit started a new meeting '${meetingId}' in it, ` +
					`most likely a stale room-member token reconnecting straight to LiveKit. Deleting the resurrected LiveKit room instead of reopening the meeting.`
			);
			await this.livekitService.deleteRoom(roomId);
			return;
		}

		const updatedRoom = await this.roomRepository.activateMeeting(roomId, meetingId);

		if (updatedRoom) {
			if (updatedRoom.config.maxDurationMinutes) {
				this.meetingDurationLimitService.scheduleMeetingEndAtDurationLimit(
					room,
					updatedRoom.config.maxDurationMinutes
				);
			}

			this.webhookDispatcherService.sendMeetingStartedWebhook(updatedRoom);
			await this.endMeetingIfGone(room);
			return;
		}

		const state = await this.roomRepository.findMeetingState(roomId);

		if (!state) {
			this.logger.warn(`Room '${roomId}' no longer exists; ignoring the start of meeting '${meetingId}'.`);
			return;
		}

		const recordedMeetingId = state.meetingId;
		const isRepeatedStart =
			recordedMeetingId === meetingId || (state.status === MeetRoomStatus.ACTIVE_MEETING && !recordedMeetingId);

		if (isRepeatedStart || !mayRepeat) {
			this.logger.warn(
				`Room '${roomId}' received room_started for meeting '${meetingId}' that it cannot start; ignoring the stale event.`
			);
			return;
		}

		if (state.status !== MeetRoomStatus.ACTIVE_MEETING) {
			await this.startMeeting(room, false);
			return;
		}

		const liveRoom = await this.findLiveRoom(roomId);

		if (liveRoom === null) return;

		if (liveRoom?.sid !== meetingId) {
			this.logger.warn(
				`Room '${roomId}' is active for meeting '${recordedMeetingId}' and meeting '${meetingId}' no longer runs; ignoring its start.`
			);
			return;
		}

		await this.handleRoomFinished({ name: roomId, sid: recordedMeetingId }, { newerMeetingRuns: true });

		if (await this.roomRepository.findMeetingState(roomId)) {
			await this.startMeeting(room, false);
		}
	}

	/**
	 * Ends the meeting `room` just started when LiveKit no longer runs it, so a room whose end was
	 * processed first returns to `open` at once. A failed read changes nothing.
	 */
	private async endMeetingIfGone({ name: roomId, sid: meetingId }: Room): Promise<void> {
		const liveRoom = await this.findLiveRoom(roomId);

		if (liveRoom === null || liveRoom?.sid === meetingId) return;

		await this.handleRoomFinished({ name: roomId, sid: meetingId }, { newerMeetingRuns: liveRoom !== undefined });
	}

	/**
	 * The room LiveKit runs under `roomId`, `undefined` when it runs none and `null` when LiveKit cannot be
	 * asked, which the callers take as no news.
	 */
	private async findLiveRoom(roomId: string): Promise<Room | undefined | null> {
		try {
			return await this.livekitService.findRoom(roomId);
		} catch (error) {
			this.logger.warn(`Could not ask LiveKit whether room '${roomId}' runs a meeting`, error);
			return null;
		}
	}

	/**
	 * Handles a room finished event from LiveKit: the end of the meeting `sid`.
	 *
	 * The end is claimed through {@link RoomRepository#finishMeeting}, which applies the room's
	 * meeting end action (delete it with its members and recordings, close it, or reopen it) only
	 * while the room is still `active_meeting` for that meeting. Only the caller that claims it
	 * cancels the duration-limit timer, sends the meeting-ended webhook and cleans up the meeting's
	 * state: the same end can reach several replicas and the reconcile GC, and every other caller
	 * leaves the room alone, cleaning up only when LiveKit runs no meeting in it.
	 *
	 * @param finishedRoom - The finished room, as much of it as the caller knows: the LiveKit
	 * webhook carries the meeting's `sid`, while the room status sweep of `RoomScheduledTasksService`
	 * knows the meeting its room recorded, if any, LiveKit having already forgotten it.
	 * @param options.newerMeetingRuns - The caller knows that another meeting already runs in the room:
	 * when the end reopens the room, the names, presence, broadcast and assistant state are left to
	 * that meeting.
	 */
	async handleRoomFinished(
		{ name: roomId, sid: meetingId }: { name: string; sid?: string },
		{ newerMeetingRuns = false } = {}
	): Promise<void> {
		try {
			this.webSocketService.recheck(roomId);

			// Reactivate the recording auto-start before anything else
			await this.recordingService.reactivateAutoRecording(roomId, meetingId);

			this.logger.info(`Processing room_finished event for room '${roomId}'`);
			const endedRoom = await this.roomRepository.finishMeeting(roomId, meetingId);

			if (!endedRoom) {
				this.logger.info(`Room '${roomId}' records no active meeting with sid '${meetingId}' to end`);

				if ((await this.findLiveRoom(roomId)) === undefined) {
					await this.cleanupMeetingState(roomId);
				}

				return;
			}

			this.meetingDurationLimitService.cancelMeetingEndAtDurationLimit(roomId);

			const tasks = [];

			if (endedRoom.meetingEndAction === MeetingEndAction.DELETE) {
				this.logger.info(`Deleted room '${roomId}' (and its recordings if any) after its meeting finished`);
				tasks.push(
					this.recordingService.deleteAllRoomRecordings(roomId),
					this.roomMemberRepository.deleteAllByRoomId(roomId),
					this.chatMessageRepository.deleteAllByRoomId(roomId),
					this.fileService.deleteOfRoom(roomId),
					this.waitingParticipantService.closeRoom(roomId),
					this.deleteOtherMeetingOfRoom(roomId, meetingId)
				);
			} else {
				if (meetingId) tasks.push(this.fileService.settleMeeting(roomId, meetingId));

				if (endedRoom.status === MeetRoomStatus.CLOSED) {
					this.logger.info(`Closed room '${roomId}' after its meeting finished`);
					tasks.push(this.waitingParticipantService.closeRoom(roomId));
				}
			}

			const reason = await this.meetingDurationLimitService.getMeetingEndedReason(roomId, meetingId);
			this.webhookDispatcherService.sendMeetingEndedWebhook(endedRoom, reason);

			if (newerMeetingRuns && endedRoom.status === MeetRoomStatus.OPEN) {
				tasks.push(this.recordingService.releaseRecordingLockIfNoEgress(roomId));
			} else {
				tasks.push(this.cleanupMeetingState(roomId));
			}

			await Promise.all(tasks);
		} catch (error) {
			this.logger.error(`Error handling room finished event for room '${roomId}'`, error);
		}
	}

	/**
	 * Releases what a meeting of the room left behind: the participant names, the presence, the
	 * recording lock, and the broadcast and assistant state.
	 */
	private async cleanupMeetingState(roomId: string): Promise<void> {
		await Promise.all([
			this.meetingPresenceService.removeRoomFromAllUsers(roomId),
			this.roomMemberService.cleanupParticipantNames(roomId),
			this.recordingService.releaseRecordingLockIfNoEgress(roomId),
			this.broadcastService.cleanupRoom(roomId),
			this.aiAssistantService.cleanupState(roomId)
		]);
	}

	/**
	 * Deletes the LiveKit room of a Meet room that was just deleted when it runs a meeting other than
	 * `endedMeetingId`: Meet drops the events of a room it does not have, so that meeting's start
	 * could not be handled any more.
	 */
	private async deleteOtherMeetingOfRoom(roomId: string, endedMeetingId?: string): Promise<void> {
		const liveRoom = await this.findLiveRoom(roomId);

		if (liveRoom && liveRoom.sid !== endedMeetingId) {
			await this.livekitService.deleteRoom(roomId);
		}
	}

	/**
	 * Processes a recording egress event by updating metadata in MongoDB, sending webhook notifications,
	 * and performing necessary cleanup actions based on the webhook action type.
	 *
	 * @param egressInfo - The information about the egress event to process.
	 * @param webhookAction - The type of webhook action to handle. Can be 'started', 'updated', or 'ended'.
	 * @returns A promise that resolves when all processing tasks are completed.
	 */
	protected async processRecordingEgress(egressInfo: EgressInfo, webhookAction: EgressWebhookAction): Promise<void> {
		this.logger.debug(`Processing recording_${webhookAction} webhook for egress: ${egressInfo.egressId}.`);

		try {
			const recordingInfo = await this.recordingService.toRecordingInfo(egressInfo);
			const { roomId, recordingId, status } = recordingInfo;

			this.logger.debug(`Recording '${recordingId}' in room '${roomId}' status: '${status}'`);
			await this.applyRecordingChange(recordingInfo, webhookAction);
		} catch (error) {
			this.logger.error(
				`Error processing recording_${webhookAction} webhook for egress '${egressInfo.egressId}'`,
				error
			);
		}
	}

	/**
	 * Whether an update of a recording in progress is sent to the webhooks and to the room; it is stored either
	 * way. It is asked before the update is stored, so it can compare the update with the stored recording.
	 */
	// eslint-disable-next-line @typescript-eslint/no-unused-vars
	protected shouldNotifyRecordingUpdate(_recording: MeetRecordingInfo): Promise<boolean> {
		return Promise.resolve(true);
	}

	/**
	 * Saves a change of a recording, then tells the room's participants and the webhooks about it.
	 * Saved first, since the room's recording lock is released only once no recording of the room
	 * is in progress in Meet either. An end goes through {@link RecordingService.finishRecording},
	 * so it is reported only once, whichever path or replica sees it first.
	 */
	protected async applyRecordingChange(recording: MeetRecordingInfo, action: EgressWebhookAction): Promise<void> {
		const notifyUpdate = action === 'updated' && (await this.shouldNotifyRecordingUpdate(recording));

		switch (action) {
			case 'started':
				await this.recordingRepository.create(recording);
				this.webhookDispatcherService.sendRecordingStartedWebhook(recording);
				break;
			case 'updated':
				if (!(await this.recordingRepository.replaceInProgress(recording))) {
					this.logger.debug(`Ignoring update of recording '${recording.recordingId}': it has already ended`);
					return;
				}

				if (!notifyUpdate) return;

				this.webhookDispatcherService.sendRecordingUpdatedWebhook(recording);
				break;
			case 'ended':
				await this.recordingService.finishRecording(recording);
				return;
		}

		await this.frontendEventService.sendRecordingUpdatedSignal(recording.roomId, recording);
	}

	/**
	 * Extracts the user ID from a LiveKit participant's metadata.
	 *
	 * @param participant - The LiveKit participant from which to extract the user ID.
	 * @returns The user ID if it can be extracted, or undefined if it cannot be determined.
	 */
	protected getUserIdFromParticipant(participant: ParticipantInfo): string | undefined {
		if (!participant.metadata) {
			return undefined;
		}

		try {
			const tokenMetadata = this.tokenService.parseRoomMemberTokenMetadata(participant.metadata);
			return tokenMetadata.userId;
		} catch {
			return undefined;
		}
	}
}
