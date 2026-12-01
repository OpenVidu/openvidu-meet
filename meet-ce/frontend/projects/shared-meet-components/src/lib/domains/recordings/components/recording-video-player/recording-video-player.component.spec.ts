import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MeetRecordingInfo, MeetRecordingLayout, MeetRecordingStatus } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { RecordingService } from '../../services/recording.service';
import { RecordingVideoPlayerComponent } from './recording-video-player.component';

describe('RecordingVideoPlayerComponent', () => {
	let fixture: ComponentFixture<RecordingVideoPlayerComponent>;
	let recordingService: { getRecordingMediaUrl: jasmine.Spy; playRecording: jasmine.Spy };

	const recordingOf = (overrides: Partial<MeetRecordingInfo> = {}): MeetRecordingInfo =>
		({
			recordingId: 'room--EG_abc--1',
			status: MeetRecordingStatus.COMPLETE,
			layout: MeetRecordingLayout.GRID,
			...overrides
		}) as MeetRecordingInfo;

	const render = async (recording: MeetRecordingInfo, recordingSecret?: string) => {
		fixture = TestBed.createComponent(RecordingVideoPlayerComponent);
		fixture.componentRef.setInput('recording', recording);
		fixture.componentRef.setInput('recordingSecret', recordingSecret);
		await fixture.whenStable();
	};

	const element = (): HTMLElement => fixture.nativeElement;

	beforeEach(() => {
		recordingService = {
			getRecordingMediaUrl: jasmine.createSpy('getRecordingMediaUrl').and.returnValue('media-url'),
			playRecording: jasmine.createSpy('playRecording')
		};

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: RecordingService, useValue: recordingService },
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
	});

	it('plays the media URL it builds from the recording and its secret', async () => {
		await render(recordingOf(), 'secret-1');

		expect(recordingService.getRecordingMediaUrl).toHaveBeenCalledWith('room--EG_abc--1', 'secret-1');
		expect(element().querySelector('video')!.getAttribute('src')).toBe('media-url');
	});

	it('opens no context menu on the video', async () => {
		await render(recordingOf());

		const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
		element().querySelector('video')!.dispatchEvent(event);

		expect(event.defaultPrevented).toBeTrue();
	});

	it('emits retry when the person asks for the recording again', async () => {
		await render(recordingOf({ status: MeetRecordingStatus.STARTING }));
		const retried = jasmine.createSpy('retry');
		fixture.componentInstance.retry.subscribe(retried);

		element().querySelector<HTMLButtonElement>('button')!.click();

		expect(retried).toHaveBeenCalledTimes(1);
	});

	describe('a complete recording of a layout it does not know', () => {
		const unknown = () => recordingOf({ layout: 'another-layout' as MeetRecordingLayout });

		it('says it cannot be played here and plays nothing', async () => {
			await render(unknown());

			expect(element().querySelector('video')).toBeNull();
			expect(element().textContent).toContain('RECORDINGS.PLAYER.UNSUPPORTED_LAYOUT_TITLE');
			expect(recordingService.getRecordingMediaUrl).not.toHaveBeenCalled();
		});

		it('opens the recording in Meet with its secret', async () => {
			await render(unknown(), 'secret-1');

			element().querySelector<HTMLButtonElement>('button')!.click();

			expect(recordingService.playRecording).toHaveBeenCalledOnceWith('room--EG_abc--1', 'secret-1');
		});

		it('opens the recording in Meet without a secret when it has none', async () => {
			await render(unknown());

			element().querySelector<HTMLButtonElement>('button')!.click();

			expect(recordingService.playRecording).toHaveBeenCalledOnceWith('room--EG_abc--1', undefined);
		});
	});

	it('keeps the status message of a recording that is not complete, whatever its layout', async () => {
		await render(
			recordingOf({ status: MeetRecordingStatus.FAILED, layout: 'another-layout' as MeetRecordingLayout })
		);

		expect(element().textContent).not.toContain('RECORDINGS.PLAYER.UNSUPPORTED_LAYOUT_TITLE');
		expect(element().textContent).toContain('RECORDINGS.PLAYER.NOT_AVAILABLE');
	});
});
