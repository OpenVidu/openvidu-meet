## ADDED Requirements

### Requirement: Media server of the OpenVidu release

Meet SHALL run with the OpenVidu media server of its own OpenVidu release, which restricts each participant's data to the topics Meet grants (see `permissions`). Another LiveKit server ignores those restrictions: system messages and waiting list notices then reach every participant of the meeting.

#### Scenario: OpenVidu deployment

- **GIVEN** an OpenVidu deployment of the release that ships this Meet version
- **WHEN** a participant without `waitingParticipantAdmin` is in a locked room's meeting and someone starts waiting
- **THEN** that participant receives no notice of the wait
