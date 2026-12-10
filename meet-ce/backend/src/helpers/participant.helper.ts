import { DisconnectReason, ParticipantInfo_Kind, TrackSource } from '@livekit/protocol';
import type {
	MeetParticipantHandChangedPayload,
	MeetParticipantDeparturePayload,
	MeetParticipantInfo,
	MeetParticipantJoinedPayload,
	MeetParticipantLeftPayload,
	MeetParticipantPayload,
	MeetRoomMemberPermissions,
	MeetRoomMemberTokenMetadata
} from '@openvidu-meet/typings';
import {
	handRaiseDateOf,
	MEET_CHAT_SAVER_IDENTITY,
	MeetRoomMemberRole,
	normalizePermissions,
	participantLeaveReasonOf,
	participantRoleOf,
	participantTypeOf
} from '@openvidu-meet/typings';
import type { ParticipantInfo } from 'livekit-server-sdk';
import { errorParticipantNotRoomMember } from '../models/error.model.js';
import { RoomMemberTokenMetadataSchema } from '../models/zod-schemas/room-member.schema.js';

/**
 * The Meet token metadata a participant carries, plus the permissions a promotion set aside to
 * restore on demotion. The extra field lives outside the token schema, which strips what it does
 * not declare.
 */
export interface ParticipantMeetingMetadata extends MeetRoomMemberTokenMetadata {
	originalPermissions?: MeetRoomMemberPermissions;
}

export class MeetParticipantHelper {
	private constructor() {
		// Prevent instantiation of this utility class
	}

	/**
	 * Whether the participant is a person in the meeting, and not one of LiveKit's own (an egress,
	 * an ingress, an agent).
	 */
	static isStandardParticipant(participant: ParticipantInfo): boolean {
		return participant.kind === ParticipantInfo_Kind.STANDARD;
	}

	/**
	 * The attributes the chat saver joins with. Together with its identity, its kind and its `hidden` grant
	 * they tell it apart from every other participant of the meeting, and they mark it as an internal service,
	 * which the OpenVidu analytics leave out.
	 */
	static readonly CHAT_SAVER_ATTRIBUTES: Readonly<Record<string, string>> = { 'openvidu.internal': 'meet' };

	/**
	 * Whether the participant is the hidden one the server joins to a meeting to save its chat.
	 */
	static isChatSaver(participant: ParticipantInfo): boolean {
		return (
			participant.identity === MEET_CHAT_SAVER_IDENTITY &&
			participant.kind === ParticipantInfo_Kind.AGENT &&
			!!participant.permission?.hidden &&
			Object.entries(MeetParticipantHelper.CHAT_SAVER_ATTRIBUTES).every(
				([name, value]) => participant.attributes?.[name] === value
			)
		);
	}

	/**
	 * Builds the payload of the `participantJoined` webhook from a LiveKit participant_joined event.
	 *
	 * @param roomId - The ID of the room the participant joined.
	 * @param roomName - The name of that room.
	 * @param participant - The LiveKit participant that joined.
	 */
	static toParticipantJoinedPayload(
		roomId: string,
		roomName: string,
		participant: ParticipantInfo
	): MeetParticipantJoinedPayload {
		return {
			roomId,
			roomName,
			participant: MeetParticipantHelper.toParticipantPayload(participant)
		};
	}

	/**
	 * Builds the payload of the `participantLeft` webhook from a LiveKit participant_left event.
	 *
	 * @param roomId - The ID of the room the participant left.
	 * @param roomName - The name of that room.
	 * @param participant - The LiveKit participant that left.
	 * @param leaveDate - Timestamp in milliseconds since epoch when the departure was observed.
	 */
	static toParticipantLeftPayload(
		roomId: string,
		roomName: string,
		participant: ParticipantInfo,
		leaveDate: number
	): MeetParticipantLeftPayload {
		return {
			roomId,
			roomName,
			participant: MeetParticipantHelper.toDepartedParticipantPayload(participant, leaveDate)
		};
	}

	/**
	 * Builds the payload of the `participantHandChanged` webhook: the room, the participant's live snapshot,
	 * which carries the new hand state, and who changed it.
	 *
	 * @param roomId - The ID of the room the participant is in.
	 * @param roomName - The name of that room.
	 * @param participant - The LiveKit participant whose hand changed, as acknowledged by LiveKit.
	 * @param origin - Who changed it.
	 */
	static toParticipantHandChangedPayload(
		roomId: string,
		roomName: string,
		participant: ParticipantInfo,
		origin: MeetParticipantHandChangedPayload['origin']
	): MeetParticipantHandChangedPayload {
		return {
			roomId,
			roomName,
			participant: MeetParticipantHelper.toParticipantInfo(participant),
			origin
		};
	}

	/**
	 * Converts a LiveKit participant into the payload the `participantLeft` webhook carries: the
	 * join-time form extended with how and when the participant left.
	 *
	 * @param participant - The LiveKit participant to convert.
	 * @param leaveDate - Timestamp in milliseconds since epoch when the departure was observed.
	 */
	static toDepartedParticipantPayload(
		participant: ParticipantInfo,
		leaveDate: number
	): MeetParticipantDeparturePayload {
		const participantPayload = MeetParticipantHelper.toParticipantPayload(participant);

		return {
			...participantPayload,
			leaveDate,
			durationSeconds: MeetParticipantHelper.extractDuration(participantPayload.joinDate, leaveDate),
			leaveReason: participantLeaveReasonOf(DisconnectReason[participant.disconnectReason])
		};
	}

	/**
	 * Converts a LiveKit participant into the identity-only {@link MeetParticipantPayload} of the
	 * lifecycle events and webhooks, from the Meet token metadata the participant joined with.
	 *
	 * @param participant - The LiveKit participant to convert.
	 */
	static toParticipantPayload(participant: ParticipantInfo): MeetParticipantPayload {
		const meetingMetadata = MeetParticipantHelper.parseMeetingMetadata(participant);

		return {
			participantIdentity: participant.identity,
			participantName: participant.name,
			...(meetingMetadata && { type: participantTypeOf(meetingMetadata) }),
			externalId: meetingMetadata?.externalId,
			metadata: meetingMetadata?.metadata,
			role: participantRoleOf(meetingMetadata?.badge),
			joinDate: MeetParticipantHelper.extractJoinDate(participant)
		};
	}

	/**
	 * Converts a LiveKit participant into the live {@link MeetParticipantInfo} snapshot that
	 * live-introspection surfaces serve and state-change webhooks carry: the lifecycle payload
	 * extended with the media state read from the participant's currently published tracks and the
	 * hand state read from its attributes.
	 *
	 * @param participant - The LiveKit participant to convert.
	 */
	static toParticipantInfo(participant: ParticipantInfo): MeetParticipantInfo {
		const handRaiseDate = handRaiseDateOf(participant.attributes);

		return {
			...MeetParticipantHelper.toParticipantPayload(participant),
			...MeetParticipantHelper.extractMediaState(participant),
			handRaised: handRaiseDate !== undefined,
			...(handRaiseDate !== undefined && { handRaiseDate })
		};
	}

	/**
	 * Whether a participant's hand is raised, read from the attributes the server writes.
	 *
	 * @param participant - The LiveKit participant to inspect.
	 */
	static isHandRaised(participant: ParticipantInfo): boolean {
		return handRaiseDateOf(participant.attributes) !== undefined;
	}

	/**
	 * Extracts the effective role of a participant from the room member badge carried in its token
	 * metadata.
	 *
	 * Falls back to `SPEAKER` when the metadata is absent or cannot be parsed (a participant that
	 * did not join through Meet), mirroring the `OTHER` badge.
	 *
	 * @param participant - The LiveKit participant to inspect.
	 */
	static extractRole(participant: ParticipantInfo): MeetRoomMemberRole {
		return participantRoleOf(MeetParticipantHelper.parseMeetingMetadata(participant)?.badge);
	}

	/**
	 * Extracts the join timestamp of a participant in milliseconds since epoch.
	 *
	 * LiveKit exposes it both in milliseconds and in seconds; the former is preferred and the latter
	 * used as a fallback. Returns 0 when neither is set.
	 *
	 * @param participant - The LiveKit participant to inspect.
	 */
	static extractJoinDate(participant: ParticipantInfo): number {
		const joinedAtMs = Number(participant.joinedAtMs ?? 0);

		if (joinedAtMs > 0) return joinedAtMs;

		return Number(participant.joinedAt ?? 0) * 1000;
	}

	/**
	 * Computes how long a participant stayed in the meeting, in seconds.
	 *
	 * Returns 0 when LiveKit reported no join timestamp, so a missing value is not published as a
	 * stay lasting since the epoch.
	 *
	 * @param joinDate - Join timestamp in milliseconds since epoch, as returned by {@link extractJoinDate}.
	 * @param leaveDate - Leave timestamp in milliseconds since epoch.
	 */
	static extractDuration(joinDate: number, leaveDate: number): number {
		if (joinDate <= 0) return 0;

		return Math.max(0, Math.round((leaveDate - joinDate) / 1000));
	}

	/**
	 * Extracts the current media state of a participant from its published tracks: a device counts
	 * as active when a track from it is published and not muted, while a screen share counts as
	 * active as soon as its track is published.
	 *
	 * @param participant - The LiveKit participant to inspect.
	 */
	static extractMediaState(
		participant: ParticipantInfo
	): Pick<MeetParticipantInfo, 'audioActive' | 'videoActive' | 'screenShareActive'> {
		let audioActive = false;
		let videoActive = false;
		let screenShareActive = false;

		for (const track of participant.tracks) {
			switch (track.source) {
				case TrackSource.MICROPHONE:
					audioActive ||= !track.muted;
					break;
				case TrackSource.CAMERA:
					videoActive ||= !track.muted;
					break;
				case TrackSource.SCREEN_SHARE:
				case TrackSource.SCREEN_SHARE_AUDIO:
					screenShareActive = true;
					break;
			}
		}

		return { audioActive, videoActive, screenShareActive };
	}

	/**
	 * Parses the Meet token metadata a participant carries, or `undefined` for a participant that
	 * did not join through Meet (absent, unparseable or foreign metadata).
	 *
	 * Uses the same schema the token layer validates with, so both surfaces cannot drift.
	 *
	 * @param participant - The LiveKit participant to inspect.
	 */
	static parseMeetingMetadata(
		participant: Pick<ParticipantInfo, 'metadata'>
	): ParticipantMeetingMetadata | undefined {
		if (!participant.metadata) {
			return undefined;
		}

		try {
			const raw = JSON.parse(participant.metadata) as ParticipantMeetingMetadata;
			const { success, data } = RoomMemberTokenMetadataSchema.safeParse(raw);

			if (!success) {
				return undefined;
			}

			return {
				...raw,
				...data,
				// A promotion recorded before the permission-key rename stored originalPermissions under
				// the deprecated names, which the token schema does not reach; normalize it so a later
				// demotion restores the current keys instead of feeding deprecated ones back into grants.
				...(raw.originalPermissions
					? {
							originalPermissions: normalizePermissions(raw.originalPermissions, {
								complete: true
							}) as MeetRoomMemberPermissions
						}
					: {})
			};
		} catch {
			return undefined;
		}
	}

	/**
	 * Same as {@link parseMeetingMetadata}, for moderation: the target identity comes from the
	 * request URL and can name any live participant, so one Meet did not admit is an expected
	 * conflict, not an unexpected error.
	 *
	 * @param participant - The LiveKit participant to inspect.
	 * @param roomId - The room the participant is in, for the error message.
	 */
	static requireMeetingMetadata(participant: ParticipantInfo, roomId: string): ParticipantMeetingMetadata {
		const metadata = MeetParticipantHelper.parseMeetingMetadata(participant);

		if (!metadata) {
			throw errorParticipantNotRoomMember(participant.identity, roomId);
		}

		return metadata;
	}

	/**
	 * Same as {@link requireMeetingMetadata}, for the two paths reached only through a room member
	 * token the caller already holds: invalid metadata there means that participant's own record is
	 * corrupted, not an unrecognized guest, so it fails as an ordinary error instead of a moderation
	 * conflict.
	 *
	 * @param participant - The LiveKit participant to inspect.
	 */
	static parseOwnMeetingMetadata(participant: ParticipantInfo): ParticipantMeetingMetadata {
		const metadata = MeetParticipantHelper.parseMeetingMetadata(participant);

		if (!metadata) {
			throw new Error(`Invalid room member token metadata for participant '${participant.identity}'`);
		}

		return metadata;
	}
}
