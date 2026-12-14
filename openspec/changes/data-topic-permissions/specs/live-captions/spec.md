## ADDED Requirements

### Requirement: Only participants with captions on receive the transcription

The media server SHALL deliver the live transcription only to participants counted as using the room's captions assistant: from the moment `aiCreateAssistant` answers to their call until the moment `aiCancelAssistant` answers to theirs or they leave. A change of their permissions SHALL NOT change it. A new session SHALL start with captions off, and after a full reconnection the meeting SHALL ask for the assistant again while captions are on.

#### Scenario: Captions off

- **GIVEN** participants A and B in a meeting, A with captions on and B with them off
- **WHEN** B speaks
- **THEN** the media server delivers the transcription to A and not to B

#### Scenario: Turning captions on

- **GIVEN** a participant with captions off while another participant uses them
- **WHEN** they call `aiCreateAssistant` and it answers `201`
- **THEN** the media server delivers them the transcription from then on

#### Scenario: Turning captions off

- **GIVEN** a participant with captions on while another participant uses them
- **WHEN** they call `aiCancelAssistant` and it answers `200`
- **THEN** the media server stops delivering them the transcription, while the other participant keeps receiving it

#### Scenario: Permission change while captions are on

- **GIVEN** a member in the meeting with captions on
- **WHEN** a manager denies the member `chatWrite`
- **THEN** the member keeps receiving the transcription

#### Scenario: Captions turned on during a promotion

- **GIVEN** two Meet replicas and a speaker in the meeting with captions off
- **WHEN** replica A promotes the speaker while replica B handles the speaker's own `aiCreateAssistant`
- **THEN** the speaker ends up with the moderator's permissions and receiving the transcription

#### Scenario: Reconnection with captions on

- **GIVEN** a participant with captions on while another participant uses them
- **WHEN** their connection to the media server is lost and fully restored
- **THEN** the media server delivers them the transcription again without them turning captions on

#### Scenario: Reload with captions on

- **GIVEN** a participant with captions on while another participant uses them
- **WHEN** they reload the page and rejoin
- **THEN** their meeting shows captions off and the media server delivers them no transcription

#### Scenario: Captions turned on while the participant is being updated

- **GIVEN** a participant whose metadata another change keeps locked beyond the retry window
- **WHEN** they call `aiCreateAssistant`
- **THEN** the REST API answers `409`, they are not counted as using captions and no assistant is left running without users

#### Scenario: Caller not in the meeting

- **GIVEN** a room member token whose participant is not in the meeting
- **WHEN** its holder calls `aiCreateAssistant` and then `aiCancelAssistant`
- **THEN** the REST API answers `201` and then `200`
