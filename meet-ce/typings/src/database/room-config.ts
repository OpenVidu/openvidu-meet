import { MeetRecordingEncodingOptions, MeetRecordingEncodingPreset, MeetRecordingLayout } from './recording.entity.js';
import { MeetRoomMemberRole } from './room-member.entity.js';

/**
 * Interface representing the config for a room.
 */
export interface MeetRoomConfig {
	/**
	 * Maximum number of participants that may be in the meeting at the same time.
	 * Once reached, further join attempts are rejected.
	 * `null` (or an absent key) means the number of participants is unlimited; the highest limit
	 * that can be set is `30`.
	 */
	maxParticipants?: number | null;
	/**
	 * Maximum duration of the meeting in minutes. When reached, the meeting ends for every
	 * participant, exactly as if a moderator had ended it.
	 * `null` (or an absent key) means the meeting duration is unlimited; the lowest limit that can
	 * be set is `1`, the highest is `1440` (1 day).
	 */
	maxDurationMinutes?: number | null;
	/**
	 * Room-wide **default** for whether participants join with their microphone active. This is the
	 * initial state, not a capability: the participant may reactivate the device afterwards, and a
	 * denying `mediaPublishAudio` permission always wins.
	 *
	 * It is a default, not a policy: the embedding application's `initial-audio-active` attribute
	 * takes precedence whenever it is set (to either value). To *enforce* silence, deny the
	 * permission instead. `true` when absent.
	 */
	initialAudioActive?: boolean;
	/**
	 * Room-wide **default** for whether participants join with their camera active. This is the
	 * initial state, not a capability: the participant may reactivate the device afterwards, and a
	 * denying `mediaPublishVideo` permission always wins.
	 *
	 * It is a default, not a policy: the embedding application's `initial-video-active` attribute
	 * takes precedence whenever it is set (to either value). To *enforce* a camera-off meeting, deny
	 * the permission instead. `true` when absent.
	 */
	initialVideoActive?: boolean;
	/**
	 * Configuration for chat feature. See {@link MeetChatConfig} for details.
	 */
	chat: MeetChatConfig;
	/**
	 * Configuration for recording feature. See {@link MeetRecordingConfig} for details.
	 */
	recording: MeetRecordingConfig;
	/**
	 * Configuration for live broadcast feature. See {@link MeetBroadcastConfig} for details.
	 */
	broadcast: MeetBroadcastConfig;
	/**
	 * Configuration for virtual backgrounds feature. See {@link MeetVirtualBackgroundConfig} for details.
	 */
	virtualBackground: MeetVirtualBackgroundConfig;
	/**
	 * Configuration for end-to-end encryption feature. See {@link MeetE2EEConfig} for details.
	 */
	e2ee: MeetE2EEConfig;
	/**
	 * Configuration for captions feature. See {@link MeetRoomCaptionsConfig} for details.
	 */
	captions: MeetRoomCaptionsConfig;
	/**
	 * Configuration for the raise hand feature. See {@link MeetRaiseHandConfig} for details.
	 */
	raiseHand: MeetRaiseHandConfig;
	/**
	 * Configuration for the reactions feature. See {@link MeetReactionsConfig} for details.
	 */
	reactions: MeetReactionsConfig;
	/**
	 * Configuration for the files shared in the chat. See {@link MeetFileConfig} for details.
	 */
	file: MeetFileConfig;
	// appearance: MeetAppearanceConfig;
}

/**
 * Interface representing the config for recordings in a room.
 */
export interface MeetRecordingConfig {
	/**
	 * Indicates if recording is enabled in the room
	 */
	enabled: boolean;
	/**
	 * When set, the recording starts automatically once the configured participant threshold is
	 * reached (see {@link MeetRecordingAutoStartMode} for the available thresholds). The threshold is
	 * re-evaluated on every join and on every promotion to moderator. The start is attributed to the
	 * system: no participant holding the `recordingControl` permission is involved. Ignored while
	 * end-to-end encryption is enabled, which already excludes recording.
	 * `null` (or an absent key) means recordings only start on demand. Config updates deep-merge
	 * with the stored config, so omitting this field keeps its current value; send `null` to turn
	 * auto-start off.
	 */
	autoStart?: MeetRecordingAutoStartMode | null;
	/**
	 * Layout used for recordings in the room. See {@link MeetRecordingLayout} for details.
	 */
	layout?: MeetRecordingLayout;
	/**
	 * Encoding configuration: use a preset string for common scenarios,
	 * or provide detailed options for fine-grained control.
	 */
	encoding?: MeetRecordingEncodingPreset | MeetRecordingEncodingOptions;
}

/**
 * Determines when a room's recording starts automatically. See
 * {@link MeetRecordingConfig.autoStart} for details.
 */
export enum MeetRecordingAutoStartMode {
	/** Starts as soon as the first participant joins the meeting. */
	WHEN_FIRST_PARTICIPANT_JOINS = 'when_first_participant_joins',
	/** Starts as soon as a second participant joins the meeting. */
	WHEN_SECOND_PARTICIPANT_JOINS = 'when_second_participant_joins',
	/** Starts as soon as a participant with the moderator role is in the meeting, by join or promotion. */
	WHEN_MODERATOR_JOINS = 'when_moderator_joins'
}

/**
 * The trigger condition for a {@link MeetRecordingAutoStartMode}, expressed as data rather than a
 * verdict: how many participants of which room roles the meeting must already hold. Evaluating it
 * against the live meeting state is the caller's job.
 */
export interface MeetRecordingAutoStartPreset {
	/** Minimum number of matching participants that must be present for this mode to trigger. */
	minParticipants: number;
	/**
	 * Room roles whose participants count toward `minParticipants`. `when_first_participant_joins`
	 * and `when_second_participant_joins` list every {@link MeetRoomMemberRole}, so they count any
	 * standard participant. A mode gated on one specific role (like `when_moderator_joins`) lists
	 * just that role instead of adding a separate counting mechanism.
	 */
	participantRoles: MeetRoomMemberRole[];
}

/**
 * The trigger condition for every {@link MeetRecordingAutoStartMode}. The single source of truth
 * for both the backend (which evaluates it against the live meeting to decide whether to start
 * recording) and the frontend (which uses it to warn when a room's `maxParticipants` can never
 * reach the threshold), so the two can't drift apart.
 */
export const MEET_RECORDING_AUTO_START_PRESETS: Record<MeetRecordingAutoStartMode, MeetRecordingAutoStartPreset> = {
	[MeetRecordingAutoStartMode.WHEN_FIRST_PARTICIPANT_JOINS]: {
		minParticipants: 1,
		participantRoles: Object.values(MeetRoomMemberRole)
	},
	[MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS]: {
		minParticipants: 2,
		participantRoles: Object.values(MeetRoomMemberRole)
	},
	[MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS]: {
		minParticipants: 1,
		participantRoles: [MeetRoomMemberRole.MODERATOR]
	}
};

/**
 * The minimum number of matching participants required for a {@link MeetRecordingAutoStartMode} to
 * ever trigger.
 */
export const minParticipantsForAutoStart = (mode: MeetRecordingAutoStartMode): number =>
	MEET_RECORDING_AUTO_START_PRESETS[mode].minParticipants;

/**
 * Interface representing the config for live broadcasts (RTMP streaming) in a room.
 */
export interface MeetBroadcastConfig {
	/**
	 * Indicates if live broadcast is enabled in the room. Forced to `false` while end-to-end
	 * encryption is enabled, which excludes broadcast the same way it excludes recording. Defaults to
	 * `false` when the config sends no `broadcast` object.
	 */
	enabled: boolean;
	/**
	 * The room's default destinations: where a meeting streams when it goes live, one broadcast per
	 * destination. Each has its own stream key, and at least one is required while `enabled` is
	 * `true`. In the meeting, a participant with the `broadcastControl` permission starts a
	 * broadcast to any of them, and with `broadcastEdit` to a destination given for that
	 * meeting only: the list saved here never changes from inside a meeting.
	 * See {@link MeetBroadcastDestination} for details.
	 */
	destinations: MeetBroadcastDestination[];
	/**
	 * Layout of the meeting as it is streamed, the same layouts a recording uses. See
	 * {@link MeetRecordingLayout} for details. Defaults to `grid`; config updates deep-merge with the
	 * stored config, so omitting this field keeps its current value.
	 */
	layout?: MeetRecordingLayout;
	/**
	 * Encoding of the stream, the same presets and options a recording uses: a preset for common
	 * scenarios, or detailed options for fine-grained control. Defaults to `H264_720P_30`; config
	 * updates deep-merge with the stored config, so omitting this field keeps its current value.
	 */
	encoding?: MeetRecordingEncodingPreset | MeetRecordingEncodingOptions;
}

/**
 * A destination saved in a room's config: a name and the RTMP(S) URL the platform issued, stream
 * key included.
 */
export interface MeetBroadcastDestination {
	/**
	 * Identifier assigned by the server when the destination is saved. Always present when served,
	 * omitted when adding a destination. On an update, a destination sent with its `id` is the saved
	 * one (and keeps its saved URL, see `url`), while one sent without `id` is new.
	 */
	id?: string;
	/** Display name of the destination, such as the channel or platform it streams to */
	name: string;
	/**
	 * Full `rtmp://` or `rtmps://` URL to stream to, stream key included. The stream key, what
	 * follows the last `/`, is a secret, so it is never served: responses carry the URL with the key,
	 * and any query string attached to it, replaced by {@link MEET_BROADCAST_REDACTED_STREAM_KEY}. An update that sends a
	 * destination with its `id` and that redacted URL exactly as served (a response echoed back)
	 * keeps the saved URL; a full URL replaces it, and a redacted URL with any other change is
	 * rejected, since there is no stream key to go with it.
	 */
	url: string;
}

/**
 * Placeholder that replaces the stream key (the last path segment) of a destination URL when it is
 * served. See {@link MeetBroadcastDestination.url}.
 */
export const MEET_BROADCAST_REDACTED_STREAM_KEY = '********';

/**
 * Maximum length of a broadcast destination's name.
 */
export const MEET_BROADCAST_DESTINATION_NAME_MAX_LENGTH = 50;

const STREAM_URL_FLAG = ' live=1';

/** The address a destination URL streams to, without the ` live=1` flag some servers take after it. */
const streamAddress = (url: string): string =>
	url.endsWith(STREAM_URL_FLAG) ? url.slice(0, -STREAM_URL_FLAG.length) : url;

/**
 * Whether a destination URL has the form the media server streams to,
 * `rtmp(s)://{host}(/{path})/{app}/{stream_key}`, optionally followed by ` live=1`: no whitespace,
 * `#` or malformed `%` escape anywhere else, no user information before the host, and a stream key,
 * what follows the last `/`, that may carry a query string but is not one.
 */
export const isValidStreamUrl = (url: string): boolean => {
	const match = /^rtmps?:\/\/(.+)$/.exec(streamAddress(url));

	if (!match || /[\s#]|%(?![0-9a-fA-F]{2})/.test(match[1])) return false;

	const [host, ...path] = match[1].split('/');
	const key = path[path.length - 1] ?? '';
	return host !== '' && !/[?@]/.test(host) && path.length >= 2 && path.every(Boolean) && !key.startsWith('?');
};

/**
 * A destination URL as the API serves it: its stream key, what follows the last `/` (a trailing
 * slash notwithstanding) together with any query string attached to it, whatever the query holds,
 * replaced by {@link MEET_BROADCAST_REDACTED_STREAM_KEY}, and without the ` live=1` flag.
 */
export const redactStreamUrl = (url: string): string => {
	const segments = streamAddress(url).split('/');
	const index = streamKeyIndex(segments);

	if (index < 0) return [...segments.slice(0, 3), MEET_BROADCAST_REDACTED_STREAM_KEY].join('/');

	const rest = segments.slice(index + 1);
	const trailingSlashes = rest.every((segment) => segment === '') ? rest : [];
	return [...segments.slice(0, index), MEET_BROADCAST_REDACTED_STREAM_KEY, ...trailingSlashes].join('/');
};

/**
 * Whether a destination URL is one the API served, with its stream key replaced by
 * {@link MEET_BROADCAST_REDACTED_STREAM_KEY}, rather than a full URL.
 */
export const isRedactedStreamUrl = (url: string): boolean => {
	const segments = streamAddress(url).split('/');
	const index = streamKeyIndex(segments);
	return index >= 0 && segments[index].split('?')[0] === MEET_BROADCAST_REDACTED_STREAM_KEY;
};

/**
 * The place of the stream key among the `/`-separated parts of a URL: the first one past the first
 * path segment that holds a query string, whose `/` belong to that query, or else the last non-empty
 * one after the host, if any. A query in the first path segment is the application's, as in
 * YouTube's backup server `rtmp://b.rtmp.youtube.com/live2?backup=1/{stream_key}`.
 */
const streamKeyIndex = (segments: string[]): number => {
	const queried = segments.findIndex((segment, index) => index > 3 && segment.includes('?'));

	if (queried >= 0) return queried;

	for (let index = segments.length - 1; index > 2; index--) {
		if (segments[index] !== '') return index;
	}

	return -1;
};

/**
 * Interface representing the config for chat in a room.
 */
export interface MeetChatConfig {
	/**
	 * Whether the room's meetings offer a chat. When `false` the media server refuses chat messages
	 * from every participant, whatever their `chatRead` and `chatWrite` permissions.
	 */
	enabled: boolean;
	/**
	 * Whether the server saves the chat messages of the room's meetings. What a participant who joins
	 * sees of them is set by `history`. Defaults to `true` in a new room and is `false` in rooms
	 * created before this setting existed. End-to-end encryption forces it to `false`: an encrypted
	 * room never saves its chat.
	 */
	persist: boolean;
	/**
	 * Which saved messages a participant sees on joining, reloading, reconnecting or being granted
	 * `chatRead`. Only applies while `persist` is on; messages are saved whatever its value.
	 * Defaults to `current_meeting`. A change applies from the next meeting.
	 * See {@link MeetChatHistory}.
	 */
	history: MeetChatHistory;
}

/**
 * Which saved chat messages a participant who joins a meeting sees.
 */
export enum MeetChatHistory {
	/** No earlier message: only what is sent while they are in the meeting, as in a room that does not save its chat. */
	NONE = 'none',
	/** The messages of the meeting in progress. */
	CURRENT_MEETING = 'current_meeting',
	/** The messages of the meeting in progress and of the room's earlier meetings. */
	ALL_MEETINGS = 'all_meetings'
}

/**
 * Interface representing the config for virtual backgrounds in a room.
 */
export interface MeetVirtualBackgroundConfig {
	/**
	 * Indicates if virtual backgrounds are enabled in the room
	 */
	enabled: boolean;
}

/**
 * Interface representing the config for end-to-end encryption in a room.
 */
export interface MeetE2EEConfig {
	/**
	 * Indicates if end-to-end encryption is enabled in the room
	 */
	enabled: boolean;
}

/**
 * Interface representing the config for captions in a room.
 */
export interface MeetRoomCaptionsConfig {
	/**
	 * Indicates if captions are enabled in the room
	 */
	enabled: boolean;
}

/**
 * Interface representing the config for the raise hand feature in a room.
 */
export interface MeetRaiseHandConfig {
	/**
	 * Indicates if participants can raise their hand in the room. The server rejects a raise while
	 * it is `false`.
	 */
	enabled: boolean;
}

/**
 * Interface representing the config for the reactions feature in a room.
 */
export interface MeetReactionsConfig {
	/**
	 * Indicates if participants can send reactions in the room. The server rejects a reaction while
	 * it is `false`.
	 */
	enabled: boolean;
}

/**
 * Interface representing the config for the files shared in the chat of a room.
 */
export interface MeetFileConfig {
	/**
	 * Indicates if participants can share files in the chat of the room. It has no effect while the chat is
	 * disabled or end-to-end encryption is enabled. While it is `false` the server rejects new files; those already
	 * shared can still be downloaded.
	 */
	enabled: boolean;
}

/**
 * Interface representing the appearance configuration for a room.
 */
export interface MeetAppearanceConfig {
	/**
	 * List of themes available in the room
	 */
	themes: MeetRoomTheme[];
}

/**
 * Interface representing a theme for a room's appearance.
 */
export interface MeetRoomTheme {
	/** Name of the theme */
	name: string;
	/** Indicates if the theme is enabled in the room */
	enabled: boolean;
	/** Base theme mode (light or dark) */
	baseTheme: MeetRoomThemeMode;
	/** Optional custom background color */
	backgroundColor?: string;
	/** Optional custom primary color */
	primaryColor?: string;
	/** Optional custom secondary color */
	secondaryColor?: string;
	/** Optional custom accent color */
	accentColor?: string;
	/** Optional custom surface color */
	surfaceColor?: string;
}

/**
 * Enum representing the base theme mode for a room's appearance.
 */
export enum MeetRoomThemeMode {
	/** Light mode theme */
	LIGHT = 'light',
	/** Dark mode theme */
	DARK = 'dark'
}
