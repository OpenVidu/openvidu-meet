## MODIFIED Requirements

### Requirement: Enforcement in the media grant

A join token SHALL carry a media grant that allows publishing the microphone only with `mediaPublishAudio`, the camera only with `mediaPublishVideo`, the screen and its audio only with `mediaShareScreen`, and data messages on a topic only on the topics the participant may publish (see `The media server restricts data to the participant's topics`), so the media server itself refuses the rest; the grant SHALL always allow receiving the media of others and SHALL never let a participant change its own metadata, nor the data topics they may publish and receive.

#### Scenario: Chat write denied

- **GIVEN** a participant whose permissions deny `chatWrite`
- **WHEN** a modified client sends a chat message over the media connection
- **THEN** the media server refuses it and no participant receives it

#### Scenario: Screen share denied

- **GIVEN** a participant whose permissions deny `mediaShareScreen`
- **WHEN** their client tries to publish a screen track
- **THEN** the media server refuses it

#### Scenario: Participant widens their own data topics

- **GIVEN** a participant whose permissions deny `chatWrite`
- **WHEN** a modified client asks the media server to let them publish the chat
- **THEN** the media server refuses the change and keeps refusing their chat messages

### Requirement: The media grant follows permission changes

When a participant's permissions change during the meeting, through a room member update, a promotion or a demotion (see `room-members` and `meeting-moderation`), the server SHALL apply the new media grant, data topics included, to their live connection at once, without a reconnection and without waiting for their client to renew its token, and a later renewal or reconnection SHALL keep it.

#### Scenario: Camera revoked mid-meeting

- **GIVEN** a member publishing their camera in the meeting
- **WHEN** a manager denies the member `mediaPublishVideo`
- **THEN** the participant's live grant no longer allows the camera and their camera is no longer published, without them leaving the meeting

#### Scenario: Chat write granted back

- **GIVEN** a member in the meeting whose `chatWrite` was denied
- **WHEN** a manager grants it again
- **THEN** the participant can send chat messages without rejoining

#### Scenario: Chat read revoked mid-meeting

- **GIVEN** a member in the meeting holding `chatRead`
- **WHEN** a manager denies the member `chatRead` and another participant then sends a chat message
- **THEN** the media server delivers that message to every reader but the member, without the member leaving the meeting

#### Scenario: Client that ignores the renewal request

- **GIVEN** a member publishing their microphone with a client that never renews its token
- **WHEN** a manager denies the member `mediaPublishAudio`
- **THEN** the media server stops accepting their microphone
- **AND** after the client reconnects with a fresh token obtained through `roomRefreshMemberToken`, the grant still denies the microphone

#### Scenario: Change handled by another replica

- **GIVEN** two Meet replicas and a speaker member in the meeting
- **WHEN** replica A promotes the speaker while replica B applies a permission update to the same member
- **THEN** the two changes apply one after the other and the live grant, data topics included, matches the member's new permissions merged with the moderator role

## ADDED Requirements

### Requirement: The media server restricts data to the participant's topics

Every participant who joins with a room member token SHALL publish data only on the topics their permissions and the room config grant, and SHALL receive only the data on the topics granted to them, the data the server sends included; each feature's capability says which. The media server SHALL enforce it. Data that carries no topic, and data encrypted end to end, SHALL NOT be restricted.

#### Scenario: Data on a topic not granted

- **GIVEN** a meeting with a speaker who may write the chat
- **WHEN** a modified client of the speaker publishes data on a topic Meet does not grant
- **THEN** the media server forwards it to no participant

#### Scenario: Participant without a Meet token

- **GIVEN** a meeting with live captions running
- **WHEN** the captions assistant, which joins without a room member token, publishes the transcription
- **THEN** the media server forwards it to the participants who may receive it

#### Scenario: Encrypted data

- **GIVEN** an end-to-end encrypted room and a participant holding its key who may write the chat
- **WHEN** a modified client publishes an encrypted message addressed to a participant without `chatRead`
- **THEN** the media server forwards it, and that participant's meeting shows nothing of it
