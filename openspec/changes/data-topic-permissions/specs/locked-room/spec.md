## ADDED Requirements

### Requirement: Waiting notices reach only holders of waitingParticipantAdmin

The media server SHALL deliver the server's notices that the waiting list or a wait changed only, among the participants in the meeting who joined with a room member token, to those holding `waitingParticipantAdmin`, and SHALL follow a change of that permission during the meeting from the next notice on. The server SHALL send each notice once to the meeting, without listing its recipients.

#### Scenario: Speaker without waitingParticipantAdmin

- **GIVEN** a locked room's meeting with a moderator holding `waitingParticipantAdmin` and a speaker without it
- **WHEN** a participant starts waiting and a modified client of the speaker listens to every data message
- **THEN** the media server delivers the notices of that wait to the moderator and none to the speaker

#### Scenario: Permission granted during the meeting

- **GIVEN** a locked room's meeting with a speaker without `waitingParticipantAdmin`
- **WHEN** a manager gives the speaker's member a role that grants it and then a participant starts waiting
- **THEN** the speaker's meeting receives the notice and lists the participant

#### Scenario: Several admitters

- **GIVEN** two Meet replicas and a locked room's meeting with three participants holding `waitingParticipantAdmin`
- **WHEN** replica A admits a participant while replica B handles a new participant who starts waiting
- **THEN** each of the three receives the notices of both changes, each once
