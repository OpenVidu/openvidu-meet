import { Component, input, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetStorageService } from '../../../../../shared/services/storage.service';
import { ParticipantStream } from '../../models/participant.model';
import { MeetingUiConfigService } from '../../services/config/meeting-ui-config.service';
import { FileViewerService } from '../../services/file-viewer/file-viewer.service';
import { SmartLayoutService } from '../../services/layout/smart-layout.service';
import { ParticipantService } from '../../services/participant/participant.service';
import { StreamComponent } from '../stream/stream.component';
import { BaseLayoutComponent } from './base-layout.component';

@Component({ selector: 'ov-stream', template: '' })
class StreamStubComponent {
	readonly stream = input<ParticipantStream>();
}

const stream = (identity: string, isFloating = false): ParticipantStream =>
	({
		streamId: `camera-${identity}`,
		participant: { identity },
		isVideoLive: true,
		isCameraStream: true,
		isScreenStream: false,
		isPinned: false,
		isFloating
	}) as ParticipantStream;

describe('BaseLayoutComponent', () => {
	let fixture: ComponentFixture<BaseLayoutComponent>;
	let besideVideos: ReturnType<typeof signal<boolean>>;
	let storage: jasmine.SpyObj<MeetStorageService>;

	const local = () => fixture.nativeElement.querySelector('.local_participant') as HTMLElement;

	const settle = async () => {
		fixture.detectChanges();
		await fixture.whenStable();
	};

	beforeEach(async () => {
		besideVideos = signal(false);
		storage = jasmine.createSpyObj<MeetStorageService>('MeetStorageService', [
			'getLocalTileFloating',
			'setLocalTileFloating'
		]);
		storage.getLocalTileFloating.and.returnValue(true);
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: FileViewerService, useValue: { besideVideos } },
				{ provide: MeetStorageService, useValue: storage },
				{
					provide: ParticipantService,
					useValue: {
						localParticipant: signal({ streams: signal([stream('bob', true)]) }),
						remoteParticipants: signal([])
					}
				},
				{ provide: MeetingUiConfigService, useValue: { layoutRemoteParticipantsSignal: () => undefined } },
				{
					provide: SmartLayoutService,
					useValue: jasmine.createSpyObj<SmartLayoutService>('SmartLayoutService', [
						'initialize',
						'update',
						'clear'
					])
				}
			]
		});
		TestBed.overrideComponent(BaseLayoutComponent, {
			remove: { imports: [StreamComponent] },
			add: { imports: [StreamStubComponent] }
		});
		fixture = TestBed.createComponent(BaseLayoutComponent);
		await settle();
		// The tile glides to its corner on the next frame, which the tests start from.
		await new Promise((resolve) => requestAnimationFrame(resolve));
	});

	describe('the own video beside the file viewer', () => {
		it('floats over the layout, draggable and resizable, while the viewer covers the videos or is closed', () => {
			expect(local().classList).toContain('OV_floating');
			expect(local().querySelector('.resize-handle')).not.toBeNull();
		});

		it('is one more tile of the column while the viewer is beside the videos', async () => {
			besideVideos.set(true);
			await settle();

			expect(local().classList).not.toContain('OV_floating');
			expect(local().querySelector('.resize-handle')).toBeNull();
		});

		it('floats again where it was, at its size and with the choice remembered, when the viewer closes', async () => {
			fixture.componentInstance.currentDragPosition.set({ x: 120, y: 80 });
			local().style.setProperty('--ov-min-w', '300px');
			await settle();

			besideVideos.set(true);
			await settle();
			besideVideos.set(false);
			await settle();

			expect(local().classList).toContain('OV_floating');
			expect(local().style.transform).toContain('translate3d(120px, 80px, 0px)');
			expect(local().style.getPropertyValue('--ov-min-w')).toBe('300px');
			expect(storage.setLocalTileFloating).not.toHaveBeenCalled();
		});
	});
});
