import { Component, computed, input } from '@angular/core';
import { FormControl } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
	MeetRecordingAudioCodec,
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingVideoCodec
} from '@openvidu-meet/typings';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { EncodingSetting } from '../../../../shared/models/broadcast.model';
import { formatBytes } from '../../../../shared/utils/format.utils';
import { RoomsMaterialSymbol } from '../../icons/rooms-material-symbols';
import {
	closestEncodingPreset,
	EncodingFormat,
	encodingDimensions,
	joinEncodingPreset,
	recordingBytesPerHour,
	splitEncodingPreset
} from '../../utils/encoding.utils';

interface FormatChoice {
	key: keyof EncodingFormat;
	icon: RoomsMaterialSymbol;
	titleKey: string;
	descriptionKey: string;
	options: { value: EncodingFormat[keyof EncodingFormat]; labelKey: string }[];
}

const KEY = 'ROOMS.WIZARD.ENCODING';

/** Codec names are not translated; the server's default one has no name. */
const VIDEO_CODEC_NAMES: Record<MeetRecordingVideoCodec, string> = {
	DEFAULT_VC: '',
	H264_BASELINE: 'H.264 Baseline',
	H264_MAIN: 'H.264 Main',
	H264_HIGH: 'H.264 High',
	VP8: 'VP8'
};

const AUDIO_CODEC_NAMES: Record<MeetRecordingAudioCodec, string> = {
	DEFAULT_AC: '',
	OPUS: 'Opus',
	AAC: 'AAC',
	AC_MP3: 'MP3'
};

/**
 * The format and quality of a room's recordings or broadcasts: the choices of a preset, or the values of
 * the options set through the REST API, read-only until a preset replaces them.
 */
@Component({
	selector: 'ov-wizard-encoding',
	imports: [MatButtonModule, MatIconModule, TranslatePipe],
	templateUrl: './wizard-encoding.component.html',
	styleUrl: './wizard-encoding.component.scss'
})
export class WizardEncodingComponent {
	readonly context = input.required<'recording' | 'broadcast'>();
	readonly control = input.required<FormControl<EncodingSetting>>();

	readonly videoCodecNames = VIDEO_CODEC_NAMES;
	readonly audioCodecNames = AUDIO_CODEC_NAMES;
	readonly splitEncodingPreset = splitEncodingPreset;
	readonly encodingDimensions = encodingDimensions;

	readonly contextKeyPrefix = computed(() => `${KEY}.${this.context() === 'recording' ? 'RECORDING' : 'BROADCAST'}`);

	readonly choices = computed<FormatChoice[]>(() => [
		{
			key: 'orientation',
			icon: 'screen_rotation',
			titleKey: `${KEY}.ORIENTATION`,
			descriptionKey: `${this.contextKeyPrefix()}_ORIENTATION_DESC`,
			options: [
				{ value: 'landscape', labelKey: `${KEY}.LANDSCAPE` },
				{ value: 'portrait', labelKey: `${KEY}.PORTRAIT` }
			]
		},
		{
			key: 'resolution',
			icon: 'high_quality',
			titleKey: `${KEY}.RESOLUTION`,
			descriptionKey: `${this.contextKeyPrefix()}_RESOLUTION_DESC`,
			options: [
				{ value: 720, labelKey: `${KEY}.RESOLUTION_VALUE` },
				{ value: 1080, labelKey: `${KEY}.RESOLUTION_VALUE` }
			]
		},
		{
			key: 'frameRate',
			icon: 'speed',
			titleKey: `${KEY}.FRAME_RATE`,
			descriptionKey: `${KEY}.FRAME_RATE_DESC`,
			options: [
				{ value: 30, labelKey: `${KEY}.FRAME_RATE_VALUE` },
				{ value: 60, labelKey: `${KEY}.FRAME_RATE_VALUE` }
			]
		}
	]);

	sizePerHour(encoding: EncodingSetting): string {
		return formatBytes(recordingBytesPerHour(encoding));
	}

	choose(preset: MeetRecordingEncodingPreset, choice: FormatChoice, value: FormatChoice['options'][number]['value']) {
		this.setEncoding(joinEncodingPreset({ ...splitEncodingPreset(preset), [choice.key]: value }));
	}

	usePreset(options: MeetRecordingEncodingOptions): void {
		this.setEncoding(closestEncodingPreset(options));
	}

	private setEncoding(preset: MeetRecordingEncodingPreset): void {
		this.control().setValue(preset);
		this.control().markAsDirty();
	}
}
