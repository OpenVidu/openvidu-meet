## ADDED Requirements

### Requirement: Editing one's own message

A participant holding `chatRead` and `chatWrite` SHALL edit, at any time, a message of theirs the chat shows, sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join), from Edit in its menu. The input shows "Editing message", the hint "Enter saves · Esc cancels"; Enter saves, Esc or close cancels; both restore any draft. Edits follow `Sending messages`: blank ones SHALL NOT be saved, unchanged ones close unmarked.

#### Scenario: Editing a message

- **GIVEN** `alice`, holding `chatRead` and `chatWrite`, who sent `see you at 5`
- **WHEN** she chooses Edit in its menu, changes the text to `see you at 6` and presses Enter
- **THEN** every participant holding `chatRead` sees `see you at 6` in the place of `see you at 5`

#### Scenario: Cancelling

- **GIVEN** `alice` editing her message `see you at 5`, with the text changed to `see you at 6`
- **WHEN** she presses Esc
- **THEN** the input leaves the editing state and every participant still sees `see you at 5`, not marked as edited

#### Scenario: Draft set aside

- **GIVEN** `alice` with `are you` typed in the input
- **WHEN** she chooses Edit on one of her messages and saves or cancels the edit
- **THEN** the input holds `are you` again

#### Scenario: Blank text

- **GIVEN** `alice` editing one of her messages
- **WHEN** she clears the text and presses Enter
- **THEN** nothing is saved and the input stays in the editing state

#### Scenario: Unchanged text

- **GIVEN** `alice` editing her message `see you at 5`
- **WHEN** she presses Enter without changing it
- **THEN** the edit closes and the message is not marked as edited

#### Scenario: Message of an earlier meeting

- **GIVEN** a room with `chat.history` `all_meetings` whose member `bob` sent `figures soon` in an earlier meeting
- **WHEN** `bob` joins the next meeting and edits it to `figures on Monday`
- **THEN** the participants holding `chatRead` see `figures on Monday`

#### Scenario: Anonymous participant who joined again

- **GIVEN** an anonymous participant `dave` who sent `hello` in a meeting of a room that saves its chat and joined it again from another browser
- **WHEN** he opens the menu of `hello`
- **THEN** it offers no Edit

#### Scenario: Anonymous participant who reloaded

- **GIVEN** an anonymous participant `dave` who sent `hello` in a meeting of a room that saves its chat and reloaded the page in the same browser
- **WHEN** he opens the menu of `hello`, shown as his own, or presses the up arrow in the empty input
- **THEN** no Edit is offered and no edit opens

#### Scenario: Another participant's message

- **GIVEN** `bob` holding `chatWrite` with the chat panel open
- **WHEN** he opens the menu of a message of `alice`
- **THEN** it offers no Edit

### Requirement: Editing the last message with the up arrow

With the keyboard focus in an empty chat input, the up arrow SHALL open for editing the participant's newest message of their own the chat shows, sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join), and each further press, while that edit is unchanged, the one before it. With text in the input the up arrow SHALL only move the cursor.

#### Scenario: Up arrow in an empty input

- **GIVEN** `alice` who sent `one` and then `two`, with the focus in the empty input
- **WHEN** she presses the up arrow twice
- **THEN** the input edits `one`

#### Scenario: Up arrow with a draft

- **GIVEN** `alice` with `are you` typed in the input
- **WHEN** she presses the up arrow
- **THEN** no edit opens and the input still holds `are you`

### Requirement: How an edited message shows

An edited message SHALL keep its send time and its place and show "edited" by its time, with the time of the edit on hovering over it. The earlier text SHALL NOT be kept or shown, the reactions SHALL stay, the others SHALL see only the result, never that someone is editing, and an edit SHALL raise no notice, sound or unread count, change no new-messages button and leave the list where it is.

#### Scenario: Edit seen by another participant

- **GIVEN** `bob` with the chat panel open showing `see you at 5` from `alice`, sent at 10:22
- **WHEN** `alice` edits it to `see you at 6` at 10:31
- **THEN** `bob` sees `see you at 6` in the same place, at 10:22, marked "edited"
- **AND** hovering over "edited" shows 10:31

#### Scenario: Reactions kept

- **GIVEN** a message with `thumbs_up` from `bob`
- **WHEN** its author edits it
- **THEN** the edited message still shows `thumbs_up` 1 from `bob`

#### Scenario: No notice

- **GIVEN** `bob` with the chat panel closed, or open and scrolled up
- **WHEN** `alice` edits one of her messages
- **THEN** no notice is raised, no sound plays, the unread count and the new-messages button do not change and the list does not move

#### Scenario: Room that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` false where `alice` sent `see you at 5`
- **WHEN** she edits it to `see you at 6`
- **THEN** the participants holding `chatRead` see `see you at 6`
- **AND** a participant who loses the connection meanwhile and gets it back still sees `see you at 5`

#### Scenario: Encrypted meeting

- **GIVEN** an encrypted meeting with `alice` and `bob` on one key and `carol` on another
- **WHEN** `alice` edits a message
- **THEN** `bob` sees the edit and `carol` receives nothing

#### Scenario: Edit of someone else's message

- **GIVEN** `mallory` holding `chatWrite` in a meeting where `alice` sent `see you at 5`
- **WHEN** a modified client of hers sends the participants an edit of that message
- **THEN** every participant still sees `see you at 5`

#### Scenario: Without chatWrite

- **GIVEN** a participant holding `chatRead` but not `chatWrite`
- **WHEN** a modified client of theirs sends an edit of one of their messages
- **THEN** the media server delivers it to no participant

### Requirement: Saving edits

In a meeting that saves its chat, the server SHALL store each edit a participant's client sends on its saving connection on a message of the participant it authenticated, replacing its text and recording when it stored it, and confirm it; the history SHALL serve the current text. A blank or oversized edit SHALL be confirmed unstored. Edits SHALL apply in order, count towards `Saving limit per sender`, and on a message not stored yet follow `Reaction to a message not stored yet`.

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

### Requirement: chatMessageUpdated webhook and embedded event

Each edit SHALL dispatch the embedded event `chatMessageUpdated`, whose payload is the edited message (see the typings), to each embedded participant holding `chatRead` who sees it, in any room with chat, their own edits included. In a room that saves its chat, each edit the server stores SHALL send the webhook of the same name at most once, carrying the message as stored (see the OpenAPI). Edits loaded with the history SHALL emit nothing.

#### Scenario: Event for an edit

- **GIVEN** two embedded participants holding `chatRead` in a meeting, `alice` and `bob`, where `alice` sent `see you at 5`
- **WHEN** `alice` edits it to `see you at 6`
- **THEN** both hosts receive `chatMessageUpdated` whose payload is the message, with its `messageId`, `text` `see you at 6` and `editDate`

#### Scenario: Event in a room that does not save

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room with `config.chat.persist` false
- **WHEN** another participant edits a message
- **THEN** the host receives `chatMessageUpdated` with the new text

#### Scenario: Webhook for a stored edit

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a meeting of a room that saves its chat
- **WHEN** a participant edits a message to `see you at 6`
- **THEN** one `chatMessageUpdated` webhook is delivered whose `data` is the message, with `text` `see you at 6`, its `editDate` and its reactions

#### Scenario: Edit sent again

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a participant's browser sends the same edit again because its confirmation did not arrive
- **THEN** exactly one `chatMessageUpdated` webhook is delivered for it

#### Scenario: Room that does not save

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a meeting of a room with `config.chat.persist` false
- **WHEN** a participant edits a message
- **THEN** no webhook is delivered

#### Scenario: Edited message in the history

- **GIVEN** a room that saves its chat where a message was edited
- **WHEN** an embedded participant joins and the panel loads it
- **THEN** the host receives no `chatMessageUpdated` and no `chatMessageReceived` for it

### Requirement: chatEditMessage command

The embedded command `chatEditMessage({ messageId, text })` SHALL edit to `text` the message with that `messageId`, one of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join), gated by `chatWrite` (see `embedded-api`). An unchanged text SHALL change nothing. Any other message, a blank text or one over 500 characters, chat off or no `chatRead` SHALL be rejected with a console warning.

#### Scenario: Host edits a message

- **GIVEN** an embedded participant holding `chatWrite` who sent a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatEditMessage({ messageId, text: 'see you at 6' })` with its `messageId`
- **THEN** every participant holding `chatRead` sees `see you at 6` marked "edited"
- **AND** the host receives `chatMessageUpdated` for it

#### Scenario: Same text

- **GIVEN** an embedded participant whose message reads `see you at 5`
- **WHEN** the host calls `chatEditMessage` with that `messageId` and `see you at 5`
- **THEN** nothing changes and the host receives no `chatMessageUpdated`

#### Scenario: Another participant's message

- **WHEN** the host calls `chatEditMessage` with the `messageId` of a message another participant sent
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Unknown message

- **WHEN** the host calls `chatEditMessage` with a `messageId` the chat does not show
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Text too long

- **WHEN** the host calls `chatEditMessage` with a text of 501 characters
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Without chatRead

- **GIVEN** an embedded participant holding `chatWrite` but not `chatRead`
- **WHEN** the host calls `chatEditMessage`
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatEditMessage`
- **THEN** the command is rejected and no participant sees a change

## MODIFIED Requirements

### Requirement: Actions on a message

Each message of the chat panel SHALL offer its actions in a bar shown while the pointer is over it, with a button that opens a menu. A long press on a touch screen SHALL open the same bar and menu, and a message with the keyboard focus SHALL offer a button that opens the menu. The menu SHALL offer Copy on every message, which copies its text, and Edit on the messages of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join) while they hold `chatWrite` (`Editing one's own message`); the meeting's notices SHALL offer none. The bar SHALL offer the reactions only to a participant holding `chatWrite`, and never on a system message.

#### Scenario: Pointer over another participant's message

- **GIVEN** a participant holding `chatRead` and `chatWrite` with the chat panel open
- **WHEN** they move the pointer over a message of another participant
- **THEN** the message shows its action bar with the reactions and the button that opens the menu
- **AND** the menu offers Copy and not Edit

#### Scenario: Own message

- **GIVEN** a participant holding `chatRead` and `chatWrite` with the chat panel open
- **WHEN** they open the menu of a message of their own
- **THEN** the menu offers Edit and Copy

#### Scenario: Copying a message

- **GIVEN** a participant with the chat panel open showing `see you at 5`
- **WHEN** they choose Copy in that message's menu
- **THEN** the clipboard holds `see you at 5`

#### Scenario: Read-only participant

- **GIVEN** a participant holding `chatRead` but not `chatWrite`
- **WHEN** they open the actions of a message, their own included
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

### Requirement: Saving connection of a participant

The client of a participant who can send SHALL open one realtime connection to have theirs saved, with their current room member token, when they send their first message, make their first reaction change or their first edit of the meeting, or their first since they were given `chatWrite` again, and SHALL keep it until they leave. It SHALL reopen it when lost, on a renewed token and when their connection to the meeting comes back, and SHALL send its unconfirmed messages again, in order, once it opens. Any replica SHALL store what it receives on one, one message at a time, and confirm it on that connection; no replica holds a meeting.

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

- **GIVEN** a meeting of a room that saves its chat and a participant holding `chatRead` and `chatWrite` who reads the chat, sends nothing, reacts to nothing and edits nothing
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

#### Scenario: First edit opens the connection

- **GIVEN** a room with `chat.history` `all_meetings` whose member `bob` sent `figures soon` in an earlier meeting, and who has sent nothing in the current one
- **WHEN** he edits `figures soon`
- **THEN** his client opens a saving connection and the history holds the edited text

### Requirement: Messages last only the meeting

In a room that does not save its chat (`config.chat.persist` false, chat disabled or end-to-end encryption enabled), chat messages SHALL exist only among the participants of the meeting: a participant who joins later SHALL NOT see earlier messages, and the next meeting a participant enters SHALL start with an empty chat. What the chat panel says about it is defined in `The chat panel says whether messages are saved`. Whatever the room, chat messages and their changes SHALL be exposed to integrators only through the webhooks and the embedded events this capability specifies, and no public REST operation SHALL read them.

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

### Requirement: Chat saving toggle in the room wizard

The console room wizard's Meeting step SHALL show a "Save the room's chat" toggle bound to `config.chat.persist`, nested under the chat toggle and disabled keeping its value while chat is off, and under it the question "People who join the meeting see" bound to `config.chat.history`, with the answers "No messages from before they joined" (`none`), "Messages from the current meeting" (`current_meeting`) and "Messages from all meetings" (`all_meetings`), disabled keeping its value while saving or chat is off. While the toggle is off, it SHALL say that without saving people who join later do not see earlier messages and people who reconnect miss what changed while they were away. While end-to-end encryption is on, the saving toggle SHALL be disabled and off, the question disabled, and the restrictions the wizard lists for encryption SHALL say that chat messages are not saved; turning encryption off again, from any step of the wizard, SHALL restore the toggle's value.

#### Scenario: Chat turned off disables the saving toggle

- **GIVEN** a room manager creating a room in the wizard, with "Save the room's chat" on
- **WHEN** they turn chat off in the Meeting step
- **THEN** the saving toggle and the question are shown disabled, the toggle still on
- **AND** turning chat on again enables both, the toggle still on

#### Scenario: Defaults of a new room

- **GIVEN** a room manager on the Meeting step of the wizard for a new room
- **WHEN** they read the chat options
- **THEN** "Save the room's chat" is on and "People who join the meeting see" answers "Messages from the current meeting"

#### Scenario: Saving turned off disables the question

- **GIVEN** a wizard with "Save the room's chat" on and "Messages from all meetings" chosen
- **WHEN** the room manager turns saving off
- **THEN** the question is disabled and keeps "Messages from all meetings"
- **AND** the wizard says what people who join later or reconnect miss without saving

#### Scenario: Encryption turned on

- **GIVEN** a wizard with "Save the room's chat" on
- **WHEN** the room manager turns end-to-end encryption on
- **THEN** the saving toggle is disabled and off and the question disabled
- **AND** the listed restrictions say that chat messages are not saved

#### Scenario: Encryption turned on and off again

- **GIVEN** a wizard with "Save the room's chat" on
- **WHEN** the room manager turns end-to-end encryption on and later off again
- **THEN** the saving toggle is enabled and on again and the question enabled

#### Scenario: Encryption turned off by allowing recording

- **GIVEN** a wizard with "Save the room's chat" on and end-to-end encryption then turned on
- **WHEN** the room manager allows recording in the Recording step
- **THEN** encryption is off and "Save the room's chat" is enabled and on again

#### Scenario: Encryption back on when recording is disallowed again

- **GIVEN** a wizard with "Save the room's chat" on, end-to-end encryption turned on and then recording allowed
- **WHEN** the room manager disallows recording again
- **THEN** encryption is on and "Save the room's chat" is disabled and off

#### Scenario: Editing a room keeps its settings

- **GIVEN** a room with `config.chat.persist` false and `config.chat.history` `all_meetings`
- **WHEN** its owner opens it in the wizard
- **THEN** "Save the room's chat" is off and the question, disabled, answers "Messages from all meetings"
