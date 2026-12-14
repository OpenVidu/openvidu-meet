## ADDED Requirements

### Requirement: One date per message

A message's `sendDate`, `editDate` and `deleteDate` SHALL each be the same value, in milliseconds since the epoch in UTC, on every surface unless `Message dates are bounded` changes it (embedded events, the chat panel, webhooks, the history): the date the sender's browser stamped when it sent that message, edit or deletion (`Message dates are bounded`), kept when it is delivered again to someone who joins. A system message's `sendDate` SHALL be the server's time when it sent it.

#### Scenario: The same date everywhere

- **GIVEN** a registered webhook subscribed to `chatMessageReceived`, a meeting of a room that saves its chat and two embedded participants `bob` and `carol`, all clocks right
- **WHEN** `alice` sends `hello`
- **THEN** the `chatMessageReceived` events of `bob`'s and `carol`'s hosts and the webhook carry the same `sendDate`
- **AND** a participant who joins later reads that same `sendDate` from the history

#### Scenario: Date of an edit

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated`, a meeting of a room that saves its chat and an embedded participant `bob`
- **WHEN** `alice` edits her message
- **THEN** `bob`'s host and the webhook receive `chatMessageUpdated` with the same `editDate`, not earlier than the message's `sendDate`

#### Scenario: Message delivered again to a participant who joins

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, whose server cannot store, where `alice` sent `hello` at 10:30
- **WHEN** `carol` joins at 10:40 as an embedded participant and receives `hello`
- **THEN** its `sendDate` is the one `alice`'s browser stamped at 10:30

#### Scenario: System message

- **GIVEN** a registered webhook subscribed to `chatMessageReceived`, a meeting of a room that saves its chat and an embedded participant `bob`
- **WHEN** the integrator sends a system message
- **THEN** the REST answer, the webhook and `bob`'s `chatMessageReceived` carry the same `sendDate`, the server's time when it sent it

#### Scenario: Two replicas

- **GIVEN** two Meet replicas whose clocks differ by a second, and a meeting that saves its chat with `alice`'s saving connection held by replica A and `bob`'s by replica B
- **WHEN** `alice` and `bob` each send a message
- **THEN** each webhook carries the `sendDate` its sender's browser stamped, and each event of the other's host the same value

### Requirement: Message dates are bounded

The server SHALL store a `sendDate` no earlier than the meeting's start, an `editDate` or `deleteDate` no earlier than the message's `sendDate`, and none later than its own time when it receives it; every browser SHALL bound the dates it shows and reports in the same way, by the meeting's start and its estimate of the server's time, leaving a date up to 5 seconds later than that estimate unchanged. The history SHALL keep the order the server stored the messages in, whatever their dates.

#### Scenario: Sender's clock ahead

- **GIVEN** a meeting of a room that saves its chat where `alice`'s clock is 10 minutes ahead
- **WHEN** she sends `hello`
- **THEN** the webhook's `sendDate` is the server's time when it stored `hello`, not 10 minutes later
- **AND** no participant sees `hello` dated in the future

#### Scenario: Sender's clock behind the meeting's start

- **GIVEN** a meeting of a room that saves its chat that started at 10:00, where `alice`'s clock reads one hour less
- **WHEN** she sends `hello` at 10:30
- **THEN** its `sendDate` is not earlier than 10:00 on any surface

#### Scenario: History order with a clock behind

- **GIVEN** a meeting of a room that saves its chat where `alice`'s clock is 5 minutes behind
- **WHEN** `bob` sends `first` and then `alice` sends `second`
- **THEN** a participant who joins sees `first` above `second`

## MODIFIED Requirements

### Requirement: Saving the room's chat

While a room has `config.chat.enabled` and `config.chat.persist` true and `config.e2ee.enabled` false, the server SHALL store every chat message of its meetings with its date (`One date per message`), under the settings the room had when each began. A message that is empty, only whitespace or over 500 characters SHALL be confirmed to its sender without being stored; one without the interface's message id SHALL be dropped. `config.chat.persist` SHALL be a boolean (`422` otherwise), `false` in earlier rooms.

#### Scenario: Message stored

- **GIVEN** a room with chat enabled, `config.chat.persist` true and end-to-end encryption disabled
- **WHEN** a participant sends `hello` in its meeting
- **THEN** the room's history holds `hello` with that participant as its sender

#### Scenario: Room that does not save

- **GIVEN** a room with `config.chat.persist` false
- **WHEN** a participant sends `hello` in its meeting
- **THEN** the participants in the meeting see `hello` and the room's history does not hold it

#### Scenario: Setting changed while a participant waits to join

- **GIVEN** a participant on the join screen of a room with `config.chat.persist` false and no meeting in progress
- **WHEN** the room's owner sets `config.chat.persist` true, and the participant then joins and sends `hello`
- **THEN** the room's history holds `hello`

#### Scenario: Oversized message

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a modified client sends a 501-character message
- **THEN** the room's history does not hold it

#### Scenario: Blank message

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a participant's client sends a message that is only a line break, and then `hello`
- **THEN** the room's history holds `hello` and not the blank message

#### Scenario: Non-boolean persist

- **WHEN** `roomCreate` is called with `config.chat.persist` set to the string `"true"`
- **THEN** the server answers `422` naming `chat.persist` and no room is created

#### Scenario: Chat switched off keeps its saving setting

- **GIVEN** a room with `config.chat.persist` true
- **WHEN** `roomUpdateConfig` is called with `config` `{ "chat": { "enabled": false } }`
- **THEN** its `chat.persist` stays `true`

#### Scenario: Room that existed before the upgrade

- **GIVEN** a room created by a previous version of Meet
- **WHEN** `roomGetConfig` is called for it after the upgrade
- **THEN** it returns `chat.persist` `false`, and its meetings store no chat message

### Requirement: Saving edits

In a meeting that saves its chat, the server SHALL store each edit a participant's client sends on its saving connection on a message of the participant it authenticated, replacing its text and recording its date (`One date per message`), and confirm it; the history SHALL serve the current text. A blank or oversized edit SHALL be confirmed unstored. Edits SHALL apply in order, count towards `Saving limit per sender`, and on a message not stored yet follow `Reaction to a message not stored yet`.

#### Scenario: Joining after an edit

- **GIVEN** a meeting of a room that saves its chat where `alice` edited `see you at 5` to `see you at 6`
- **WHEN** `carol` joins and opens the chat panel
- **THEN** she sees `see you at 6` marked "edited" and not `see you at 5`

#### Scenario: Client claims another sender's message

- **GIVEN** a meeting that saves its chat where `alice` sent `see you at 5`
- **WHEN** a modified client of `mallory` sends on its saving connection an edit of that message
- **THEN** the history still holds `see you at 5`, not edited, and no webhook is sent

#### Scenario: Edit of a system message

- **GIVEN** a meeting that saves its chat where the integrator sent a system message
- **WHEN** a modified client sends an edit of it on its saving connection
- **THEN** the history holds the system message unchanged and no webhook is sent

#### Scenario: Oversized edit

- **GIVEN** a meeting that saves its chat where `alice` sent `see you at 5`
- **WHEN** a modified client of hers sends an edit of 501 characters
- **THEN** the history still holds `see you at 5`

#### Scenario: Two edits in a row

- **GIVEN** a meeting that saves its chat whose server cannot store for a while, where `alice` edits `one` to `two` and then to `three`
- **WHEN** storage is back
- **THEN** the history holds `three`

#### Scenario: Edit of a message being saved

- **GIVEN** a meeting that saves its chat whose server cannot store, where `alice` sent `see you at 5` and edited it to `see you at 6`
- **WHEN** storage is back and she stays in the meeting
- **THEN** the history holds `see you at 6`, once

#### Scenario: Joining while an edit is being saved

- **GIVEN** a meeting that saves its chat with `chat.history` `current_meeting`, whose server cannot store, where `alice` edited a stored message and stays
- **WHEN** `carol` joins the meeting
- **THEN** `carol` sees the edited text

#### Scenario: Connection lost for a while

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `carol` sees `see you at 5`
- **WHEN** her connection drops, `alice` edits it to `see you at 6` meanwhile, and her connection comes back
- **THEN** `carol` sees `see you at 6` marked "edited", with no notice

#### Scenario: Edits spend the saving limit

- **GIVEN** a participant whose modified client asked the server to save 100 different messages at once
- **WHEN** it then asks, without waiting, to save an edit
- **THEN** the edit is neither stored nor confirmed until the client sends it again within the limit

#### Scenario: Two replicas, an edit and a reaction at once

- **GIVEN** two Meet replicas and a meeting that saves its chat, with `alice`'s saving connection held by replica A and `bob`'s by replica B
- **WHEN** `alice` edits her message while `bob` reacts to it with `thumbs_up`
- **THEN** the history holds the edited text with `thumbs_up` from `bob`

### Requirement: chatMessageReceived embedded event

The embedded element SHALL dispatch `chatMessageReceived`, with the message as payload, its sender under `participant` with their `participantIdentity`, `participantName` and `type`, to a participant holding `chatRead` for every new message of the meeting in any room with chat: others' messages as they arrive, their own when sent, and system messages. `sendDate` SHALL follow `One date per message`, in every room. Messages that are not new in the sense of `New-message notice` SHALL NOT be dispatched.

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
