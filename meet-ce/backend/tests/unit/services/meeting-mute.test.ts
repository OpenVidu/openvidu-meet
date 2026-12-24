import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ParticipantInfo_Kind, TrackSource } from '@livekit/protocol';
import type { MeetParticipantMuteOptions, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import { MEET_PERMISSION_KEYS, MeetRoomMemberUIBadge } from '@openvidu-meet/typings';
import type { ParticipantInfo, Room } from 'livekit-server-sdk';
import { errorRoomNotFound } from '../../../src/models/error.model.js';
import type { FrontendEventService } from '../../../src/services/frontend-event.service.js';
import type { LiveKitService } from '../../../src/services/livekit.service.js';
import type { LoggerService } from '../../../src/services/logger.service.js';
import { MeetingService } from '../../../src/services/meeting.service.js';
import type { BroadcastService } from '../../../src/services/broadcast.service.js';
import type { ParticipantTokenRevocationService } from '../../../src/services/participant-token-revocation.service.js';
import type { MutexService } from '../../../src/services/mutex.service.js';
import type { RecordingService } from '../../../src/services/recording.service.js';
import type { RequestSessionService } from '../../../src/services/request-session.service.js';
import type { RoomService } from '../../../src/services/room.service.js';
import type { WaitingParticipantService } from '../../../src/services/waiting-participants/waiting-participant.service.js';
import type { WebhookDispatcherService } from '../../../src/services/webhook-dispatcher.service.js';

/**
 * Which tracks a mute request reaches, who is exempt from it and who is told about it. The
 * exemptions and the one-way "only what was asked for" selection are the rules the REST body cannot
 * express on its own, so they are pinned here against a fake LiveKit rather than in the integration
 * suite, which needs a real participant and cannot control which sources it publishes.
 */

const ROOM_ID = 'room-abc';
const IDENTITY = 'participant-1';

const allPermissions = Object.fromEntries(
	MEET_PERMISSION_KEYS.map((key) => [key, true])
) as unknown as MeetRoomMemberPermissions;

const participantWith = (
	badge: MeetRoomMemberUIBadge,
	tracks: { sid: string; source: TrackSource; muted: boolean }[]
) =>
	({
		identity: IDENTITY,
		name: 'Participant One',
		kind: ParticipantInfo_Kind.STANDARD,
		tracks,
		metadata: JSON.stringify({ iat: Date.now(), roomId: ROOM_ID, permissions: allPermissions, badge })
	}) as unknown as ParticipantInfo;

const speakerWith = (tracks: { sid: string; source: TrackSource; muted: boolean }[]) =>
	participantWith(MeetRoomMemberUIBadge.OTHER, tracks);

const microphone = { sid: 'mic-sid', source: TrackSource.MICROPHONE, muted: false };
const camera = { sid: 'cam-sid', source: TrackSource.CAMERA, muted: false };
const screenShare = { sid: 'screen-sid', source: TrackSource.SCREEN_SHARE, muted: false };
const screenShareAudio = { sid: 'screen-audio-sid', source: TrackSource.SCREEN_SHARE_AUDIO, muted: false };

describe('MeetingService mute', () => {
	let livekitService: {
		getParticipant: jest.Mock<(roomId: string, identity: string) => Promise<ParticipantInfo>>;
		mutePublishedTrack: jest.Mock<(roomId: string, identity: string, trackSid: string) => Promise<void>>;
		deleteParticipant: jest.Mock<(roomId: string, identity: string) => Promise<void>>;
		listRoomParticipants: jest.Mock<(roomId: string) => Promise<ParticipantInfo[]>>;
		getRoom: jest.Mock<(roomId: string) => Promise<Room>>;
	};
	let frontendEventService: {
		sendParticipantMediaMutedSignal: jest.Mock<
			(roomId: string, identities: string[], media: MeetParticipantMuteOptions) => Promise<void>
		>;
	};
	let requestSessionService: { getParticipantIdentity: jest.Mock<() => string | undefined> };
	let participantTokenRevocationService: {
		revokeIssuedTokens: jest.Mock<(roomId: string, identity: string) => Promise<void>>;
	};
	let meetingService: MeetingService;

	const mutedTrackSids = () => livekitService.mutePublishedTrack.mock.calls.map(([, , trackSid]) => trackSid);

	beforeEach(() => {
		livekitService = {
			getParticipant: jest.fn(),
			mutePublishedTrack: jest.fn(async () => {}),
			deleteParticipant: jest.fn(async () => {}),
			listRoomParticipants: jest.fn(async () => []),
			getRoom: jest.fn(async () => ({ name: ROOM_ID }) as Room)
		};
		frontendEventService = { sendParticipantMediaMutedSignal: jest.fn(async () => {}) };
		requestSessionService = { getParticipantIdentity: jest.fn(() => undefined as string | undefined) };
		participantTokenRevocationService = { revokeIssuedTokens: jest.fn(async () => {}) };

		meetingService = new MeetingService(
			{ warn: () => {} } as unknown as LoggerService,
			livekitService as unknown as LiveKitService,
			{} as unknown as RoomService,
			frontendEventService as unknown as FrontendEventService,
			requestSessionService as unknown as RequestSessionService,
			{} as unknown as WebhookDispatcherService,
			{} as unknown as MutexService,
			{} as unknown as BroadcastService,
			{} as unknown as RecordingService,
			participantTokenRevocationService as unknown as ParticipantTokenRevocationService,
			{} as unknown as WaitingParticipantService
		);
	});

	it('mutes only the requested sources and tells the participant which ones', async () => {
		livekitService.getParticipant.mockResolvedValue(speakerWith([microphone, camera, screenShare]));

		await meetingService.muteParticipant(ROOM_ID, IDENTITY, { audioActive: false });

		expect(mutedTrackSids()).toEqual([microphone.sid]);
		expect(frontendEventService.sendParticipantMediaMutedSignal).toHaveBeenCalledTimes(1);
		expect(frontendEventService.sendParticipantMediaMutedSignal).toHaveBeenCalledWith(ROOM_ID, [IDENTITY], {
			audioActive: false
		});
	});

	it('stops the screen share audio together with the screen share', async () => {
		livekitService.getParticipant.mockResolvedValue(speakerWith([microphone, screenShare, screenShareAudio]));

		await meetingService.muteParticipant(ROOM_ID, IDENTITY, { screenShareActive: false });

		expect(mutedTrackSids()).toEqual([screenShare.sid, screenShareAudio.sid]);
	});

	it('signals a device that is already off, so it stays off when its track is re-created', async () => {
		livekitService.getParticipant.mockResolvedValue(speakerWith([{ ...microphone, muted: true }]));

		await meetingService.muteParticipant(ROOM_ID, IDENTITY, { audioActive: false });

		expect(livekitService.mutePublishedTrack).not.toHaveBeenCalled();
		expect(frontendEventService.sendParticipantMediaMutedSignal).toHaveBeenCalledTimes(1);
	});

	it('rejects muting a moderator without touching their tracks', async () => {
		livekitService.getParticipant.mockResolvedValue(participantWith(MeetRoomMemberUIBadge.MODERATOR, [microphone]));

		await expect(meetingService.muteParticipant(ROOM_ID, IDENTITY, { audioActive: false })).rejects.toMatchObject({
			statusCode: 409
		});
		expect(livekitService.mutePublishedTrack).not.toHaveBeenCalled();
		expect(frontendEventService.sendParticipantMediaMutedSignal).not.toHaveBeenCalled();
	});

	it('hides LiveKit internal participants behind a 404', async () => {
		livekitService.getParticipant.mockResolvedValue({
			...speakerWith([microphone]),
			kind: ParticipantInfo_Kind.EGRESS
		} as ParticipantInfo);

		await expect(meetingService.muteParticipant(ROOM_ID, IDENTITY, { audioActive: false })).rejects.toMatchObject({
			statusCode: 404
		});
		expect(livekitService.mutePublishedTrack).not.toHaveBeenCalled();
	});

	it('kicks a participant of the meeting', async () => {
		livekitService.getParticipant.mockResolvedValue(speakerWith([microphone]));

		await meetingService.kickParticipant(ROOM_ID, IDENTITY);

		expect(livekitService.deleteParticipant).toHaveBeenCalledWith(ROOM_ID, IDENTITY);
	});

	it('revokes the tokens of a kicked participant before disconnecting them', async () => {
		livekitService.getParticipant.mockResolvedValue(speakerWith([microphone]));

		await meetingService.kickParticipant(ROOM_ID, IDENTITY);

		expect(participantTokenRevocationService.revokeIssuedTokens).toHaveBeenCalledWith(ROOM_ID, IDENTITY);
		expect(participantTokenRevocationService.revokeIssuedTokens.mock.invocationCallOrder[0]).toBeLessThan(
			livekitService.deleteParticipant.mock.invocationCallOrder[0]
		);
	});

	it('does not disconnect a participant whose tokens could not be revoked', async () => {
		livekitService.getParticipant.mockResolvedValue(speakerWith([microphone]));
		participantTokenRevocationService.revokeIssuedTokens.mockRejectedValue(new Error('redis down'));

		await expect(meetingService.kickParticipant(ROOM_ID, IDENTITY)).rejects.toThrow('redis down');
		expect(livekitService.deleteParticipant).not.toHaveBeenCalled();
	});

	it('answers a kick of a recorder or an agent with a 404 and disconnects nobody', async () => {
		livekitService.getParticipant.mockResolvedValue({
			...speakerWith([]),
			kind: ParticipantInfo_Kind.EGRESS
		} as unknown as ParticipantInfo);

		await expect(meetingService.kickParticipant(ROOM_ID, IDENTITY)).rejects.toMatchObject({ statusCode: 404 });
		expect(livekitService.deleteParticipant).not.toHaveBeenCalled();
		expect(participantTokenRevocationService.revokeIssuedTokens).not.toHaveBeenCalled();
	});

	it('mutes everyone but the moderators', async () => {
		const moderator = {
			...participantWith(MeetRoomMemberUIBadge.MODERATOR, [microphone]),
			identity: 'moderator-1'
		} as ParticipantInfo;
		livekitService.listRoomParticipants.mockResolvedValue([speakerWith([microphone]), moderator]);

		await meetingService.muteAllParticipants(ROOM_ID, { audioActive: false });

		expect(livekitService.mutePublishedTrack).toHaveBeenCalledTimes(1);
		expect(livekitService.mutePublishedTrack).toHaveBeenCalledWith(ROOM_ID, IDENTITY, microphone.sid);
		expect(frontendEventService.sendParticipantMediaMutedSignal).toHaveBeenCalledTimes(1);
		expect(frontendEventService.sendParticipantMediaMutedSignal).toHaveBeenCalledWith(ROOM_ID, [IDENTITY], {
			audioActive: false
		});
	});

	// Muting everyone is an action on the rest of the meeting: whoever asked for it keeps their own
	// devices, whatever role they hold.
	it('leaves the caller out of a mute-everyone', async () => {
		const other = { ...speakerWith([microphone]), identity: 'participant-2' } as ParticipantInfo;
		livekitService.listRoomParticipants.mockResolvedValue([speakerWith([microphone]), other]);
		requestSessionService.getParticipantIdentity.mockReturnValue(IDENTITY);

		await meetingService.muteAllParticipants(ROOM_ID, { audioActive: false });

		expect(livekitService.mutePublishedTrack).toHaveBeenCalledTimes(1);
		expect(livekitService.mutePublishedTrack).toHaveBeenCalledWith(ROOM_ID, 'participant-2', microphone.sid);
		expect(frontendEventService.sendParticipantMediaMutedSignal).toHaveBeenCalledWith(ROOM_ID, ['participant-2'], {
			audioActive: false
		});
	});

	it('mutes the rest of the meeting when one participant fails', async () => {
		const other = {
			...speakerWith([{ ...camera, sid: 'cam-sid-2' }]),
			identity: 'participant-2'
		} as ParticipantInfo;
		livekitService.listRoomParticipants.mockResolvedValue([speakerWith([camera]), other]);
		livekitService.mutePublishedTrack.mockImplementation(async (_roomId, identity) => {
			if (identity === IDENTITY) throw new Error('participant left');
		});

		await meetingService.muteAllParticipants(ROOM_ID, { videoActive: false });

		expect(mutedTrackSids()).toEqual([camera.sid, 'cam-sid-2']);
		expect(frontendEventService.sendParticipantMediaMutedSignal).toHaveBeenCalledTimes(1);
		expect(frontendEventService.sendParticipantMediaMutedSignal).toHaveBeenCalledWith(ROOM_ID, ['participant-2'], {
			videoActive: false
		});
	});

	it('tells nobody their devices are off when every mute failed', async () => {
		const other = {
			...speakerWith([{ ...camera, sid: 'cam-sid-2' }]),
			identity: 'participant-2'
		} as ParticipantInfo;
		livekitService.listRoomParticipants.mockResolvedValue([speakerWith([camera]), other]);
		livekitService.mutePublishedTrack.mockImplementation(async () => {
			throw new Error('participant left');
		});

		await meetingService.muteAllParticipants(ROOM_ID, { videoActive: false });

		expect(frontendEventService.sendParticipantMediaMutedSignal).not.toHaveBeenCalled();
	});

	it('does not look the room up when the list of participants already shows a live meeting', async () => {
		livekitService.listRoomParticipants.mockResolvedValue([speakerWith([microphone])]);

		await expect(meetingService.getParticipants(ROOM_ID)).resolves.toHaveLength(1);

		expect(livekitService.getRoom).not.toHaveBeenCalled();
	});

	it('answers the meeting-scoped 404 when the room has no live meeting', async () => {
		livekitService.getRoom.mockRejectedValue(errorRoomNotFound(ROOM_ID) as never);
		livekitService.listRoomParticipants.mockResolvedValue([]);

		await expect(meetingService.muteAllParticipants(ROOM_ID, { audioActive: false })).rejects.toMatchObject({
			statusCode: 404,
			message: `Room '${ROOM_ID}' has no active meeting`
		});
		expect(livekitService.mutePublishedTrack).not.toHaveBeenCalled();
	});

	// The signal latches the participant's intent off and ends their screen share, so it must not
	// claim a device is off while its track is still publishing.
	it('leaves the participant unnotified when a track mute fails, without skipping the other tracks', async () => {
		livekitService.getParticipant.mockResolvedValue(speakerWith([microphone, camera]));
		livekitService.mutePublishedTrack.mockImplementation(async (_roomId, _identity, trackSid) => {
			if (trackSid === camera.sid) throw new Error('LiveKit is unreachable');
		});

		await expect(
			meetingService.muteParticipant(ROOM_ID, IDENTITY, { audioActive: false, videoActive: false })
		).rejects.toThrow('LiveKit is unreachable');

		expect(mutedTrackSids()).toEqual([microphone.sid, camera.sid]);
		expect(frontendEventService.sendParticipantMediaMutedSignal).not.toHaveBeenCalled();
	});

	it('leaves the recorders and agents of the meeting out of a mute-everyone', async () => {
		const recorder = { ...speakerWith([microphone]), identity: 'EG_1', kind: ParticipantInfo_Kind.EGRESS };
		livekitService.listRoomParticipants.mockResolvedValue([recorder as ParticipantInfo]);

		await meetingService.muteAllParticipants(ROOM_ID, { audioActive: false });

		expect(livekitService.mutePublishedTrack).not.toHaveBeenCalled();
		expect(frontendEventService.sendParticipantMediaMutedSignal).not.toHaveBeenCalled();
	});

	it('answers with the participant listing failure when the meeting itself was found', async () => {
		livekitService.listRoomParticipants.mockRejectedValue(new Error('LiveKit is unreachable') as never);

		await expect(meetingService.muteAllParticipants(ROOM_ID, { audioActive: false })).rejects.toThrow(
			'LiveKit is unreachable'
		);
	});

	it('answers the meeting-scoped 404 when the participant listing fails because the meeting is gone', async () => {
		livekitService.getRoom.mockRejectedValue(errorRoomNotFound(ROOM_ID) as never);
		livekitService.listRoomParticipants.mockRejectedValue(new Error('room is gone') as never);

		await expect(meetingService.muteAllParticipants(ROOM_ID, { audioActive: false })).rejects.toMatchObject({
			statusCode: 404,
			message: `Room '${ROOM_ID}' has no active meeting`
		});
	});

	it('passes on a room lookup failure that is not a missing room unchanged', async () => {
		const unavailable = new Error('LiveKit is unreachable');
		livekitService.getRoom.mockRejectedValue(unavailable as never);

		await expect(meetingService.muteAllParticipants(ROOM_ID, { audioActive: false })).rejects.toBe(unavailable);
	});
});
