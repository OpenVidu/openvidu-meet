## ADDED Requirements

### Requirement: Who is typing in a chat

While a participant types a new message or a reply in a chat, the other participants who have that chat open SHALL see above its input, or above the read-only notice when they do not hold `chatWrite`, that they are typing: "Lucia is typing" for one, "Ana and Marcos are typing" for two, in the order they started, and "Several people are typing" for three or more. A participant SHALL never see themselves in it.

#### Scenario: One person types

- **GIVEN** two participants, Lucia and Marcos, with the chat with everyone open
- **WHEN** Lucia types `hel` in the input
- **THEN** Marcos sees "Lucia is typing" above his input, and Lucia sees no notice

#### Scenario: Two and three people type

- **GIVEN** a participant with the chat open
- **WHEN** Ana starts typing and then Marcos does
- **THEN** they see "Ana and Marcos are typing"
- **AND** when Lucia starts typing too, they see "Several people are typing"

#### Scenario: Joining while someone types

- **GIVEN** a participant who keeps typing a long message
- **WHEN** another one joins the meeting and opens the chat
- **THEN** within 3 seconds they see that the first one is typing

#### Scenario: Read-only participant

- **GIVEN** a participant holding `chatRead` but not `chatWrite` with the chat open
- **WHEN** Lucia types in it
- **THEN** they see "Lucia is typing" above the read-only notice

### Requirement: The typing notice does not disturb

The typing notice SHALL NOT move the messages, play a sound, count as unread, be announced by screen readers or show with the chat panel closed. It SHALL NOT be saved, nor reach the host application or the webhooks. Writing in the reply field of a mention notice SHALL count as typing in the chat of that mention, and editing a message SHALL show nothing to the others, also when the edit starts while they were typing a new message.

#### Scenario: Chat panel closed

- **GIVEN** a participant with the chat panel closed
- **WHEN** another participant types in the chat
- **THEN** nothing shows or sounds, and the unread count of the chat button does not change

#### Scenario: Replying from a mention notice

- **GIVEN** a participant with the chat panel closed and a mention notice of Lucia on screen
- **WHEN** they type in its reply field
- **THEN** Lucia, with the chat open, sees that they are typing

#### Scenario: Editing a message

- **GIVEN** two participants with the chat open
- **WHEN** one edits a message they sent
- **THEN** the other sees no typing notice

#### Scenario: Starting an edit while typing

- **GIVEN** Marcos seeing "Lucia is typing"
- **WHEN** Lucia starts editing a message she sent
- **THEN** the notice goes away without waiting

### Requirement: When the typing notice goes away

The notice of a participant SHALL go away for the others as soon as their message arrives, when they empty the input, when they close the chat or go back to the list of chats, when the mention notice they were replying from closes, when they have not typed for 5 seconds and when they leave the meeting. Typing again SHALL bring it back. Text left unsent in the input SHALL NOT keep it, and a text of only spaces SHALL count as an empty input.

#### Scenario: The message is sent

- **GIVEN** Marcos seeing "Lucia is typing"
- **WHEN** Lucia sends her message
- **THEN** Marcos sees the message and no notice

#### Scenario: The input is emptied

- **GIVEN** Marcos seeing "Lucia is typing"
- **WHEN** Lucia deletes all the text of the input
- **THEN** the notice goes away without waiting

#### Scenario: A pause

- **GIVEN** Marcos seeing "Lucia is typing"
- **WHEN** Lucia leaves `hello` in the input without touching it for 5 seconds
- **THEN** the notice goes away
- **AND** when she types again, it comes back

#### Scenario: Closing the chat

- **GIVEN** Marcos seeing "Lucia is typing"
- **WHEN** Lucia closes the chat panel with text in the input
- **THEN** the notice goes away without waiting

#### Scenario: Closing a mention notice

- **GIVEN** Lucia seeing that Marcos types in the reply field of a mention notice
- **WHEN** he closes it without sending
- **THEN** the notice of typing goes away without waiting

#### Scenario: Pauses shorter than 5 seconds

- **GIVEN** Marcos seeing "Lucia is typing"
- **WHEN** Lucia goes on typing with pauses of 4 seconds
- **THEN** the notice stays without going away in any of them

### Requirement: A typing notice does not get stuck

If nothing more arrives from a participant who was typing, because their connection was lost or they can no longer write in the chat, their typing notice SHALL go away for the others within 6 seconds.

#### Scenario: The connection is lost

- **GIVEN** Marcos seeing "Lucia is typing"
- **WHEN** Lucia's network goes down
- **THEN** Marcos stops seeing the notice within 6 seconds

### Requirement: Who sees the typing notice

The typing notice of a chat SHALL come only from participants who can write in that chat (`chatWrite`, and the moderator role in the moderators chat) and reach only those who can read it (`chatRead`, and that role in the moderators chat), in encrypted meetings too. Each chat SHALL have its own: typing in one SHALL show nothing in the other.

#### Scenario: A moderator types in the moderators chat

- **GIVEN** two moderators and a speaker, all with the chat panel open
- **WHEN** one moderator types in the moderators chat
- **THEN** the other moderator sees it in that chat and not in the chat with everyone
- **AND** the speaker's browser receives nothing about it

#### Scenario: Encrypted meeting

- **GIVEN** an encrypted meeting with two moderators and a speaker
- **WHEN** one moderator types in the moderators chat and then in the chat with everyone
- **THEN** the other moderator sees both notices, each in its chat, and the speaker only the second

#### Scenario: Without permission to read the chat

- **GIVEN** a participant without `chatRead`
- **WHEN** another participant types in the chat
- **THEN** the first one's browser receives nothing about it

## MODIFIED Requirements

### Requirement: List of chats

Opening the chat panel SHALL show a participant who reads both chats a list: the chat with everyone and then the moderators chat, labelled "Moderators only", each with its last message, or who is typing in it while someone is, the time of that message and its unread count. Opening one SHALL clear only its count and show a back arrow to the list with the unread count of the other. The chat button SHALL count the unread messages of both. A participant who reads only the chat with everyone SHALL go straight to it, with no list or arrow to one.

#### Scenario: Opening the panel as a moderator

- **GIVEN** a moderator with one unread message in the chat with everyone and two in the moderators chat
- **WHEN** they look at the chat button and open the chat panel
- **THEN** the button shows 3, and the list shows each chat with the sender, text and time of its last message and its count, 1 and 2

#### Scenario: Inside a chat

- **GIVEN** that moderator with the list open
- **WHEN** they open the moderators chat
- **THEN** its messages show under "Moderators" and "Moderators only", and the back arrow shows 1
- **AND** using the arrow shows the list, with no unread count in the moderators chat

#### Scenario: Opening the panel as a speaker

- **GIVEN** a speaker holding `chatRead`
- **WHEN** they open the chat panel
- **THEN** it shows the chat with everyone, with no list and no back arrow to one

#### Scenario: Opening the panel again

- **GIVEN** a moderator who closed the chat panel inside the moderators chat
- **WHEN** they open it with the chat button
- **THEN** it shows the list

#### Scenario: Rows without a participant's message

- **GIVEN** a moderator in a meeting where nobody wrote in the chat with everyone and the last message of the moderators chat is a system one
- **WHEN** they open the list
- **THEN** the first row reads "No messages yet" and the second shows the system message's text without a name

#### Scenario: A message arrives with the list open

- **GIVEN** a moderator with the list open
- **WHEN** another moderator sends `two minutes left` in the moderators chat
- **THEN** its row shows `two minutes left` and one more unread message, with no notice and no sound

#### Scenario: Someone types with the list open

- **GIVEN** a moderator with the list open, whose chat with everyone has `Can you see my screen?` as its last message and 2 unread
- **WHEN** a participant named Lucia starts typing in the chat with everyone
- **THEN** its row reads "Lucia is typing" in place of that message, with the same time and count
- **AND** when Lucia stops, the row reads the last message again
