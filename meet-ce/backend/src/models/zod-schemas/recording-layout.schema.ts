import type { MeetRecordingLayout } from '@openvidu-meet/typings';
import { z } from 'zod';
import { RecordingLayouts } from '../recording-layout.model.js';

/** One of the registered recording layouts, which is checked when a value is validated. */
export const recordingLayoutSchema = z.custom<MeetRecordingLayout>((value) => RecordingLayouts.has(value), {
	error: ({ input }) => z.enum(RecordingLayouts.values()).safeParse(input).error?.issues[0].message
});
