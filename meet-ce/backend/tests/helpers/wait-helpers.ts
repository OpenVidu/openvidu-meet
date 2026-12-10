import {
	MeetBroadcastInfo,
	MeetParticipantInfo,
	MeetRecordingInfo,
	MeetRecordingStatus,
	MeetRoomStatus,
	MeetWebhookEvent,
	MeetWebhookEventType
} from '@openvidu-meet/typings';
import http from 'http';
import { EgressInfo, EgressStatus } from 'livekit-server-sdk';
import { container } from '../../src/config/dependency-injector.config.js';
import { MeetParticipantHelper } from '../../src/helpers/participant.helper.js';
import { MeetLock } from '../../src/helpers/redis.helper.js';
import { RecordingRepository } from '../../src/repositories/recording.repository.js';
import { RoomMemberRepository } from '../../src/repositories/room-member.repository.js';
import { RoomRepository } from '../../src/repositories/room.repository.js';
import { BroadcastService } from '../../src/services/broadcast.service.js';
import { LiveKitService } from '../../src/services/livekit.service.js';
import { MutexService } from '../../src/services/mutex.service.js';

// ─── CONFIGURATION ───────────────────────────────────────────────────────────

const DEFAULT_POLL_INTERVAL_MS = 250;
const DEFAULT_ROOM_TIMEOUT_MS = 15_000;
const DEFAULT_RECORDING_TIMEOUT_MS = 30_000;
export const DEFAULT_PARTICIPANT_TIMEOUT_MS = 15_000;
const DEFAULT_WEBHOOK_TIMEOUT_MS = 10_000;

// ─── GENERIC POLLING ─────────────────────────────────────────────────────────

/**
 * Generic active-wait utility.
 *
 * Repeatedly invokes `condition` every `intervalMs` milliseconds until it
 * returns `true` or `timeoutMs` milliseconds have elapsed.
 * Throws a descriptive error if the condition is never satisfied.
 */
export const pollUntil = async (
	condition: () => Promise<boolean>,
	options: {
		intervalMs?: number;
		timeoutMs?: number;
		errorMessage?: string;
	} = {}
): Promise<void> => {
	const intervalMs = options.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
	const timeoutMs = options.timeoutMs ?? DEFAULT_ROOM_TIMEOUT_MS;
	const errorMessage = options.errorMessage ?? 'pollUntil: condition was not met within the timeout';

	const deadline = Date.now() + timeoutMs;

	while (Date.now() < deadline) {
		if (await condition()) return;

		await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
	}

	throw new Error(`${errorMessage} (timeout: ${timeoutMs}ms)`);
};

// ─── ROOM WAIT HELPERS ────────────────────────────────────────────────────────

/**
 * Waits until a room and its related data are fully removed.
 *
 * This helper is intended for flows where the expected backend side effect is
 * deletion of the room document plus associated room recordings and members.
 *
 * Polls repositories directly to observe persisted backend state with no HTTP
 * indirection.
 *
 * @param roomId    - Room identifier to poll.
 * @param timeoutMs - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForRoomToDelete = async (roomId: string, timeoutMs = DEFAULT_ROOM_TIMEOUT_MS): Promise<void> => {
	const roomRepository = container.get(RoomRepository);
	const recordingRepository = container.get(RecordingRepository);
	const roomMemberRepository = container.get(RoomMemberRepository);

	await pollUntil(
		async () => {
			const [room, recordings, roomMembers] = await Promise.all([
				roomRepository.findByRoomId(roomId, ['roomId']),
				recordingRepository.find({
					roomId,
					fields: ['recordingId'],
					maxItems: 1
				}),
				roomMemberRepository.findByRoomId(roomId, {
					fields: ['roomId'],
					maxItems: 1
				})
			]);

			return !room && recordings.recordings.length === 0 && roomMembers.members.length === 0;
		},
		{
			timeoutMs,
			errorMessage: `Room '${roomId}' and its related recordings/members were not fully deleted`
		}
	);
};

/**
 * Waits until every room in `roomIds` has been deleted.
 *
 * All rooms are polled concurrently.
 *
 * @param roomIds   - Array of room identifiers to poll.
 * @param timeoutMs - Maximum wait time per room in milliseconds (default: 15 000).
 */
export const waitForAllRoomsToDelete = async (
	roomIds: string[],
	timeoutMs = DEFAULT_ROOM_TIMEOUT_MS
): Promise<void> => {
	await Promise.all(roomIds.map((id) => waitForRoomToDelete(id, timeoutMs)));
};

// ─── PARTICIPANT WAIT HELPERS ─────────────────────────────────────────────────

/**
 * Waits until all participants have disconnected from the given LiveKit rooms.
 *
 * Queries `LiveKitService.roomHasParticipants()` directly — the authoritative
 * source of truth for participant presence — so no HTTP auth overhead is
 * incurred.
 *
 * Resolves immediately if `roomIds` is empty.
 *
 * @param roomIds   - Room identifiers to check for remaining participants.
 * @param timeoutMs - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForParticipantsToDisconnect = async (
	roomIds: string[],
	timeoutMs = DEFAULT_PARTICIPANT_TIMEOUT_MS
): Promise<void> => {
	if (roomIds.length === 0) return;

	const livekitService = container.get(LiveKitService);

	await pollUntil(
		async () => {
			const checks = await Promise.all(roomIds.map((id) => livekitService.roomHasParticipants(id)));
			console.log(`Checked participant presence in rooms [${roomIds.join(', ')}]:`, checks);
			return checks.every((hasParticipants) => !hasParticipants);
		},
		{
			timeoutMs,
			errorMessage: `Participants in rooms [${roomIds.join(', ')}] did not disconnect`
		}
	);
};

/**
 * Waits until a room reaches the {@link MeetRoomStatus.CLOSED} state.
 *
 * The room must still exist in the repository; deletion does not satisfy this
 * condition.
 *
 * @param roomId    - Room identifier to poll.
 * @param timeoutMs - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForRoomToClose = async (roomId: string, timeoutMs = DEFAULT_ROOM_TIMEOUT_MS): Promise<void> => {
	const roomRepository = container.get(RoomRepository);

	await pollUntil(
		async () => {
			const room = await roomRepository.findByRoomId(roomId);
			return !!room && room.status === MeetRoomStatus.CLOSED;
		},
		{ timeoutMs, errorMessage: `Room '${roomId}' was not closed` }
	);
};

/**
 * Waits until a participant is present in the given LiveKit room.
 *
 * Uses `LiveKitService.participantExists()` as the source of truth for
 * participant presence.
 *
 * @param roomId              - Room identifier to query.
 * @param participantIdentity - Participant identity expected to appear.
 * @param timeoutMs           - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForParticipantToConnect = async (
	roomId: string,
	participantIdentity: string,
	timeoutMs = DEFAULT_PARTICIPANT_TIMEOUT_MS
): Promise<void> => {
	const livekitService = container.get(LiveKitService);

	await pollUntil(
		async () => {
			return await livekitService.participantExists(roomId, participantIdentity);
		},
		{
			timeoutMs,
			errorMessage: `No participants connected to room '${roomId}'`
		}
	);
};

/**
 * Waits until the media server no longer lists a participant.
 *
 * @param roomId              - Room identifier to query.
 * @param participantIdentity - Participant identity expected to disappear.
 * @param timeoutMs           - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForParticipantToDisconnect = async (
	roomId: string,
	participantIdentity: string,
	timeoutMs = DEFAULT_PARTICIPANT_TIMEOUT_MS
): Promise<void> => {
	const livekitService = container.get(LiveKitService);

	await pollUntil(async () => !(await livekitService.participantExists(roomId, participantIdentity)), {
		timeoutMs,
		errorMessage: `Participant '${participantIdentity}' did not leave room '${roomId}'`
	});
};

/**
 * Waits until a participant's published tracks read as the expected media state, exactly as
 * `MeetParticipantHelper.extractMediaState` serializes them for the live snapshots — the
 * authoritative view of what LiveKit currently publishes.
 *
 * @param roomId              - Room identifier to query.
 * @param participantIdentity - Participant identity to inspect.
 * @param expected            - The media flags that must hold (omitted ones are not checked).
 * @param timeoutMs           - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForParticipantMediaState = async (
	roomId: string,
	participantIdentity: string,
	expected: Partial<Pick<MeetParticipantInfo, 'audioActive' | 'videoActive' | 'screenShareActive'>>,
	timeoutMs = DEFAULT_PARTICIPANT_TIMEOUT_MS
): Promise<void> => {
	const livekitService = container.get(LiveKitService);

	await pollUntil(
		async () => {
			const participant = await livekitService.getParticipant(roomId, participantIdentity);
			const media = MeetParticipantHelper.extractMediaState(participant) as Record<string, boolean>;
			return Object.entries(expected).every(([device, active]) => media[device] === active);
		},
		{
			timeoutMs,
			errorMessage:
				`Participant '${participantIdentity}' in room '${roomId}' did not reach ` +
				`media state ${JSON.stringify(expected)}`
		}
	);
};

/**
 * Waits until a participant's metadata matches the expected serialized value.
 *
 * The helper fetches the participant directly from LiveKit and compares its
 * `metadata` field with `JSON.stringify(metadata)`.
 *
 * @param roomId              - Room identifier to query.
 * @param participantIdentity - Participant identity expected to update.
 * @param metadata            - Metadata object expected to be stored.
 * @param timeoutMs           - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForParticipantToUpdateMetadata = async (
	roomId: string,
	participantIdentity: string,
	metadata: Record<string, unknown>,
	timeoutMs = DEFAULT_PARTICIPANT_TIMEOUT_MS
): Promise<void> => {
	const livekitService = container.get(LiveKitService);

	await pollUntil(
		async () => {
			const participant = await livekitService.getParticipant(roomId, participantIdentity);

			if (!participant) return false;

			return participant.metadata === JSON.stringify(metadata);
		},
		{
			timeoutMs,
			errorMessage: `Participant '${participantIdentity}' in room '${roomId}' did not update metadata to ${JSON.stringify(
				metadata
			)}`
		}
	);
};

// ─── RECORDING WAIT HELPERS ───────────────────────────────────────────────────

/**
 * Waits until a room's recording egress reaches EGRESS_ACTIVE (not STARTING or ENDING) and
 * returns the matching egress. A STARTING egress answers 409 to every stop, so a test that needs
 * to fire a stop against an egress that can actually accept one must wait for ACTIVE first.
 *
 * @param roomId    - Room identifier to poll.
 * @param timeoutMs - Maximum wait time in milliseconds (default: 30 000).
 */
export const waitForActiveRecordingEgress = async (
	roomId: string,
	timeoutMs = DEFAULT_RECORDING_TIMEOUT_MS
): Promise<EgressInfo[]> => {
	const livekitService = container.get(LiveKitService);
	let activeEgress: EgressInfo[] = [];

	await pollUntil(
		async () => {
			const egress = await livekitService.getRecordingsEgress(roomId);
			activeEgress = egress.filter((e) => e.status === EgressStatus.EGRESS_ACTIVE);
			return activeEgress.length > 0;
		},
		{ timeoutMs, errorMessage: `No active recording egress found for room '${roomId}'` }
	);

	return activeEgress;
};

/**
 * Waits until a room has no in-progress recording egress left (STARTING, ACTIVE or ENDING). The
 * `egress_ended` webhook that releases the recording-active lock is delivered to the real
 * deployment, not to the in-process test app, so tests poll LiveKit directly and then release the
 * lock the same way the webhook handler would.
 *
 * Must match `RecordingService.releaseRecordingLockIfNoEgress`'s own STARTING/ACTIVE/ENDING gate,
 * not just ACTIVE: stopping at ACTIVE-only would report "done" while the egress is still uploading
 * its output to storage, and a release call right after this would then no-op, leaving the lock
 * held for a real ABS/GCS upload's whole duration.
 *
 * @param roomId    - Room identifier to poll.
 * @param timeoutMs - Maximum wait time in milliseconds (default: 30 000).
 */
export const waitForNoInProgressEgress = async (
	roomId: string,
	timeoutMs = DEFAULT_RECORDING_TIMEOUT_MS
): Promise<void> => {
	const livekitService = container.get(LiveKitService);

	await pollUntil(async () => (await livekitService.getInProgressRecordingsEgress(roomId)).length === 0, {
		timeoutMs,
		errorMessage: `Room '${roomId}' still has in-progress recording egress`
	});
};

/**
 * Waits until a recording's `egress_ended` LiveKit webhook has been fully
 * processed by the backend handler.
 *
 * The condition is satisfied when the recording no longer exists in the database,
 * or when it reached a final status and the room's recording hold was released:
 * the handler writes the status first, so a recording started right after the
 * status alone can still be refused because the room is being recorded.
 *
 * Polls `RecordingRepository` and the lock registry directly to observe the exact
 * side effects written by the webhook handler.
 *
 * @param recordingId - Recording identifier to poll.
 * @param timeoutMs   - Maximum wait time in milliseconds (default: 30 000).
 */
export const waitForRecordingToStop = async (
	recordingId: string,
	timeoutMs = DEFAULT_RECORDING_TIMEOUT_MS
): Promise<void> => {
	const recordingRepository = container.get(RecordingRepository);
	const mutexService = container.get(MutexService);

	await pollUntil(
		async () => {
			const recording = await recordingRepository.findByRecordingId(recordingId);

			// Recording deleted → handler finished.
			if (!recording) return true;

			const isFinal = [
				MeetRecordingStatus.COMPLETE,
				MeetRecordingStatus.FAILED,
				MeetRecordingStatus.ABORTED
			].includes(recording.status);
			return (
				isFinal && !(await mutexService.lockRegistryExists(MeetLock.getRecordingActiveLock(recording.roomId)))
			);
		},
		{ timeoutMs, errorMessage: `Recording '${recordingId}' did not stop` }
	);
};

/**
 * Waits until the recording document reaches `status`. Recording statuses are written by the
 * deployment processing the real egress webhooks, not by the in-process test app.
 */
export const waitForRecordingStatus = async (
	recordingId: string,
	status: MeetRecordingStatus,
	timeoutMs = DEFAULT_RECORDING_TIMEOUT_MS
): Promise<MeetRecordingInfo> => {
	const recordingRepository = container.get(RecordingRepository);
	let recording: MeetRecordingInfo | null = null;

	await pollUntil(
		async () => {
			recording = await recordingRepository.findByRecordingId(recordingId);
			return recording?.status === status;
		},
		{ timeoutMs, errorMessage: `Recording '${recordingId}' did not reach status '${status}'` }
	);

	return recording!;
};

/**
 * Waits until a meeting has started from the backend point of view.
 *
 * When a participant joins a LiveKit room, LiveKit emits a `room_started`
 * webhook that the backend processes asynchronously (serialized under a lock) to
 * set the stored room status to {@link MeetRoomStatus.ACTIVE_MEETING}. LiveKit
 * reports the participant as connected before this backend side effect lands, so
 * setup helpers must wait for the persisted status to catch up — otherwise
 * deletion/policy logic that reads `room.status` races the webhook and observes
 * a stale (non-active) state.
 *
 * @param roomId    - Room identifier to poll.
 * @param timeoutMs - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForMeetingToStart = async (roomId: string, timeoutMs = DEFAULT_ROOM_TIMEOUT_MS): Promise<void> => {
	const roomRepository = container.get(RoomRepository);

	await pollUntil(
		async () => {
			const room = await roomRepository.findByRoomId(roomId, ['status']);
			return !!room && room.status === MeetRoomStatus.ACTIVE_MEETING;
		},
		{ timeoutMs, errorMessage: `Meeting in room '${roomId}' did not become active` }
	);
};

/**
 * Waits until a meeting has ended from both the backend and LiveKit point of view.
 *
 * The condition is satisfied when either the room no longer exists in the
 * repository, or LiveKit no longer reports the room while the stored room state
 * is no longer {@link MeetRoomStatus.ACTIVE_MEETING}.
 *
 * @param roomId    - Room identifier to poll.
 * @param timeoutMs - Maximum wait time in milliseconds (default: 15 000).
 */
export const waitForMeetingToEnd = async (roomId: string, timeoutMs = DEFAULT_ROOM_TIMEOUT_MS): Promise<void> => {
	const roomRepository = container.get(RoomRepository);
	const livekitService = container.get(LiveKitService);

	await pollUntil(
		async () => {
			const lkRoomExists = await livekitService.roomExists(roomId); // Ensure we have the latest room state from LiveKit
			const room = await roomRepository.findByRoomId(roomId);

			if (!room) return true;

			return !lkRoomExists && room.status !== MeetRoomStatus.ACTIVE_MEETING;
		},
		{ timeoutMs, errorMessage: `Meeting in room '${roomId}' did not end` }
	);
};

/**
 * Waits until all recordings in `recordingIds` have stopped.
 * All recordings are polled concurrently.
 *
 * @param recordingIds - Array of recording identifiers to poll.
 * @param timeoutMs    - Maximum wait time per recording in milliseconds (default: 30 000).
 */
export const waitForAllRecordingsToStop = async (
	recordingIds: string[],
	timeoutMs = DEFAULT_RECORDING_TIMEOUT_MS
): Promise<void> => {
	await Promise.all(recordingIds.map((id) => waitForRecordingToStop(id, timeoutMs)));
};

// ─── WEBHOOK WAIT HELPERS ─────────────────────────────────────────────────────

export type ReceivedWebhook = { headers: http.IncomingHttpHeaders; body: MeetWebhookEvent; rawBody: string };

/**
 * Waits until at least one webhook of the given event type appears in
 * `receivedWebhooks` and returns the first match.
 *
 * Because webhook delivery is asynchronous, tests must call this instead of
 * reading `receivedWebhooks` directly to avoid race conditions.
 *
 * @param receivedWebhooks - Mutable array populated by the test webhook server.
 * @param eventType        - The webhook event type to wait for.
 * @param options.timeoutMs - Maximum wait time in milliseconds (default: 10 000).
 * @param options.roomId    - Only match webhooks whose payload belongs to this room. Background
 *                            deliveries from a previous test's room can land after the suite reset
 *                            `receivedWebhooks`, so any test asserting on the payload should pin
 *                            the room instead of taking the first event of the type.
 */
export const waitForWebhookEvent = async (
	receivedWebhooks: ReceivedWebhook[],
	eventType: MeetWebhookEventType,
	options?: { timeoutMs?: number; roomId?: string }
): Promise<ReceivedWebhook> => {
	let found: ReceivedWebhook | undefined;

	await pollUntil(
		async () => {
			found = receivedWebhooks.find(
				(w) =>
					w.body.event === eventType &&
					(!options?.roomId || (w.body.data as { roomId?: string }).roomId === options.roomId)
			);
			return !!found;
		},
		{
			timeoutMs: options?.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS,
			errorMessage: `Webhook event '${eventType}' was not received${options?.roomId ? ` for room '${options.roomId}'` : ''}`
		}
	);

	return found!;
};

/**
 * Waits until `receivedWebhooks` contains at least `count` entries matching
 * `predicate`.
 *
 * Useful for scenarios where multiple webhooks of the same or related types
 * must all arrive before assertions can be made.
 *
 * @param receivedWebhooks - Mutable array populated by the test webhook server.
 * @param predicate        - Filter function applied to each received webhook.
 * @param count            - Minimum number of matching webhooks to wait for.
 * @param options.timeoutMs    - Maximum wait time in milliseconds (default: 10 000).
 * @param options.errorMessage - Custom error message if the condition times out.
 */
export const waitForWebhookCount = async (
	receivedWebhooks: ReceivedWebhook[],
	predicate: (w: ReceivedWebhook) => boolean,
	count: number,
	options?: { timeoutMs?: number; errorMessage?: string }
): Promise<void> => {
	await pollUntil(async () => receivedWebhooks.filter(predicate).length >= count, {
		timeoutMs: options?.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS,
		errorMessage: options?.errorMessage ?? `Expected at least ${count} matching webhooks within the timeout`
	});
};

/**
 * Waits until the broadcasts of a room, as the API serves them, satisfy `predicate`. Broadcast
 * statuses are written by the deployment processing the real egress webhooks, not by the
 * in-process test app; both read the same Redis.
 */
export const waitForBroadcasts = async (
	roomId: string,
	predicate: (broadcasts: MeetBroadcastInfo[]) => boolean,
	description: string,
	timeoutMs = DEFAULT_RECORDING_TIMEOUT_MS
): Promise<MeetBroadcastInfo[]> => {
	const broadcastService = container.get(BroadcastService);
	let broadcasts: MeetBroadcastInfo[] = [];

	await pollUntil(
		async () => {
			broadcasts = await broadcastService.getBroadcasts(roomId);
			return predicate(broadcasts);
		},
		{ timeoutMs, errorMessage: `The broadcasts of room '${roomId}' never ${description}` }
	);

	return broadcasts;
};

/** Waits until the given broadcast of a room satisfies `predicate`, `undefined` once it is over. */
export const waitForBroadcast = async (
	roomId: string,
	broadcastId: string,
	predicate: (broadcast: MeetBroadcastInfo | undefined) => boolean,
	description: string,
	timeoutMs = DEFAULT_RECORDING_TIMEOUT_MS
): Promise<MeetBroadcastInfo | undefined> => {
	const find = (broadcasts: MeetBroadcastInfo[]) =>
		broadcasts.find((broadcast) => broadcast.broadcastId === broadcastId);
	const broadcasts = await waitForBroadcasts(roomId, (list) => predicate(find(list)), description, timeoutMs);
	return find(broadcasts);
};

/** Waits until LiveKit runs no egress in the room, whichever feature started it. */
export const waitForNoActiveEgress = async (roomId: string, timeoutMs = DEFAULT_RECORDING_TIMEOUT_MS) => {
	const livekitService = container.get(LiveKitService);

	await pollUntil(async () => (await livekitService.getEgress(roomId, undefined, true)).length === 0, {
		timeoutMs,
		errorMessage: `An egress kept running in room '${roomId}'`
	});
};
