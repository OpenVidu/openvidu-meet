## MODIFIED Requirements

### Requirement: Leaving the meeting

Every participant SHALL be able to leave the meeting from the toolbar; a participant holding `meetingEnd` SHALL get a choice between leaving and ending the meeting for everyone (ending is defined in `meetings`). The embedded command `meetingLeave`, and its deprecated alias `leaveRoom` until 3.12.0, SHALL leave like the toolbar and need no permission. Before the participant has joined it SHALL do nothing, except stop the wait while they wait (see `locked-room`). Leaving SHALL first wait for the participant's chat messages still being saved, 5 seconds at most (see `meeting-chat`).

#### Scenario: Participant without meetingEnd

- **GIVEN** a speaker without `meetingEnd` in a meeting
- **WHEN** they press the leave button
- **THEN** they leave the meeting once their chat messages still being saved are confirmed, or after 5 seconds at most, and the end screen is shown

#### Scenario: Participant with meetingEnd

- **GIVEN** a moderator holding `meetingEnd`
- **WHEN** they press the leave button
- **THEN** a menu offers to leave or to end the meeting for everyone

#### Scenario: Leave command before joining

- **GIVEN** an embedded element on the device setup screen
- **WHEN** the host calls `meetingLeave()`
- **THEN** nothing happens and the device setup screen stays

#### Scenario: Leave command while waiting

- **GIVEN** an embedded element whose participant waits to be admitted
- **WHEN** the host calls `meetingLeave()`
- **THEN** the participant stops waiting
