# meeting-chat Delta

## MODIFIED Requirements

### Requirement: Sending messages

A participant who can write SHALL send a message with the send button or the Enter key, and, in a meeting wider than 790 px, the input SHALL show the hint "Press Enter to send". A message SHALL be at most 500 characters, counted as UTF-16 code units in the browser and the server alike (👍 counts 2), consecutive spaces SHALL collapse into one, and a message that is empty or only a space SHALL NOT be sent unless it carries files (`chat-files`). From 450 characters the input SHALL show the characters used as "N / 500", in red at 500.

#### Scenario: Enter sends

- **GIVEN** a participant typing `hello` in the chat input
- **WHEN** they press Enter
- **THEN** the message is sent and the input is cleared

#### Scenario: Send hint

- **GIVEN** a participant who can write, in a meeting 1280 px wide
- **WHEN** they open the chat panel
- **THEN** the hint "Press Enter to send" shows under the input

#### Scenario: Blank message

- **GIVEN** a participant whose chat input holds only a space
- **WHEN** they press send
- **THEN** no message is sent

#### Scenario: Length limit

- **GIVEN** a participant typing in the chat input
- **WHEN** they reach 500 characters
- **THEN** the input accepts no more characters and shows `500 / 500` in red

#### Scenario: Characters used

- **GIVEN** a participant whose chat input holds 449 characters, with no counter shown
- **WHEN** they type one more
- **THEN** the input shows `450 / 500`

#### Scenario: An emoji counts its units

- **GIVEN** a participant whose chat input holds 450 characters
- **WHEN** they type 👍
- **THEN** the input shows `452 / 500`

### Requirement: Saving the room's chat

While a room has `config.chat.enabled` and `config.chat.persist` true and `config.e2ee.enabled` false, the server SHALL store every chat message of its meetings with its date (`One date per message`), under the settings the room had when each began. A message over 500 characters, or one that is empty or only whitespace and carries no files (`chat-files`), SHALL be confirmed to its sender without being stored; one without the interface's message id SHALL be dropped. `config.chat.persist` SHALL be a boolean (`422` otherwise), `false` in earlier rooms.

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

### Requirement: Actions on a message

Each message of the chat panel SHALL offer its actions in a bar shown while the pointer is over it, with a button that opens a menu. A long press on a touch screen SHALL open the same bar and menu, and a message with the keyboard focus SHALL offer a button that opens the menu. The bar and the menu SHALL offer Reply while the participant holds `chatWrite`, never on a system message (`Replying to a message`). The menu SHALL offer Copy on every message with text, which copies it, Edit on the messages of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join) while they hold `chatWrite` (`Editing one's own message`), and Delete on their own messages sent with their current identity while they hold `chatWrite`, and on any other while they also hold `chatAdmin`, never on a system message (`Deleting a message`); the meeting's notices and deleted messages SHALL offer none. A message with no action to offer SHALL show neither bar nor menu. The bar SHALL offer the reactions only to a participant holding `chatWrite`, and never on a system message.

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

#### Scenario: Message with only files, read-only participant

- **GIVEN** a participant holding `chatRead` but not `chatWrite`
- **WHEN** they move the pointer over a message with files and no text
- **THEN** no action bar is shown

#### Scenario: Message with only files

- **GIVEN** a participant holding `chatRead` and `chatWrite` whose chat shows a message of their own with files and no text
- **WHEN** they open its menu
- **THEN** it offers Reply, Edit and Delete, and not Copy

### Requirement: The chat panel says whether messages are saved

Above the messages, the chat panel SHALL say "Messages in this room will be saved" in a meeting of a room that saves its chat, whatever its `chat.history`, and "Messages are removed when the meeting ends" in a meeting of a room that does not, or "Messages and files are removed when the meeting ends" where `config.file.enabled` is `true` (`chat-files`). An encrypted meeting SHALL show the notice of `Chat in encrypted meetings` instead.

#### Scenario: Room that saves its chat

- **GIVEN** a meeting of a room with `config.chat.persist` true and `chat.history` `none`
- **WHEN** a participant opens the chat panel
- **THEN** the panel says "Messages in this room will be saved"
- **AND** it does not say that messages are removed when the meeting ends

#### Scenario: Room that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` and `config.file.enabled` false
- **WHEN** a participant opens the chat panel
- **THEN** the panel says "Messages are removed when the meeting ends"

#### Scenario: Room with files that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` false and `config.file.enabled` true
- **WHEN** a participant opens the chat panel
- **THEN** the panel says "Messages and files are removed when the meeting ends"
