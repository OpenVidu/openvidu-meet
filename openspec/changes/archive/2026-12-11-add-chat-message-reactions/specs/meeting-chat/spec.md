## ADDED Requirements

### Requirement: Actions on a message

Each message of the chat panel SHALL offer its actions in a bar shown while the pointer is over it, with a button that opens a menu. A long press on a touch screen SHALL open the same bar and menu, and a message with the keyboard focus SHALL offer a button that opens the menu. The menu SHALL offer Copy on every message, which copies its text, and the meeting's notices SHALL offer none; the bar SHALL offer the reactions only to a participant holding `chatWrite`, and never on a system message.

#### Scenario: Pointer over another participant's message

- **GIVEN** a participant holding `chatRead` and `chatWrite` with the chat panel open
- **WHEN** they move the pointer over a message of another participant
- **THEN** the message shows its action bar with the reactions and the button that opens the menu
- **AND** the menu offers Copy

#### Scenario: Copying a message

- **GIVEN** a participant with the chat panel open showing `see you at 5`
- **WHEN** they choose Copy in that message's menu
- **THEN** the clipboard holds `see you at 5`

#### Scenario: Read-only participant

- **GIVEN** a participant holding `chatRead` but not `chatWrite`
- **WHEN** they open the actions of a message
- **THEN** only Copy is offered

#### Scenario: System message

- **GIVEN** a participant holding `chatWrite` whose chat shows a system message
- **WHEN** they open its actions
- **THEN** only Copy is offered

#### Scenario: Notice of a different key

- **GIVEN** an encrypted meeting whose chat panel shows the different-key notice
- **WHEN** a participant moves the pointer over it or long-presses it
- **THEN** no action bar is shown

#### Scenario: Touch screen

- **GIVEN** a participant holding `chatWrite` on a touch screen with the chat panel open
- **WHEN** they long-press a message
- **THEN** the message shows its action bar and the button that opens the menu

#### Scenario: Keyboard

- **GIVEN** a participant holding `chatWrite` with the chat panel open
- **WHEN** they move the keyboard focus to a message and use the button it offers
- **THEN** the message's menu opens and its actions can be chosen with the keyboard

### Requirement: Reacting to a message

A participant holding `chatRead` and `chatWrite` SHALL react to any message but system ones with one of the meeting's eight reactions (`reactions`), at most once per reaction, in any room with chat, whatever `config.reactions.enabled` and `participantSendReaction`. Participants holding `chatRead` SHALL see under the message each reaction it has with its count. Using one's own reaction there removes it; using another's adds one's own. A reaction SHALL raise no notice, sound or unread count.

#### Scenario: Reacting

- **GIVEN** `alice` and `bob` holding `chatRead` and `chatWrite` in a meeting where `alice` sent `ready?`
- **WHEN** `bob` reacts to `ready?` with `thumbs_up`
- **THEN** both see `thumbs_up` with the count 1 under `ready?`

#### Scenario: Joining someone else's reaction

- **GIVEN** a message with `thumbs_up` 1 from `bob`
- **WHEN** `carol` uses that `thumbs_up` under the message
- **THEN** every participant holding `chatRead` sees `thumbs_up` 2 under it

#### Scenario: Removing one's own reaction

- **GIVEN** a message with `thumbs_up` 2, one of them `bob`'s
- **WHEN** `bob` uses that `thumbs_up` under the message
- **THEN** every participant holding `chatRead` sees `thumbs_up` 1 under it

#### Scenario: One of each kind per person

- **GIVEN** `bob` who reacted to a message with `thumbs_up`
- **WHEN** he reacts to it with `red_heart`
- **THEN** the message shows `thumbs_up` 1 and `red_heart` 1, and `bob` cannot add a second `thumbs_up`

#### Scenario: Room that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` false
- **WHEN** a participant reacts to a message
- **THEN** the other participants holding `chatRead` see the reaction

#### Scenario: Room without meeting reactions

- **GIVEN** a room with `config.reactions.enabled` false and a participant holding `chatWrite` without `participantSendReaction`
- **WHEN** they react to a message with `thumbs_up`
- **THEN** every participant holding `chatRead` sees it under the message

#### Scenario: Encrypted meeting

- **GIVEN** an encrypted meeting with `alice` and `bob` on one key and `carol` on another
- **WHEN** `bob` reacts to a message of `alice`
- **THEN** `alice` sees the reaction and `carol` receives nothing

#### Scenario: Without chatWrite

- **GIVEN** a participant holding `chatRead` but not `chatWrite`
- **WHEN** a modified client of theirs sends a reaction to a message
- **THEN** the media server delivers it to no participant

#### Scenario: No notice

- **GIVEN** `alice` with the chat panel closed, or open and scrolled up
- **WHEN** `bob` reacts to one of her messages
- **THEN** no notice is raised, no sound plays, the unread count and the new-messages button do not change and the list does not move

### Requirement: Who reacted to a message

Hovering over a reaction under a message, or long-pressing it, SHALL show the names of the participants who reacted with it, each with the name they had when they reacted, also when they left the meeting or reacted in an earlier meeting of the room.

#### Scenario: Names on hover

- **GIVEN** a message with `clapping_hands` from `alice` and `bob`
- **WHEN** a participant moves the pointer over that reaction
- **THEN** it shows `alice` and `bob`

#### Scenario: Someone who left

- **GIVEN** a room that saves its chat where `dave` reacted to a message with `red_heart` and left the meeting
- **WHEN** a participant who joins later moves the pointer over that reaction
- **THEN** it shows `dave`

### Requirement: Saving reactions

In a meeting that saves its chat, the server SHALL store each reaction a participant's client sends on its saving connection, added or removed, on the message it names, as the participant it authenticated with their name, and confirm it; the history SHALL serve each message with its current reactions. A participant's changes SHALL apply in the order they made them, and SHALL count towards `Saving limit per sender` as messages do.

#### Scenario: Joining after a reaction

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `bob` reacted to `ready?` with `thumbs_up`
- **WHEN** `carol` joins and opens the chat panel
- **THEN** she sees `thumbs_up` 1 under `ready?`, and `bob` when she hovers over it

#### Scenario: Reaction removed before someone joins

- **GIVEN** a meeting of a room that saves its chat, where `bob` reacted to `ready?` with `thumbs_up` and removed it
- **WHEN** `carol` joins
- **THEN** `ready?` shows no reaction

#### Scenario: Earlier meeting

- **GIVEN** a room with `chat.history` `all_meetings` whose previous meeting saved `hello` with `red_heart` from `bob`
- **WHEN** a participant joins the next meeting and scrolls to `hello`
- **THEN** it shows `red_heart` 1

#### Scenario: Client claims another participant

- **GIVEN** a participant `mallory` in a meeting that saves its chat
- **WHEN** a modified client of hers sends on its saving connection a reaction claiming it comes from `alice`
- **THEN** the history holds the reaction as `mallory`'s

#### Scenario: Reaction to a system message

- **GIVEN** a meeting that saves its chat where the integrator sent a system message
- **WHEN** a modified client sends a reaction to it on its saving connection
- **THEN** the history holds no reaction on it and no webhook is sent

#### Scenario: Connection lost for a while

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `carol` sees `ready?` without reactions
- **WHEN** her connection drops, `bob` reacts to `ready?` with `thumbs_up` meanwhile, and her connection comes back
- **THEN** `carol` sees `thumbs_up` 1 under `ready?`, with no notice

#### Scenario: Reactions spend the saving limit

- **GIVEN** a participant whose modified client asked the server to save 100 different messages at once
- **WHEN** it then asks, without waiting, to save a reaction
- **THEN** the reaction is neither stored nor confirmed until the client sends it again within the limit

#### Scenario: Two replicas, two reactions at once

- **GIVEN** two Meet replicas and a meeting that saves its chat, with `alice`'s saving connection held by replica A and `bob`'s by replica B
- **WHEN** `alice` and `bob` react to the same message with `thumbs_up` at the same time
- **THEN** the history holds `thumbs_up` 2 on it, from `alice` and from `bob`

#### Scenario: Storage down for a while

- **GIVEN** a meeting that saves its chat whose server cannot store for a minute
- **WHEN** `bob` reacts to a stored message during that minute and stays in the meeting
- **THEN** the others see the reaction at once, and a participant who joins after storage is back sees it once

#### Scenario: Joining while a reaction is being saved

- **GIVEN** a meeting that saves its chat with `chat.history` `current_meeting`, whose server cannot store, where `bob` reacted to a stored message and stays
- **WHEN** `carol` joins the meeting
- **THEN** `carol` sees `bob`'s reaction on that message

### Requirement: Reaction to a message not stored yet

When a meeting's server receives a reaction for a message it has not stored, it SHALL neither store nor confirm it, and the reacting client SHALL send it again until the message is stored or the reacting participant leaves, without holding back the storing of their own messages.

#### Scenario: The reaction arrives first

- **GIVEN** a meeting that saves its chat whose server could not store for a while, where `alice` sent `pending` and `bob` reacted to it with `thumbs_up`
- **WHEN** storage is back and the server receives `bob`'s reaction before `alice`'s message
- **THEN** once `alice`'s client has sent `pending` again, the history holds `pending` with `thumbs_up` from `bob`

#### Scenario: Own messages are not held back

- **GIVEN** `bob`'s reaction to a message the server has not stored
- **WHEN** `bob` sends `hello`
- **THEN** the history holds `hello` without waiting for that message

#### Scenario: The message is never stored

- **GIVEN** `bob`'s reaction to a message whose sender left before it was stored
- **WHEN** `bob` leaves the meeting
- **THEN** the history holds neither the message nor the reaction

### Requirement: chatMessageReactionsChanged webhook and embedded event

Each change of a message's reactions SHALL dispatch the embedded event `chatMessageReactionsChanged` to each embedded participant holding `chatRead` who sees it, in any room with chat, their own changes included. In a room that saves its chat, each change the server stores SHALL send the webhook of the same name at most once. Both SHALL carry the message's `roomId`, `meetingId` and `messageId` and its whole `reactions` after the change (see the typings and the OpenAPI).

#### Scenario: Event for a reaction

- **GIVEN** two embedded participants holding `chatRead` in a meeting, `alice` and `bob`, where `alice` sent `ready?`
- **WHEN** `bob` reacts to it with `thumbs_up`
- **THEN** both hosts receive `chatMessageReactionsChanged` naming `ready?`'s `messageId`, with `thumbs_up` from `bob`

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

### Requirement: chatReactToMessage command

The embedded command `chatReactToMessage({ messageId, reaction, remove })` SHALL add, or with `remove` `true` remove, the local participant's `reaction` on the message the chat shows with that `messageId`, as if they used it, gated by `chatWrite` (see `embedded-api`). A no-op SHALL change nothing. An unknown or system message, a value not among the eight, chat disabled or no `chatRead` SHALL be rejected with a console warning.

#### Scenario: Host adds a reaction

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message received through `chatMessageReceived`
- **WHEN** the host calls `chatReactToMessage({ messageId, reaction: 'thumbs_up' })` with that message's `messageId`
- **THEN** every participant holding `chatRead` sees `thumbs_up` from that participant under the message

#### Scenario: Host removes a reaction

- **GIVEN** an embedded participant whose `thumbs_up` is on a message
- **WHEN** the host calls `chatReactToMessage({ messageId, reaction: 'thumbs_up', remove: true })`
- **THEN** the participant's `thumbs_up` is removed from the message

#### Scenario: Same command twice

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatReactToMessage` twice with the same `messageId` and `thumbs_up`
- **THEN** the message shows one `thumbs_up` from that participant and the host receives one `chatMessageReactionsChanged`

#### Scenario: Unknown message

- **WHEN** the host calls `chatReactToMessage` with a `messageId` the chat does not show
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Value that is not a reaction

- **WHEN** the host calls `chatReactToMessage` with `reaction` `'👍'`
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Without chatRead

- **GIVEN** an embedded participant holding `chatWrite` but not `chatRead`
- **WHEN** the host calls `chatReactToMessage`
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatReactToMessage`
- **THEN** the command is rejected and no participant sees a reaction

## MODIFIED Requirements

### Requirement: Saving connection of a participant

The client of a participant who can send SHALL open one realtime connection to have theirs saved, with their current room member token, when they send their first message or make their first reaction change of the meeting, or their first since they were given `chatWrite` again, and SHALL keep it until they leave. It SHALL reopen it when lost, on a renewed token and when their connection to the meeting comes back, and SHALL send its unconfirmed messages again, in order, once it opens. Any replica SHALL store what it receives on one, one message at a time, and confirm it on that connection; no replica holds a meeting.

#### Scenario: Message stored and confirmed

- **GIVEN** a meeting of a room that saves its chat and a participant holding `chatRead` and `chatWrite`
- **WHEN** they send `hello`
- **THEN** the room's history holds `hello` with that participant as its sender, and their client stops sending it again

#### Scenario: Message sent before the previous one is confirmed

- **GIVEN** a participant's saving connection in a meeting that saves its chat
- **WHEN** a modified client of theirs sends `second` while the server is still storing `first`
- **THEN** the server ignores `second` and confirms `first`
- **AND** the history holds `second` once the client sends it again

#### Scenario: Connections on different replicas

- **GIVEN** two Meet replicas and a meeting that saves its chat, with `alice`'s saving connection held by replica A and `bob`'s by replica B
- **WHEN** `alice` sends `one` and, once it is confirmed, `bob` sends `two`
- **THEN** the room's history holds `one` before `two`, each once

#### Scenario: The replica holding the connection stops

- **GIVEN** two Meet replicas and a participant whose saving connection is held by replica A
- **WHEN** replica A stops and the participant sends `are you there`
- **THEN** their client opens a saving connection through replica B and sends it again without waiting 5 seconds
- **AND** the room's history holds `are you there` once

#### Scenario: Connection to the meeting lost and back

- **GIVEN** a participant in a meeting that saves its chat, whose network drops long enough for the media server to report them gone
- **WHEN** their connection to the meeting comes back and they send `back`
- **THEN** the room's history holds `back`

#### Scenario: Participant who never writes

- **GIVEN** a meeting of a room that saves its chat and a participant holding `chatRead` and `chatWrite` who reads the chat, sends nothing and reacts to nothing
- **WHEN** the meeting goes on
- **THEN** their client opens no saving connection

#### Scenario: First message opens the connection

- **GIVEN** a participant holding `chatRead` and `chatWrite` who has sent nothing in a meeting that saves its chat
- **WHEN** they send `first` and, later, `second`
- **THEN** the other participants see `first` at once, their client opens a saving connection and the room's history holds `first`
- **AND** `second` is stored through the same connection

#### Scenario: First reaction opens the connection

- **GIVEN** a participant holding `chatRead` and `chatWrite` who has sent nothing in a meeting that saves its chat
- **WHEN** they react to a message with `thumbs_up`
- **THEN** their client opens a saving connection and the history holds the reaction
