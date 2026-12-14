## RENAMED Requirements

- FROM: `### Requirement: Commands report no result`
- TO: `### Requirement: Commands return their result`

## MODIFIED Requirements

### Requirement: Commands return their result

Each method of the embedded element that runs a command SHALL return a promise that always resolves and never rejects or throws: with `{ success: true }`, plus `data` where the command's owner says so, once the action is done in the browser (sent to the media server, or answered by the server), or with `{ success: false, error: { code, message } }` when it was rejected or failed (see the typings). `code` SHALL be `permission_denied` for a command rejected under `Commands run with the local participant's permissions`, `not_available` for one rejected under `Commands run only when the meeting phase allows them` or called before Meet started, `invalid_parameters` for one ignored under `Malformed commands are ignored`, `not_found` when what it names does not exist, and `failed` when the server or the action failed. A command of a feature the room has switched off (`recordingStart`, `recordingStop`, `broadcastStart`, `broadcastStop`, `broadcastStopAll`, `participantRaiseHand`, `participantLowerHand`, `participantLowerAllHands`, `participantSendReaction`), and `recordingStart` in a room that starts recording on its own, SHALL fail with `not_available`. A command with nothing to act on (`recordingStop` without a recording in progress, `broadcastStopAll` with none running or starting) SHALL fail with `not_found`, and a parameter outside its type (`participantSendReaction` with a value that is not a reaction, `broadcastStop` without `broadcastId`) with `invalid_parameters`. The promise SHALL NOT wait for anything to be stored. A deprecated method SHALL resolve exactly as its canonical command. A rejected or failed command SHALL still be logged in the browser console. Meet in an iframe SHALL send no reply to a command.

#### Scenario: Command that runs

- **GIVEN** a moderator in a meeting
- **WHEN** their host calls `participantMute` for a participant in the meeting
- **THEN** the promise resolves `{ success: true }` once the server muted them

#### Scenario: Server refuses the action

- **GIVEN** a moderator in a meeting
- **WHEN** their host calls `participantKick` for an identity that is not in the meeting, which the server refuses
- **THEN** the promise resolves with `success` `false` and `error.code` `not_found`, and nobody is kicked
- **AND** the browser console logs the error with the command name

#### Scenario: Missing permission

- **GIVEN** a speaker without `participantMute`
- **WHEN** their host calls `participantMute` for another participant
- **THEN** the promise resolves with `error.code` `permission_denied` and the console warns that `participantMute` is missing

#### Scenario: Feature switched off

- **GIVEN** a moderator in a room with `config.recording.enabled` false
- **WHEN** their host calls `recordingStart`
- **THEN** the promise resolves with `error.code` `not_available`

#### Scenario: Nothing to stop

- **GIVEN** a moderator in a meeting that is not being recorded
- **WHEN** their host calls `recordingStop`
- **THEN** the promise resolves with `error.code` `not_found`

#### Scenario: Server error

- **GIVEN** a moderator in a meeting
- **WHEN** their host calls `recordingStart` and the server answers `500`
- **THEN** the promise resolves with `error.code` `failed`

#### Scenario: Before Meet starts

- **GIVEN** an element whose bundle has not loaded yet
- **WHEN** the host calls `meetingLeave`
- **THEN** the promise resolves with `error.code` `not_available`

#### Scenario: Missing parameter

- **GIVEN** a moderator in a meeting
- **WHEN** their host calls `participantKick` without an identity
- **THEN** the promise resolves with `error.code` `invalid_parameters` and nobody is kicked

#### Scenario: Deprecated method

- **GIVEN** a speaker without `meetingEnd`
- **WHEN** their host calls `endMeeting`
- **THEN** the promise resolves with `error.code` `permission_denied`, as `meetingEnd` would

#### Scenario: Host that ignores the result

- **WHEN** a host calls `meetingLeave()` without awaiting it, and the command is rejected
- **THEN** no unhandled rejection or exception reaches the host page

#### Scenario: Iframe

- **WHEN** a moderator's host posts `{ command: "participantKick", payload: { participantIdentity: "p-1" } }` to the iframe
- **THEN** `p-1` is kicked and Meet posts no reply
