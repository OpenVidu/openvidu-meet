## ADDED Requirements

### Requirement: Notice of a finished recording

When a recording ends `complete` while its meeting runs, the server SHALL send to the chat with everyone once a system message `Recording finished: <link>`, the link to the recording view page `/recording/{recordingId}` without a secret (see `deployment`). It SHALL reach and be stored as any system message. A room with the chat disabled, a meeting already ended or any other final status SHALL get none; a failure leaves the end reported.

#### Scenario: Recording finished during the meeting

- **GIVEN** a meeting with a participant holding `chatRead` and a recording in progress
- **WHEN** the recording is stopped and ends `complete`
- **THEN** the participant sees the system message `Recording finished:` followed by the link to the recording view page of that recording in the chat with everyone

#### Scenario: Opening the link

- **GIVEN** a participant who joined with an access link and sees the notice of a finished recording
- **WHEN** they select its link
- **THEN** the recording view page of that recording opens in a new browser tab with the participant's access to the room, and answers as `Recording view page` of `recordings` specifies for that access

#### Scenario: Stored in a room that saves its chat

- **GIVEN** a room that saves its chat
- **WHEN** a recording of its meeting ends `complete`
- **THEN** the message is stored before it is delivered and one `chatMessageReceived` webhook carries it, with `participant.type` `system`

#### Scenario: End seen by the scheduled clean-up

- **GIVEN** a meeting whose recording ended `complete` without its end reaching Meet
- **WHEN** the scheduled clean-up finds the recording ended while the meeting still runs
- **THEN** the chat with everyone gets the message once

#### Scenario: Recording finished after the meeting

- **GIVEN** a meeting that ends while recording
- **WHEN** the recording ends `complete` after the meeting has ended, also when a newer meeting of the room runs
- **THEN** no message is sent or stored

#### Scenario: Recording that did not complete

- **WHEN** a recording ends `failed`, `aborted` or `limit_reached`
- **THEN** the chat gets no message about it

#### Scenario: Chat disabled

- **GIVEN** a room with the chat disabled
- **WHEN** a recording of its meeting ends `complete`
- **THEN** no message is sent or stored

#### Scenario: Notice that cannot be stored

- **GIVEN** a room that saves its chat whose storage is unavailable
- **WHEN** a recording ends `complete`
- **THEN** `recordingEnded` is sent and the chat gets no message

#### Scenario: Several replicas

- **GIVEN** a deployment with several Meet replicas that receive the end of the same recording
- **WHEN** the recording ends `complete`
- **THEN** the chat gets the message once
