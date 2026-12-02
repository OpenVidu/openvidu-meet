## ADDED Requirements

### Requirement: A device that cannot be sent when entering

When sending the camera or the microphone the participant may publish (`mediaPublishVideo`, `mediaPublishAudio`) fails as they enter the meeting, they SHALL stay in the meeting, that device SHALL show off and a notice shown for 10 seconds SHALL say it could not be sent. The other device SHALL still be sent, and the participant SHALL be able to turn the device on again. Leaving the meeting while the devices are being sent SHALL show no notice.

#### Scenario: The camera cannot be sent

- **GIVEN** a participant pressing join with their camera and microphone on
- **WHEN** the meeting shows and sending the camera fails
- **THEN** the participant stays in the meeting with the camera off and the microphone sent
- **AND** a notice says the camera could not be sent

#### Scenario: Neither device can be sent

- **GIVEN** a participant pressing join with their camera and microphone on
- **WHEN** the meeting shows and sending both fails
- **THEN** the participant stays in the meeting with both devices off
- **AND** one notice says the camera and the microphone could not be sent

#### Scenario: Turning it on again

- **GIVEN** a participant whose camera could not be sent when entering
- **WHEN** they turn the camera on
- **THEN** the camera is sent to the others

#### Scenario: Host told of a device that could not be sent

- **GIVEN** an embedded participant pressing join with the camera on
- **WHEN** sending the camera fails
- **THEN** the host receives `mediaVideoStatusChanged` with `active` `false` and `origin` `system`

## MODIFIED Requirements

### Requirement: Origin of media status events

A media status event SHALL carry `origin` `participant` when the local participant changed the device, from the meeting interface or through their host's command, `moderator` when a moderator turned it off (see `meeting-moderation`), and `system` when Meet turned it off because it could not be sent (see "A device that cannot be sent when entering"). Only the muted participant's host SHALL receive the event.

#### Scenario: Muted by a moderator

- **GIVEN** an embedded participant with the microphone on
- **WHEN** a moderator turns their microphone off
- **THEN** their host receives `mediaAudioStatusChanged` with `active` `false` and `origin` `moderator`
- **AND** the moderator's host receives no media status event

#### Scenario: Muted from the meeting interface

- **GIVEN** an embedded participant with the microphone on
- **WHEN** they mute it from the toolbar
- **THEN** their host receives `mediaAudioStatusChanged` with `origin` `participant`

#### Scenario: Microphone that could not be sent

- **GIVEN** an embedded participant pressing join with the microphone on
- **WHEN** sending the microphone fails
- **THEN** their host receives `mediaAudioStatusChanged` with `active` `false` and `origin` `system`
