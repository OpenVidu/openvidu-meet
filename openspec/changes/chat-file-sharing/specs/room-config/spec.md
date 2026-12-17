# room-config Delta

## MODIFIED Requirements

### Requirement: Default config of a new room

When `roomCreate` carries no `config`, the server SHALL give the room:

- `chat`, `file`, `virtualBackground`, `captions`, `raiseHand` and `reactions` enabled, with `chat.persist` `true` and `chat.history` `current_meeting`;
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

### Requirement: Feature objects carry their switch

Each feature object of a config (`chat`, `file`, `recording`, `broadcast`, `virtualBackground`, `e2ee`, `captions`, `raiseHand`, `reactions`) SHALL carry a boolean `enabled` whenever it is sent, at creation and on update; otherwise the server SHALL answer `422` naming the field and store nothing.

#### Scenario: Missing switch

- **WHEN** `roomUpdateConfig` is called with `config` `{ "recording": { "layout": "speaker" } }`
- **THEN** the server answers `422` naming `recording.enabled`

#### Scenario: Switch of the wrong type

- **WHEN** `roomCreate` is called with `config.e2ee.enabled` set to the string `"true"`
- **THEN** the server answers `422` and no room is created

#### Scenario: Lock message sent in the config

- **GIVEN** a locked room without a lock message
- **WHEN** `roomUpdateConfig` is called with `config` `{ "locked": { "message": "Please wait" } }`
- **THEN** the room's lock is unchanged, because the lock is an access setting set with `roomUpdateAccess` (see `room-access`)

#### Scenario: File object without its switch

- **WHEN** `roomCreate` is called with `config.file` `{}`
- **THEN** the server answers `422` naming `file.enabled` and no room is created
