import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import { E2eeService } from '../e2ee/e2ee.service';
import { LocalDevice } from '../../models/local-device.model';
import type { LocalAudioTrack, LocalVideoTrack, RemoteParticipant, TrackPublication } from '../livekit';
import { Track } from '../livekit';
import { FloatingTileService } from '../layout/floating-tile.service';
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
	let decrypt: (name: string, identity: string) => Promise<string>;
	let meetingLiveKit: { connect: jasmine.Spy; getRoom: jasmine.Spy; hasRemoteParticipant: () => boolean };
	let localMedia: {
		camera: LocalDevice<LocalVideoTrack>;
		microphone: LocalDevice<LocalAudioTrack>;
		publish: jasmine.Spy;
	};
	let remoteParticipants: Map<string, RemoteParticipant>;

	beforeEach(() => {
		decrypt = async (name) => name;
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
				{
					provide: MeetStorageService,
					useValue: {
						getLocalTileFloating: () => undefined,
						setLocalTileFloating: () => {},
						getFloatingTilePlacement: () => null,
						setFloatingTilePlacement: () => {}
					}
				},
				{
					provide: E2eeService,
					useValue: { decrypt: (name: string, identity: string) => decrypt(name, identity) }
				},
				{ provide: LoggerService, useValue: { get: () => ({ d: () => {}, w: () => {}, e: () => {} }) } }
			]
		});
		service = TestBed.inject(ParticipantService);
	});

	it('forgets the corner and size of the floating camera only when it is docked by hand', () => {
		const tile = TestBed.inject(FloatingTileService);
		tile.moveTo('top-left');

		service.setLocalCameraFloating(true);
		expect(tile.placement().corner).toBe('top-left');

		service.setLocalCameraFloating(false);
		expect(tile.placement()).toEqual({ corner: 'bottom-right' });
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

	describe('participants with another encryption key', () => {
		const settle = async () => {
			for (let i = 0; i < 5; i++) await Promise.resolve();
		};

		const cannotDecrypt = (...identities: string[]) => {
			decrypt = async (name, identity) => {
				if (identities.includes(identity)) throw new Error('Decryption failed');

				return name;
			};
		};

		it('lists a remote participant whose name cannot be decrypted, and shows it masked', async () => {
			cannotDecrypt('eve');
			await service.connect();
			service.addRemoteParticipant(remoteParticipant('eve').participant);
			service.addRemoteParticipant(remoteParticipant('bob').participant);
			await settle();

			expect(service.differentKeyParticipants().map(({ identity }) => identity)).toEqual(['eve']);
			expect(service.getRemoteParticipantByIdentity('eve')!.name).toBe('******');
		});

		it('does not list a participant whose decrypted name reads like a mask', async () => {
			decrypt = async () => '******';
			await service.connect();
			service.addRemoteParticipant(remoteParticipant('bob').participant);
			await settle();

			expect(service.differentKeyParticipants()).toEqual([]);
		});

		it('does not list a participant whose name is not encrypted, and keeps the name', async () => {
			cannotDecrypt('dave');
			const { participant } = remoteParticipant('dave');
			Object.assign(participant, { name: 'Dave Smith' });
			await service.connect();
			service.addRemoteParticipant(participant);
			await settle();

			expect(service.differentKeyParticipants()).toEqual([]);
			expect(service.getRemoteParticipantByIdentity('dave')!.name).toBe('Dave Smith');
		});

		it('tells the participants who were in the meeting when the local one joined from those who came later', async () => {
			cannotDecrypt('eve', 'mallory');
			remoteParticipants.set('eve', remoteParticipant('eve').participant);

			await service.connect();
			service.addRemoteParticipant(remoteParticipant('mallory').participant);
			await settle();

			expect(service.differentKeyParticipants()).toEqual([
				{ identity: 'eve', presentAtJoin: true },
				{ identity: 'mallory', presentAtJoin: false }
			]);
		});

		it('counts as present at the join a participant whose name fails to decrypt before the connection resolves', async () => {
			cannotDecrypt('eve');
			const eve = remoteParticipant('eve').participant;
			remoteParticipants.set('eve', eve);
			let resolveConnect!: () => void;
			meetingLiveKit.connect.and.callFake(() => new Promise<void>((resolve) => (resolveConnect = resolve)));

			const connecting = service.connect();
			service.addRemoteParticipant(eve);
			await settle();

			expect(service.differentKeyParticipants()).toEqual([]);

			resolveConnect();
			await connecting;

			expect(service.differentKeyParticipants()).toEqual([{ identity: 'eve', presentAtJoin: true }]);
		});
	});
});
