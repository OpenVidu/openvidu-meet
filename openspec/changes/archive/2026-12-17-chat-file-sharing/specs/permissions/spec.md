# permissions Delta

## MODIFIED Requirements

### Requirement: Permission keys

Meet SHALL express what a principal may do in a room with exactly the twenty-six boolean permissions listed by the following requirements, each a flat key of every permission object: room role sets, member overrides and effective permissions, and room member tokens. A request SHALL fail with `422` when a permission carries a value that is not a boolean, and SHALL ignore any key that is not a permission.

#### Scenario: Unknown key ignored

- **WHEN** a manager calls `roomUpdateMember` with `customPermissions` `{ "recordingControl": true, "canFly": true }`
- **THEN** the server answers `200`
- **AND** the member's `customPermissions` hold `recordingControl` (and its deprecated twin `canRecord`) and nothing about `canFly`

#### Scenario: Non-boolean value

- **WHEN** a manager calls `roomUpdateRoles` giving `chatWrite` the value `"yes"`
- **THEN** the server answers `422` and the roles are unchanged

### Requirement: Chat and room permissions

Meet SHALL gate the chat and the room's access links with five permissions:

- `chatRead`: see the chat (`meeting-chat`).
- `chatWrite`: send chat messages (`meeting-chat`), which also needs `chatRead`.
- `chatAdmin`: delete other participants' chat messages (`meeting-chat`), which also needs `chatRead` and `chatWrite`.
- `fileShare`: share files in the chat (`chat-files`), which also needs `chatRead` and `chatWrite`. Downloading them needs `chatRead` alone.
- `roomShareAccessLinks`: see and share the room's anonymous access links (`room-access`).

#### Scenario: Access links hidden

- **GIVEN** a room member token denying `roomShareAccessLinks`
- **WHEN** its holder calls `roomGet` for that room
- **THEN** the response carries no anonymous access URL

#### Scenario: Writing without reading

- **GIVEN** a member whose effective permissions grant `chatWrite` and deny `chatRead`
- **WHEN** they join a meeting with chat enabled
- **THEN** they can neither see nor send chat messages

#### Scenario: Deleting without writing

- **GIVEN** a member whose effective permissions grant `chatRead` and `chatAdmin` and deny `chatWrite`
- **WHEN** they join a meeting with chat enabled
- **THEN** they see the chat and can delete no message

#### Scenario: Sharing files without writing

- **GIVEN** a member whose effective permissions grant `chatRead` and `fileShare` and deny `chatWrite`
- **WHEN** they join a meeting of a room with chat and files enabled
- **THEN** they see the chat and its files and can share none

### Requirement: Moderator role defaults

A room created without permissions for its moderator role SHALL grant that role all twenty-six permissions. How the permissions given at creation combine with these defaults is specified in `room-access`.

#### Scenario: Default moderator

- **WHEN** a client creates a room without `roles`
- **THEN** the moderator role grants every permission, `broadcastControl`, `broadcastEdit`, `accessBypassLock`, `waitingParticipantAdmin`, `chatAdmin` and `fileShare` included

### Requirement: Speaker role defaults

A room created without permissions for its speaker role SHALL grant that role `recordingList`, `recordingPlay`, `recordingDownload`, `meetingJoin`, `meetingRead`, `participantSendReaction`, `mediaPublishAudio`, `mediaPublishVideo`, `mediaShareScreen`, `mediaChangeVirtualBackground`, `chatRead`, `chatWrite` and `fileShare`, and deny the other thirteen.

#### Scenario: Default speaker

- **WHEN** a client creates a room without `roles`
- **THEN** the speaker role denies `recordingControl`, `recordingDelete`, `broadcastControl`, `broadcastEdit`, `roomShareAccessLinks`, `participantPromote`, `participantKick`, `participantMute`, `participantLowerHand`, `accessBypassLock`, `waitingParticipantAdmin`, `meetingEnd` and `chatAdmin`, and grants every other permission

### Requirement: Permissions missing from older data

When a room member token, or a room or member stored before a permission existed, lacks that permission, Meet SHALL complete it as follows. A value present SHALL always win.

- `meetingRead` takes the value of `meetingJoin`.
- `participantMute`, `broadcastControl` and `broadcastEdit` are denied.
- `participantLowerHand`, `accessBypassLock`, `waitingParticipantAdmin` and `chatAdmin` are denied in a token, and granted to the moderator role and to members with the moderator role.
- `participantSendReaction` is granted.
- `fileShare` is denied in a token, and granted to both roles and to every member.

#### Scenario: Room from before 3.9.0

- **GIVEN** a room created before 3.9.0 with default roles
- **WHEN** the deployment is upgraded and a manager reads the room's roles
- **THEN** both roles grant `meetingRead` and `participantSendReaction` and deny `participantMute`
- **AND** only the moderator role grants `participantLowerHand`, `accessBypassLock`, `waitingParticipantAdmin` and `chatAdmin`

#### Scenario: Room from 3.9.0

- **GIVEN** a room created by 3.9.0 with default roles
- **WHEN** the deployment is upgraded to 3.10.0
- **THEN** the moderator role still grants `participantMute` and grants `participantLowerHand` and `participantSendReaction`, and the speaker role denies `participantLowerHand`
- **AND** both roles deny `broadcastControl` and `broadcastEdit`

#### Scenario: Locked room permissions of a room from 3.9.0

- **GIVEN** a room created by 3.9.0 with default roles
- **WHEN** the deployment is upgraded to 3.10.0
- **THEN** the moderator role grants `accessBypassLock` and `waitingParticipantAdmin` and the speaker role denies both

#### Scenario: Chat administration in a room from 3.10.0

- **GIVEN** a room created by 3.10.0, whose speaker role a manager changed to grant `participantKick`
- **WHEN** the deployment is upgraded to 3.11.0 and a manager reads the room's roles
- **THEN** the moderator role grants `chatAdmin`, the speaker role denies it and still grants `participantKick`

#### Scenario: Moderator member from 3.9.0

- **GIVEN** a member stored by 3.9.0 with the moderator role and no override of the hand permission
- **WHEN** the deployment is upgraded to 3.10.0 and a manager reads the member
- **THEN** the member's effective permissions grant `participantLowerHand`

#### Scenario: Locked room permissions of a moderator member from 3.9.0

- **GIVEN** a member stored by 3.9.0 with the moderator role
- **WHEN** the deployment is upgraded to 3.10.0 and a manager reads the member
- **THEN** the member's effective permissions grant `accessBypassLock` and `waitingParticipantAdmin`

#### Scenario: Chat administration of members from 3.10.0

- **GIVEN** a member stored by 3.10.0 with the moderator role and another with the speaker role
- **WHEN** the deployment is upgraded to 3.11.0 and a manager reads them
- **THEN** the moderator member's effective permissions grant `chatAdmin` and the speaker member's deny it

#### Scenario: Member overrides from before 3.9.0

- **GIVEN** a member stored before 3.9.0 whose overrides denied joining the meeting
- **WHEN** the deployment is upgraded
- **THEN** the member's overrides deny both `meetingJoin` and `meetingRead`

#### Scenario: Token of a meeting in progress

- **GIVEN** a room member token issued before `meetingRead` existed, granting the join permission
- **WHEN** its holder calls `meetingGet` after the upgrade
- **THEN** the token is read as granting `meetingRead` and the server answers `200`

#### Scenario: Moderator token issued by 3.9.0

- **GIVEN** a moderator's room member token issued by 3.9.0
- **WHEN** its holder calls `broadcastStart` after the upgrade
- **THEN** the token is read as denying `broadcastControl` and the server answers `403`

#### Scenario: Moderator token issued before the locked room

- **GIVEN** a moderator's room member token issued by 3.9.0
- **WHEN** its holder calls `waitingParticipantList` after the upgrade to 3.10.0
- **THEN** the token is read as denying `waitingParticipantAdmin` and the server answers `403`

#### Scenario: Sharing files in a room from 3.10.0

- **GIVEN** a room created by 3.10.0 with a member of each role, the speaker role denying `chatWrite`
- **WHEN** the deployment is upgraded to 3.11.0 and a manager reads the room's roles and members
- **THEN** both roles and both members' effective permissions grant `fileShare`, and the speaker role still denies `chatWrite`
- **AND** nobody can share files in the room until its `config.file.enabled` is set to `true` (`chat-files`)

#### Scenario: Token issued before fileShare existed

- **GIVEN** a room member token issued by 3.10.0
- **WHEN** its holder uploads a file after the upgrade
- **THEN** the token is read as denying `fileShare` and the server answers `403`

### Requirement: Permissions without a deprecated name

`meetingRead`, `participantMute`, `participantLowerHand`, `participantSendReaction`, `broadcastControl`, `broadcastEdit`, `accessBypassLock`, `waitingParticipantAdmin`, `chatAdmin` and `fileShare` SHALL exist only under their current names: no deprecated key sets them, and no response adds a deprecated twin for them.

#### Scenario: Read back without a twin

- **WHEN** a manager reads a room's `roles`
- **THEN** each role carries `meetingRead`, `participantMute`, `participantLowerHand`, `participantSendReaction`, `broadcastControl`, `broadcastEdit`, `accessBypassLock`, `waitingParticipantAdmin`, `chatAdmin` and `fileShare` under those names only

#### Scenario: Deprecated join key leaves meetingRead alone

- **GIVEN** a speaker role that grants `meetingRead`
- **WHEN** a manager calls `roomUpdateRoles` with `canJoinMeeting` `false` for the speaker role
- **THEN** the speaker role denies `meetingJoin` and still grants `meetingRead`
