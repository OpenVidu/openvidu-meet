## MODIFIED Requirements

### Requirement: Server enforcement of chatWrite

The server SHALL let a participant publish chat messages, and their reactions, edits and deletions, to the media server only when they hold both `chatRead` and `chatWrite` and the room's `config.chat.enabled` is `true`, so a client that bypasses the interface cannot send messages without them, nor write into a chat it cannot read; receiving is ruled by `Server enforcement of chatRead`. A promotion, a demotion or a permission change during the meeting SHALL keep this rule.

#### Scenario: Join token without chatWrite

- **GIVEN** an identified guest with `chatWrite` false
- **WHEN** they join the meeting
- **THEN** their media server grant does not allow publishing data, and a message they try to send directly is rejected by the media server

#### Scenario: Join token with chatWrite

- **GIVEN** an identified guest with `chatRead` and `chatWrite` true
- **WHEN** they join the meeting
- **THEN** their media server grant allows publishing data

#### Scenario: Join token with chatWrite but without chatRead

- **GIVEN** an identified guest with `chatWrite` true and `chatRead` false
- **WHEN** they join the meeting and a modified client sends a chat message
- **THEN** their media server grant does not allow publishing data and no participant receives the message

#### Scenario: Chat disabled in the room

- **GIVEN** a room with `config.chat.enabled` false
- **WHEN** a moderator holding `chatWrite` joins its meeting and a modified client sends a chat message
- **THEN** their media server grant does not allow publishing data and no participant receives the message

#### Scenario: Promotion in a room without chat

- **GIVEN** a room with `config.chat.enabled` false and a speaker in its meeting
- **WHEN** a moderator promotes the speaker
- **THEN** the promoted participant's media server grant still does not allow publishing data

## ADDED Requirements

### Requirement: Server enforcement of chatRead

In a room whose chat is enabled, the media server SHALL deliver chat messages, their reactions, edits and deletions, and system messages, among the participants who joined with a room member token, only to those holding `chatRead`, whatever recipients the sender names, and SHALL follow a change of `chatRead` during the meeting from the next message on. In an end-to-end encrypted room it cannot read what a participant sends, so `chatRead holds in encrypted meetings` rules it there.

#### Scenario: Modified client writes to a participant without chatRead

- **GIVEN** a room with chat enabled, a moderator holding `chatRead` and `chatWrite`, and a speaker without `chatRead`
- **WHEN** a modified client of the moderator sends a chat message addressed to the speaker
- **THEN** the media server does not deliver it to the speaker

#### Scenario: Reading granted during the meeting

- **GIVEN** a room with chat enabled and a speaker in its meeting without `chatRead`
- **WHEN** a manager grants the speaker `chatRead` and a moderator then sends a message
- **THEN** the speaker receives that message without rejoining

#### Scenario: System message to a meeting with readers and non-readers

- **GIVEN** a meeting with a moderator holding `chatRead` and a speaker without it
- **WHEN** the integrator calls `chatSendMessage`
- **THEN** the media server delivers the system message to the moderator only
