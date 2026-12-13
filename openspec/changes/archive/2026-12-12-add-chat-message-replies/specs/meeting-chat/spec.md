## ADDED Requirements

### Requirement: Replying to a message

A participant holding `chatRead` and `chatWrite` SHALL reply to a message the chat shows, but a system or deleted one, from Reply in its bar or menu: the input shows "Replying to" with the sender's name, the start of the text and a close button that cancels. A double click SHALL still select text. A reply SHALL be sent and notified as any message, with no other notice to the original's sender. If the original is deleted meanwhile, the input SHALL leave "Replying to" and keep its text.

#### Scenario: Replying

- **GIVEN** `bob`, holding `chatRead` and `chatWrite`, whose chat shows `shall we meet on Monday?` from `alice`
- **WHEN** he chooses Reply in its bar, types `yes, at ten` and presses Enter
- **THEN** every participant holding `chatRead` sees `yes, at ten` from `bob` with a quote of `shall we meet on Monday?` from `alice` above it

#### Scenario: Reply from the menu

- **GIVEN** `bob` holding `chatWrite` whose chat shows a message of his own
- **WHEN** he chooses Reply in its menu
- **THEN** the input shows "Replying to" with his name and the start of that message

#### Scenario: Cancelling

- **GIVEN** `bob` replying to a message of `alice`
- **WHEN** he uses the close button of "Replying to" and sends `hello`
- **THEN** `hello` is sent without a quote

#### Scenario: Double click

- **GIVEN** a participant holding `chatWrite` with the chat panel open
- **WHEN** they double-click a word of a message
- **THEN** the word is selected and no reply starts

#### Scenario: The original's sender is not notified twice

- **GIVEN** `alice` with the chat panel closed, who sent `shall we meet on Monday?`
- **WHEN** `bob` replies to it
- **THEN** `alice` gets the new-message notice of `bob`'s message, as for any message, and no other notice

#### Scenario: Room that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` false
- **WHEN** a participant replies to a message
- **THEN** the participants holding `chatRead` see the reply with its quote

#### Scenario: Original deleted while replying

- **GIVEN** `bob` replying to a message of `alice`, with `yes` typed in the input
- **WHEN** `alice` deletes her message
- **THEN** "Replying to" closes and the input still holds `yes`

### Requirement: How a reply shows

A reply SHALL show above its text a quote of the message it answers, with that message's sender name and current text, its edits included. The quote SHALL read "Deleted message" once the original is deleted, and "Message not available" when the original cannot be shown to the participant, as one sent before they joined a room that does not save its chat. While the original is in history not loaded yet, the quote SHALL show its sender's name, when known, and "Earlier message".

#### Scenario: Edited original

- **GIVEN** a reply of `bob` to `see you at 5` from `alice`
- **WHEN** `alice` edits her message to `see you at 6`
- **THEN** the quote above `bob`'s reply shows `see you at 6`

#### Scenario: Deleted original

- **GIVEN** a reply of `bob` to a message of `alice`
- **WHEN** `alice` deletes her message
- **THEN** the quote above `bob`'s reply reads "Deleted message" and shows none of the original's text

#### Scenario: Original sent before joining a room that does not save

- **GIVEN** a meeting of a room with `config.chat.persist` false where `alice` sent `hello` before `carol` joined
- **WHEN** `bob` replies to `hello` after `carol` joined
- **THEN** `carol` sees the reply with a quote reading "Message not available"

#### Scenario: Original not loaded yet

- **GIVEN** a meeting of a room that saves its chat where `alice`, who stays in the meeting, sent `message-1` to `message-30`, and `bob` then replied to `message-2`
- **WHEN** `carol` joins and opens the chat panel
- **THEN** the quote above `bob`'s reply shows `alice` and "Earlier message"

### Requirement: Going to the original of a reply

Using the quote of a reply SHALL scroll the chat panel to the original and highlight it for a moment. When the original is in history not loaded yet, the panel SHALL load earlier messages, a page at a time as on scrolling up, until it shows it, and then scroll to it; when no earlier message is left to load, the quote SHALL read "Message not available".

#### Scenario: Original shown

- **GIVEN** a chat panel showing a reply of `bob` and, higher up, its original
- **WHEN** a participant uses the quote
- **THEN** the panel scrolls to the original and highlights it for a moment

#### Scenario: Original in history not loaded yet

- **GIVEN** a meeting of a room that saves its chat where `message-1` to `message-50` were sent and `bob` then replied to `message-2`, and a participant whose panel shows the last 20 messages
- **WHEN** they use the quote of `bob`'s reply
- **THEN** the panel loads earlier messages until it shows `message-2`, scrolls to it and highlights it

#### Scenario: Original that is not in the history

- **GIVEN** a meeting of a room that saves its chat whose history holds a reply of `bob` whose `replyTo` names a message in no page of the history (as a modified client can send)
- **WHEN** a participant who joins later uses the quote of that reply
- **THEN** the panel loads the earlier messages and, once no earlier page is left, the quote reads "Message not available"

### Requirement: What a reply carries

A reply SHALL carry `replyTo`, the `messageId` and the sender's `participantIdentity` of the message it answers, without a copy of its text, in the `chatMessageReceived` webhook and event, in `chatMessageUpdated` and in the history (see the typings and the OpenAPI). In a meeting that saves its chat the server SHALL store it with the message, whether or not the original is stored. A deleted reply SHALL keep no `replyTo`.

#### Scenario: Webhook of a reply

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat, where `alice` sent `shall we meet on Monday?`
- **WHEN** `bob` replies to it with `yes, at ten`
- **THEN** one `chatMessageReceived` webhook is delivered whose `data.replyTo` holds the `messageId` of `alice`'s message and her `participantIdentity`, and no copy of its text

#### Scenario: Event of a reply

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room that does not save its chat
- **WHEN** another participant replies to a message
- **THEN** the host receives `chatMessageReceived` with `replyTo` naming the original

#### Scenario: Joining after a reply

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting` where `bob` replied to a message of `alice`
- **WHEN** `carol` joins and opens the chat panel
- **THEN** she sees `bob`'s reply with the quote of `alice`'s message

#### Scenario: Original never stored

- **GIVEN** a meeting that saves its chat where `alice` sent `pending` and left before it was stored, and `bob` replied to it
- **WHEN** `carol` joins and uses the quote of `bob`'s reply
- **THEN** the history holds `bob`'s reply and, once no earlier message is left to load, the quote reads "Message not available"

#### Scenario: Deleted reply

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a meeting of a room that saves its chat where `bob` replied to a message
- **WHEN** `bob` deletes his reply
- **THEN** the `chatMessageDeleted` webhook carries no `replyTo`, and a participant who joins sees the deleted line without a quote

## MODIFIED Requirements

### Requirement: Actions on a message

Each message of the chat panel SHALL offer its actions in a bar shown while the pointer is over it, with a button that opens a menu. A long press on a touch screen SHALL open the same bar and menu, and a message with the keyboard focus SHALL offer a button that opens the menu. The bar and the menu SHALL offer Reply while the participant holds `chatWrite`, never on a system message (`Replying to a message`). The menu SHALL offer Copy on every message, which copies its text, Edit on the messages of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join) while they hold `chatWrite` (`Editing one's own message`), and Delete on their own messages sent with their current identity while they hold `chatWrite`, and on any other while they also hold `chatAdmin`, never on a system message (`Deleting a message`); the meeting's notices and deleted messages SHALL offer none. The bar SHALL offer the reactions only to a participant holding `chatWrite`, and never on a system message.

#### Scenario: Pointer over another participant's message

- **GIVEN** a participant holding `chatRead` and `chatWrite` but not `chatAdmin` with the chat panel open
- **WHEN** they move the pointer over a message of another participant
- **THEN** the message shows its action bar with Reply, the reactions and the button that opens the menu
- **AND** the menu offers Reply and Copy, and neither Edit nor Delete

#### Scenario: Own message

- **GIVEN** a participant holding `chatRead` and `chatWrite` with the chat panel open
- **WHEN** they open the menu of a message of their own
- **THEN** the menu offers Reply, Edit, Copy and Delete

#### Scenario: Another participant's message with chatAdmin

- **GIVEN** a participant holding `chatRead`, `chatWrite` and `chatAdmin` with the chat panel open
- **WHEN** they open the menu of a message of another participant
- **THEN** the menu offers Reply, Copy and Delete, and not Edit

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

### Requirement: chatSendMessage command

The embedded command `chatSendMessage(message)` SHALL send `message.text` to the meeting's chat as the local participant, exactly as if they typed it, gated by `chatWrite` (execution rules in `embedded-api`), as a reply to the message the chat shows with `message.replyTo.messageId` when it is given. A blank text or one longer than 500 characters SHALL be rejected with a console warning, and so SHALL the command in a room whose chat is disabled, for a participant without `chatRead`, and with a `replyTo` naming no shown message, two of them, a system or a deleted one.

#### Scenario: Host sends a message

- **GIVEN** an embedded participant holding `chatWrite` who has joined the meeting
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** every participant holding `chatRead` sees `hello` from that participant
- **AND** the host receives `chatMessageReceived` for it

#### Scenario: Host sends a reply

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatSendMessage({ text: 'yes, at ten', replyTo: { messageId } })` with its `messageId`
- **THEN** every participant holding `chatRead` sees `yes, at ten` with a quote of that message
- **AND** the host receives `chatMessageReceived` whose `replyTo` holds that `messageId` and its sender's `participantIdentity`

#### Scenario: Reply to an unknown message

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with a `replyTo` whose `messageId` the chat does not show
- **THEN** the command is rejected with a console warning and nobody receives a message

#### Scenario: Reply to a system message

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a system message
- **WHEN** the host calls `chatSendMessage` with a `replyTo` naming it
- **THEN** the command is rejected with a console warning and nobody receives a message

#### Scenario: Command without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** the command is rejected and nobody receives a message

#### Scenario: Text too long

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with a text of 501 characters
- **THEN** the command is rejected with a console warning and nobody receives a message
