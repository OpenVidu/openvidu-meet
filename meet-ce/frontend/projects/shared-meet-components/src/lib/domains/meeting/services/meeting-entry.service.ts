import { Service, inject } from '@angular/core';
import { NavigationErrorReason } from '../../../shared/models/navigation.model';
import { LeaveRedirectService } from '../../../shared/services/leave-redirect.service';
import { RoomMemberContextService } from '../../room-members/services/room-member-context.service';
import { RoomAccessService, RoomAccessValidationResult } from '../../rooms/services/room-access.service';
import { RoomFeatureService } from '../../rooms/services/room-feature.service';
import { RoomService } from '../../rooms/services/room.service';
import { MeetingContextService } from './meeting-context.service';

/**
 * Route-agnostic parameters describing an attempt to enter a meeting room.
 *
 * Callers (SPA route guards, the Angular Elements Web Component, future
 * embeddings) are responsible for extracting these values from their own
 * input source — an `ActivatedRouteSnapshot`, custom element attributes,
 * session storage, etc. — and handing the resulting object to this service.
 */
export interface MeetingEntryParams {
	/** The room identifier. */
	roomId: string;
	/** Room access secret (typically from `?secret=` or an equivalent input). */
	secret?: string;
	/** Optional E2EE key. */
	e2eeKey?: string;
	/** Optional participant display name. */
	participantName?: string;
	/** Optional application-defined participant identifier (correlation key; ≤ 64 chars: letters, digits, `_`, `-`). */
	participantExternalId?: string;
	/** Optional opaque application-defined participant payload (JSON recommended, ≤ 2 KB). */
	participantMetadata?: string;
	/** Join with the microphone active (initial state only; the participant may mute afterwards). Defaults to true. */
	initialAudioActive?: boolean;
	/** Join with the camera active (initial state only; the participant may deactivate it afterwards). Defaults to true. */
	initialVideoActive?: boolean;
	/** Optional leave-redirect URL passed to {@link LeaveRedirectService}. */
	leaveRedirectUrl?: string;
	/** Request a redirect to `/recording/<id>` instead of the meeting. */
	showRecording?: string;
	/** Request a redirect to `/room/<id>/recordings` instead of the meeting. */
	showOnlyRecordings?: boolean;
}

/**
 * Verdict returned by {@link MeetingEntryService.prepare}: either continue
 * with entry, or short-circuit to a different route.
 */
export type MeetingEntryDecision = { kind: 'proceed' } | { kind: 'redirect'; to: string };

/**
 * Outcome of {@link MeetingEntryService.attempt}: the user can enter, must
 * be redirected, or was denied with a specific reason.
 */
export type MeetingEntryOutcome =
	| { kind: 'ready' }
	| { kind: 'redirect'; to: string }
	| { kind: 'error'; reason: NavigationErrorReason };

const loadJoinScreenRoom = (roomService: RoomService, roomId: string) =>
	roomService.getRoom(roomId, {
		fields: ['roomId', 'roomName', 'status', 'config', 'access'],
		extraFields: ['config']
	});

/** The room as the join screen reads it. */
export type JoinScreenRoom = Awaited<ReturnType<typeof loadJoinScreenRoom>>;

/**
 * Use-case service that gates entry to a meeting room: seeds the meeting and
 * room-member context from caller-supplied params, then (optionally) validates
 * room access by generating a preliminary room member token.
 *
 * Single source of truth shared by:
 * - {@link extractRoomMeetingParamsGuard} + {@link validateRoomMeetingAccessGuard} (SPA route guards)
 * - The Angular Elements Web Component (no router; seeds context from custom element inputs)
 */
@Service()
export class MeetingEntryService {
	private readonly meetingContextService = inject(MeetingContextService);
	private readonly roomMemberContextService = inject(RoomMemberContextService);
	private readonly roomAccessService = inject(RoomAccessService);
	private readonly roomFeatureService = inject(RoomFeatureService);
	private readonly roomService = inject(RoomService);
	private readonly leaveRedirect = inject(LeaveRedirectService);

	private pendingRoom?: { roomId: string; room: Promise<JoinScreenRoom> };

	/**
	 * Populates meeting/room-member context from the supplied params and returns
	 * the entry decision (proceed, or short-circuit redirect for
	 * {@link MeetingEntryParams.showRecording} / {@link MeetingEntryParams.showOnlyRecordings}).
	 * Performs no network I/O.
	 *
	 * The room secret, E2EE key and participant name fall back to previously-stored
	 * values when the caller didn't supply them. This fallback is identical in every
	 * mode (SPA/iframe route guard and Web Component), so it lives here in the use
	 * case rather than being duplicated in each adapter.
	 */
	prepare({
		leaveRedirectUrl,
		roomId,
		secret,
		showRecording,
		showOnlyRecordings,
		e2eeKey,
		participantName,
		participantExternalId,
		participantMetadata,
		initialAudioActive,
		initialVideoActive
	}: MeetingEntryParams): MeetingEntryDecision {
		this.leaveRedirect.handleLeaveRedirectUrl(roomId, leaveRedirectUrl);

		this.meetingContextService.setRoomId(roomId);

		// RoomFeatureService is a singleton that survives a room switch, so without this its
		// stale feature/media flags would keep governing the new room until its config loads.
		this.roomFeatureService.reset();

		// The app-provided correlation fields are pure passthrough: seeded (or cleared) on every
		// entry and never restored from storage — they belong to the embedding application, not to
		// the browser.
		this.roomMemberContextService.setParticipantExternalId(participantExternalId);
		this.roomMemberContextService.setParticipantMetadata(participantMetadata);

		// Initial media state asked by the embedding application, seeded (or cleared) on every entry
		// like the correlation fields above: `undefined` means "no opinion", so the room decides.
		this.roomFeatureService.setInitialMediaRequest({
			audioActive: initialAudioActive,
			videoActive: initialVideoActive
		});

		// Prefer the caller-supplied secret (URL/input); otherwise restore the one
		// persisted for this room. Keeping the fallback here means every adapter
		// (route guard, Web Component) shares it without re-implementing it.
		if (secret) {
			this.meetingContextService.setRoomSecret(secret, true);
		} else {
			this.meetingContextService.loadRoomSecretFromStorage();
		}

		if (showRecording) {
			return { kind: 'redirect', to: `/recording/${showRecording}` };
		}

		if (showOnlyRecordings) {
			return { kind: 'redirect', to: `/room/${roomId}/recordings` };
		}

		// Prefer the caller-supplied value (URL/input); otherwise restore the last one
		// stored for this room so the join screen pre-fills it.
		if (e2eeKey) {
			this.meetingContextService.setE2eeKey(e2eeKey, true);
		} else {
			this.meetingContextService.loadE2eeKeyFromStorage();
		}

		if (participantName) {
			this.roomMemberContextService.setParticipantName(participantName, true);
		} else {
			this.roomMemberContextService.loadParticipantNameFromStorage();
		}

		return { kind: 'proceed' };
	}

	/**
	 * One-shot orchestrator equivalent to the SPA guard chain
	 * `extractRoomMeetingParamsGuard` → `validateRoomMeetingAccessGuard`:
	 * prepares the entry, then validates room access. Intended for non-router
	 * callers (Web Component embedding) that need a single awaitable call.
	 */
	async attempt(params: MeetingEntryParams): Promise<MeetingEntryOutcome> {
		const decision = this.prepare(params);

		if (decision.kind === 'redirect') {
			return decision;
		}

		const access = await this.validateAccess();

		if (access.allowed) {
			return { kind: 'ready' };
		}

		return { kind: 'error', reason: access.reason ?? NavigationErrorReason.INTERNAL_ERROR };
	}

	/**
	 * Validates room access and, when it is granted, starts reading the room the join screen shows,
	 * so the read overlaps the download of the meeting page instead of following it.
	 */
	async validateAccess(): Promise<RoomAccessValidationResult> {
		const roomId = this.meetingContextService.roomId();
		this.pendingRoom = undefined;
		const access = await this.roomAccessService.validateAccess();

		if (access.allowed && roomId) {
			const room = loadJoinScreenRoom(this.roomService, roomId);
			room.catch(() => undefined);
			this.pendingRoom = { roomId, room };
		}

		return access;
	}

	/** The room for the join screen: the read {@link validateAccess} started, once, or a new one. */
	takeJoinScreenRoom(roomId: string): Promise<JoinScreenRoom> {
		const pending = this.pendingRoom;
		this.pendingRoom = undefined;
		return pending?.roomId === roomId ? pending.room : loadJoinScreenRoom(this.roomService, roomId);
	}
}
