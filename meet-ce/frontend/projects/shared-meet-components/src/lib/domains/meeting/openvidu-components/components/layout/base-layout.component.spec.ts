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
			'setLocalTileFloating',
			'getFloatingTilePlacement',
			'setFloatingTilePlacement'
		]);
		storage.getLocalTileFloating.and.returnValue(true);
		storage.getFloatingTilePlacement.and.returnValue({ corner: 'top-left', width: 300 });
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
			besideVideos.set(true);
			await settle();
			besideVideos.set(false);
			await settle();

			expect(local().classList).toContain('OV_floating');
			expect(local().dataset['corner']).toBe('top-left');
			expect(local().style.getPropertyValue('--ov-floating-width')).toBe('300px');
			expect(storage.setLocalTileFloating).not.toHaveBeenCalled();
			expect(storage.setFloatingTilePlacement).not.toHaveBeenCalled();
		});
	});

	describe('resizing the own video', () => {
		const handle = () => local().querySelector<HTMLElement>('.resize-se')!;

		const drag = (x: number) => {
			handle().setPointerCapture = () => {};

			handle().dispatchEvent(new PointerEvent('pointerdown', { clientX: 0 }));
			handle().dispatchEvent(new PointerEvent('pointermove', { clientX: x }));
		};

		const release = () => handle().dispatchEvent(new PointerEvent('lostpointercapture'));

		beforeEach(() => {
			Object.assign(fixture.nativeElement.style, { display: 'block', width: '800px', height: '600px' });
		});

		it('remembers the size it is given', () => {
			drag(100);
			release();

			expect(local().offsetWidth).toBe(400);
			expect(storage.setFloatingTilePlacement).toHaveBeenCalledOnceWith({ corner: 'top-left', width: 400 });
		});

		it('keeps the remembered size when it cannot grow any further', () => {
			fixture.nativeElement.style.width = '300px';
			expect(local().offsetWidth).toBe(270);

			drag(50);
			release();
			expect(storage.setFloatingTilePlacement).not.toHaveBeenCalled();

			fixture.nativeElement.style.width = '800px';
			expect(local().offsetWidth).toBe(300);
		});

		it('keeps the remembered size when the area shrinks under a handle that does not move', () => {
			drag(0);
			fixture.nativeElement.style.width = '300px';
			release();

			expect(storage.setFloatingTilePlacement).not.toHaveBeenCalled();
		});

		it('gives up when the video stops floating halfway', async () => {
			drag(-100);
			besideVideos.set(true);
			await settle();

			expect(local().style.transform).toBe('');

			besideVideos.set(false);
			await settle();
			handle().dispatchEvent(new PointerEvent('pointermove', { clientX: 50 }));

			expect(local().offsetWidth).toBe(300);
			expect(storage.setFloatingTilePlacement).not.toHaveBeenCalled();
		});
	});

	it('leaves the keys to the browser once the own video is in the grid', async () => {
		besideVideos.set(true);
		await settle();
		const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
		local().dispatchEvent(event);

		expect(event.defaultPrevented).toBeFalse();
	});
});
