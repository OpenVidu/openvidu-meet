## ADDED Requirements

### Requirement: The chat panel says whether messages are saved

Above the messages, the chat panel SHALL say "Messages in this room will be saved" in a meeting of a room that saves its chat, whatever its `chat.history`, and "Messages are removed when the meeting ends" in a meeting of a room that does not. An encrypted meeting SHALL show the notice of `Chat in encrypted meetings` instead.

#### Scenario: Room that saves its chat

- **GIVEN** a meeting of a room with `config.chat.persist` true and `chat.history` `none`
- **WHEN** a participant opens the chat panel
- **THEN** the panel says "Messages in this room will be saved"
- **AND** it does not say that messages are removed when the meeting ends

#### Scenario: Room that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` false
- **WHEN** a participant opens the chat panel
- **THEN** the panel says "Messages are removed when the meeting ends"

### Requirement: Loading earlier messages is shown

While the chat panel loads a page of earlier messages, it SHALL show "Loading earlier messages" above the messages already shown, and SHALL remove it once the page is shown or cannot be loaded.

#### Scenario: Scrolling up into the history

- **GIVEN** a meeting of a room that saves its chat with more than 20 saved messages, whose server answers the next page slowly
- **WHEN** a participant scrolls to the top of the chat panel
- **THEN** "Loading earlier messages" shows at the top of the list
- **AND** it disappears when the earlier messages are shown

#### Scenario: Earlier messages cannot be loaded

- **GIVEN** a meeting of a room that saves its chat with more than 20 saved messages, whose server fails the next page
- **WHEN** a participant scrolls to the top of the chat panel
- **THEN** "Loading earlier messages" disappears and no error is shown

### Requirement: Empty chat panel

In a meeting of a room that saves its chat, a chat panel with no message to show, once its history has loaded or could not be loaded, SHALL say "No messages yet" and, unless `chat.history` is `none`, SHALL add "What is written here will be seen by people who join later".

#### Scenario: Empty panel of a room that saves its chat

- **GIVEN** a meeting of a room that saves its chat, with `chat.history` `current_meeting`, where nothing was sent
- **WHEN** a participant opens the chat panel
- **THEN** the panel says "No messages yet" and "What is written here will be seen by people who join later"

#### Scenario: Empty panel with no earlier messages

- **GIVEN** a meeting of a room that saves its chat, with `chat.history` `none`, where nothing was sent
- **WHEN** a participant opens the chat panel
- **THEN** the panel says "No messages yet" and nothing about who will see what is written

### Requirement: New messages while reading earlier ones

With the chat panel open and scrolled to its end, a new message SHALL keep the list at its end. Scrolled up, a message from another participant SHALL NOT move the list: a button SHALL count the messages received since, and using it, or scrolling to the end, SHALL show the newest message and remove the button. A message the participant sends SHALL scroll to the end.

#### Scenario: Scrolled up when a message arrives

- **GIVEN** a participant with the chat panel open, scrolled up to an earlier message
- **WHEN** another participant sends two messages
- **THEN** the list stays where the participant scrolled and a button reads "2 new messages"
- **AND** using the button shows the newest message and removes the button

#### Scenario: At the end when a message arrives

- **GIVEN** a participant with the chat panel open at the newest message
- **WHEN** another participant sends a message
- **THEN** the list shows that message and no button appears

#### Scenario: Sending while scrolled up

- **GIVEN** a participant with the chat panel open, scrolled up to an earlier message
- **WHEN** they send `hello`
- **THEN** the list scrolls to show `hello`

### Requirement: Chat panel on a phone

In a meeting 790 px wide or narrower, the chat panel SHALL take the full width above the meeting toolbar and offer a back arrow, in place of the close button, that closes it and returns to the meeting.

#### Scenario: Opening the chat on a phone

- **GIVEN** a participant in a meeting 390 px wide
- **WHEN** they open the chat panel
- **THEN** the panel takes the full width with a back arrow in its header
- **AND** using the back arrow closes the panel and shows the meeting

## RENAMED Requirements

- FROM: `### Requirement: Meetings are separated by a date chip`
- TO: `### Requirement: Meetings are separated by a dated divider`

## MODIFIED Requirements

### Requirement: Sending messages

A participant who can write SHALL send a message with the send button or the Enter key, and, in a meeting wider than 790 px, the input SHALL show the hint "Press Enter to send". A message SHALL be at most 500 characters, consecutive spaces SHALL collapse into one, and a message that is empty or only a space SHALL NOT be sent.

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
- **THEN** the input accepts no more characters

### Requirement: Chat in encrypted meetings

In a room with end-to-end encryption enabled, chat messages SHALL be encrypted with the meeting's encryption key, the server SHALL store none of them, and the panel SHALL say "End-to-end encrypted. Only people in this meeting can read these messages. They are not saved when it ends". A participant whose key differs SHALL NOT receive the others' messages nor they theirs. Encryption itself is defined in `meeting-media`.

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

### Requirement: Meetings are separated by a dated divider

With `chat.history` `all_meetings`, the chat panel SHALL show above the messages of each meeting a centered line divider labelled "Today", "Yesterday" or "Meeting of" and the meeting's start date in the interface language; when two meetings shown started on the same day, their dividers SHALL add each one's start time. The current meeting SHALL have its divider when the messages of an earlier meeting are shown above it.

#### Scenario: Two meetings on different days

- **GIVEN** a room with `chat.history` `all_meetings` whose meeting of 11 November exchanged `hello`, and a meeting today where `hi` was sent
- **WHEN** a participant joins today's meeting and scrolls up
- **THEN** `hello` is under a divider reading "Meeting of Nov 11" and `hi` under a divider reading "Today"

#### Scenario: Two meetings on the same day

- **GIVEN** a room with `chat.history` `all_meetings` whose meeting earlier today, started at 10:00, exchanged `hello`, and a meeting started at 16:30 today where `hi` was sent
- **WHEN** a participant joins the second meeting
- **THEN** `hello` is under a divider reading "Today" with 10:00 and `hi` under a divider reading "Today" with 16:30

#### Scenario: Only the current meeting shown

- **GIVEN** a meeting of a room with `chat.history` `current_meeting` where `hi` was sent
- **WHEN** a participant joins it
- **THEN** the chat panel shows `hi` and no divider

### Requirement: Messages last only the meeting

In a room that does not save its chat (`config.chat.persist` false, chat disabled or end-to-end encryption enabled), chat messages SHALL exist only among the participants of the meeting: a participant who joins later SHALL NOT see earlier messages, and the next meeting a participant enters SHALL start with an empty chat. What the chat panel says about it is defined in `The chat panel says whether messages are saved`. Whatever the room, chat messages SHALL be exposed through no public REST operation, webhook or embedded event.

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

### Requirement: History is loaded 20 messages at a time

The chat panel SHALL show the last 20 messages of the history `chat.history` allows on joining and load earlier ones, 20 at a time, as the participant scrolls up or while the list is too short to scroll, in the order the server stored them, which keeps the order each sender sent theirs in; with `all_meetings` the loading SHALL continue into earlier meetings until the room's first saved message. When the history cannot be loaded, the panel SHALL show the live messages and no error.

#### Scenario: Earlier messages on scrolling up

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where 30 messages were sent, `message-1` to `message-30`
- **WHEN** a participant joins and opens the chat panel
- **THEN** the panel shows `message-11` to `message-30`
- **AND** scrolling to the top adds `message-1` to `message-10` above them, in order, and the list stays where the participant scrolled

#### Scenario: Scrolling into an earlier meeting

- **GIVEN** a room with `chat.history` `all_meetings` whose previous meeting saved `old-1` to `old-15`, and whose current meeting saved `new-1` to `new-10`
- **WHEN** a participant joins the current meeting and scrolls to the top until nothing more loads
- **THEN** the panel shows `old-1` to `old-15` under the previous meeting's divider, followed by `new-1` to `new-10` under the current meeting's divider

#### Scenario: History unavailable

- **GIVEN** a meeting of a room that saves its chat whose server cannot read its history
- **WHEN** a participant joins and another participant then sends `hello`
- **THEN** the chat panel shows `hello` and no error

## REMOVED Requirements

### Requirement: Open chat follows the conversation

**Reason**: Replaced by `New messages while reading earlier ones`: with a saved history, jumping to the newest message took the participant away from what they were reading.

**Migration**: None; the panel keeps following the conversation while it is at its end.
