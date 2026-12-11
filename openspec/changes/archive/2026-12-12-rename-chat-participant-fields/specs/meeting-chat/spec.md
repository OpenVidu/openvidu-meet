## MODIFIED Requirements

### Requirement: chatMessageReceived webhook

The server SHALL send the `chatMessageReceived` webhook at most once for every message it stores, participants' and system ones, carrying the message (see the OpenAPI), its sender under `participant` with their `participantIdentity`, `participantName` and `type`, once it is stored. A message a browser sends again SHALL NOT send it twice. Messages that are not stored (a room that does not save its chat, an encrypted meeting) SHALL send no webhook.

#### Scenario: Participant's message saved

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** a participant sends `hello`
- **THEN** one `chatMessageReceived` webhook is delivered whose `data` is the message, with its `roomId`, `meetingId`, `messageId`, `text` and the sender under `participant`
- **AND** `data.participant.participantIdentity` and `data.participant.participantName` are the sender's identity and display name

#### Scenario: System message saved

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** the integrator sends a system message
- **THEN** one `chatMessageReceived` webhook is delivered whose `data.participant.type` is `system`, without `participantIdentity` or `participantName`

#### Scenario: Message sent again

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a sender's browser sends the same message again because its confirmation did not arrive
- **THEN** exactly one `chatMessageReceived` webhook is delivered for it

#### Scenario: Room that does not save

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room with `config.chat.persist` false
- **WHEN** a participant sends a message and the integrator sends a system message
- **THEN** no `chatMessageReceived` webhook is delivered

### Requirement: chatMessageReceived embedded event

The embedded element SHALL dispatch `chatMessageReceived`, with the message as payload, its sender under `participant` with their `participantIdentity`, `participantName` and `type`, to a participant holding `chatRead` for every new message of the meeting in any room with chat: others' messages as they arrive, their own when sent, and system messages. `sendDate` SHALL be the time their browser received or sent it, in every room. Messages that are not new in the sense of `New-message notice` SHALL NOT be dispatched.

#### Scenario: Message from another participant

- **GIVEN** two embedded participants holding `chatRead` in a meeting
- **WHEN** one of them sends `hello`
- **THEN** both hosts receive `chatMessageReceived` with `text` `hello` and the sender under `participant`
- **AND** its `participant.participantIdentity` and `participant.participantName` are the sender's identity and display name

#### Scenario: System message

- **GIVEN** an embedded participant holding `chatRead` in a meeting
- **WHEN** the integrator sends a system message
- **THEN** the host receives `chatMessageReceived` whose `participant.type` is `system`

#### Scenario: Encrypted meeting

- **GIVEN** two embedded participants with the same key in an encrypted meeting
- **WHEN** one of them sends a message
- **THEN** both hosts receive `chatMessageReceived` with the message's text

#### Scenario: Without chatRead

- **GIVEN** an embedded participant without `chatRead`
- **WHEN** another participant sends a message
- **THEN** the host receives no `chatMessageReceived`

#### Scenario: History is not replayed

- **GIVEN** a meeting of a room that saves its chat where messages were sent
- **WHEN** an embedded participant joins and the panel loads them
- **THEN** the host receives no `chatMessageReceived` for them

### Requirement: chatMessageReactionsChanged webhook and embedded event

Each change of a message's reactions SHALL dispatch the embedded event `chatMessageReactionsChanged` to each embedded participant holding `chatRead` who sees it, in any room with chat, their own changes included. In a room that saves its chat, each change the server stores SHALL send the webhook of the same name at most once. Both SHALL carry the message's `roomId`, `meetingId` and `messageId` and its whole `reactions` after the change, each reacting participant named by `participantIdentity` and `participantName` (see the typings and the OpenAPI).

#### Scenario: Event for a reaction

- **GIVEN** two embedded participants holding `chatRead` in a meeting, `alice` and `bob`, where `alice` sent `ready?`
- **WHEN** `bob` reacts to it with `thumbs_up`
- **THEN** both hosts receive `chatMessageReactionsChanged` naming `ready?`'s `messageId`, with `thumbs_up` from `bob`
- **AND** `bob` is listed under `thumbs_up` by his `participantIdentity` and `participantName`

#### Scenario: Event in a room that does not save

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room with `config.chat.persist` false
- **WHEN** another participant removes their reaction from a message
- **THEN** the host receives `chatMessageReactionsChanged` with the reactions left

#### Scenario: Webhook for a stored change

- **GIVEN** a registered webhook subscribed to `chatMessageReactionsChanged` and a meeting of a room that saves its chat
- **WHEN** a participant reacts to a message with `red_heart`
- **THEN** one `chatMessageReactionsChanged` webhook is delivered whose `data` names the room, the meeting and the message, with `red_heart` from that participant

#### Scenario: Change sent again

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a participant's browser sends the same reaction again because its confirmation did not arrive
- **THEN** exactly one `chatMessageReactionsChanged` webhook is delivered for it

#### Scenario: Room that does not save

- **GIVEN** a registered webhook subscribed to `chatMessageReactionsChanged` and a meeting of a room with `config.chat.persist` false
- **WHEN** a participant reacts to a message
- **THEN** no webhook is delivered

#### Scenario: Message with reactions in the history

- **GIVEN** a room that saves its chat where a message has `thumbs_up` from `bob`
- **WHEN** an embedded participant joins and the panel loads it
- **THEN** the host receives no `chatMessageReactionsChanged` and no `chatMessageReceived` for it
