import {
	loweredHandAttributes,
	MeetEventOrigin,
	MeetRoomMemberUIBadge,
	raisedHandAttributes
} from '@openvidu-meet/typings';
import { signal } from '@angular/core';
import {
	LocalAudioTrack,
	LocalParticipant,
	LocalVideoTrack,
	RemoteParticipant,
	Track,
	TrackEvent,
	TrackPublication
} from '../services/livekit';
import { LocalDevice } from './local-device.model';
import { ParticipantModel, ParticipantViewStateReader, raisedHandQueue } from './participant.model';

interface FakePublicationInit {
	trackSid: string;
	kind: Track.Kind;
	source: Track.Source;
}

const fakePublication = (init: FakePublicationInit): TrackPublication =>
	({
		trackSid: init.trackSid,
		trackName: init.trackSid,
		kind: init.kind,
		source: init.source,
		track: { sid: init.trackSid },
		isMuted: false
	}) as unknown as TrackPublication;

const cameraPublication = (trackSid = 'TR_camera') =>
	fakePublication({ trackSid, kind: Track.Kind.Video, source: Track.Source.Camera });
const micPublication = (trackSid = 'TR_mic') =>
	fakePublication({ trackSid, kind: Track.Kind.Audio, source: Track.Source.Microphone });
const screenPublication = (trackSid = 'TR_screen') =>
	fakePublication({ trackSid, kind: Track.Kind.Video, source: Track.Source.ScreenShare });
const screenAudioPublication = (trackSid = 'TR_screen_audio') =>
	fakePublication({ trackSid, kind: Track.Kind.Audio, source: Track.Source.ScreenShareAudio });

interface FakeParticipantOptions {
	identity?: string;
	sid?: string;
	name?: string;
	metadata?: string;
	isLocal?: boolean;
	publications?: TrackPublication[];
	isCameraEnabled?: boolean;
	isMicrophoneEnabled?: boolean;
	isScreenShareEnabled?: boolean;
	attributes?: Record<string, string>;
}

interface FakeLiveKitParticipant {
	identity: string;
	sid: string;
	name: string | undefined;
	metadata: string | undefined;
	isLocal: boolean;
	publications: TrackPublication[];
	isCameraEnabled: boolean;
	isMicrophoneEnabled: boolean;
	isScreenShareEnabled: boolean;
	attributes: Record<string, string>;
	getTrackPublications(): TrackPublication[];
}

const fakeLiveKitParticipant = (options: FakeParticipantOptions = {}): FakeLiveKitParticipant => {
	const fake: FakeLiveKitParticipant = {
		identity: options.identity ?? 'alice',
		sid: options.sid ?? 'PA_alice',
		name: options.name ?? 'Alice',
		metadata: options.metadata,
		isLocal: options.isLocal ?? false,
		publications: options.publications ?? [],
		isCameraEnabled: options.isCameraEnabled ?? false,
		isMicrophoneEnabled: options.isMicrophoneEnabled ?? false,
		isScreenShareEnabled: options.isScreenShareEnabled ?? false,
		attributes: options.attributes ?? {},
		getTrackPublications() {
			return this.publications;
		}
	};
	return fake;
};

const modelFor = (fake: FakeLiveKitParticipant, viewState?: ParticipantViewStateReader): ParticipantModel =>
	new ParticipantModel({ participant: fake as unknown as LocalParticipant | RemoteParticipant, viewState });

describe('ParticipantModel', () => {
	describe('streams()', () => {
		it('always produces a camera stream (avatar tile) even with no publications at all', () => {
			const participant = modelFor(fakeLiveKitParticipant({ identity: 'ghost', publications: [] }));

			const streams = participant.streams();

			expect(streams.length).toBe(1);
			expect(streams[0].isCameraStream).toBeTrue();
			expect(streams[0].videoTrack).toBeUndefined();
			expect(streams[0].audioTrack).toBeUndefined();
			expect(streams[0].streamId).toBe('camera-ghost');
		});

		it('groups the camera video and microphone audio into a single camera stream', () => {
			const camera = cameraPublication();
			const mic = micPublication();
			const participant = modelFor(fakeLiveKitParticipant({ publications: [camera, mic] }));

			const streams = participant.streams();

			expect(streams.length).toBe(1);
			expect(streams[0].videoTrack).toBe(camera.track);
			expect(streams[0].audioTrack).toBe(mic);
			expect(streams[0].streamId).toBe('camera-alice');
		});

		// The tracks arrive in whatever order LiveKit publishes them, and a stream that grabs the
		// wrong one puts the screen share in the camera tile, or mutes the wrong audio.
		it('gives each stream its own publication, whatever order they were published in', () => {
			const screenVideo = screenPublication();
			const mic = micPublication();
			const camera = cameraPublication();
			const screenAudio = screenAudioPublication();
			const participant = modelFor(
				fakeLiveKitParticipant({ publications: [screenVideo, mic, camera, screenAudio] })
			);

			const [cameraStream, screenStream] = participant.streams();

			expect(cameraStream.videoTrack).toBe(camera.track);
			expect(cameraStream.audioTrack).toBe(mic);
			expect(screenStream.videoTrack).toBe(screenVideo.track);
			expect(screenStream.audioTrack).toBe(screenAudio);
		});

		// Pinning, floating and a moderator's mute are per viewer, so a model built without that
		// state (a participant nobody is rendering yet) must not claim any of them.
		it('claims no pin, no float and no forced mute without per-viewer state', () => {
			const participant = modelFor(
				fakeLiveKitParticipant({ publications: [cameraPublication(), screenPublication()] })
			);

			expect(
				participant.streams().map(({ isPinned, isFloating, isMutedForcibly }) => ({
					isPinned,
					isFloating,
					isMutedForcibly
				}))
			).toEqual([
				{ isPinned: false, isFloating: false, isMutedForcibly: false },
				{ isPinned: false, isFloating: false, isMutedForcibly: false }
			]);
		});

		it('reads pin, float and forced mute from the per-viewer state, per stream', () => {
			const viewState: ParticipantViewStateReader = {
				isStreamPinned: (streamId) => streamId === 'TR_screen',
				isStreamFloating: (streamId) => streamId === 'camera-alice',
				isCameraStreamMuted: (sid) => sid === 'PA_alice',
				isScreenStreamMuted: () => false
			};
			const participant = modelFor(
				fakeLiveKitParticipant({ publications: [cameraPublication(), screenPublication()] }),
				viewState
			);

			const [cameraStream, screenStream] = participant.streams();

			expect({
				isPinned: cameraStream.isPinned,
				isFloating: cameraStream.isFloating,
				isMutedForcibly: cameraStream.isMutedForcibly
			}).toEqual({ isPinned: false, isFloating: true, isMutedForcibly: true });
			expect({
				isPinned: screenStream.isPinned,
				isFloating: screenStream.isFloating,
				isMutedForcibly: screenStream.isMutedForcibly
			}).toEqual({ isPinned: true, isFloating: false, isMutedForcibly: false });
		});

		it('keeps the camera streamId stable when the camera track is republished with a new SID', () => {
			// Regression: the camera streamId used to be the track SID, so per-viewer pin/float
			// state keyed to it died on every republish (camera toggle, reconnect).
			const fake = fakeLiveKitParticipant({ publications: [cameraPublication('TR_camera_1')] });
			const participant = modelFor(fake);

			const before = participant.streams()[0].streamId;

			fake.publications = [cameraPublication('TR_camera_2')];
			participant.bump();

			expect(participant.streams()[0].streamId).toBe(before);
		});

		it('produces a second stream grouping screen video and screen audio while sharing', () => {
			const screen = screenPublication();
			const screenAudio = screenAudioPublication();
			const participant = modelFor(
				fakeLiveKitParticipant({ publications: [cameraPublication(), screen, screenAudio] })
			);

			const streams = participant.streams();

			expect(streams.length).toBe(2);
			const screenStream = streams[1];
			expect(screenStream.isScreenStream).toBeTrue();
			expect(screenStream.videoTrack).toBe(screen.track);
			expect(screenStream.audioTrack).toBe(screenAudio);
			expect(screenStream.streamId).toBe('TR_screen');
		});

		it('produces a screen stream from a lone screen-audio publication (audio-only tab share)', () => {
			const screenAudio = screenAudioPublication();
			const participant = modelFor(fakeLiveKitParticipant({ identity: 'bob', publications: [screenAudio] }));

			const streams = participant.streams();

			expect(streams.length).toBe(2);
			expect(streams[1].isScreenStream).toBeTrue();
			expect(streams[1].videoTrack).toBeUndefined();
			expect(streams[1].audioTrack).toBe(screenAudio);
			expect(streams[1].streamId).toBe('screen-bob');
		});

		it('caches the computed streams until bump() signals a LiveKit mutation', () => {
			const fake = fakeLiveKitParticipant({ publications: [] });
			const participant = modelFor(fake);

			const before = participant.streams();
			expect(participant.streams()).toBe(before);

			fake.publications = [cameraPublication()];
			expect(participant.streams()).toBe(before);

			participant.bump();
			const after = participant.streams();
			expect(after).not.toBe(before);
			expect(after[0].videoTrack).toBeDefined();
			expect(after[0].isVideoLive).toBeTrue();
		});

		it('keeps the same ScreenZoomState instance for a screen stream across recomputations', () => {
			const fake = fakeLiveKitParticipant({ publications: [screenPublication()] });
			const participant = modelFor(fake);

			const zoomBefore = participant.streams()[1].zoom;
			participant.bump();
			const zoomAfter = participant.streams()[1].zoom;

			expect(zoomBefore).toBeDefined();
			expect(zoomAfter).toBe(zoomBefore);
		});
	});

	describe('the local camera before it is published', () => {
		class FakeCameraTrack {
			isMuted = false;
			mediaStreamTrack = { readyState: 'live' };
			private readonly listeners = new Map<string, () => void>();

			on(event: string, listener: () => void): this {
				this.listeners.set(event, listener);
				return this;
			}

			off(): this {
				return this;
			}

			stop(): void {}

			detach(): void {}

			mute(): void {
				this.isMuted = true;
				this.listeners.get(TrackEvent.Muted)?.();
			}
		}

		let track: FakeCameraTrack;
		let camera: LocalDevice<LocalVideoTrack>;
		let fake: FakeLiveKitParticipant;
		let participant: ParticipantModel;

		beforeEach(() => {
			track = new FakeCameraTrack();
			camera = new LocalDevice<LocalVideoTrack>(Track.Kind.Video, signal(true));
			camera.attach(track as unknown as LocalVideoTrack);
			camera.markAcquired();
			fake = fakeLiveKitParticipant({ isLocal: true });
			participant = new ParticipantModel({
				participant: fake as unknown as LocalParticipant,
				localCamera: camera
			});
		});

		it('shows the camera as it is, with no avatar to fall back on', () => {
			const [stream] = participant.streams();

			expect(stream.videoTrack).toBe(track as unknown as Track);
			expect(stream.isVideoLive).toBeTrue();
			expect(participant.isCameraEnabled).toBeTrue();
		});

		it('reads a camera that is off as off', () => {
			track.mute();

			expect(participant.streams()[0].isVideoLive).toBeFalse();
			expect(participant.isCameraEnabled).toBeFalse();
		});

		it('falls back to the avatar once a camera that could not be sent is dropped', () => {
			camera.drop();

			expect(participant.streams()[0].videoTrack).toBeUndefined();
			expect(participant.streams()[0].isVideoLive).toBeFalse();
			expect(participant.isCameraEnabled).toBeFalse();
		});

		it('keeps the very same track once the camera is published', () => {
			const [before] = participant.streams();
			const published = {
				...cameraPublication(),
				track,
				isMuted: false
			} as unknown as TrackPublication;
			fake.publications = [published];
			fake.isCameraEnabled = true;
			participant.bump();

			const [after] = participant.streams();

			expect(after.videoTrack).toBe(before.videoTrack);
			expect(after.isVideoLive).toBeTrue();
			expect(participant.isCameraEnabled).toBeTrue();
		});

		it('follows the publication, not the device, once the camera is published', () => {
			fake.publications = [cameraPublication()];
			fake.isCameraEnabled = false;
			participant.bump();

			expect(participant.isCameraEnabled).toBeFalse();
		});
	});

	describe('the local microphone before it is published', () => {
		let track: Record<string, unknown>;
		let microphone: LocalDevice<LocalAudioTrack>;
		let fake: FakeLiveKitParticipant;
		let participant: ParticipantModel;

		beforeEach(() => {
			track = {
				isMuted: false,
				mediaStreamTrack: { readyState: 'live' },
				on: () => {},
				off: () => {},
				stop: () => {},
				detach: () => {}
			};
			microphone = new LocalDevice<LocalAudioTrack>(Track.Kind.Audio, signal(true));
			microphone.attach(track as unknown as LocalAudioTrack);
			microphone.markAcquired();
			fake = fakeLiveKitParticipant({ isLocal: true });
			participant = new ParticipantModel({
				participant: fake as unknown as LocalParticipant,
				localMicrophone: microphone
			});
		});

		it('reads the device, so the own tile does not show a muted microphone', () => {
			expect(participant.isMicrophoneEnabled).toBeTrue();
		});

		it('reads a microphone that was dropped as off', () => {
			microphone.drop();

			expect(participant.isMicrophoneEnabled).toBeFalse();
		});

		it('follows the publication once the microphone is published', () => {
			fake.publications = [micPublication()];
			fake.isMicrophoneEnabled = false;
			participant.bump();

			expect(participant.isMicrophoneEnabled).toBeFalse();
		});
	});

	describe('media state getters', () => {
		it('delegates isCameraEnabled/isMicrophoneEnabled/isScreenShareEnabled to LiveKit', () => {
			const fake = fakeLiveKitParticipant({
				isCameraEnabled: true,
				isMicrophoneEnabled: false,
				isScreenShareEnabled: true
			});
			const participant = modelFor(fake);

			expect(participant.isCameraEnabled).toBeTrue();
			expect(participant.isMicrophoneEnabled).toBeFalse();
			expect(participant.isScreenShareEnabled).toBeTrue();
		});

		it('never reports speaking while the microphone is disabled', () => {
			const fake = fakeLiveKitParticipant({ isMicrophoneEnabled: false });
			const participant = modelFor(fake);

			participant.setSpeaking(true);
			expect(participant.isSpeaking).toBeFalse();

			fake.isMicrophoneEnabled = true;
			expect(participant.isSpeaking).toBeTrue();
		});
	});

	describe('name', () => {
		it('returns the LiveKit name and prefers the decrypted name once set', () => {
			const participant = modelFor(fakeLiveKitParticipant({ name: 'Alice (encrypted)' }));

			expect(participant.name).toBe('Alice (encrypted)');

			participant.setDecryptedName('Alice');
			expect(participant.name).toBe('Alice');
		});
	});

	describe('raised hand', () => {
		it('reads the raise timestamp from the attributes the server writes', () => {
			const fake = fakeLiveKitParticipant({ attributes: raisedHandAttributes(1700) });
			const participant = modelFor(fake);

			expect(participant.handRaiseDate).toBe(1700);
			expect(participant.isHandRaised).toBeTrue();

			fake.attributes = loweredHandAttributes(MeetEventOrigin.MODERATOR);
			participant.bump();

			expect(participant.handRaiseDate).toBeUndefined();
			expect(participant.isHandRaised).toBeFalse();
		});

		it('queues the raised hands by raise time, breaking ties by identity', () => {
			const participants = [
				modelFor(fakeLiveKitParticipant({ identity: 'carol', attributes: raisedHandAttributes(300) })),
				modelFor(fakeLiveKitParticipant({ identity: 'dave' })),
				modelFor(fakeLiveKitParticipant({ identity: 'bob', attributes: raisedHandAttributes(100) })),
				modelFor(fakeLiveKitParticipant({ identity: 'alice', attributes: raisedHandAttributes(100) }))
			];

			const queue = raisedHandQueue(participants, (participant) => participant.handRaiseDate);

			expect(queue.map((participant) => participant.identity)).toEqual(['alice', 'bob', 'carol']);
		});
	});

	describe('moderation metadata', () => {
		it('reads the badge and promoted-moderator flag from the connection metadata', () => {
			const metadata = JSON.stringify({ badge: MeetRoomMemberUIBadge.MODERATOR, isPromotedModerator: true });
			const participant = modelFor(fakeLiveKitParticipant({ metadata }));

			expect(participant.getBadge()).toBe(MeetRoomMemberUIBadge.MODERATOR);
			expect(participant.hasBadge()).toBeTrue();
			expect(participant.isPromotedModerator()).toBeTrue();
		});

		it('defaults to the OTHER badge when metadata is missing or malformed', () => {
			const withoutMetadata = modelFor(fakeLiveKitParticipant({ metadata: undefined }));
			const malformed = modelFor(fakeLiveKitParticipant({ metadata: 'not-json{' }));

			expect(withoutMetadata.getBadge()).toBe(MeetRoomMemberUIBadge.OTHER);
			expect(withoutMetadata.hasBadge()).toBeFalse();
			expect(malformed.getBadge()).toBe(MeetRoomMemberUIBadge.OTHER);
			expect(malformed.isPromotedModerator()).toBeFalse();
		});
	});

	describe('chatAccessIn()', () => {
		const accessOf = (badge: MeetRoomMemberUIBadge, permissions: Record<string, boolean>) =>
			modelFor(fakeLiveKitParticipant({ metadata: JSON.stringify({ badge, permissions }) }));

		it('lets a moderator read and write the moderators chat with chatRead and chatWrite', () => {
			const moderator = accessOf(MeetRoomMemberUIBadge.MODERATOR, { chatRead: true, chatWrite: true });

			expect(moderator.chatAccessIn('moderators')).toEqual({ read: true, write: true });
			expect(moderator.chatAccessIn('all')).toEqual({ read: true, write: true });
		});

		it('lets a moderator without chatWrite only read the moderators chat', () => {
			const moderator = accessOf(MeetRoomMemberUIBadge.MODERATOR, { chatRead: true, chatWrite: false });

			expect(moderator.chatAccessIn('moderators')).toEqual({ read: true, write: false });
		});

		it('gives a speaker no access to the moderators chat', () => {
			const speaker = accessOf(MeetRoomMemberUIBadge.OTHER, { chatRead: true, chatWrite: true });

			expect(speaker.chatAccessIn('moderators')).toEqual({ read: false, write: false });
			expect(speaker.chatAccessIn('all')).toEqual({ read: true, write: true });
		});

		it('gives no access to any chat when the metadata is missing', () => {
			const unknown = modelFor(fakeLiveKitParticipant({ metadata: undefined }));

			expect(unknown.chatAccessIn('moderators')).toEqual({ read: false, write: false });
		});
	});
});
