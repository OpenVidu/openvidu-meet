## MODIFIED Requirements

### Requirement: Unconfirmed messages are sent again

A sent message SHALL reach the others without waiting to be stored, and a failed store SHALL be shown to no one. The server SHALL confirm each stored message to its sender, whose client SHALL send again, in order, each message unconfirmed after 5 seconds, until it is confirmed or the sender leaves, reloads the page or loses `chatWrite` or `chatRead`. A sender who leaves with the leave button or `meetingLeave`, or ends the meeting for everyone with the End option or `meetingEnd`, SHALL do so once their messages are confirmed, or after 5 seconds at most; a message whose files are still uploading is not waited for and MAY be lost. A message sent again SHALL be stored and shown once; one still unconfirmed then SHALL be missing from the history.

#### Scenario: Message delivered while storage is down

- **GIVEN** a meeting of a room that saves its chat whose server cannot store messages
- **WHEN** a participant sends `hello`
- **THEN** the other participants see `hello` at once, and the sender sees no error

#### Scenario: Storage down for a while

- **GIVEN** a meeting of a room that saves its chat whose server cannot store messages for a minute
- **WHEN** a participant sends `still here` during that minute and stays in the meeting
- **THEN** the other participants see `still here` at once, and once
- **AND** a participant who joins after storage is back sees `still here` in the history, once

#### Scenario: Leaving right after the first message

- **GIVEN** a meeting of a room that saves its chat, where a participant has sent nothing yet
- **WHEN** an embedded host calls `chatSendMessage` with `bye` and then `meetingLeave` at once
- **THEN** a participant who joins later sees `bye` in the history

#### Scenario: Ending the meeting right after a message

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a moderator sends `that is all` and at once ends the meeting for everyone
- **THEN** the room's history holds `that is all`

#### Scenario: Sender leaves before the confirmation

- **GIVEN** a meeting of a room that saves its chat whose server cannot store messages
- **WHEN** a participant sends `bye` and leaves the meeting with the leave button before storage is back
- **THEN** they leave within 5 seconds, the participants in the meeting saw `bye`, and a participant who joins later does not see it
