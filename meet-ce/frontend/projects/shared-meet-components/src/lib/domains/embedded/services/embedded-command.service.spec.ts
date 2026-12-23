import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import {
	EmbeddedCommandErrorCode,
	MeetChatChannel,
	MeetChatMessage,
	MeetChatMessageMention,
	MeetRecordingInfo
} from '@openvidu-meet/typings';
import { TestBed } from '@angular/core/testing';
import { MeetBroadcastStatus, MeetParticipantModerationAction, MeetReaction } from '@openvidu-meet/typings';
import {
	BroadcastStateService,
	ChatService,
	FileRefusedError,
	LocalMediaService,
	MeetingPhaseService,
	ParticipantService,
	RecordingState,
	RecordingStateInfo,
	ScreenShareService,
	MeetingLiveKitService
} from '../../meeting/openvidu-components';
import { RecordingService as RecordingStateService } from '../../meeting/openvidu-components/services/recording/recording.service';
import { BroadcastService } from '../../meeting/services/broadcast.service';
import { MeetingContextService } from '../../meeting/services/meeting-context.service';
import { MeetingHandService } from '../../meeting/services/meeting-hand.service';
import { MeetingModerationService } from '../../meeting/services/meeting-moderation.service';
import { MeetingStateService } from '../../meeting/services/meeting-state.service';
import { MeetingReactionsService } from '../../meeting/services/meeting-reactions.service';
import { WaitingParticipantsAdminService } from '../../meeting/waiting-participants/waiting-participants-admin.service';
import { WaitingParticipantService } from '../../meeting/waiting-participants/waiting-participant.service';
import { RecordingService } from '../../recordings/services/recording.service';
import { RoomMemberContextService } from '../../room-members/services/room-member-context.service';
import { LoggerService } from '../../../shared/services/logger.service';
import { EmbeddedCommandService } from './embedded-command.service';

type ShownMessageStub = {
	messageId?: string;
	identity?: string;
	channel?: MeetChatChannel;
	system?: true;
	mentions?: MeetChatMessageMention[];
};
type ChatMessageStub = { messageId: string; message: string; sentAt: number; identity: string };

class LoggerServiceStub {
	readonly warn = jasmine.createSpy('warn');
	readonly error = jasmine.createSpy('error');

	get() {
		return { d: () => {}, w: this.warn, e: this.error };
	}
}

const ROOM_ID = 'room1';
const IDENTITY = 'participant-1';
const RECORDING_ID = 'rec-1';
const STARTED_RECORDING_ID = 'rec-new';
const BROADCAST_ID = 'bc1';

const { PERMISSION_DENIED, NOT_AVAILABLE, INVALID_PARAMETERS, NOT_FOUND, FAILED } = EmbeddedCommandErrorCode;
const succeeded = { success: true } as const;
const failedWith = (code: EmbeddedCommandErrorCode) =>
	({ success: false, error: { code, message: jasmine.any(String) as unknown as string } }) as const;

/**
 * The command × phase × permission matrix of the embedded command bridge. Both transports (the
 * webcomponent's element methods and the iframe postMessage bridge) land on this service, so what
 * is frozen here is the acceptance/rejection behaviour of the whole embedding API: which commands
 * need a permission, which need a connected meeting, and — the reason the phase is declared per
 * command — that the media toggles keep working from the prejoin screen, where the room does not
 * exist yet.
 */
describe('EmbeddedCommandService', () => {
	let service: EmbeddedCommandService;
	let moderationService: jasmine.SpyObj<MeetingModerationService>;
	let localMedia: {
		setMicrophoneEnabled: jasmine.Spy;
		setCameraEnabled: jasmine.Spy;
		microphone: { enabled: ReturnType<typeof signal<boolean>> };
		camera: { enabled: ReturnType<typeof signal<boolean>> };
	};
	let screenShare: { setEnabled: jasmine.Spy; enabled: ReturnType<typeof signal<boolean>> };
	let recordingService: jasmine.SpyObj<RecordingService>;
	let handService: jasmine.SpyObj<MeetingHandService>;
	let reactionsService: jasmine.SpyObj<MeetingReactionsService>;
	let shownMessages: ReturnType<typeof signal<ShownMessageStub[]>>;
	let chatService: {
		sendMessage: jasmine.Spy;
		sendFiles: jasmine.Spy;
		settle: jasmine.Spy;
		refusalOfFiles: jasmine.Spy;
		canAttachTo: (channel: MeetChatChannel) => boolean;
		react: jasmine.Spy;
		edit: jasmine.Spy;
		delete: jasmine.Spy;
		canEdit: (message: { identity?: string; messageId?: string }) => boolean;
		canDelete: (message: { identity?: string; messageId?: string }) => boolean;
		canReactTo: (message: { identity?: string; messageId?: string }) => boolean;
		canReplyTo: (message: { identity?: string; messageId?: string }) => boolean;
		isDeleted: (message: { messageId?: string }) => boolean;
		canSend: ReturnType<typeof signal<boolean>>;
		meetingStartDate: ReturnType<typeof signal<number | undefined>>;
		stateOf: (channel: MeetChatChannel) => { messages: typeof shownMessages };
		canSendTo: (channel: MeetChatChannel) => boolean;
		readableChannels: () => MeetChatChannel[];
		mentionsOf: (message: { mentions?: MeetChatMessageMention[] }) => MeetChatMessageMention[] | undefined;
	};
	let remoteParticipants: ReturnType<
		typeof signal<{ identity: string; name?: string; canReadChat: boolean; moderator?: boolean }[]>
	>;
	/** Whether the local participant is a moderator, who reads and writes the moderators chat. */
	let isModerator: boolean;
	/** Whether the room shares files with the participant, as the meeting UI says. */
	let sharesFiles: boolean;
	let moderatorsMessages: ReturnType<typeof signal<ShownMessageStub[]>>;
	let recordingStatus: ReturnType<typeof signal<RecordingStateInfo>>;
	let setRecordingStarting: jasmine.Spy;
	let liveKitService: { isSessionActive: ReturnType<typeof signal<boolean>>; disconnect: jasmine.Spy };
	let broadcastService: jasmine.SpyObj<BroadcastService>;
	let runningBroadcasts: ReturnType<typeof signal<{ broadcastId: string; status: MeetBroadcastStatus }[]>>;
	let startPending: ReturnType<typeof signal<boolean>>;
	let phase: MeetingPhaseService;
	let hasPermission: jasmine.Spy;
	let deletedIds: Set<string>;
	let logger: LoggerServiceStub;
	let roomId: ReturnType<typeof signal<string | undefined>>;
	let recordingConfig: ReturnType<typeof signal<{ enabled: boolean; autoStart?: string | null }>>;
	let meetingUI: ReturnType<typeof signal<{ showRaiseHand: boolean; showReactions: boolean }>>;
	let broadcastConfig: ReturnType<typeof signal<{ enabled: boolean }>>;
	let sentMessage: ChatMessageStub;
	let room: ReturnType<typeof signal<unknown>>;
	let microphoneEnabled: ReturnType<typeof signal<boolean>>;
	let cameraEnabled: ReturnType<typeof signal<boolean>>;
	let screenShareEnabled: ReturnType<typeof signal<boolean>>;
	let waitingParticipant: { isWaiting: ReturnType<typeof signal<boolean>>; leave: jasmine.Spy };
	let waitingAdmin: jasmine.SpyObj<WaitingParticipantsAdminService>;

	const setReaders = (readers: { identity: string; name: string }[]) =>
		remoteParticipants.set(readers.map((reader) => ({ ...reader, canReadChat: true })));

	// Defaults: active session, not on the prejoin screen, every permission granted — each test narrows one axis.
	beforeEach(() => {
		moderationService = jasmine.createSpyObj<MeetingModerationService>('MeetingModerationService', [
			'endMeeting',
			'kickParticipant',
			'muteParticipant',
			'muteAllParticipants',
			'changeParticipantRole'
		]);
		moderationService.endMeeting.and.resolveTo();
		moderationService.kickParticipant.and.resolveTo();
		moderationService.muteParticipant.and.resolveTo();
		moderationService.muteAllParticipants.and.resolveTo();
		moderationService.changeParticipantRole.and.resolveTo();

		microphoneEnabled = signal(true);
		cameraEnabled = signal(true);
		screenShareEnabled = signal(false);
		localMedia = {
			setMicrophoneEnabled: jasmine.createSpy('setMicrophoneEnabled').and.resolveTo(),
			setCameraEnabled: jasmine.createSpy('setCameraEnabled').and.resolveTo(),
			microphone: { enabled: microphoneEnabled },
			camera: { enabled: cameraEnabled }
		};
		screenShare = { setEnabled: jasmine.createSpy('setEnabled').and.resolveTo(), enabled: screenShareEnabled };

		recordingService = jasmine.createSpyObj<RecordingService>('RecordingService', [
			'startRecording',
			'stopRecording'
		]);
		recordingService.startRecording.and.resolveTo({ recordingId: STARTED_RECORDING_ID } as MeetRecordingInfo);
		recordingService.stopRecording.and.resolveTo();

		handService = jasmine.createSpyObj<MeetingHandService>('MeetingHandService', [
			'raise',
			'lower',
			'lowerAll',
			'isOwn'
		]);
		handService.raise.and.resolveTo();
		reactionsService = jasmine.createSpyObj<MeetingReactionsService>('MeetingReactionsService', ['send']);
		reactionsService.send.and.resolveTo();
		deletedIds = new Set();
		sentMessage = { messageId: 'sent-1', message: 'hello', sentAt: 5000, identity: 'alice' };
		room = signal({
			localParticipant: { identity: 'alice', name: 'Alice', metadata: '' },
			remoteParticipants: new Map(),
			getSid: async () => 'meeting-1'
		});
		shownMessages = signal([
			{ messageId: 'm1', identity: 'alice' },
			{ messageId: 'm2', identity: 'bob' },
			{ messageId: 's1', system: true }
		]);
		chatService = {
			sendMessage: jasmine.createSpy('sendMessage').and.callFake(async () => sentMessage),
			sendFiles: jasmine.createSpy('sendFiles').and.callFake(async () => sentMessage),
			settle: jasmine.createSpy('settle').and.resolveTo(),
			refusalOfFiles: jasmine.createSpy('refusalOfFiles').and.resolveTo(undefined),
			canAttachTo: (channel) => chatService.canSendTo(channel) && sharesFiles,
			react: jasmine.createSpy('react').and.resolveTo(),
			edit: jasmine.createSpy('edit').and.resolveTo(),
			delete: jasmine.createSpy('delete').and.resolveTo(),
			canEdit: ({ identity, messageId }) => identity === 'alice' && !deletedIds.has(messageId!),
			canDelete: ({ identity, messageId }) => identity !== undefined && !deletedIds.has(messageId!),
			canReactTo: ({ identity, messageId }) => identity !== undefined && !deletedIds.has(messageId!),
			canReplyTo: ({ identity, messageId }) => identity !== undefined && !deletedIds.has(messageId!),
			isDeleted: ({ messageId }) => deletedIds.has(messageId!),
			canSend: signal(true),
			meetingStartDate: signal<number | undefined>(1000),
			stateOf: (channel) => ({ messages: channel === 'all' ? shownMessages : moderatorsMessages }),
			canSendTo: (channel) => chatService.canSend() && (channel === 'all' || isModerator),
			readableChannels: () => (isModerator ? ['all', 'moderators'] : ['all']),
			mentionsOf: ({ mentions }) => mentions
		};
		remoteParticipants = signal([]);
		isModerator = false;
		sharesFiles = true;
		moderatorsMessages = signal<ShownMessageStub[]>([
			{ messageId: 'mod1', identity: 'bob', channel: 'moderators' },
			{ messageId: 'mod2', identity: 'alice', channel: 'moderators' }
		]);
		handService.lower.and.resolveTo();
		handService.lowerAll.and.resolveTo();
		handService.isOwn.and.callFake(
			(participantIdentity?: string) => !participantIdentity || participantIdentity === IDENTITY
		);
		recordingStatus = signal<RecordingStateInfo>({
			id: RECORDING_ID,
			status: RecordingState.STARTED,
			elapsed: new Date(0)
		});
		setRecordingStarting = jasmine
			.createSpy('setRecordingStarting')
			.and.callFake((id: string) =>
				recordingStatus.set({ id, status: RecordingState.STARTING, elapsed: new Date(0) })
			);

		liveKitService = {
			isSessionActive: signal(true),
			disconnect: jasmine.createSpy('disconnect').and.resolveTo()
		};
		broadcastService = jasmine.createSpyObj<BroadcastService>('BroadcastService', ['request']);
		broadcastService.request.and.resolveTo();
		startPending = signal(false);
		runningBroadcasts = signal([{ broadcastId: BROADCAST_ID, status: MeetBroadcastStatus.ACTIVE }]);
		hasPermission = jasmine.createSpy('hasPermission').and.returnValue(true);
		roomId = signal<string | undefined>(ROOM_ID);
		recordingConfig = signal<{ enabled: boolean; autoStart?: string | null }>({ enabled: true });
		meetingUI = signal({ showRaiseHand: true, showReactions: true });
		broadcastConfig = signal({ enabled: true });
		waitingParticipant = { isWaiting: signal(false), leave: jasmine.createSpy('leave') };
		waitingAdmin = jasmine.createSpyObj<WaitingParticipantsAdminService>('WaitingParticipantsAdminService', [
			'admit',
			'admitAll',
			'reject',
			'rejectAll'
		]);
		waitingAdmin.admit.and.resolveTo();
		waitingAdmin.admitAll.and.resolveTo();
		waitingAdmin.reject.and.resolveTo();
		waitingAdmin.rejectAll.and.resolveTo();

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				EmbeddedCommandService,
				{ provide: LoggerService, useClass: LoggerServiceStub },
				{ provide: MeetingModerationService, useValue: moderationService },
				{ provide: LocalMediaService, useValue: localMedia as unknown as LocalMediaService },
				{ provide: ScreenShareService, useValue: screenShare as unknown as ScreenShareService },
				{ provide: RecordingService, useValue: recordingService },
				{ provide: MeetingHandService, useValue: handService },
				{ provide: MeetingReactionsService, useValue: reactionsService },
				{ provide: ChatService, useValue: chatService },
				{
					provide: ParticipantService,
					useValue: {
						remoteParticipants: () =>
							remoteParticipants().map((participant) => ({
								...participant,
								chatAccessIn: (channel: MeetChatChannel) => ({
									read:
										participant.canReadChat && (channel === 'all' || participant.moderator === true)
								})
							}))
					}
				},
				{
					provide: RecordingStateService,
					useValue: { recordingStatus, setRecordingStarting } as unknown as RecordingStateService
				},
				{ provide: MeetingLiveKitService, useValue: liveKitService as unknown as MeetingLiveKitService },
				{
					provide: RoomMemberContextService,
					useValue: { hasPermission } as unknown as RoomMemberContextService
				},
				{
					provide: MeetingContextService,
					useValue: {
						roomId,
						recordingConfig,
						broadcastConfig,
						meetingUI
					} as unknown as MeetingContextService
				},
				{ provide: MeetingStateService, useValue: { lkRoom: room } as unknown as MeetingStateService },
				{ provide: BroadcastService, useValue: broadcastService },
				{
					provide: WaitingParticipantService,
					useValue: waitingParticipant as unknown as WaitingParticipantService
				},
				{ provide: WaitingParticipantsAdminService, useValue: waitingAdmin },
				{
					provide: BroadcastStateService,
					useValue: {
						inProgress: runningBroadcasts,
						isStartPending: startPending
					} as unknown as BroadcastStateService
				}
			]
		});

		phase = TestBed.inject(MeetingPhaseService);
		phase.set('live');
		service = TestBed.inject(EmbeddedCommandService);
		logger = TestBed.inject(LoggerService) as unknown as LoggerServiceStub;
	});

	describe('phase gating', () => {
		it('runs mediaToggleAudio on the prejoin screen (no session yet)', async () => {
			liveKitService.isSessionActive.set(false);
			phase.set('prejoin');

			await service.mediaToggleAudio(false);

			expect(localMedia.setMicrophoneEnabled).toHaveBeenCalledOnceWith(false);
		});

		it('runs mediaToggleVideo on the prejoin screen (no session yet)', async () => {
			liveKitService.isSessionActive.set(false);
			phase.set('prejoin');

			await service.mediaToggleVideo(false);

			expect(localMedia.setCameraEnabled).toHaveBeenCalledOnceWith(false);
		});

		it('rejects mediaToggleAudio when neither the session nor the prejoin screen is active', async () => {
			liveKitService.isSessionActive.set(false);
			phase.set('loading');

			const result = await service.mediaToggleAudio(true);

			expect(localMedia.setMicrophoneEnabled).not.toHaveBeenCalled();
			expect(result).toEqual(failedWith(NOT_AVAILABLE));
		});

		it('rejects mediaToggleVideo when neither the session nor the prejoin screen is active', async () => {
			liveKitService.isSessionActive.set(false);
			phase.set('loading');

			await service.mediaToggleVideo(true);

			expect(localMedia.setCameraEnabled).not.toHaveBeenCalled();
		});

		describe('while waiting to be let in', () => {
			beforeEach(() => {
				liveKitService.isSessionActive.set(false);
				waitingParticipant.isWaiting.set(true);
				phase.set('waiting');
			});

			it('runs the media toggles on the waiting screen', async () => {
				await service.mediaToggleAudio(false);
				await service.mediaToggleVideo(false);

				expect(localMedia.setMicrophoneEnabled).toHaveBeenCalledOnceWith(false);
				expect(localMedia.setCameraEnabled).toHaveBeenCalledOnceWith(false);
			});

			it('stops the wait on meetingLeave, without touching the meeting connection', async () => {
				await service.meetingLeave();

				expect(waitingParticipant.leave).toHaveBeenCalledTimes(1);
				expect(liveKitService.disconnect).not.toHaveBeenCalled();
				expect(chatService.settle).not.toHaveBeenCalled();
			});

			it('rejects the meeting commands, even with their permission', async () => {
				const kick = await service.participantKick(IDENTITY);
				const share = await service.mediaToggleScreenShare(true);

				expect(kick).toEqual(failedWith(NOT_AVAILABLE));
				expect(share).toEqual(failedWith(NOT_AVAILABLE));

				expect(moderationService.kickParticipant).not.toHaveBeenCalled();
				expect(screenShare.setEnabled).not.toHaveBeenCalled();
			});

			it('rejects the waiting participant commands, even with waitingParticipantAdmin', async () => {
				await service.waitingParticipantAdmit({ participantIdentity: 'zoe' });
				await service.waitingParticipantRejectAll();

				expect(waitingAdmin.admit).not.toHaveBeenCalled();
				expect(waitingAdmin.rejectAll).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledWith(
					'waitingParticipantAdmit rejected: not available in the current meeting phase'
				);
			});

			it('rejects meetingLeave once the wait ended', async () => {
				waitingParticipant.isWaiting.set(false);
				phase.set('disconnected');

				await service.meetingLeave();

				expect(waitingParticipant.leave).not.toHaveBeenCalled();
			});
		});

		it('rejects mediaToggleScreenShare on the prejoin screen', async () => {
			liveKitService.isSessionActive.set(false);
			phase.set('prejoin');

			await service.mediaToggleScreenShare(true);

			expect(screenShare.setEnabled).not.toHaveBeenCalled();
		});

		it('rejects meetingEnd with no active session, even with the permission', async () => {
			liveKitService.isSessionActive.set(false);

			await service.meetingEnd();

			expect(moderationService.endMeeting).not.toHaveBeenCalled();
		});

		it('rejects participantKick with no active session', async () => {
			liveKitService.isSessionActive.set(false);

			await service.participantKick(IDENTITY);

			expect(moderationService.kickParticipant).not.toHaveBeenCalled();
		});

		it('rejects participantMute with no active session', async () => {
			liveKitService.isSessionActive.set(false);

			await service.participantMute(IDENTITY, { audioActive: false });

			expect(moderationService.muteParticipant).not.toHaveBeenCalled();
		});

		it('rejects recordingStart with no active session', async () => {
			liveKitService.isSessionActive.set(false);

			await service.recordingStart();

			expect(recordingService.startRecording).not.toHaveBeenCalled();
		});

		it('rejects recordingStop with no active session', async () => {
			liveKitService.isSessionActive.set(false);

			await service.recordingStop();

			expect(recordingService.stopRecording).not.toHaveBeenCalled();
		});

		it('rejects participantUpdateRole with no active session', async () => {
			liveKitService.isSessionActive.set(false);

			await service.participantUpdateRole(IDENTITY, MeetParticipantModerationAction.UPGRADE);

			expect(moderationService.changeParticipantRole).not.toHaveBeenCalled();
		});

		it('rejects meetingLeave with no active session (disconnect would be a no-op anyway)', async () => {
			liveKitService.isSessionActive.set(false);

			await service.meetingLeave();

			expect(liveKitService.disconnect).not.toHaveBeenCalled();
		});

		it('rejects broadcastStart with no active session', async () => {
			liveKitService.isSessionActive.set(false);

			await service.broadcastStart();

			expect(broadcastService.request).not.toHaveBeenCalled();
		});

		it('rejects broadcastStop with no active session', async () => {
			liveKitService.isSessionActive.set(false);

			await service.broadcastStop({ broadcastId: BROADCAST_ID });

			expect(broadcastService.request).not.toHaveBeenCalled();
		});

		it('runs meetingEnd while the session is active (covers reconnecting)', async () => {
			await service.meetingEnd();

			expect(moderationService.endMeeting).toHaveBeenCalledOnceWith(ROOM_ID);
		});

		it('waits up to 5 seconds for the messages being saved before meetingLeave disconnects', async () => {
			let confirmed!: () => void;

			chatService.settle.and.returnValue(new Promise<void>((resolve) => (confirmed = resolve)));

			const left = service.meetingLeave();

			await Promise.resolve();

			expect(chatService.settle).toHaveBeenCalledOnceWith(5_000);
			expect(liveKitService.disconnect).not.toHaveBeenCalled();

			confirmed();
			await left;

			expect(liveKitService.disconnect).toHaveBeenCalledTimes(1);
		});

		it('waits up to 5 seconds for the messages being saved before meetingEnd ends the meeting', async () => {
			let confirmed!: () => void;

			chatService.settle.and.returnValue(new Promise<void>((resolve) => (confirmed = resolve)));

			const ended = service.meetingEnd();

			await Promise.resolve();

			expect(chatService.settle).toHaveBeenCalledOnceWith(5_000);
			expect(moderationService.endMeeting).not.toHaveBeenCalled();

			confirmed();
			await ended;

			expect(moderationService.endMeeting).toHaveBeenCalledOnceWith(ROOM_ID);
		});

		it('runs mediaToggleScreenShare while the session is active', async () => {
			await service.mediaToggleScreenShare(true);

			expect(screenShare.setEnabled).toHaveBeenCalledOnceWith(true);
		});

		it('re-evaluates the phase on every command, not just the first', async () => {
			await service.meetingLeave();
			expect(liveKitService.disconnect).toHaveBeenCalledTimes(1);

			// Session ended after the first command: the next one must be rejected.
			liveKitService.isSessionActive.set(false);
			await service.meetingEnd();
			expect(moderationService.endMeeting).not.toHaveBeenCalled();
		});

		// There is no public event telling the host a command did nothing, so this warning is
		// currently the only diagnostic available for a rejected command.
		it('logs a warning when a command is rejected for the meeting phase', async () => {
			liveKitService.isSessionActive.set(false);

			await service.meetingEnd();

			expect(logger.warn).toHaveBeenCalledWith('meetingEnd rejected: not available in the current meeting phase');
		});
	});

	describe('permission gating', () => {
		it('rejects meetingEnd without the meetingEnd permission', async () => {
			hasPermission.and.returnValue(false);

			const result = await service.meetingEnd();

			expect(hasPermission).toHaveBeenCalledWith('meetingEnd');
			expect(moderationService.endMeeting).not.toHaveBeenCalled();
			expect(result).toEqual(failedWith(PERMISSION_DENIED));
		});

		it('rejects participantKick without the participantKick permission', async () => {
			hasPermission.and.returnValue(false);

			await service.participantKick(IDENTITY);

			expect(hasPermission).toHaveBeenCalledWith('participantKick');
			expect(moderationService.kickParticipant).not.toHaveBeenCalled();
		});

		it('rejects participantMute without the participantMute permission', async () => {
			hasPermission.and.returnValue(false);

			await service.participantMute(IDENTITY, { audioActive: false });

			expect(hasPermission).toHaveBeenCalledWith('participantMute');
			expect(moderationService.muteParticipant).not.toHaveBeenCalled();
		});

		it('gates participantMuteAll on the same participantMute permission', async () => {
			await service.participantMuteAll({ videoActive: false });

			expect(hasPermission).toHaveBeenCalledWith('participantMute');
			expect(moderationService.muteAllParticipants).toHaveBeenCalledOnceWith(ROOM_ID, { videoActive: false });
		});

		it('rejects participantUpdateRole without the participantPromote permission', async () => {
			hasPermission.and.returnValue(false);

			await service.participantUpdateRole(IDENTITY, MeetParticipantModerationAction.UPGRADE);

			expect(hasPermission).toHaveBeenCalledWith('participantPromote');
			expect(moderationService.changeParticipantRole).not.toHaveBeenCalled();
		});

		// Raising and lowering one's own hand is never gated: the room toggle is the server's to enforce.
		it('raises the own hand without checking any permission', async () => {
			hasPermission.and.returnValue(false);

			await service.participantRaiseHand();

			expect(hasPermission).not.toHaveBeenCalled();
			expect(handService.raise).toHaveBeenCalledTimes(1);
		});

		it('lowers the own hand without checking any permission, naming nobody or oneself', async () => {
			hasPermission.and.returnValue(false);

			await service.participantLowerHand();
			await service.participantLowerHand(IDENTITY);

			expect(hasPermission).not.toHaveBeenCalled();
			expect(handService.lower).toHaveBeenCalledTimes(2);
			expect(handService.lower).toHaveBeenCalledWith(IDENTITY);
		});

		it('gates lowering another participant hand on participantLowerHand', async () => {
			await service.participantLowerHand('participant-2');

			expect(hasPermission).toHaveBeenCalledWith('participantLowerHand');
			expect(handService.lower).toHaveBeenCalledOnceWith('participant-2');
		});

		it('rejects lowering another participant hand without participantLowerHand', async () => {
			hasPermission.and.returnValue(false);

			await service.participantLowerHand('participant-2');

			expect(handService.lower).not.toHaveBeenCalled();
		});

		it('gates participantLowerAllHands on participantLowerHand', async () => {
			await service.participantLowerAllHands();

			expect(hasPermission).toHaveBeenCalledWith('participantLowerHand');
			expect(handService.lowerAll).toHaveBeenCalledTimes(1);
		});

		it('rejects a hand command before the meeting is connected', async () => {
			liveKitService.isSessionActive.set(false);

			await service.participantRaiseHand();

			expect(handService.raise).not.toHaveBeenCalled();
		});

		it('sends a reaction, gated on participantSendReaction', async () => {
			await service.participantSendReaction(MeetReaction.THUMBS_UP);

			expect(hasPermission).toHaveBeenCalledWith('participantSendReaction');
			expect(reactionsService.send).toHaveBeenCalledOnceWith(MeetReaction.THUMBS_UP);
		});

		it('rejects a reaction without participantSendReaction', async () => {
			hasPermission.and.returnValue(false);

			await service.participantSendReaction(MeetReaction.THUMBS_UP);

			expect(reactionsService.send).not.toHaveBeenCalled();
		});

		describe('chatSendMessage', () => {
			it('sends the trimmed text through the chat, gated on chatWrite', async () => {
				await service.chatSendMessage({ text: '  hello  ' });

				expect(hasPermission).toHaveBeenCalledWith('chatWrite');
				expect(chatService.sendMessage).toHaveBeenCalledOnceWith('hello', undefined, [], 'all');
			});

			it('sends a text of exactly 500 characters', async () => {
				await service.chatSendMessage({ text: 'a'.repeat(500) });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith('a'.repeat(500), undefined, [], 'all');
			});

			it('rejects it without chatWrite', async () => {
				hasPermission.and.returnValue(false);

				const result = await service.chatSendMessage({ text: 'hello' });

				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(result).toEqual(failedWith(PERMISSION_DENIED));
			});

			it('resolves with the sent message, in the shape of the chatMessageReceived payload', async () => {
				const result = await service.chatSendMessage({ text: 'hello' });

				expect(result).toEqual({
					success: true,
					data: {
						messageId: 'sent-1',
						roomId: ROOM_ID,
						meetingId: 'meeting-1',
						channel: 'all',
						sendDate: 5000,
						meetingStartDate: 1000,
						text: 'hello',
						participant: {
							participantIdentity: 'alice',
							participantName: 'Alice',
							type: jasmine.any(String)
						}
					} as unknown as MeetChatMessage
				});
			});

			it('resolves with the reply and the mentions the message was sent with', async () => {
				const replyTo = { messageId: 'm2', participantIdentity: 'bob' };
				const mentions = [{ type: 'meeting' as const }];
				chatService.sendMessage.and.resolveTo({ ...sentMessage, replyTo, mentions });

				const result = await service.chatSendMessage({ text: 'hello @meeting', replyTo });

				expect(result.success && result.data).toEqual(jasmine.objectContaining({ replyTo, mentions }));
			});

			it('rejects it with no active session', async () => {
				liveKitService.isSessionActive.set(false);

				const result = await service.chatSendMessage({ text: 'hello' });

				expect(result).toEqual(failedWith(NOT_AVAILABLE));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledWith(
					'chatSendMessage rejected: not available in the current meeting phase'
				);
			});

			it('rejects a text over 500 characters with a warning', async () => {
				const result = await service.chatSendMessage({ text: 'a'.repeat(501) });

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});

			['', '   ', undefined, 42].forEach((text) => {
				it(`rejects a blank or missing text (${JSON.stringify(text)}) with a warning`, async () => {
					const result = await service.chatSendMessage({ text } as unknown as { text: string });

					expect(result).toEqual(failedWith(INVALID_PARAMETERS));
					expect(chatService.sendMessage).not.toHaveBeenCalled();
					expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
				});
			});

			it('rejects it with a warning as not available when the chat is disabled', async () => {
				chatService.canSend.set(false);

				const result = await service.chatSendMessage({ text: 'hello' });

				expect(result).toEqual(failedWith(NOT_AVAILABLE));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});

			it('rejects it with a warning as permission denied when the participant lacks chatRead', async () => {
				hasPermission.and.callFake((permission: string) => permission !== 'chatRead');
				chatService.canSend.set(false);

				const result = await service.chatSendMessage({ text: 'hello' });

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});
		});

		describe('chatSendMessage with files', () => {
			const plan = new File(['plan'], 'plan.pdf', { type: 'application/pdf' });
			const planFile = { fileId: 'f1', name: 'plan.pdf', mimeType: 'application/pdf', sizeBytes: 4 };

			const expectNothingSent = (result: unknown, code: EmbeddedCommandErrorCode) => {
				expect(result).toEqual(failedWith(code));
				expect(chatService.sendFiles).not.toHaveBeenCalled();
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			};

			it('sends the text and the files in one message and resolves with it, files included', async () => {
				chatService.sendFiles.and.resolveTo({ ...sentMessage, files: [planFile] });

				const result = await service.chatSendMessage({ text: ' the plan ', files: [plan] });

				expect(hasPermission).toHaveBeenCalledWith('fileShare');
				expect(chatService.sendFiles).toHaveBeenCalledOnceWith('all', 'the plan', [plan], undefined, []);
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(result.success && result.data).toEqual(jasmine.objectContaining({ files: [planFile] }));
			});

			it('sends only files, with an empty text', async () => {
				await service.chatSendMessage({ files: [plan] });

				expect(chatService.sendFiles).toHaveBeenCalledOnceWith('all', '', [plan], undefined, []);
			});

			it('sends a reply with files', async () => {
				await service.chatSendMessage({ files: [plan], replyTo: { messageId: 'm2' } });

				expect(chatService.sendFiles).toHaveBeenCalledOnceWith(
					'all',
					'',
					[plan],
					{ messageId: 'm2', participantIdentity: 'bob' },
					[]
				);
			});

			it('sends to the chat of the moderators', async () => {
				isModerator = true;

				await service.chatSendMessage({ files: [plan], channel: 'moderators' });

				expect(chatService.sendFiles).toHaveBeenCalledOnceWith('moderators', '', [plan], undefined, []);
			});

			it('sends the files of ten and no more', async () => {
				const ten = Array.from({ length: 10 }, (_, i) => new File(['x'], `f${i}.pdf`));

				await service.chatSendMessage({ files: ten });

				expect(chatService.sendFiles).toHaveBeenCalledTimes(1);

				logger.warn.calls.reset();
				chatService.sendFiles.calls.reset();
				expectNothingSent(await service.chatSendMessage({ files: [...ten, plan] }), INVALID_PARAMETERS);
			});

			it('rejects an entry that is not a File, before anything uploads', async () => {
				expectNothingSent(
					await service.chatSendMessage({ files: ['plan.pdf'] } as unknown as { files: File[] }),
					INVALID_PARAMETERS
				);
				expect(chatService.refusalOfFiles).not.toHaveBeenCalled();
			});

			it('rejects a list with a gap, before anything uploads', async () => {
				const gap = [plan];

				gap[2] = plan;

				expectNothingSent(await service.chatSendMessage({ files: gap }), INVALID_PARAMETERS);
				expect(chatService.refusalOfFiles).not.toHaveBeenCalled();
			});

			it('rejects files that are not a list', async () => {
				expectNothingSent(
					await service.chatSendMessage({ text: 'hello', files: plan } as unknown as { files: File[] }),
					INVALID_PARAMETERS
				);
			});

			it('rejects a file the limits refuse, before anything uploads', async () => {
				chatService.refusalOfFiles.and.resolveTo({ kind: 'too-large', sizeBytes: 180, limitBytes: 50 });

				expectNothingSent(
					await service.chatSendMessage({ text: 'both', files: [plan, new File(['x'], 'demo.mov')] }),
					INVALID_PARAMETERS
				);
				expect(chatService.refusalOfFiles).toHaveBeenCalledOnceWith([plan, jasmine.any(File)]);
			});

			it('rejects it as failed, before anything uploads, when the limits cannot be read', async () => {
				chatService.refusalOfFiles.and.rejectWith(new Error('offline'));

				expectNothingSent(await service.chatSendMessage({ files: [plan] }), FAILED);
			});

			it('rejects it as permission denied without fileShare', async () => {
				hasPermission.and.callFake((permission: string) => permission !== 'fileShare');

				expectNothingSent(await service.chatSendMessage({ text: 'here', files: [plan] }), PERMISSION_DENIED);
			});

			it('rejects it as not available when the room shares no files', async () => {
				sharesFiles = false;

				expectNothingSent(await service.chatSendMessage({ files: [plan] }), NOT_AVAILABLE);
			});

			it('still sends a text without files in a room that shares none', async () => {
				sharesFiles = false;

				const result = await service.chatSendMessage({ text: 'hello', files: [] });

				expect(result.success).toBeTrue();
				expect(chatService.sendMessage).toHaveBeenCalledTimes(1);
			});

			it('rejects a blank text with an empty list of files', async () => {
				expectNothingSent(await service.chatSendMessage({ text: '  ', files: [] }), INVALID_PARAMETERS);
			});

			[
				[
					'a file the server finds does not match its type',
					new HttpErrorResponse({ status: 415 }),
					INVALID_PARAMETERS
				],
				['a file the server finds too large', new HttpErrorResponse({ status: 413 }), INVALID_PARAMETERS],
				[
					'a program renamed to report.pdf in an encrypted meeting',
					new FileRefusedError({ kind: 'content' }),
					INVALID_PARAMETERS
				],
				[
					'a participant without fileShare for the server',
					new HttpErrorResponse({ status: 403 }),
					PERMISSION_DENIED
				],
				['more than 10 unsent files', new HttpErrorResponse({ status: 409 }), FAILED],
				['a storage that does not answer', new HttpErrorResponse({ status: 503 }), FAILED],
				['a lost connection', new HttpErrorResponse({ status: 0 }), FAILED],
				['a send that fails', new Error('The message cannot be sent any more'), FAILED]
			].forEach(([when, error, code]) => {
				it(`rejects it as ${code} with a warning, sending nothing, on ${when}`, async () => {
					chatService.sendFiles.and.rejectWith(error);

					const result = await service.chatSendMessage({ files: [plan] });

					expect(result).toEqual(failedWith(code as EmbeddedCommandErrorCode));
					expect(logger.warn).toHaveBeenCalledOnceWith(
						jasmine.stringContaining('chatSendMessage() could not send its files')
					);
				});
			});
		});

		describe('chatSendMessage to the moderators chat', () => {
			const ana = { identity: 'ana', name: 'Ana López', moderator: true };
			const lucia = { identity: 'lucia', name: 'Lucía Gil' };

			beforeEach(() => {
				isModerator = true;
				remoteParticipants.set([
					{ ...ana, canReadChat: true },
					{ ...lucia, canReadChat: true }
				]);
			});

			it('sends the message to the chat the channel names', async () => {
				await service.chatSendMessage({ text: 'hello', channel: 'moderators' });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith('hello', undefined, [], 'moderators');
			});

			it('sends to the chat with everyone when it names no channel', async () => {
				await service.chatSendMessage({ text: 'hello' });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith('hello', undefined, [], 'all');
			});

			it('resolves with the sent message and the chat it went to', async () => {
				chatService.sendMessage.and.resolveTo({ ...sentMessage, channel: 'moderators' });

				const result = await service.chatSendMessage({ text: 'hello', channel: 'moderators' });

				expect(result.success && result.data).toEqual(jasmine.objectContaining({ channel: 'moderators' }));
			});

			it('rejects a channel that is neither chat', async () => {
				const result = await service.chatSendMessage({ text: 'hello', channel: 'private' } as never);

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});

			it('rejects it as permission denied from a participant who is not a moderator', async () => {
				isModerator = false;

				const result = await service.chatSendMessage({ text: 'hello', channel: 'moderators' });

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
			});

			it('mentions only the moderators with an @identity, and leaves any other as text', async () => {
				await service.chatSendMessage({ text: '@ana and @lucia', channel: 'moderators' });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith(
					'@Ana López and @lucia',
					undefined,
					[{ type: 'participant', participantIdentity: 'ana', participantName: 'Ana López' }],
					'moderators'
				);
			});

			it('mentions the same participants in the chat with everyone, speakers included', async () => {
				await service.chatSendMessage({ text: '@ana and @lucia' });

				expect(chatService.sendMessage.calls.mostRecent().args[2]).toEqual([
					{ type: 'participant', participantIdentity: 'ana', participantName: 'Ana López' },
					{ type: 'participant', participantIdentity: 'lucia', participantName: 'Lucía Gil' }
				]);
			});

			it('replies to a message of the moderators chat, in it', async () => {
				await service.chatSendMessage({ text: 'yes', channel: 'moderators', replyTo: { messageId: 'mod1' } });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith(
					'yes',
					{ messageId: 'mod1', participantIdentity: 'bob' },
					[],
					'moderators'
				);
			});

			it('rejects a reply to a message of the other chat, whichever way', async () => {
				const toEveryone = await service.chatSendMessage({
					text: 'yes',
					channel: 'moderators',
					replyTo: { messageId: 'm1' }
				});
				const toModerators = await service.chatSendMessage({ text: 'yes', replyTo: { messageId: 'mod1' } });

				expect(toEveryone).toEqual(failedWith(INVALID_PARAMETERS));
				expect(toModerators).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
			});

			it('finds no message of the moderators chat for a participant who does not read it', async () => {
				isModerator = false;

				const result = await service.chatSendMessage({ text: 'yes', replyTo: { messageId: 'mod1' } });

				expect(result).toEqual(failedWith(NOT_FOUND));
			});

			it('reacts to a message of the moderators chat', async () => {
				await service.chatReactToMessage({ messageId: 'mod1', reaction: MeetReaction.THUMBS_UP });

				expect(chatService.react).toHaveBeenCalledOnceWith(
					moderatorsMessages()[0],
					MeetReaction.THUMBS_UP,
					false
				);
			});

			it('edits and deletes a message of the moderators chat the participant may', async () => {
				await service.chatEditMessage({ messageId: 'mod2', text: 'see you at 6' });
				await service.chatDeleteMessage({ messageId: 'mod2' });

				expect(chatService.edit).toHaveBeenCalledOnceWith(moderatorsMessages()[1], 'see you at 6', []);
				expect(chatService.delete).toHaveBeenCalledOnceWith(moderatorsMessages()[1]);
			});

			it('finds no message of the moderators chat to react to for a participant who does not read it', async () => {
				isModerator = false;

				const result = await service.chatReactToMessage({
					messageId: 'mod1',
					reaction: MeetReaction.THUMBS_UP
				});

				expect(result).toEqual(failedWith(NOT_FOUND));
			});
		});

		describe('chatSendMessage with mentions', () => {
			const ana = { identity: 'ana', name: 'Ana López' };
			const anaMention = { type: 'participant', participantIdentity: 'ana', participantName: 'Ana López' };
			const manyReaders = (count: number) =>
				Array.from({ length: count }, (_, i) => ({ identity: `u${i}`, name: `User ${i}` }));

			beforeEach(() => setReaders([ana]));

			it('writes the identity of a reader as their name and mentions them', async () => {
				await service.chatSendMessage({ text: '@ana, can you see it?' });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith(
					'@Ana López, can you see it?',
					undefined,
					[anaMention],
					'all'
				);
			});

			it('mentions the whole meeting with @meeting, as written', async () => {
				await service.chatSendMessage({ text: '@meeting we start in 5 minutes' });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith(
					'@meeting we start in 5 minutes',
					undefined,
					[{ type: 'meeting' }],
					'all'
				);
			});

			it('mentions a participant named twice once', async () => {
				await service.chatSendMessage({ text: '@ana and again @ana' });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith(
					'@Ana López and again @Ana López',
					undefined,
					[anaMention],
					'all'
				);
			});

			['@dave look', '@alice look', 'hi @ there, @Ana'].forEach((text) => {
				it(`leaves "${text}" as written and mentions nobody`, async () => {
					const result = await service.chatSendMessage({ text });

					expect(result.success).toBeTrue();
					expect(chatService.sendMessage).toHaveBeenCalledOnceWith(text, undefined, [], 'all');
				});
			});

			it('leaves the identity of a participant without chatRead as written, mentioning nobody', async () => {
				remoteParticipants.update((participants) => [
					...participants,
					{ identity: 'pedro', name: 'Pedro', canReadChat: false }
				]);

				await service.chatSendMessage({ text: '@pedro look' });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith('@pedro look', undefined, [], 'all');
			});

			it('sends the mentions together with replyTo', async () => {
				await service.chatSendMessage({ text: '@ana yes', replyTo: { messageId: 'm1' } });

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith(
					'@Ana López yes',
					{ messageId: 'm1', participantIdentity: 'alice' },
					[anaMention],
					'all'
				);
			});

			it('ignores a mentions list still passed in the payload', async () => {
				await service.chatSendMessage({ text: 'hi', mentions: [{ type: 'meeting' }] } as Parameters<
					typeof service.chatSendMessage
				>[0]);

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith('hi', undefined, [], 'all');
			});

			it('accepts a text that mentions 50 participants', async () => {
				setReaders(manyReaders(50));

				await service.chatSendMessage({
					text: manyReaders(50)
						.map(({ identity }) => `@${identity}`)
						.join(' ')
				});

				expect(chatService.sendMessage).toHaveBeenCalledTimes(1);
			});

			it('rejects a text that mentions more than 50 participants, with a warning, and sends nothing', async () => {
				setReaders(manyReaders(51));

				const result = await service.chatSendMessage({
					text: manyReaders(51)
						.map(({ identity }) => `@${identity}`)
						.join(' ')
				});

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});

			it('rejects a text of 500 characters that is longer once its mentions are written as names', async () => {
				const result = await service.chatSendMessage({ text: `@ana ${'a'.repeat(495)}` });

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});
		});

		describe('chatSendMessage with replyTo', () => {
			const replyTo = (messageId: unknown) =>
				service.chatSendMessage({ text: 'yes, at ten', replyTo: { messageId } } as Parameters<
					typeof service.chatSendMessage
				>[0]);

			it('replies to the message the chat shows with that id, with its sender', async () => {
				await replyTo('m1');

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith(
					'yes, at ten',
					{
						messageId: 'm1',
						participantIdentity: 'alice'
					},
					[],
					'all'
				);
			});

			it('ignores the participantIdentity a host still passes, replying to the message of that id', async () => {
				await service.chatSendMessage({
					text: 'yes',
					replyTo: { messageId: 'm1', participantIdentity: 'bob' }
				} as Parameters<typeof service.chatSendMessage>[0]);

				expect(chatService.sendMessage).toHaveBeenCalledOnceWith(
					'yes',
					{ messageId: 'm1', participantIdentity: 'alice' },
					[],
					'all'
				);
			});

			it('fails, never succeeding without the message, when the sent message cannot be described', async () => {
				room.set(undefined);

				const result = await service.chatSendMessage({ text: 'hello' });

				expect(result).toEqual(failedWith(FAILED));
			});

			it('rejects a message the chat does not show, with a warning', async () => {
				const result = await replyTo('unknown');

				expect(result).toEqual(failedWith(NOT_FOUND));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});

			it('rejects a system message, with a warning', async () => {
				const result = await replyTo('s1');

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});

			it('rejects a deleted message, with a warning', async () => {
				deletedIds.add('m1');

				const result = await replyTo('m1');

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
			});

			it('rejects a replyTo that is null, with a warning, without throwing', async () => {
				const result = await service.chatSendMessage({ text: 'yes', replyTo: null } as never);

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.sendMessage).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
				expect(logger.error).not.toHaveBeenCalled();
			});

			[undefined, null, 42, ''].forEach((messageId) => {
				it(`rejects a replyTo whose messageId is ${JSON.stringify(messageId)}, with a warning`, async () => {
					const result = await replyTo(messageId);

					expect(result).toEqual(failedWith(INVALID_PARAMETERS));
					expect(chatService.sendMessage).not.toHaveBeenCalled();
					expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatSendMessage() called'));
				});
			});
		});

		describe('chatReactToMessage', () => {
			const reactTo = (messageId: string, reaction: MeetReaction, remove?: boolean) =>
				service.chatReactToMessage({ messageId, reaction, remove });

			it('reacts to the message the chat shows with that id, gated on chatWrite', async () => {
				const result = await reactTo('m1', MeetReaction.THUMBS_UP);

				expect(result).toEqual(succeeded);
				expect(hasPermission).toHaveBeenCalledWith('chatWrite');
				expect(chatService.react).toHaveBeenCalledOnceWith(shownMessages()[0], MeetReaction.THUMBS_UP, false);
			});

			it('removes the reaction with remove true', async () => {
				await reactTo('m2', MeetReaction.RED_HEART, true);

				expect(chatService.react).toHaveBeenCalledOnceWith(shownMessages()[1], MeetReaction.RED_HEART, true);
			});

			it('rejects it without chatWrite', async () => {
				hasPermission.and.returnValue(false);

				const result = await reactTo('m1', MeetReaction.THUMBS_UP);

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.react).not.toHaveBeenCalled();
			});

			it('ignores the participantIdentity a host still passes, reacting to the message of that id', async () => {
				await service.chatReactToMessage({
					messageId: 'm1',
					participantIdentity: 'bob',
					reaction: MeetReaction.THUMBS_UP
				} as Parameters<typeof service.chatReactToMessage>[0]);

				expect(chatService.react).toHaveBeenCalledOnceWith(shownMessages()[0], MeetReaction.THUMBS_UP, false);
			});

			it('rejects it with no active session', async () => {
				liveKitService.isSessionActive.set(false);

				const result = await reactTo('m1', MeetReaction.THUMBS_UP);

				expect(result).toEqual(failedWith(NOT_AVAILABLE));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledWith(
					'chatReactToMessage rejected: not available in the current meeting phase'
				);
			});

			it('rejects a message the chat does not show, with a warning', async () => {
				const result = await reactTo('unknown', MeetReaction.THUMBS_UP);

				expect(result).toEqual(failedWith(NOT_FOUND));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatReactToMessage() called'));
			});

			[undefined, null].forEach((options) => {
				it(`rejects a call with ${options} as options, with a warning, without throwing`, async () => {
					const result = await service.chatReactToMessage(options as never);

					expect(result).toEqual(failedWith(INVALID_PARAMETERS));
					expect(chatService.react).not.toHaveBeenCalled();
					expect(logger.warn).toHaveBeenCalledOnceWith(
						jasmine.stringContaining('chatReactToMessage() called')
					);
				});
			});

			it('rejects a call without a message id even when a shown message has none', async () => {
				shownMessages.set([{ identity: 'alice' }]);

				const result = await service.chatReactToMessage({ reaction: MeetReaction.THUMBS_UP } as never);

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatReactToMessage() called'));
			});

			it('rejects a call without a message id, with a warning', async () => {
				const result = await service.chatReactToMessage({ reaction: MeetReaction.THUMBS_UP } as never);

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatReactToMessage() called'));
			});

			it('rejects a system message, with a warning', async () => {
				const result = await reactTo('s1', MeetReaction.THUMBS_UP);

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatReactToMessage() called'));
			});

			it('rejects a deleted message, with a warning', async () => {
				deletedIds.add('m1');

				const result = await reactTo('m1', MeetReaction.THUMBS_UP);

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatReactToMessage() called'));
			});

			it('rejects a value that is not a reaction, with a warning', async () => {
				const result = await reactTo('m1', '👍' as MeetReaction);

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatReactToMessage() called'));
			});

			it('rejects it with a warning as not available when the chat is disabled', async () => {
				chatService.canSend.set(false);

				const result = await reactTo('m1', MeetReaction.THUMBS_UP);

				expect(result).toEqual(failedWith(NOT_AVAILABLE));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatReactToMessage() called'));
			});

			it('rejects it with a warning as permission denied when the participant lacks chatRead', async () => {
				hasPermission.and.callFake((permission: string) => permission !== 'chatRead');
				chatService.canSend.set(false);

				const result = await reactTo('m1', MeetReaction.THUMBS_UP);

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.react).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatReactToMessage() called'));
			});
		});

		describe('chatDeleteMessage', () => {
			const remove = (messageId: string) => service.chatDeleteMessage({ messageId });

			it('deletes the message the chat shows with that id, gated on chatWrite', async () => {
				const result = await remove('m1');

				expect(result).toEqual(succeeded);
				expect(hasPermission).toHaveBeenCalledWith('chatWrite');
				expect(chatService.delete).toHaveBeenCalledOnceWith(shownMessages()[0]);
			});

			it('rejects it without chatWrite', async () => {
				hasPermission.and.returnValue(false);

				const result = await remove('m1');

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.delete).not.toHaveBeenCalled();
			});

			it('ignores the participantIdentity a host still passes, deleting the message of that id', async () => {
				await service.chatDeleteMessage({ messageId: 'm1', participantIdentity: 'bob' } as Parameters<
					typeof service.chatDeleteMessage
				>[0]);

				expect(chatService.delete).toHaveBeenCalledOnceWith(shownMessages()[0]);
			});

			it('rejects it with no active session', async () => {
				liveKitService.isSessionActive.set(false);

				const result = await remove('m1');

				expect(result).toEqual(failedWith(NOT_AVAILABLE));
				expect(chatService.delete).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledWith(
					'chatDeleteMessage rejected: not available in the current meeting phase'
				);
			});

			it("rejects a message the participant cannot delete, such as another participant's without chatAdmin, with a warning", async () => {
				chatService.canDelete = ({ identity }) => identity === 'alice';

				const result = await remove('m2');

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.delete).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatDeleteMessage() called'));
			});

			it("deletes another participant's message when the participant can", async () => {
				await remove('m2');

				expect(chatService.delete).toHaveBeenCalledOnceWith(shownMessages()[1]);
			});

			it('rejects a message the chat does not show and a system message, with a warning', async () => {
				const unknown = await remove('unknown');
				const system = await remove('s1');

				expect(unknown).toEqual(failedWith(NOT_FOUND));
				expect(system).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.delete).not.toHaveBeenCalled();
				expect(logger.warn.calls.allArgs()).toEqual([
					[jasmine.stringContaining('chatDeleteMessage() called')],
					[jasmine.stringContaining('chatDeleteMessage() called')]
				]);
			});

			it('does nothing, and says nothing, for a message that is deleted already', async () => {
				deletedIds.add('m1');

				const result = await remove('m1');

				expect(result).toEqual(succeeded);
				expect(chatService.delete).not.toHaveBeenCalled();
				expect(logger.warn).not.toHaveBeenCalled();
			});

			[undefined, null].forEach((options) => {
				it(`rejects a call with ${options} as options, with a warning, without throwing`, async () => {
					const result = await service.chatDeleteMessage(options as never);

					expect(result).toEqual(failedWith(INVALID_PARAMETERS));
					expect(chatService.delete).not.toHaveBeenCalled();
					expect(logger.warn).toHaveBeenCalledOnceWith(
						jasmine.stringContaining('chatDeleteMessage() called')
					);
				});
			});

			it('rejects it with a warning as not available when the chat is disabled', async () => {
				chatService.canSend.set(false);

				const result = await remove('m1');

				expect(result).toEqual(failedWith(NOT_AVAILABLE));
				expect(chatService.delete).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatDeleteMessage() called'));
			});

			it('rejects it with a warning as permission denied when the participant lacks chatRead', async () => {
				hasPermission.and.callFake((permission: string) => permission !== 'chatRead');
				chatService.canSend.set(false);

				const result = await remove('m1');

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.delete).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatDeleteMessage() called'));
			});
		});

		describe('chatEditMessage', () => {
			const editTo = (messageId: string, text: string) => service.chatEditMessage({ messageId, text });

			it('edits the own message the chat shows with that id, gated on chatWrite', async () => {
				const result = await editTo('m1', 'see you at 6');

				expect(result).toEqual(succeeded);
				expect(hasPermission).toHaveBeenCalledWith('chatWrite');
				expect(chatService.edit).toHaveBeenCalledOnceWith(shownMessages()[0], 'see you at 6', []);
			});

			it('trims the text and collapses its spaces, as the input does', async () => {
				await editTo('m1', '  see  you   at 6  ');

				expect(chatService.edit).toHaveBeenCalledOnceWith(shownMessages()[0], 'see you at 6', []);
			});

			it('accepts a text of exactly 500 characters', async () => {
				await editTo('m1', 'a'.repeat(500));

				expect(chatService.edit).toHaveBeenCalledOnceWith(shownMessages()[0], 'a'.repeat(500), []);
			});

			it('rejects it without chatWrite', async () => {
				hasPermission.and.returnValue(false);

				const result = await editTo('m1', 'see you at 6');

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.edit).not.toHaveBeenCalled();
			});

			it('rejects it with no active session', async () => {
				liveKitService.isSessionActive.set(false);

				const result = await editTo('m1', 'see you at 6');

				expect(result).toEqual(failedWith(NOT_AVAILABLE));
				expect(chatService.edit).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledWith(
					'chatEditMessage rejected: not available in the current meeting phase'
				);
			});

			it("rejects another participant's message, with a warning", async () => {
				const result = await editTo('m2', 'see you at 6');

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.edit).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
			});

			it('rejects a deleted message, with a warning', async () => {
				deletedIds.add('m1');

				const result = await editTo('m1', 'see you at 6');

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.edit).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
			});

			it('rejects a message the chat does not show and a system message, with a warning', async () => {
				const unknown = await editTo('unknown', 'see you at 6');
				const system = await editTo('s1', 'see you at 6');

				expect(unknown).toEqual(failedWith(NOT_FOUND));
				expect(system).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.edit).not.toHaveBeenCalled();
				expect(logger.warn.calls.allArgs()).toEqual([
					[jasmine.stringContaining('chatEditMessage() called')],
					[jasmine.stringContaining('chatEditMessage() called')]
				]);
			});

			it('rejects a text over 500 characters with a warning', async () => {
				const result = await editTo('m1', 'a'.repeat(501));

				expect(result).toEqual(failedWith(INVALID_PARAMETERS));
				expect(chatService.edit).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
			});

			['', '   ', undefined, 42].forEach((text) => {
				it(`rejects a blank or missing text (${JSON.stringify(text)}) with a warning`, async () => {
					const result = await service.chatEditMessage({ messageId: 'm1', text } as unknown as {
						messageId: string;
						text: string;
					});

					expect(result).toEqual(failedWith(INVALID_PARAMETERS));
					expect(chatService.edit).not.toHaveBeenCalled();
					expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
				});
			});

			[undefined, null].forEach((options) => {
				it(`rejects a call with ${options} as options, with a warning, without throwing`, async () => {
					const result = await service.chatEditMessage(options as never);

					expect(result).toEqual(failedWith(INVALID_PARAMETERS));
					expect(chatService.edit).not.toHaveBeenCalled();
					expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
				});
			});

			describe('with mentions', () => {
				const luis: MeetChatMessageMention = {
					type: 'participant',
					participantIdentity: 'luis',
					participantName: 'Luis Pérez'
				};
				const sara: MeetChatMessageMention = {
					type: 'participant',
					participantIdentity: 'sara',
					participantName: 'Sara Díaz'
				};

				beforeEach(() => {
					setReaders([{ identity: 'sara', name: 'Sara Díaz' }]);
					shownMessages.update((shown) =>
						shown.map((message) =>
							message.messageId === 'm1' ? { ...message, mentions: [luis] } : message
						)
					);
				});

				it('replaces the mentions with the identities the new text names', async () => {
					await editTo('m1', '@sara can you check?');

					expect(chatService.edit).toHaveBeenCalledOnceWith(shownMessages()[0], '@Sara Díaz can you check?', [
						sara
					]);
				});

				it('keeps the earlier mentions whose name the text still holds, and adds the new ones', async () => {
					await editTo('m1', '@Luis Pérez and @sara, check it today?');

					expect(chatService.edit).toHaveBeenCalledOnceWith(
						shownMessages()[0],
						'@Luis Pérez and @Sara Díaz, check it today?',
						[luis, sara]
					);
				});

				it('keeps them when the text names nobody else', async () => {
					await editTo('m1', '@Luis Pérez can you check it today?');

					expect(chatService.edit.calls.mostRecent().args[2]).toEqual([luis]);
				});

				it('mentions the whole meeting with @meeting', async () => {
					await editTo('m1', '@meeting see you at 6');

					expect(chatService.edit.calls.mostRecent().args[2]).toEqual([{ type: 'meeting' }]);
				});

				it('ignores a mentions list still passed in the payload', async () => {
					await service.chatEditMessage({
						messageId: 'm1',
						text: 'hi',
						mentions: [{ type: 'meeting' }]
					} as Parameters<typeof service.chatEditMessage>[0]);

					expect(chatService.edit.calls.mostRecent().args[2]).toEqual([]);
				});

				it('rejects a text of 500 characters that is longer once its mentions are written as names', async () => {
					setReaders([{ identity: 'ana', name: 'Ana López' }]);

					const result = await editTo('m1', `@ana ${'a'.repeat(495)}`);

					expect(result).toEqual(failedWith(INVALID_PARAMETERS));
					expect(chatService.edit).not.toHaveBeenCalled();
					expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
				});

				it('rejects a text that mentions more than 50 participants', async () => {
					const readers = Array.from({ length: 51 }, (_, i) => ({ identity: `u${i}`, name: `User ${i}` }));
					setReaders(readers);

					const result = await editTo('m1', readers.map(({ identity }) => `@${identity}`).join(' '));

					expect(result).toEqual(failedWith(INVALID_PARAMETERS));
					expect(chatService.edit).not.toHaveBeenCalled();
					expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
				});
			});

			it('rejects it with a warning as not available when the chat is disabled', async () => {
				chatService.canSend.set(false);

				const result = await editTo('m1', 'see you at 6');

				expect(result).toEqual(failedWith(NOT_AVAILABLE));
				expect(chatService.edit).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
			});

			it('rejects it with a warning as permission denied when the participant lacks chatRead', async () => {
				hasPermission.and.callFake((permission: string) => permission !== 'chatRead');
				chatService.canSend.set(false);

				const result = await editTo('m1', 'see you at 6');

				expect(result).toEqual(failedWith(PERMISSION_DENIED));
				expect(chatService.edit).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('chatEditMessage() called'));
			});
		});

		it('rejects a reaction outside the ones the meeting offers', async () => {
			const result = await service.participantSendReaction('🎉' as MeetReaction);

			expect(result).toEqual(failedWith(INVALID_PARAMETERS));
			expect(reactionsService.send).not.toHaveBeenCalled();
		});

		it('rejects mediaToggleAudio without the mediaPublishAudio permission', async () => {
			hasPermission.and.returnValue(false);

			await service.mediaToggleAudio(false);

			expect(hasPermission).toHaveBeenCalledWith('mediaPublishAudio');
			expect(localMedia.setMicrophoneEnabled).not.toHaveBeenCalled();
		});

		it('rejects mediaToggleVideo without the mediaPublishVideo permission', async () => {
			hasPermission.and.returnValue(false);

			await service.mediaToggleVideo(false);

			expect(hasPermission).toHaveBeenCalledWith('mediaPublishVideo');
			expect(localMedia.setCameraEnabled).not.toHaveBeenCalled();
		});

		it('rejects mediaToggleScreenShare without the mediaShareScreen permission', async () => {
			hasPermission.and.returnValue(false);

			await service.mediaToggleScreenShare(true);

			expect(hasPermission).toHaveBeenCalledWith('mediaShareScreen');
			expect(screenShare.setEnabled).not.toHaveBeenCalled();
		});

		it('rejects recordingStart without the recordingControl permission', async () => {
			hasPermission.and.returnValue(false);

			await service.recordingStart();

			expect(hasPermission).toHaveBeenCalledWith('recordingControl');
			expect(recordingService.startRecording).not.toHaveBeenCalled();
		});

		it('rejects recordingStop without the recordingControl permission', async () => {
			hasPermission.and.returnValue(false);

			await service.recordingStop();

			expect(hasPermission).toHaveBeenCalledWith('recordingControl');
			expect(recordingService.stopRecording).not.toHaveBeenCalled();
		});

		it('rejects broadcastStart without the broadcastControl permission', async () => {
			hasPermission.and.returnValue(false);

			await service.broadcastStart();

			expect(hasPermission).toHaveBeenCalledWith('broadcastControl');
			expect(broadcastService.request).not.toHaveBeenCalled();
		});

		it('gates broadcastStop and broadcastStopAll on the same broadcastControl permission', async () => {
			hasPermission.and.returnValue(false);

			await service.broadcastStop({ broadcastId: BROADCAST_ID });
			await service.broadcastStopAll();

			expect(hasPermission).toHaveBeenCalledWith('broadcastControl');
			expect(broadcastService.request).not.toHaveBeenCalled();
		});

		it('meetingLeave requires no permission: any participant may leave', async () => {
			hasPermission.and.returnValue(false);

			await service.meetingLeave();

			expect(hasPermission).not.toHaveBeenCalled();
			expect(liveKitService.disconnect).toHaveBeenCalledTimes(1);
		});

		// There is no public event telling the host a command did nothing, so this warning is
		// currently the only diagnostic available for a rejected command.
		it('logs a warning when a command is rejected for lack of permission', async () => {
			hasPermission.and.returnValue(false);

			await service.mediaToggleAudio(false);

			expect(logger.warn).toHaveBeenCalledWith(
				"mediaToggleAudio rejected: local participant lacks the 'mediaPublishAudio' permission"
			);
		});
	});

	describe('command actions', () => {
		it('broadcastStart starts the destinations asked for, or by default every room destination not streamed to yet', async () => {
			const options = {
				destinationIds: ['dest-b'],
				destinations: [{ name: 'Backup', url: 'rtmp://media.example.com/live/key' }]
			};

			await service.broadcastStart(options);
			await service.broadcastStart();

			expect(broadcastService.request.calls.allArgs()).toEqual([
				[{ action: 'start', roomId: ROOM_ID, ...options }],
				[{ action: 'start', roomId: ROOM_ID }]
			]);
		});

		it('broadcastStart is rejected when the room id is undefined', async () => {
			roomId.set(undefined);

			const result = await service.broadcastStart();

			expect(result).toEqual(failedWith(NOT_AVAILABLE));
			expect(broadcastService.request).not.toHaveBeenCalled();
		});

		it('broadcastStop is rejected without a broadcast id', async () => {
			const result = await service.broadcastStop({} as never);

			expect(result).toEqual(failedWith(INVALID_PARAMETERS));
			expect(broadcastService.request).not.toHaveBeenCalled();
		});

		it('broadcastStop stops the broadcast asked for, and broadcastStopAll every running one', async () => {
			await service.broadcastStop({ broadcastId: BROADCAST_ID });
			await service.broadcastStopAll();

			expect(broadcastService.request.calls.allArgs()).toEqual([
				[{ action: 'stop', roomId: ROOM_ID, broadcastId: BROADCAST_ID }],
				[{ action: 'stop', roomId: ROOM_ID }]
			]);
		});

		it('broadcastStopAll is rejected while no broadcast is running or starting', async () => {
			runningBroadcasts.set([]);

			expect(await service.broadcastStopAll()).toEqual(failedWith(NOT_FOUND));
			expect(broadcastService.request).not.toHaveBeenCalled();

			startPending.set(true);
			expect(await service.broadcastStopAll()).toEqual(succeeded);
			expect(broadcastService.request).toHaveBeenCalledOnceWith({ action: 'stop', roomId: ROOM_ID });
		});

		it('meetingEnd ends the current meeting by its room id', async () => {
			await service.meetingEnd();

			expect(moderationService.endMeeting).toHaveBeenCalledOnceWith(ROOM_ID);
		});

		it('meetingEnd is rejected when the room id is undefined', async () => {
			roomId.set(undefined);

			const result = await service.meetingEnd();

			expect(result).toEqual(failedWith(NOT_AVAILABLE));
			expect(moderationService.endMeeting).not.toHaveBeenCalled();
		});

		it('participantKick kicks the named participant from the current meeting', async () => {
			await service.participantKick(IDENTITY);

			expect(moderationService.kickParticipant).toHaveBeenCalledOnceWith(ROOM_ID, IDENTITY);
		});

		it('participantKick is rejected without a participant identity', async () => {
			const result = await service.participantKick('');

			expect(result).toEqual(failedWith(INVALID_PARAMETERS));
			expect(moderationService.kickParticipant).not.toHaveBeenCalled();
		});

		// A third rejection path, inside the action itself rather than run()'s own guards, logs the
		// same way — there is no rejection a host-side developer cannot at least see in the console.
		it('logs a warning when participantKick is rejected without a participant identity', async () => {
			await service.participantKick('');

			expect(logger.warn).toHaveBeenCalledWith('participantKick() called without a participant identity');
		});

		it('recordingStart starts a recording of the current meeting by its room id', async () => {
			await service.recordingStart();

			expect(recordingService.startRecording).toHaveBeenCalledOnceWith(ROOM_ID);
		});

		it('recordingStart is rejected when the room id is undefined', async () => {
			roomId.set(undefined);

			const result = await service.recordingStart();

			expect(result).toEqual(failedWith(NOT_AVAILABLE));
			expect(recordingService.startRecording).not.toHaveBeenCalled();
		});

		it('recordingStart hands the recording it created to the recording state', async () => {
			await service.recordingStart();

			expect(setRecordingStarting).toHaveBeenCalledOnceWith(STARTED_RECORDING_ID);
		});

		// The server reports the new recording some time after accepting it, so a host that stops right
		// away would otherwise find nothing to stop while the recording goes on.
		it('recordingStop sent right after recordingStart stops the recording that start created', async () => {
			recordingStatus.set({ status: RecordingState.STOPPED, elapsed: new Date(0) });
			let accept!: (info: MeetRecordingInfo) => void;
			recordingService.startRecording.and.returnValue(new Promise((resolve) => (accept = resolve)));

			const start = service.recordingStart();
			const stop = service.recordingStop();
			accept({ recordingId: STARTED_RECORDING_ID } as MeetRecordingInfo);
			await Promise.all([start, stop]);

			expect(recordingService.stopRecording).toHaveBeenCalledOnceWith(STARTED_RECORDING_ID);
		});

		it('recordingStop after a start that failed finds nothing to stop', async () => {
			recordingStatus.set({ status: RecordingState.STOPPED, elapsed: new Date(0) });
			recordingService.startRecording.and.rejectWith(new Error('recording disabled'));

			await service.recordingStart();
			const result = await service.recordingStop();

			expect(result).toEqual(failedWith(NOT_FOUND));
			expect(recordingService.stopRecording).not.toHaveBeenCalled();
		});

		it('recordingStop stops the recording in progress by its id', async () => {
			await service.recordingStop();

			expect(recordingService.stopRecording).toHaveBeenCalledOnceWith(RECORDING_ID);
		});

		it('recordingStop is rejected, with a warning, when no recording is in progress', async () => {
			recordingStatus.set({ status: RecordingState.STOPPED, elapsed: new Date(0) });

			const result = await service.recordingStop();

			expect(result).toEqual(failedWith(NOT_FOUND));
			expect(recordingService.stopRecording).not.toHaveBeenCalled();
			expect(logger.warn).toHaveBeenCalledWith('recordingStop() called but no recording is in progress');
		});

		it('participantUpdateRole applies the action to the named participant of the current meeting', async () => {
			await service.participantUpdateRole(IDENTITY, MeetParticipantModerationAction.DOWNGRADE);

			expect(moderationService.changeParticipantRole).toHaveBeenCalledOnceWith(
				ROOM_ID,
				IDENTITY,
				MeetParticipantModerationAction.DOWNGRADE
			);
		});

		it('participantUpdateRole is rejected without a participant identity', async () => {
			const result = await service.participantUpdateRole('', MeetParticipantModerationAction.UPGRADE);

			expect(result).toEqual(failedWith(INVALID_PARAMETERS));
			expect(moderationService.changeParticipantRole).not.toHaveBeenCalled();
		});

		it('mediaToggleAudio passes an explicit active flag through', async () => {
			await service.mediaToggleAudio(false);

			expect(localMedia.setMicrophoneEnabled).toHaveBeenCalledOnceWith(false);
		});

		it('mediaToggleAudio without a flag inverts the current microphone state', async () => {
			microphoneEnabled.set(false);

			await service.mediaToggleAudio();

			expect(localMedia.setMicrophoneEnabled).toHaveBeenCalledOnceWith(true);
		});

		// A6 (MEET-BRANCH-AUDIT-FINDINGS.md): the webcomponent's element methods are a JS API, not a
		// typed one: `el.mediaToggleAudio('false')` reaches this service with a truthy string, not a
		// boolean. It must be treated the same as "omitted" (toggle), not as `active`.
		it('mediaToggleAudio treats a non-boolean active value as omitted (toggle), not as truthy', async () => {
			microphoneEnabled.set(true);

			await (service.mediaToggleAudio as (active?: unknown) => Promise<unknown>)('false');

			expect(localMedia.setMicrophoneEnabled).toHaveBeenCalledOnceWith(false);
		});

		it('mediaToggleVideo without a flag inverts the current camera state', async () => {
			cameraEnabled.set(true);

			await service.mediaToggleVideo();

			expect(localMedia.setCameraEnabled).toHaveBeenCalledOnceWith(false);
		});

		it('mediaToggleScreenShare without a flag inverts the current screen share state', async () => {
			screenShareEnabled.set(false);

			await service.mediaToggleScreenShare();

			expect(screenShare.setEnabled).toHaveBeenCalledOnceWith(true);
		});
	});

	describe('waiting participant commands', () => {
		it('admits and rejects the participant named, or everyone waiting', async () => {
			await service.waitingParticipantAdmit({ participantIdentity: 'zoe' });
			await service.waitingParticipantAdmitAll();
			await service.waitingParticipantReject({ participantIdentity: 'ana' });
			await service.waitingParticipantRejectAll();

			expect(waitingAdmin.admit).toHaveBeenCalledOnceWith('zoe');
			expect(waitingAdmin.admitAll).toHaveBeenCalledTimes(1);
			expect(waitingAdmin.reject).toHaveBeenCalledOnceWith('ana');
			expect(waitingAdmin.rejectAll).toHaveBeenCalledTimes(1);
		});

		it('rejects all four without waitingParticipantAdmin', async () => {
			hasPermission.and.callFake((permission: string) => permission !== 'waitingParticipantAdmin');

			await service.waitingParticipantAdmit({ participantIdentity: 'zoe' });
			await service.waitingParticipantAdmitAll();
			await service.waitingParticipantReject({ participantIdentity: 'zoe' });
			await service.waitingParticipantRejectAll();

			expect(waitingAdmin.admit).not.toHaveBeenCalled();
			expect(waitingAdmin.admitAll).not.toHaveBeenCalled();
			expect(waitingAdmin.reject).not.toHaveBeenCalled();
			expect(waitingAdmin.rejectAll).not.toHaveBeenCalled();
			expect(logger.warn).toHaveBeenCalledWith(
				"waitingParticipantReject rejected: local participant lacks the 'waitingParticipantAdmin' permission"
			);
		});

		it('rejects them with no active session', async () => {
			liveKitService.isSessionActive.set(false);

			await service.waitingParticipantAdmitAll();

			expect(waitingAdmin.admitAll).not.toHaveBeenCalled();
		});

		it('rejects a decision without a participant identity as invalid parameters, with a warning', async () => {
			expect(await service.waitingParticipantAdmit({} as never)).toEqual(failedWith(INVALID_PARAMETERS));
			expect(await service.waitingParticipantReject({ participantIdentity: '' })).toEqual(
				failedWith(INVALID_PARAMETERS)
			);
			expect(await service.waitingParticipantAdmit(undefined as never)).toEqual(failedWith(INVALID_PARAMETERS));
			expect(waitingAdmin.admit).not.toHaveBeenCalled();
			expect(waitingAdmin.reject).not.toHaveBeenCalled();
			expect(logger.warn).toHaveBeenCalledTimes(3);
		});

		it('logs a decision the server refused instead of propagating it to the host', async () => {
			waitingAdmin.admitAll.and.rejectWith(new Error('409'));

			await expectAsync(service.waitingParticipantAdmitAll()).toBeResolved();
			expect(logger.error).toHaveBeenCalled();
		});
	});

	describe('command results', () => {
		it('resolves a command that runs with success', async () => {
			expect(await service.participantMute(IDENTITY, { audioActive: false })).toEqual(succeeded);
			expect(moderationService.muteParticipant).toHaveBeenCalledOnceWith(ROOM_ID, IDENTITY, {
				audioActive: false
			});
		});

		it('resolves a command whose action returns nothing for a toggle, a hand or a leave', async () => {
			expect(await service.mediaToggleAudio(false)).toEqual(succeeded);
			expect(await service.participantRaiseHand()).toEqual(succeeded);
			expect(await service.meetingLeave()).toEqual(succeeded);
		});

		[
			{ status: 400, code: INVALID_PARAMETERS },
			{ status: 403, code: PERMISSION_DENIED },
			{ status: 404, code: NOT_FOUND },
			{ status: 422, code: INVALID_PARAMETERS },
			{ status: 500, code: FAILED },
			{ status: 409, code: FAILED },
			{ status: 0, code: FAILED }
		].forEach(({ status, code }) => {
			it(`resolves a server answer of ${status} as ${code}, and logs the error with the command name`, async () => {
				const refusal = new HttpErrorResponse({ status });
				moderationService.kickParticipant.and.rejectWith(refusal);

				const result = await service.participantKick(IDENTITY);

				expect(result).toEqual({
					success: false,
					error: { code, message: jasmine.stringContaining('participantKick') }
				});
				expect(logger.error).toHaveBeenCalledWith(jasmine.stringContaining('participantKick'), refusal);
			});
		});

		it('resolves an exception that is not a server answer as failed', async () => {
			recordingService.startRecording.and.rejectWith(new Error('boom'));

			const result = await service.recordingStart();

			expect(result).toEqual({
				success: false,
				error: { code: FAILED, message: jasmine.stringContaining('boom') }
			});
		});

		it('resolves a recording start the server answers 500 as failed', async () => {
			recordingService.startRecording.and.rejectWith(new HttpErrorResponse({ status: 500 }));

			expect(await service.recordingStart()).toEqual(failedWith(FAILED));
		});

		it('resolves with the text of the console warning as the message of a rejection', async () => {
			hasPermission.and.returnValue(false);

			const result = await service.mediaToggleAudio(false);

			expect(result).toEqual({
				success: false,
				error: {
					code: PERMISSION_DENIED,
					message: "mediaToggleAudio rejected: local participant lacks the 'mediaPublishAudio' permission"
				}
			});
			expect(logger.warn).toHaveBeenCalledWith((result as { error: { message: string } }).error.message);
		});

		describe('of a feature the room has switched off', () => {
			it('rejects recordingStart and recordingStop as not available, before any request', async () => {
				recordingConfig.set({ enabled: false });

				expect(await service.recordingStart()).toEqual(failedWith(NOT_AVAILABLE));
				expect(await service.recordingStop()).toEqual(failedWith(NOT_AVAILABLE));
				expect(recordingService.startRecording).not.toHaveBeenCalled();
				expect(recordingService.stopRecording).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledTimes(2);
			});

			it('rejects broadcastStart, broadcastStop and broadcastStopAll as not available, before any request', async () => {
				broadcastConfig.set({ enabled: false });

				expect(await service.broadcastStart()).toEqual(failedWith(NOT_AVAILABLE));
				expect(await service.broadcastStop({ broadcastId: BROADCAST_ID })).toEqual(failedWith(NOT_AVAILABLE));
				expect(await service.broadcastStopAll()).toEqual(failedWith(NOT_AVAILABLE));
				expect(broadcastService.request).not.toHaveBeenCalled();
			});

			it('rejects the three hand commands as not available while raise hand is off, before any request', async () => {
				meetingUI.set({ showRaiseHand: false, showReactions: true });

				expect(await service.participantRaiseHand()).toEqual(failedWith(NOT_AVAILABLE));
				expect(await service.participantLowerHand()).toEqual(failedWith(NOT_AVAILABLE));
				expect(await service.participantLowerAllHands()).toEqual(failedWith(NOT_AVAILABLE));
				expect(handService.raise).not.toHaveBeenCalled();
				expect(handService.lower).not.toHaveBeenCalled();
				expect(handService.lowerAll).not.toHaveBeenCalled();
			});

			it('rejects participantSendReaction as not available while reactions are off, before any request', async () => {
				meetingUI.set({ showRaiseHand: true, showReactions: false });

				expect(await service.participantSendReaction(MeetReaction.THUMBS_UP)).toEqual(
					failedWith(NOT_AVAILABLE)
				);
				expect(reactionsService.send).not.toHaveBeenCalled();
			});

			it('rejects recordingStart as not available in a room that starts recording on its own', async () => {
				recordingConfig.set({ enabled: true, autoStart: 'when_first_participant_joins' });

				expect(await service.recordingStart()).toEqual(failedWith(NOT_AVAILABLE));
				expect(recordingService.startRecording).not.toHaveBeenCalled();
				expect(logger.warn).toHaveBeenCalledOnceWith(jasmine.stringContaining('recordingStart() called'));
			});

			it('leaves the commands of the other features alone', async () => {
				recordingConfig.set({ enabled: false });
				broadcastConfig.set({ enabled: false });

				expect(await service.participantRaiseHand()).toEqual(succeeded);
			});

			it('still rejects the participant without the permission as permission denied', async () => {
				recordingConfig.set({ enabled: false });
				hasPermission.and.returnValue(false);

				expect(await service.recordingStart()).toEqual(failedWith(PERMISSION_DENIED));
			});
		});
	});

	describe('participantSendReaction', () => {
		it('resolves once the server accepted the reaction', async () => {
			let accept!: () => void;
			reactionsService.send.and.returnValue(new Promise<void>((resolve) => (accept = resolve)));
			let result: unknown;

			const sending = service.participantSendReaction(MeetReaction.THUMBS_UP).then((r) => (result = r));
			await Promise.resolve();

			expect(result).toBeUndefined();

			accept();
			await sending;

			expect(result).toEqual(succeeded);
		});

		[
			{ status: 403, code: PERMISSION_DENIED },
			{ status: 404, code: NOT_FOUND },
			{ status: 500, code: FAILED }
		].forEach(({ status, code }) => {
			it(`resolves ${code} when the server answers ${status}`, async () => {
				reactionsService.send.and.rejectWith(new HttpErrorResponse({ status }));

				expect(await service.participantSendReaction(MeetReaction.THUMBS_UP)).toEqual(failedWith(code));
			});
		});
	});

	describe('error boundary', () => {
		it('a failing broadcast command is logged, not propagated to the host', async () => {
			broadcastService.request.and.rejectWith(new Error('boom'));

			await expectAsync(service.broadcastStart()).toBeResolved();
		});

		it('broadcastStart with own destinations and no broadcastEdit leaves the refusal to the server and logs it', async () => {
			hasPermission.and.callFake((permission: string) => permission !== 'broadcastEdit');
			const refusal = new Error('Forbidden: broadcastEdit is required');
			broadcastService.request.and.rejectWith(refusal);

			await expectAsync(
				service.broadcastStart({
					destinations: [{ name: 'Own', url: 'rtmp://media.example.com/live/key' }]
				})
			).toBeResolved();

			expect(broadcastService.request).toHaveBeenCalledTimes(1);
			expect(logger.error).toHaveBeenCalledWith(jasmine.any(String), refusal);
		});

		it('a failing action is logged, not propagated to the host', async () => {
			moderationService.endMeeting.and.rejectWith(new Error('boom'));

			await expectAsync(service.meetingEnd()).toBeResolved();
		});

		it('a failing recording start is logged, not propagated to the host', async () => {
			recordingService.startRecording.and.rejectWith(new Error('boom'));

			await expectAsync(service.recordingStart()).toBeResolved();
			expect(logger.error).toHaveBeenCalled();
		});

		it('a failing media toggle is logged, not propagated to the host', async () => {
			localMedia.setMicrophoneEnabled.and.rejectWith(new Error('boom'));

			await expectAsync(service.mediaToggleAudio(false)).toBeResolved();
		});
	});

	describe('deprecated aliases', () => {
		it('endMeeting() forwards to meetingEnd()', async () => {
			const result = await service.endMeeting();

			expect(result).toEqual(succeeded);
			expect(moderationService.endMeeting).toHaveBeenCalledOnceWith(ROOM_ID);
		});

		it('endMeeting() resolves as meetingEnd() does when the participant lacks the permission', async () => {
			hasPermission.and.returnValue(false);

			expect(await service.endMeeting()).toEqual(failedWith(PERMISSION_DENIED));
		});

		it('leaveRoom() forwards to meetingLeave()', async () => {
			await service.leaveRoom();

			expect(liveKitService.disconnect).toHaveBeenCalledTimes(1);
		});

		it('kickParticipant() forwards to participantKick(), identity intact', async () => {
			await service.kickParticipant(IDENTITY);

			expect(moderationService.kickParticipant).toHaveBeenCalledOnceWith(ROOM_ID, IDENTITY);
		});
	});
});
