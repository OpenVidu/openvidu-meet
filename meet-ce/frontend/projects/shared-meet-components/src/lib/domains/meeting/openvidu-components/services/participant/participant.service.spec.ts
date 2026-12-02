import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import { E2eeService } from '../e2ee/e2ee.service';
import { LocalDevice } from '../../models/local-device.model';
import type { LocalAudioTrack, LocalVideoTrack, RemoteParticipant, TrackPublication } from '../livekit';
import { Track } from '../livekit';
import { StreamLayoutStateService } from '../layout/stream-layout-state.service';
import { LocalMediaService } from '../local-media/local-media.service';
import { MeetingLiveKitService } from '../meeting-livekit/meeting-livekit.service';
import { ParticipantService } from './participant.service';

const remoteParticipant = (identity: string) => {
	const publications: TrackPublication[] = [];
	const participant = {
		identity,
		sid: `PA_${identity}`,
		name: identity,
		metadata: undefined,
		isLocal: false,
		getTrackPublications: () => [...publications]
	} as unknown as RemoteParticipant;

	return { participant, publications };
};

describe('ParticipantService', () => {
	let service: ParticipantService;
	let meetingLiveKit: { connect: jasmine.Spy; getRoom: jasmine.Spy; hasRemoteParticipant: () => boolean };
	let localMedia: {
		camera: LocalDevice<LocalVideoTrack>;
		microphone: LocalDevice<LocalAudioTrack>;
		publish: jasmine.Spy;
	};
	let remoteParticipants: Map<string, RemoteParticipant>;

	beforeEach(() => {
		remoteParticipants = new Map();
		meetingLiveKit = {
			connect: jasmine.createSpy('connect').and.resolveTo(),
			getRoom: jasmine.createSpy('getRoom').and.callFake(() => ({
				localParticipant: {
					identity: 'alice',
					sid: 'PA_alice',
					name: 'alice',
					isLocal: true,
					getTrackPublications: () => []
				},
				remoteParticipants
			})),
			hasRemoteParticipant: () => true
		};
		localMedia = {
			camera: new LocalDevice<LocalVideoTrack>(Track.Kind.Video, signal(true)),
			microphone: new LocalDevice<LocalAudioTrack>(Track.Kind.Audio, signal(true)),
			publish: jasmine.createSpy('publish').and.returnValue(new Promise(() => {}))
		};
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				ParticipantService,
				StreamLayoutStateService,
				{ provide: MeetingLiveKitService, useValue: meetingLiveKit },
				{ provide: LocalMediaService, useValue: localMedia },
				{ provide: MeetStorageService, useValue: { getLocalTileFloating: () => undefined } },
				{ provide: E2eeService, useValue: { decryptOrMask: async (name: string) => name } },
				{ provide: LoggerService, useValue: { get: () => ({ d: () => {}, w: () => {}, e: () => {} }) } }
			]
		});
		service = TestBed.inject(ParticipantService);
	});

	it('reports a published track as soon as a participant already in the meeting publishes one', () => {
		const { participant, publications } = remoteParticipant('bob');
		service.addRemoteParticipant(participant);

		expect(service.hasRoomTracksPublished()).toBeFalse();

		publications.push({ trackSid: 'TR_mic' } as TrackPublication);
		service.addRemoteParticipant(participant);

		expect(service.hasRoomTracksPublished()).toBeTrue();
	});

	describe('connecting', () => {
		it('resolves while the local devices are still being published, with the participants in the meeting added', async () => {
			const { participant } = remoteParticipant('bob');
			remoteParticipants.set('bob', participant);

			await service.connect();

			expect(localMedia.publish).toHaveBeenCalledOnceWith(service.localParticipant());
			expect(service.remoteParticipants().map((p) => p.identity)).toEqual(['bob']);
		});

		it('starts publishing once the participants in the meeting are added', async () => {
			const { participant } = remoteParticipant('bob');
			remoteParticipants.set('bob', participant);
			let remotesWhenPublishing: string[] = [];
			localMedia.publish.and.callFake(() => {
				remotesWhenPublishing = service.remoteParticipants().map((p) => p.identity);
				return new Promise(() => {});
			});

			await service.connect();

			expect(remotesWhenPublishing).toEqual(['bob']);
		});

		it('rejects when the room connection fails, without publishing', async () => {
			meetingLiveKit.connect.and.rejectWith(new Error('no connection'));

			await expectAsync(service.connect()).toBeRejectedWithError('no connection');
			expect(localMedia.publish).not.toHaveBeenCalled();
		});
	});
});
