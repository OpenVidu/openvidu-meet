# Spec Delta

## MODIFIED Requirements

### Requirement: Default config of a new room

When `roomCreate` carries no `config`, the server SHALL give the room:

- `chat`, `virtualBackground`, `captions`, `raiseHand` and `reactions` enabled, with `chat.persist` `true` and `chat.history` `current_meeting`;
- `e2ee` disabled;
- `recording` enabled with layout `grid`, encoding `H264_720P_30` and no `autoStart`;
- `broadcast` disabled with no destinations, layout `grid` and encoding `H264_720P_30`;
- `initialAudioActive` and `initialVideoActive` set to `true`;
- neither `maxParticipants` nor `maxDurationMinutes`, which means no limit.

#### Scenario: Room created without config

- **WHEN** `roomCreate` is called without `config`
- **THEN** `roomGetConfig` for the new room returns every feature enabled except `e2ee` and `broadcast`
- **AND** `chat.persist` is `true` and `chat.history` `current_meeting`
- **AND** `recording` has layout `grid`, encoding `H264_720P_30` and no `autoStart`
- **AND** `broadcast` has no destinations, layout `grid` and encoding `H264_720P_30`
- **AND** `initialAudioActive` and `initialVideoActive` are `true` and no meeting limit is set

### Requirement: Partial config at creation

The server SHALL fill every top-level field missing from the `config` of a `roomCreate` request with its default, SHALL default `chat.persist` to `true` and `chat.history` to `current_meeting` when the `chat` object sent omits them, SHALL default `recording.layout` to `grid` and `recording.encoding` to `H264_720P_30` when the `recording` object sent omits them, and SHALL default `broadcast.destinations` to none, `broadcast.layout` to `grid` and `broadcast.encoding` to `H264_720P_30` when the `broadcast` object sent omits them.

#### Scenario: One feature turned off at creation

- **WHEN** `roomCreate` is called with `config` `{ "chat": { "enabled": false } }`
- **THEN** the room has chat disabled and every other field at its default

#### Scenario: Chat object with its switch only

- **WHEN** `roomCreate` is called with `config.chat` `{ "enabled": true }`
- **THEN** the room's `chat.persist` is `true` and its `chat.history` `current_meeting`

#### Scenario: Unknown history value

- **WHEN** `roomCreate` is called with `config.chat` `{ "enabled": true, "history": "forever" }`
- **THEN** the server answers `422` naming `chat.history` and no room is created

#### Scenario: Recording object without encoding

- **WHEN** `roomCreate` is called with `config.recording` `{ "enabled": true, "layout": "speaker" }`
- **THEN** the room's recording layout is `speaker` and its encoding `H264_720P_30`

#### Scenario: Broadcast object with destinations only

- **WHEN** `roomCreate` is called with `config.broadcast` holding `enabled` `true` and one destination
- **THEN** the room's broadcast layout is `grid` and its encoding `H264_720P_30`

#### Scenario: Broadcast object without its switch

- **WHEN** `roomCreate` is called with `config.broadcast` `{ "layout": "speaker" }`
- **THEN** the server answers `422` naming `broadcast.enabled` and no room is created
