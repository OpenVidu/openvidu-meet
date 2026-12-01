import { Component, input, output, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MeetRecordingInfo } from '@openvidu-meet/typings';
import { RECORDING_PLAYER, RecordingPlayer } from '../../models/recording-player.model';
import { RecordingService } from '../../services/recording.service';
import { RecordingVideoPlayerComponent } from '../recording-video-player/recording-video-player.component';
import { RecordingPlayerOutletDirective } from './recording-player-outlet.directive';

@Component({
	selector: 'ov-test-player',
	template: '{{ recording().recordingId }}|{{ recordingSecret() }}|{{ showDetails() }}'
})
class TestPlayerComponent implements RecordingPlayer {
	recording = input.required<MeetRecordingInfo>();
	recordingSecret = input<string | undefined>(undefined);
	showDetails = input(false);
	retry = output<void>();
}

@Component({
	imports: [RecordingPlayerOutletDirective],
	template: `<ng-container
		ovRecordingPlayerOutlet
		[recording]="recording()"
		[recordingSecret]="secret()"
		[showDetails]="true"
		(retry)="retries = retries + 1"
	/>`
})
class HostComponent {
	recording = signal({ recordingId: 'rec-1', status: 'complete' } as MeetRecordingInfo);
	secret = signal<string | undefined>('s1');
	retries = 0;
}

describe('RecordingPlayerOutletDirective', () => {
	const render = async () => {
		const fixture = TestBed.createComponent(HostComponent);
		await fixture.whenStable();
		await fixture.whenStable();
		return fixture;
	};

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: RecordingService, useValue: { getRecordingMediaUrl: () => 'media-url' } }
			]
		});
	});

	it("renders CE's player by default, in its own host tag", async () => {
		const fixture = await render();

		expect(fixture.nativeElement.querySelector('ov-recording-video-player')).not.toBeNull();
		expect(fixture.nativeElement.querySelector('video')!.getAttribute('src')).toBe('media-url');
	});

	describe('with a player of its own', () => {
		beforeEach(() => {
			TestBed.overrideProvider(RECORDING_PLAYER, { useValue: async () => TestPlayerComponent });
		});

		it('gives it the recording, the secret and showDetails, and keeps them current', async () => {
			const fixture = await render();
			expect(fixture.nativeElement.querySelector('ov-test-player').textContent).toBe('rec-1|s1|true');

			fixture.componentInstance.secret.set('s2');
			await fixture.whenStable();

			expect(fixture.nativeElement.querySelector('ov-test-player').textContent).toBe('rec-1|s2|true');
		});

		it('passes its retry output to the page', async () => {
			const fixture = await render();
			const player = fixture.debugElement.query(By.directive(TestPlayerComponent));

			(player.componentInstance as TestPlayerComponent).retry.emit();

			expect(fixture.componentInstance.retries).toBe(1);
		});
	});

	it("exports CE's player as the default of the token", async () => {
		const loader = TestBed.inject(RECORDING_PLAYER);

		expect(await loader()).toBe(RecordingVideoPlayerComponent);
	});
});
