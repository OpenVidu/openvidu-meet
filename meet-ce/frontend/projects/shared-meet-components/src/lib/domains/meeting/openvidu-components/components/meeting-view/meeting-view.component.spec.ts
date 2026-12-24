import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { DialogService } from '../../../../../shared/services/dialog.service';
import { MeetingConnectError } from '../../models/meeting-connect-error.model';
import { MeetingConnectionError } from '../../models/meeting-view-state.model';
import { ChatService } from '../../services/chat/chat.service';
import { MeetingUiConfigService } from '../../services/config/meeting-ui-config.service';
import { DeviceService } from '../../services/device/device.service';
import { FileViewerService } from '../../services/file-viewer/file-viewer.service';
import { LocalMediaService } from '../../services/local-media/local-media.service';
import { MeetingEndingSoonService } from '../../services/meeting-ending-soon/meeting-ending-soon.service';
import { MeetingEventsService } from '../../services/meeting-events/meeting-events.service';
import { MeetingLiveKitService } from '../../services/meeting-livekit/meeting-livekit.service';
import { MeetingPhaseService } from '../../services/meeting-phase/meeting-phase.service';
import { PanelService } from '../../services/panel/panel.service';
import { ParticipantService } from '../../services/participant/participant.service';
import { MediaStorageService } from '../../services/storage/storage.service';
import { MeetingTranslateService } from '../../services/translate/meeting-translate.service';
import { ViewportService } from '../../services/viewport/viewport.service';
import { VirtualBackgroundService } from '../../services/virtual-background/virtual-background.service';
import { MeetingViewComponent } from './meeting-view.component';

class LoggerServiceStub {
	get() {
		return { d: () => {}, v: () => {}, w: () => {}, e: () => {} };
	}
}

/** Lets every continuation chained onto a settled promise run before the expectations read it. */
async function flush(): Promise<void> {
	for (let i = 0; i < 5; i++) await Promise.resolve();
}

/** A token the participant has committed to but that has not been minted yet. */
class DeferredToken {
	private settle!: (token: string) => void;
	private fail!: (error: unknown) => void;
	readonly promise = new Promise<string>((resolve, reject) => {
		this.settle = resolve;
		this.fail = reject;
	});

	resolve(token = 'minted-token'): Promise<void> {
		this.settle(token);
		return flush();
	}

	reject(error: unknown = new Error('mint failed')): Promise<void> {
		this.fail(error);
		return flush();
	}
}

/**
 * The phase machine of the meeting view, which owns when the join token is minted. Minting reserves
 * the participant name, checks the meeting's capacity and creates the LiveKit room, so it must
 * happen exactly once and only for a join the participant is still around to complete.
 */
describe('MeetingViewComponent', () => {
	let fixture: ComponentFixture<MeetingViewComponent>;
	let component: MeetingViewComponent;
	let showPrejoin: ReturnType<typeof signal<boolean>>;
	let meetingLiveKitService: jasmine.SpyObj<MeetingLiveKitService>;
	let participantService: jasmine.SpyObj<ParticipantService>;
	let dialogService: jasmine.SpyObj<DialogService>;
	let tokenProvider: jasmine.Spy<() => Promise<string>>;
	let acquire: jasmine.Spy<() => Promise<void>>;
	let initializeDevices: jasmine.Spy<() => Promise<void>>;
	let clearDevices: jasmine.Spy<() => void>;
	let trackMeetingEnd: jasmine.Spy<(endsAt: number | undefined) => void>;

	/** Runs the device initialization the view waits on before it decides its first phase. */
	async function startView(): Promise<void> {
		fixture.detectChanges();
		await flush();
	}

	beforeEach(async () => {
		showPrejoin = signal(true);
		tokenProvider = jasmine.createSpy('tokenProvider').and.resolveTo('minted-token');
		acquire = jasmine.createSpy('acquire').and.resolveTo();
		initializeDevices = jasmine.createSpy('initializeDevices').and.resolveTo();
		clearDevices = jasmine.createSpy('clearDevices');
		trackMeetingEnd = jasmine.createSpy('trackMeetingEnd');

		meetingLiveKitService = jasmine.createSpyObj<MeetingLiveKitService>('MeetingLiveKitService', [
			'init',
			'initializeAndSetToken',
			'getRoom',
			'getRoomName',
			'teardown',
			'disconnect'
		]);
		meetingLiveKitService.getRoom.and.returnValue({} as never);
		meetingLiveKitService.getRoomName.and.returnValue('room-1');
		meetingLiveKitService.teardown.and.resolveTo();
		meetingLiveKitService.disconnect.and.resolveTo();

		participantService = jasmine.createSpyObj<ParticipantService>('ParticipantService', [
			'connect',
			'clear',
			'localParticipant',
			'getMyName',
			'getMyIdentity'
		]);
		participantService.connect.and.resolveTo();
		participantService.localParticipant.and.returnValue(undefined);

		dialogService = jasmine.createSpyObj<DialogService>('DialogService', ['showDialog', 'showBlockingDialog']);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: LoggerService, useClass: LoggerServiceStub },
				{ provide: MeetingLiveKitService, useValue: meetingLiveKitService },
				{ provide: ParticipantService, useValue: participantService },
				{ provide: DialogService, useValue: dialogService },
				{ provide: ChatService, useValue: { clear: () => {} } },
				{
					provide: MeetingUiConfigService,
					useValue: {
						showPrejoin: () => showPrejoin(),
						getLivekitUrl: () => 'wss://lk.test',
						getCurrentParticipantName: () => 'Alice',
						tokenErrorSignal: signal(undefined),
						backgroundEffectsButtonSignal: signal(true),
						showBackgroundEffectsButton: signal(true)
					} as unknown as MeetingUiConfigService
				},
				{
					provide: DeviceService,
					useValue: {
						initializeDevices,
						clear: clearDevices
					} as unknown as DeviceService
				},
				{
					provide: MediaStorageService,
					useValue: {
						getParticipantName: () => 'Alice',
						setParticipantName: () => {}
					} as unknown as MediaStorageService
				},
				{
					provide: LocalMediaService,
					useValue: { acquire, release: () => {} } as unknown as LocalMediaService
				},
				{ provide: MeetingEndingSoonService, useValue: { trackMeetingEnd } },
				{ provide: MeetingEventsService, useValue: { bindRoom: () => {} } as unknown as MeetingEventsService },
				{
					provide: MeetingTranslateService,
					useValue: { translate: (key: string) => key } as unknown as MeetingTranslateService
				},
				{
					provide: FileViewerService,
					useValue: {
						areaWidth: signal(0),
						columnWidth: signal(180),
						besideVideos: signal(false)
					} as unknown as FileViewerService
				},
				{
					provide: PanelService,
					useValue: {
						closePanel: () => {},
						isBackgroundEffectsPanelOpened: () => false
					} as unknown as PanelService
				},
				{
					provide: VirtualBackgroundService,
					useValue: {
						isBackgroundApplied: () => false,
						applyBackgroundFromStorage: () => Promise.resolve(),
						removeBackground: () => Promise.resolve()
					} as unknown as VirtualBackgroundService
				},
				{
					provide: ViewportService,
					useValue: { shouldShowLandscapeWarning: () => false } as unknown as ViewportService
				}
			]
		});

		// The live stage is not what is under test here, and rendering it would pull in the whole
		// component tree (toolbar, panels, layout, LiveKit-backed streams).
		TestBed.overrideComponent(MeetingViewComponent, { set: { template: '', imports: [], styles: [] } });

		fixture = TestBed.createComponent(MeetingViewComponent);
		component = fixture.componentInstance;
		fixture.componentRef.setInput('tokenProvider', tokenProvider);
	});

	describe('reaching the join', () => {
		it('waits in the prejoin without minting anything', async () => {
			await startView();

			expect(component.phase()).toBe('prejoin');
			expect(tokenProvider).not.toHaveBeenCalled();
		});

		it('joins straight away when the consumer asks for no prejoin', async () => {
			showPrejoin.set(false);

			await startView();

			expect(tokenProvider).toHaveBeenCalledTimes(1);
			expect(component.phase()).toBe('live');
		});

		it('mints the token when the participant clicks join', async () => {
			await startView();

			component._onReadyToJoin();
			await flush();

			expect(tokenProvider).toHaveBeenCalledTimes(1);
			expect(meetingLiveKitService.initializeAndSetToken).toHaveBeenCalledWith('minted-token', 'wss://lk.test');
			expect(component.phase()).toBe('live');
		});
	});

	describe('a join committed to twice', () => {
		it('mints once when the join button is clicked again before the view catches up', async () => {
			const mint = new DeferredToken();
			tokenProvider.and.returnValue(mint.promise);
			await startView();

			component._onReadyToJoin();
			component._onReadyToJoin();
			await mint.resolve();

			expect(tokenProvider).toHaveBeenCalledTimes(1);
			expect(participantService.connect).toHaveBeenCalledTimes(1);
		});

		it('mints once when the join is repeated after it went live', async () => {
			await startView();
			component._onReadyToJoin();
			await flush();
			expect(component.phase()).toBe('live');

			component._onReadyToJoin();
			await flush();

			expect(tokenProvider).toHaveBeenCalledTimes(1);
		});
	});

	describe('a participant who leaves while the token is in flight', () => {
		it('does not connect the meeting they walked out of', async () => {
			const mint = new DeferredToken();
			tokenProvider.and.returnValue(mint.promise);
			await startView();
			component._onReadyToJoin();

			fixture.destroy();
			await mint.resolve();

			expect(meetingLiveKitService.initializeAndSetToken).not.toHaveBeenCalled();
			expect(participantService.connect).not.toHaveBeenCalled();
		});

		it('does not report a failed mint to a view that is already gone', async () => {
			const mint = new DeferredToken();
			tokenProvider.and.returnValue(mint.promise);
			await startView();
			component._onReadyToJoin();

			fixture.destroy();
			await mint.reject();

			expect(dialogService.showDialog).not.toHaveBeenCalled();
		});
	});

	describe('a participant who leaves while the meeting is starting', () => {
		it('mints nothing when the devices get ready after they left', async () => {
			showPrejoin.set(false);
			fixture.detectChanges();

			fixture.destroy();
			await flush();

			expect(tokenProvider).not.toHaveBeenCalled();
		});

		it('clears the devices that got ready after they left', async () => {
			let ready!: () => void;
			initializeDevices.and.returnValue(new Promise<void>((resolve) => (ready = resolve)));
			fixture.detectChanges();
			fixture.destroy();
			await flush();
			clearDevices.calls.reset();

			ready();
			await flush();

			expect(clearDevices).toHaveBeenCalledTimes(1);
		});

		it('does not connect once the camera and microphone open', async () => {
			let opened!: () => void;
			acquire.and.returnValue(new Promise<void>((resolve) => (opened = resolve)));
			await startView();
			component._onReadyToJoin();
			await flush();

			fixture.destroy();
			opened();
			await flush();

			expect(participantService.connect).not.toHaveBeenCalled();
		});

		it('does not report the connection that leaving cut short', async () => {
			let cutShort!: (error: Error) => void;
			participantService.connect.and.returnValue(new Promise<void>((_, reject) => (cutShort = reject)));
			await startView();
			component._onReadyToJoin();
			await flush();

			fixture.destroy();
			cutShort(new MeetingConnectError('CANCELLED', 'cancelled'));
			await flush();

			expect(dialogService.showDialog).not.toHaveBeenCalled();
		});

		it('is still told that the meeting is full when the refusal closed the view first', async () => {
			let refuse!: (error: Error) => void;
			participantService.connect.and.returnValue(new Promise<void>((_, reject) => (refuse = reject)));
			await startView();
			component._onReadyToJoin();
			await flush();

			fixture.destroy();
			refuse(new MeetingConnectError('MEETING_FULL', 'full'));
			await flush();

			expect(dialogService.showDialog).toHaveBeenCalledOnceWith(
				jasmine.objectContaining({ message: 'ERRORS.MEETING_FULL' })
			);
		});
	});

	describe('a participant who closes the meeting they are in', () => {
		it('stops announcing its end', async () => {
			meetingLiveKitService.disconnect.and.callFake(async (left) => left?.());
			await startView();
			component._onReadyToJoin();
			await flush();

			fixture.destroy();
			await flush();

			expect(trackMeetingEnd).toHaveBeenCalledOnceWith(undefined);
		});
	});

	describe('a mint that fails', () => {
		it('reports it and joins nothing', async () => {
			const mint = new DeferredToken();
			tokenProvider.and.returnValue(mint.promise);
			await startView();

			component._onReadyToJoin();
			await mint.reject();

			expect(dialogService.showDialog).toHaveBeenCalled();
			expect(participantService.connect).not.toHaveBeenCalled();
		});
	});

	/** The consumer answers the token only once the participant is let in, keeping the view waiting. */
	describe('a participant who waits to be let in', () => {
		let meetingPhase: MeetingPhaseService;
		let mint: DeferredToken;

		beforeEach(async () => {
			meetingPhase = TestBed.inject(MeetingPhaseService);
			mint = new DeferredToken();
			tokenProvider.and.returnValue(mint.promise);
			await startView();
			component._onReadyToJoin();
			meetingPhase.set('waiting');
		});

		it('asks for no second token while waiting', async () => {
			component._onReadyToJoin();
			await flush();

			expect(tokenProvider).toHaveBeenCalledTimes(1);
			expect(component.phase()).toBe('waiting');
		});

		it('connects with the token answered once let in', async () => {
			meetingPhase.set('connecting');
			await mint.resolve('admitted-token');

			expect(meetingLiveKitService.initializeAndSetToken).toHaveBeenCalledWith('admitted-token', 'wss://lk.test');
			expect(component.phase()).toBe('live');
		});

		it('shows the connection error when the wait could not reach Meet', async () => {
			await mint.reject(new MeetingConnectionError('unreachable'));

			expect(component.phase()).toBe('error');
			expect(dialogService.showDialog).toHaveBeenCalledWith(
				jasmine.objectContaining({ message: 'ERRORS.MEETING_CONNECTION_FAILED' })
			);
			expect(participantService.connect).not.toHaveBeenCalled();
		});
	});
});
