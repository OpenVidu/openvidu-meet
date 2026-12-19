import type { StringValue } from 'ms';
import type { SchemaVersion } from '../models/migration.model.js';

export const INTERNAL_CONFIG = {
	// Base paths for the API
	API_BASE_PATH_V1: '/api/v1',
	INTERNAL_API_BASE_PATH_V1: '/internal-api/v1',

	// Headers names
	API_KEY_HEADER: 'x-api-key',
	ACCESS_TOKEN_HEADER: 'authorization',
	REFRESH_TOKEN_HEADER: 'x-refresh-token',
	ROOM_MEMBER_TOKEN_HEADER: 'x-room-member-token',

	// Request parsing
	REQUEST_BODY_LIMIT: '100kb', // Largest request body any endpoint accepts (JSON and LiveKit webhooks alike); a bigger one answers 413

	// Token verification settings
	REFRESH_CLOCK_TOLERANCE_SECONDS: 10, // Time in seconds to allow for clock skew when validating token expiration

	// Cron job configuration
	CRON_JOB_LOCK_TTL: '59s' as StringValue, // Default TTL for cron job locks to avoid overlapping executions

	// Timing and cleanup settings for room lifecycle management
	ROOM_EXPIRED_GC_INTERVAL: '1h' as StringValue, // Interval for processing and deleting expired rooms
	ROOM_ACTIVE_VERIFICATION_GC_INTERVAL: '15m' as StringValue, // Interval for checking room 'active_meeting' status consistency
	MEETING_DURATION_LIMIT_GC_INTERVAL: '1m' as StringValue, // Interval of the safety-net sweep for meetings past their room's maxDurationMinutes, for when a per-meeting timer was lost
	MEETING_DURATION_LIMIT_LOCK_TTL: '15s' as StringValue, // Redis lock TTL serializing the force-end of a meeting past its duration limit
	MEETING_DURATION_LIMIT_TOLERANCE: '1s' as StringValue, // How close to its deadline a meeting counts as due, instead of arming a timer for a remainder this small
	MEETING_DURATION_LIMIT_RETRY_DELAY: '5s' as StringValue, // First delay a fired duration-limit timer waits to retry an end it could not carry out; doubles per attempt, up to MEETING_DURATION_LIMIT_GC_INTERVAL
	MEETING_ENDED_REASON_TTL: '24h' as StringValue, // Redis TTL for the per-room "meeting was force-ended for exceeding its duration limit" flag consumed by the room_finished handler; scoped to the meeting's LiveKit room sid, this is only a last-resort safety net
	HAND_LOCK_TTL: '5s' as StringValue, // Redis lock TTL serializing the changes to one participant's hand, so each one reads the state the previous one left
	CHAT_FILES_LOCK_TTL: '10s' as StringValue, // Redis lock TTL serializing the count and the record of one participant's uploads, so the limit of unsent files holds when many arrive at once; held for those two database operations, never for the transfer of the content
	CHAT_FILES_LOCK_ATTEMPTS: 40, // Times an upload tries to take that lock
	CHAT_FILES_LOCK_RETRY_DELAY: 50, // Milliseconds between those attempts, about 2 seconds in all, after which the upload is answered 503
	MEETING_MIN_PARTICIPANTS_LIMIT: 1, // Lowest value config.maxParticipants may be set to; 0 would be a room nobody could ever join
	MEETING_MAX_PARTICIPANTS_LIMIT: 30, // Highest value config.maxParticipants may be set to
	MEETING_MIN_DURATION_MINUTES_LIMIT: 1, // Lowest value config.maxDurationMinutes may be set to; 0 would be indistinguishable from the null that means no limit
	MEETING_MAX_DURATION_MINUTES_LIMIT: 1_440, // Highest value config.maxDurationMinutes may be set to (1 day)
	MEETING_DURATION_MINUTE: (process.env.MEETING_DURATION_MINUTE || '1m') as StringValue, // Length of each minute of config.maxDurationMinutes; only the e2e suites shorten it, to reach the limit without waiting minutes
	REVOKED_TOKEN_SESSION_TTL: '1h' as StringValue, // Redis TTL for the mark of a session removed as it joined with a revoked room member token; consumed by its participant_left, this only bounds a mark whose departure never arrives
	LIVEKIT_REQUEST_TIMEOUT_SECONDS: 10, // Timeout in seconds of each request to the media server API
	PARTICIPANT_METADATA_LOCK_TTL: '30s' as StringValue, // Redis lock TTL serializing the read-modify-write of a participant's LiveKit metadata (role change, token regeneration); released as soon as the write lands, and above two media server requests (the read and the update) so it never lapses under them
	PARTICIPANT_METADATA_LOCK_RETRY_DELAY: '100ms' as StringValue, // Delay between attempts to take a participant's metadata lock held by another writer
	PARTICIPANT_METADATA_LOCK_MAX_ATTEMPTS: 30, // ~3s budget before the write is refused with a 409

	// Timing and cleanup settings for recording lifecycle management
	RECORDING_ACTIVE_LOCK_TTL: '24h' as StringValue, // Redis Lock TTL for active recording in a room (capped at the 24h max supported by the distributed-lock engine; the real lifecycle is governed by the orphaned-locks GC, this is only a last-resort safety net)
	RECORDING_STOP_LOCK_TTL: '30s' as StringValue, // Redis Lock TTL while a stop request is in flight in a room (serializes concurrent stops); released as soon as the request finishes, so the TTL only bounds a stop stuck in LiveKit
	RECORDING_ACTIVE_LOCK_GC_INTERVAL: '15m' as StringValue, // Interval for cleaning up stale active recording locks
	RECORDING_ORPHANED_ACTIVE_LOCK_GRACE_PERIOD: '30s' as StringValue, // Minimum age of an active recording lock before the GC may release it, so a start request still creating its egress in LiveKit keeps its lock
	RECORDING_STALE_GC_INTERVAL: '14m' as StringValue, // Interval for cleaning up stale recordings (not updated recently)
	RECORDING_STALE_GRACE_PERIOD: '5m' as StringValue, // Maximum allowed time since the last recording update before marking it as stale
	RECORDING_AUTO_START_DISABLED_TTL: '24h' as StringValue, // Redis TTL for the per-room "auto-start disabled after a manual stop" flag; cleared on room_finished and refreshed on every hit, this is only a last-resort safety net against leaked flags

	// Live broadcast state shared across replicas
	BROADCAST_LOCK_TTL: '30s' as StringValue, // Redis Lock TTL while a request or an egress webhook changes a room's broadcast; extended while the change runs, so the TTL only bounds a replica that died holding it
	BROADCAST_REQUEST_LOCK_WAIT: '10s' as StringValue, // How long a request waits for another change of the same room's broadcast to finish before answering 409; egress webhooks wait up to BROADCAST_LOCK_TTL
	SERVER_REQUEST_TIMEOUT_MS: 60 * 60 * 1000, // Time the server waits for a whole request, which an upload of the largest file takes
	FILE_CLEANUP_GC_INTERVAL: '15m' as StringValue, // Interval of the clean-up of the files shared in the chat that no meeting, message or room needs any more
	BROADCAST_RECONCILIATION_GC_INTERVAL: '1m' as StringValue, // Interval of the safety-net sweep that settles broadcasts whose meeting, egress or egress service ended without the LiveKit webhook reaching the server

	// WebSocket channel
	WEBSOCKET_PATH: '/ws', // Under INTERNAL_API_BASE_PATH_V1
	WEBSOCKET_PING_INTERVAL: (process.env.WEBSOCKET_PING_INTERVAL || '20s') as StringValue, // Each connection is pinged and sent a heartbeat this often, and terminated when the previous ping went unanswered; below the 60 s idle timeout of common load balancers
	WEBSOCKET_CREDENTIAL_TIMEOUT: '5s' as StringValue, // How long a feature may take to resolve a connection's credential before the connection closes with 1013 (try again later)
	WEBSOCKET_MAX_PENDING_HANDSHAKES: 100, // Handshakes one replica resolves at once; beyond it a handshake answers 429
	WEBSOCKET_MAX_PAYLOAD_BYTES: 16384, // Largest frame a client may send; a chat message of CHAT_MESSAGE_MAX_LENGTH characters with a reply and CHAT_MENTIONS_MAX_BYTES of mentions fits, escaped

	// Waiting participants of a locked room
	WAITING_PARTICIPANT_MAX_ENTRIES: 100, // Participants a locked room holds waiting, admitted ones not joined yet included; one more asking answers 409
	WAITING_PARTICIPANT_UNSEEN_TIMEOUT: (process.env.WAITING_PARTICIPANT_UNSEEN_TIMEOUT || '60s') as StringValue, // A waiting participant unseen this long, or an admission not used by joining within it, expires
	WAITING_PARTICIPANT_UNCONNECTED_KNOCK_TIMEOUT: (process.env.WAITING_PARTICIPANT_UNCONNECTED_KNOCK_TIMEOUT ||
		'15s') as StringValue, // A knock whose waiting screen never connects expires this long after it, through the same rule as WAITING_PARTICIPANT_UNSEEN_TIMEOUT
	WAITING_PARTICIPANT_ENDED_WAIT_TTL: '5m' as StringValue, // How long an ended wait remembers its outcome, so a client that reconnects learns how it ended
	WAITING_PARTICIPANT_SWEEP_INTERVAL: (process.env.WAITING_PARTICIPANT_SWEEP_INTERVAL || '5s') as StringValue, // Interval of the sweep that expires the waits of WAITING_PARTICIPANT_UNSEEN_TIMEOUT
	WAITING_PARTICIPANT_SWEEP_MAX_GAP: '15s' as StringValue, // A sweep run following a longer pause since the previous one (a Redis outage, a stalled replica) expires nobody
	WAITING_PARTICIPANT_SWEEP_GAP_GRACE: '25s' as StringValue, // Nor do the runs within this long after such a pause: one ping cycle plus margin, so every connection has refreshed its presence
	WAITING_PARTICIPANT_ROOM_READ_SHARED_FOR: '1s' as StringValue, // The waiting connections of a room that answer the same ping share one read of the room within this long
	WAITING_PARTICIPANT_ROOM_READ_TIMEOUT: '5s' as StringValue, // A read of the room for the state of its waits that takes longer counts as failed: the waits go on and keep the room fields last sent

	// Additional intervals
	MIN_ROOM_AUTO_DELETE_DURATION: '1h' as StringValue, // Minimum duration before a room can be auto-deleted
	MEETING_EMPTY_TIMEOUT: (process.env.MEETING_EMPTY_TIMEOUT || '20s') as StringValue, // Seconds to keep the meeting (LK room) open until the first participant joins
	MEETING_DEPARTURE_TIMEOUT: (process.env.MEETING_DEPARTURE_TIMEOUT || '20s') as StringValue, // Seconds to keep the meeting (LK room) open after the last participant leaves

	// Chat saving: the saving connection that stores the chat of a meeting
	CHAT_MESSAGE_MAX_LENGTH: 500, // Longest chat message the server stores, in UTF-16 code units, which is what the chat input's maxlength counts
	CHAT_FIELD_MAX_LENGTH: 256, // Longest participant identity or participant name a stored reply or mention names
	CHAT_MENTIONS_MAX_COUNT: 50, // Most mentions a stored message carries; a longer list is dropped whole
	CHAT_MENTIONS_MAX_BYTES: 8192, // Largest list of mentions a stored message carries, as UTF-8 JSON: about half the 15,000-byte header of the LiveKit text stream that carries it; a larger list is dropped whole
	CHAT_SAVE_RECHECK_INTERVAL: (process.env.CHAT_SAVE_RECHECK_INTERVAL || '5m') as StringValue, // The longest a saving connection goes unchecked, which ends one whose notice between replicas was lost; each is checked a little earlier, at the ping cycle that follows
	CHAT_SAVE_BURST: 20, // Messages one participant's client may ask a replica to save at once, per meeting
	CHAT_SAVE_RATE_PER_SECOND: 5, // Messages per second a replica saves of one participant once the burst is spent

	// Participant name reservation
	RESERVED_NAME: 'meeting', // Word of the chat that mentions the whole meeting: no participant is named it, and no new user ID or member name is
	PARTICIPANT_NAME_RESERVATION_TTL: '12h' as StringValue, // Time-to-live for participant name reservations

	MEETING_PRESENCE_TTL: '32d' as StringValue, // Time-to-live for user/room presence mappings used to kick users from meetings

	// List filters
	TEXT_MATCH_REGEX_MAX_LENGTH: 100, // Longest regular expression a list filter accepts; the names it matches are at most 50 characters
	TEXT_MATCH_REGEX_MAX_QUANTIFIER: 65_535, // Highest {n} or {n,m} a pattern may use: the PCRE ceiling MongoDB compiles it with, well below JavaScript's

	// Webhooks
	WEBHOOK_MAX_ENDPOINTS: 10, // Maximum number of registered webhooks per deployment; also the delivery concurrency, so no endpoint ever queues behind another
	WEBHOOK_RETRY_ATTEMPTS: 5, // Delivery retries per endpoint and event (exponential backoff, isolated per endpoint)
	WEBHOOK_RETRY_INITIAL_DELAY: 300, // Initial backoff delay in ms between webhook delivery retries (doubles per retry)
	WEBHOOK_REQUEST_TIMEOUT: 5000, // Timeout in ms for each webhook HTTP request (delivery and URL test)
	WEBHOOK_REGISTRY_LOCK_TTL: '5s' as StringValue, // Redis lock TTL serializing the webhook registration count-then-create against WEBHOOK_MAX_ENDPOINTS

	// API key
	API_KEY_LOCK_TTL: '5s' as StringValue, // Redis lock TTL serializing every API key replacement and the startup seeding, so exactly one key remains
	API_KEY_LOCK_RETRY_DELAY: '200ms' as StringValue, // Delay between API key lock acquisition attempts
	API_KEY_LOCK_MAX_ATTEMPTS: 10, // A regeneration still finding the lock taken after this answers 409

	CAPTIONS_AGENT_NAME: 'speech-processing',
	ASSISTANT_STATE_LOCK_TTL: '60s' as StringValue, // Redis lock TTL for AI assistant state (start/stop operations)

	// Batch and concurrency processing settings
	BULK_DELETE_MAX_ITEMS: 100, // Most ids one bulk deletion accepts; they travel in the query string, so this bounds the request instead of the URL length
	BATCH_SIZE_ROOMS_EXPIRED_GC: 100, // Number of expired rooms to process per batch during GC
	BATCH_SIZE_ROOMS_STATUS_VALIDATION_GC: 100, // Number of active rooms to validate per batch during status consistency GC
	BATCH_SIZE_MEETING_DURATION_LIMIT_GC: 100, // Number of duration-limited active rooms to re-arm or end per batch during the duration-limit GC
	BATCH_SIZE_FILES_GC: 100, // Number of file records to settle per page during the file clean-up
	BATCH_SIZE_RECORDINGS: 100, // Process 100 recordings at a time to balance throughput and memory
	BATCH_SIZE_REGISTRY_LOCKS_RETRIEVAL: 100, // Number of recording locks to retrieve from registry in each batch during orphaned locks GC
	BATCH_SIZE_REDIS_SCAN: 1000, // Keys Redis examines per SCAN call when listing the keys that match a pattern
	CONCURRENCY_STALE_RECORDINGS_GC: 20, // Concurrency limit for processing stale recordings garbage collection
	CONCURRENCY_ORPHANED_LOCKS_GC: 10, // Concurrency limit for processing orphaned recording locks with failFast enabled
	CONCURRENCY_VALIDATE_ROOMS_STATUS: 10, // Concurrency limit for validating and cleaning up inconsistent rooms
	CONCURRENCY_MEETING_DURATION_LIMIT_GC: 10, // Concurrency limit for re-arming duration-limit timers and ending the meetings already past them
	CONCURRENCY_BULK_DELETE_ROOMS: 10, // Concurrency limit for bulk deleting rooms
	CONCURRENCY_BULK_DELETE_ROOM_RECORDINGS: 10, // Concurrency limit for bulk deleting recordings of a room
	CONCURRENCY_BULK_DELETE_STORAGE: 20, // Concurrency limit for bulk deleting objects in storage
	CONCURRENCY_BULK_KICK_MEMBERS: 20, // Concurrency limit for bulk kicking members from a room
	CONCURRENCY_BULK_PARTICIPANT_UPDATES: 20, // Concurrency limit for bulk per-participant LiveKit updates (mute all, lower all hands)
	CONCURRENCY_BULK_UPDATE_PERMISSIONS: 20, // Concurrency limit for bulk updating room members' permissions
	CONCURRENCY_BULK_CLEANUP_USER_RESOURCES: 20, // Concurrency limit for bulk cleanup of user resources
	CONCURRENCY_WAITING_PARTICIPANT_SWEEP: 10, // Concurrency limit for the rooms whose waits one pass of the waiting participant sweep expires
	CONCURRENCY_WAITING_PARTICIPANT_SIGNALS: 10, // Concurrency limit for the signals that tell the admitters in a meeting how each wait of one change went

	ANALYTICS_EXPIRING_ROOMS_WINDOW: '7d' as StringValue, // How far ahead an auto-deletion date counts a room as expiring soon in the analytics

	// Boot-time locks (migrations, storage seeding). The guarded routines are idempotent, so a
	// contender waits for the lock and re-runs them itself instead of assuming the holder finished;
	// each retry budget outlives its lock TTL so a dead holder's lock lapses within the window.
	MIGRATION_LOCK_TTL: '5m' as StringValue, // Redis lock TTL serializing startup migrations across instances
	MIGRATION_LOCK_RETRY_DELAY: '5s' as StringValue, // Delay between migration lock acquisition attempts
	MIGRATION_LOCK_MAX_ATTEMPTS: 72, // ~6min budget; boot fails if the lock is still unavailable after this
	STORAGE_INIT_LOCK_TTL: '30s' as StringValue, // Redis lock TTL serializing default-data seeding across instances
	STORAGE_INIT_LOCK_RETRY_DELAY: '2s' as StringValue, // Delay between storage init lock acquisition attempts
	STORAGE_INIT_LOCK_MAX_ATTEMPTS: 30, // ~1min budget; boot fails if the lock is still unavailable after this

	// MongoDB Schema Versions
	// These define the current schema version for each collection
	// Increment when making breaking changes to the schema structure
	// IMPORTANT: whenever you increment a schema version, update the MIGRATION_REV timestamp too.
	// This helps surface merge conflicts when multiple branches create schema migrations concurrently.
	GLOBAL_CONFIG_SCHEMA_VERSION: 4 as SchemaVersion, // MIGRATION_REV: 1789642617602
	USER_SCHEMA_VERSION: 2 as SchemaVersion, // MIGRATION_REV: 1774181859233
	API_KEY_SCHEMA_VERSION: 1 as SchemaVersion, // MIGRATION_REV: 1771328577054
	ROOM_SCHEMA_VERSION: 15 as SchemaVersion, // MIGRATION_REV: 1797510649098
	ROOM_MEMBER_SCHEMA_VERSION: 9 as SchemaVersion, // MIGRATION_REV: 1797510649099
	RECORDING_SCHEMA_VERSION: 4 as SchemaVersion, // MIGRATION_REV: 1794335592210
	CHAT_MESSAGE_SCHEMA_VERSION: 5 as SchemaVersion, // MIGRATION_REV: 1797510649100
	FILE_SCHEMA_VERSION: 1 as SchemaVersion, // MIGRATION_REV: 1797510649101
	WEBHOOK_SCHEMA_VERSION: 1 as SchemaVersion // MIGRATION_REV: 1786634401242
};

// This function is used to set private configuration values for testing purposes.
// It allows you to override the default values defined in the INTERNAL_CONFIG object.
// This is useful for testing different scenarios without modifying the actual configuration file.
export const setInternalConfig = (overrides: Partial<typeof INTERNAL_CONFIG>): void => {
	Object.assign(INTERNAL_CONFIG, overrides);
};
