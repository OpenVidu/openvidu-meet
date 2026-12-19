export const REDIS_KEY_PREFIX = 'ov_meet:';

export const enum RedisKeyName {
	// One key per participant name reserved in a room (with TTL for auto-expiration).
	ROOM_PARTICIPANTS = `${REDIS_KEY_PREFIX}room_participants:`,
	// Set of the names reserved in a room, so the meeting end frees them without scanning the keyspace.
	ROOM_PARTICIPANT_NAMES = `${REDIS_KEY_PREFIX}room_participant_names:`,
	// Hash per user of the rooms whose meeting they are in, each field holding their participant identity.
	USER_ACTIVE_MEETINGS = `${REDIS_KEY_PREFIX}active_meetings_of_user:`,
	// Hash per room of the users in its meeting, each field holding their participant identity.
	ROOM_ACTIVE_USERS = `${REDIS_KEY_PREFIX}active_users_of_room:`,
	// Tracks the set of participants that have an assistant capability active in a room.
	AI_ASSISTANT_PARTICIPANTS = `${REDIS_KEY_PREFIX}ai_assistant:participants:`,
	// Marks that a room's recording was deliberately stopped during the current meeting, so the
	// recording auto-start must not fire again until the meeting ends.
	RECORDING_AUTO_START_DISABLED = `${REDIS_KEY_PREFIX}recording_auto_start_disabled:`,
	// Hash of the rooms with live broadcasts running, each field holding the room's broadcasts (one
	// per destination, with their real URLs and their statuses), so every replica serves and updates
	// the same broadcasts and finds the rooms that have some without scanning the keyspace.
	BROADCASTS = `${REDIS_KEY_PREFIX}broadcasts`,
	// Marks that the current meeting was force-ended for exceeding its room's duration limit rather
	// than by a moderator (the stored value is the meeting's LiveKit room sid), so room_finished can
	// attribute the meetingEnded webhook and the participants' left reason correctly.
	MEETING_ENDED_REASON = `${REDIS_KEY_PREFIX}meeting_ended_reason:`,
	// Stores, per meeting participant, when their role last changed: room member tokens they were
	// issued before that moment are no longer accepted.
	PARTICIPANT_TOKENS_REVOKED_AT = `${REDIS_KEY_PREFIX}participant_tokens_revoked_at:`,
	// Marks a meeting session removed as it joined for using a revoked room member token, so its
	// departure is not reported either.
	REVOKED_TOKEN_SESSION = `${REDIS_KEY_PREFIX}revoked_token_session:`,
	// Marks a user login session as ended by a logout: every token of that session is rejected.
	USER_SESSION_REVOKED = `${REDIS_KEY_PREFIX}user_session_revoked:`,
	// Stores, per user, when they last changed their own password: tokens issued before are rejected.
	USER_TOKENS_REVOKED_AT = `${REDIS_KEY_PREFIX}user_tokens_revoked_at:`,
	// Marks a rotated refresh token as already exchanged, so that it is accepted only once.
	REFRESH_TOKEN_USED = `${REDIS_KEY_PREFIX}refresh_token_used:`
}

export const enum RedisLockPrefix {
	BASE = 'ov_meet_lock:',
	REGISTRY = 'ov_meet_lock_registry:'
}

export const enum RedisLockName {
	RECORDING_ACTIVE = 'recording_active',
	RECORDING_STOP = 'recording_stop',
	BROADCAST = 'broadcast',
	SCHEDULED_TASK = 'scheduled_task',
	MEETING_DURATION_LIMIT_END = 'meeting_duration_limit_end',
	STORAGE_INITIALIZATION = 'storage_initialization',
	MIGRATION = 'migration',
	WEBHOOK = 'webhook',
	WEBHOOK_REGISTRATION = 'webhook_registration',
	API_KEY = 'api_key',
	AI_ASSISTANT = 'ai_assistant',
	PARTICIPANT_METADATA = 'participant_metadata',
	HAND = 'hand',
	CHAT_FILES = 'chat_files'
}
