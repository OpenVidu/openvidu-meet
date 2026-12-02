## ADDED Requirements

### Requirement: System messages through the REST API

`POST /api/v1/meetings/{roomId}/chat/messages` (`chatSendMessage`) SHALL send the trimmed `text` to the room's meeting as a new system message (`participant.type` `system`) and answer 201 with it. With only the API key accepted (401 otherwise), it SHALL answer 404 without the room or a meeting, 409 with chat disabled, 422 for a blank `text` or one over 500 characters, 503 with the media server unreachable and 500 when a saving room cannot store it, delivering nothing.

#### Scenario: System message in a meeting

- **GIVEN** a meeting with two participants holding `chatRead` and one without it
- **WHEN** the integrator calls `chatSendMessage` with the API key and `text` `The session ends in 5 minutes`
- **THEN** the request answers 201 with the message, whose `participant.type` is `system`
- **AND** the two participants holding `chatRead` receive it and the third does not

#### Scenario: Stored in a room that saves its chat

- **GIVEN** a meeting of a room that saves its chat, with `chat.history` `current_meeting`
- **WHEN** the integrator sends a system message and a participant joins afterwards
- **THEN** the participant who joins finds the system message in the chat panel

#### Scenario: Not stored in a room that does not save

- **GIVEN** a meeting of a room with `config.chat.persist` false
- **WHEN** the integrator sends a system message and a participant joins afterwards
- **THEN** the participants in the meeting receive it and the participant who joins does not see it

#### Scenario: Encrypted meeting

- **GIVEN** a meeting of a room with end-to-end encryption enabled
- **WHEN** the integrator sends a system message
- **THEN** the participants holding `chatRead` receive it and nothing is stored

#### Scenario: No meeting running

- **GIVEN** an existing room without a meeting running
- **WHEN** the integrator calls `chatSendMessage` for it
- **THEN** the request answers 404 and nothing is kept for a later meeting

#### Scenario: Chat disabled

- **GIVEN** a meeting of a room whose chat is disabled
- **WHEN** the integrator calls `chatSendMessage` for it
- **THEN** the request answers 409 and nobody receives anything

#### Scenario: Invalid text

- **WHEN** the integrator calls `chatSendMessage` with a blank `text`, or one of 501 characters
- **THEN** the request answers 422 and nobody receives anything

#### Scenario: Without the API key

- **WHEN** a client calls `chatSendMessage` with a room member token holding `chatWrite`, or without any credential
- **THEN** the request answers 401

#### Scenario: Storage unavailable

- **GIVEN** a meeting of a room that saves its chat whose storage is unavailable
- **WHEN** the integrator calls `chatSendMessage`
- **THEN** the request answers 500 and nobody receives the message

#### Scenario: Media server unreachable

- **GIVEN** a room whose media server refuses the connection
- **WHEN** the integrator calls `chatSendMessage` for it
- **THEN** the request answers 503

#### Scenario: Each call is a new message

- **WHEN** the integrator calls `chatSendMessage` twice with the same `text`
- **THEN** participants receive two messages with different `messageId`

#### Scenario: Two replicas

- **GIVEN** two Meet replicas sharing MongoDB and Redis, a meeting of a room that saves its chat, and its saving held by the first replica
- **WHEN** the integrator's request reaches the second replica
- **THEN** the message is stored once and every participant holding `chatRead` receives it once

### Requirement: Who receives a system message and how it shows

A system message SHALL reach live every participant holding `chatRead`, in any room, and nobody else, and SHALL be stored, before it is delivered, only when the room saves its chat. The chat panel SHALL show it as a centred line with its text, its links and its time, without a sender name or label, also when it comes from the history. For `New messages while reading earlier ones` it SHALL count as a message from another participant.

#### Scenario: System message received

- **GIVEN** a participant with the chat panel open
- **WHEN** the integrator sends the system message `Recording will start shortly`
- **THEN** the panel shows it as a centred notice with its time and no sender name

#### Scenario: Nobody holds chatRead

- **GIVEN** a meeting whose participants all lack `chatRead`
- **WHEN** the integrator calls `chatSendMessage`
- **THEN** the request answers 201 and no participant receives the message

#### Scenario: Scrolled up when a system message arrives

- **GIVEN** a participant with the chat panel open, scrolled up to an earlier message
- **WHEN** the integrator sends a system message
- **THEN** the list stays where the participant scrolled and a button reads "1 new message"

#### Scenario: System message from the history

- **GIVEN** a meeting of a room that saves its chat where a system message was sent
- **WHEN** a participant reloads the page and opens the chat panel
- **THEN** the system message is shown as the same centred notice, in its place among the other messages

### Requirement: System messages raise a notification with a preview

While the chat panel is closed, a system message SHALL raise, in the bottom-right corner of the meeting, a notification titled "Notice" that previews its text, cut with an ellipsis after two lines, with an action that opens the chat; it SHALL play the sound and add to the unread count as a participant's message does (`New-message notice`). A newer message SHALL replace the notification on screen. System messages that are not new messages in the sense of `New-message notice` SHALL raise none.

#### Scenario: Panel closed

- **GIVEN** a participant with the chat panel closed
- **WHEN** the integrator sends the system message `The session ends in 5 minutes`
- **THEN** a notification titled "Notice" shows `The session ends in 5 minutes` in the bottom-right corner of the meeting
- **AND** the chat button's unread count goes up by one
- **AND** using the notification opens the chat panel showing the message

#### Scenario: Long text

- **GIVEN** a participant with the chat panel closed
- **WHEN** the integrator sends a system message of 500 characters
- **THEN** the notification shows its first two lines ending in an ellipsis

#### Scenario: Panel open

- **GIVEN** a participant with the chat panel open
- **WHEN** the integrator sends a system message
- **THEN** no notification is raised and the message shows in the panel

#### Scenario: Loaded from the history

- **GIVEN** a meeting of a room that saves its chat where a system message was sent
- **WHEN** a participant joins with the chat panel closed
- **THEN** no notification is raised for it

### Requirement: chatMessageReceived webhook

The server SHALL send the `chatMessageReceived` webhook at most once for every message it stores, participants' and system ones, carrying the message (see the OpenAPI), once it is stored. A message a browser sends again SHALL NOT send it twice. Messages that are not stored (a room that does not save its chat, an encrypted meeting) SHALL send no webhook.

#### Scenario: Participant's message saved

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** a participant sends `hello`
- **THEN** one `chatMessageReceived` webhook is delivered whose `data` is the message, with its `roomId`, `meetingId`, `messageId`, `text` and the sender under `participant`

#### Scenario: System message saved

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** the integrator sends a system message
- **THEN** one `chatMessageReceived` webhook is delivered whose `data.participant.type` is `system`

#### Scenario: Message sent again

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a sender's browser sends the same message again because its confirmation did not arrive
- **THEN** exactly one `chatMessageReceived` webhook is delivered for it

#### Scenario: Room that does not save

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room with `config.chat.persist` false
- **WHEN** a participant sends a message and the integrator sends a system message
- **THEN** no `chatMessageReceived` webhook is delivered

### Requirement: chatMessageReceived embedded event

The embedded element SHALL dispatch `chatMessageReceived`, with the message as payload, to a participant holding `chatRead` for every new message of the meeting in any room with chat: others' messages as they arrive, their own when sent, and system messages. `sendDate` SHALL be the time their browser received or sent it, in every room. Messages that are not new in the sense of `New-message notice` SHALL NOT be dispatched.

#### Scenario: Message from another participant

- **GIVEN** two embedded participants holding `chatRead` in a meeting
- **WHEN** one of them sends `hello`
- **THEN** both hosts receive `chatMessageReceived` with `text` `hello` and the sender under `participant`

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

### Requirement: chatSendMessage command

The embedded command `chatSendMessage(message)` SHALL send `message.text` to the meeting's chat as the local participant, exactly as if they typed it, gated by `chatWrite` (execution rules in `embedded-api`). A blank text or one longer than 500 characters SHALL be rejected with a console warning, and so SHALL the command in a room whose chat is disabled or for a participant without `chatRead`.

#### Scenario: Host sends a message

- **GIVEN** an embedded participant holding `chatWrite` who has joined the meeting
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** every participant holding `chatRead` sees `hello` from that participant
- **AND** the host receives `chatMessageReceived` for it

#### Scenario: Command without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** the command is rejected and nobody receives a message

#### Scenario: Text too long

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with a text of 501 characters
- **THEN** the command is rejected with a console warning and nobody receives a message

## MODIFIED Requirements

### Requirement: Messages last only the meeting

In a room that does not save its chat (`config.chat.persist` false, chat disabled or end-to-end encryption enabled), chat messages SHALL exist only among the participants of the meeting: a participant who joins later SHALL NOT see earlier messages, and the next meeting a participant enters SHALL start with an empty chat. What the chat panel says about it is defined in `The chat panel says whether messages are saved`. Whatever the room, chat messages SHALL be exposed to integrators only through `chatMessageReceived` (`chatMessageReceived webhook`, `chatMessageReceived embedded event`), and no public REST operation SHALL read them.

#### Scenario: Late joiner

- **GIVEN** a meeting of a room that does not save its chat where messages were exchanged
- **WHEN** a new participant joins and opens the chat panel
- **THEN** the panel shows no earlier messages

#### Scenario: Next meeting in the same tab

- **GIVEN** a participant who exchanged messages in a meeting of a room that does not save its chat and left it
- **WHEN** they enter a meeting again in the same tab or embedded element
- **THEN** the chat panel is empty and the chat button shows no unread count

#### Scenario: Another room in the same tab

- **GIVEN** a participant who exchanged messages in a meeting of room `A`, which saves its chat, and left it
- **WHEN** they enter a meeting of room `B` in the same tab or embedded element
- **THEN** the chat panel shows none of room `A`'s messages and the chat button shows no unread count

### Requirement: Chat in encrypted meetings

In a room with end-to-end encryption enabled, participants' chat messages SHALL be encrypted with the meeting's encryption key, the server SHALL store none of them, and the panel SHALL say "End-to-end encrypted. Only people in this meeting can read these messages. They are not saved when it ends". A participant whose key differs SHALL NOT receive the others' messages nor they theirs. System messages come from the server unencrypted and reach every participant holding `chatRead`, whatever their key (`Who receives a system message and how it shows`). Encryption itself is defined in `meeting-media`.

When a participant with a different key joins, the chat panel of each participant SHALL add, after the messages shown, a chat notice, once per participant during the meeting and with its time, reading "Someone joined with a different encryption key. You won't receive their messages and they won't see yours", naming no one. A participant who joins while someone has a different key SHALL get one such notice. The notice SHALL raise no new-message notice, sound or unread count.

#### Scenario: Same key

- **GIVEN** two participants of an encrypted room joined with the same key
- **WHEN** one sends a message
- **THEN** the other sees it in clear

#### Scenario: Different key

- **GIVEN** two participants with one key, `alice` and `bob`, who exchanged `hello`
- **WHEN** a third participant joins with another key and `alice` sends `hi`
- **THEN** `bob`'s chat panel shows `hello`, then the different-key notice, then `hi`
- **AND** the notice shows no name of the third participant
- **AND** the third participant's chat panel shows neither `hello` nor `hi`

#### Scenario: Two participants with a different key

- **GIVEN** an encrypted meeting with `alice` and `bob` joined with one key
- **WHEN** two participants join one after the other with another key
- **THEN** `alice`'s chat panel shows two different-key notices, one at each join

#### Scenario: Joining where someone has a different key

- **GIVEN** an encrypted meeting where two participants use one key and a third another
- **WHEN** a fourth participant joins with the first key and opens the chat panel
- **THEN** the panel shows one different-key notice

#### Scenario: Late joiner in an encrypted room

- **GIVEN** an encrypted room whose participants exchanged messages
- **WHEN** a new participant joins with the same key and opens the chat panel
- **THEN** the panel shows no earlier messages and the end-to-end encryption notice
