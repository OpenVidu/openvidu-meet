## MODIFIED Requirements

### Requirement: Chat in encrypted meetings

In a room with end-to-end encryption enabled, participants' chat messages SHALL be encrypted with the meeting's encryption key, the server SHALL store none of them, the files they carry SHALL be encrypted too and stored only until the meeting ends (`chat-files`), and the panel SHALL say "End-to-end encrypted. Only people in this meeting can read these messages and files. They are not saved when it ends". A participant whose key differs SHALL NOT receive the others' messages nor they theirs. System messages come from the server unencrypted and reach every participant holding `chatRead`, whatever their key (`Who receives a system message and how it shows`). Encryption itself is defined in `meeting-media`.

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

#### Scenario: Encryption notice

- **GIVEN** an encrypted room
- **WHEN** a participant opens the chat panel
- **THEN** it says "End-to-end encrypted. Only people in this meeting can read these messages and files. They are not saved when it ends"

### Requirement: What the moderators chat says about itself

Above its messages, the moderators chat SHALL say "Only moderators read this chat. Messages will be saved" in a room that saves its chat, "Only moderators read this chat. It is deleted when the meeting ends" in one that does not, and "End-to-end encrypted. Only the moderators of this meeting can read these messages and files. They are not saved when it ends" in an encrypted one. With no message it SHALL say "No messages yet" and "Only the moderators of this meeting write here".

#### Scenario: Room that saves its chat

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a moderator opens the moderators chat
- **THEN** it says "Only moderators read this chat. Messages will be saved"

#### Scenario: Room that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` false where nothing was sent
- **WHEN** a moderator opens the moderators chat
- **THEN** it says "Only moderators read this chat. It is deleted when the meeting ends", "No messages yet" and "Only the moderators of this meeting write here"

#### Scenario: Encrypted room

- **GIVEN** a meeting of an encrypted room
- **WHEN** a moderator opens the moderators chat
- **THEN** it says "End-to-end encrypted. Only the moderators of this meeting can read these messages and files. They are not saved when it ends"
