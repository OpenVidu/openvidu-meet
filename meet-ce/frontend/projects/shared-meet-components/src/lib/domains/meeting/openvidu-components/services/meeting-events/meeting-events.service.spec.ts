import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
	MeetBroadcastStatus,
	MeetParticipantMediaMutedPayload,
	MeetParticipantType,
	MeetRecordingStatus,
	MeetSignalType
} from '@openvidu-meet/typings';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import {
	MAX_CHAT_DELETE_LENGTH,
	MAX_CHAT_EDIT_LENGTH,
	MAX_CHAT_MESSAGE_LENGTH,
	MAX_CHAT_REACTION_LENGTH,
	MAX_CHAT_TYPING_LENGTH
} from '../../models/chat.model';
import { ChatTopicKind, chatTopicOf } from '../../models/data-topic.model';
import { ParticipantModel } from '../../models/participant.model';
import { ConnectionQuality, Encryption_Type, RemoteParticipant, Room, RoomEvent, Track } from '../../services/livekit';
import { DialogService } from '../../../../../shared/services/dialog.service';
import { BroadcastStateService } from '../broadcast/broadcast-state.service';
import { ChatService } from '../chat/chat.service';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';
import { E2eeService } from '../e2ee/e2ee.service';
import { StreamLayoutStateService } from '../layout/stream-layout-state.service';
import { LocalMediaService } from '../local-media/local-media.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { ParticipantService } from '../participant/participant.service';
import { RecordingService } from '../recording/recording.service';
import { MeetingTranslateService } from '../translate/meeting-translate.service';
import { MeetingEventCallbacks, MeetingEventsService, MeetSignal } from './meeting-events.service';

const chatServiceSpy = () =>
	jasmine.createSpyObj<ChatService>('ChatService', [
		'addRemoteMessage',
		'addRemoteReaction',
		'addRemoteEdit',
		'addRemoteDelete',
		'addRemoteTyping',
		'addSystemMessage',
		'addSystemDelete',
		'addSystemFileDelete',
		'forwardUnconfirmedTo',
		'forgetHeldOfUnlistedChats',
		'connectionLost',
		'connectionRestored'
	]);

class LoggerServiceStub {
	get() {
		return { d: () => {}, w: () => {}, e: () => {} };
	}
}

/** The time the header of a chat stream carries. */
const STREAM_DATE = 1_790_000_000_000;

type ChatStream = AsyncIterable<string> & { info: { attributes?: Record<string, string>; timestamp: number } };

describe('MeetingEventsService', () => {
	let service: MeetingEventsService;
	let chatService: jasmine.SpyObj<ChatService>;
	let recordingService: jasmine.SpyObj<RecordingService>;
	let broadcastState: jasmine.SpyObj<BroadcastStateService>;
	let onData: (
		payload: Uint8Array,
		participant?: unknown,
		kind?: unknown,
		topic?: string,
		encryptionType?: Encryption_Type,
		participantIdentity?: string
	) => Promise<void>;
	let onChat: (reader: ChatStream, sender: { identity: string }) => Promise<void>;
	let onReaction: (reader: ChatStream, sender: { identity: string }) => Promise<void>;
	let onEdit: (reader: ChatStream, sender: { identity: string }) => Promise<void>;
	let onDelete: (reader: ChatStream, sender: { identity: string }) => Promise<void>;
	/** The handler of each chat topic the service registered. */
	let streams: Map<string, (reader: ChatStream, sender: { identity: string }) => Promise<void>>;

	/** What the media server's metadata says a participant may do in each chat. */
	const access = (writesModeratorsChat: boolean) => (channel: string) => ({
		read: channel === 'all' || writesModeratorsChat,
		write: channel === 'all' || writesModeratorsChat
	});
	const storedParticipant = {
		sid: 'sid1',
		identity: 'speaker1',
		name: 'Speaker 1',
		type: MeetParticipantType.USER,
		chatAccessIn: access(false)
	};
	const presentAtJoin = {
		sid: 'sid2',
		identity: 'speaker2',
		name: 'Speaker 2',
		type: MeetParticipantType.USER,
		chatAccessIn: access(false)
	};
	let roster: (typeof storedParticipant)[];

	type Packet = { identity?: string; encryptionType?: Encryption_Type; listedSender?: { sid: string } };

	const fromServer: Packet = { encryptionType: Encryption_Type.NONE };
	const fromListedParticipant: Packet = {
		identity: storedParticipant.identity,
		encryptionType: Encryption_Type.NONE,
		listedSender: storedParticipant
	};

	function receive(topic: string, payload: object, { identity, encryptionType, listedSender }: Packet = fromServer) {
		return onData(
			new TextEncoder().encode(JSON.stringify(payload)),
			listedSender,
			undefined,
			topic,
			encryptionType,
			identity
		);
	}

	beforeEach(() => {
		chatService = chatServiceSpy();
		streams = new Map();
		roster = [storedParticipant];
		recordingService = jasmine.createSpyObj<RecordingService>('RecordingService', [
			'setRecordingStarting',
			'setRecordingStarted',
			'setRecordingStopping',
			'setRecordingStopped',
			'setRecordingFailed'
		]);
		broadcastState = jasmine.createSpyObj<BroadcastStateService>('BroadcastStateService', ['setBroadcast']);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				MeetingEventsService,
				{ provide: LoggerService, useClass: LoggerServiceStub },
				{ provide: ChatService, useValue: chatService },
				{ provide: RecordingService, useValue: recordingService },
				{ provide: BroadcastStateService, useValue: broadcastState },
				{
					provide: ParticipantService,
					useValue: {
						getRemoteParticipantByIdentity: (identity: string) =>
							roster.find((participant) => participant.identity === identity),
						addRemoteParticipant: (participant: typeof storedParticipant) => roster.push(participant)
					}
				},
				{ provide: DialogService, useValue: {} },
				{ provide: MeetingUiConfigService, useValue: {} },
				{ provide: MeetingLiveKitService, useValue: {} },
				{ provide: StreamLayoutStateService, useValue: {} },
				{ provide: MeetingTranslateService, useValue: {} },
				{ provide: MeetStorageService, useValue: { getLocalTileFloating: () => null } }
			]
		});

		service = TestBed.inject(MeetingEventsService);
		const room = {
			remoteParticipants: new Map([[presentAtJoin.identity, presentAtJoin]]),
			on(event: string, handler: (...args: never[]) => void) {
				if (event === RoomEvent.DataReceived) onData = handler as typeof onData;

				return room;
			},
			registerTextStreamHandler(topic: string, handler: typeof onChat) {
				streams.set(topic, handler);
			}
		};
		service.bindRoom(room as never, {
			onRoomReconnecting: () => {},
			onRoomReconnected: () => {},
			onParticipantLeft: () => {}
		});
		onChat = streams.get(chatTopicOf('all', ChatTopicKind.MESSAGE))!;
		onReaction = streams.get(chatTopicOf('all', ChatTopicKind.REACTION))!;
		onEdit = streams.get(chatTopicOf('all', ChatTopicKind.EDIT))!;
		onDelete = streams.get(chatTopicOf('all', ChatTopicKind.DELETE))!;
	});

	describe('data message sender', () => {
		const recordingUpdate = {
			roomId: 'room1',
			recording: { recordingId: 'rec1', status: MeetRecordingStatus.COMPLETE },
			timestamp: 0
		};

		it('drives the recording indicator from a server-sent recording update', async () => {
			await receive(MeetSignalType.MEET_RECORDING_UPDATED, recordingUpdate);

			expect(recordingService.setRecordingStopped).toHaveBeenCalled();
		});

		// A participant allowed to chat can publish on any topic: the recording indicator must not be
		// steerable by a forged packet.
		it('ignores a recording update relayed from a participant', async () => {
			await receive(MeetSignalType.MEET_RECORDING_UPDATED, recordingUpdate, fromListedParticipant);

			expect(recordingService.setRecordingStopped).not.toHaveBeenCalled();
		});

		it('relays a server-sent signal to its subscribers, recording updates included', async () => {
			const relayed: MeetSignal[] = [];
			service.meetSignals$.subscribe((meetSignal) => relayed.push(meetSignal));
			const mute: MeetParticipantMediaMutedPayload = {
				roomId: 'room1',
				media: { audioActive: false },
				timestamp: 0
			};

			await receive(MeetSignalType.MEET_RECORDING_UPDATED, recordingUpdate);
			await receive(MeetSignalType.MEET_PARTICIPANT_MEDIA_MUTED, mute);

			expect(relayed).toEqual([
				{ topic: MeetSignalType.MEET_RECORDING_UPDATED, payload: recordingUpdate as never },
				{ topic: MeetSignalType.MEET_PARTICIPANT_MEDIA_MUTED, payload: mute }
			]);
		});

		// `participantMute` is the only thing standing between a speaker and everyone's microphone.
		it('does not relay a signal a participant forged', async () => {
			const relayed: MeetSignal[] = [];
			service.meetSignals$.subscribe((meetSignal) => relayed.push(meetSignal));

			await receive(
				MeetSignalType.MEET_PARTICIPANT_MEDIA_MUTED,
				{ roomId: 'room1', media: { audioActive: false }, timestamp: 0 },
				fromListedParticipant
			);

			expect(relayed).toEqual([]);
		});

		// The receiver lists a participant only once it has learned of them, which is no guarantee for a sender
		// that has just connected.
		it('ignores a signal from a participant the receiver does not list yet', async () => {
			await receive(MeetSignalType.MEET_RECORDING_UPDATED, recordingUpdate, {
				identity: 'newcomer',
				encryptionType: Encryption_Type.NONE
			});

			expect(recordingService.setRecordingStopped).not.toHaveBeenCalled();
		});

		it('ignores an encrypted signal, whether or not it names a sender', async () => {
			await receive(MeetSignalType.MEET_RECORDING_UPDATED, recordingUpdate, {
				identity: 'newcomer',
				encryptionType: Encryption_Type.GCM
			});
			await receive(MeetSignalType.MEET_RECORDING_UPDATED, recordingUpdate, {
				encryptionType: Encryption_Type.GCM
			});

			expect(recordingService.setRecordingStopped).not.toHaveBeenCalled();
		});

		it('ignores a signal that does not say whether it is encrypted', async () => {
			await receive(MeetSignalType.MEET_RECORDING_UPDATED, recordingUpdate, {});

			expect(recordingService.setRecordingStopped).not.toHaveBeenCalled();
		});

		it('does not relay chat or unknown topics', async () => {
			const relayed: MeetSignal[] = [];
			service.meetSignals$.subscribe((meetSignal) => relayed.push(meetSignal));

			await receive(chatTopicOf('all', ChatTopicKind.MESSAGE), { message: 'hello' }, fromListedParticipant);
			await receive('something_else', { message: 'hello' });

			expect(relayed).toEqual([]);
		});

		const broadcastUpdate = {
			roomId: 'room1',
			broadcast: { broadcastId: 'bc1', status: MeetBroadcastStatus.ACTIVE },
			timestamp: 0
		};

		it('drives the LIVE indicator from a server-sent broadcast update', async () => {
			await receive(MeetSignalType.MEET_BROADCAST_UPDATED, broadcastUpdate);

			expect(broadcastState.setBroadcast).toHaveBeenCalledWith(jasmine.objectContaining({ broadcastId: 'bc1' }));
		});

		it('ignores a broadcast update relayed from a participant', async () => {
			await receive(MeetSignalType.MEET_BROADCAST_UPDATED, broadcastUpdate, fromListedParticipant);

			expect(broadcastState.setBroadcast).not.toHaveBeenCalled();
		});

		it('ignores a chat packet relayed from a participant', async () => {
			await receive(chatTopicOf('all', ChatTopicKind.MESSAGE), { message: 'hello' }, fromListedParticipant);

			expect(chatService.addRemoteMessage).not.toHaveBeenCalled();
		});
	});

	it('hands the chat a system message the server sends', async () => {
		const message = { messageId: 's1', text: 'The session ends in 5 minutes', sender: { type: 'system' } };

		await receive(MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE, message);

		expect(chatService.addSystemMessage).toHaveBeenCalledOnceWith(message as never);
	});

	it('hands the chat a system message the server sends to the moderators chat', async () => {
		const message = {
			messageId: 's2',
			text: 'A moderator note',
			channel: 'moderators',
			sender: { type: 'system' }
		};

		await receive(MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_MESSAGE, message);

		expect(chatService.addSystemMessage).toHaveBeenCalledOnceWith(message as never);
	});

	it('ignores a moderators system message relayed from a participant', async () => {
		await receive(
			MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_MESSAGE,
			{ messageId: 's2', text: 'fake', channel: 'moderators', sender: { type: 'system' } },
			fromListedParticipant
		);

		expect(chatService.addSystemMessage).not.toHaveBeenCalled();
	});

	it('ignores a system message relayed from a participant', async () => {
		await receive(
			MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE,
			{ messageId: 's1', text: 'fake', sender: { type: 'system' } },
			fromListedParticipant
		);

		expect(chatService.addSystemMessage).not.toHaveBeenCalled();
	});

	[MeetSignalType.MEET_CHAT_SYSTEM_DELETE, MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_DELETE].forEach((topic) => {
		const deleted = {
			messageId: 'alice:m1',
			channel: 'all',
			text: '',
			sender: { participantIdentity: 'alice', participantName: 'Alice', type: 'user' },
			deletedBy: { type: 'system' },
			deleteDate: 2
		};

		it(`hands the chat a deletion the server sends on ${topic}`, async () => {
			await receive(topic, deleted);

			expect(chatService.addSystemDelete).toHaveBeenCalledOnceWith(deleted as never);
		});

		it(`ignores a deletion on ${topic} relayed from a participant`, async () => {
			await receive(topic, deleted, fromListedParticipant);

			expect(chatService.addSystemDelete).not.toHaveBeenCalled();
		});
	});

	[MeetSignalType.MEET_CHAT_SYSTEM_FILE_DELETE, MeetSignalType.MEET_CHAT_MODERATORS_SYSTEM_FILE_DELETE].forEach(
		(topic) => {
			const deleted = {
				roomId: 'room1',
				messageId: 'alice:m1',
				channel: 'all',
				sender: { participantIdentity: 'alice', participantName: 'Alice', type: 'user' },
				fileId: 'f1',
				deleteDate: 2
			};

			it(`hands the chat a file deletion the server sends on ${topic}`, async () => {
				await receive(topic, deleted);

				expect(chatService.addSystemFileDelete).toHaveBeenCalledOnceWith(deleted as never);
			});

			it(`ignores a file deletion on ${topic} relayed from a participant`, async () => {
				await receive(topic, deleted, fromListedParticipant);

				expect(chatService.addSystemFileDelete).not.toHaveBeenCalled();
			});
		}
	);

	describe('chat stream', () => {
		const streamWith = (attributes: Record<string, string> | undefined, ...chunks: string[]): ChatStream => ({
			info: { attributes, timestamp: STREAM_DATE },
			async *[Symbol.asyncIterator]() {
				yield* chunks;
			}
		});
		const stream = (...chunks: string[]) => streamWith(undefined, ...chunks);

		it('delivers a chat message from a participant of the meeting, whole', async () => {
			await onChat(stream('hel', 'lo'), { identity: storedParticipant.identity });

			expect(chatService.addRemoteMessage).toHaveBeenCalledOnceWith(
				'hello',
				storedParticipant,
				undefined,
				STREAM_DATE,
				'all'
			);
		});

		it('delivers the attributes the sender set on the message with it', async () => {
			const attributes = { 'meet.messageId': 'id-1', 'meet.forwarded': 'true' };

			await onChat(streamWith(attributes, 'hello'), { identity: storedParticipant.identity });

			expect(chatService.addRemoteMessage).toHaveBeenCalledOnceWith(
				'hello',
				storedParticipant,
				attributes,
				STREAM_DATE,
				'all'
			);
		});

		it('delivers a chat message from a participant who was in the room before the roster lists them', async () => {
			await onChat(stream('hello'), { identity: presentAtJoin.identity });

			expect(roster).toContain(presentAtJoin);
			expect(chatService.addRemoteMessage).toHaveBeenCalledOnceWith(
				'hello',
				presentAtJoin,
				undefined,
				STREAM_DATE,
				'all'
			);
		});

		it('discards a chat message from a participant that is not in the roster', async () => {
			await onChat(stream('hello'), { identity: 'unknown' });

			expect(chatService.addRemoteMessage).not.toHaveBeenCalled();
		});

		it('discards a chat message longer than the chat accepts', async () => {
			await onChat(stream('a'.repeat(MAX_CHAT_MESSAGE_LENGTH), 'a'), { identity: storedParticipant.identity });

			expect(chatService.addRemoteMessage).not.toHaveBeenCalled();
		});

		it('delivers a chat message of exactly the length the chat accepts', async () => {
			await onChat(stream('a'.repeat(MAX_CHAT_MESSAGE_LENGTH)), { identity: storedParticipant.identity });

			expect(chatService.addRemoteMessage).toHaveBeenCalledTimes(1);
		});

		describe('moderators chat', () => {
			const moderator = { ...storedParticipant, identity: 'mod1', name: 'Moderator', chatAccessIn: access(true) };
			const streamOf = (kind: ChatTopicKind) => streams.get(chatTopicOf('moderators', kind))!;
			const reaction = JSON.stringify({ messageId: 'm1', sender: 'alice', reaction: 'thumbs_up', remove: false });
			const edit = JSON.stringify({ messageId: 'm1', text: 'see you at 6' });
			const deletion = JSON.stringify({ messageId: 'm1', sender: 'alice' });

			beforeEach(() => roster.push(moderator));

			it('delivers a message from a participant who may write in it, with the chat it names', async () => {
				await streamOf(ChatTopicKind.MESSAGE)(stream('hello'), { identity: moderator.identity });

				expect(chatService.addRemoteMessage).toHaveBeenCalledOnceWith(
					'hello',
					moderator,
					undefined,
					STREAM_DATE,
					'moderators'
				);
			});

			it('delivers a reaction, an edit and a deletion with the chat they name', async () => {
				await streamOf(ChatTopicKind.REACTION)(stream(reaction), { identity: moderator.identity });
				await streamOf(ChatTopicKind.EDIT)(stream(edit), { identity: moderator.identity });
				await streamOf(ChatTopicKind.DELETE)(stream(deletion), { identity: moderator.identity });

				expect(chatService.addRemoteReaction).toHaveBeenCalledOnceWith(
					JSON.parse(reaction),
					moderator,
					false,
					'moderators'
				);
				expect(chatService.addRemoteEdit).toHaveBeenCalledOnceWith(
					JSON.parse(edit),
					moderator,
					false,
					STREAM_DATE,
					'moderators'
				);
				expect(chatService.addRemoteDelete).toHaveBeenCalledOnceWith(
					JSON.parse(deletion),
					moderator,
					false,
					STREAM_DATE,
					'moderators'
				);
			});

			it('discards what a participant who may not write in it sends, whatever the kind', async () => {
				const speaker = { identity: storedParticipant.identity };

				await streamOf(ChatTopicKind.MESSAGE)(stream('hello'), speaker);
				await streamOf(ChatTopicKind.REACTION)(stream(reaction), speaker);
				await streamOf(ChatTopicKind.EDIT)(stream(edit), speaker);
				await streamOf(ChatTopicKind.DELETE)(stream(deletion), speaker);

				expect(chatService.addRemoteMessage).not.toHaveBeenCalled();
				expect(chatService.addRemoteReaction).not.toHaveBeenCalled();
				expect(chatService.addRemoteEdit).not.toHaveBeenCalled();
				expect(chatService.addRemoteDelete).not.toHaveBeenCalled();
			});

			it('takes the sender from the identity the media server names, never from the text', async () => {
				const forged = JSON.stringify({ messageId: 'm1', sender: moderator.identity, text: 'hi' });

				await streamOf(ChatTopicKind.EDIT)(stream(forged), { identity: storedParticipant.identity });

				expect(chatService.addRemoteEdit).not.toHaveBeenCalled();
			});

			it('delivers a typing notice from a participant who may write in it, and discards one from a participant who may not', async () => {
				const typing = streamOf(ChatTopicKind.TYPING);

				await typing(stream('{"typing":true}'), { identity: moderator.identity });
				await typing(stream('{"typing":true}'), { identity: storedParticipant.identity });

				expect(chatService.addRemoteTyping).toHaveBeenCalledOnceWith({ typing: true }, moderator, 'moderators');
			});

			it('does not deliver a message of the chat with everyone as one of the moderators chat', async () => {
				await onChat(stream('hello'), { identity: moderator.identity });

				expect(chatService.addRemoteMessage).toHaveBeenCalledOnceWith(
					'hello',
					moderator,
					undefined,
					STREAM_DATE,
					'all'
				);
			});
		});

		describe('reactions', () => {
			const body = JSON.stringify({ messageId: 'm1', sender: 'alice', reaction: 'thumbs_up', remove: false });

			it('delivers a reaction change from a participant of the meeting, parsed, with who sent it', async () => {
				await onReaction(stream(body.slice(0, 10), body.slice(10)), { identity: storedParticipant.identity });

				expect(chatService.addRemoteReaction).toHaveBeenCalledOnceWith(
					JSON.parse(body),
					storedParticipant,
					false,
					'all'
				);
			});

			it('delivers it as forwarded when the sender marked it so', async () => {
				await onReaction(streamWith({ 'meet.forwarded': 'true' }, body), {
					identity: storedParticipant.identity
				});

				expect(chatService.addRemoteReaction).toHaveBeenCalledOnceWith(
					JSON.parse(body),
					storedParticipant,
					true,
					'all'
				);
			});

			it('delivers text that is not JSON for the chat to drop', async () => {
				await onReaction(stream('thumbs up'), { identity: storedParticipant.identity });

				expect(chatService.addRemoteReaction).toHaveBeenCalledOnceWith(null, storedParticipant, false, 'all');
			});

			it('discards a reaction from a participant that is not in the roster', async () => {
				await onReaction(stream(body), { identity: 'unknown' });

				expect(chatService.addRemoteReaction).not.toHaveBeenCalled();
			});

			it('discards a reaction longer than a change can be', async () => {
				await onReaction(stream('a'.repeat(MAX_CHAT_REACTION_LENGTH), 'a'), {
					identity: storedParticipant.identity
				});

				expect(chatService.addRemoteReaction).not.toHaveBeenCalled();
			});

			it('does not deliver it as a chat message', async () => {
				await onReaction(stream(body), { identity: storedParticipant.identity });

				expect(chatService.addRemoteMessage).not.toHaveBeenCalled();
			});
		});

		describe('edits', () => {
			const body = JSON.stringify({ messageId: 'm1', text: 'see you at 6' });

			it('delivers an edit from a participant of the meeting, parsed, with who sent it', async () => {
				await onEdit(stream(body.slice(0, 10), body.slice(10)), { identity: storedParticipant.identity });

				expect(chatService.addRemoteEdit).toHaveBeenCalledOnceWith(
					JSON.parse(body),
					storedParticipant,
					false,
					STREAM_DATE,
					'all'
				);
			});

			it('delivers it as forwarded when the sender marked it so', async () => {
				await onEdit(streamWith({ 'meet.forwarded': 'true' }, body), { identity: storedParticipant.identity });

				expect(chatService.addRemoteEdit).toHaveBeenCalledOnceWith(
					JSON.parse(body),
					storedParticipant,
					true,
					STREAM_DATE,
					'all'
				);
			});

			it('delivers text that is not JSON for the chat to drop', async () => {
				await onEdit(stream('see you at 6'), { identity: storedParticipant.identity });

				expect(chatService.addRemoteEdit).toHaveBeenCalledOnceWith(
					null,
					storedParticipant,
					false,
					STREAM_DATE,
					'all'
				);
			});

			it('discards an edit from a participant that is not in the roster', async () => {
				await onEdit(stream(body), { identity: 'unknown' });

				expect(chatService.addRemoteEdit).not.toHaveBeenCalled();
			});

			it('delivers an edit with a text of 500 characters and 50 mentions, whose stream is longer than a message and its mentions', async () => {
				const mentions = Array.from({ length: 50 }, (_, i) => ({
					type: 'participant',
					participantIdentity: `p${i}`,
					participantName: 'n'.repeat(100)
				}));
				const longBody = JSON.stringify({ messageId: 'm1', text: 'a'.repeat(500), mentions });

				await onEdit(stream(longBody), { identity: storedParticipant.identity });

				expect(chatService.addRemoteEdit).toHaveBeenCalledOnceWith(
					JSON.parse(longBody),
					storedParticipant,
					false,
					STREAM_DATE,
					'all'
				);
			});

			it('discards an edit longer than one can be', async () => {
				await onEdit(stream('a'.repeat(MAX_CHAT_EDIT_LENGTH), 'a'), { identity: storedParticipant.identity });

				expect(chatService.addRemoteEdit).not.toHaveBeenCalled();
			});

			it('does not deliver it as a chat message or a reaction', async () => {
				await onEdit(stream(body), { identity: storedParticipant.identity });

				expect(chatService.addRemoteMessage).not.toHaveBeenCalled();
				expect(chatService.addRemoteReaction).not.toHaveBeenCalled();
			});
		});

		describe('typing', () => {
			const onTyping = (...args: Parameters<typeof onChat>) => streams.get('chat.all.typing')!(...args);

			it('delivers whether a participant of the meeting is typing, parsed, with who it is', async () => {
				await onTyping(stream('{"typing":', 'false}'), { identity: storedParticipant.identity });

				expect(chatService.addRemoteTyping).toHaveBeenCalledOnceWith(
					{ typing: false },
					storedParticipant,
					'all'
				);
			});

			it('delivers text that is not JSON for the chat to drop', async () => {
				await onTyping(stream('typing'), { identity: storedParticipant.identity });

				expect(chatService.addRemoteTyping).toHaveBeenCalledOnceWith(null, storedParticipant, 'all');
			});

			it('discards a notice from a participant that is not in the roster', async () => {
				await onTyping(stream('{"typing":true}'), { identity: 'unknown' });

				expect(chatService.addRemoteTyping).not.toHaveBeenCalled();
			});

			it('discards a notice longer than one can be', async () => {
				await onTyping(stream('a'.repeat(MAX_CHAT_TYPING_LENGTH), 'a'), {
					identity: storedParticipant.identity
				});

				expect(chatService.addRemoteTyping).not.toHaveBeenCalled();
			});

			it('does not deliver it as a chat message, a reaction, an edit or a deletion', async () => {
				await onTyping(stream('{"typing":true}'), { identity: storedParticipant.identity });

				expect(chatService.addRemoteMessage).not.toHaveBeenCalled();
				expect(chatService.addRemoteReaction).not.toHaveBeenCalled();
				expect(chatService.addRemoteEdit).not.toHaveBeenCalled();
				expect(chatService.addRemoteDelete).not.toHaveBeenCalled();
			});
		});

		describe('deletions', () => {
			const body = JSON.stringify({ messageId: 'm1', sender: 'alice' });

			it('delivers a deletion from a participant of the meeting, parsed, with who sent it', async () => {
				await onDelete(stream(body.slice(0, 10), body.slice(10)), { identity: storedParticipant.identity });

				expect(chatService.addRemoteDelete).toHaveBeenCalledOnceWith(
					JSON.parse(body),
					storedParticipant,
					false,
					STREAM_DATE,
					'all'
				);
			});

			it('delivers it as forwarded when the sender marked it so', async () => {
				await onDelete(streamWith({ 'meet.forwarded': 'true' }, body), {
					identity: storedParticipant.identity
				});

				expect(chatService.addRemoteDelete).toHaveBeenCalledOnceWith(
					JSON.parse(body),
					storedParticipant,
					true,
					STREAM_DATE,
					'all'
				);
			});

			it('delivers text that is not JSON for the chat to drop', async () => {
				await onDelete(stream('m1'), { identity: storedParticipant.identity });

				expect(chatService.addRemoteDelete).toHaveBeenCalledOnceWith(
					null,
					storedParticipant,
					false,
					STREAM_DATE,
					'all'
				);
			});

			it('discards a deletion from a participant that is not in the roster', async () => {
				await onDelete(stream(body), { identity: 'unknown' });

				expect(chatService.addRemoteDelete).not.toHaveBeenCalled();
			});

			it('discards a deletion longer than one can be', async () => {
				await onDelete(stream('a'.repeat(MAX_CHAT_DELETE_LENGTH), 'a'), {
					identity: storedParticipant.identity
				});

				expect(chatService.addRemoteDelete).not.toHaveBeenCalled();
			});

			it('does not deliver it as a chat message, a reaction or an edit', async () => {
				await onDelete(stream(body), { identity: storedParticipant.identity });

				expect(chatService.addRemoteMessage).not.toHaveBeenCalled();
				expect(chatService.addRemoteReaction).not.toHaveBeenCalled();
				expect(chatService.addRemoteEdit).not.toHaveBeenCalled();
			});
		});
	});
});

type RoomHandler = (...args: unknown[]) => void;

/** Minimal Room double: bindRoom registers one handler per event, emit() invokes it. */
const fakeRoom = () => {
	const handlers = new Map<string, RoomHandler>();
	const room = {
		on(event: string, handler: RoomHandler) {
			handlers.set(event, handler);
			return room;
		},
		registerTextStreamHandler() {}
	};

	return {
		room: room as unknown as Room,
		events: () => [...handlers.keys()] as RoomEvent[],
		emit: (event: RoomEvent, ...args: unknown[]) => handlers.get(event)?.(...args)
	};
};

const remoteParticipant = (sid: string): RemoteParticipant => ({ sid }) as unknown as RemoteParticipant;

/** The dock/float decisions are deferred with queueMicrotask; awaiting once runs them all. */
const flushMicrotasks = () => Promise.resolve();

describe('MeetingEventsService (reconnection view state)', () => {
	let service: MeetingEventsService;
	let streamLayoutService: jasmine.SpyObj<StreamLayoutStateService>;
	let meetStorageService: jasmine.SpyObj<MeetStorageService>;
	let emit: (event: RoomEvent, ...args: unknown[]) => void;
	let remotes: ParticipantModel[];
	let callbacks: MeetingEventCallbacks;
	let dialogService: jasmine.SpyObj<DialogService>;
	let recordingService: jasmine.SpyObj<RecordingService>;
	let chatService: jasmine.SpyObj<ChatService>;

	beforeEach(() => {
		remotes = [];
		streamLayoutService = jasmine.createSpyObj<StreamLayoutStateService>('StreamLayoutStateService', [
			'dockLocalCameraVideo',
			'floatLocalCameraVideo',
			'unpinAllStreams',
			'toggleStreamPinned',
			'recordScreenSharePublication',
			'clearScreenSharePublication',
			'setLastScreenPinned'
		]);
		meetStorageService = jasmine.createSpyObj<MeetStorageService>('MeetStorageService', ['getLocalTileFloating']);
		meetStorageService.getLocalTileFloating.and.returnValue(null);
		dialogService = jasmine.createSpyObj<DialogService>('DialogService', [
			'showBlockingDialog',
			'closeBlockingDialog'
		]);
		recordingService = jasmine.createSpyObj<RecordingService>('RecordingService', ['setRecordingStopped']);
		chatService = chatServiceSpy();

		const participantServiceStub = {
			addRemoteParticipant: () => remotes.push({} as ParticipantModel),
			removeRemoteParticipant: () => remotes.pop(),
			remoteParticipants: () => remotes,
			localParticipant: () => undefined,
			updateLocalParticipant: () => {},
			setSpeaking: () => {},
			setEncryptionError: () => {},
			getRemoteParticipantBySid: () => undefined,
			getMyName: () => 'me',
			getMyIdentity: () => 'me',
			removeRemoteParticipantTrack: () => {},
			getConnectionQuality: () => undefined,
			setConnectionQuality: () => {}
		};

		const loggerStub = { get: () => ({ w: () => {}, d: () => {}, e: () => {} }) };

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: StreamLayoutStateService, useValue: streamLayoutService },
				{ provide: ParticipantService, useValue: participantServiceStub as unknown as ParticipantService },
				{ provide: DialogService, useValue: dialogService },
				{ provide: LoggerService, useValue: loggerStub as unknown as LoggerService },
				{
					provide: MeetingLiveKitService,
					useValue: { getRoomName: () => 'room', shouldHandleClientInitiatedDisconnectEvent: true }
				},
				{ provide: MeetingTranslateService, useValue: { translate: (key: string) => key } },
				{ provide: ChatService, useValue: chatService },
				{ provide: MeetingUiConfigService, useValue: {} },
				{ provide: RecordingService, useValue: recordingService },
				{ provide: MeetStorageService, useValue: meetStorageService }
			]
		});

		service = TestBed.inject(MeetingEventsService);

		const doubles = fakeRoom();
		emit = doubles.emit;
		callbacks = {
			onRoomReconnecting: jasmine.createSpy('onRoomReconnecting'),
			onRoomReconnected: jasmine.createSpy('onRoomReconnected'),
			onParticipantLeft: jasmine.createSpy('onParticipantLeft')
		};
		service.bindRoom(doubles.room, callbacks);
	});

	describe('chat', () => {
		const chatReader = (identity: string, chatRead: boolean) =>
			({
				sid: `sid-${identity}`,
				identity,
				metadata: JSON.stringify({ badge: 'other', permissions: { chatRead } })
			}) as unknown as RemoteParticipant;

		it('forwards the unconfirmed messages to a participant who connects holding chatRead', () => {
			emit(RoomEvent.ParticipantConnected, chatReader('bob', true));

			expect(chatService.forwardUnconfirmedTo).toHaveBeenCalledOnceWith('bob');
		});

		it('forwards nothing to a participant who connects without chatRead', () => {
			emit(RoomEvent.ParticipantConnected, chatReader('bob', false));

			expect(chatService.forwardUnconfirmedTo).not.toHaveBeenCalled();
		});

		it('forwards the unconfirmed messages to a participant granted chatRead while connected', () => {
			const bob = chatReader('bob', true);
			const withoutChatRead = chatReader('bob', false).metadata;

			emit(RoomEvent.ParticipantMetadataChanged, withoutChatRead, bob);

			expect(chatService.forwardUnconfirmedTo).toHaveBeenCalledOnceWith('bob');
		});

		it('forwards the unconfirmed messages to a participant promoted to moderator while connected, who starts reading the moderators chat', () => {
			const asSpeaker = chatReader('bob', true);
			const asModerator = {
				...asSpeaker,
				metadata: JSON.stringify({ badge: 'moderator', permissions: { chatRead: true } })
			} as unknown as RemoteParticipant;

			emit(RoomEvent.ParticipantMetadataChanged, asSpeaker.metadata, asModerator);

			expect(chatService.forwardUnconfirmedTo).toHaveBeenCalledOnceWith('bob');
		});

		it('forwards nothing when a moderator loses the role and still reads the chat with everyone', () => {
			const asModerator = {
				...chatReader('bob', true),
				metadata: JSON.stringify({ badge: 'moderator', permissions: { chatRead: true } })
			} as unknown as RemoteParticipant;

			emit(RoomEvent.ParticipantMetadataChanged, asModerator.metadata, chatReader('bob', true));

			expect(chatService.forwardUnconfirmedTo).not.toHaveBeenCalled();
		});

		it('forwards nothing when the metadata of a participant who already read the chat changes', () => {
			const bob = chatReader('bob', true);

			emit(RoomEvent.ParticipantMetadataChanged, bob.metadata, bob);

			expect(chatService.forwardUnconfirmedTo).not.toHaveBeenCalled();
		});

		it('tells the chat to forget what it holds for a chat the media server stops listing the local participant in', () => {
			const asModerator = {
				...chatReader('alice', true),
				isLocal: true,
				metadata: JSON.stringify({ badge: 'moderator', permissions: { chatRead: true } })
			} as unknown as RemoteParticipant;
			const asSpeaker = { ...asModerator, metadata: chatReader('alice', true).metadata } as RemoteParticipant;

			emit(RoomEvent.ParticipantMetadataChanged, asModerator.metadata, asSpeaker);

			expect(chatService.forgetHeldOfUnlistedChats).toHaveBeenCalledTimes(1);
			expect(chatService.forwardUnconfirmedTo).not.toHaveBeenCalled();
		});

		it('does not tell it so when the metadata of a remote participant changes', () => {
			const bob = chatReader('bob', true);

			emit(RoomEvent.ParticipantMetadataChanged, bob.metadata, bob);

			expect(chatService.forgetHeldOfUnlistedChats).not.toHaveBeenCalled();
		});

		it('tells the chat the connection was lost, on a resume and on a full reconnect, and that it came back', () => {
			emit(RoomEvent.SignalReconnecting);
			emit(RoomEvent.Reconnecting);
			emit(RoomEvent.Reconnected);

			expect(chatService.connectionLost).toHaveBeenCalledTimes(2);
			expect(chatService.connectionRestored).toHaveBeenCalledTimes(1);
		});
	});

	it('docks the local floating video when the last remote participant genuinely leaves', async () => {
		remotes = [{} as ParticipantModel];

		emit(RoomEvent.ParticipantDisconnected, remoteParticipant('PA_bob'));
		await flushMicrotasks();

		expect(streamLayoutService.dockLocalCameraVideo).toHaveBeenCalledTimes(1);
	});

	it('does not dock during the full-reconnect unwind, where Reconnecting fires after the leaves', async () => {
		// Regression: LiveKit's full reconnect emits a real ParticipantDisconnected per remote
		// *before* RoomEvent.Reconnecting, which used to dock (and lose) the floating local video.
		remotes = [{} as ParticipantModel];

		emit(RoomEvent.ParticipantDisconnected, remoteParticipant('PA_bob'));
		emit(RoomEvent.Reconnecting);
		await flushMicrotasks();

		expect(streamLayoutService.dockLocalCameraVideo).not.toHaveBeenCalled();
	});

	it('does not dock when the unwind follows a resume attempt (SignalReconnecting)', async () => {
		remotes = [{} as ParticipantModel];

		emit(RoomEvent.SignalReconnecting);
		emit(RoomEvent.ParticipantDisconnected, remoteParticipant('PA_bob'));
		await flushMicrotasks();

		expect(streamLayoutService.dockLocalCameraVideo).not.toHaveBeenCalled();
	});

	it('keeps the local video floating across a reconnect where the remotes come back', async () => {
		remotes = [{} as ParticipantModel, {} as ParticipantModel];

		emit(RoomEvent.SignalReconnecting);
		emit(RoomEvent.ParticipantDisconnected, remoteParticipant('PA_bob'));
		emit(RoomEvent.ParticipantDisconnected, remoteParticipant('PA_carol'));
		emit(RoomEvent.Reconnecting);
		emit(RoomEvent.Reconnected);
		// LiveKit replays the buffered ParticipantConnected events synchronously after Reconnected.
		emit(RoomEvent.ParticipantConnected, remoteParticipant('PA_bob'));
		emit(RoomEvent.ParticipantConnected, remoteParticipant('PA_carol'));
		await flushMicrotasks();

		expect(streamLayoutService.dockLocalCameraVideo).not.toHaveBeenCalled();
	});

	it('docks after Reconnected when nobody came back from the reconnect', async () => {
		remotes = [{} as ParticipantModel];

		emit(RoomEvent.SignalReconnecting);
		emit(RoomEvent.ParticipantDisconnected, remoteParticipant('PA_bob'));
		emit(RoomEvent.Reconnecting);
		emit(RoomEvent.Reconnected);
		await flushMicrotasks();

		expect(streamLayoutService.dockLocalCameraVideo).toHaveBeenCalledTimes(1);
	});

	it('docks a genuine last leave once the reconnect has completed', async () => {
		remotes = [{} as ParticipantModel];

		emit(RoomEvent.ParticipantDisconnected, remoteParticipant('PA_bob'));
		emit(RoomEvent.Reconnecting);
		emit(RoomEvent.Reconnected);
		emit(RoomEvent.ParticipantConnected, remoteParticipant('PA_bob'));
		await flushMicrotasks();

		expect(streamLayoutService.dockLocalCameraVideo).not.toHaveBeenCalled();

		emit(RoomEvent.ParticipantDisconnected, remoteParticipant('PA_bob'));
		await flushMicrotasks();

		expect(streamLayoutService.dockLocalCameraVideo).toHaveBeenCalledTimes(1);
	});

	it('auto-floats the local video when the first remote participant joins', () => {
		emit(RoomEvent.ParticipantConnected, remoteParticipant('PA_bob'));

		expect(streamLayoutService.floatLocalCameraVideo).toHaveBeenCalledTimes(1);
	});

	it('does not auto-float when the user has explicitly docked their tile before', () => {
		meetStorageService.getLocalTileFloating.and.returnValue(false);

		emit(RoomEvent.ParticipantConnected, remoteParticipant('PA_bob'));

		expect(streamLayoutService.floatLocalCameraVideo).not.toHaveBeenCalled();
	});
	// The recording state is shared by every meeting the page joins, and the one it leaves can go on
	// recording without it.
	it('forgets the recording of a room once disconnected from it', () => {
		emit(RoomEvent.Disconnected, undefined);

		expect(recordingService.setRecordingStopped).toHaveBeenCalledTimes(1);
	});

	it('keeps the recording across a reconnect', () => {
		emit(RoomEvent.Reconnecting);
		emit(RoomEvent.Reconnected);

		expect(recordingService.setRecordingStopped).not.toHaveBeenCalled();
	});

	it('tells the participant the connection is lost, with nothing to answer', () => {
		emit(RoomEvent.Reconnecting);

		expect(dialogService.showBlockingDialog).toHaveBeenCalledWith({
			title: 'ERRORS.CONNECTION',
			message: 'ERRORS.RECONNECT'
		});
	});

	it('says nothing while the connection is only being resumed, which the participant never notices', () => {
		emit(RoomEvent.SignalReconnecting);

		expect(dialogService.showBlockingDialog).not.toHaveBeenCalled();
	});

	it('takes the notice away once the connection is back', () => {
		emit(RoomEvent.Reconnecting);

		emit(RoomEvent.Reconnected);

		expect(dialogService.closeBlockingDialog).toHaveBeenCalled();
	});
});

/**
 * `bindRoom` is the meeting's entire subscription surface: every reaction to what happens in the
 * room hangs off one `room.on` call made there. A registration that stops being made takes its
 * feature with it and nothing fails, because the handler is simply never invoked.
 */
describe('MeetingEventsService (the room events it binds to)', () => {
	let service: MeetingEventsService;
	let participantService: jasmine.SpyObj<ParticipantService>;
	let streamLayoutService: jasmine.SpyObj<StreamLayoutStateService>;
	let broadcastState: jasmine.SpyObj<BroadcastStateService>;
	let emit: (event: RoomEvent, ...args: unknown[]) => void;
	let registeredEvents: () => RoomEvent[];

	beforeEach(() => {
		participantService = jasmine.createSpyObj<ParticipantService>('ParticipantService', [
			'addRemoteParticipant',
			'removeRemoteParticipant',
			'remoteParticipants',
			'localParticipant',
			'updateLocalParticipant',
			'setSpeaking',
			'setEncryptionError',
			'getRemoteParticipantBySid',
			'getMyName',
			'getMyIdentity',
			'removeRemoteParticipantTrack',
			'getConnectionQuality',
			'setConnectionQuality'
		]);
		participantService.remoteParticipants.and.returnValue([]);
		participantService.getConnectionQuality.and.returnValue(undefined);
		streamLayoutService = jasmine.createSpyObj<StreamLayoutStateService>('StreamLayoutStateService', [
			'dockLocalCameraVideo',
			'floatLocalCameraVideo',
			'unpinAllStreams',
			'toggleStreamPinned',
			'recordScreenSharePublication',
			'clearScreenSharePublication',
			'setLastScreenPinned'
		]);

		broadcastState = jasmine.createSpyObj<BroadcastStateService>('BroadcastStateService', ['reset']);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: BroadcastStateService, useValue: broadcastState },
				{ provide: ParticipantService, useValue: participantService },
				{ provide: StreamLayoutStateService, useValue: streamLayoutService },
				{ provide: LoggerService, useClass: LoggerServiceStub },
				{
					provide: DialogService,
					useValue: jasmine.createSpyObj('DialogService', ['showBlockingDialog', 'closeBlockingDialog'])
				},
				{ provide: MeetingLiveKitService, useValue: { getRoomName: () => 'room' } },
				{ provide: MeetingTranslateService, useValue: { translate: (key: string) => key } },
				{ provide: ChatService, useValue: chatServiceSpy() },
				{ provide: MeetingUiConfigService, useValue: {} },
				{
					provide: RecordingService,
					useValue: jasmine.createSpyObj<RecordingService>('RecordingService', ['setRecordingStopped'])
				},
				{ provide: MeetStorageService, useValue: { getLocalTileFloating: () => null } }
			]
		});

		service = TestBed.inject(MeetingEventsService);

		const doubles = fakeRoom();
		emit = doubles.emit;
		registeredEvents = doubles.events;
		service.bindRoom(doubles.room, {
			onRoomReconnecting: () => {},
			onRoomReconnected: () => {},
			onParticipantLeft: () => {}
		});
	});

	it('listens for every event the meeting reacts to', () => {
		expect(registeredEvents()).toEqual(
			jasmine.arrayWithExactContents([
				RoomEvent.EncryptionError,
				RoomEvent.ActiveSpeakersChanged,
				RoomEvent.ParticipantConnected,
				RoomEvent.ParticipantMetadataChanged,
				RoomEvent.ParticipantDisconnected,
				RoomEvent.ParticipantNameChanged,
				RoomEvent.ParticipantAttributesChanged,
				RoomEvent.TrackPublished,
				RoomEvent.TrackSubscribed,
				RoomEvent.TrackUnpublished,
				RoomEvent.TrackUnsubscribed,
				RoomEvent.TrackMuted,
				RoomEvent.TrackUnmuted,
				RoomEvent.LocalTrackPublished,
				RoomEvent.LocalTrackUnpublished,
				RoomEvent.DataReceived,
				RoomEvent.SignalReconnecting,
				RoomEvent.Reconnecting,
				RoomEvent.Reconnected,
				RoomEvent.Disconnected,
				RoomEvent.ConnectionQualityChanged
			])
		);
	});

	it('forgets the live broadcast once the participant is out of the room', () => {
		emit(RoomEvent.Disconnected, undefined);

		expect(broadcastState.reset).toHaveBeenCalled();
	});

	it('publishes the speakers it is told about', () => {
		const speakers = [{ sid: 'PA_ana' }];

		emit(RoomEvent.ActiveSpeakersChanged, speakers);

		expect(service.activeSpeakers()).toBe(speakers as never);
		expect(participantService.setSpeaking).toHaveBeenCalledWith(speakers as never);
	});

	it('marks the participant whose frames cannot be decrypted, and lets an ownerless error be', () => {
		emit(RoomEvent.EncryptionError, new Error('bad key'), { sid: 'PA_ana' });

		expect(participantService.setEncryptionError).toHaveBeenCalledWith('PA_ana', true);

		participantService.setEncryptionError.calls.reset();
		emit(RoomEvent.EncryptionError, new Error('bad key'));

		expect(participantService.setEncryptionError).not.toHaveBeenCalled();
	});

	it('pins a screen share the moment it is subscribed', () => {
		emit(
			RoomEvent.TrackSubscribed,
			{ sid: 'TR_screen', source: Track.Source.ScreenShare },
			{},
			remoteParticipant('PA_ana')
		);

		expect(streamLayoutService.unpinAllStreams).toHaveBeenCalled();
		expect(streamLayoutService.toggleStreamPinned).toHaveBeenCalledWith('TR_screen');
		expect(streamLayoutService.recordScreenSharePublication).toHaveBeenCalledWith('TR_screen', jasmine.any(Number));
	});

	it('leaves the layout alone for a camera track', () => {
		emit(
			RoomEvent.TrackSubscribed,
			{ sid: 'TR_camera', source: Track.Source.Camera },
			{},
			remoteParticipant('PA_ana')
		);

		expect(streamLayoutService.unpinAllStreams).not.toHaveBeenCalled();
		expect(participantService.addRemoteParticipant).toHaveBeenCalled();
	});

	it('takes note of a participant that published or unpublished a track', () => {
		emit(RoomEvent.TrackPublished, {}, remoteParticipant('PA_ana'));
		emit(RoomEvent.TrackUnpublished, {}, remoteParticipant('PA_ana'));

		expect(participantService.addRemoteParticipant).toHaveBeenCalledTimes(2);
	});

	it('re-reads a participant muted or renamed from elsewhere', () => {
		emit(RoomEvent.TrackMuted, {}, { sid: 'PA_ana', isLocal: false });
		emit(RoomEvent.ParticipantNameChanged, 'Ana', { sid: 'PA_ana', isLocal: false });

		expect(participantService.addRemoteParticipant).toHaveBeenCalledTimes(2);

		emit(RoomEvent.TrackUnmuted, {}, { sid: 'me', isLocal: true });

		expect(participantService.updateLocalParticipant).toHaveBeenCalledTimes(1);
	});

	it('re-reads the local participant when its own publications change', () => {
		emit(RoomEvent.LocalTrackPublished);
		emit(RoomEvent.LocalTrackUnpublished);

		expect(participantService.updateLocalParticipant).toHaveBeenCalledTimes(2);
	});

	// The indicator repaints on every change, so a quality that repeats itself is dropped here.
	it('records a connection quality only when it differs from the one it has', () => {
		participantService.getConnectionQuality.and.returnValue(ConnectionQuality.Excellent);

		emit(RoomEvent.ConnectionQualityChanged, ConnectionQuality.Excellent, { sid: 'PA_ana' });

		expect(participantService.setConnectionQuality).not.toHaveBeenCalled();

		emit(RoomEvent.ConnectionQualityChanged, ConnectionQuality.Poor, { sid: 'PA_ana' });

		expect(participantService.setConnectionQuality).toHaveBeenCalledWith('PA_ana', ConnectionQuality.Poor);
	});
});

describe('MeetingEventsService (remote roster across a full reconnect)', () => {
	let participantService: ParticipantService;
	let emit: (event: RoomEvent, ...args: unknown[]) => void;
	let roomRoster: Map<string, RemoteParticipant>;

	const remote = (sid: string, identity: string): RemoteParticipant =>
		({ sid, identity, name: identity }) as unknown as RemoteParticipant;

	beforeEach(() => {
		roomRoster = new Map();
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: StreamLayoutStateService,
					useValue: jasmine.createSpyObj<StreamLayoutStateService>('StreamLayoutStateService', [
						'clearParticipantViewState',
						'dockLocalCameraVideo',
						'floatLocalCameraVideo'
					])
				},
				{ provide: E2eeService, useValue: { decryptOrMask: async (name: string) => name } },
				{ provide: LocalMediaService, useValue: {} },
				{ provide: LoggerService, useClass: LoggerServiceStub },
				{
					provide: DialogService,
					useValue: jasmine.createSpyObj('DialogService', ['showBlockingDialog', 'closeBlockingDialog'])
				},
				{
					provide: MeetingLiveKitService,
					useValue: {
						getRoomName: () => 'room',
						hasRemoteParticipant: (p: RemoteParticipant) => roomRoster.get(p.identity) === p
					}
				},
				{ provide: MeetingTranslateService, useValue: { translate: (key: string) => key } },
				{ provide: ChatService, useValue: chatServiceSpy() },
				{ provide: MeetingUiConfigService, useValue: {} },
				{ provide: RecordingService, useValue: {} },
				{ provide: BroadcastStateService, useValue: {} },
				{
					provide: MeetStorageService,
					useValue: { getLocalTileFloating: () => null, getFloatingTilePlacement: () => null }
				}
			]
		});

		participantService = TestBed.inject(ParticipantService);
		const doubles = fakeRoom();
		emit = doubles.emit;
		TestBed.inject(MeetingEventsService).bindRoom(doubles.room, {
			onRoomReconnecting: () => {},
			onRoomReconnected: () => {},
			onParticipantLeft: () => {}
		});
	});

	it('does not bring back a participant who left while a full reconnect was restoring the roster', async () => {
		const alice = remote('PA_alice', 'alice');
		const ghost = remote('PA_ghost', 'ghost');
		roomRoster.set('alice', alice).set('ghost', ghost);
		emit(RoomEvent.ParticipantConnected, alice);
		emit(RoomEvent.ParticipantConnected, ghost);

		// livekit-client's full reconnect unwinds every remote, then applies the fresh JoinResponse,
		// whose ParticipantConnected events it holds back until Reconnected. A departure in between
		// is emitted at once, before the join it undoes.
		roomRoster.clear();
		emit(RoomEvent.ParticipantDisconnected, alice);
		emit(RoomEvent.ParticipantDisconnected, ghost);
		emit(RoomEvent.Reconnecting);
		const rejoinedAlice = remote('PA_alice', 'alice');
		const rejoinedGhost = remote('PA_ghost', 'ghost');
		roomRoster.set('alice', rejoinedAlice).set('ghost', rejoinedGhost);
		roomRoster.delete('ghost');
		emit(RoomEvent.ParticipantDisconnected, rejoinedGhost);
		emit(RoomEvent.Reconnected);
		emit(RoomEvent.ParticipantConnected, rejoinedAlice);
		emit(RoomEvent.ParticipantConnected, rejoinedGhost);
		await flushMicrotasks();

		expect(participantService.remoteParticipants().map((p) => p.identity)).toEqual(['alice']);
	});
});
