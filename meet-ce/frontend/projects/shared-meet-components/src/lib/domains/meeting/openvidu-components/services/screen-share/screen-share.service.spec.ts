import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '../../../../../shared/services/logger.service';
import { StreamLayoutStateService } from '../layout/stream-layout-state.service';
import { ParticipantService } from '../participant/participant.service';
import { ScreenShareService } from './screen-share.service';

describe('ScreenShareService', () => {
	let service: ScreenShareService;
	let setScreenShareEnabled: jasmine.Spy;

	beforeEach(() => {
		setScreenShareEnabled = jasmine.createSpy('setScreenShareEnabled').and.resolveTo(undefined);
		TestBed.configureTestingModule({
			providers: [
				{
					provide: ParticipantService,
					useValue: { localParticipant: signal({ setScreenShareEnabled, bump: () => undefined }) }
				},
				{
					provide: StreamLayoutStateService,
					useValue: jasmine.createSpyObj<StreamLayoutStateService>('StreamLayoutStateService', [
						'unpinAllStreams',
						'toggleStreamPinned',
						'recordScreenSharePublication'
					])
				},
				{
					provide: LoggerService,
					useValue: { get: () => ({ d: () => undefined, w: () => undefined, e: () => undefined }) }
				}
			]
		});
		service = TestBed.inject(ScreenShareService);
	});

	const requestedStates = () => setScreenShareEnabled.calls.allArgs().map(([enabled]) => enabled);
	const settle = () => new Promise((resolve) => setTimeout(resolve));

	it('stops a share only once its start has published every track', async () => {
		let publish!: (track: undefined) => void;
		const published = new Promise<undefined>((resolve) => (publish = resolve));
		setScreenShareEnabled.and.returnValues(published, Promise.resolve(undefined));

		const start = service.setEnabled(true);
		const stop = service.setEnabled(false);
		await settle();
		expect(requestedStates()).toEqual([true]);

		publish(undefined);
		await Promise.all([start, stop]);
		expect(requestedStates()).toEqual([true, false]);
	});

	it('still stops after a start that failed', async () => {
		setScreenShareEnabled.and.returnValues(Promise.reject(new Error('denied')), Promise.resolve(undefined));

		await expectAsync(service.setEnabled(true)).toBeRejectedWithError('denied');
		await service.setEnabled(false);

		expect(requestedStates()).toEqual([true, false]);
	});

	it('takes a share the browser ended and that cannot be stopped as over', async () => {
		let end!: () => void;
		const track = {
			trackSid: 'TR_screen',
			addListener: (_event: string, listener: () => void) => (end = listener)
		};
		setScreenShareEnabled.and.returnValues(Promise.resolve(track), Promise.reject(new Error('gone')));
		await service.setEnabled(true);

		end();
		await settle();

		expect(requestedStates()).toEqual([true, false]);
	});
});
