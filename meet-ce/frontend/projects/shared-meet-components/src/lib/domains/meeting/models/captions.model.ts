/**
 * One sentence of a caption: its text while it is transcribed, then its final text.
 */
export interface CaptionSegment {
	id: string;
	text: string;
	/** Whether the final text of the sentence has arrived */
	isFinal: boolean;
}

/**
 * The sentences one audio source of a participant said in a row, shown under the participant's name.
 */
export interface Caption {
	id: string;
	participantIdentity: string;
	participantName: string;
	/** Participant's color profile for visual representation */
	participantColor: string;
	/** The transcribed track the sentences come from */
	trackId: string;
	segments: CaptionSegment[];
}
