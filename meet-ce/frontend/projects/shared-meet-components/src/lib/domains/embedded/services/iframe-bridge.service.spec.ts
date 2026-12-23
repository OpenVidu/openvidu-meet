import { ApplicationInitStatus, provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	EmbeddedCommandErrorCode,
	EmbeddedCommandName,
	EmbeddedEventName,
	LeftEventReason,
	MeetBroadcastStatus,
	MeetParticipantModerationAction,
	MeetReaction,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout,
	MeetRecordingStatus,
	MeetRoomMemberRole
} from '@openvidu-meet/typings';
import { RuntimeConfigService } from '../../../shared/services/runtime-config.service';
import { EmbeddedCommandService } from './embedded-command.service';
import { EmbeddedEventBusService } from './embedded-event-bus.service';
import { IframeBridgeService, provideEmbeddedIframeBridge } from './iframe-bridge.service';
import { LoggerService } from '../../../shared/services/logger.service';

const PARENT_ORIGIN = 'https://host.example.com';
const ROOM_ID = 'room1';
const IDENTITY = 'participant-1';

/** Simulate a message arriving from the host (the iframe's parent). */
function postFromHost(data: unknown, origin = PARENT_ORIGIN): void {
	window.dispatchEvent(new MessageEvent('message', { data, origin }));
}

describe('IframeBridgeService', () => {
	let service: IframeBridgeService;
	let eventBus: EmbeddedEventBusService;
	let commandService: jasmine.SpyObj<EmbeddedCommandService>;
	let isIframeMode: WritableSignal<boolean>;
	let postMessageSpy: jasmine.Spy;
	let logWarn: jasmine.Spy;

	beforeEach(() => {
		isIframeMode = signal(true);
		logWarn = jasmine.createSpy('w');
		// Only the canonical methods are stubbed: the bridge resolves the alias itself, so a
		// deprecated command arriving over postMessage must still land on the canonical method.
		commandService = jasmine.createSpyObj<EmbeddedCommandService>('EmbeddedCommandService', [
			'meetingEnd',
			'meetingLeave',
			'participantKick',
			'participantMute',
			'participantMuteAll',
			'participantUpdateRole',
			'mediaToggleAudio',
			'mediaToggleVideo',
			'mediaToggleScreenShare',
			'recordingStart',
			'recordingStop',
			'participantRaiseHand',
			'participantLowerHand',
			'participantLowerAllHands',
			'participantSendReaction',
			'chatSendMessage',
			'chatAddReaction',
			'chatRemoveReaction',
			'chatEditMessage',
			'chatDeleteMessage',
			'broadcastStart',
			'broadcastStop',
			'broadcastStopAll',
			'waitingParticipantAdmit',
			'waitingParticipantAdmitAll',
			'waitingParticipantReject',
			'waitingParticipantRejectAll'
		]);
		commandService.meetingEnd.and.resolveTo();
		commandService.meetingLeave.and.resolveTo();
		commandService.participantKick.and.resolveTo();
		commandService.participantMute.and.resolveTo();
		commandService.participantMuteAll.and.resolveTo();
		commandService.participantUpdateRole.and.resolveTo();
		commandService.mediaToggleAudio.and.resolveTo();
		commandService.mediaToggleVideo.and.resolveTo();
		commandService.mediaToggleScreenShare.and.resolveTo();
		commandService.recordingStart.and.resolveTo();
		commandService.recordingStop.and.resolveTo();
		commandService.participantRaiseHand.and.resolveTo();
		commandService.participantLowerHand.and.resolveTo();
		commandService.participantLowerAllHands.and.resolveTo();
		commandService.participantSendReaction.and.resolveTo();
		commandService.chatSendMessage.and.resolveTo();
		commandService.chatAddReaction.and.resolveTo();
		commandService.chatRemoveReaction.and.resolveTo();
		commandService.chatEditMessage.and.resolveTo();
		commandService.chatDeleteMessage.and.resolveTo();
		commandService.broadcastStart.and.resolveTo();
		commandService.broadcastStop.and.resolveTo();
		commandService.broadcastStopAll.and.resolveTo();
		commandService.waitingParticipantAdmit.and.resolveTo();
		commandService.waitingParticipantAdmitAll.and.resolveTo();
		commandService.waitingParticipantReject.and.resolveTo();
		commandService.waitingParticipantRejectAll.and.resolveTo();

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				IframeBridgeService,
				EmbeddedEventBusService,
				{ provide: LoggerService, useValue: { get: () => ({ d: () => {}, w: logWarn, e: () => {} }) } },
				{ provide: RuntimeConfigService, useValue: { isIframeMode } as unknown as RuntimeConfigService }
			]
		});

		// Spy before the service can post anything; default spy does NOT call through.
		postMessageSpy = spyOn(window.parent, 'postMessage');
		eventBus = TestBed.inject(EmbeddedEventBusService);
		service = TestBed.inject(IframeBridgeService);
	});

	/**
	 * Start the bridge with a stubbed parent-origin resolution (the real one reads
	 * `ancestorOrigins`/`referrer`, which the Karma top window does not provide).
	 */
	function startListening(parentOrigin = PARENT_ORIGIN): void {
		spyOn(service as unknown as { resolveParentOrigin: () => string }, 'resolveParentOrigin').and.returnValue(
			parentOrigin
		);
		service.initialize();
	}

	/** Start the bridge as a meeting page sees it: listening, with the command service attached. */
	function startBridge(parentOrigin = PARENT_ORIGIN): void {
		startListening(parentOrigin);
		service.attachCommands(commandService);
	}

	describe('initialize()', () => {
		it('is a no-op when not running inside an iframe', () => {
			isIframeMode.set(false);
			const addSpy = spyOn(window, 'addEventListener').and.callThrough();

			service.initialize();

			expect(addSpy).not.toHaveBeenCalledWith('message', jasmine.any(Function));
		});

		it('registers the message listener once the parent origin resolves', () => {
			const addSpy = spyOn(window, 'addEventListener').and.callThrough();

			startBridge();

			const messageListenerCalls = addSpy.calls.allArgs().filter(([type]) => type === 'message');
			expect(messageListenerCalls.length).toBe(1);
		});

		it('does not start the bridge when the parent origin cannot be resolved', () => {
			const addSpy = spyOn(window, 'addEventListener').and.callThrough();

			startBridge('');

			const messageListenerCalls = addSpy.calls.allArgs().filter(([type]) => type === 'message');
			expect(messageListenerCalls.length).toBe(0);

			// With the bridge closed, inbound commands are ignored.
			postFromHost({ command: EmbeddedCommandName.MEETING_LEAVE });
			expect(commandService.meetingLeave).not.toHaveBeenCalled();
		});

		it('drops the events instead of queueing them when the parent origin cannot be resolved', async () => {
			startBridge('');
			eventBus.emit({
				event: EmbeddedEventName.MEETING_JOINED,
				payload: { roomId: ROOM_ID, participantIdentity: IDENTITY }
			});
			let delivered = false;
			void eventBus.delivered().then(() => (delivered = true));
			TestBed.tick();
			await Promise.resolve();

			expect(eventBus.events()).toEqual([]);
			expect(postMessageSpy).not.toHaveBeenCalled();
			expect(delivered).toBeTrue();
		});

		it('is idempotent: starting twice attaches the listener only once', () => {
			const addSpy = spyOn(window, 'addEventListener').and.callThrough();

			startBridge();
			service.initialize();

			const messageListenerCalls = addSpy.calls.allArgs().filter(([type]) => type === 'message');
			expect(messageListenerCalls.length).toBe(1);
		});
	});

	describe('before the meeting page attaches the command service', () => {
		it('rejects a command with the phase warning and runs nothing', () => {
			startListening();

			postFromHost({ command: EmbeddedCommandName.MEDIA_TOGGLE_AUDIO, payload: { active: false } });

			expect(logWarn).toHaveBeenCalledOnceWith(
				`${EmbeddedCommandName.MEDIA_TOGGLE_AUDIO} rejected: not available in the current meeting phase`
			);
			expect(commandService.mediaToggleAudio).not.toHaveBeenCalled();
		});

		it('names the canonical command when the host posts a deprecated one', () => {
			startListening();

			postFromHost({ command: EmbeddedCommandName.LEAVE_ROOM });

			expect(logWarn).toHaveBeenCalledOnceWith(
				`${EmbeddedCommandName.MEETING_LEAVE} rejected: not available in the current meeting phase`
			);
		});

		it('ignores an unknown command without a warning', () => {
			startListening();

			postFromHost({ command: 'meetingSelfDestruct' });

			expect(logWarn).not.toHaveBeenCalled();
		});

		it('runs the commands posted once it is attached', () => {
			startListening();
			postFromHost({ command: EmbeddedCommandName.MEETING_LEAVE });

			service.attachCommands(commandService);
			postFromHost({ command: EmbeddedCommandName.MEETING_LEAVE });

			expect(commandService.meetingLeave).toHaveBeenCalledTimes(1);
		});

		it('relays events, such as embeddedCloseRequested from an error screen', () => {
			startListening();

			eventBus.emit({ event: EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED });
			TestBed.tick();

			const relayed = postMessageSpy.calls.allArgs().map(([msg]) => msg.event);
			expect(relayed).toEqual([EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED, EmbeddedEventName.CLOSED]);
		});
	});

	describe('command handling (host → app)', () => {
		it('ignores messages from an untrusted origin', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.MEETING_END }, 'https://evil.example.com');

			expect(commandService.meetingEnd).not.toHaveBeenCalled();
		});

		it('forwards MEETING_LEAVE to the manager', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.MEETING_LEAVE });

			expect(commandService.meetingLeave).toHaveBeenCalledTimes(1);
		});

		it('forwards MEETING_END to the manager', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.MEETING_END });

			expect(commandService.meetingEnd).toHaveBeenCalledTimes(1);
		});

		it('forwards PARTICIPANT_KICK with the participant identity', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_KICK, payload: { participantIdentity: IDENTITY } });

			expect(commandService.participantKick).toHaveBeenCalledOnceWith(IDENTITY);
		});

		it('posts no reply to a command, whether it runs or is rejected', async () => {
			startBridge();
			postMessageSpy.calls.reset();
			const rejection = { code: EmbeddedCommandErrorCode.PERMISSION_DENIED, message: 'rejected' };

			commandService.participantKick.and.resolveTo({ success: true });
			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_KICK, payload: { participantIdentity: IDENTITY } });
			commandService.participantKick.and.resolveTo({ success: false, error: rejection });
			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_KICK, payload: { participantIdentity: IDENTITY } });
			await new Promise((resolve) => setTimeout(resolve));

			expect(commandService.participantKick).toHaveBeenCalledTimes(2);
			expect(postMessageSpy).not.toHaveBeenCalled();
		});

		it('ignores PARTICIPANT_KICK without a participant identity', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_KICK });

			expect(commandService.participantKick).not.toHaveBeenCalled();
		});

		it('forwards BROADCAST_START to the manager, keeping an empty list of room destinations apart from an omitted one', () => {
			startBridge();
			const destinations = [{ name: 'Backup', url: 'rtmp://media.example.com/live/key' }];

			postFromHost({ command: EmbeddedCommandName.BROADCAST_START });
			postFromHost({ command: EmbeddedCommandName.BROADCAST_START, payload: { destinationIds: ['dest-a'] } });
			postFromHost({
				command: EmbeddedCommandName.BROADCAST_START,
				payload: { destinationIds: [], destinations }
			});

			expect(commandService.broadcastStart.calls.allArgs()).toEqual([
				[{ destinationIds: undefined, destinations: undefined }],
				[{ destinationIds: ['dest-a'], destinations: undefined }],
				[{ destinationIds: [], destinations }]
			]);
		});

		it('forwards BROADCAST_STOP with the broadcast asked for, and BROADCAST_STOP_ALL', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.BROADCAST_STOP });
			postFromHost({ command: EmbeddedCommandName.BROADCAST_STOP, payload: { broadcastId: 'bc1' } });
			postFromHost({ command: EmbeddedCommandName.BROADCAST_STOP_ALL });

			expect(commandService.broadcastStop).toHaveBeenCalledOnceWith({ broadcastId: 'bc1' });
			expect(commandService.broadcastStopAll).toHaveBeenCalledTimes(1);
		});

		it('forwards the waiting participant commands, those on one participant only with its identity', () => {
			startBridge();

			postFromHost({
				command: EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT,
				payload: { participantIdentity: 'zoe' }
			});
			postFromHost({ command: EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT });
			postFromHost({ command: EmbeddedCommandName.WAITING_PARTICIPANT_REJECT, payload: {} });
			postFromHost({
				command: EmbeddedCommandName.WAITING_PARTICIPANT_REJECT,
				payload: { participantIdentity: 'ana' }
			});
			postFromHost({ command: EmbeddedCommandName.WAITING_PARTICIPANT_ADMIT_ALL });
			postFromHost({ command: EmbeddedCommandName.WAITING_PARTICIPANT_REJECT_ALL });

			expect(commandService.waitingParticipantAdmit).toHaveBeenCalledOnceWith({ participantIdentity: 'zoe' });
			expect(commandService.waitingParticipantReject).toHaveBeenCalledOnceWith({ participantIdentity: 'ana' });
			expect(commandService.waitingParticipantAdmitAll).toHaveBeenCalledTimes(1);
			expect(commandService.waitingParticipantRejectAll).toHaveBeenCalledTimes(1);
		});

		it('ignores malformed messages (no command)', () => {
			startBridge();

			expect(() => postFromHost({ foo: 'bar' })).not.toThrow();
			expect(commandService.meetingLeave).not.toHaveBeenCalled();
			expect(commandService.meetingEnd).not.toHaveBeenCalled();
		});

		it('ignores non-object / non-string-command messages without throwing', () => {
			startBridge();

			// Foreign postMessage traffic (extensions, HMR, libraries) and junk payloads
			// must never reach the manager or crash the handler.
			expect(() => postFromHost(null)).not.toThrow();
			expect(() => postFromHost(undefined)).not.toThrow();
			expect(() => postFromHost('meetingLeave')).not.toThrow();
			expect(() => postFromHost(42)).not.toThrow();
			expect(() => postFromHost({ command: 123 })).not.toThrow();

			expect(commandService.meetingLeave).not.toHaveBeenCalled();
			expect(commandService.meetingEnd).not.toHaveBeenCalled();
			expect(commandService.participantKick).not.toHaveBeenCalled();
		});

		it('ignores an unknown command name', () => {
			startBridge();

			postFromHost({ command: 'meetingSelfDestruct' });

			expect(commandService.meetingLeave).not.toHaveBeenCalled();
			expect(commandService.meetingEnd).not.toHaveBeenCalled();
			expect(commandService.participantKick).not.toHaveBeenCalled();
		});

		it('ignores PARTICIPANT_KICK with an empty participant identity', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_KICK, payload: { participantIdentity: '' } });

			expect(commandService.participantKick).not.toHaveBeenCalled();
		});

		describe('participant mute commands', () => {
			it('forwards PARTICIPANT_MUTE with the participant identity and the media', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_MUTE,
					payload: { participantIdentity: IDENTITY, media: { audioActive: false } }
				});

				expect(commandService.participantMute).toHaveBeenCalledOnceWith(IDENTITY, { audioActive: false });
			});

			it('ignores PARTICIPANT_MUTE without a participant identity', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_MUTE,
					payload: { media: { audioActive: false } }
				});

				expect(commandService.participantMute).not.toHaveBeenCalled();
			});

			it('ignores PARTICIPANT_MUTE with an empty participant identity', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_MUTE,
					payload: { participantIdentity: '', media: { audioActive: false } }
				});

				expect(commandService.participantMute).not.toHaveBeenCalled();
			});

			it('ignores PARTICIPANT_MUTE without media', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_MUTE,
					payload: { participantIdentity: IDENTITY }
				});

				expect(commandService.participantMute).not.toHaveBeenCalled();
			});

			it('forwards PARTICIPANT_MUTE_ALL with the media', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_MUTE_ALL,
					payload: { media: { audioActive: false, videoActive: false } }
				});

				expect(commandService.participantMuteAll).toHaveBeenCalledOnceWith({
					audioActive: false,
					videoActive: false
				});
			});

			it('ignores PARTICIPANT_MUTE_ALL without media', () => {
				startBridge();

				postFromHost({ command: EmbeddedCommandName.PARTICIPANT_MUTE_ALL });

				expect(commandService.participantMuteAll).not.toHaveBeenCalled();
			});
		});

		describe('participant role command', () => {
			it('forwards PARTICIPANT_UPDATE_ROLE with the participant identity and the action', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE,
					payload: { participantIdentity: IDENTITY, action: MeetParticipantModerationAction.UPGRADE }
				});

				expect(commandService.participantUpdateRole).toHaveBeenCalledOnceWith(
					IDENTITY,
					MeetParticipantModerationAction.UPGRADE
				);
			});

			it('ignores PARTICIPANT_UPDATE_ROLE without a participant identity', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE,
					payload: { action: MeetParticipantModerationAction.DOWNGRADE }
				});

				expect(commandService.participantUpdateRole).not.toHaveBeenCalled();
			});

			it('ignores PARTICIPANT_UPDATE_ROLE without an action', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE,
					payload: { participantIdentity: IDENTITY }
				});

				expect(commandService.participantUpdateRole).not.toHaveBeenCalled();
			});

			it('ignores PARTICIPANT_UPDATE_ROLE with an action the API does not define', () => {
				startBridge();

				postFromHost({
					command: EmbeddedCommandName.PARTICIPANT_UPDATE_ROLE,
					payload: { participantIdentity: IDENTITY, action: 'moderator' }
				});

				expect(commandService.participantUpdateRole).not.toHaveBeenCalled();
			});
		});

		// The bridge forwards without gating; phase and permission are enforced by EmbeddedCommandService.
		describe('media toggle commands', () => {
			it('forwards MEDIA_TOGGLE_AUDIO with its explicit active flag', () => {
				startBridge();

				postFromHost({ command: EmbeddedCommandName.MEDIA_TOGGLE_AUDIO, payload: { active: false } });

				expect(commandService.mediaToggleAudio).toHaveBeenCalledOnceWith(false);
			});

			it('forwards MEDIA_TOGGLE_AUDIO without payload as a toggle (undefined active)', () => {
				startBridge();

				postFromHost({ command: EmbeddedCommandName.MEDIA_TOGGLE_AUDIO });

				expect(commandService.mediaToggleAudio).toHaveBeenCalledOnceWith(undefined);
			});

			// A6 (MEET-BRANCH-AUDIT-FINDINGS.md): a hand-built postMessage payload isn't type-checked
			// by TypeScript, and a stringified 'false' is truthy — this must not slip through as "on".
			it('treats a non-boolean active payload as absent and toggles instead of blindly enabling', () => {
				startBridge();

				postFromHost({ command: EmbeddedCommandName.MEDIA_TOGGLE_AUDIO, payload: { active: 'false' } });

				expect(commandService.mediaToggleAudio).toHaveBeenCalledOnceWith(undefined);
			});

			it('forwards MEDIA_TOGGLE_VIDEO with its explicit active flag', () => {
				startBridge();

				postFromHost({ command: EmbeddedCommandName.MEDIA_TOGGLE_VIDEO, payload: { active: true } });

				expect(commandService.mediaToggleVideo).toHaveBeenCalledOnceWith(true);
			});

			it('forwards MEDIA_TOGGLE_VIDEO without payload as a toggle (undefined active)', () => {
				startBridge();

				postFromHost({ command: EmbeddedCommandName.MEDIA_TOGGLE_VIDEO });

				expect(commandService.mediaToggleVideo).toHaveBeenCalledOnceWith(undefined);
			});

			it('forwards MEDIA_TOGGLE_SCREEN_SHARE with its explicit active flag', () => {
				startBridge();

				postFromHost({ command: EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE, payload: { active: true } });

				expect(commandService.mediaToggleScreenShare).toHaveBeenCalledOnceWith(true);
			});

			it('forwards MEDIA_TOGGLE_SCREEN_SHARE without payload as a toggle (undefined active)', () => {
				startBridge();

				postFromHost({ command: EmbeddedCommandName.MEDIA_TOGGLE_SCREEN_SHARE });

				expect(commandService.mediaToggleScreenShare).toHaveBeenCalledOnceWith(undefined);
			});
		});
	});

	describe('recording commands (host → app)', () => {
		it('forwards RECORDING_START to the manager', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.RECORDING_START });

			expect(commandService.recordingStart).toHaveBeenCalledTimes(1);
		});

		it('forwards RECORDING_STOP to the manager', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.RECORDING_STOP });

			expect(commandService.recordingStop).toHaveBeenCalledTimes(1);
		});
	});

	describe('hand commands', () => {
		it('forwards PARTICIPANT_RAISE_HAND', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_RAISE_HAND });

			expect(commandService.participantRaiseHand).toHaveBeenCalledTimes(1);
		});

		it('forwards PARTICIPANT_LOWER_HAND with the participant it names', () => {
			startBridge();

			postFromHost({
				command: EmbeddedCommandName.PARTICIPANT_LOWER_HAND,
				payload: { participantIdentity: 'bob' }
			});

			expect(commandService.participantLowerHand).toHaveBeenCalledOnceWith('bob');
		});

		it('forwards PARTICIPANT_LOWER_HAND without payload as the own hand', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_LOWER_HAND });

			expect(commandService.participantLowerHand).toHaveBeenCalledOnceWith(undefined);
		});

		it('forwards PARTICIPANT_LOWER_ALL_HANDS', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_LOWER_ALL_HANDS });

			expect(commandService.participantLowerAllHands).toHaveBeenCalledTimes(1);
		});
	});

	describe('reaction commands', () => {
		it('forwards PARTICIPANT_SEND_REACTION with its reaction', () => {
			startBridge();

			postFromHost({
				command: EmbeddedCommandName.PARTICIPANT_SEND_REACTION,
				payload: { reaction: MeetReaction.RED_HEART }
			});

			expect(commandService.participantSendReaction).toHaveBeenCalledOnceWith(MeetReaction.RED_HEART);
		});

		it('ignores PARTICIPANT_SEND_REACTION without a reaction', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.PARTICIPANT_SEND_REACTION });

			expect(commandService.participantSendReaction).not.toHaveBeenCalled();
		});
	});

	describe('chat commands', () => {
		it('forwards CHAT_SEND_MESSAGE with its payload as the message', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.CHAT_SEND_MESSAGE, payload: { text: 'hello' } });

			expect(commandService.chatSendMessage).toHaveBeenCalledOnceWith({ text: 'hello' });
		});

		it('forwards CHAT_SEND_MESSAGE with the message it replies to and its sender', () => {
			startBridge();
			const message = { text: 'yes', replyTo: { messageId: 'm1', participantIdentity: 'alice' } };

			postFromHost({ command: EmbeddedCommandName.CHAT_SEND_MESSAGE, payload: message });

			expect(commandService.chatSendMessage).toHaveBeenCalledOnceWith(message);
		});

		it('forwards CHAT_SEND_MESSAGE with the chat it names', () => {
			startBridge();
			const message = { text: 'admit them', channel: 'moderators' };

			postFromHost({ command: EmbeddedCommandName.CHAT_SEND_MESSAGE, payload: message });

			expect(commandService.chatSendMessage).toHaveBeenCalledOnceWith(message as never);
		});

		it('forwards CHAT_SEND_MESSAGE with the files of its payload', () => {
			startBridge();
			const message = { files: [new File(['plan'], 'plan.pdf', { type: 'application/pdf' })] };

			postFromHost({ command: EmbeddedCommandName.CHAT_SEND_MESSAGE, payload: message });

			expect(commandService.chatSendMessage).toHaveBeenCalledOnceWith(message);
		});

		it('leaves CHAT_SEND_MESSAGE without a text, or wrapped in a message, to the command service, posting no reply', async () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.CHAT_SEND_MESSAGE });
			postFromHost({ command: EmbeddedCommandName.CHAT_SEND_MESSAGE, payload: { message: { text: 'hello' } } });
			await new Promise((resolve) => setTimeout(resolve));

			expect(commandService.chatSendMessage.calls.allArgs() as unknown[]).toEqual([
				[undefined],
				[{ message: { text: 'hello' } }]
			]);
			expect(postMessageSpy).not.toHaveBeenCalled();
		});

		(
			[
				[EmbeddedCommandName.CHAT_ADD_REACTION, 'chatAddReaction'],
				[EmbeddedCommandName.CHAT_REMOVE_REACTION, 'chatRemoveReaction']
			] as const
		).forEach(([command, method]) => {
			it(`forwards ${command} with its message id and reaction, and nothing else`, () => {
				startBridge();

				postFromHost({
					command,
					payload: { messageId: 'm1', participantIdentity: 'alice', reaction: MeetReaction.THUMBS_UP }
				});

				expect(commandService[method]).toHaveBeenCalledOnceWith({
					messageId: 'm1',
					reaction: MeetReaction.THUMBS_UP
				});
			});

			it(`ignores ${command} without a message id or a reaction`, () => {
				startBridge();

				postFromHost({ command });
				postFromHost({ command, payload: { reaction: MeetReaction.THUMBS_UP } });
				postFromHost({ command, payload: { messageId: 'm1' } });

				expect(commandService[method]).not.toHaveBeenCalled();
			});
		});

		it('ignores the former command chatReactToMessage', () => {
			startBridge();

			postFromHost({
				command: 'chatReactToMessage',
				payload: { messageId: 'm1', reaction: MeetReaction.THUMBS_UP }
			});

			expect(commandService.chatAddReaction).not.toHaveBeenCalled();
			expect(commandService.chatRemoveReaction).not.toHaveBeenCalled();
		});

		it('forwards CHAT_EDIT_MESSAGE with its message id and text', () => {
			startBridge();

			postFromHost({
				command: EmbeddedCommandName.CHAT_EDIT_MESSAGE,
				payload: { messageId: 'm1', text: 'see you at 6' }
			});

			expect(commandService.chatEditMessage).toHaveBeenCalledOnceWith({ messageId: 'm1', text: 'see you at 6' });
		});

		it('forwards CHAT_EDIT_MESSAGE without a mentions list, which the text now carries', () => {
			startBridge();

			postFromHost({
				command: EmbeddedCommandName.CHAT_EDIT_MESSAGE,
				payload: { messageId: 'm1', text: 'see you at 6', mentions: [{ type: 'all' }] }
			});

			expect(commandService.chatEditMessage).toHaveBeenCalledOnceWith({ messageId: 'm1', text: 'see you at 6' });
		});

		it('ignores CHAT_EDIT_MESSAGE without a message id or a text', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.CHAT_EDIT_MESSAGE });
			postFromHost({ command: EmbeddedCommandName.CHAT_EDIT_MESSAGE, payload: { text: 'see you at 6' } });
			postFromHost({ command: EmbeddedCommandName.CHAT_EDIT_MESSAGE, payload: { messageId: 'm1' } });

			expect(commandService.chatEditMessage).not.toHaveBeenCalled();
		});
	});

	describe('chat delete command', () => {
		it('forwards CHAT_DELETE_MESSAGE with its message id', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.CHAT_DELETE_MESSAGE, payload: { messageId: 'm1' } });

			expect(commandService.chatDeleteMessage).toHaveBeenCalledOnceWith({ messageId: 'm1' });
		});

		it('forwards CHAT_DELETE_MESSAGE without the identity of a sender that a host still passes', () => {
			startBridge();

			postFromHost({
				command: EmbeddedCommandName.CHAT_DELETE_MESSAGE,
				payload: { messageId: 'm1', participantIdentity: 'alice' }
			});

			expect(commandService.chatDeleteMessage).toHaveBeenCalledOnceWith({ messageId: 'm1' });
		});

		it('ignores CHAT_DELETE_MESSAGE without a message id', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.CHAT_DELETE_MESSAGE });
			postFromHost({ command: EmbeddedCommandName.CHAT_DELETE_MESSAGE, payload: {} });

			expect(commandService.chatDeleteMessage).not.toHaveBeenCalled();
		});
	});

	// A host page written against 3.8.0 keeps posting the old strings. They must reach the same
	// canonical handler, unchanged, for the whole deprecation window.
	describe('deprecated command names (host → app)', () => {
		it('resolves LEAVE_ROOM to meetingLeave()', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.LEAVE_ROOM });

			expect(commandService.meetingLeave).toHaveBeenCalledTimes(1);
		});

		it('resolves END_MEETING to meetingEnd()', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.END_MEETING });

			expect(commandService.meetingEnd).toHaveBeenCalledTimes(1);
		});

		it('resolves KICK_PARTICIPANT to participantKick(), identity intact', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.KICK_PARTICIPANT, payload: { participantIdentity: IDENTITY } });

			expect(commandService.participantKick).toHaveBeenCalledOnceWith(IDENTITY);
		});

		it('ignores KICK_PARTICIPANT without a participant identity', () => {
			startBridge();

			postFromHost({ command: EmbeddedCommandName.KICK_PARTICIPANT });

			expect(commandService.participantKick).not.toHaveBeenCalled();
		});
	});

	describe('event relaying (app → host)', () => {
		// The bus only ever queues canonical events (see EmbeddedEventBusService); the bridge is
		// responsible for also posting the deprecated 3.8.0 name, since a host still on that wire
		// format would see nothing without it. A host listening for both receives each event twice.
		it('relays MEETING_JOINED, then its deprecated JOINED alias, to the parent at the trusted origin', () => {
			startBridge();

			eventBus.emit({
				event: EmbeddedEventName.MEETING_JOINED,
				payload: { roomId: ROOM_ID, participantIdentity: IDENTITY }
			});
			TestBed.tick();

			expect(postMessageSpy.calls.allArgs()).toEqual([
				[
					{
						event: EmbeddedEventName.MEETING_JOINED,
						payload: { roomId: ROOM_ID, participantIdentity: IDENTITY }
					},
					PARENT_ORIGIN
				],
				[
					{ event: EmbeddedEventName.JOINED, payload: { roomId: ROOM_ID, participantIdentity: IDENTITY } },
					PARENT_ORIGIN
				]
			]);
		});

		it('relays MEETING_LEFT and its deprecated LEFT alias, including the leave reason', () => {
			startBridge();

			eventBus.emit({
				event: EmbeddedEventName.MEETING_LEFT,
				payload: { roomId: ROOM_ID, participantIdentity: IDENTITY, reason: LeftEventReason.VOLUNTARY_LEAVE }
			});
			TestBed.tick();

			const payload = { roomId: ROOM_ID, participantIdentity: IDENTITY, reason: LeftEventReason.VOLUNTARY_LEAVE };
			expect(postMessageSpy.calls.allArgs()).toEqual([
				[{ event: EmbeddedEventName.MEETING_LEFT, payload }, PARENT_ORIGIN],
				[{ event: EmbeddedEventName.LEFT, payload }, PARENT_ORIGIN]
			]);
		});

		it('relays EMBEDDED_CLOSE_REQUESTED and its deprecated CLOSED alias', () => {
			startBridge();

			eventBus.emit({ event: EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED });
			TestBed.tick();

			const relayed = postMessageSpy.calls.allArgs().map(([msg]) => msg.event);
			expect(relayed).toEqual([EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED, EmbeddedEventName.CLOSED]);
		});

		it('relays RECORDING_STARTED once, since it has no deprecated alias', () => {
			startBridge();

			const payload = {
				recordingId: 'rec-1',
				roomId: ROOM_ID,
				roomName: ROOM_ID,
				status: MeetRecordingStatus.ACTIVE
			};
			eventBus.emit({ event: EmbeddedEventName.RECORDING_STARTED, payload });
			TestBed.tick();

			expect(postMessageSpy.calls.allArgs()).toEqual([
				[{ event: EmbeddedEventName.RECORDING_STARTED, payload }, PARENT_ORIGIN]
			]);
		});

		it('relays PARTICIPANT_ROLE_CHANGED once, since it has no deprecated alias', () => {
			startBridge();

			const payload = {
				roomId: ROOM_ID,
				participant: {
					participantIdentity: IDENTITY,
					participantName: 'Alice',
					role: MeetRoomMemberRole.MODERATOR,
					joinDate: 1_620_000_000_000,
					audioActive: true,
					videoActive: false,
					screenShareActive: false,
					handRaised: false
				}
			};
			eventBus.emit({ event: EmbeddedEventName.PARTICIPANT_ROLE_CHANGED, payload });
			TestBed.tick();

			expect(postMessageSpy.calls.allArgs()).toEqual([
				[{ event: EmbeddedEventName.PARTICIPANT_ROLE_CHANGED, payload }, PARENT_ORIGIN]
			]);
		});

		it('relays BROADCAST_STARTED once: an event born after 3.8.0 has no deprecated alias', () => {
			startBridge();
			const payload = {
				broadcastId: 'bc1',
				roomId: ROOM_ID,
				roomName: 'Room 1',
				status: MeetBroadcastStatus.ACTIVE,
				destination: { name: 'YouTube', url: 'rtmp://a.rtmp.youtube.com/live2/********' },
				layout: MeetRecordingLayout.GRID,
				encoding: MeetRecordingEncodingPreset.H264_720P_30
			};

			eventBus.emit({ event: EmbeddedEventName.BROADCAST_STARTED, payload });
			TestBed.tick();

			expect(postMessageSpy.calls.allArgs()).toEqual([
				[{ event: EmbeddedEventName.BROADCAST_STARTED, payload }, PARENT_ORIGIN]
			]);
		});

		it('buffers events emitted before the bridge starts, then flushes canonical and legacy once it does', () => {
			// Emitted before the parent origin is known: must stay queued.
			eventBus.emit({
				event: EmbeddedEventName.MEETING_JOINED,
				payload: { roomId: ROOM_ID, participantIdentity: IDENTITY }
			});
			TestBed.tick();
			expect(postMessageSpy).not.toHaveBeenCalled();

			// Starting the bridge resolves the parent origin and flushes the queue.
			startBridge();
			TestBed.tick();

			const relayed = postMessageSpy.calls.allArgs().map(([msg]) => msg.event);
			expect(relayed).toEqual([EmbeddedEventName.MEETING_JOINED, EmbeddedEventName.JOINED]);
		});

		it('relays every queued event within a single tick, in order, each with its legacy pair (no signal coalescing)', () => {
			// The whole reason the bridge uses a FIFO queue instead of a single signal
			// slot: two emits in the same tick would otherwise collapse to the latest
			// value when the effect flushes, silently dropping the first event.
			startBridge();

			eventBus.emit({
				event: EmbeddedEventName.MEETING_JOINED,
				payload: { roomId: ROOM_ID, participantIdentity: IDENTITY }
			});
			eventBus.emit({ event: EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED });
			TestBed.tick();

			const relayed = postMessageSpy.calls.allArgs().map(([msg]) => msg.event);
			expect(relayed).toEqual([
				EmbeddedEventName.MEETING_JOINED,
				EmbeddedEventName.JOINED,
				EmbeddedEventName.EMBEDDED_CLOSE_REQUESTED,
				EmbeddedEventName.CLOSED
			]);
		});

		it('flushes multiple buffered events in FIFO order once the bridge starts, each with its legacy pair', () => {
			// Queued before the parent origin is known.
			eventBus.emit({
				event: EmbeddedEventName.MEETING_JOINED,
				payload: { roomId: ROOM_ID, participantIdentity: IDENTITY }
			});
			eventBus.emit({
				event: EmbeddedEventName.MEETING_LEFT,
				payload: { roomId: ROOM_ID, participantIdentity: IDENTITY, reason: LeftEventReason.VOLUNTARY_LEAVE }
			});
			TestBed.tick();
			expect(postMessageSpy).not.toHaveBeenCalled();

			startBridge();
			TestBed.tick();

			const relayed = postMessageSpy.calls.allArgs().map(([msg]) => msg.event);
			expect(relayed).toEqual([
				EmbeddedEventName.MEETING_JOINED,
				EmbeddedEventName.JOINED,
				EmbeddedEventName.MEETING_LEFT,
				EmbeddedEventName.LEFT
			]);
		});
	});

	describe('teardown', () => {
		it('detaches the global message listener when the root injector is destroyed', () => {
			startBridge();
			const removeSpy = spyOn(window, 'removeEventListener').and.callThrough();

			// Destroying the testing module tears down the root injector, which fires the
			// service's DestroyRef.onDestroy cleanup.
			TestBed.resetTestingModule();

			expect(removeSpy).toHaveBeenCalledWith('message', jasmine.any(Function));
		});
	});
});

describe('provideEmbeddedIframeBridge()', () => {
	it('starts the bridge when the application bootstraps', async () => {
		const initialize = jasmine.createSpy('initialize');
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				provideEmbeddedIframeBridge(),
				{ provide: IframeBridgeService, useValue: { initialize } }
			]
		});

		await TestBed.inject(ApplicationInitStatus).donePromise;

		expect(initialize).toHaveBeenCalledTimes(1);
	});
});
