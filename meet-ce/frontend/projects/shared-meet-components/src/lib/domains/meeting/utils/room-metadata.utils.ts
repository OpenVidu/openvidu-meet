import { MeetChatHistory, MeetChatSaveTransport, type MeetRoomConfig } from '@openvidu-meet/typings';
import { safeJsonParse } from '../openvidu-components/utils/utils';

const MEETING_END_TOLERANCE_MS = 2_000;

const parseTimestamp = (metadata: string | undefined, key: 'startDate' | 'endDate'): number | undefined => {
	const timestamp = metadata ? safeJsonParse<Record<string, unknown>>(metadata)?.[key] : undefined;
	return typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : undefined;
};

/**
 * Reads the instant the meeting started off the LiveKit room metadata, in server time. OpenVidu
 * Meet writes it there when it creates the room (see the backend's
 * `MeetRoomHelper.toLivekitRoomMetadata`), so it reaches every participant on join and on reconnect
 * without a request of its own.
 *
 * @param metadata - The raw LiveKit room metadata.
 * @returns The start in milliseconds since the epoch, or `undefined` for metadata that is missing,
 * malformed or carries an unusable value.
 */
export const parseMeetingStartDate = (metadata?: string): number | undefined => parseTimestamp(metadata, 'startDate');

/**
 * Reads the instant at which a duration-limited meeting is force-ended off the LiveKit room
 * metadata, in server time, written there alongside the meeting's start.
 *
 * @param metadata - The raw LiveKit room metadata.
 * @returns The deadline in milliseconds since the epoch, or `undefined` for a meeting that declares
 * none, and for metadata that is missing, malformed or carries an unusable value.
 */
export const parseMeetingEndDate = (metadata?: string): number | undefined => parseTimestamp(metadata, 'endDate');

/**
 * Whether the meeting has reached the end its room's duration limit gave it, `endsAt` being that
 * end in this device's clock. It is what tells a force-end from a moderator's own end, LiveKit
 * reporting the very same room deletion for both.
 *
 * The tolerance absorbs the backend ending the meeting a hair early, by its own
 * `MEETING_DURATION_LIMIT_TOLERANCE`, plus whatever clock skew survives the token's `iat` correction.
 * Inside it a moderator's end reads as the duration limit, which is the ambiguity this accepts in
 * exchange for needing no signal that would race the room's deletion.
 */
export const hasReachedMeetingEnd = (endsAt: number | undefined): boolean =>
	endsAt !== undefined && Date.now() >= endsAt - MEETING_END_TOLERANCE_MS;

const parseRoomConfig = (metadata?: string): Partial<MeetRoomConfig> | undefined =>
	metadata
		? safeJsonParse<{ roomOptions?: { config?: Partial<MeetRoomConfig> } }>(metadata)?.roomOptions?.config
		: undefined;

/**
 * Whether the meeting saves its chat, by the room config the LiveKit room metadata carries: the one
 * the meeting started with, the same for every participant whatever config they loaded before.
 *
 * @param metadata - The raw LiveKit room metadata.
 * @returns `true` when chat and its saving are on and end-to-end encryption is off.
 */
export const parseMeetingSavesChat = (metadata?: string): boolean => {
	const config = parseRoomConfig(metadata);

	return config?.chat?.enabled === true && config.chat.persist === true && config.e2ee?.enabled !== true;
};

/**
 * Which saved chat messages a participant who joins the meeting sees, by the room config the LiveKit
 * room metadata carries.
 *
 * @param metadata - The raw LiveKit room metadata.
 * @returns The meeting's `chat.history`, `current_meeting` when the metadata carries none (a meeting
 * that started before the setting existed).
 */
export const parseMeetingChatHistory = (metadata?: string): MeetChatHistory =>
	parseRoomConfig(metadata)?.chat?.history ?? MeetChatHistory.CURRENT_MEETING;

/**
 * Which transport the meeting saves its chat through, by the `chatSaveTransport` key the backend writes in
 * the LiveKit room metadata only for `websocket`.
 *
 * @param metadata - The raw LiveKit room metadata.
 * @returns `websocket` when the metadata says so, `participant` otherwise (a meeting that started before the
 * transport existed, and metadata that is missing or malformed).
 */
export const parseMeetingChatSaveTransport = (metadata?: string): MeetChatSaveTransport =>
	(metadata ? safeJsonParse<{ chatSaveTransport?: unknown }>(metadata)?.chatSaveTransport : undefined) ===
	MeetChatSaveTransport.WEBSOCKET
		? MeetChatSaveTransport.WEBSOCKET
		: MeetChatSaveTransport.PARTICIPANT;
