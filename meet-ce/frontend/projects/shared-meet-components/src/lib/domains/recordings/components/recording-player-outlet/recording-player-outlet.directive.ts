import {
	DestroyRef,
	Directive,
	inject,
	input,
	inputBinding,
	OnInit,
	output,
	outputBinding,
	ViewContainerRef
} from '@angular/core';
import { MeetRecordingInfo } from '@openvidu-meet/typings';
import { RECORDING_PLAYER } from '../../models/recording-player.model';

/** Renders the recording player the `RECORDING_PLAYER` token loads, next to the element it is placed on. */
@Directive({ selector: 'ng-container[ovRecordingPlayerOutlet]' })
export class RecordingPlayerOutletDirective implements OnInit {
	private readonly loadPlayer = inject(RECORDING_PLAYER);
	private readonly viewContainer = inject(ViewContainerRef);
	private readonly destroyRef = inject(DestroyRef);

	readonly recording = input.required<MeetRecordingInfo>();
	readonly recordingSecret = input<string | undefined>(undefined);
	readonly showDetails = input(false);
	readonly retry = output<void>();

	async ngOnInit() {
		const player = await this.loadPlayer();

		if (this.destroyRef.destroyed) {
			return;
		}

		this.viewContainer.createComponent(player, {
			bindings: [
				inputBinding('recording', this.recording),
				inputBinding('recordingSecret', this.recordingSecret),
				inputBinding('showDetails', this.showDetails),
				outputBinding('retry', () => this.retry.emit())
			]
		});
	}
}
