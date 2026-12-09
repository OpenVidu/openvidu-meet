/**
 * Who caused the state change an event notifies.
 *
 * The shared value-set for every front event that attributes its change (the `origin` payload
 * field): the affected participant themselves, a moderator acting on them, or Meet itself.
 */
export enum MeetEventOrigin {
	/** The affected participant caused the change themselves */
	PARTICIPANT = 'participant',
	/** A moderator caused the change on the affected participant */
	MODERATOR = 'moderator',
	/**
	 * Meet caused the change, neither the participant nor a moderator: room defaults, limits, timers, or a camera or
	 * microphone that could not be sent to the meeting
	 */
	SYSTEM = 'system'
}
