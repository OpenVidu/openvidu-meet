import { Injectable, effect, inject, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
	chatAccessOf,
	EmbeddedEventName,
	handLoweredByOf,
	handRaiseDateOf,
	LeftEventReason,
	MeetBroadcastInfo,
	MeetChatFile,
	MeetChatMessage,
	MeetChatMessageReaction,
	MeetBroadcastUpdatedPayload,
	MeetEventOrigin,
	MeetParticipantAttribute,
	MeetParticipantMediaMutedPayload,
	MeetParticipantType,
	MeetParticipantPermissionsUpdatedPayload,
	MeetParticipantReactionSentPayload,
	MeetReaction,
	MeetRecordingInfo,
	MeetRecordingStatus,
	MeetRecordingUpdatedPayload,
	MeetRoomMemberRole,
	MeetSignalType,
	participantRoleOf
} from '@openvidu-meet/typings';
import type { EmbeddedParticipantHandChangedEvent } from '@openvidu-meet/typings';
import type { NotificationOptions } from '../../../shared/models/notification.model';
import { isPlainObject } from '../../../shared/utils/object.utils';
import { TranslateService } from '../../../shared/services/i18n/translate.service';
import { NavigationService } from '../../../shared/services/navigation.service';
import { NotificationService } from '../../../shared/services/notification.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { SoundService } from '../../../shared/services/sound.service';
import { EmbeddedEventBusService } from '../../embedded/services/embedded-event-bus.service';
import { RecordingService } from '../../recordings/services/recording.service';
import { BroadcastService } from './broadcast.service';
import { RoomMemberContextService } from '../../room-members/services/room-member-context.service';
import { RoomFeatureService } from '../../rooms/services/room-feature.service';
import type {
	BroadcastRequestedEvent,
	DisconnectReason,
	LocalParticipant,
	Participant,
	ParticipantLeftEvent,
	ParticipantModel,
	RecordingStartRequestedEvent,
	RecordingStopRequestedEvent,
	RemoteParticipant,
	Room
} from '../openvidu-components';
import type { ChatMessage } from '../openvidu-components/models/chat.model';
import { channelOf } from '../openvidu-components/services/chat/chat-wire';
import {
	egressProgress,
	isEgressInProgress,
	BroadcastStateService,
	LocalMediaService,
	ScreenShareService,
	MeetingEndingSoonService,
	ParticipantLeftReason,
	RoomEvent,
	Track,
	parseParticipantMetadata,
	raisedHandQueue,
	settleBroadcast
} from '../openvidu-components';
import {
	ChatMessageDeleted,
	ChatMessageEdited,
	ChatReactionsChanged,
	ChatService
} from '../openvidu-components/services/chat/chat.service';
import {
	MeetingEventsService,
	MeetSignal
} from '../openvidu-components/services/meeting-events/meeting-events.service';
import {
	toEmbeddedDepartedParticipant,
	toEmbeddedParticipantInfo,
	toEmbeddedParticipantPayload
} from '../utils/embedded-participant.utils';
import { toEmbeddedChatMessage } from '../utils/embedded-chat-message.utils';
import { toMediaStatusChangedEvent } from '../utils/media-status-event.utils';
import { hasReachedMeetingEnd, parseMeetingEndDate, parseMeetingStartDate } from '../utils/room-metadata.utils';
import { MeetingContextService } from './meeting-context.service';
import { MeetingHandService } from './meeting-hand.service';
import { MeetingReactionsService } from './meeting-reactions.service';
import { MeetingStateService } from './meeting-state.service';

const HAND_NOTIFICATION_DURATION_MS = 5000;

/** A raised hand the notice on screen announces. */
interface AnnouncedHand {
	identity: string;
	name: string;
}

/** The raised-hand notice, and the hands it announces in the order they went up. */
interface HandNotice {
	id: number;
	hands: AnnouncedHand[];
}

const RECORDING_EVENTS = {
	started: EmbeddedEventName.RECORDING_STARTED,
	updated: EmbeddedEventName.RECORDING_UPDATED,
	ended: EmbeddedEventName.RECORDING_ENDED
} as const;

const BROADCAST_EVENTS = {
	started: EmbeddedEventName.BROADCAST_STARTED,
	updated: EmbeddedEventName.BROADCAST_UPDATED,
	ended: EmbeddedEventName.BROADCAST_ENDED
} as const;

type LifecyclePhase = keyof typeof RECORDING_EVENTS;

const withSortedKeys = (_key: string, value: unknown): unknown =>
	isPlainObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value;

const haveSameContent = (a: object, b: object): boolean =>
	JSON.stringify(a, withSortedKeys) === JSON.stringify(b, withSortedKeys);

const copyOfReactions = (reactions: readonly MeetChatMessageReaction[]): MeetChatMessageReaction[] =>
	reactions.map(({ reaction, participants }) => ({
		reaction,
		participants: participants.map((participant) => ({ ...participant }))
	}));

/**
 * Service that handles all LiveKit/OpenVidu room events.
 *
 * This service encapsulates all event handling logic and updates the MeetingContextService
 * as the single source of truth for meeting state.
 */
@Injectable()
export class MeetingEventHandlerService {
	protected meetingContext = inject(MeetingContextService);
	protected meetingState = inject(MeetingStateService);
	protected roomFeatureService = inject(RoomFeatureService);
	protected recordingService = inject(RecordingService);
	protected broadcastService = inject(BroadcastService);
	protected broadcastState = inject(BroadcastStateService);
	protected roomMemberContextService = inject(RoomMemberContextService);
	protected eventBus = inject(EmbeddedEventBusService);
	protected navigationService = inject(NavigationService);
	protected notificationService = inject(NotificationService);
	protected soundService = inject(SoundService);
	protected runtimeConfigService = inject(RuntimeConfigService);
	protected translateService = inject(TranslateService);
	protected localMedia = inject(LocalMediaService);
	protected screenShare = inject(ScreenShareService);
	protected meetingEndingSoon = inject(MeetingEndingSoonService);
	protected meetingHand = inject(MeetingHandService);
	protected meetingReactions = inject(MeetingReactionsService);
	protected chatService = inject(ChatService);

	/**
	 * Role changes and permission signals each replace the room member token, so they are applied one
	 * at a time, in the order they arrived: otherwise a slower refresh could install an older role.
	 */
	private tokenUpdates = Promise.resolve();

	constructor() {
		// The server signals flow from the moment the room is bound, before it connects, so what the
		// server sends a participant on joining (the recording in progress) is not missed.
		inject(MeetingEventsService)
			.meetSignals$.pipe(takeUntilDestroyed())
			.subscribe((meetSignal) =>
				this.handleMeetSignal(meetSignal).catch((error) =>
					console.warn(`Failed to handle the '${meetSignal.topic}' signal`, error)
				)
			);

		this.chatService.newMessage$
			.pipe(takeUntilDestroyed())
			.subscribe((message) => void this.emitChatMessageReceived(message));

		this.chatService.reactionsChanged$
			.pipe(takeUntilDestroyed())
			.subscribe((change) => void this.emitChatMessageReactionsChanged(change));

		this.chatService.messageEdited$
			.pipe(takeUntilDestroyed())
			.subscribe((edited) => void this.emitChatMessageUpdated(edited));

		this.chatService.messageDeleted$
			.pipe(takeUntilDestroyed())
			.subscribe((deleted) => void this.emitChatMessageDeleted(deleted));

		this.localMedia.notSent$.pipe(takeUntilDestroyed()).subscribe((kinds) => {
			if (kinds.includes(Track.Kind.Audio)) {
				this.notifyMediaStatus(Track.Source.Microphone, false, false, MeetEventOrigin.SYSTEM);
			}

			if (kinds.includes(Track.Kind.Video)) {
				this.notifyMediaStatus(Track.Source.Camera, false, false, MeetEventOrigin.SYSTEM);
			}
		});
	}

	// ============================================
	// PUBLIC METHODS - Room Event Handlers
	// ============================================

	/**
	 * Sets up all room event listeners when room is created.
	 * This is the main entry point for room event handling.
	 *
	 * @param room The LiveKit Room instance
	 */
	setupRoomListeners(room: Room): void {
		room.on(
			RoomEvent.ParticipantMetadataChanged,
			(_prevMetadata: string | undefined, participant: LocalParticipant | RemoteParticipant) => {
				this.handleParticipantMetadataChanged(participant.identity, participant.metadata);

				if (participant === room.localParticipant) {
					this.syncLocalRole(room.localParticipant);
				}
			}
		);

		// LiveKit fires these for REMOTE participants only; the local participant's own lifecycle
		// is notified through meetingJoined/meetingLeft instead.
		room.on(RoomEvent.ParticipantConnected, (participant: RemoteParticipant) => {
			this.onRemoteParticipantConnected(participant);
		});

		room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant, reason?: DisconnectReason) => {
			this.onRemoteParticipantDisconnected(participant, reason);
		});

		room.on(
			RoomEvent.ParticipantAttributesChanged,
			(changedAttributes: Record<string, string>, participant: Participant) => {
				this.handleParticipantAttributesChanged(changedAttributes, participant);
			}
		);

		// What the join response brought and what changed while connecting landed before these listeners
		// existed (LiveKit even seeds the room metadata silently), so the meeting's start and deadline and
		// the local participant's role are read here as well as listened for.
		this.handleRoomMetadataChanged(room.metadata);
		this.moderatorsChatAnnounced = this.moderatorsChatAccess().read;
		this.syncLocalRole(room.localParticipant);
		room.on(RoomEvent.RoomMetadataChanged, (metadata: string) => this.handleRoomMetadataChanged(metadata));
	}

	/**
	 * Hands the meeting's start to the meeting context and its deadline to
	 * {@link MeetingEndingSoonService}, both converted from the server clock the metadata carries
	 * them in to this device's, so the elapsed time and the countdown are right however far off this
	 * device's own clock is.
	 */
	private handleRoomMetadataChanged(metadata?: string): void {
		const skewMs = this.roomMemberContextService.serverTimeSkewMs();
		const toDeviceClock = (serverMs: number | undefined) =>
			serverMs === undefined ? undefined : serverMs - skewMs;
		const endsAt = toDeviceClock(parseMeetingEndDate(metadata));

		this.meetingContext.setMeetingStartedAt(toDeviceClock(parseMeetingStartDate(metadata)));
		this.meetingContext.setMeetingEndsAt(endsAt);
		this.meetingEndingSoon.trackMeetingEnd(endsAt);
	}

	// What the host has been told about each local device's status in the current entry.
	private mediaStatusLedger: Partial<Record<EmbeddedEventName, boolean>> = {};
	// The last report of each recording and broadcast in the current entry.
	private readonly recordingLedger = new Map<string, MeetRecordingInfo>();
	private readonly broadcastLedger = new Map<string, MeetBroadcastInfo>();
	// A hand that goes up while the notice is on screen joins it; one that goes down or leaves drops out.
	private handNotice?: HandNotice;

	// The notice offers to lower the hand, so it goes when the permission to do that does.
	private readonly handNoticePermissionEffect = effect(() => {
		if (!this.roomMemberContextService.hasPermission('participantLowerHand')) {
			untracked(() => this.dismissHandNotice());
		}
	});
	private meetingJoinedNotified = false;
	// Whether the local participant's metadata said they were promoted to moderator, in the current entry.
	private localPromotedModerator = false;
	// Whether the participant was last told, or found when they joined, that the moderators chat is open to them.
	private moderatorsChatAnnounced = false;
	// The notice of the role now in effect: a newer role change replaces it rather than stacking on it.
	private roleNoticeId?: number;

	/**
	 * Notifies the host of the local participant's media status (embedded modes only) from the state
	 * itself, so the prejoin screen — where there is no Room to listen to — reports like the meeting
	 * does. Only that state is a dependency: what the host was told and what was asked for are read
	 * untracked, being inputs to the decision rather than triggers.
	 */
	private readonly localMediaStatusEffect = effect(() => {
		const microphone = this.localMedia.microphone.enabled();
		const camera = this.localMedia.camera.enabled();
		const screenShare = this.screenShare.enabled();

		untracked(() => {
			this.notifyMediaStatus(Track.Source.Microphone, microphone, this.localMedia.microphone.wanted());
			this.notifyMediaStatus(Track.Source.Camera, camera, this.localMedia.camera.wanted());
			// A screen share has no intent to disagree with: it is on exactly while its track is published.
			this.notifyMediaStatus(Track.Source.ScreenShare, screenShare);
		});
	});

	/**
	 * Notifies the host of a local media status change (embedded modes only) if it is a transition
	 * from the last known state. Only a reading that matches the intended state (the one that will
	 * be applied when the next track is created) counts — the local participant object briefly
	 * reports its own last-known value again right after connecting, before the prejoin track is
	 * handed off to it, and that transient reading must not overwrite the real one.
	 * @param source The media source (microphone, camera, screen share)
	 * @param live The current state of the media source (enabled/disabled)
	 * @param intended The intended state of the media source (enabled/disabled). Defaults to `live` if not provided.
	 * @param origin Who caused the change. Defaults to the local participant acting on themselves.
	 * @returns
	 */
	protected notifyMediaStatus(
		source: Track.Source,
		live: boolean,
		intended: boolean = live,
		origin: MeetEventOrigin = MeetEventOrigin.PARTICIPANT
	): void {
		if (!this.runtimeConfigService.isEmbeddedMode()) return;

		const event = toMediaStatusChangedEvent(source, live, origin);

		if (!event) return;

		if (live !== intended) return;

		const eventName = event.event;
		const previous = this.mediaStatusLedger[eventName];
		this.mediaStatusLedger[eventName] = live;

		// First reading: only start tracking, nothing to compare against yet.
		if (previous === undefined) return;

		// No change.
		if (previous === live) return;

		this.eventBus.emit(event);
	}

	/**
	 * Reacts to a moderator turning off the local participant's devices: attributes the change to the
	 * moderator and turns each device off through the same control service the participant's own
	 * toggles go through, so the intent deciding whether the next track reopens a device keeps a
	 * single writer. LiveKit's mute leaves a screen-share publication in place, so only that path
	 * actually stops a share.
	 *
	 * The host is notified before the local state is touched: the status effect then sees no
	 * transition left to report and cannot attribute it to the participant.
	 *
	 * Each device settles independently: LiveKit has already muted every requested track
	 * server-side, so one failing control (e.g. a microphone re-acquire error) must not keep the
	 * other devices from latching their intent off.
	 */
	protected async handleParticipantMediaMuted({ media }: MeetParticipantMediaMutedPayload): Promise<void> {
		const controls: Promise<void>[] = [];

		if (media.audioActive === false) {
			this.notifyMediaStatus(Track.Source.Microphone, false, false, MeetEventOrigin.MODERATOR);
			controls.push(this.localMedia.setMicrophoneEnabled(false));
		}

		if (media.videoActive === false) {
			this.notifyMediaStatus(Track.Source.Camera, false, false, MeetEventOrigin.MODERATOR);
			controls.push(this.localMedia.setCameraEnabled(false));
		}

		if (media.screenShareActive === false) {
			this.notifyMediaStatus(Track.Source.ScreenShare, false, false, MeetEventOrigin.MODERATOR);
			controls.push(this.screenShare.setEnabled(false));
		}

		if (controls.length > 0) {
			this.notificationService.showMessage(this.translateService.translate('MODERATION.MUTED_BY_MODERATOR'));
		}

		const results = await Promise.allSettled(controls);

		for (const result of results) {
			if (result.status === 'rejected') {
				console.warn('A device could not be turned off after a moderator mute', result.reason);
			}
		}
	}

	/**
	 * Forwards a remote participant's join to the host as a `participantJoined` event (embedded
	 * modes only). Only live transitions are notified: participants already in the meeting when
	 * the local one joins are not replayed. LiveKit announces a participant before it applies the
	 * participant's info, in the same task, so the event is built a microtask later.
	 */
	protected onRemoteParticipantConnected(participant: RemoteParticipant): void {
		if (!this.runtimeConfigService.isEmbeddedMode()) {
			return;
		}

		queueMicrotask(() =>
			this.eventBus.emit({
				event: EmbeddedEventName.PARTICIPANT_JOINED,
				payload: {
					roomId: this.meetingContext.roomId() ?? '',
					participant: toEmbeddedParticipantPayload(participant)
				}
			})
		);
	}

	/**
	 * Drops a remote participant who leaves from the raised-hand notice, takes their reaction off
	 * screen, and forwards the departure to the host as a `participantLeft` event (embedded modes
	 * only), with the reason LiveKit gives.
	 */
	protected onRemoteParticipantDisconnected(participant: RemoteParticipant, reason?: DisconnectReason): void {
		this.withdrawHand(participant.identity);
		this.meetingReactions.forget(participant.identity);

		if (!this.runtimeConfigService.isEmbeddedMode()) {
			return;
		}

		this.eventBus.emit({
			event: EmbeddedEventName.PARTICIPANT_LEFT,
			payload: {
				roomId: this.meetingContext.roomId() ?? '',
				participant: toEmbeddedDepartedParticipant(participant, reason)
			}
		});
	}

	/**
	 * Forwards the participant-connected event to the host as a `meetingJoined` lifecycle event
	 * (embedded modes only), followed by a start for every recording and broadcast still in progress,
	 * and the raised hands. The
	 * bus only ever queues the canonical name; each shell is responsible for also dispatching the
	 * deprecated `joined` alias alongside it.
	 */
	onParticipantConnected = (event: ParticipantModel): void => {
		if (!this.runtimeConfigService.isEmbeddedMode()) {
			return;
		}

		this.eventBus.emit({
			event: EmbeddedEventName.MEETING_JOINED,
			payload: {
				roomId: event.roomName ?? '',
				participantIdentity: event.identity
			}
		});
		this.meetingJoinedNotified = true;

		for (const recording of this.recordingLedger.values()) {
			if (isEgressInProgress(recording.status)) {
				this.eventBus.emit({ event: EmbeddedEventName.RECORDING_STARTED, payload: recording });
			}
		}

		for (const broadcast of this.broadcastLedger.values()) {
			if (isEgressInProgress(broadcast.status)) {
				this.eventBus.emit({ event: EmbeddedEventName.BROADCAST_STARTED, payload: broadcast });
			}
		}

		for (const participant of this.raisedHandQueue()) {
			this.eventBus.emit(this.participantHandChangedEvent(participant, MeetEventOrigin.PARTICIPANT));
		}
	};

	/**
	 * Reacts to a hand going up or down. The attribute the server wrote says whether the hand is
	 * raised and who lowered it, so a moderator lower reaches the affected participant, the holders
	 * of `participantLowerHand` and the host without any further exchange.
	 */
	private handleParticipantAttributesChanged(
		changedAttributes: Record<string, string>,
		participant: Participant
	): void {
		if (!(MeetParticipantAttribute.HAND_RAISE_DATE in changedAttributes)) return;

		const raised = handRaiseDateOf(participant.attributes) !== undefined;
		const origin = raised ? MeetEventOrigin.PARTICIPANT : handLoweredByOf(participant.attributes);

		if (participant.isLocal) {
			if (origin === MeetEventOrigin.MODERATOR) {
				this.notificationService.showMessage(this.translateService.translate('HAND.LOWERED_BY_MODERATOR'));
			}
		} else if (!raised) {
			this.withdrawHand(participant.identity);
		} else if (this.roomMemberContextService.hasPermission('participantLowerHand')) {
			this.announceRaisedHand(participant);
		}

		if (!this.runtimeConfigService.isEmbeddedMode()) return;

		this.eventBus.emit(this.participantHandChangedEvent(participant, origin));
	}

	private announceRaisedHand(participant: Participant): void {
		this.soundService.playHandRaisedSound();
		const earlier = this.shownHandNotice()?.hands.filter(({ identity }) => identity !== participant.identity);
		const model = this.meetingState.remoteParticipants().find(({ identity }) => identity === participant.identity);
		const name = model?.name ?? participant.name ?? participant.identity;
		this.showHandNotice([...(earlier ?? []), { identity: participant.identity, name }]);
	}

	private withdrawHand(participantIdentity: string): void {
		const hands = this.shownHandNotice()?.hands ?? [];

		if (!hands.some(({ identity }) => identity === participantIdentity)) return;

		this.showHandNotice(hands.filter(({ identity }) => identity !== participantIdentity));
	}

	/** The raised-hand notice while it is on screen: it times out, and the participant can close it. */
	private shownHandNotice(): HandNotice | undefined {
		const notice = this.handNotice;
		return notice && this.notificationService.notifications().some(({ id }) => id === notice.id)
			? notice
			: undefined;
	}

	/** Shows the notice for these hands, rewriting the one on screen, or takes it away for none. */
	private showHandNotice(hands: AnnouncedHand[]): void {
		if (hands.length === 0) {
			this.dismissHandNotice();
			return;
		}

		const shown = this.shownHandNotice();
		const options = this.handNoticeOptions(hands);

		if (shown) {
			this.notificationService.updateNotification(shown.id, options);
		}

		this.handNotice = { id: shown?.id ?? this.notificationService.showNotification(options), hands };
	}

	/** One hand is named, with the offer to lower it; several are the first one's name and how many more. */
	private handNoticeOptions([first, ...others]: AnnouncedHand[]): NotificationOptions {
		const notice = { kind: 'hand-raised', icon: 'front_hand' as const, durationMs: HAND_NOTIFICATION_DURATION_MS };

		if (others.length > 0) {
			const params = { name: first.name, count: others.length };
			return { ...notice, message: { key: 'HAND.RAISED_NOTIFICATION_MANY', params } };
		}

		return {
			...notice,
			message: { key: 'HAND.RAISED_NOTIFICATION', params: { name: first.name } },
			action: {
				label: { key: 'HAND.LOWER_PARTICIPANT' },
				run: () =>
					void this.meetingHand
						.lower(first.identity)
						.catch((error) => console.warn('The hand could not be lowered', error))
			}
		};
	}

	private dismissHandNotice(): void {
		if (!this.handNotice) return;

		this.notificationService.dismissNotification(this.handNotice.id);
		this.handNotice = undefined;
	}

	/** Every raised hand in the meeting in queue order, read straight off the LiveKit participants. */
	private raisedHandQueue(): Participant[] {
		const room = this.meetingState.lkRoom();

		if (!room) return [];

		return raisedHandQueue([room.localParticipant, ...room.remoteParticipants.values()], (participant) =>
			handRaiseDateOf(participant.attributes)
		);
	}

	private participantHandChangedEvent(
		participant: Participant,
		origin: EmbeddedParticipantHandChangedEvent['payload']['origin']
	): EmbeddedParticipantHandChangedEvent {
		return {
			event: EmbeddedEventName.PARTICIPANT_HAND_CHANGED,
			payload: {
				roomId: this.meetingContext.roomId() ?? '',
				participant: toEmbeddedParticipantInfo(participant),
				origin
			}
		};
	}

	/**
	 * Maps the technical leave reason to a {@link LeftEventReason}, clears context, emits the
	 * host `meetingLeft` lifecycle event (paired with the `meetingJoined` emit in
	 * {@link onParticipantConnected}), and delegates the post-leave view transition to
	 * {@link NavigationService.goToDisconnected}.
	 */
	onParticipantLeft = async (event: ParticipantLeftEvent): Promise<void> => {
		let leftReason = this.mapLeftReason(event.reason);

		// LiveKit reports the same room deletion whoever caused it, so the generic MEETING_ENDED is
		// narrowed here from what this participant knows: their own intent first, then the meeting's
		// end date, which every participant can see for themselves.
		if (leftReason === LeftEventReason.MEETING_ENDED) {
			if (this.meetingContext.endedBySelf()) {
				leftReason = LeftEventReason.MEETING_ENDED_BY_SELF;
			} else if (hasReachedMeetingEnd(this.meetingContext.meetingEndsAt())) {
				leftReason = LeftEventReason.MEETING_ENDED_BY_DURATION_LIMIT;
			}
		}

		// Clear meeting context but keep session storage intact
		this.meetingContext.clearMeetingContext(false);
		this.meetingState.clear();
		// Per entry: the next one starts up again, against its own initial state.
		this.mediaStatusLedger = {};
		this.recordingLedger.clear();
		this.broadcastLedger.clear();
		this.handNotice = undefined;
		this.meetingReactions.clear();
		this.meetingJoinedNotified = false;
		this.localPromotedModerator = false;

		// Notify the host that the local participant left (embedded modes only; the bus is drained there).
		if (this.runtimeConfigService.isEmbeddedMode()) {
			this.eventBus.emit({
				event: EmbeddedEventName.MEETING_LEFT,
				payload: {
					roomId: event.roomName,
					participantIdentity: event.identity,
					reason: leftReason
				}
			});
		}

		await this.navigationService.goToDisconnected(leftReason);
	};

	/**
	 * Handles recording start request event.
	 *
	 * @param event Recording start requested event from OpenVidu
	 */
	onRecordingStartRequested = async (event: RecordingStartRequestedEvent): Promise<void> => {
		try {
			await this.recordingService.startRecording(event.roomName);
		} catch (error) {
			console.error('Error starting recording:', error);
		}
	};

	/**
	 * Handles recording stop request event.
	 *
	 * @param event Recording stop requested event from OpenVidu
	 */
	onRecordingStopRequested = async (event: RecordingStopRequestedEvent): Promise<void> => {
		try {
			await this.recordingService.stopRecording(event.recordingId);
		} catch (error) {
			console.error('Error stopping recording:', error);
		}
	};

	/**
	 * Answers the activities panel's requests to the broadcast API. The state of each broadcast
	 * arrives as a broadcast signal.
	 */
	onBroadcastRequested = async (event: BroadcastRequestedEvent): Promise<void> => {
		try {
			await this.broadcastService.request(event);
		} catch (error) {
			console.error(`Error on broadcast request '${event.action}':`, error);
		}
	};

	// ============================================
	// PRIVATE METHODS - Event Handlers
	// ============================================

	private async handleMeetSignal({ topic, payload }: MeetSignal): Promise<void> {
		switch (topic) {
			case MeetSignalType.MEET_RECORDING_UPDATED:
				this.handleRecordingUpdated(payload as MeetRecordingUpdatedPayload);
				break;

			case MeetSignalType.MEET_BROADCAST_UPDATED:
				this.handleBroadcastUpdated(payload as MeetBroadcastUpdatedPayload);
				break;

			case MeetSignalType.MEET_PARTICIPANT_PERMISSIONS_UPDATED:
				await this.inArrivalOrder(() =>
					this.handleParticipantPermissionsUpdated(payload as MeetParticipantPermissionsUpdatedPayload)
				);
				break;

			case MeetSignalType.MEET_PARTICIPANT_MEDIA_MUTED:
				await this.handleParticipantMediaMuted(payload as MeetParticipantMediaMutedPayload);
				break;

			case MeetSignalType.MEET_PARTICIPANT_REACTION_SENT:
				this.handleParticipantReactionSent(payload as MeetParticipantReactionSentPayload);
				break;
		}
	}

	/**
	 * Hands a reaction the server relayed on behalf of a participant, the local one included, to the
	 * reactions on screen, and tells the host about it (embedded modes only). A reaction from someone
	 * no longer in the meeting, or one this client does not know, is dropped.
	 */
	private handleParticipantReactionSent({ participantIdentity, reaction }: MeetParticipantReactionSentPayload): void {
		const room = this.meetingState.lkRoom();
		const participant =
			room?.localParticipant.identity === participantIdentity
				? room.localParticipant
				: room?.remoteParticipants.get(participantIdentity);

		if (!participant || !Object.values(MeetReaction).includes(reaction)) return;

		this.meetingReactions.receive(participantIdentity, reaction);

		if (!this.runtimeConfigService.isEmbeddedMode()) return;

		this.eventBus.emit({
			event: EmbeddedEventName.PARTICIPANT_REACTION_SENT,
			payload: {
				roomId: this.meetingContext.roomId() ?? '',
				participant: toEmbeddedParticipantInfo(participant),
				reaction
			}
		});
	}

	/** Tells the host about a chat message that is new to the local participant (embedded modes only). */
	private async emitChatMessageReceived(message: ChatMessage): Promise<void> {
		if (!this.runtimeConfigService.isEmbeddedMode()) return;

		const payload = await toEmbeddedChatMessage(
			message,
			this.meetingState.lkRoom(),
			this.meetingContext.roomId(),
			this.chatService.meetingStartDate()
		);

		if (payload) this.eventBus.emit({ event: EmbeddedEventName.CHAT_MESSAGE_RECEIVED, payload });
	}

	/** Tells the host the reactions of a chat message changed (embedded modes only). */
	private async emitChatMessageReactionsChanged({
		messageId,
		channel,
		meetingId,
		reactions
	}: ChatReactionsChanged): Promise<void> {
		const room = this.meetingState.lkRoom();

		if (!this.runtimeConfigService.isEmbeddedMode() || !room) return;

		this.eventBus.emit({
			event: EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED,
			payload: {
				roomId: this.meetingContext.roomId() ?? '',
				meetingId: meetingId ?? (await room.getSid()),
				messageId,
				channel,
				reactions: copyOfReactions(reactions)
			}
		});
	}

	/**
	 * Tells the host a chat message was edited (embedded modes only).
	 */
	private async emitChatMessageUpdated({
		message,
		text,
		mentions,
		editedAt,
		reactions
	}: ChatMessageEdited): Promise<void> {
		const stored = await this.storedChatMessageOf(message, text, message.files);

		if (!stored) return;

		this.eventBus.emit({
			event: EmbeddedEventName.CHAT_MESSAGE_UPDATED,
			payload: {
				...stored,
				...(message.replyTo && { replyTo: message.replyTo }),
				...(mentions && { mentions }),
				editDate: editedAt,
				...(reactions.length > 0 && { reactions: copyOfReactions(reactions) })
			}
		});
	}

	/** Tells the host a chat message was deleted (embedded modes only). */
	private async emitChatMessageDeleted({ message, deletion }: ChatMessageDeleted): Promise<void> {
		const stored = await this.storedChatMessageOf(message, '');

		if (!stored) return;

		this.eventBus.emit({
			event: EmbeddedEventName.CHAT_MESSAGE_DELETED,
			payload: { ...stored, deleteDate: deletion.deletedAt, deletedBy: deletion.deletedBy }
		});
	}

	/**
	 * A chat message as the host gets it, with the `text` and the `files` given (embedded modes only; `undefined` elsewhere). It is
	 * built from what the chat holds of the message, not from the participant, who may have left, nor from the
	 * current meeting, which a message of an earlier one is not part of.
	 */
	private async storedChatMessageOf(
		message: ChatMessage,
		text: string,
		files?: MeetChatFile[]
	): Promise<MeetChatMessage | undefined> {
		const room = this.meetingState.lkRoom();
		const meetingStartDate = message.meeting?.startDate ?? this.chatService.meetingStartDate();

		if (
			!this.runtimeConfigService.isEmbeddedMode() ||
			!room ||
			!message.messageId ||
			meetingStartDate === undefined
		) {
			return undefined;
		}

		return {
			messageId: message.messageId,
			roomId: this.meetingContext.roomId() ?? '',
			meetingId: message.meeting?.id ?? (await room.getSid()),
			channel: channelOf(message),
			sendDate: message.sentAt,
			meetingStartDate,
			text,
			participant: {
				participantIdentity: message.identity,
				...(message.participantName && { participantName: message.participantName }),
				type: message.type ?? MeetParticipantType.ANONYMOUS
			},
			...(files && { files })
		};
	}

	private syncLocalRole(participant: LocalParticipant): void {
		this.inArrivalOrder(() => this.handleLocalParticipantRole(participant)).catch((error) =>
			console.warn('Failed to apply the local participant role', error)
		);
	}

	/**
	 * Applies a promotion or demotion the local participant's metadata carries: refreshes the room
	 * member token, which holds the permissions, then notifies the participant and, in embedded modes,
	 * the host about the role now in effect.
	 */
	private async handleLocalParticipantRole(participant: LocalParticipant): Promise<void> {
		const metadata = parseParticipantMetadata(participant.metadata);
		const roomId = this.meetingContext.roomId();

		if (!metadata || !roomId) {
			return;
		}

		const promoted = Boolean(metadata.isPromotedModerator);
		const role = participantRoleOf(metadata.badge);
		const wasPromoted = this.localPromotedModerator;
		this.localPromotedModerator = promoted;

		// A promotion that gives way to a base role that is moderator itself leaves the role as it was.
		if (promoted === wasPromoted || (!promoted && role === MeetRoomMemberRole.MODERATOR)) {
			return;
		}

		const refreshed = await this.roomMemberContextService.updateTokenInMeeting(() =>
			this.roomMemberContextService.refreshToken(roomId)
		);

		if (!refreshed) {
			return;
		}

		this.showParticipantRoleUpdatedNotification(promoted, this.moderatorsChatLine());

		if (this.runtimeConfigService.isEmbeddedMode()) {
			this.eventBus.emit({
				event: EmbeddedEventName.PARTICIPANT_ROLE_CHANGED,
				payload: { roomId, participant: toEmbeddedParticipantInfo(participant) }
			});
		}
	}

	private inArrivalOrder(tokenUpdate: () => Promise<void>): Promise<void> {
		const applied = this.tokenUpdates.then(tokenUpdate);
		this.tokenUpdates = applied.catch(() => undefined);
		return applied;
	}

	/**
	 * Keeps the report and names its phase for the host, or nothing when the known one already ended
	 * or the report is older than or equal to it.
	 */
	private advance<T extends MeetRecordingInfo | MeetBroadcastInfo>(
		ledger: Map<string, T>,
		id: string,
		report: T
	): LifecyclePhase | undefined {
		const known = ledger.get(id);

		if (
			known &&
			(!isEgressInProgress(known.status) ||
				egressProgress(report.status) < egressProgress(known.status) ||
				haveSameContent(report, known))
		) {
			return undefined;
		}

		ledger.set(id, report);

		if (!isEgressInProgress(report.status)) return 'ended';

		return known ? 'updated' : 'started';
	}

	private handleRecordingUpdated(event: MeetRecordingUpdatedPayload): void {
		const roomId = this.meetingContext.roomId();

		if (roomId && event.roomId !== roomId) {
			return;
		}

		const { recording } = event;

		if (recording.status === MeetRecordingStatus.COMPLETE) {
			this.meetingContext.setHasRecordings(true);
		}

		const phase = this.advance(this.recordingLedger, recording.recordingId, recording);

		if (phase && this.runtimeConfigService.isEmbeddedMode() && this.meetingJoinedNotified) {
			this.eventBus.emit({ event: RECORDING_EVENTS[phase], payload: recording });
		}
	}

	private handleBroadcastUpdated(event: MeetBroadcastUpdatedPayload): void {
		const roomId = this.meetingContext.roomId();

		if (roomId && event.roomId !== roomId) {
			return;
		}

		this.notifyBroadcast(event.broadcast);
	}

	private notifyBroadcast(broadcast: MeetBroadcastInfo): void {
		const phase = this.advance(this.broadcastLedger, broadcast.broadcastId, broadcast);

		if (phase && this.runtimeConfigService.isEmbeddedMode() && this.meetingJoinedNotified) {
			this.eventBus.emit({ event: BROADCAST_EVENTS[phase], payload: broadcast });
		}
	}

	/**
	 * Brings the broadcasts up to date after the connection came back, since their signals may
	 * have been lost meanwhile: the server repeats only the broadcasts still in progress, so one
	 * known in progress before that is not among them anymore ended, and is settled here.
	 */
	onRoomReconnected = async (): Promise<void> => {
		const roomId = this.meetingContext.roomId();

		if (!roomId) return;

		const before = this.broadcastState.inProgress();
		let current: MeetBroadcastInfo[];

		try {
			current = await this.broadcastService.getBroadcasts(roomId);
		} catch (error) {
			console.warn('Could not bring the broadcasts up to date after reconnecting:', error);
			return;
		}

		const ended = before
			.filter(({ broadcastId }) => !current.some((broadcast) => broadcast.broadcastId === broadcastId))
			.map((broadcast) => settleBroadcast(broadcast));

		for (const broadcast of [...ended, ...current]) {
			this.broadcastState.setBroadcast(broadcast);
			this.notifyBroadcast(broadcast);
		}
	};

	/**
	 * Handles permissions updated event for the local participant by regenerating the room member token to get updated permissions.
	 *
	 * @param event Participant permissions updated event payload
	 */
	private async handleParticipantPermissionsUpdated(event: MeetParticipantPermissionsUpdatedPayload): Promise<void> {
		const { participantIdentity } = event;
		const roomId = this.meetingContext.roomId();
		const local = this.meetingState.localParticipant();

		if (!roomId || !local || local.identity !== participantIdentity) {
			return;
		}

		const regenerated = await this.roomMemberContextService.updateTokenInMeeting(() =>
			this.roomMemberContextService.regenerateToken(roomId)
		);

		if (regenerated) {
			this.notificationService.showMessage(
				this.translateService.translate('MODERATION.PERMISSIONS_UPDATED'),
				this.moderatorsChatLine()
			);
		}
	}

	/**
	 * Handles LiveKit participant metadata updates to synchronize participant badge and moderation state.
	 * This is necessary to reflect role changes (e.g. promoted to moderator) in the UI based on metadata updates from the backend.
	 *
	 * @param participantIdentity - The identity of the participant whose metadata changed
	 * @param metadata - The new metadata string, expected to be a JSON string containing badge and promotedModerator properties
	 */
	private handleParticipantMetadataChanged(participantIdentity: string, metadata: string | undefined): void {
		const parsedMetadata = parseParticipantMetadata(metadata);

		if (!parsedMetadata) {
			return;
		}

		const local = this.meetingState.localParticipant();

		if (local && local.identity === participantIdentity) {
			local.badge = parsedMetadata.badge;
			local.promotedModerator = Boolean(parsedMetadata.isPromotedModerator);
			return;
		}

		const remoteParticipants = this.meetingState.remoteParticipants();
		const participant = remoteParticipants.find((p) => p.identity === participantIdentity);

		if (participant) {
			participant.badge = parsedMetadata.badge;
			participant.promotedModerator = Boolean(parsedMetadata.isPromotedModerator);
		}
	}

	/** What the token the participant holds lets them do in the moderators chat of a room that has chat. */
	private moderatorsChatAccess(): { read: boolean; write: boolean } {
		return this.roomFeatureService.features().showChat
			? chatAccessOf('moderators', {
					badge: this.roomMemberContextService.badge(),
					permissions: this.roomMemberContextService.permissions()
				})
			: { read: false, write: false };
	}

	/**
	 * What the token just applied did to the moderators chat since the participant was last told, for the second line of
	 * its notice; nothing when it did none.
	 */
	private moderatorsChatLine(): string | undefined {
		const { read, write } = this.moderatorsChatAccess();
		const announced = this.moderatorsChatAnnounced;

		this.moderatorsChatAnnounced = read;

		if (read === announced) return undefined;

		const key = !read
			? 'MODERATION.MODERATORS_CHAT_CLOSED'
			: write
				? 'MODERATION.MODERATORS_CHAT_READ_WRITE'
				: 'MODERATION.MODERATORS_CHAT_READ';

		return this.translateService.translate(key);
	}

	private showParticipantRoleUpdatedNotification(isPromotedModerator: boolean, detail?: string): void {
		const messageKey = isPromotedModerator
			? 'MODERATION.PROMOTED_TO_MODERATOR'
			: 'MODERATION.MODERATOR_ROLE_REMOVED';

		if (this.roleNoticeId !== undefined) {
			this.notificationService.dismissNotification(this.roleNoticeId);
		}

		this.roleNoticeId = this.notificationService.showMessage(this.translateService.translate(messageKey), detail);

		if (isPromotedModerator) {
			this.soundService.playParticipantRoleUpgradedSound();
		} else {
			this.soundService.playParticipantRoleDowngradedSound();
		}
	}

	/**
	 * Maps technical ParticipantLeftReason to user-friendly LeftEventReason.
	 * This provides better messaging to users about why they left the room.
	 */
	private mapLeftReason(reason: ParticipantLeftReason): LeftEventReason {
		const reasonMap: Record<ParticipantLeftReason, LeftEventReason> = {
			[ParticipantLeftReason.LEAVE]: LeftEventReason.VOLUNTARY_LEAVE,
			[ParticipantLeftReason.BROWSER_UNLOAD]: LeftEventReason.VOLUNTARY_LEAVE,
			[ParticipantLeftReason.NETWORK_DISCONNECT]: LeftEventReason.NETWORK_DISCONNECT,
			[ParticipantLeftReason.SIGNAL_CLOSE]: LeftEventReason.NETWORK_DISCONNECT,
			[ParticipantLeftReason.SERVER_SHUTDOWN]: LeftEventReason.SERVER_SHUTDOWN,
			[ParticipantLeftReason.PARTICIPANT_REMOVED]: LeftEventReason.PARTICIPANT_KICKED,
			[ParticipantLeftReason.ROOM_DELETED]: LeftEventReason.MEETING_ENDED,
			[ParticipantLeftReason.DUPLICATE_IDENTITY]: LeftEventReason.DUPLICATE_IDENTITY,
			[ParticipantLeftReason.OTHER]: LeftEventReason.UNKNOWN
		};
		return reasonMap[reason] ?? LeftEventReason.UNKNOWN;
	}
}
