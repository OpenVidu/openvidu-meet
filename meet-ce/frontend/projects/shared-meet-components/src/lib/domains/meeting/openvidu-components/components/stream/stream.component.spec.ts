import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetingReactionsService } from '../../../services/meeting-reactions.service';
import { LocalDevice } from '../../models/local-device.model';
import { ParticipantModel } from '../../models/participant.model';
import { MeetingUiConfigService } from '../../services/config/meeting-ui-config.service';
import { SmartLayoutService } from '../../services/layout/smart-layout.service';
import { StreamLayoutStateService } from '../../services/layout/stream-layout-state.service';
import type { LocalParticipant, LocalVideoTrack, TrackPublication } from '../../services/livekit';
import { Track } from '../../services/livekit';
import { ParticipantService } from '../../services/participant/participant.service';
import { StreamComponent } from './stream.component';

describe('StreamComponent', () => {
	let fixture: ComponentFixture<StreamComponent>;
	let camera: LocalDevice<LocalVideoTrack>;
	let livekitParticipant: { publications: TrackPublication[]; isCameraEnabled: boolean };
	let participant: ParticipantModel;
	const cameraTrack = {
		isMuted: false,
		mediaStreamTrack: { readyState: 'live' },
		on: () => {},
		off: () => {},
		stop: () => {},
		detach: () => {}
	} as unknown as LocalVideoTrack;

	beforeEach(() => {
		camera = new LocalDevice<LocalVideoTrack>(Track.Kind.Video, signal(true));
		camera.attach(cameraTrack);
		camera.markAcquired();
		livekitParticipant = { publications: [], isCameraEnabled: false };
		participant = new ParticipantModel({
			participant: {
				identity: 'alice',
				sid: 'PA_alice',
				name: 'Alice',
				isLocal: true,
				attributes: {},
				getTrackPublications: () => livekitParticipant.publications,
				get isCameraEnabled() {
					return livekitParticipant.isCameraEnabled;
				}
			} as unknown as LocalParticipant,
			localCamera: camera
		});

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: SmartLayoutService, useValue: {} },
				{ provide: StreamLayoutStateService, useValue: {} },
				{ provide: ParticipantService, useValue: {} },
				{ provide: MeetingReactionsService, useValue: {} },
				{
					provide: MeetingUiConfigService,
					useValue: { displayAudioDetectionSignal: signal(true), displayParticipantNameSignal: signal(true) }
				}
			]
		});
		TestBed.overrideComponent(StreamComponent, {
			set: { template: '', templateUrl: undefined, styleUrls: [], imports: [] }
		});
		fixture = TestBed.createComponent(StreamComponent);
		fixture.componentRef.setInput('stream', participant.streams()[0]);
	});

	it('shows the local camera, not the avatar, while it is not yet published', () => {
		const stream = fixture.componentInstance.stream();

		expect(stream?.videoTrack).toBe(cameraTrack as unknown as Track);
		expect(fixture.componentInstance.avatarView().show).toBeFalse();
	});

	it('shows the avatar when the camera is off', () => {
		camera.drop();
		fixture.componentRef.setInput('stream', participant.streams()[0]);

		expect(fixture.componentInstance.avatarView().show).toBeTrue();
	});
});
