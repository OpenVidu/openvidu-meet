import { inject, Service, signal } from '@angular/core';
import {
	MEET_CHAT_CHANNELS,
	MeetBroadcastUpdatedPayload,
	MeetChatChannel,
	MeetChatMessage,
	MeetChatSystemFileDeletePayload,
	MeetChatStreamAttribute,
	MeetRecordingStatus,
	MeetRecordingUpdatedPayload,
	MeetSignalPayload,
	MeetSignalType
} from '@openvidu-meet/typings';
import { Subject } from 'rxjs';
import {
	MAX_CHAT_DELETE_LENGTH,
	MAX_CHAT_EDIT_LENGTH,
	MAX_CHAT_MESSAGE_LENGTH,
	MAX_CHAT_REACTION_LENGTH,
	MAX_CHAT_TYPING_LENGTH
} from '../../models/chat.model';
import { ChatTopicKind, chatTopicOf } from '../../models/data-topic.model';
import {
	chatAccessOfMetadata,
	ParticipantLeftEvent,
	ParticipantLeftReason,
	type ParticipantModel
} from '../../models/participant.model';
import {
	ConnectionQuality,
	DataPacket_Kind,
	DisconnectReason,
	Encryption_Type,
	LocalParticipant,
	Participant,
	RemoteParticipant,
	RemoteTrack,
	RemoteTrackPublication,
	Room,
	RoomEvent,
	Track,
	TrackPublication
} from '../../services/livekit';
import { safeJsonParse } from '../../utils/utils';
import { BroadcastStateService } from '../broadcast/broadcast-state.service';
import { ChatService } from '../chat/chat.service';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';
import { StreamLayoutStateService } from '../layout/stream-layout-state.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { ParticipantService } from '../participant/participant.service';
import { RecordingService } from '../recording/recording.service';
import { MeetingTranslateService } from '../translate/meeting-translate.service';
import { DialogService } from '../../../../../shared/services/dialog.service';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { MeetStorageService } from '../../../../../shared/services/storage.service';

export interface MeetingEventCallbacks {
	onRoomReconnecting: () => void;
	onRoomReconnected: () => void;
	onParticipantLeft: (event: ParticipantLeftEvent) => void;
}

/** A signal the Meet server sent this room over the data channel. */
export interface MeetSignal {
	topic: MeetSignalType;
	payload: MeetSignalPayload;
}

const isMeetSignalType = (topic: string | undefined): topic is MeetSignalType =>
	Object.values(MeetSignalType).includes(topic as MeetSignalType);

@Service()
export class MeetingEventsService {
	private readonly dialogService = inject(DialogService);
	private readonly broadcastState = inject(BroadcastStateService);
	private readonly chatService = inject(ChatService);
	private readonly libService = inject(MeetingUiConfigService);
	private readonly loggerSrv = inject(LoggerService);
	private readonly meetingLiveKitService = inject(MeetingLiveKitService);
	private readonly participantService = inject(ParticipantService);
	private readonly streamLayoutService = inject(StreamLayoutStateService);
	private readonly meetStorageService = inject(MeetStorageService);
	private readonly recordingService = inject(RecordingService);
	private readonly translateService = inject(MeetingTranslateService);
	private readonly log = this.loggerSrv.get('MeetingEventsService');
	private readonly _activeSpeakers = signal<Participant[]>([]);
	readonly activeSpeakers = this._activeSpeakers.asReadonly();
	private readonly meetSignals = new Subject<MeetSignal>();
	/**
	 * Every signal the Meet server sends this room, in arrival order, from the moment the room is
	 * bound: before it connects, so nothing the server sends on joining is missed.
	 */
	readonly meetSignals$ = this.meetSignals.asObservable();
	/**
	 * True while LiveKit is reconnecting. A full reconnect unwinds every remote participant with
	 * real ParticipantDisconnected events and re-adds them after Reconnected, so the auto-dock in
	 * {@link dockLocalCameraVideoWhenAlone} must not mistake that unwind for everyone leaving.
	 */
	private reconnectInProgress = false;

	bindRoom(room: Room, callbacks: MeetingEventCallbacks): void {
		this._activeSpeakers.set([]);
		this.reconnectInProgress = false;
		this.subscribeToEncryptionErrors(room);
		this.subscribeToActiveSpeakersChanged(room);
		this.subscribeToParticipantConnected(room);
		this.subscribeToParticipantChatReadChanged(room);
		this.subscribeToTrackPublished(room);
		this.subscribeToTrackSubscribed(room);
		this.subscribeToTrackUnpublished(room);
		this.subscribeToTrackUnsubscribed(room);
		this.subscribeToTrackMuteStateChanged(room);
		this.subscribeToLocalTrackPublished(room);
		this.subscribeToParticipantDisconnected(room);
		this.subscribeToParticipantNameChanged(room);
		this.subscribeToParticipantAttributesChanged(room);
		this.subscribeToDataMessage(room);
		this.subscribeToChat(room);
		this.subscribeToReconnection(room, callbacks);
		this.subscribeToConnectionQualityChanged(room);
	}

	private subscribeToEncryptionErrors(room: Room) {
		room.on(RoomEvent.EncryptionError, (error: Error, participant?: Participant) => {
			if (!participant) {
				this.log.w('Encryption error received without participant info:', error);
				return;
			}

			this.participantService.setEncryptionError(participant.sid, true);
		});
	}

	private subscribeToActiveSpeakersChanged(room: Room) {
		room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
			this._activeSpeakers.set(speakers);
			this.participantService.setSpeaking(speakers);
		});
	}

	private subscribeToParticipantConnected(room: Room) {
		room.on(RoomEvent.ParticipantConnected, (participant: RemoteParticipant) => {
			this.participantService.addRemoteParticipant(participant);

			if (MEET_CHAT_CHANNELS.some((channel) => chatAccessOfMetadata(channel, participant.metadata).read)) {
				void this.chatService.forwardUnconfirmedTo(participant.identity);
			}

			// Auto-float the local video the first time a remote participant joins, unless the user
			// has explicitly docked their tile before (persisted preference wins over the default).
			if (
				this.participantService.remoteParticipants().length === 1 &&
				this.meetStorageService.getLocalTileFloating() !== false
			) {
				this.streamLayoutService.floatLocalCameraVideo(this.participantService.localParticipant());
			}
		});
	}

	/**
	 * A participant who starts reading a chat during the meeting has not received the messages still unconfirmed, and one
	 * the media server stops listing as a reader of a chat never shows what was held for it.
	 */
	private subscribeToParticipantChatReadChanged(room: Room) {
		room.on(
			RoomEvent.ParticipantMetadataChanged,
			(previousMetadata: string | undefined, participant: Participant) => {
				const startsReading = MEET_CHAT_CHANNELS.some(
					(channel) =>
						!chatAccessOfMetadata(channel, previousMetadata).read &&
						chatAccessOfMetadata(channel, participant.metadata).read
				);

				if (participant.isLocal) {
					this.chatService.forgetHeldOfUnlistedChats();
				} else if (startsReading) {
					void this.chatService.forwardUnconfirmedTo(participant.identity);
				}
			}
		);
	}

	private subscribeToTrackPublished(room: Room) {
		room.on(RoomEvent.TrackPublished, (_publication: RemoteTrackPublication, participant: RemoteParticipant) => {
			this.participantService.addRemoteParticipant(participant);
		});
	}

	private subscribeToTrackSubscribed(room: Room) {
		room.on(
			RoomEvent.TrackSubscribed,
			(track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant) => {
				const isScreenTrack = track.source === Track.Source.ScreenShare;
				this.participantService.addRemoteParticipant(participant);

				if (isScreenTrack) {
					this.streamLayoutService.unpinAllStreams();
					this.streamLayoutService.toggleStreamPinned(track.sid);

					if (track.sid) {
						this.streamLayoutService.recordScreenSharePublication(track.sid, new Date().getTime());
					}
				}
			}
		);
	}

	private subscribeToTrackUnsubscribed(room: Room) {
		room.on(
			RoomEvent.TrackUnsubscribed,
			(track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant) => {
				this.log.d('TrackUnSubscribed', track, participant);
				const isScreenTrack = track.source === Track.Source.ScreenShare;

				if (isScreenTrack) {
					if (track.sid) {
						this.streamLayoutService.clearScreenSharePublication(track.sid);
					}

					this.streamLayoutService.unpinAllStreams();
					this.streamLayoutService.setLastScreenPinned();
				}

				if (track.sid) {
					this.participantService.removeRemoteParticipantTrack(participant, track.sid);
				}
			}
		);
	}

	private subscribeToTrackUnpublished(room: Room) {
		room.on(RoomEvent.TrackUnpublished, (_publication: RemoteTrackPublication, participant: RemoteParticipant) => {
			this.participantService.addRemoteParticipant(participant);
		});
	}

	private subscribeToTrackMuteStateChanged(room: Room) {
		room.on(RoomEvent.TrackMuted, (_publication: TrackPublication, participant: Participant) => {
			this.refreshParticipantState(participant);
		});

		room.on(RoomEvent.TrackUnmuted, (_publication: TrackPublication, participant: Participant) => {
			this.refreshParticipantState(participant);
		});
	}

	/**
	 * LiveKit renamed a participant server-side (e.g. via the server API). The name lives on the
	 * mutated-in-place LiveKit object, so bump the model for the reactive `name` getter to repaint.
	 */
	private subscribeToParticipantNameChanged(room: Room) {
		room.on(RoomEvent.ParticipantNameChanged, (_name: string, participant: Participant) => {
			this.refreshParticipantState(participant);
		});
	}

	/**
	 * The Meet server writes attributes (the raised hand) onto the LiveKit participant object, so the
	 * model is bumped for the reactive getters reading them to repaint.
	 */
	private subscribeToParticipantAttributesChanged(room: Room) {
		room.on(
			RoomEvent.ParticipantAttributesChanged,
			(_changedAttributes: Record<string, string>, participant: Participant) => {
				this.refreshParticipantState(participant);
			}
		);
	}

	/**
	 * Re-syncs the model wrapping the given LiveKit participant after an in-place mutation
	 * (mute state, name, …): the local model is bumped, a remote one is bumped through
	 * `addRemoteParticipant` (which also registers it if it was unknown).
	 */
	private refreshParticipantState(participant: Participant | RemoteParticipant | LocalParticipant) {
		if (!participant) return;

		if (participant.isLocal) {
			this.participantService.updateLocalParticipant();
			return;
		}

		this.participantService.addRemoteParticipant(participant as RemoteParticipant);
	}

	/**
	 * Keeps the local participant model in sync with its own track publications, which the layout
	 * reads through it: a local track can be (un)published out of band, so the model is bumped
	 * whenever a local publication changes.
	 */
	private subscribeToLocalTrackPublished(room: Room) {
		const bumpLocal = () => this.participantService.updateLocalParticipant();
		room.on(RoomEvent.LocalTrackPublished, bumpLocal);
		room.on(RoomEvent.LocalTrackUnpublished, bumpLocal);
	}

	private subscribeToParticipantDisconnected(room: Room) {
		room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
			this.participantService.removeRemoteParticipant(participant.sid);
			this.dockLocalCameraVideoWhenAlone();
		});
	}

	/**
	 * Docks the local floating video once the last remote participant is gone — unless the "leave"
	 * is part of a reconnect. The check is deferred a microtask because a first-attempt full
	 * reconnect unwinds the remote participants *before* emitting RoomEvent.Reconnecting, so at
	 * unwind time the flag may not be raised yet; by the time the microtask runs it always is.
	 */
	private dockLocalCameraVideoWhenAlone() {
		queueMicrotask(() => {
			if (this.reconnectInProgress) return;

			if (this.participantService.remoteParticipants().length === 0) {
				this.streamLayoutService.dockLocalCameraVideo(this.participantService.localParticipant());
			}
		});
	}

	private subscribeToDataMessage(room: Room) {
		room.on(
			RoomEvent.DataReceived,
			async (
				payload: Uint8Array,
				_participant?: RemoteParticipant,
				_kind?: DataPacket_Kind,
				topic?: string,
				encryptionType?: Encryption_Type,
				participantIdentity?: string
			) => {
				// Only the server may send Meet signals. The media server stamps every packet a participant
				// publishes, encrypted ones included, with their identity; its own carry none and are never
				// encrypted. Nothing else a participant publishes is read: chat travels as a text stream.
				if (participantIdentity || encryptionType !== Encryption_Type.NONE) {
					if (isMeetSignalType(topic)) {
						this.log.w(`Discarding '${topic}' data not sent by the server`, participantIdentity);
					}

					return;
				}

				try {
					const rawText = new TextDecoder().decode(payload);
					this.log.d('DataReceived (raw)', { topic });

					const eventMessage = safeJsonParse(rawText);

					if (!eventMessage) {
						this.log.w('Discarding data: malformed JSON', rawText);
						return;
					}

					this.log.d(`Data event received: ${topic}`);
					this.handleDataEvent(topic, eventMessage);
				} catch (err) {
					this.log.e('Unhandled error processing DataReceived', err);
				}
			}
		);
	}

	/**
	 * Chat travels as text streams, not as data packets: in an encrypted room a packet hides its recipients
	 * from the media server, which then delivers it to everyone, while a stream keeps them visible. A message,
	 * a reaction to one, an edit of one, a deletion of one and whether someone is typing have a topic each.
	 */
	private subscribeToChat(room: Room) {
		for (const channel of MEET_CHAT_CHANNELS) {
			this.onChatStream(
				room,
				channel,
				ChatTopicKind.MESSAGE,
				MAX_CHAT_MESSAGE_LENGTH,
				(text, sender, attributes, streamDate) =>
					this.chatService.addRemoteMessage(text, sender, attributes, streamDate, channel)
			);
			this.onChatStream(
				room,
				channel,
				ChatTopicKind.REACTION,
				MAX_CHAT_REACTION_LENGTH,
				(text, sender, attributes) =>
					this.chatService.addRemoteReaction(
						safeJsonParse(text),
						sender,
						attributes?.[MeetChatStreamAttribute.FORWARDED] === 'true',
						channel
					)
			);
			this.onChatStream(
				room,
				channel,
				ChatTopicKind.EDIT,
				MAX_CHAT_EDIT_LENGTH,
				(text, sender, attributes, streamDate) =>
					this.chatService.addRemoteEdit(
						safeJsonParse(text),
						sender,
						attributes?.[MeetChatStreamAttribute.FORWARDED] === 'true',
						streamDate,
						channel
					)
			);
			this.onChatStream(
				room,
				channel,
				ChatTopicKind.DELETE,
				MAX_CHAT_DELETE_LENGTH,
				(text, sender, attributes, streamDate) =>
					this.chatService.addRemoteDelete(
						safeJsonParse(text),
						sender,
						attributes?.[MeetChatStreamAttribute.FORWARDED] === 'true',
						streamDate,
						channel
					)
			);
			this.onChatStream(room, channel, ChatTopicKind.TYPING, MAX_CHAT_TYPING_LENGTH, (text, sender) =>
				this.chatService.addRemoteTyping(safeJsonParse(text), sender, channel)
			);
		}
	}

	/**
	 * Hands a chat stream to the chat, unless it comes from a participant the media server's metadata does not let
	 * write in the chat: the media server cannot tell the chats apart in an encrypted meeting, so a reader of the
	 * moderators chat discards here what a speaker sent to it. The sender is the identity the media server names.
	 */
	private onChatStream(
		room: Room,
		channel: MeetChatChannel,
		kind: ChatTopicKind,
		maxLength: number,
		handle: (
			text: string,
			sender: ParticipantModel,
			attributes: Record<string, string> | undefined,
			streamDate: number
		) => void
	) {
		const topic = chatTopicOf(channel, kind);

		room.registerTextStreamHandler(topic, async (reader, { identity }) => {
			const sender = this.chatSenderOf(room, identity);

			if (!sender) {
				this.log.w(`Discarding '${topic}' from unknown participant`, identity);
				return;
			}

			if (channel !== 'all' && !sender.chatAccessIn(channel).write) {
				this.log.w(`Discarding '${topic}' from a participant who may not write in that chat`, identity);
				return;
			}

			try {
				let text = '';

				for await (const chunk of reader) {
					text += chunk;

					if (text.length > maxLength) {
						this.log.w(`Discarding '${topic}' over the length limit`, identity);
						return;
					}
				}

				handle(text, sender, reader.info.attributes, reader.info.timestamp);
			} catch (err) {
				this.log.e(`Unhandled error processing '${topic}'`, err);
			}
		});
	}

	/** A participant already in the room when this one joined can send before the participant list is filled in. */
	private chatSenderOf(room: Room, identity: string): ParticipantModel | undefined {
		const remote = room.remoteParticipants.get(identity);

		if (remote && !this.participantService.getRemoteParticipantByIdentity(identity)) {
			this.participantService.addRemoteParticipant(remote);
		}

		return this.participantService.getRemoteParticipantByIdentity(identity);
	}

	private handleDataEvent(topic: string | undefined, event: unknown) {
		if (!isMeetSignalType(topic)) return;

		if (topic === MeetSignalType.MEET_RECORDING_UPDATED) {
			this.handleRecordingUpdated(event as MeetRecordingUpdatedPayload);
		} else if (topic === MeetSignalType.MEET_BROADCAST_UPDATED) {
			this.broadcastState.setBroadcast((event as MeetBroadcastUpdatedPayload).broadcast);
		} else if (
			topic === MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE ||
			topic === MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_MESSAGE
		) {
			this.chatService.addSystemMessage(event as MeetChatMessage);
		} else if (
			topic === MeetSignalType.MEET_CHAT_SYSTEM_DELETE ||
			topic === MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_DELETE
		) {
			this.chatService.addSystemDelete(event as MeetChatMessage);
		} else if (
			topic === MeetSignalType.MEET_CHAT_SYSTEM_FILE_DELETE ||
			topic === MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_FILE_DELETE
		) {
			this.chatService.addSystemFileDelete(event as MeetChatSystemFileDeletePayload);
		}

		this.meetSignals.next({ topic, payload: event as MeetSignalPayload });
	}

	private handleRecordingUpdated(event: MeetRecordingUpdatedPayload): void {
		const { recording } = event;

		switch (recording.status) {
			case MeetRecordingStatus.STARTING:
				this.recordingService.setRecordingStarting(recording.recordingId);
				break;
			case MeetRecordingStatus.ACTIVE:
				this.recordingService.setRecordingStarted(recording.recordingId, recording.startDate ?? Date.now());
				break;
			case MeetRecordingStatus.ENDING:
				this.recordingService.setRecordingStopping();
				break;
			case MeetRecordingStatus.COMPLETE:
			case MeetRecordingStatus.ABORTED:
				this.recordingService.setRecordingStopped();
				break;
			case MeetRecordingStatus.FAILED:
			case MeetRecordingStatus.LIMIT_REACHED:
				this.recordingService.setRecordingFailed(recording.error ?? recording.details ?? 'Recording failed');
				break;
			default:
				break;
		}
	}

	private subscribeToReconnection(room: Room, callbacks: MeetingEventCallbacks) {
		// A resume-type reconnect starts here (transparent to the user, so no dialog), and can
		// escalate to the full reconnect that unwinds the remote participants.
		room.on(RoomEvent.SignalReconnecting, () => {
			this.reconnectInProgress = true;
			this.chatService.connectionLost();
		});

		room.on(RoomEvent.Reconnecting, () => {
			this.reconnectInProgress = true;
			this.chatService.connectionLost();
			this.log.w('Connection lost: Reconnecting');
			this.dialogService.showBlockingDialog({
				title: this.translateService.translate('ERRORS.CONNECTION'),
				message: this.translateService.translate('ERRORS.RECONNECT')
			});
			callbacks.onRoomReconnecting();
		});

		room.on(RoomEvent.Reconnected, () => {
			this.log.w('Connection lost: Reconnected');
			this.dialogService.closeBlockingDialog();
			void this.chatService.connectionRestored();
			// LiveKit replays the ParticipantConnected events buffered during the reconnect
			// synchronously right after this event, so release the flag one microtask later and
			// only then re-evaluate whether the local video is truly alone (everyone may have
			// left for good while the connection was down).
			queueMicrotask(() => {
				this.reconnectInProgress = false;
			});
			this.dockLocalCameraVideoWhenAlone();
			callbacks.onRoomReconnected();
		});

		room.on(RoomEvent.Disconnected, async (reason: DisconnectReason | undefined) => {
			this.reconnectInProgress = false;
			this._activeSpeakers.set([]);
			this.recordingService.setRecordingStopped();
			this.broadcastState.reset();
			this.dialogService.closeBlockingDialog();
			const participantLeftEvent: ParticipantLeftEvent = {
				roomName: this.meetingLiveKitService.getRoomName(),
				participantName: this.participantService.getMyName() || '',
				identity: this.participantService.getMyIdentity() || '',
				reason: ParticipantLeftReason.NETWORK_DISCONNECT
			};

			// The reason is what matters: it travels in the event and the end-meeting page turns it into
			// the message the participant actually sees.
			switch (reason) {
				case DisconnectReason.CLIENT_INITIATED:
					if (!this.meetingLiveKitService.shouldHandleClientInitiatedDisconnectEvent) return;

					participantLeftEvent.reason = ParticipantLeftReason.LEAVE;
					break;
				case DisconnectReason.DUPLICATE_IDENTITY:
					participantLeftEvent.reason = ParticipantLeftReason.DUPLICATE_IDENTITY;
					break;
				case DisconnectReason.SERVER_SHUTDOWN:
					participantLeftEvent.reason = ParticipantLeftReason.SERVER_SHUTDOWN;
					break;
				case DisconnectReason.PARTICIPANT_REMOVED:
					participantLeftEvent.reason = ParticipantLeftReason.PARTICIPANT_REMOVED;
					break;
				case DisconnectReason.ROOM_DELETED:
					participantLeftEvent.reason = ParticipantLeftReason.ROOM_DELETED;
					break;
				case DisconnectReason.SIGNAL_CLOSE:
					participantLeftEvent.reason = ParticipantLeftReason.SIGNAL_CLOSE;
					break;
				default:
					participantLeftEvent.reason = ParticipantLeftReason.OTHER;
					break;
			}

			this.log.d('Participant disconnected', participantLeftEvent);
			callbacks.onParticipantLeft(participantLeftEvent);
		});
	}

	private subscribeToConnectionQualityChanged(room: Room) {
		room.on(RoomEvent.ConnectionQualityChanged, (quality: ConnectionQuality, participant: Participant) => {
			const previousQuality = this.participantService.getConnectionQuality(participant.sid);

			if (previousQuality === quality) {
				return;
			}

			this.participantService.setConnectionQuality(participant.sid, quality);
		});
	}
}
