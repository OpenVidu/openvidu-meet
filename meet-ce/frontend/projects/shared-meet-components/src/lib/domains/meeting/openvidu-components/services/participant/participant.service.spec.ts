import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import { E2eeService } from '../e2ee/e2ee.service';
import type { RemoteParticipant, TrackPublication } from '../livekit';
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
	let connectRoom: () => Promise<void>;
	let room: { localParticipant: unknown; remoteParticipants: Map<string, RemoteParticipant> };

	beforeEach(() => {
		decrypt = async (name) => name;

		connectRoom = async () => {};

		room = {
			localParticipant: { ...remoteParticipant('me').participant, isLocal: true },
			remoteParticipants: new Map()
		};
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				ParticipantService,
				StreamLayoutStateService,
				{
					provide: MeetingLiveKitService,
					useValue: { hasRemoteParticipant: () => true, connect: () => connectRoom(), getRoom: () => room }
				},
				{ provide: LocalMediaService, useValue: { publish: async () => {} } },
				{ provide: MeetStorageService, useValue: { getLocalTileFloating: () => false } },
				{
					provide: E2eeService,
					useValue: { decrypt: (name: string, identity: string) => decrypt(name, identity) }
				},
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
			room.remoteParticipants.set('eve', remoteParticipant('eve').participant);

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
			room.remoteParticipants.set('eve', eve);
			let resolveConnect!: () => void;
			connectRoom = () => new Promise<void>((resolve) => (resolveConnect = resolve));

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
