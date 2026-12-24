import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	EmbeddedEvent,
	EmbeddedEventName,
	LeftEventReason,
	loweredHandAttributes,
	MeetBroadcastInfo,
	MeetBroadcastStatus,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout,
	MeetBroadcastUpdatedPayload,
	MeetEventOrigin,
	MeetParticipantInfo,
	MeetParticipantMediaMutedPayload,
	MeetParticipantMuteOptions,
	MeetParticipantReactionSentPayload,
	MeetReaction,
	MeetRecordingInfo,
	MeetRecordingStatus,
	MeetRecordingUpdatedPayload,
	MeetChatFile,
	MeetChatMessageMention,
	MeetParticipantType,
	MeetRoomMemberRole,
	MeetRoomMemberUIBadge,
	MeetSignalPayload,
	MeetSignalType,
	raisedHandAttributes
} from '@openvidu-meet/typings';
import { Observable, Subject } from 'rxjs';
import type { ShownNotification } from '../../../shared/models/notification.model';
import { TranslateService } from '../../../shared/services/i18n/translate.service';
import { LoggerService } from '../../../shared/services/logger.service';
import { NavigationService } from '../../../shared/services/navigation.service';
import { NotificationService } from '../../../shared/services/notification.service';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { SoundService } from '../../../shared/services/sound.service';
import { EmbeddedEventBusService } from '../../embedded/services/embedded-event-bus.service';
import { RecordingService } from '../../recordings/services/recording.service';
import { RoomMemberContextService } from '../../room-members/services/room-member-context.service';
import { RoomFeatureService } from '../../rooms/services/room-feature.service';
import type { Participant } from '../openvidu-components';
import type { ChatMessage } from '../openvidu-components/models/chat.model';
import {
	BroadcastStateService,
	ConnectionState,
	DisconnectReason,
	LocalMediaService,
	ScreenShareService,
	MeetingEndingSoonService,
	ParticipantLeftReason,
	ParticipantModel,
	Room,
	RoomEvent,
	Track
} from '../openvidu-components';
import { ChatMessageDeleted, ChatMessageChanged, ChatService } from '../openvidu-components/services/chat/chat.service';
import { parseMeetingStartDate } from '../utils/room-metadata.utils';
import {
	MeetingEventsService,
	MeetSignal
} from '../openvidu-components/services/meeting-events/meeting-events.service';
import { BroadcastService } from './broadcast.service';
import { MeetingContextService } from './meeting-context.service';
import { MeetingEventHandlerService } from './meeting-event-handler.service';
import { MeetingHandService } from './meeting-hand.service';
import { MeetingReactionsService } from './meeting-reactions.service';
import { MeetingStateService } from './meeting-state.service';

class LoggerServiceStub {
	get() {
		return { d: () => {}, w: () => {}, e: () => {} };
	}
}

/** Reaches the protected signal handler the moderator mute lands on. */
interface MediaMutedHandler {
	handleParticipantMediaMuted(payload: MeetParticipantMediaMutedPayload): Promise<void>;
}

const FILES: MeetChatFile[] = [
	{ fileId: 'f1', name: 'slides.pdf', mimeType: 'application/pdf', size: 2048 },
	{ fileId: 'f2', name: 'panel.png', mimeType: 'image/png', size: 4096 }
];

describe('MeetingEventHandlerService', () => {
	let service: MeetingEventHandlerService;
	let eventBus: EmbeddedEventBusService;
	let localMedia: {
		setMicrophoneEnabled: jasmine.Spy;
		setCameraEnabled: jasmine.Spy;
		microphone: { enabled: WritableSignal<boolean>; wanted: WritableSignal<boolean> };
		camera: { enabled: WritableSignal<boolean>; wanted: WritableSignal<boolean> };
		notSent$: Observable<Track.Kind[]>;
	};
	let notSent: Subject<Track.Kind[]>;
	let screenShare: { setEnabled: jasmine.Spy; enabled: WritableSignal<boolean> };
	let notificationService: jasmine.SpyObj<NotificationService>;
	let notificationsOnScreen: WritableSignal<ShownNotification[]>;
	let meetingEndingSoon: jasmine.SpyObj<MeetingEndingSoonService>;
	let soundService: jasmine.SpyObj<SoundService>;
	let microphoneEnabled: WritableSignal<boolean>;
	let cameraEnabled: WritableSignal<boolean>;
	let screenShareEnabled: WritableSignal<boolean>;
	let endedBySelf: WritableSignal<boolean>;
	let meetingEndsAt: WritableSignal<number | undefined>;
	let serverTimeSkewMs: WritableSignal<number>;
	let isEmbeddedMode: boolean;
	let meetSignals: Subject<MeetSignal>;
	let chatMessages: Subject<ChatMessage>;
	let chatReactions: Subject<ChatMessageChanged>;
	let chatEdits: Subject<ChatMessageChanged>;
	let chatDeletions: Subject<ChatMessageDeleted>;
	let meetingContextStub: {
		endedBySelf: () => boolean;
		markMeetingEndedBySelf: jasmine.Spy;
		meetingEndsAt: () => number | undefined;
		setMeetingStartedAt: jasmine.Spy;
		setMeetingEndsAt: jasmine.Spy;
		setHasRecordings: jasmine.Spy;
		roomId: () => string;
		clearMeetingContext: jasmine.Spy;
	};
	let navigationServiceStub: { goToDisconnected: jasmine.Spy };
	let refreshToken: jasmine.Spy;
	let regenerateToken: jasmine.Spy;
	/** The role and the chat permissions of the token the participant holds, which decide the moderators chat. */
	let tokenBadge: MeetRoomMemberUIBadge;
	let tokenChatPermissions: { chatRead: boolean; chatWrite: boolean };
	let roomHasChat: boolean;
	let permissions: WritableSignal<Record<string, boolean>>;
	let meetingHand: jasmine.SpyObj<MeetingHandService>;
	let meetingReactions: jasmine.SpyObj<MeetingReactionsService>;
	let lkRoom: WritableSignal<Room | undefined>;
	let remoteModels: { identity: string; name: string }[];
	let broadcastService: jasmine.SpyObj<BroadcastService>;
	let broadcastState: jasmine.SpyObj<BroadcastStateService>;

	const liveBroadcast = (overrides: Partial<MeetBroadcastInfo> = {}): MeetBroadcastInfo => ({
		broadcastId: 'bc1',
		roomId: 'room1',
		roomName: 'Room 1',
		status: MeetBroadcastStatus.ACTIVE,
		destination: { id: 'dest1', name: 'YouTube', url: 'rtmp://a.rtmp.youtube.com/live2/********' },
		layout: MeetRecordingLayout.GRID,
		encoding: MeetRecordingEncodingPreset.H264_720P_30,
		...overrides
	});

	beforeEach(() => {
		permissions = signal({});
		meetingHand = jasmine.createSpyObj<MeetingHandService>('MeetingHandService', ['lower']);
		meetingHand.lower.and.resolveTo();
		meetingReactions = jasmine.createSpyObj<MeetingReactionsService>('MeetingReactionsService', [
			'receive',
			'forget',
			'clear'
		]);
		lkRoom = signal<Room | undefined>(undefined);
		remoteModels = [];
		microphoneEnabled = signal(true);
		cameraEnabled = signal(true);
		screenShareEnabled = signal(false);
		endedBySelf = signal(false);
		meetingEndsAt = signal<number | undefined>(undefined);
		serverTimeSkewMs = signal(0);
		isEmbeddedMode = true;
		meetSignals = new Subject<MeetSignal>();
		chatMessages = new Subject<ChatMessage>();
		chatReactions = new Subject<ChatMessageChanged>();
		chatEdits = new Subject<ChatMessageChanged>();
		chatDeletions = new Subject<ChatMessageDeleted>();
		notSent = new Subject<Track.Kind[]>();
		meetingContextStub = {
			endedBySelf: () => endedBySelf(),
			markMeetingEndedBySelf: jasmine.createSpy('markMeetingEndedBySelf').and.callFake(() => {
				endedBySelf.set(true);
			}),
			meetingEndsAt: () => meetingEndsAt(),
			setMeetingStartedAt: jasmine.createSpy('setMeetingStartedAt'),
			setMeetingEndsAt: jasmine.createSpy('setMeetingEndsAt').and.callFake((endsAt?: number) => {
				meetingEndsAt.set(endsAt);
			}),
			setHasRecordings: jasmine.createSpy('setHasRecordings'),
			roomId: () => 'room1',
			clearMeetingContext: jasmine.createSpy('clearMeetingContext')
		};
		navigationServiceStub = {
			goToDisconnected: jasmine.createSpy('goToDisconnected').and.resolveTo(undefined)
		};
		refreshToken = jasmine.createSpy('refreshToken').and.resolveTo(undefined);
		regenerateToken = jasmine.createSpy('regenerateToken').and.resolveTo(undefined);
		tokenBadge = MeetRoomMemberUIBadge.OTHER;
		tokenChatPermissions = { chatRead: true, chatWrite: true };
		roomHasChat = true;
		localMedia = {
			setMicrophoneEnabled: jasmine.createSpy('setMicrophoneEnabled').and.callFake(async (enabled: boolean) => {
				localMedia.microphone.wanted.set(enabled);
				microphoneEnabled.set(enabled);
				TestBed.tick();
			}),
			setCameraEnabled: jasmine.createSpy('setCameraEnabled').and.callFake(async (enabled: boolean) => {
				localMedia.camera.wanted.set(enabled);
				cameraEnabled.set(enabled);
				TestBed.tick();
			}),
			microphone: { enabled: microphoneEnabled, wanted: signal(true) },
			camera: { enabled: cameraEnabled, wanted: signal(true) },
			notSent$: notSent.asObservable()
		};

		// Unpublishing is what turns the state off, and the status effect flushes while the handler
		// is still awaiting it — that is what would re-attribute the stop if it were notified late.
		screenShare = {
			setEnabled: jasmine.createSpy('setEnabled').and.callFake(async (enabled: boolean) => {
				screenShareEnabled.set(enabled);
				TestBed.tick();
			}),
			enabled: screenShareEnabled
		};

		notificationsOnScreen = signal([]);
		notificationService = jasmine.createSpyObj<NotificationService>(
			'NotificationService',
			['showMessage', 'showNotification', 'updateNotification', 'dismissNotification'],
			{ notifications: notificationsOnScreen.asReadonly() }
		);
		meetingEndingSoon = jasmine.createSpyObj<MeetingEndingSoonService>('MeetingEndingSoonService', [
			'trackMeetingEnd'
		]);
		soundService = jasmine.createSpyObj<SoundService>('SoundService', [
			'playParticipantJoinedSound',
			'playParticipantRoleUpgradedSound',
			'playParticipantRoleDowngradedSound',
			'playMeetingEndingSoonSound',
			'playHandRaisedSound'
		]);

		broadcastService = jasmine.createSpyObj<BroadcastService>('BroadcastService', ['getBroadcasts', 'request']);
		broadcastState = jasmine.createSpyObj<BroadcastStateService>('BroadcastStateService', ['setBroadcast']);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				MeetingEventHandlerService,
				EmbeddedEventBusService,
				{ provide: LoggerService, useClass: LoggerServiceStub },
				{ provide: LocalMediaService, useValue: localMedia },
				{ provide: ScreenShareService, useValue: screenShare },
				{ provide: RuntimeConfigService, useValue: { isEmbeddedMode: () => isEmbeddedMode } },
				{ provide: MeetingEventsService, useValue: { meetSignals$: meetSignals.asObservable() } },
				{
					provide: ChatService,
					useValue: {
						newMessage$: chatMessages.asObservable(),
						reactionsChanged$: chatReactions.asObservable(),
						messageUpdated$: chatEdits.asObservable(),
						messageDeleted$: chatDeletions.asObservable(),
						// The chat's own signals follow the token only at the next change detection
						readableChannels: () => ['all'],
						canSendTo: () => false,
						meetingStartDate: () => parseMeetingStartDate(lkRoom()?.metadata)
					}
				},
				{ provide: MeetingContextService, useValue: meetingContextStub },
				{
					provide: MeetingStateService,
					useValue: {
						clear: () => {},
						localParticipant: () => ({ identity: 'alice' }),
						remoteParticipants: () => remoteModels,
						lkRoom
					}
				},
				{ provide: RoomFeatureService, useValue: { features: () => ({ showChat: roomHasChat }) } },
				{ provide: RecordingService, useValue: {} },
				{
					provide: RoomMemberContextService,
					useValue: {
						serverTimeSkewMs,
						badge: () => tokenBadge,
						permissions: () => tokenChatPermissions,
						refreshToken,
						regenerateToken,
						updateTokenInMeeting: (update: () => Promise<string>) =>
							update().then(
								() => true,
								() => false
							),
						hasPermission: (permission: string) => permissions()[permission] ?? false
					}
				},
				{ provide: MeetingHandService, useValue: meetingHand },
				{ provide: MeetingReactionsService, useValue: meetingReactions },
				{ provide: BroadcastService, useValue: broadcastService },
				{ provide: BroadcastStateService, useValue: broadcastState },
				{ provide: NavigationService, useValue: navigationServiceStub },
				{ provide: NotificationService, useValue: notificationService },
				{ provide: MeetingEndingSoonService, useValue: meetingEndingSoon },
				{ provide: SoundService, useValue: soundService },
				{ provide: TranslateService, useValue: { translate: (key: string) => key } }
			]
		});

		eventBus = TestBed.inject(EmbeddedEventBusService);
		service = TestBed.inject(MeetingEventHandlerService);
	});

	/** First flush of the status effect: the host's view of every device starts here. */
	function seedMediaStatus(): void {
		TestBed.tick();
		eventBus.drain();
	}

	/** Delivers a server signal the way the bound room relays it. */
	function receiveSignal(topic: MeetSignalType, payload: MeetSignalPayload): void {
		meetSignals.next({ topic, payload });
	}

	function muteFromModerator(media: MeetParticipantMuteOptions): Promise<void> {
		return (service as unknown as MediaMutedHandler).handleParticipantMediaMuted({
			roomId: 'room1',
			media,
			timestamp: Date.now()
		});
	}

	describe('moderator mute', () => {
		it('attributes the microphone mute to the moderator, exactly once', async () => {
			seedMediaStatus();

			// LiveKit's server-side mute reaches the client first: the device is off while the
			// participant still means it to be on, so the status effect reports nothing.
			microphoneEnabled.set(false);
			TestBed.tick();
			expect(eventBus.events()).toEqual([]);

			await muteFromModerator({ audioActive: false });
			TestBed.tick();

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED,
					payload: { active: false, origin: MeetEventOrigin.MODERATOR }
				}
			]);
		});

		// The media owner is the single writer of the intent, so a forced mute has to go through it
		// for the device to stay closed when its next track is created.
		it('turns the microphone off through the media owner', async () => {
			seedMediaStatus();

			await muteFromModerator({ audioActive: false });

			expect(localMedia.setMicrophoneEnabled).toHaveBeenCalledOnceWith(false);
			expect(localMedia.setCameraEnabled).not.toHaveBeenCalled();
		});

		it('attributes the camera mute to the moderator and turns the camera off', async () => {
			seedMediaStatus();

			cameraEnabled.set(false);
			TestBed.tick();

			await muteFromModerator({ videoActive: false });
			TestBed.tick();

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED,
					payload: { active: false, origin: MeetEventOrigin.MODERATOR }
				}
			]);
			expect(localMedia.setCameraEnabled).toHaveBeenCalledOnceWith(false);
		});

		// A LiveKit track mute leaves the publication in place, so everyone would keep seeing the
		// share: only unpublishing actually stops it.
		it('unpublishes the screen share, and reports the stop before it lands', async () => {
			screenShareEnabled.set(true);
			seedMediaStatus();

			await muteFromModerator({ screenShareActive: false });
			TestBed.tick();

			expect(screenShare.setEnabled).toHaveBeenCalledOnceWith(false);
			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED,
					payload: { active: false, origin: MeetEventOrigin.MODERATOR }
				}
			]);
		});

		it('turns off every device the moderator asked for, and only those', async () => {
			screenShareEnabled.set(true);
			seedMediaStatus();

			await muteFromModerator({ audioActive: false, screenShareActive: false });
			TestBed.tick();

			expect(eventBus.events().map((queued) => queued.event)).toEqual([
				EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED,
				EmbeddedEventName.MEDIA_SCREEN_SHARE_STATUS_CHANGED
			]);
			expect(localMedia.setMicrophoneEnabled).toHaveBeenCalledOnceWith(false);
			expect(screenShare.setEnabled).toHaveBeenCalledOnceWith(false);
			expect(localMedia.setCameraEnabled).not.toHaveBeenCalled();
		});

		// LiveKit already muted every requested track server-side, so a failing device control must
		// not keep the other devices from latching their intent off.
		it('still turns off the camera and the screen share when the microphone control fails', async () => {
			screenShareEnabled.set(true);
			seedMediaStatus();
			spyOn(console, 'warn');
			localMedia.setMicrophoneEnabled.and.rejectWith(new Error('device busy'));

			await muteFromModerator({ audioActive: false, videoActive: false, screenShareActive: false });
			TestBed.tick();

			expect(localMedia.setCameraEnabled).toHaveBeenCalledOnceWith(false);
			expect(screenShare.setEnabled).toHaveBeenCalledOnceWith(false);
			expect(console.warn).toHaveBeenCalledTimes(1);
		});

		it('does nothing when the moderator turned nothing off', async () => {
			seedMediaStatus();

			await muteFromModerator({});
			TestBed.tick();

			expect(eventBus.events()).toEqual([]);
			expect(localMedia.setMicrophoneEnabled).not.toHaveBeenCalled();
			expect(localMedia.setCameraEnabled).not.toHaveBeenCalled();
			expect(screenShare.setEnabled).not.toHaveBeenCalled();
			expect(notificationService.showMessage).not.toHaveBeenCalled();
		});

		it('notifies the local participant with a snackbar', async () => {
			seedMediaStatus();

			await muteFromModerator({ audioActive: false });

			expect(notificationService.showMessage).toHaveBeenCalledOnceWith('MODERATION.MUTED_BY_MODERATOR');
		});

		it('shows exactly one snackbar even when several devices are muted at once', async () => {
			screenShareEnabled.set(true);
			seedMediaStatus();

			await muteFromModerator({ audioActive: false, videoActive: false, screenShareActive: false });

			expect(notificationService.showMessage).toHaveBeenCalledTimes(1);
		});
	});

	describe('a device that could not be sent', () => {
		it('reports the camera off as system, and nothing attributed to the participant', () => {
			seedMediaStatus();

			notSent.next([Track.Kind.Video]);
			cameraEnabled.set(false);
			localMedia.camera.wanted.set(false);
			TestBed.tick();

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEDIA_VIDEO_STATUS_CHANGED,
					payload: { active: false, origin: MeetEventOrigin.SYSTEM }
				}
			]);
		});

		it('reports the microphone off as system, and leaves the camera alone', () => {
			seedMediaStatus();

			notSent.next([Track.Kind.Audio]);
			microphoneEnabled.set(false);
			localMedia.microphone.wanted.set(false);
			TestBed.tick();

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEDIA_AUDIO_STATUS_CHANGED,
					payload: { active: false, origin: MeetEventOrigin.SYSTEM }
				}
			]);
		});
	});

	// The bound room only relays what the server itself sent (MeetingEventsService discards a
	// packet relayed from a participant), so a signal arriving here carries the server's authority.
	describe('server signals', () => {
		it('mutes on the moderator mute signal', async () => {
			seedMediaStatus();

			const payload: MeetParticipantMediaMutedPayload = {
				roomId: 'room1',
				media: { audioActive: false },
				timestamp: 0
			};
			receiveSignal(MeetSignalType.MEET_PARTICIPANT_MEDIA_MUTED, payload);
			await Promise.resolve();

			expect(localMedia.setMicrophoneEnabled).toHaveBeenCalledWith(false);
		});
	});

	/**
	 * The server relays every reaction to everyone, the sender included, once it has checked the
	 * room allows it, so the participant it names is who sent it.
	 */
	describe('reactions', () => {
		const participantOf = (identity: string, name: string) => ({
			identity,
			name,
			metadata: undefined,
			attributes: {},
			joinedAt: new Date(0),
			isMicrophoneEnabled: false,
			isCameraEnabled: true,
			isScreenShareEnabled: false
		});

		function receiveReaction(participantIdentity: string, reaction: MeetReaction): void {
			const payload: MeetParticipantReactionSentPayload = {
				roomId: 'room1',
				participantIdentity,
				reaction,
				timestamp: 0
			};
			receiveSignal(MeetSignalType.MEET_PARTICIPANT_REACTION_SENT, payload);
		}

		function reactionEvents(): unknown[] {
			return eventBus
				.events()
				.filter((event) => event.event === EmbeddedEventName.PARTICIPANT_REACTION_SENT)
				.map((event) => ('payload' in event ? event.payload : undefined));
		}

		beforeEach(() => {
			lkRoom.set({
				localParticipant: participantOf('alice', 'Alice'),
				remoteParticipants: new Map([['bob', participantOf('bob', 'Bob')]])
			} as unknown as Room);
		});

		it('shows a reaction and tells the host who sent it, as they are at that moment', () => {
			receiveReaction('bob', MeetReaction.CLAPPING_HANDS);

			expect(meetingReactions.receive).toHaveBeenCalledOnceWith('bob', MeetReaction.CLAPPING_HANDS);
			expect(reactionEvents()).toEqual([
				{
					roomId: 'room1',
					participant: {
						participantIdentity: 'bob',
						participantName: 'Bob',
						externalId: undefined,
						metadata: undefined,
						role: MeetRoomMemberRole.SPEAKER,
						joinDate: 0,
						audioActive: false,
						videoActive: true,
						screenShareActive: false,
						handRaised: false
					},
					reaction: MeetReaction.CLAPPING_HANDS
				}
			]);
		});

		it('tells the host about the local participant reaction from the same relay', () => {
			receiveReaction('alice', MeetReaction.RED_HEART);

			expect(meetingReactions.receive).toHaveBeenCalledOnceWith('alice', MeetReaction.RED_HEART);
			expect(reactionEvents()).toEqual([
				jasmine.objectContaining({ participant: jasmine.objectContaining({ participantIdentity: 'alice' }) })
			]);
		});

		it('drops a reaction from someone no longer in the meeting, or one it does not know', () => {
			receiveReaction('carol', MeetReaction.GRINNING_FACE);
			receiveReaction('bob', 'party_popper' as MeetReaction);

			expect(meetingReactions.receive).not.toHaveBeenCalled();
			expect(reactionEvents()).toEqual([]);
		});

		it('tells no host outside the embedded modes', () => {
			isEmbeddedMode = false;

			receiveReaction('bob', MeetReaction.GRINNING_FACE);

			expect(meetingReactions.receive).toHaveBeenCalledOnceWith('bob', MeetReaction.GRINNING_FACE);
			expect(reactionEvents()).toEqual([]);
		});
	});

	describe('chat messages', () => {
		const MEETING_START = 1_700_000_000_000;
		const participantOf = (identity: string, name: string, metadata?: Record<string, unknown>) => ({
			identity,
			name,
			metadata: metadata && JSON.stringify({ badge: 'other', ...metadata }),
			attributes: {}
		});

		const chatEvents = () =>
			eventBus
				.events()
				.filter((event) => event.event === EmbeddedEventName.CHAT_MESSAGE_RECEIVED)
				.map((event) => ('payload' in event ? event.payload : undefined));

		const arrive = async (message: Partial<ChatMessage>): Promise<void> => {
			chatMessages.next({ isLocal: false, participantName: '', message: '', sentAt: 5_000, ...message });
			await Promise.resolve();
			await Promise.resolve();
		};

		beforeEach(() => {
			lkRoom.set({
				metadata: JSON.stringify({ startDate: MEETING_START }),
				getSid: () => Promise.resolve('RM_1'),
				localParticipant: participantOf('alice', 'Alice', { userId: 'u1' }),
				remoteParticipants: new Map([
					['bob', participantOf('bob', 'Bob', { memberId: 'm1' })],
					['dave', participantOf('dave', 'Dave')]
				])
			} as unknown as Room);
		});

		it('tells the host about a message from another participant, built from what the browser has', async () => {
			await arrive({ messageId: 'id-1', message: 'hello', identity: 'bob', participantName: 'Bob' });

			expect(chatEvents()).toEqual([
				{
					messageId: 'id-1',
					roomId: 'room1',
					meetingId: 'RM_1',
					channel: 'all',
					sendDate: 5_000,
					meetingStartDate: MEETING_START,
					text: 'hello',
					sender: {
						participantIdentity: 'bob',
						participantName: 'Bob',
						type: MeetParticipantType.IDENTIFIED_GUEST
					}
				}
			]);
		});

		it('names the moderators chat for a message of it, and the chat with everyone for any other', async () => {
			await arrive({ messageId: 'id-1', message: 'admit them', identity: 'bob', channel: 'moderators' });
			await arrive({ messageId: 'id-2', message: 'hello', identity: 'bob' });

			expect(chatEvents()).toEqual([
				jasmine.objectContaining({ messageId: 'id-1', channel: 'moderators' }),
				jasmine.objectContaining({ messageId: 'id-2', channel: 'all' })
			]);
		});

		it('names the message a reply answers, and no text of it', async () => {
			const replyTo = { messageId: 'id-0', participantIdentity: 'alice' };

			await arrive({ messageId: 'id-1', message: 'yes', identity: 'bob', participantName: 'Bob', replyTo });

			expect(chatEvents()).toEqual([jasmine.objectContaining({ text: 'yes', replyTo })]);
		});

		it('names who the message mentions, the meeting included', async () => {
			const mentions: MeetChatMessageMention[] = [
				{ type: 'all' },
				{ type: 'participant', participantIdentity: 'alice', participantName: 'Alice' }
			];

			await arrive({ messageId: 'id-1', message: '@all @Alice', identity: 'bob', mentions });

			expect(chatEvents()).toEqual([jasmine.objectContaining({ mentions })]);
		});

		it('names the files the message carries, in order', async () => {
			await arrive({ messageId: 'id-1', message: '', identity: 'bob', files: FILES });

			expect(chatEvents()).toEqual([jasmine.objectContaining({ text: '', files: FILES })]);
		});

		it('names no files for a message that carries none', async () => {
			await arrive({ messageId: 'id-1', message: 'hello', identity: 'bob' });

			expect(chatEvents()[0]).not.toEqual(jasmine.objectContaining({ files: jasmine.anything() }));
		});

		it('names no mentions for a message that mentions nobody', async () => {
			await arrive({ messageId: 'id-1', message: 'hello', identity: 'bob' });

			expect(chatEvents()[0]).not.toEqual(jasmine.objectContaining({ mentions: jasmine.anything() }));
		});

		it('names no reply for a message that answers none', async () => {
			await arrive({ messageId: 'id-1', message: 'hello', identity: 'bob' });

			expect(chatEvents()[0]).not.toEqual(jasmine.objectContaining({ replyTo: jasmine.anything() }));
		});

		it('tells the host about the own message when sent, with the own type', async () => {
			await arrive({ messageId: 'id-2', message: 'mine', isLocal: true, identity: 'alice' });

			expect(chatEvents()).toEqual([
				jasmine.objectContaining({
					text: 'mine',
					sender: {
						participantIdentity: 'alice',
						participantName: 'Alice',
						type: MeetParticipantType.USER
					}
				})
			]);
		});

		it('reports a sender who joined with a shared link as anonymous', async () => {
			await arrive({ messageId: 'id-3', message: 'hi', identity: 'dave' });

			expect(chatEvents()).toEqual([
				jasmine.objectContaining({
					sender: jasmine.objectContaining({ type: MeetParticipantType.ANONYMOUS })
				})
			]);
		});

		it('tells the host about a system message with a system participant and no identity', async () => {
			await arrive({ messageId: 's1', message: 'Recording will start shortly', system: true });

			expect(chatEvents()).toEqual([
				jasmine.objectContaining({
					messageId: 's1',
					text: 'Recording will start shortly',
					sender: { type: 'system' }
				})
			]);
		});

		it('tells the host about a message once, in the order they arrived', async () => {
			await arrive({ messageId: 'one', message: 'one', identity: 'bob' });
			await arrive({ messageId: 'two', message: 'two', identity: 'bob' });

			expect(chatEvents().map((payload) => (payload as { text: string }).text)).toEqual(['one', 'two']);
		});

		it('tells no host outside the embedded modes', async () => {
			isEmbeddedMode = false;

			await arrive({ messageId: 'id-1', message: 'hello', identity: 'bob' });

			expect(chatEvents()).toEqual([]);
		});

		it('tells the host nothing about a message whose sender is not in the meeting', async () => {
			await arrive({ messageId: 'id-1', message: 'hello', identity: 'carol' });

			expect(chatEvents()).toEqual([]);
		});
	});

	describe('chat message reactions', () => {
		const MEETING_START = 1_700_000_000_000;
		const reactions = [
			{ reaction: MeetReaction.THUMBS_UP, participants: [{ participantIdentity: 'bob', participantName: 'Bob' }] }
		];

		const changed = (
			message: Partial<ChatMessage> = {},
			extra: Partial<ChatMessageChanged> = {}
		): ChatMessageChanged => ({
			message: {
				isLocal: false,
				participantName: 'Alice',
				message: 'ready?',
				sentAt: 5_000,
				messageId: 'id-1',
				identity: 'alice',
				type: MeetParticipantType.USER,
				...message
			},
			text: 'ready?',
			reactions,
			...extra
		});

		const reactionEvents = () =>
			eventBus
				.events()
				.filter((event) => event.event === EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED)
				.map((event) => ('payload' in event ? event.payload : undefined));

		const change = async (next: ChatMessageChanged): Promise<void> => {
			chatReactions.next(next);
			await Promise.resolve();
			await Promise.resolve();
		};

		beforeEach(() => {
			lkRoom.set({
				metadata: JSON.stringify({ startDate: MEETING_START }),
				getSid: () => Promise.resolve('RM_1'),
				localParticipant: { identity: 'me', name: 'Me', metadata: undefined, attributes: {} },
				remoteParticipants: new Map()
			} as unknown as Room);
		});

		it('tells the host the whole message with all its reactions', async () => {
			await change(changed());

			expect(reactionEvents()).toEqual([
				{
					messageId: 'id-1',
					roomId: 'room1',
					meetingId: 'RM_1',
					channel: 'all',
					sendDate: 5_000,
					meetingStartDate: MEETING_START,
					text: 'ready?',
					sender: {
						participantIdentity: 'alice',
						participantName: 'Alice',
						type: MeetParticipantType.USER
					},
					reactions
				}
			]);
		});

		it('names the chat the reactions of a message of the moderators chat changed in', async () => {
			await change(changed({ channel: 'moderators' }));

			expect(reactionEvents()).toEqual([jasmine.objectContaining({ channel: 'moderators' })]);
		});

		it('names the meeting a message of the history was sent in', async () => {
			await change(changed({ meeting: { id: 'RM_0', startDate: 1_600_000_000_000 } }));

			expect(reactionEvents()).toEqual([jasmine.objectContaining({ meetingId: 'RM_0' })]);
		});

		it('tells the host the message with no reactions once the last one is removed', async () => {
			await change(changed({}, { reactions: [] }));

			expect(reactionEvents()).toEqual([jasmine.objectContaining({ messageId: 'id-1', text: 'ready?' })]);
			expect(reactionEvents()[0]).not.toEqual(jasmine.objectContaining({ reactions: jasmine.anything() }));
		});

		it('tells no host outside the embedded modes', async () => {
			isEmbeddedMode = false;

			await change(changed());

			expect(reactionEvents()).toEqual([]);
		});
	});

	describe('chat message updates', () => {
		const MEETING_START = 1_700_000_000_000;
		const reactions = [
			{ reaction: MeetReaction.THUMBS_UP, participants: [{ participantIdentity: 'bob', participantName: 'Bob' }] }
		];
		const edited = (
			message: Partial<ChatMessage> = {},
			extra: Partial<ChatMessageChanged> = {}
		): ChatMessageChanged => ({
			message: {
				isLocal: false,
				participantName: 'Alice',
				message: 'see you at 5',
				sentAt: 5_000,
				messageId: 'id-1',
				identity: 'alice',
				type: MeetParticipantType.USER,
				...message
			},
			text: 'see you at 6',
			editedAt: 9_000,
			reactions: [],
			...extra
		});

		const updateEvents = () =>
			eventBus
				.events()
				.filter((event) => event.event === EmbeddedEventName.CHAT_MESSAGE_UPDATED)
				.map((event) => ('payload' in event ? event.payload : undefined));

		const update = async (message: ChatMessageChanged): Promise<void> => {
			chatEdits.next(message);
			await Promise.resolve();
			await Promise.resolve();
		};

		beforeEach(() => {
			lkRoom.set({
				metadata: JSON.stringify({ startDate: MEETING_START }),
				getSid: () => Promise.resolve('RM_1'),
				localParticipant: { identity: 'me', name: 'Me', metadata: undefined, attributes: {} },
				remoteParticipants: new Map()
			} as unknown as Room);
		});

		it('tells the host the message with its new text and the edit time, built from what the chat holds of it', async () => {
			await update(edited());

			expect(updateEvents()).toEqual([
				{
					messageId: 'id-1',
					roomId: 'room1',
					meetingId: 'RM_1',
					channel: 'all',
					sendDate: 5_000,
					editDate: 9_000,
					meetingStartDate: MEETING_START,
					text: 'see you at 6',
					sender: {
						participantIdentity: 'alice',
						participantName: 'Alice',
						type: MeetParticipantType.USER
					}
				}
			]);
		});

		it('names the moderators chat for an edited message of it', async () => {
			await update(edited({ channel: 'moderators' }));

			expect(updateEvents()).toEqual([jasmine.objectContaining({ channel: 'moderators' })]);
		});

		it('names the message an edited reply answers', async () => {
			const replyTo = { messageId: 'id-0', participantIdentity: 'bob' };

			await update(edited({ replyTo }));

			expect(updateEvents()).toEqual([jasmine.objectContaining({ replyTo })]);
		});

		it('carries the whole list of mentions after the edit, and none once the edit removed them', async () => {
			const mentions: MeetChatMessageMention[] = [{ type: 'all' }];

			await update(edited({}, { mentions }));
			await update(edited());

			const [withMentions, without] = updateEvents() as object[];

			expect(withMentions).toEqual(jasmine.objectContaining({ mentions }));
			expect(without).not.toEqual(jasmine.objectContaining({ mentions: jasmine.anything() }));
		});

		it('carries the files of the message as the chat holds them, those deleted on their own included', async () => {
			const files = [{ fileId: 'f1', name: '', mimeType: '', size: 0, deleteDate: 9_000 }];

			await update(edited({ files: FILES }, { files }));

			expect(updateEvents()).toEqual([jasmine.objectContaining({ files })]);
		});

		it('tells the host the message even when its sender is no longer in the meeting', async () => {
			await update(edited({ identity: 'gone', participantName: 'Gone', type: MeetParticipantType.ANONYMOUS }));

			expect(updateEvents()).toEqual([
				jasmine.objectContaining({
					sender: {
						participantIdentity: 'gone',
						participantName: 'Gone',
						type: MeetParticipantType.ANONYMOUS
					}
				})
			]);
		});

		it('carries the reactions the message has', async () => {
			await update(edited({}, { reactions }));

			expect(updateEvents()).toEqual([jasmine.objectContaining({ reactions })]);
		});

		it('names the meeting a message of the history was sent in, and when it started', async () => {
			await update(edited({ meeting: { id: 'RM_0', startDate: 1_600_000_000_000 } }));

			expect(updateEvents()).toEqual([
				jasmine.objectContaining({ meetingId: 'RM_0', meetingStartDate: 1_600_000_000_000 })
			]);
		});

		it('tells no host outside the embedded modes', async () => {
			isEmbeddedMode = false;

			await update(edited());

			expect(updateEvents()).toEqual([]);
		});
	});

	describe('chat message deletions', () => {
		const MEETING_START = 1_700_000_000_000;
		const deletedBy = {
			participantIdentity: 'mod',
			participantName: 'Mod',
			type: MeetParticipantType.USER
		};
		const deletion = (message: Partial<ChatMessage> = {}): ChatMessageDeleted => ({
			message: {
				isLocal: false,
				participantName: 'Alice',
				message: '',
				sentAt: 5_000,
				messageId: 'id-1',
				identity: 'alice',
				type: MeetParticipantType.USER,
				...message
			},
			deletion: { deletedAt: 9_000, deletedBy }
		});

		const deleteEvents = () =>
			eventBus
				.events()
				.filter((event) => event.event === EmbeddedEventName.CHAT_MESSAGE_DELETED)
				.map((event) => ('payload' in event ? event.payload : undefined));

		const remove = async (change: ChatMessageDeleted): Promise<void> => {
			chatDeletions.next(change);
			await Promise.resolve();
			await Promise.resolve();
		};

		beforeEach(() => {
			lkRoom.set({
				metadata: JSON.stringify({ startDate: MEETING_START }),
				getSid: () => Promise.resolve('RM_1'),
				localParticipant: { identity: 'me', name: 'Me', metadata: undefined, attributes: {} },
				remoteParticipants: new Map()
			} as unknown as Room);
		});

		it('tells the host about a system message the integrator deleted, with no identity of its sender', async () => {
			await remove({
				message: {
					isLocal: false,
					participantName: '',
					message: '',
					sentAt: 5_000,
					messageId: 's1',
					system: true
				},
				deletion: { deletedAt: 9_000, deletedBy: { type: 'system' } }
			});

			expect(deleteEvents()).toEqual([
				jasmine.objectContaining({
					messageId: 's1',
					text: '',
					sender: { type: 'system' },
					deletedBy: { type: 'system' }
				})
			]);
		});

		it('names the moderators chat for a deleted message of it', async () => {
			await remove(deletion({ channel: 'moderators' }));

			expect(deleteEvents()).toEqual([jasmine.objectContaining({ channel: 'moderators' })]);
		});

		it('tells the host the message without text, when it was deleted and by whom', async () => {
			await remove(deletion());

			expect(deleteEvents()).toEqual([
				{
					messageId: 'id-1',
					roomId: 'room1',
					meetingId: 'RM_1',
					channel: 'all',
					sendDate: 5_000,
					meetingStartDate: MEETING_START,
					text: '',
					sender: {
						participantIdentity: 'alice',
						participantName: 'Alice',
						type: MeetParticipantType.USER
					},
					deleteDate: 9_000,
					deletedBy
				}
			]);
		});

		it('carries no files for a message deleted with them', async () => {
			await remove(deletion({ files: FILES }));

			expect(deleteEvents()[0]).not.toEqual(jasmine.objectContaining({ files: jasmine.anything() }));
		});

		it('names no reply for a deleted reply', async () => {
			await remove(deletion({ replyTo: { messageId: 'id-0', participantIdentity: 'bob' } }));

			expect(deleteEvents()[0]).not.toEqual(jasmine.objectContaining({ replyTo: jasmine.anything() }));
		});

		it('tells the host the message even when its sender is no longer in the meeting', async () => {
			await remove(deletion({ identity: 'gone', participantName: 'Gone', type: MeetParticipantType.ANONYMOUS }));

			expect(deleteEvents()).toEqual([
				jasmine.objectContaining({
					sender: {
						participantIdentity: 'gone',
						participantName: 'Gone',
						type: MeetParticipantType.ANONYMOUS
					}
				})
			]);
		});

		it('names the meeting a message of the history was sent in, and when it started', async () => {
			await remove(deletion({ meeting: { id: 'RM_0', startDate: 1_600_000_000_000 } }));

			expect(deleteEvents()).toEqual([
				jasmine.objectContaining({ meetingId: 'RM_0', meetingStartDate: 1_600_000_000_000 })
			]);
		});

		it('tells no host outside the embedded modes', async () => {
			isEmbeddedMode = false;

			await remove(deletion());

			expect(deleteEvents()).toEqual([]);
		});
	});

	/**
	 * A promotion or demotion reaches the local participant as their own LiveKit metadata, which the
	 * connection hands over on joining and keeps up to date.
	 */
	describe('role changed', () => {
		const speakerMetadata = JSON.stringify({ badge: MeetRoomMemberUIBadge.OTHER });
		const promotedMetadata = JSON.stringify({ badge: MeetRoomMemberUIBadge.MODERATOR, isPromotedModerator: true });
		const moderatorMetadata = JSON.stringify({ badge: MeetRoomMemberUIBadge.MODERATOR });
		let localParticipant: Record<string, unknown> & { metadata: string };
		let onParticipantMetadataChanged: (prevMetadata: string | undefined, participant: unknown) => void;

		/** Connects as alice with `metadata`, the metadata LiveKit holds for her when the meeting connects. */
		function connect(metadata = speakerMetadata): void {
			localParticipant = {
				identity: 'alice',
				name: 'Alice',
				metadata,
				attributes: {},
				isMicrophoneEnabled: true,
				isCameraEnabled: false,
				isScreenShareEnabled: false
			};
			service.setupRoomListeners({
				localParticipant,
				on: (event: string, handler: typeof onParticipantMetadataChanged) => {
					if (event === RoomEvent.ParticipantMetadataChanged) onParticipantMetadataChanged = handler;
				}
			} as never);
		}

		function changeLocalMetadata(metadata: string): void {
			localParticipant.metadata = metadata;
			onParticipantMetadataChanged(undefined, localParticipant);
		}

		const settle = () => new Promise<void>((resolve) => setTimeout(resolve));

		function roleChanged(role: MeetRoomMemberRole): jasmine.ExpectedRecursive<EmbeddedEvent> {
			return {
				event: EmbeddedEventName.PARTICIPANT_ROLE_CHANGED,
				payload: {
					roomId: 'room1',
					participant: jasmine.objectContaining<MeetParticipantInfo>({ participantIdentity: 'alice', role })
				}
			};
		}

		beforeEach(() => {
			refreshToken.and.callFake(async () => {
				tokenBadge = JSON.parse(localParticipant.metadata).badge;
			});
		});

		it('tells the host the local participant was promoted to moderator', async () => {
			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();

			expect(refreshToken).toHaveBeenCalledOnceWith('room1');
			expect(eventBus.events()).toEqual([roleChanged(MeetRoomMemberRole.MODERATOR)]);
		});

		it('carries the local participant as a live snapshot, media and hand included', async () => {
			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.PARTICIPANT_ROLE_CHANGED,
					payload: {
						roomId: 'room1',
						participant: {
							participantIdentity: 'alice',
							participantName: 'Alice',
							type: MeetParticipantType.ANONYMOUS,
							externalId: undefined,
							metadata: undefined,
							role: MeetRoomMemberRole.MODERATOR,
							joinDate: 0,
							audioActive: true,
							videoActive: false,
							screenShareActive: false,
							handRaised: false
						}
					}
				}
			]);
		});

		it('tells the host the local participant was returned to the speaker role', async () => {
			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();
			eventBus.drain();

			changeLocalMetadata(speakerMetadata);
			await settle();

			expect(notificationService.showMessage).toHaveBeenCalledWith(
				'MODERATION.MODERATOR_ROLE_REMOVED',
				'MODERATION.MODERATORS_CHAT_CLOSED'
			);
			expect(eventBus.events()).toEqual([roleChanged(MeetRoomMemberRole.SPEAKER)]);
		});

		it('tells a participant promoted while still joining', async () => {
			connect(promotedMetadata);
			await settle();

			expect(refreshToken).toHaveBeenCalledOnceWith('room1');
			expect(eventBus.events()).toEqual([roleChanged(MeetRoomMemberRole.MODERATOR)]);
		});

		it('replaces the notice of the previous role change instead of stacking another', async () => {
			notificationService.showMessage.and.returnValues(1, 2);

			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();
			changeLocalMetadata(speakerMetadata);
			await settle();

			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(1);
			expect(notificationService.showMessage).toHaveBeenCalledTimes(2);
		});

		it('says nothing when the base role of the participant changes', async () => {
			connect();
			changeLocalMetadata(moderatorMetadata);
			await settle();

			expect(refreshToken).not.toHaveBeenCalled();
			expect(notificationService.showMessage).not.toHaveBeenCalled();
			expect(eventBus.events()).toEqual([]);
		});

		it('says nothing when a promoted participant gets moderator as their base role', async () => {
			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();
			eventBus.drain();
			notificationService.showMessage.calls.reset();

			changeLocalMetadata(moderatorMetadata);
			await settle();

			expect(notificationService.showMessage).not.toHaveBeenCalled();
			expect(eventBus.events()).toEqual([]);
		});

		it('ignores the metadata of a remote participant', async () => {
			connect();
			onParticipantMetadataChanged(undefined, { identity: 'bob', metadata: promotedMetadata });
			await settle();

			expect(refreshToken).not.toHaveBeenCalled();
			expect(eventBus.events()).toEqual([]);
		});

		// A host reacting to the event (e.g. by sending a moderator command) must find the new
		// permissions already in place.
		it('waits for the refreshed token before telling the host', async () => {
			let completeRefresh!: () => void;
			refreshToken.and.returnValue(new Promise<void>((resolve) => (completeRefresh = resolve)));

			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();
			expect(eventBus.events()).toEqual([]);

			completeRefresh();
			await settle();
			expect(eventBus.events()).toEqual([roleChanged(MeetRoomMemberRole.MODERATOR)]);
		});

		it('tells the participant and the host nothing when the token cannot be refreshed', async () => {
			refreshToken.and.rejectWith(new Error('unreachable'));

			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();

			expect(notificationService.showMessage).not.toHaveBeenCalled();
			expect(eventBus.events()).toEqual([]);
		});

		// Promoted and demoted back in quick succession: the demotion arrives while the refresh started
		// for the promotion is still pending.
		it('reports the last role change when the demotion arrives before the promotion is applied', async () => {
			const pendingRefreshes: Array<() => void> = [];
			refreshToken.and.callFake(() => new Promise<void>((resolve) => pendingRefreshes.push(resolve)));

			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();
			changeLocalMetadata(speakerMetadata);
			await settle();

			while (pendingRefreshes.length > 0) {
				pendingRefreshes.pop()!();
				await settle();
			}

			expect(eventBus.events().at(-1)).toEqual(roleChanged(MeetRoomMemberRole.SPEAKER));
		});

		it('starts every entry as the role the participant joined with', async () => {
			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();
			await service.onParticipantLeft({
				roomName: 'room1',
				participantName: 'Alice',
				identity: 'alice',
				reason: ParticipantLeftReason.LEAVE
			});
			eventBus.drain();
			refreshToken.calls.reset();

			connect();
			await settle();

			expect(refreshToken).not.toHaveBeenCalled();
			expect(eventBus.events()).toEqual([]);
		});

		it('only notifies the participant, not a host, outside the embedded modes', async () => {
			isEmbeddedMode = false;

			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();

			expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
				'MODERATION.PROMOTED_TO_MODERATOR',
				'MODERATION.MODERATORS_CHAT_READ_WRITE'
			);
			expect(eventBus.events()).toEqual([]);
		});

		it('tells a promoted participant that they can now read and write in the moderators chat', async () => {
			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();

			expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
				'MODERATION.PROMOTED_TO_MODERATOR',
				'MODERATION.MODERATORS_CHAT_READ_WRITE'
			);
		});

		it('tells a promoted participant without chatWrite that they can now read the moderators chat', async () => {
			tokenChatPermissions = { chatRead: true, chatWrite: false };

			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();

			expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
				'MODERATION.PROMOTED_TO_MODERATOR',
				'MODERATION.MODERATORS_CHAT_READ'
			);
		});

		it('says nothing of the moderators chat in a room without chat', async () => {
			roomHasChat = false;

			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();

			expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
				'MODERATION.PROMOTED_TO_MODERATOR',
				undefined
			);
		});

		it('tells a demoted moderator that the moderators chat is closed even when the token was renewed before the role arrived', async () => {
			tokenBadge = MeetRoomMemberUIBadge.MODERATOR;
			connect(promotedMetadata);
			await settle();
			notificationService.showMessage.calls.reset();

			tokenBadge = MeetRoomMemberUIBadge.OTHER;
			changeLocalMetadata(speakerMetadata);
			await settle();

			expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
				'MODERATION.MODERATOR_ROLE_REMOVED',
				'MODERATION.MODERATORS_CHAT_CLOSED'
			);
		});

		it('says nothing of the moderators chat when it was already open to the participant', async () => {
			tokenBadge = MeetRoomMemberUIBadge.MODERATOR;
			refreshToken.and.callFake(async () => undefined);

			connect();
			changeLocalMetadata(promotedMetadata);
			await settle();

			expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
				'MODERATION.PROMOTED_TO_MODERATOR',
				undefined
			);
		});

		describe('when their permissions change', () => {
			const permissionsUpdated = () =>
				receiveSignal(MeetSignalType.MEET_PARTICIPANT_PERMISSIONS_UPDATED, {
					roomId: 'room1',
					participantIdentity: 'alice'
				} as never);

			it('says only that they changed when the moderators chat stays as it was', async () => {
				permissionsUpdated();
				await settle();

				expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
					'MODERATION.PERMISSIONS_UPDATED',
					undefined
				);
			});

			it('says that they can now read the moderators chat when they get chatRead back', async () => {
				tokenBadge = MeetRoomMemberUIBadge.MODERATOR;
				tokenChatPermissions = { chatRead: false, chatWrite: false };
				connect(moderatorMetadata);
				regenerateToken.and.callFake(async () => {
					tokenChatPermissions = { chatRead: true, chatWrite: false };
				});

				permissionsUpdated();
				await settle();

				expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
					'MODERATION.PERMISSIONS_UPDATED',
					'MODERATION.MODERATORS_CHAT_READ'
				);
			});

			it('says that the moderators chat is closed when they lose chatRead', async () => {
				tokenBadge = MeetRoomMemberUIBadge.MODERATOR;
				connect(moderatorMetadata);
				regenerateToken.and.callFake(async () => {
					tokenChatPermissions = { chatRead: false, chatWrite: false };
				});

				permissionsUpdated();
				await settle();

				expect(notificationService.showMessage).toHaveBeenCalledOnceWith(
					'MODERATION.PERMISSIONS_UPDATED',
					'MODERATION.MODERATORS_CHAT_CLOSED'
				);
			});
		});
	});

	/**
	 * The recording reaches every participant as a server signal carrying the whole recording; the
	 * host is told of the first report as a start, of each later change as an update and of the final
	 * one as the end, each once, and none before it knows the participant joined.
	 */
	describe('recording events', () => {
		const RECORDING_EVENT_NAMES: EmbeddedEventName[] = [
			EmbeddedEventName.RECORDING_STARTED,
			EmbeddedEventName.RECORDING_UPDATED,
			EmbeddedEventName.RECORDING_ENDED
		];

		function receiveRecording(recording: MeetRecordingInfo, roomId = 'room1'): void {
			const payload: MeetRecordingUpdatedPayload = { roomId, recording, timestamp: 0 };
			receiveSignal(MeetSignalType.MEET_RECORDING_UPDATED, payload);
		}

		function receiveRecordingStatus(status: MeetRecordingStatus, recordingId = 'rec-1', roomId = 'room1'): void {
			receiveRecording({ recordingId, roomId, roomName: roomId, status }, roomId);
		}

		function notifiedRecordings(): {
			event: EmbeddedEventName;
			recordingId: string;
			status: MeetRecordingStatus;
		}[] {
			return eventBus
				.events()
				.filter(({ event }) => RECORDING_EVENT_NAMES.includes(event))
				.map((event) => {
					const { recordingId, status } = (event as { payload: MeetRecordingInfo }).payload;
					return { event: event.event, recordingId, status };
				});
		}

		function notifiedEvents(): EmbeddedEventName[] {
			return notifiedRecordings().map(({ event }) => event);
		}

		function joinMeeting(): void {
			service.onParticipantConnected({ roomName: 'room1', identity: 'alice' } as ParticipantModel);
		}

		function leaveMeeting(): Promise<void> {
			return service.onParticipantLeft({
				roomName: 'room1',
				participantName: 'Alice',
				identity: 'alice',
				reason: ParticipantLeftReason.LEAVE
			});
		}

		describe('in the meeting', () => {
			beforeEach(() => {
				joinMeeting();
				eventBus.drain();
			});

			it('tells the start, the updates and the end of a recording, in order', () => {
				receiveRecordingStatus(MeetRecordingStatus.STARTING);
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				receiveRecordingStatus(MeetRecordingStatus.ENDING);
				receiveRecordingStatus(MeetRecordingStatus.COMPLETE);

				expect(notifiedRecordings()).toEqual([
					{
						event: EmbeddedEventName.RECORDING_STARTED,
						recordingId: 'rec-1',
						status: MeetRecordingStatus.STARTING
					},
					{
						event: EmbeddedEventName.RECORDING_UPDATED,
						recordingId: 'rec-1',
						status: MeetRecordingStatus.ACTIVE
					},
					{
						event: EmbeddedEventName.RECORDING_UPDATED,
						recordingId: 'rec-1',
						status: MeetRecordingStatus.ENDING
					},
					{
						event: EmbeddedEventName.RECORDING_ENDED,
						recordingId: 'rec-1',
						status: MeetRecordingStatus.COMPLETE
					}
				]);
			});

			for (const status of [
				MeetRecordingStatus.COMPLETE,
				MeetRecordingStatus.FAILED,
				MeetRecordingStatus.ABORTED,
				MeetRecordingStatus.LIMIT_REACHED
			]) {
				it(`tells a recording first known as '${status}' as an end alone`, () => {
					receiveRecordingStatus(status);

					expect(notifiedEvents()).toEqual([EmbeddedEventName.RECORDING_ENDED]);
				});
			}

			it('carries the recording as the server sent it', () => {
				const recording: MeetRecordingInfo = {
					recordingId: 'rec-1',
					roomId: 'room1',
					roomName: 'room1',
					status: MeetRecordingStatus.COMPLETE,
					filename: 'rec-1.mp4',
					size: 1024
				};

				receiveRecording(recording);

				expect(eventBus.events()).toEqual([{ event: EmbeddedEventName.RECORDING_ENDED, payload: recording }]);
			});

			it('does not repeat a report the host already knows', () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);

				expect(notifiedEvents()).toEqual([EmbeddedEventName.RECORDING_STARTED]);
			});

			it('does not repeat a report whose fields come in another order', () => {
				receiveRecording({
					recordingId: 'rec-1',
					roomId: 'room1',
					roomName: 'room1',
					status: MeetRecordingStatus.ACTIVE,
					encoding: { video: { width: 1280, height: 720 } }
				} as MeetRecordingInfo);
				receiveRecording({
					encoding: { video: { height: 720, width: 1280 } },
					status: MeetRecordingStatus.ACTIVE,
					roomName: 'room1',
					roomId: 'room1',
					recordingId: 'rec-1'
				} as MeetRecordingInfo);

				expect(notifiedEvents()).toEqual([EmbeddedEventName.RECORDING_STARTED]);
			});

			it('tells an update when a field other than the status changes', () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				receiveRecording({
					recordingId: 'rec-1',
					roomId: 'room1',
					roomName: 'room1',
					status: MeetRecordingStatus.ACTIVE,
					startDate: 1
				});

				expect(notifiedEvents()).toEqual([
					EmbeddedEventName.RECORDING_STARTED,
					EmbeddedEventName.RECORDING_UPDATED
				]);
			});

			it('never walks a recording back to an earlier status, nor says more once it ended', () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				receiveRecordingStatus(MeetRecordingStatus.STARTING);
				receiveRecordingStatus(MeetRecordingStatus.ENDING);
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				receiveRecordingStatus(MeetRecordingStatus.COMPLETE);
				receiveRecordingStatus(MeetRecordingStatus.ENDING);
				receiveRecordingStatus(MeetRecordingStatus.FAILED);

				expect(notifiedRecordings().map(({ status }) => status)).toEqual([
					MeetRecordingStatus.ACTIVE,
					MeetRecordingStatus.ENDING,
					MeetRecordingStatus.COMPLETE
				]);
			});

			it('tells a new recording apart from the previous one in the same status', () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE, 'rec-1');
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE, 'rec-2');

				expect(notifiedRecordings().map(({ recordingId }) => recordingId)).toEqual(['rec-1', 'rec-2']);
				expect(notifiedEvents()).toEqual([
					EmbeddedEventName.RECORDING_STARTED,
					EmbeddedEventName.RECORDING_STARTED
				]);
			});

			it('starts over on the next entry, once the host knows it joined again', async () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				await leaveMeeting();
				eventBus.drain();

				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				expect(notifiedRecordings()).toEqual([]);

				joinMeeting();
				expect(notifiedEvents()).toEqual([EmbeddedEventName.RECORDING_STARTED]);
			});

			it("ignores another room's recording", () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE, 'rec-1', 'room2');

				expect(notifiedRecordings()).toEqual([]);
			});

			it('marks the meeting as having recordings once one completes', () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				expect(meetingContextStub.setHasRecordings).not.toHaveBeenCalled();

				receiveRecordingStatus(MeetRecordingStatus.COMPLETE);
				expect(meetingContextStub.setHasRecordings).toHaveBeenCalledOnceWith(true);
			});

			it('tells the host nothing outside the embedded modes, but still tracks the recordings', () => {
				isEmbeddedMode = false;

				receiveRecordingStatus(MeetRecordingStatus.COMPLETE);

				expect(eventBus.events()).toEqual([]);
				expect(meetingContextStub.setHasRecordings).toHaveBeenCalledOnceWith(true);
			});
		});

		// The server repeats the current recording from the participant_joined webhook, while the
		// participant is still connecting.
		describe('on joining', () => {
			it('tells a recording already underway as a start right after meetingJoined', () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				expect(eventBus.events()).toEqual([]);

				joinMeeting();

				expect(eventBus.events().map(({ event }) => event)).toEqual([
					EmbeddedEventName.MEETING_JOINED,
					EmbeddedEventName.RECORDING_STARTED
				]);
				expect(notifiedRecordings()[0].status).toBe(MeetRecordingStatus.ACTIVE);
			});

			it('tells each recording once, with the furthest status it reached while joining', () => {
				receiveRecordingStatus(MeetRecordingStatus.STARTING, 'rec-1');
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE, 'rec-1');
				receiveRecordingStatus(MeetRecordingStatus.STARTING, 'rec-2');

				joinMeeting();

				expect(notifiedRecordings()).toEqual([
					{
						event: EmbeddedEventName.RECORDING_STARTED,
						recordingId: 'rec-1',
						status: MeetRecordingStatus.ACTIVE
					},
					{
						event: EmbeddedEventName.RECORDING_STARTED,
						recordingId: 'rec-2',
						status: MeetRecordingStatus.STARTING
					}
				]);
			});

			it('tells nothing of a recording that ended before the participant joined', () => {
				receiveRecordingStatus(MeetRecordingStatus.ACTIVE);
				receiveRecordingStatus(MeetRecordingStatus.COMPLETE);

				joinMeeting();

				expect(notifiedRecordings()).toEqual([]);
			});
		});
	});

	/**
	 * A hand lives in the participant's LiveKit attributes, which the server writes and LiveKit hands
	 * to every client. The handler reads them off the attribute change: whether the hand is up, who
	 * lowered it, and where it sits in the queue.
	 */
	describe('raised hands', () => {
		interface FakeParticipant {
			identity: string;
			name: string;
			isLocal: boolean;
			metadata: undefined;
			attributes: Record<string, string>;
			isMicrophoneEnabled: boolean;
			isCameraEnabled: boolean;
			isScreenShareEnabled: boolean;
		}

		let listeners: Map<string, (...args: unknown[]) => void>;
		let alice: FakeParticipant;
		let bob: FakeParticipant;

		const fakeParticipant = (identity: string, isLocal: boolean): FakeParticipant => ({
			identity,
			name: identity,
			isLocal,
			metadata: undefined,
			attributes: {},
			isMicrophoneEnabled: false,
			isCameraEnabled: true,
			isScreenShareEnabled: false
		});

		function changeHand(participant: FakeParticipant, attributes: Record<string, string>): void {
			Object.assign(participant.attributes, attributes);
			listeners.get(RoomEvent.ParticipantAttributesChanged)!(attributes, participant as unknown as Participant);
		}

		function handEvents(): unknown[] {
			return eventBus
				.events()
				.filter((event) => event.event === EmbeddedEventName.PARTICIPANT_HAND_CHANGED)
				.map((event) => ('payload' in event ? event.payload : undefined));
		}

		function joinMeeting(): void {
			service.onParticipantConnected({ roomName: 'room1', identity: 'alice' } as ParticipantModel);
		}

		function lastNoticeUpdate() {
			const [id, notice] = notificationService.updateNotification.calls.mostRecent().args;
			return { id, message: notice.message, action: notice.action };
		}

		beforeEach(() => {
			let nextNoticeId = 7;
			notificationService.showNotification.and.callFake((notice) => {
				const id = nextNoticeId++;
				notificationsOnScreen.update((shown) => [...shown, { ...notice, id }]);
				return id;
			});
			notificationService.dismissNotification.and.callFake((id) =>
				notificationsOnScreen.update((shown) => shown.filter((notice) => notice.id !== id))
			);

			alice = fakeParticipant('alice', true);
			bob = fakeParticipant('bob', false);
			lkRoom.set({
				localParticipant: alice,
				remoteParticipants: new Map([['bob', bob]])
			} as unknown as Room);
			listeners = new Map();
			const room = {
				metadata: undefined,
				localParticipant: alice,
				on: (event: string, listener: (...args: unknown[]) => void) => {
					listeners.set(event, listener);
					return room;
				}
			};
			service.setupRoomListeners(room as unknown as Room);
			joinMeeting();
			eventBus.drain();
		});

		it('tells the host a hand went up, with the live snapshot of its participant', () => {
			changeHand(alice, raisedHandAttributes(1000));
			changeHand(bob, raisedHandAttributes(2000));

			expect(handEvents()).toEqual([
				{
					roomId: 'room1',
					participant: jasmine.objectContaining({
						participantIdentity: 'alice',
						audioActive: false,
						videoActive: true,
						screenShareActive: false,
						handRaised: true,
						handRaiseDate: 1000
					}),
					origin: MeetEventOrigin.PARTICIPANT
				},
				{
					roomId: 'room1',
					participant: jasmine.objectContaining({
						participantIdentity: 'bob',
						handRaised: true,
						handRaiseDate: 2000
					}),
					origin: MeetEventOrigin.PARTICIPANT
				}
			]);
		});

		it('attributes a lowered hand to whoever lowered it', () => {
			changeHand(bob, raisedHandAttributes(1000));
			eventBus.drain();

			changeHand(bob, loweredHandAttributes(MeetEventOrigin.MODERATOR));
			changeHand(alice, raisedHandAttributes(2000));
			changeHand(alice, loweredHandAttributes(MeetEventOrigin.PARTICIPANT));

			const [bobLowered, , aliceLowered] = handEvents();
			expect(bobLowered).toEqual({
				roomId: 'room1',
				participant: jasmine.objectContaining({ participantIdentity: 'bob', handRaised: false }),
				origin: MeetEventOrigin.MODERATOR
			});
			expect(aliceLowered).toEqual({
				roomId: 'room1',
				participant: jasmine.objectContaining({ participantIdentity: 'alice', handRaised: false }),
				origin: MeetEventOrigin.PARTICIPANT
			});
		});

		it('tells the local participant when a moderator lowered their hand, and only then', () => {
			changeHand(alice, raisedHandAttributes(1000));
			changeHand(alice, loweredHandAttributes(MeetEventOrigin.PARTICIPANT));
			expect(notificationService.showMessage).not.toHaveBeenCalled();

			changeHand(alice, raisedHandAttributes(2000));
			changeHand(alice, loweredHandAttributes(MeetEventOrigin.MODERATOR));
			expect(notificationService.showMessage).toHaveBeenCalledOnceWith('HAND.LOWERED_BY_MODERATOR');
		});

		it('offers a holder of participantLowerHand to lower a hand that just went up', () => {
			permissions.set({ participantLowerHand: true });

			changeHand(bob, raisedHandAttributes(1000));

			expect(notificationService.showNotification).toHaveBeenCalledOnceWith(
				jasmine.objectContaining({ kind: 'hand-raised' })
			);
			expect(soundService.playHandRaisedSound).toHaveBeenCalledTimes(1);
			notificationService.showNotification.calls.mostRecent().args[0].action!.run();
			expect(meetingHand.lower).toHaveBeenCalledOnceWith('bob');
		});

		it('names the participant as the meeting does, with the decrypted name', () => {
			permissions.set({ participantLowerHand: true });
			remoteModels.push({ identity: 'bob', name: 'Bob' });
			bob.name = 'Xk9f3a';

			changeHand(bob, raisedHandAttributes(1000));

			expect(notificationService.showNotification).toHaveBeenCalledOnceWith(
				jasmine.objectContaining({ message: { key: 'HAND.RAISED_NOTIFICATION', params: { name: 'Bob' } } })
			);
		});

		it('takes the notice away when that hand goes down', () => {
			permissions.set({ participantLowerHand: true });

			changeHand(bob, raisedHandAttributes(1000));
			expect(notificationService.dismissNotification).not.toHaveBeenCalled();

			changeHand(bob, loweredHandAttributes(MeetEventOrigin.PARTICIPANT));
			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(7);
		});

		it('takes the notice away when that participant leaves', () => {
			permissions.set({ participantLowerHand: true });

			changeHand(bob, raisedHandAttributes(1000));
			listeners.get(RoomEvent.ParticipantDisconnected)!(bob);

			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(7);
		});

		it('takes the notice away when the participant can no longer lower hands', () => {
			permissions.set({ participantLowerHand: true });
			TestBed.tick();
			changeHand(bob, raisedHandAttributes(1000));

			permissions.set({});
			TestBed.tick();

			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(7);
		});

		it('gathers the hands that go up while the notice is on screen, naming the first one', () => {
			permissions.set({ participantLowerHand: true });

			changeHand(bob, raisedHandAttributes(1000));
			changeHand(fakeParticipant('carol', false), raisedHandAttributes(2000));
			changeHand(fakeParticipant('dave', false), raisedHandAttributes(3000));

			expect(notificationService.showNotification).toHaveBeenCalledTimes(1);
			expect(lastNoticeUpdate()).toEqual({
				id: 7,
				message: { key: 'HAND.RAISED_NOTIFICATION_MANY', params: { name: 'bob', count: 2 } },
				action: undefined
			});
			expect(soundService.playHandRaisedSound).toHaveBeenCalledTimes(3);
		});

		it('drops each hand that goes down from the notice, offering to lower the one left', () => {
			permissions.set({ participantLowerHand: true });
			const carol = fakeParticipant('carol', false);
			changeHand(bob, raisedHandAttributes(1000));
			changeHand(carol, raisedHandAttributes(2000));

			changeHand(bob, loweredHandAttributes(MeetEventOrigin.PARTICIPANT));

			const update = lastNoticeUpdate();
			expect(update.message).toEqual({ key: 'HAND.RAISED_NOTIFICATION', params: { name: 'carol' } });
			update.action!.run();
			expect(meetingHand.lower).toHaveBeenCalledOnceWith('carol');
			expect(notificationService.dismissNotification).not.toHaveBeenCalled();

			changeHand(carol, loweredHandAttributes(MeetEventOrigin.PARTICIPANT));
			expect(notificationService.dismissNotification).toHaveBeenCalledOnceWith(7);
		});

		it('starts a notice of its own for a hand that goes up once the previous notice is gone', () => {
			permissions.set({ participantLowerHand: true });
			changeHand(bob, raisedHandAttributes(1000));
			notificationsOnScreen.set([]);

			changeHand(fakeParticipant('carol', false), raisedHandAttributes(2000));

			expect(notificationService.updateNotification).not.toHaveBeenCalled();
			expect(notificationService.showNotification.calls.mostRecent().args[0].message).toEqual({
				key: 'HAND.RAISED_NOTIFICATION',
				params: { name: 'carol' }
			});
		});

		it('offers nothing to a participant who cannot lower hands, nor for a hand going down', () => {
			changeHand(bob, raisedHandAttributes(1000));
			permissions.set({ participantLowerHand: true });
			changeHand(bob, loweredHandAttributes(MeetEventOrigin.PARTICIPANT));

			expect(notificationService.showNotification).not.toHaveBeenCalled();
			expect(soundService.playHandRaisedSound).not.toHaveBeenCalled();
		});

		it('ignores attribute changes that are not about the hand', () => {
			changeHand(bob, { 'meet.other': 'value' });

			expect(handEvents()).toEqual([]);
		});

		it('replays the raised hands in queue order right after meetingJoined', () => {
			Object.assign(bob.attributes, raisedHandAttributes(1000));
			Object.assign(alice.attributes, raisedHandAttributes(2000));

			joinMeeting();

			expect(eventBus.events().map(({ event }) => event)).toEqual([
				EmbeddedEventName.MEETING_JOINED,
				EmbeddedEventName.PARTICIPANT_HAND_CHANGED,
				EmbeddedEventName.PARTICIPANT_HAND_CHANGED
			]);
			expect(handEvents()).toEqual([
				{
					roomId: 'room1',
					participant: jasmine.objectContaining({ participantIdentity: 'bob', handRaiseDate: 1000 }),
					origin: MeetEventOrigin.PARTICIPANT
				},
				{
					roomId: 'room1',
					participant: jasmine.objectContaining({ participantIdentity: 'alice', handRaiseDate: 2000 }),
					origin: MeetEventOrigin.PARTICIPANT
				}
			]);
		});
	});

	describe('remote participant joined', () => {
		it('tells the host with the join date of the info LiveKit applies after announcing the participant', async () => {
			const room = new Room();
			room.state = ConnectionState.Connected;
			service.setupRoomListeners(room);

			// LiveKit's own handling of a participant the server announces, so the order is LiveKit's.
			room['handleParticipantUpdates']([
				{
					sid: 'PA_bob',
					identity: 'bob',
					name: 'Bob',
					metadata: '',
					attributes: {},
					tracks: [],
					dataTracks: [],
					joinedAt: 1_620_000_000n,
					joinedAtMs: 1_620_000_000_123n
				} as unknown as Parameters<Participant['updateInfo']>[0]
			]);
			await Promise.resolve();

			expect(eventBus.events().filter((event) => event.event === EmbeddedEventName.PARTICIPANT_JOINED)).toEqual([
				{
					event: EmbeddedEventName.PARTICIPANT_JOINED,
					payload: {
						roomId: 'room1',
						participant: {
							participantIdentity: 'bob',
							participantName: 'Bob',
							externalId: undefined,
							metadata: undefined,
							role: MeetRoomMemberRole.SPEAKER,
							joinDate: 1_620_000_000_123
						}
					}
				}
			]);
		});
	});

	describe('remote participant left', () => {
		let onParticipantDisconnected: (participant: unknown, reason?: DisconnectReason) => void;
		const bob = { identity: 'bob', name: 'Bob', metadata: undefined, attributes: {} };

		beforeEach(() => {
			const room = {
				metadata: undefined,
				localParticipant: { identity: 'alice' },
				on: (event: string, listener: typeof onParticipantDisconnected) => {
					if (event === RoomEvent.ParticipantDisconnected) onParticipantDisconnected = listener;

					return room;
				}
			};
			service.setupRoomListeners(room as unknown as Room);
		});

		function leftEvents(): unknown[] {
			return eventBus
				.events()
				.filter((event) => event.event === EmbeddedEventName.PARTICIPANT_LEFT)
				.map((event) => ('payload' in event ? event.payload : undefined));
		}

		it('tells the host why the participant left, mapped the way the participantLeft webhook maps it', () => {
			onParticipantDisconnected(bob, DisconnectReason.PARTICIPANT_REMOVED);
			onParticipantDisconnected(bob, DisconnectReason.CONNECTION_TIMEOUT);

			expect(leftEvents()).toEqual([
				{
					roomId: 'room1',
					participant: {
						participantIdentity: 'bob',
						participantName: 'Bob',
						externalId: undefined,
						metadata: undefined,
						role: MeetRoomMemberRole.SPEAKER,
						joinDate: 0,
						leaveReason: LeftEventReason.PARTICIPANT_KICKED
					}
				},
				jasmine.objectContaining({
					participant: jasmine.objectContaining({ leaveReason: LeftEventReason.NETWORK_DISCONNECT })
				})
			]);
		});

		it('takes the reaction of the participant who left off screen', () => {
			onParticipantDisconnected(bob);

			expect(meetingReactions.forget).toHaveBeenCalledOnceWith('bob');
		});

		it('reports an unknown reason when LiveKit gives none', () => {
			onParticipantDisconnected(bob);

			expect(leftEvents()).toEqual([
				jasmine.objectContaining({
					participant: jasmine.objectContaining({ leaveReason: LeftEventReason.UNKNOWN })
				})
			]);
		});
	});

	/**
	 * The host application learns about the broadcast from the server's signal alone: the first one
	 * this client hears of a broadcast is its start, for a late joiner as much as for the moderator
	 * who started it, and the one that ends it closes the story.
	 */
	describe('broadcast signal', () => {
		function receiveBroadcastSignal(broadcast: MeetBroadcastInfo): void {
			const payload: MeetBroadcastUpdatedPayload = { roomId: broadcast.roomId, broadcast, timestamp: 0 };
			receiveSignal(MeetSignalType.MEET_BROADCAST_UPDATED, payload);
		}

		const hostEvents = () => eventBus.events().map((event) => event.event);

		function joinMeeting(): void {
			service.onParticipantConnected({ roomName: 'room1', identity: 'alice' } as ParticipantModel);
			seedMediaStatus();
		}

		it('reports the first broadcast it hears of as started', async () => {
			joinMeeting();

			receiveBroadcastSignal(liveBroadcast());
			await Promise.resolve();

			expect(hostEvents()).toEqual([EmbeddedEventName.BROADCAST_STARTED]);
		});

		it('reports a later status of the same broadcast as an update', async () => {
			joinMeeting();

			receiveBroadcastSignal(liveBroadcast({ status: MeetBroadcastStatus.STARTING }));
			receiveBroadcastSignal(liveBroadcast());
			await Promise.resolve();

			expect(hostEvents()).toEqual([EmbeddedEventName.BROADCAST_STARTED, EmbeddedEventName.BROADCAST_UPDATED]);
		});

		it('reports the end of a broadcast, and the next one as a fresh start', async () => {
			joinMeeting();

			receiveBroadcastSignal(liveBroadcast());
			receiveBroadcastSignal(liveBroadcast({ status: MeetBroadcastStatus.COMPLETE }));
			receiveBroadcastSignal(liveBroadcast({ broadcastId: 'bc2' }));
			await Promise.resolve();

			expect(hostEvents()).toEqual([
				EmbeddedEventName.BROADCAST_STARTED,
				EmbeddedEventName.BROADCAST_ENDED,
				EmbeddedEventName.BROADCAST_STARTED
			]);
		});

		it('follows each broadcast of the meeting on its own, one per destination', async () => {
			joinMeeting();

			receiveBroadcastSignal(liveBroadcast({ broadcastId: 'bc1', status: MeetBroadcastStatus.STARTING }));
			receiveBroadcastSignal(liveBroadcast({ broadcastId: 'bc2', status: MeetBroadcastStatus.STARTING }));
			receiveBroadcastSignal(liveBroadcast({ broadcastId: 'bc1' }));
			receiveBroadcastSignal(liveBroadcast({ broadcastId: 'bc2', status: MeetBroadcastStatus.FAILED }));
			await Promise.resolve();

			expect(hostEvents()).toEqual([
				EmbeddedEventName.BROADCAST_STARTED,
				EmbeddedEventName.BROADCAST_STARTED,
				EmbeddedEventName.BROADCAST_UPDATED,
				EmbeddedEventName.BROADCAST_ENDED
			]);
		});

		it('tells the host of the broadcasts in progress only once it has joined, after meetingJoined', async () => {
			seedMediaStatus();
			receiveBroadcastSignal(liveBroadcast({ broadcastId: 'bc1', status: MeetBroadcastStatus.STARTING }));
			receiveBroadcastSignal(liveBroadcast({ broadcastId: 'bc1' }));
			receiveBroadcastSignal(liveBroadcast({ broadcastId: 'bc2', status: MeetBroadcastStatus.COMPLETE }));
			await Promise.resolve();
			expect(hostEvents()).toEqual([]);

			service.onParticipantConnected({ roomName: 'room1', identity: 'alice' } as ParticipantModel);

			expect(eventBus.events()).toEqual([
				jasmine.objectContaining({ event: EmbeddedEventName.MEETING_JOINED }),
				{ event: EmbeddedEventName.BROADCAST_STARTED, payload: liveBroadcast({ broadcastId: 'bc1' }) }
			]);
		});

		it('tells the host nothing in the meeting app, where no host listens', async () => {
			isEmbeddedMode = false;
			joinMeeting();

			receiveBroadcastSignal(liveBroadcast());
			receiveBroadcastSignal(liveBroadcast({ status: MeetBroadcastStatus.COMPLETE }));
			await Promise.resolve();

			expect(hostEvents()).toEqual([]);
		});

		it('says nothing of a repeat, nor of a report older than what it already told', async () => {
			joinMeeting();

			receiveBroadcastSignal(liveBroadcast());
			receiveBroadcastSignal(liveBroadcast());
			receiveBroadcastSignal(liveBroadcast({ status: MeetBroadcastStatus.STARTING }));
			receiveBroadcastSignal(liveBroadcast({ status: MeetBroadcastStatus.COMPLETE }));
			receiveBroadcastSignal(liveBroadcast());
			await Promise.resolve();

			expect(hostEvents()).toEqual([EmbeddedEventName.BROADCAST_STARTED, EmbeddedEventName.BROADCAST_ENDED]);
		});

		it('settles after reconnecting a broadcast that ended meanwhile, and keeps the ones the server still has', async () => {
			joinMeeting();
			const ended = liveBroadcast({ broadcastId: 'bc1', startDate: 1_000 });
			const running = liveBroadcast({
				broadcastId: 'bc2',
				destination: { id: 'dest2', name: 'Twitch', url: 'rtmp://live.twitch.tv/app/********' }
			});
			receiveBroadcastSignal(ended);
			receiveBroadcastSignal(running);
			Object.assign(broadcastState, { inProgress: () => [ended, running] });
			broadcastService.getBroadcasts.and.resolveTo([running]);

			await service.onRoomReconnected();

			expect(broadcastService.getBroadcasts).toHaveBeenCalledWith('room1');
			expect(broadcastState.setBroadcast.calls.allArgs().map(([b]) => `${b.broadcastId}:${b.status}`)).toEqual([
				'bc1:complete',
				'bc2:active'
			]);
			expect(hostEvents()).toEqual([
				EmbeddedEventName.BROADCAST_STARTED,
				EmbeddedEventName.BROADCAST_STARTED,
				EmbeddedEventName.BROADCAST_ENDED
			]);
		});

		it('ignores the broadcast of another room', async () => {
			joinMeeting();

			receiveBroadcastSignal(liveBroadcast({ roomId: 'room2' }));
			await Promise.resolve();

			expect(hostEvents()).toEqual([]);
		});
	});

	/**
	 * The activity never calls the API itself: it asks, and the meeting page hands the request to the
	 * broadcast service, which keeps the activity told (see its own spec).
	 */
	describe('broadcast requests', () => {
		it('hands each request to the broadcast service, and only logs a refusal', async () => {
			spyOn(console, 'error');
			const start = { action: 'start' as const, roomId: 'room1', destinationIds: ['dest1'] };
			const stop = { action: 'stop' as const, roomId: 'room1' };
			broadcastService.request.and.callFake(async ({ action }) => {
				if (action === 'stop') throw { error: { message: 'Broadcast is disabled' } };
			});

			await service.onBroadcastRequested(start);
			await service.onBroadcastRequested(stop);

			expect(broadcastService.request.calls.allArgs()).toEqual([[start], [stop]]);
			expect(console.error).toHaveBeenCalledTimes(1);
		});
	});

	/**
	 * The meeting's start and deadline are shared state, written into the LiveKit room metadata, so
	 * they reach late joiners and reconnectors too. They are stamped in server time, which is why they
	 * are shifted by the skew measured from the room member token before anything counts from them.
	 */
	describe('meeting start and deadline', () => {
		const startDate = Date.UTC(2026, 8, 3, 11, 0, 0);
		const endDate = Date.UTC(2026, 8, 3, 12, 0, 0);
		const meetMetadata = (deadline?: number, start = startDate) =>
			JSON.stringify({ createdBy: 'openvidu-meet', startDate: start, endDate: deadline, roomOptions: {} });

		/** Simulates joining a room whose metadata is `metadata`, and returns its change listener. */
		function joinRoom(metadata?: string): (metadata: string) => void {
			let onMetadataChanged: ((metadata: string) => void) | undefined;
			const room = {
				metadata,
				localParticipant: { identity: 'alice' },
				on: (event: string, handler: (...args: unknown[]) => void) => {
					if (event === 'roomMetadataChanged') onMetadataChanged = handler as (metadata: string) => void;
				}
			};

			service.setupRoomListeners(room as never);
			return onMetadataChanged!;
		}

		it('tracks the end the room metadata carries', () => {
			joinRoom(meetMetadata(endDate));

			expect(meetingEndingSoon.trackMeetingEnd).toHaveBeenCalledOnceWith(endDate);
		});

		it('publishes the end to the meeting context, which is what attributes the force-end', () => {
			joinRoom(meetMetadata(endDate));

			expect(meetingContextStub.setMeetingEndsAt).toHaveBeenCalledOnceWith(endDate);
		});

		it("shifts the deadline by this device's distance from the server clock", () => {
			// The server's clock reads 2 seconds ahead of this device's
			serverTimeSkewMs.set(2_000);

			joinRoom(meetMetadata(endDate));

			expect(meetingEndingSoon.trackMeetingEnd).toHaveBeenCalledOnceWith(endDate - 2_000);
		});

		it('publishes the start, shifted the same way, to the meeting context, with or without a deadline', () => {
			serverTimeSkewMs.set(2_000);

			joinRoom(meetMetadata(undefined));

			expect(meetingContextStub.setMeetingStartedAt).toHaveBeenCalledOnceWith(startDate - 2_000);
		});

		it("publishes no start for a room whose metadata is not Meet's", () => {
			joinRoom(undefined);

			expect(meetingContextStub.setMeetingStartedAt).toHaveBeenCalledOnceWith(undefined);
		});

		it('tracks nothing when the meeting declares no end', () => {
			joinRoom(meetMetadata(undefined));

			expect(meetingEndingSoon.trackMeetingEnd).toHaveBeenCalledOnceWith(undefined);
		});

		it("tracks nothing for a room whose metadata is not Meet's", () => {
			// A room LiveKit auto-created, which carries no metadata at all
			joinRoom(undefined);

			expect(meetingEndingSoon.trackMeetingEnd).toHaveBeenCalledOnceWith(undefined);
		});

		it('tracks the end a later metadata change brings', () => {
			const onMetadataChanged = joinRoom(meetMetadata(undefined));

			onMetadataChanged(meetMetadata(endDate));

			expect(meetingEndingSoon.trackMeetingEnd).toHaveBeenCalledWith(endDate);
		});
	});

	describe('participant left', () => {
		function participantLeft(reason: ParticipantLeftReason) {
			return service.onParticipantLeft({
				roomName: 'room1',
				participantName: 'Alice',
				identity: 'alice',
				reason
			});
		}

		it('takes every reaction off screen', async () => {
			await participantLeft(ParticipantLeftReason.LEAVE);

			expect(meetingReactions.clear).toHaveBeenCalled();
		});

		it('attributes a room deletion to a moderator by default', async () => {
			await participantLeft(ParticipantLeftReason.ROOM_DELETED);

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEETING_LEFT,
					payload: { roomId: 'room1', participantIdentity: 'alice', reason: LeftEventReason.MEETING_ENDED }
				}
			]);
		});

		it('attributes it to the duration limit when the meeting had reached its end', async () => {
			meetingEndsAt.set(Date.now() - 1_000);

			await participantLeft(ParticipantLeftReason.ROOM_DELETED);

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEETING_LEFT,
					payload: {
						roomId: 'room1',
						participantIdentity: 'alice',
						reason: LeftEventReason.MEETING_ENDED_BY_DURATION_LIMIT
					}
				}
			]);
		});

		it("attributes it to 'self' for the participant who ended it, even at the meeting's own end", async () => {
			meetingContextStub.markMeetingEndedBySelf();
			meetingEndsAt.set(Date.now() - 1_000);

			await participantLeft(ParticipantLeftReason.ROOM_DELETED);

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEETING_LEFT,
					payload: {
						roomId: 'room1',
						participantIdentity: 'alice',
						reason: LeftEventReason.MEETING_ENDED_BY_SELF
					}
				}
			]);
		});

		it('never upgrades a reason other than the generic MEETING_ENDED', async () => {
			meetingEndsAt.set(Date.now() - 1_000);

			await participantLeft(ParticipantLeftReason.LEAVE);

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEETING_LEFT,
					payload: {
						roomId: 'room1',
						participantIdentity: 'alice',
						reason: LeftEventReason.VOLUNTARY_LEAVE
					}
				}
			]);
		});

		it("does not upgrade a kicked participant, even at the meeting's own end", async () => {
			meetingEndsAt.set(Date.now() - 1_000);

			await participantLeft(ParticipantLeftReason.PARTICIPANT_REMOVED);

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEETING_LEFT,
					payload: {
						roomId: 'room1',
						participantIdentity: 'alice',
						reason: LeftEventReason.PARTICIPANT_KICKED
					}
				}
			]);
		});

		// The scenario two signals used to exist for: a moderator ends the meeting before it reaches
		// its own end. Every other participant must see the plain MEETING_ENDED, and the end date
		// alone is what tells them so.
		it('reports the generic MEETING_ENDED when a moderator ends the meeting before its end', async () => {
			meetingEndsAt.set(Date.now() + 300_000);

			await participantLeft(ParticipantLeftReason.ROOM_DELETED);

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEETING_LEFT,
					payload: { roomId: 'room1', participantIdentity: 'alice', reason: LeftEventReason.MEETING_ENDED }
				}
			]);
		});

		// The backend ends the meeting within its own tolerance of the deadline, so a disconnect
		// landing a hair before it is still the duration limit and not a moderator.
		it('attributes it to the duration limit inside the tolerance before the end', async () => {
			meetingEndsAt.set(Date.now() + 1_000);

			await participantLeft(ParticipantLeftReason.ROOM_DELETED);

			expect(eventBus.events()).toEqual([
				{
					event: EmbeddedEventName.MEETING_LEFT,
					payload: {
						roomId: 'room1',
						participantIdentity: 'alice',
						reason: LeftEventReason.MEETING_ENDED_BY_DURATION_LIMIT
					}
				}
			]);
		});
	});
});
