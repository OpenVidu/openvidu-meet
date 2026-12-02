## ADDED Requirements

### Requirement: The meeting shows once connected

After the participant presses join, the meeting SHALL show, with the participants already in it, as soon as the participant is connected to it (joining requires `meetingJoin`, see "Server checks when joining"), and SHALL send their camera and microphone to the others afterwards. Until their camera is sent, the participant's own tile SHALL show their camera as it is. A device that cannot be sent is handled in the meeting (see `meeting-media`).

#### Scenario: Others are visible before one's own media is sent

- **GIVEN** a meeting with two participants publishing their cameras
- **WHEN** a third participant presses join with their camera and microphone on
- **THEN** the meeting shows the two participants as soon as the third one is connected
- **AND** the third participant's camera and microphone reach the others after that

#### Scenario: Own camera while it is being sent

- **GIVEN** a participant pressing join with their camera on
- **WHEN** the meeting shows before their camera is sent
- **THEN** their own tile shows their camera, not their avatar

#### Scenario: Sending a device fails

- **GIVEN** a participant pressing join with the camera on
- **WHEN** they are connected and sending the camera fails
- **THEN** the meeting stays shown and no "could not connect" dialog appears

## MODIFIED Requirements

### Requirement: meetingJoined event

In the iframe and the embedded element, the meeting SHALL emit `meetingJoined` with the room id and the local participant's identity exactly once each time the local participant connects to a meeting, and the deprecated `joined` alongside it until 3.12.0 (see `embedded-api`). The event SHALL arrive when the meeting shows, before the participant's camera and microphone are sent. A direct link emits no events.

#### Scenario: Joining emits one event

- **GIVEN** an embedded element on the device setup screen
- **WHEN** the participant presses join
- **THEN** the host receives one `meetingJoined` carrying `roomId` and `participantIdentity`, and one `joined` with the same payload

#### Scenario: Joining again

- **GIVEN** a participant who joined, left and entered again with the same element
- **WHEN** they join the second time
- **THEN** the host receives a second `meetingJoined`

#### Scenario: Before the media is sent

- **GIVEN** an embedded element on the device setup screen with the camera on
- **WHEN** the participant presses join
- **THEN** the host receives `meetingJoined` once the meeting shows, before the camera reaches the other participants
