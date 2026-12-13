## ADDED Requirements

### Requirement: Deleting a message

A participant holding `chatRead` and `chatWrite` SHALL delete, from Delete in its menu, a message of theirs sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join), and one also holding `chatAdmin` anyone's, of a past meeting or absent sender too. Delete SHALL first ask "Delete this message?" ("This cannot be undone.", Cancel, Delete). System messages SHALL NOT be deleted, and none for one participant only.

#### Scenario: Deleting one's own message

- **GIVEN** `alice`, holding `chatRead` and `chatWrite`, who sent `wrong room`
- **WHEN** she chooses Delete in its menu and confirms
- **THEN** every participant holding `chatRead` sees "This message was deleted" in the place of `wrong room`

#### Scenario: Cancelling

- **GIVEN** `alice` who chose Delete on her message `wrong room`
- **WHEN** she chooses Cancel in the dialog
- **THEN** every participant still sees `wrong room`

#### Scenario: Moderator deletes another participant's message

- **GIVEN** a moderator holding `chatRead`, `chatWrite` and `chatAdmin`, and a message `spam` from `mallory`
- **WHEN** the moderator chooses Delete in its menu and confirms
- **THEN** every participant holding `chatRead` sees "A moderator deleted this message" in the place of `spam`

#### Scenario: Without chatAdmin

- **GIVEN** a speaker holding `chatRead` and `chatWrite` but not `chatAdmin`
- **WHEN** they open the menu of another participant's message
- **THEN** it offers no Delete

#### Scenario: chatAdmin without chatWrite

- **GIVEN** a participant holding `chatRead` and `chatAdmin` but not `chatWrite`
- **WHEN** they open the menu of another participant's message
- **THEN** only Copy is offered

#### Scenario: Anonymous participant who reloaded

- **GIVEN** an anonymous participant `dave`, holding `chatRead` and `chatWrite` but not `chatAdmin`, who sent `hello` in a meeting of a room that saves its chat and reloaded the page in the same browser
- **WHEN** he opens the menu of `hello`, shown as his own
- **THEN** it offers no Delete

#### Scenario: Message of someone who left

- **GIVEN** a room that saves its chat where `diego` sent `figures soon` and left the meeting, and a participant holding `chatAdmin`
- **WHEN** that participant deletes `figures soon`
- **THEN** every participant holding `chatRead` sees "A moderator deleted this message" in its place

#### Scenario: Own message of an earlier meeting

- **GIVEN** a room with `chat.history` `all_meetings` whose member `bob` sent `old figures` in an earlier meeting
- **WHEN** `bob` joins the next meeting and deletes `old figures`
- **THEN** the participants holding `chatRead` see "This message was deleted" in its place

#### Scenario: System message

- **GIVEN** a participant holding `chatAdmin` whose chat shows a system message
- **WHEN** they open its actions
- **THEN** only Copy is offered

#### Scenario: Deletion from someone without the permission

- **GIVEN** `mallory` holding `chatWrite` but not `chatAdmin` in a meeting where `alice` sent `hello`
- **WHEN** a modified client of hers sends the participants a deletion of that message
- **THEN** every participant still sees `hello`

#### Scenario: chatAdmin granted during the meeting

- **GIVEN** a speaker holding `chatRead` and `chatWrite` but not `chatAdmin`
- **WHEN** a room manager updates the member with `chatAdmin` true
- **THEN** the menu of another participant's message offers Delete without the speaker rejoining

#### Scenario: Encrypted meeting

- **GIVEN** an encrypted meeting with `alice` and `bob` on one key and `carol` on another
- **WHEN** `alice` deletes one of her messages
- **THEN** `bob` sees it deleted and `carol` receives nothing

### Requirement: How a deleted message shows

A deleted message SHALL stay in its place with its sender and time, reading "This message was deleted" when its sender deleted it and "A moderator deleted this message" otherwise, naming nobody, with no text, reactions or action. Deleting an unread message SHALL close its notice and take it off the unread count and the new-messages button, raising no notice or sound. A browser SHALL drop an edit or a reaction it receives for a deleted message and SHALL NOT reapply its own unconfirmed ones to it.

#### Scenario: Reactions dropped

- **GIVEN** a message with `thumbs_up` from `bob`
- **WHEN** its author deletes it
- **THEN** the line shows no reaction

#### Scenario: No actions on a deleted message

- **GIVEN** a participant holding `chatWrite` and `chatAdmin` whose chat shows a deleted message
- **WHEN** they move the pointer over it, long-press it or move the keyboard focus to it
- **THEN** no action bar and no menu are offered

#### Scenario: Unread message deleted

- **GIVEN** `bob` with the chat panel closed, the notice of `alice`'s message on screen and an unread count of 2
- **WHEN** `alice` deletes that message
- **THEN** the notice closes and the unread count is 1

#### Scenario: Deleted while scrolled up

- **GIVEN** `bob` with the chat panel open, scrolled up, and a button reading "2 new messages"
- **WHEN** the sender of one of those two messages deletes it
- **THEN** the button reads "1 new message" and the list does not move

#### Scenario: Room that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` false where `alice` sent `wrong room`
- **WHEN** she deletes it
- **THEN** the participants holding `chatRead` see "This message was deleted"
- **AND** a participant who loses the connection meanwhile and gets it back still sees `wrong room`

#### Scenario: Message being edited

- **GIVEN** `alice` editing her message `wrong room` with `hello` set aside as her draft
- **WHEN** a moderator deletes `wrong room`
- **THEN** her input leaves the editing state and holds `hello`, and the message shows "A moderator deleted this message"

#### Scenario: Reaction arriving after the deletion

- **GIVEN** `bob` whose chat shows `alice`'s message `wrong room` deleted
- **WHEN** a reaction to it from `carol`, sent before she saw the deletion, reaches `bob`
- **THEN** the message still shows "This message was deleted" with no reaction

#### Scenario: Own unconfirmed reaction on a deleted message

- **GIVEN** a meeting of a room that saves its chat where `bob` reacted with `thumbs_up` to `alice`'s message and the reaction is not confirmed yet
- **WHEN** `alice` deletes the message and `bob`'s connection to the meeting drops and comes back
- **THEN** `bob` sees the message deleted, with no reaction

### Requirement: Saving deletions

In a meeting that saves its chat, the server SHALL store each deletion a participant's client sends on its saving connection, on a message of the participant it authenticated or, while they hold `chatAdmin`, of anyone, emptying its text and reactions and recording when and by whom, and confirm it; the history SHALL serve it deleted. A deleted message SHALL take no edit or reaction. Deletions SHALL count towards `Saving limit per sender` and follow `Reaction to a message not stored yet`.

#### Scenario: Joining after a deletion

- **GIVEN** a meeting of a room that saves its chat where `alice` deleted `wrong room`
- **WHEN** `carol` joins and opens the chat panel
- **THEN** she sees "This message was deleted" in its place, labelled `alice`, and not `wrong room`

#### Scenario: Deleted by a moderator, seen later

- **GIVEN** a room with `chat.history` `all_meetings` whose moderator deleted `spam` from `mallory` in an earlier meeting
- **WHEN** a participant joins the next meeting and scrolls to it
- **THEN** it shows "A moderator deleted this message", labelled `mallory`

#### Scenario: Client without chatAdmin

- **GIVEN** a meeting that saves its chat where `alice` sent `hello`, and `mallory` holding `chatWrite` but not `chatAdmin`
- **WHEN** a modified client of `mallory` sends on its saving connection a deletion of `hello`
- **THEN** the history still holds `hello` and no webhook is sent

#### Scenario: chatAdmin revoked during the meeting

- **GIVEN** a meeting that saves its chat and a member who held `chatAdmin` when their saving connection opened
- **WHEN** a room manager updates the member with `chatAdmin` false and a modified client of theirs then sends a deletion of another participant's message
- **THEN** the history still holds the message

#### Scenario: Deletion of a system message

- **GIVEN** a meeting that saves its chat where the integrator sent a system message
- **WHEN** a modified client holding `chatAdmin` sends a deletion of it on its saving connection
- **THEN** the history holds the system message unchanged and no webhook is sent

#### Scenario: Edit or reaction after the deletion

- **GIVEN** a meeting that saves its chat where `alice`'s message was deleted
- **WHEN** a modified client sends on its saving connection an edit of it from `alice` or a reaction to it
- **THEN** the history holds it deleted, without text or reactions, and no webhook is sent

#### Scenario: Deletion of a message being saved

- **GIVEN** a meeting that saves its chat whose server cannot store, where `alice` sent `wrong room` and deleted it
- **WHEN** storage is back and she stays in the meeting
- **THEN** a participant who joins sees it deleted

#### Scenario: Moderator's deletion reaches the server first

- **GIVEN** a meeting that saves its chat whose server could not store for a while, where `alice` sent `spam` and a moderator deleted it
- **WHEN** storage is back and the server receives the deletion before `alice`'s message
- **THEN** once `alice`'s client has sent `spam` again, the history holds it deleted

#### Scenario: Connection lost for a while

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `carol` sees `wrong room`
- **WHEN** her connection drops, `alice` deletes it meanwhile, and her connection comes back
- **THEN** `carol` sees "This message was deleted" in its place, with no notice

#### Scenario: Deletions spend the saving limit

- **GIVEN** a participant whose modified client asked the server to save 100 different messages at once
- **WHEN** it then asks, without waiting, to save a deletion
- **THEN** the deletion is neither stored nor confirmed until the client sends it again within the limit

#### Scenario: Two replicas, a deletion and an edit at once

- **GIVEN** two Meet replicas and a meeting that saves its chat, with `alice`'s saving connection held by replica A and a moderator's by replica B
- **WHEN** `alice` edits her message while the moderator deletes it
- **THEN** the history holds it deleted, and at most one `chatMessageUpdated` and exactly one `chatMessageDeleted` webhook are delivered for it

### Requirement: chatMessageDeleted webhook and embedded event

Each deletion SHALL dispatch the embedded event `chatMessageDeleted`, whose payload is the deleted message (see the typings), to each embedded participant holding `chatRead` who sees it, in any room, their own included. Where the chat is saved, each stored deletion SHALL send the same-named webhook at most once (see the OpenAPI). History loads SHALL emit nothing. A deletion SHALL send no `chatMessageReactionsChanged` or `chatMessageUpdated`, webhook or event, though it drops reactions and edit.

#### Scenario: Event for a deletion

- **GIVEN** two embedded participants holding `chatRead` in a meeting, `alice` and a moderator, where `mallory` sent `spam`
- **WHEN** the moderator deletes it
- **THEN** both hosts receive `chatMessageDeleted` whose payload is the message, with its `messageId`, `text` `""`, `deleteDate` and `deletedBy` naming the moderator by `participantIdentity`, `participantName` and `type`

#### Scenario: Event in a room that does not save

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room with `config.chat.persist` false
- **WHEN** another participant deletes their message
- **THEN** the host receives `chatMessageDeleted` for it

#### Scenario: Webhook for a stored deletion

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a meeting of a room that saves its chat
- **WHEN** a participant deletes a message that had reactions
- **THEN** one `chatMessageDeleted` webhook is delivered whose `data` is the message with `text` `""`, its `deleteDate` and `deletedBy`, and no `reactions`
- **AND** no `chatMessageReactionsChanged` webhook is delivered for it

#### Scenario: Deletion sent again

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a participant's browser sends the same deletion again because its confirmation did not arrive
- **THEN** exactly one `chatMessageDeleted` webhook is delivered for it

#### Scenario: Room that does not save

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a meeting of a room with `config.chat.persist` false
- **WHEN** a participant deletes a message
- **THEN** no webhook is delivered

#### Scenario: Deleted message in the history

- **GIVEN** a room that saves its chat where a message was deleted
- **WHEN** an embedded participant joins and the panel loads it
- **THEN** the host receives no `chatMessageDeleted` and no `chatMessageReceived` for it

### Requirement: chatDeleteMessage command

The embedded command `chatDeleteMessage({ messageId })` SHALL delete, without asking, the message the chat shows with that `messageId`, gated by `chatWrite` (see `embedded-api`) and, unless the local participant sent it with their current identity (`Deleting a message`), `chatAdmin`. A message already deleted SHALL change nothing. An unknown, ambiguous or system message, any other without `chatAdmin`, chat off or no `chatRead` SHALL be rejected with a console warning.

#### Scenario: Host deletes the participant's message

- **GIVEN** an embedded participant holding `chatWrite` who sent a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatDeleteMessage({ messageId })` with its `messageId`
- **THEN** every participant holding `chatRead` sees "This message was deleted" in its place
- **AND** the host receives `chatMessageDeleted` for it

#### Scenario: Host of a moderator deletes another participant's message

- **GIVEN** an embedded participant holding `chatWrite` and `chatAdmin`, and a message of another participant
- **WHEN** the host calls `chatDeleteMessage` with its `messageId`
- **THEN** every participant holding `chatRead` sees "A moderator deleted this message" in its place

#### Scenario: Another participant's message without chatAdmin

- **GIVEN** an embedded participant holding `chatWrite` but not `chatAdmin`
- **WHEN** the host calls `chatDeleteMessage` with the `messageId` of another participant's message
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Same command twice

- **WHEN** the host calls `chatDeleteMessage` twice with the same `messageId`
- **THEN** the message is deleted once and the host receives one `chatMessageDeleted`

#### Scenario: Unknown message

- **WHEN** the host calls `chatDeleteMessage` with a `messageId` the chat does not show
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: System message

- **GIVEN** an embedded participant holding `chatAdmin` whose chat shows a system message
- **WHEN** the host calls `chatDeleteMessage` with its `messageId`
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Without chatRead

- **GIVEN** an embedded participant holding `chatWrite` but not `chatRead`
- **WHEN** the host calls `chatDeleteMessage`
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatDeleteMessage`
- **THEN** the command is rejected and no participant sees a change

## MODIFIED Requirements

### Requirement: Actions on a message

Each message of the chat panel SHALL offer its actions in a bar shown while the pointer is over it, with a button that opens a menu. A long press on a touch screen SHALL open the same bar and menu, and a message with the keyboard focus SHALL offer a button that opens the menu. The menu SHALL offer Copy on every message, which copies its text, Edit on the messages of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join) while they hold `chatWrite` (`Editing one's own message`), and Delete on their own messages sent with their current identity while they hold `chatWrite`, and on any other while they also hold `chatAdmin`, never on a system message (`Deleting a message`); the meeting's notices and deleted messages SHALL offer none. The bar SHALL offer the reactions only to a participant holding `chatWrite`, and never on a system message.

#### Scenario: Pointer over another participant's message

- **GIVEN** a participant holding `chatRead` and `chatWrite` but not `chatAdmin` with the chat panel open
- **WHEN** they move the pointer over a message of another participant
- **THEN** the message shows its action bar with the reactions and the button that opens the menu
- **AND** the menu offers Copy and neither Edit nor Delete

#### Scenario: Own message

- **GIVEN** a participant holding `chatRead` and `chatWrite` with the chat panel open
- **WHEN** they open the menu of a message of their own
- **THEN** the menu offers Edit, Copy and Delete

#### Scenario: Another participant's message with chatAdmin

- **GIVEN** a participant holding `chatRead`, `chatWrite` and `chatAdmin` with the chat panel open
- **WHEN** they open the menu of a message of another participant
- **THEN** the menu offers Copy and Delete, and not Edit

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

The client of a participant who can send SHALL open one realtime connection to have theirs saved, with their current room member token, when they send their first message, make their first reaction change, their first edit or their first deletion of the meeting, or their first since they were given `chatWrite` again, and SHALL keep it until they leave. It SHALL reopen it when lost, on a renewed token and when their connection to the meeting comes back, and SHALL send its unconfirmed messages again, in order, once it opens. Any replica SHALL store what it receives on one, one message at a time, and confirm it on that connection; no replica holds a meeting.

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

- **GIVEN** a meeting of a room that saves its chat and a participant holding `chatRead` and `chatWrite` who reads the chat, sends nothing, reacts to nothing, edits nothing and deletes nothing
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

#### Scenario: First deletion opens the connection

- **GIVEN** a moderator holding `chatAdmin` who has sent nothing in a meeting that saves its chat, where `mallory` sent `spam`
- **WHEN** the moderator deletes `spam`
- **THEN** their client opens a saving connection and the history holds `spam` deleted

### Requirement: Chat in the room wizard

The console room wizard SHALL offer the chat toggle in its Meeting step and, while chat is off, show the `chatRead`, `chatWrite` and `chatAdmin` permissions of the moderator and speaker roles disabled, keeping their values for when chat is turned back on. While chat is on, it SHALL show a role's `chatWrite` disabled while that role does not hold `chatRead`, and its `chatAdmin` disabled while it does not hold both `chatRead` and `chatWrite`, keeping their values, since they have no effect without them.

#### Scenario: Turning chat off in the wizard

- **GIVEN** a room manager creating a room in the wizard
- **WHEN** they turn chat off in the Meeting step and open the role permissions
- **THEN** the `chatRead`, `chatWrite` and `chatAdmin` toggles of both roles are disabled

#### Scenario: Turning chat back on

- **GIVEN** a wizard where the speaker's `chatWrite` was off before chat was turned off
- **WHEN** the room manager turns chat back on
- **THEN** the speaker's `chatWrite` is still off and can be changed again

#### Scenario: Reading revoked from a role

- **GIVEN** a wizard with chat on and the speaker role holding `chatRead` and `chatWrite`
- **WHEN** the room manager switches off the speaker's `chatRead`
- **THEN** the speaker's `chatWrite` toggle is disabled and still on
- **AND** switching `chatRead` back on makes it available again

#### Scenario: Defaults of the chatAdmin toggle

- **GIVEN** a room manager creating a room in the wizard
- **WHEN** they open the role permissions
- **THEN** the moderator's `chatAdmin` toggle is on and the speaker's is off

#### Scenario: Writing revoked from a role

- **GIVEN** a wizard with chat on and the moderator role holding `chatRead`, `chatWrite` and `chatAdmin`
- **WHEN** the room manager switches off the moderator's `chatWrite`
- **THEN** the moderator's `chatAdmin` toggle is disabled and still on

### Requirement: chatReactToMessage command

The embedded command `chatReactToMessage({ messageId, reaction, remove })` SHALL add, or with `remove` `true` remove, the local participant's `reaction` on the message the chat shows with that `messageId`, as if they used it, gated by `chatWrite` (see `embedded-api`). A no-op SHALL change nothing. An unknown, deleted or system message, a value not among the eight, chat disabled or no `chatRead` SHALL be rejected with a console warning.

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

#### Scenario: Deleted message

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a deleted message
- **WHEN** the host calls `chatReactToMessage` with its `messageId` and `thumbs_up`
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

### Requirement: chatEditMessage command

The embedded command `chatEditMessage({ messageId, text })` SHALL edit to `text` the message with that `messageId`, one of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join), gated by `chatWrite` (see `embedded-api`). An unchanged text SHALL change nothing. An unknown, deleted or system message, any other one, a blank text or one over 500 characters, chat off or no `chatRead` SHALL be rejected with a console warning.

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

#### Scenario: Deleted message

- **GIVEN** an embedded participant whose own message was deleted by a moderator
- **WHEN** the host calls `chatEditMessage` with its `messageId`
- **THEN** the command is rejected with a console warning and the message stays deleted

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
