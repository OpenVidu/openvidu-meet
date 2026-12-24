import { TrackSource } from '@livekit/protocol';
import type {
	MeetParticipantHandChangedPayload,
	MeetMeetingExtraField,
	MeetMeetingInfo,
	MeetParticipantInfo,
	MeetParticipantMuteOptions,
	MeetReaction
} from '@openvidu-meet/typings';
import {
	loweredHandAttributes,
	MeetEventOrigin,
	MeetRoomMemberRole,
	raisedHandAttributes
} from '@openvidu-meet/typings';
import { inject, injectable } from 'inversify';
import type { ParticipantInfo, Room } from 'livekit-server-sdk';
import ms from 'ms';
import { INTERNAL_CONFIG } from '../config/internal-config.js';
import { MeetParticipantHelper } from '../helpers/participant.helper.js';
import { MeetLock } from '../helpers/redis.helper.js';
import { MeetRoomHelper } from '../helpers/room.helper.js';
import {
	errorHandDisabled,
	errorHandNotOwn,
	errorHandUpdateInProgress,
	errorNoActiveMeeting,
	errorParticipantCannotBeMuted,
	errorParticipantNotFound,
	errorReactionSenderNotInMeeting,
	errorReactionsDisabled,
	OpenViduMeetError
} from '../models/error.model.js';
import { runConcurrently } from '../utils/concurrency.utils.js';
import { BroadcastService } from './broadcast.service.js';
import { FrontendEventService } from './frontend-event.service.js';
import { LiveKitService } from './livekit.service.js';
import { LoggerService } from './logger.service.js';
import { MutexService } from './mutex.service.js';
import { ParticipantTokenRevocationService } from './participant-token-revocation.service.js';
import { RecordingService } from './recording.service.js';
import { RequestSessionService } from './request-session.service.js';
import { RoomService } from './room.service.js';
import { WaitingParticipantService } from './waiting-participants/waiting-participant.service.js';
import { WebhookDispatcherService } from './webhook-dispatcher.service.js';

/**
 * Exposes the live state of the meeting running in a room: the introspection surface of the
 * `meeting`/`participant` modules (`GET /meetings/{roomId}` and its participants sub-resource) and
 * the moderation of its participants.
 *
 * A meeting exists exactly as long as its LiveKit room does, so every method translates the room's
 * absence into a meeting-scoped 404.
 */
@injectable()
export class MeetingService {
	constructor(
		@inject(LoggerService) protected logger: LoggerService,
		@inject(LiveKitService) protected livekitService: LiveKitService,
		@inject(RoomService) protected roomService: RoomService,
		@inject(FrontendEventService) protected frontendEventService: FrontendEventService,
		@inject(RequestSessionService) protected requestSessionService: RequestSessionService,
		@inject(WebhookDispatcherService) protected webhookDispatcherService: WebhookDispatcherService,
		@inject(MutexService) protected mutexService: MutexService,
		@inject(BroadcastService) protected broadcastService: BroadcastService,
		@inject(RecordingService) protected recordingService: RecordingService,
		@inject(ParticipantTokenRevocationService)
		protected participantTokenRevocationService: ParticipantTokenRevocationService,
		@inject(WaitingParticipantService) protected waitingParticipantService: WaitingParticipantService
	) {}

	/**
	 * Returns the live info of the meeting currently running in a room.
	 *
	 * @param roomId - The ID of the room
	 * @param extraFields - The lists to add to the info
	 * @throws A 404 error when the room has no active meeting
	 */
	async getMeetingInfo(roomId: string, extraFields: MeetMeetingExtraField[]): Promise<MeetMeetingInfo> {
		// The room's own `numParticipants`/`activeRecording` counters are not used on purpose:
		// the former counts non-hidden participants (not Meet's kind-STANDARD filter, so it could
		// diverge from the /participants listing) and the latter flips for ANY egress on the room,
		// not just Meet recordings.
		const [room, [participants, activeRecordings, broadcastActive, waitingParticipants]] =
			await this.withActiveMeetingRoom(
				roomId,
				Promise.all([
					this.getStandardParticipants(roomId),
					this.recordingService.getInProgressEgresses(roomId),
					this.broadcastService.isBroadcastActive(roomId),
					extraFields.includes('waitingParticipants')
						? this.waitingParticipantService.list(roomId)
						: undefined
				])
			);

		return {
			roomId,
			roomName: await this.roomService.getMeetRoomName(room),
			startDate:
				MeetRoomHelper.extractMeetingStartDateFromMetadata(room.metadata) ?? Number(room.creationTime) * 1000,
			endDate: MeetRoomHelper.extractMeetingEndDateFromMetadata(room.metadata),
			participantCount: participants.length,
			recordingActive: activeRecordings.length > 0,
			broadcastActive,
			// The cap LiveKit is enforcing right now, stamped on the room at creation from
			// `config.maxParticipants`: the database holds what the *next* meeting will get.
			maxParticipants: room.maxParticipants || undefined,
			participants: extraFields.includes('participants')
				? participants.map((participant) => MeetParticipantHelper.toParticipantInfo(participant))
				: undefined,
			waitingParticipants: waitingParticipants?.participants
		};
	}

	/**
	 * Lists the participants currently in the meeting of a room, as live API-facing snapshots.
	 *
	 * @param roomId - The ID of the room
	 * @throws A 404 error when the room has no active meeting
	 */
	async getParticipants(roomId: string): Promise<MeetParticipantInfo[]> {
		const participants = await this.getStandardParticipantsOfActiveMeeting(roomId);
		return participants.map((participant) => MeetParticipantHelper.toParticipantInfo(participant));
	}

	/**
	 * Returns the live snapshot of one participant in the meeting of a room.
	 *
	 * @param roomId - The ID of the room
	 * @param participantIdentity - The identity of the participant
	 * @throws A 404 error when the participant is not in the meeting (or no meeting is active)
	 */
	async getParticipant(roomId: string, participantIdentity: string): Promise<MeetParticipantInfo> {
		const participant = await this.getStandardParticipant(roomId, participantIdentity);
		return MeetParticipantHelper.toParticipantInfo(participant);
	}

	/**
	 * Disconnects a participant from the meeting of a room and revokes the room member tokens issued to
	 * them until now, so they come back only by obtaining a new one.
	 *
	 * @param roomId - The ID of the room
	 * @param participantIdentity - The identity of the participant to kick
	 * @throws A 404 error when the participant is not in the meeting, recorders and agents included
	 */
	async kickParticipant(roomId: string, participantIdentity: string): Promise<void> {
		await this.getStandardParticipant(roomId, participantIdentity);
		await this.participantTokenRevocationService.revokeIssuedTokens(roomId, participantIdentity);
		await this.livekitService.deleteParticipant(roomId, participantIdentity);
	}

	/**
	 * Turns off some of a participant's devices in the meeting of a room.
	 *
	 * @param roomId - The ID of the room
	 * @param participantIdentity - The identity of the participant to mute
	 * @param media - The devices to turn off
	 * @throws A 404 error when the participant is not in the meeting, or a 409 when they are a
	 * moderator: moderation does not apply to moderators
	 */
	async muteParticipant(
		roomId: string,
		participantIdentity: string,
		media: MeetParticipantMuteOptions
	): Promise<void> {
		const participant = await this.getStandardParticipant(roomId, participantIdentity);

		if (MeetParticipantHelper.extractRole(participant) === MeetRoomMemberRole.MODERATOR) {
			throw errorParticipantCannotBeMuted(participantIdentity, roomId);
		}

		await this.muteParticipantTracks(roomId, participant, media);
		await this.frontendEventService.sendParticipantMediaMutedSignal(roomId, [participant.identity], media);
	}

	/**
	 * Turns off some of the devices of every other participant in the meeting except the moderators.
	 * The caller is left alone: muting everyone is an action on the rest of the meeting, and their own
	 * devices are theirs to control.
	 *
	 * Best-effort by nature: a participant that leaves while the mutes are in flight is reported as a
	 * warning instead of failing the whole operation for everybody else.
	 *
	 * @param roomId - The ID of the room
	 * @param media - The devices to turn off
	 * @throws A 404 error when the room has no active meeting
	 */
	async muteAllParticipants(roomId: string, media: MeetParticipantMuteOptions): Promise<void> {
		const participants = await this.getStandardParticipantsOfActiveMeeting(roomId);
		const callerIdentity = this.requestSessionService.getParticipantIdentity();
		const targets = participants.filter(
			(participant) =>
				participant.identity !== callerIdentity &&
				MeetParticipantHelper.extractRole(participant) !== MeetRoomMemberRole.MODERATOR
		);
		const results = await runConcurrently(
			targets,
			(participant) => this.muteParticipantTracks(roomId, participant, media),
			{ concurrency: INTERNAL_CONFIG.CONCURRENCY_BULK_PARTICIPANT_UPDATES }
		);
		const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
		const muted = targets
			.filter((_participant, index) => results[index].status === 'fulfilled')
			.map((participant) => participant.identity);

		if (failures.length > 0) {
			this.logger.warn(
				`Failed to mute ${failures.length} participant(s) in room '${roomId}'`,
				failures[0].reason
			);
		}

		if (muted.length > 0) {
			await this.frontendEventService.sendParticipantMediaMutedSignal(roomId, muted, media);
		}
	}

	/**
	 * Raises or lowers a participant's hand in the meeting of a room. Only its owner raises a hand;
	 * lowering someone else's is a moderator action, recorded as such in the attributes every client
	 * renders from and in the `participantHandChanged` webhook. A hand already in the requested state is left
	 * alone, so a repeated raise keeps its place in the queue.
	 *
	 * @param roomId - The ID of the room
	 * @param participantIdentity - The identity of the participant whose hand changes
	 * @param raised - The requested hand state
	 * @throws A 404 error when the room has no active meeting or the participant is not in it, a 409
	 * when the caller raises someone else's hand or another change to the same hand is still in
	 * progress, or a 403 when the room has the feature disabled
	 */
	async updateParticipantHand(roomId: string, participantIdentity: string, raised: boolean): Promise<void> {
		const own = participantIdentity === this.requestSessionService.getParticipantIdentity();

		await this.inActiveMeeting(roomId, async () => {
			if (raised && !own) {
				throw errorHandNotOwn(participantIdentity, roomId);
			}

			const origin = own ? MeetEventOrigin.PARTICIPANT : MeetEventOrigin.MODERATOR;
			await this.setHand(roomId, participantIdentity, raised, origin);
		});
	}

	/**
	 * Lowers every raised hand in the meeting of a room, as a moderator action. Best-effort like
	 * {@link muteAllParticipants}: a participant that leaves while the updates are in flight is
	 * reported as a warning instead of failing the whole operation.
	 *
	 * @param roomId - The ID of the room
	 * @throws A 404 error when the room has no active meeting
	 */
	async lowerAllHands(roomId: string): Promise<void> {
		const participants = await this.getStandardParticipantsOfActiveMeeting(roomId);
		const raised = participants.filter((participant) => MeetParticipantHelper.isHandRaised(participant));
		const results = await runConcurrently(
			raised,
			(participant) => this.setHand(roomId, participant.identity, false, MeetEventOrigin.MODERATOR),
			{ concurrency: INTERNAL_CONFIG.CONCURRENCY_BULK_PARTICIPANT_UPDATES }
		);
		const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');

		if (failures.length > 0) {
			this.logger.warn(`Failed to lower ${failures.length} hand(s) in room '${roomId}'`, failures[0].reason);
		}
	}

	/**
	 * Moves a hand to the requested state unless it is already there. The changes to one hand run one
	 * at a time, so a request arriving while another is in flight reads the state that one leaves
	 * instead of writing the same change a second time.
	 */
	protected async setHand(
		roomId: string,
		participantIdentity: string,
		raised: boolean,
		origin: MeetParticipantHandChangedPayload['origin']
	): Promise<void> {
		const done = await this.mutexService.withRetryLock(
			MeetLock.getHandLock(roomId, participantIdentity),
			ms(INTERNAL_CONFIG.HAND_LOCK_TTL),
			async () => {
				const participant = await this.getStandardParticipant(roomId, participantIdentity);

				if (raised === MeetParticipantHelper.isHandRaised(participant)) {
					return true;
				}

				if (raised) {
					await this.ensureHandEnabled(roomId);
				}

				await this.writeHand(roomId, participant, raised, origin);
				return true;
			}
		);

		if (!done) {
			throw errorHandUpdateInProgress(participantIdentity, roomId);
		}
	}

	protected async ensureHandEnabled(roomId: string): Promise<void> {
		const { config } = await this.roomService.getRequestRoom(roomId, ['config']);

		if (!config.raiseHand.enabled) {
			throw errorHandDisabled(roomId);
		}
	}

	/**
	 * Writes the hand state into the participant's LiveKit attributes, which every client renders
	 * from, and reports the change to the webhooks once LiveKit has acknowledged it.
	 */
	protected async writeHand(
		roomId: string,
		participant: ParticipantInfo,
		raised: boolean,
		origin: MeetParticipantHandChangedPayload['origin']
	): Promise<void> {
		const attributes = raised ? raisedHandAttributes(Date.now()) : loweredHandAttributes(origin);
		const { roomName } = await this.roomService.getRequestRoom(roomId, ['roomName']);
		const updated = await this.livekitService.updateParticipant(roomId, participant.identity, { attributes });
		const payload = MeetParticipantHelper.toParticipantHandChangedPayload(roomId, roomName, updated, origin);
		this.webhookDispatcherService.sendParticipantHandChangedWebhook(payload);
	}

	/**
	 * Shows a participant's reaction to everyone in the meeting of a room. Nothing is stored: the
	 * reaction reaches whoever is in the meeting at that moment, and a participant joining later never
	 * sees it.
	 *
	 * @param roomId - The ID of the room
	 * @param participantIdentity - The identity of the participant sending the reaction
	 * @param reaction - The reaction to show
	 * @throws A 404 error when the room has no active meeting, or a 403 when the room has the feature disabled
	 * or the participant is not in the meeting
	 */
	async sendParticipantReaction(roomId: string, participantIdentity: string, reaction: MeetReaction): Promise<void> {
		await this.inActiveMeeting(roomId, async () => {
			const [{ config }, senderInMeeting] = await Promise.all([
				this.roomService.getRequestRoom(roomId, ['config']),
				this.isInMeeting(roomId, participantIdentity)
			]);

			if (!config.reactions.enabled) {
				throw errorReactionsDisabled(roomId);
			}

			if (!senderInMeeting) {
				throw errorReactionSenderNotInMeeting(participantIdentity, roomId);
			}
		});

		await this.frontendEventService.sendParticipantReactionSentSignal(roomId, participantIdentity, reaction);
	}

	/**
	 * Mutes the published tracks of the requested sources, resolving only once every one of them is
	 * off — telling a participant a device was turned off is the caller's next step, and a device
	 * still publishing must not be reported as muted. A source with no matching track is already in
	 * the requested state, so it is not a failure.
	 */
	protected async muteParticipantTracks(
		roomId: string,
		participant: ParticipantInfo,
		media: MeetParticipantMuteOptions
	): Promise<void> {
		const sources = this.mutedTrackSources(media);
		const trackSids = participant.tracks
			.filter((track) => !track.muted && sources.includes(track.source))
			.map((track) => track.sid);
		const mutes = await Promise.allSettled(
			trackSids.map((trackSid) => this.livekitService.mutePublishedTrack(roomId, participant.identity, trackSid))
		);
		const failedMute = mutes.find((mute) => mute.status === 'rejected');

		if (failedMute) {
			throw failedMute.reason;
		}
	}

	/**
	 * The LiveKit track sources a mute request covers. Screen share includes its audio track: they
	 * are one share for the participant, and LiveKit publishes them separately.
	 */
	protected mutedTrackSources(media: MeetParticipantMuteOptions): TrackSource[] {
		const sources: TrackSource[] = [];

		if (media.audioActive === false) {
			sources.push(TrackSource.MICROPHONE);
		}

		if (media.videoActive === false) {
			sources.push(TrackSource.CAMERA);
		}

		if (media.screenShareActive === false) {
			sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
		}

		return sources;
	}

	/**
	 * Runs a LiveKit read concurrently with the active-meeting room lookup instead of behind it.
	 * The room lookup stays the error authority: when the room is gone, its meeting-scoped 404
	 * wins over whatever error the sibling read produces for a vanished room.
	 */
	protected async withActiveMeetingRoom<T>(roomId: string, read: Promise<T>): Promise<[Room, T]> {
		const [roomResult, readResult] = await Promise.allSettled([this.getActiveMeetingRoom(roomId), read]);

		if (roomResult.status === 'rejected') {
			throw roomResult.reason;
		}

		if (readResult.status === 'rejected') {
			throw readResult.reason;
		}

		return [roomResult.value, readResult.value];
	}

	/**
	 * Runs an operation on the meeting of a room and looks the room up only when the operation fails, so that a room
	 * with no active meeting still answers with its meeting-scoped 404 instead of the failure it caused.
	 */
	protected async inActiveMeeting(roomId: string, operation: () => Promise<void>): Promise<void> {
		try {
			await operation();
		} catch (error) {
			await this.getActiveMeetingRoom(roomId);
			throw error;
		}
	}

	/**
	 * The LiveKit room backing the active meeting, translating its absence into the meeting-scoped
	 * 404 (the room-scoped one is the route middleware's job).
	 */
	protected async getActiveMeetingRoom(roomId: string): Promise<Room> {
		try {
			return await this.livekitService.getRoom(roomId);
		} catch (error) {
			if (error instanceof OpenViduMeetError && error.statusCode === 404) {
				throw errorNoActiveMeeting(roomId);
			}

			throw error;
		}
	}

	/**
	 * Returns the standard participants currently in the meeting of a room, filtering out LiveKit's
	 * internal participants (egress, ingress, agents) from the API surface.
	 * @param roomId
	 * @returns
	 */
	async getStandardParticipants(roomId: string): Promise<ParticipantInfo[]> {
		const participants = await this.livekitService.listRoomParticipants(roomId);
		return participants.filter((participant) => MeetParticipantHelper.isStandardParticipant(participant));
	}

	/**
	 * {@link getStandardParticipants} of a room with an active meeting. LiveKit answers an empty list for a room it
	 * does not have, so a list with participants already says the meeting is active and only an empty or failed one
	 * needs the room lookup, which answers the meeting-scoped 404.
	 */
	protected async getStandardParticipantsOfActiveMeeting(roomId: string): Promise<ParticipantInfo[]> {
		const participants = await this.getStandardParticipants(roomId).catch(async (error: unknown) => {
			await this.getActiveMeetingRoom(roomId);
			throw error;
		});

		if (participants.length === 0) {
			await this.getActiveMeetingRoom(roomId);
		}

		return participants;
	}

	/**
	 * Returns one participant of the meeting of a room, hiding LiveKit's internal participants
	 * (egress, agents) behind the same 404 an absent participant gets.
	 */
	protected async getStandardParticipant(roomId: string, participantIdentity: string): Promise<ParticipantInfo> {
		const participant = await this.livekitService.getParticipant(roomId, participantIdentity);

		if (!MeetParticipantHelper.isStandardParticipant(participant)) {
			throw errorParticipantNotFound(participantIdentity, roomId);
		}

		return participant;
	}

	/**
	 * Whether a standard participant with the identity is in the meeting of a room.
	 *
	 * @throws A 503 error when LiveKit refuses the connection
	 */
	async isInMeeting(roomId: string, participantIdentity: string): Promise<boolean> {
		try {
			await this.getStandardParticipant(roomId, participantIdentity);
			return true;
		} catch (error) {
			if (error instanceof OpenViduMeetError && error.statusCode === 404) {
				return false;
			}

			throw error;
		}
	}

	/**
	 * Counts the standard participants currently in the meeting of a room — the same population
	 * `getParticipants` lists and `maxParticipants` limits.
	 *
	 * @param roomId - The ID of the room
	 * @returns The number of standard participants; 0 if the meeting hasn't started
	 * @throws Any failure other than a not-yet-started meeting (e.g. LiveKit unreachable) — it must
	 * not be swallowed as empty, or `maxParticipants` would silently stop being enforced
	 */
	async countStandardParticipants(roomId: string): Promise<number> {
		const participants = await this.getStandardParticipants(roomId);
		return participants.length;
	}
}
