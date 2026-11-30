import { MeetRecordingLayout } from '@openvidu-meet/typings';

const layouts = new Set<string>(Object.values(MeetRecordingLayout));

/**
 * The recording layouts a room can be configured with and a recording can be started with. It starts
 * with {@link MeetRecordingLayout}; an edition that records further layouts registers them at startup.
 */
export const RecordingLayouts = {
	register(value: string): void {
		layouts.add(value);
	},

	has(value: unknown): boolean {
		return typeof value === 'string' && layouts.has(value);
	},

	values(): string[] {
		return [...layouts];
	}
};

/** The Mongoose `validate` option of a field that stores a registered recording layout. */
export const recordingLayoutValidator = {
	validator: (value: unknown) => RecordingLayouts.has(value),
	message: '`{VALUE}` is not a valid enum value for path `{PATH}`.'
};
