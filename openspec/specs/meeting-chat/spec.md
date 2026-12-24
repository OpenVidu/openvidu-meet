# Meeting Chat Specification

## Purpose

Text chat between the participants of a meeting: who can read it, who can write in it, how messages are
delivered and shown, who sees that someone is typing, how participants react to its messages, reply to them, mention participants or the whole meeting in them, write with emoji, edit their own and delete them, how the moderators read a chat of their own and move between the two chats, and how a room turns it off. Participants and the room managers who decide what each
role may do rely on it.

Surfaces: the meeting's chat panel and its toolbar button, the room config fields `chat.enabled`,
`chat.persist` and `chat.history` (`roomCreate`, `roomUpdateConfig`, `roomGetConfig`;
`meet-ce/backend/openapi/rooms/`) with their toggle and question in the console room wizard, and the permissions
`chatRead`, `chatWrite` and `chatAdmin` (deprecated `canReadChat` and `canWriteChat` until 3.12.0, see `permissions`), the public
REST operations `chatSendSystemMessage` (`meet-ce/backend/openapi/meetings/`), `chatListMessages` and `chatDeleteMessage`
(`meet-ce/backend/openapi/rooms/`), the embedded commands `chatSendMessage`, `chatAddReaction`, `chatRemoveReaction`, `chatEditMessage` and `chatDeleteMessage`, the webhooks and embedded events
`chatMessageReceived`, `chatMessageReactionsChanged`, `chatMessageUpdated` and `chatMessageDeleted`; the internal `chatListMeetingMessages` serves a room's saved history to
the meeting interface. The files a message carries, and what they add to its webhooks, events and history, belong to `chat-files`. Documented in openvidu.io
`docs/meet/features/meetings/chat.md`, `docs/meet/features/meetings/configuration.md`, `docs/meet/features/rooms/access.md`,
`docs/meet/features/rooms/management.md`, `docs/meet/features/meetings/e2e-encryption.md` and, for filtering the webhooks by `channel`, `docs/meet/embedded/reference/webcomponent.md`, `docs/meet/embedded/reference/webhooks.md`.

## Requirements

### Requirement: Room chat switch

A room's `config.chat.enabled` SHALL turn the chat on or off for every participant of its meetings, whatever their permissions, and SHALL default to `true` when a room is created without it. When it can be changed is defined in `room-config`.

#### Scenario: Room created without chat config

- **GIVEN** a room created through `roomCreate` without `config.chat`
- **WHEN** its config is read with `roomGetConfig`
- **THEN** `chat.enabled` is `true`

#### Scenario: Chat disabled

- **GIVEN** a room with `config.chat.enabled` false
- **WHEN** a moderator holding `chatRead` and `chatWrite` joins its meeting
- **THEN** the toolbar shows no chat button and no chat panel can be opened

### Requirement: Reading the chat needs chatRead

In a room whose chat is enabled, the meeting SHALL show the chat button and the chat panel only to participants holding `chatRead`, and SHALL NOT show messages, new-message notices or unread counts to anyone else, `chatWrite` notwithstanding.

#### Scenario: Participant with chatRead

- **GIVEN** a room with chat enabled and an identified guest holding `chatRead`
- **WHEN** they join the meeting
- **THEN** the toolbar shows the chat button

#### Scenario: Participant without chatRead

- **GIVEN** a room with chat enabled and an identified guest with `chatRead` false and `chatWrite` true
- **WHEN** they join the meeting and another participant sends a message
- **THEN** they see no chat button, no chat panel and no notice of the message

### Requirement: Read-only chat without chatWrite

A participant holding `chatRead` but not `chatWrite` SHALL see the chat read-only: the messages are shown and, in place of the message input, a notice says they cannot send messages.

#### Scenario: Read-only participant opens the chat

- **GIVEN** an identified guest with `chatRead` true and `chatWrite` false
- **WHEN** they open the chat panel
- **THEN** the panel shows the messages and the read-only notice, and no input or send button

### Requirement: Server enforcement of chatWrite

The server SHALL let a participant publish chat messages to the media server only when they hold both `chatRead` and `chatWrite` and the room's `config.chat.enabled` is `true`, so a client that bypasses the interface cannot send messages without them, nor write into a chat it cannot read; receiving is not affected. A promotion, a demotion or a permission change during the meeting SHALL keep this rule.

#### Scenario: Join token without chatWrite

- **GIVEN** an identified guest with `chatWrite` false
- **WHEN** they join the meeting
- **THEN** their media server grant does not allow publishing data, and a message they try to send directly is rejected by the media server

#### Scenario: Join token with chatWrite

- **GIVEN** an identified guest with `chatRead` and `chatWrite` true
- **WHEN** they join the meeting
- **THEN** their media server grant allows publishing data

#### Scenario: Join token with chatWrite but without chatRead

- **GIVEN** an identified guest with `chatWrite` true and `chatRead` false
- **WHEN** they join the meeting and a modified client sends a chat message
- **THEN** their media server grant does not allow publishing data and no participant receives the message

#### Scenario: Chat disabled in the room

- **GIVEN** a room with `config.chat.enabled` false
- **WHEN** a moderator holding `chatWrite` joins its meeting and a modified client sends a chat message
- **THEN** their media server grant does not allow publishing data and no participant receives the message

#### Scenario: Promotion in a room without chat

- **GIVEN** a room with `config.chat.enabled` false and a speaker in its meeting
- **WHEN** a moderator promotes the speaker
- **THEN** the promoted participant's media server grant still does not allow publishing data

### Requirement: Permission changes apply during the meeting

When a participant's `chatRead` or `chatWrite` changes during the meeting, through a room member update or a promotion to moderator or demotion, the chat SHALL follow without rejoining: the chat button and panel appear or disappear, the input switches to or from read-only, and the media server grant follows `chatRead` and `chatWrite`.

#### Scenario: chatWrite revoked

- **GIVEN** an identified guest with the chat panel open and `chatWrite` true
- **WHEN** a room manager updates the member with `chatWrite` false
- **THEN** the panel turns read-only and the media server rejects further messages from them

#### Scenario: chatRead revoked

- **GIVEN** an identified guest in the meeting with `chatRead` and `chatWrite` true
- **WHEN** a room manager updates the member with `chatRead` false
- **THEN** the chat button disappears and the media server rejects further messages from them

#### Scenario: chatRead granted

- **GIVEN** an identified guest in the meeting with `chatRead` false
- **WHEN** a room manager updates the member with `chatRead` true
- **THEN** the chat button appears without the participant leaving the meeting

#### Scenario: Promotion grants writing

- **GIVEN** a speaker without `chatWrite` in a room whose moderator role holds `chatRead` and `chatWrite`
- **WHEN** a moderator promotes them
- **THEN** they can send messages from the chat panel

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

### Requirement: Delivery and display

A sent message SHALL reach, through the media server, only the participants of the meeting who hold `chatRead` when it is sent, in the order it was sent, so a participant without `chatRead` does not receive it even with a client that bypasses the interface. In a room that saves its chat (`Saving the room's chat`) it SHALL also reach the server, in that order, through the sender's saving connection (`Saving connection of a participant`). In a room that saves its chat and whose `chat.history` is not `none`, it SHALL also reach those who start holding `chatRead` while it is unconfirmed (`Messages still being saved reach those who join`). It SHALL be shown labelled with the sender's display name; the sender sees it labelled as their own. Addresses in a message SHALL be shown as links.

#### Scenario: Receiving a message

- **GIVEN** two participants in a meeting, `sender` and `receiver`
- **WHEN** `sender` sends `hello from sender`
- **THEN** `receiver` sees that message labelled `sender`
- **AND** `sender` sees it labelled as their own

#### Scenario: Several messages in a row

- **GIVEN** a participant in a meeting
- **WHEN** they send `message-1`, `message-2` and `message-3` quickly
- **THEN** every participant sees them in that order

#### Scenario: Link in a message

- **GIVEN** a participant in a meeting
- **WHEN** they send `demos.openvidu.io`
- **THEN** the message shows it as a link

#### Scenario: Participant without chatRead

- **GIVEN** a meeting with a participant whose permissions deny `chatRead`, connected with a client that bypasses the interface
- **WHEN** another participant sends a message
- **THEN** the media server does not deliver the message to that participant

#### Scenario: chatRead granted during the meeting

- **GIVEN** a participant in a meeting of a room that does not save its chat, whose `chatRead` was just granted
- **WHEN** another participant sends a message afterwards
- **THEN** the participant receives and sees it, and does not see the messages sent before the grant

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

### Requirement: New-message notice

While the chat panel is closed, a message from another participant SHALL raise a notice naming the sender with an action that opens the chat, play a sound and add to the unread count on the chat button; a message that mentions the participant SHALL raise the notice of `Mention notice` instead. A newer message SHALL replace the notice on screen, but for a mention notice: while one is on screen, a newer message that does not mention the participant, a system message included, SHALL raise no notice and no sound and only add to the unread count (`How long a mention notice stays`). Opening the panel SHALL clear the unread count. The participant's own messages, sent from a mention notice or by `chatSendMessage` with the panel closed, SHALL NOT add to it. Messages loaded from the history, received while the connection was lost in a room that saves its chat and whose `chat.history` is not `none` until its history reloads, received before the participant's chat appeared, or forwarded while unconfirmed (`What a participant who joins sees`, `Messages still being saved reach those who join`) are not new messages.

#### Scenario: Message with the panel closed

- **GIVEN** a participant with the chat panel closed
- **WHEN** another participant sends a message
- **THEN** a notice names the sender and offers to open the chat
- **AND** using it opens the chat panel showing the message

#### Scenario: No messages yet

- **GIVEN** a participant who has just joined a meeting without messages
- **WHEN** the meeting is shown
- **THEN** the chat button shows no unread count

#### Scenario: Mention instead of the notice

- **GIVEN** a participant with the chat panel closed
- **WHEN** another participant sends a message that mentions them
- **THEN** only the mention notice is raised for it

#### Scenario: Own message with the panel closed

- **GIVEN** an embedded participant with the chat panel closed and an unread count of 2
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** the unread count stays at 2 and the host receives `chatMessageReceived` for it

### Requirement: Typing in the chat does not trigger shortcuts

Keys typed in the chat input SHALL go to the message and SHALL NOT trigger the meeting's keyboard shortcuts.

#### Scenario: Typing letters bound to shortcuts

- **GIVEN** a participant with the chat panel open
- **WHEN** they type `hello there 1` in the chat input
- **THEN** the input holds `hello there 1`
- **AND** the `R` and `E` keys neither raised their hand nor opened the reaction picker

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

### Requirement: chatRead holds in encrypted meetings

In a room with end-to-end encryption enabled, a sent message SHALL reach, through the media server, only the participants of the meeting who hold `chatRead` when it is sent, exactly as in a room without encryption. A participant without `chatRead` SHALL receive nothing even though they hold the meeting's key.

#### Scenario: Participant without chatRead in an encrypted room

- **GIVEN** an encrypted room whose speaker role denies `chatRead`, with a moderator and a speaker in the meeting
- **WHEN** the moderator sends a message
- **THEN** the speaker's client receives no message

#### Scenario: Participant with chatRead in an encrypted room

- **GIVEN** an encrypted room with two participants holding `chatRead` and the same key
- **WHEN** one sends a message
- **THEN** the other sees it in clear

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

### Requirement: What a participant who joins sees

In a meeting of a room that saves its chat, a participant holding `chatRead` who joins, reloads, reconnects or is granted it during the meeting SHALL find in the chat panel, before newer messages and each once, the stored messages `chat.history` allows: none with `none` (`No earlier messages`), the current meeting's with `current_meeting`, and the room's earlier meetings' too with `all_meetings`. With `current_meeting` or `all_meetings`, loaded messages, and those received while the connection was lost until the history reloads, are not new messages (`New-message notice`): they SHALL NOT raise a notice, play a sound or add to the unread count.

#### Scenario: Late joiner

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `alice` sent `hello` and `bob` sent `hi alice`
- **WHEN** `carol`, holding `chatRead`, joins the meeting and opens the chat panel
- **THEN** the panel shows `hello` labelled `alice` followed by `hi alice` labelled `bob`

#### Scenario: Earlier meeting

- **GIVEN** a room that saves its chat with `chat.history` `current_meeting`, whose previous meeting exchanged `hello` and ended
- **WHEN** a participant joins the next meeting and opens the chat panel
- **THEN** the panel does not show `hello`, which stays stored in the room's history

#### Scenario: Earlier meeting shown

- **GIVEN** a room that saves its chat with `chat.history` `all_meetings`, whose previous meeting exchanged `hello` and ended
- **WHEN** a participant joins the next meeting, where `hi` was sent, and opens the chat panel
- **THEN** the panel shows `hello` above `hi`

#### Scenario: Earlier meeting that did not save

- **GIVEN** a room whose first meeting exchanged `before` while it did not save its chat, and which then turned saving on with `chat.history` `all_meetings`
- **WHEN** a participant joins its next meeting
- **THEN** the chat panel does not show `before`

#### Scenario: Reload during the meeting

- **GIVEN** a participant in a meeting of a room that saves its chat with `chat.history` `current_meeting`, which exchanged `hello`
- **WHEN** they reload the page and enter the meeting again
- **THEN** their chat panel shows `hello`

#### Scenario: Connection lost for a while

- **GIVEN** a participant in a meeting of a room that saves its chat with `chat.history` `current_meeting`
- **WHEN** their connection drops, `alice` sends `missed you` meanwhile, and their connection comes back
- **THEN** their chat panel shows `missed you`, once, with no notice and no unread count for it

#### Scenario: chatRead granted during the meeting

- **GIVEN** a participant without `chatRead` in a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `hello` was sent
- **WHEN** a room manager updates the member with `chatRead` true
- **THEN** the chat button appears and the chat panel shows `hello`, once

#### Scenario: Promoted to a role with chatRead

- **GIVEN** a speaker without `chatRead` in a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `hello` was sent, and a moderator role holding `chatRead`
- **WHEN** a moderator promotes them
- **THEN** the chat button appears and the chat panel shows `hello`, once

#### Scenario: Joining a meeting with history

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where messages were exchanged
- **WHEN** a participant joins it with the chat panel closed
- **THEN** no notice is shown, no sound plays and the chat button shows no unread count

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

### Requirement: Senders and their labels

The server SHALL store each message with the sender it authenticated, whatever the client claims: the participant whose room member token opened the saving connection. It SHALL store the display name and participant type (`user`, `identified_guest` or `anonymous`) that participant has in the meeting. A participant SHALL see their own saved messages as their own: a user or identified guest in every meeting of the room, an anonymous participant in the same meeting and the same browser tab. Other participants SHALL see an anonymous sender's messages labelled "Anonymous" next to the name in every room, saved or live. A saved message whose sender no longer has access to the room SHALL be shown with the name it was saved with and labelled "Former member", worked out when the history is served, without rewriting the stored message: an identified guest whose room member was removed, a deleted user account, or a user who is neither a member, the owner nor an administrator while the room's user access is off. A sender whose identity is a current member's never has it.

#### Scenario: Anonymous participant reloads

- **GIVEN** an anonymous participant who sent `hello` in a meeting of a room that saves its chat with `chat.history` `current_meeting`
- **WHEN** they reload the page and enter the same meeting again in the same browser tab
- **THEN** their chat panel shows `hello` labelled as their own

#### Scenario: Anonymous participant joins again from another browser

- **GIVEN** an anonymous participant `dave` who sent `hello` in a meeting of a room that saves its chat with `chat.history` `current_meeting`
- **WHEN** they enter the same meeting again through the room link from another browser
- **THEN** their chat panel shows `hello` labelled `dave` and "Anonymous", as a message of another participant

#### Scenario: Member back in a later meeting

- **GIVEN** a room member `bob` who sent `hello` in a meeting of a room with `chat.history` `all_meetings`
- **WHEN** `bob` joins the room's next meeting
- **THEN** his chat panel shows `hello` as his own

#### Scenario: Anonymous sender

- **GIVEN** an anonymous participant `sara` in a meeting of a room that does not save its chat
- **WHEN** she sends `hi`
- **THEN** the other participants see `hi` labelled `sara` and "Anonymous"

#### Scenario: Removed member

- **GIVEN** a room with `chat.history` `all_meetings` whose identified guest `diego` sent `figures soon` in an earlier meeting
- **WHEN** a room manager removes `diego` from the room's members and a participant then joins a meeting of the room
- **THEN** the chat panel shows `figures soon` labelled `diego` and "Former member"
- **AND** the stored message is unchanged

#### Scenario: Deleted user account

- **GIVEN** a room with `chat.history` `all_meetings` whose member, the user `eva`, sent `see you` in an earlier meeting
- **WHEN** an administrator deletes `eva`'s account and a participant then joins a meeting of the room
- **THEN** the chat panel shows `see you` labelled `eva` and "Former member"

#### Scenario: Owner is never a former member

- **GIVEN** a room with `chat.history` `all_meetings` whose owner sent `welcome` in an earlier meeting and is not one of its members
- **WHEN** a participant joins a meeting of the room
- **THEN** the chat panel shows `welcome` labelled with the owner's name and without "Former member"

#### Scenario: User entering through the room's user access

- **GIVEN** a room with `chat.history` `all_meetings` and user access on, where the user `ines`, not a member, sent `hello` in an earlier meeting
- **WHEN** a participant joins a meeting of the room
- **THEN** the chat panel shows `hello` labelled `ines` and without "Former member"
- **AND** once the room's user access is turned off, a participant who joins sees it labelled "Former member"

#### Scenario: Client claims another sender

- **GIVEN** a participant `mallory` in a meeting of a room that saves its chat
- **WHEN** a modified client of hers sends a message claiming it was sent by `alice`
- **THEN** the history holds the message with `mallory` as its sender

#### Scenario: Two people in two tabs of one browser

- **GIVEN** a meeting of a room that saves its chat, where anonymous `dave` sent `hello` from one tab and anonymous `erin` joined from another tab of the same browser
- **WHEN** `erin` opens the chat
- **THEN** `hello` is labelled as `dave`'s, not as her own

### Requirement: Unconfirmed messages are sent again

A sent message SHALL reach the others without waiting to be stored, and a failed store SHALL be shown to no one. The server SHALL confirm each stored message to its sender, whose client SHALL send again, in order, each message unconfirmed after 5 seconds, until it is confirmed or the sender leaves, reloads the page or loses `chatWrite` or `chatRead`. A sender who leaves with the leave button or `meetingLeave`, or ends the meeting for everyone with the End option or `meetingEnd`, SHALL do so once their messages are confirmed, or after 5 seconds at most; a message whose files are still uploading is not waited for and MAY be lost. A message sent again SHALL be stored and shown once; one still unconfirmed then SHALL be missing from the history.

#### Scenario: Message delivered while storage is down

- **GIVEN** a meeting of a room that saves its chat whose server cannot store messages
- **WHEN** a participant sends `hello`
- **THEN** the other participants see `hello` at once, and the sender sees no error

#### Scenario: Storage down for a while

- **GIVEN** a meeting of a room that saves its chat whose server cannot store messages for a minute
- **WHEN** a participant sends `still here` during that minute and stays in the meeting
- **THEN** the other participants see `still here` at once, and once
- **AND** a participant who joins after storage is back sees `still here` in the history, once

#### Scenario: Leaving right after the first message

- **GIVEN** a meeting of a room that saves its chat, where a participant has sent nothing yet
- **WHEN** an embedded host calls `chatSendMessage` with `bye` and then `meetingLeave` at once
- **THEN** a participant who joins later sees `bye` in the history

#### Scenario: Ending the meeting right after a message

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a moderator sends `that is all` and at once ends the meeting for everyone
- **THEN** the room's history holds `that is all`

#### Scenario: Sender leaves before the confirmation

- **GIVEN** a meeting of a room that saves its chat whose server cannot store messages
- **WHEN** a participant sends `bye` and leaves the meeting with the leave button before storage is back
- **THEN** they leave within 5 seconds, the participants in the meeting saw `bye`, and a participant who joins later does not see it

### Requirement: Messages still being saved reach those who join

In a meeting whose `chat.history` is not `none`, while a message is unconfirmed, its sender's client SHALL send it, once, to each participant who starts holding `chatRead` in the meeting (joining, also after a reload or a full reconnection, or granted it), the 20 newest of a sender at most; it SHALL be shown once and, like loaded messages, raise no notice. A message stored after a newcomer's history loads but confirmed before its sender saw them MAY be missing for them until they reload. With `none`, no unconfirmed message SHALL be sent to a newcomer.

#### Scenario: Joining while a message is being saved

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, whose server cannot store messages, where `alice` sent `pending` and stays
- **WHEN** `carol`, holding `chatRead`, joins the meeting with the chat panel closed
- **THEN** `carol`'s chat panel shows `pending`, with no notice and no unread count
- **AND** once storage is back and `pending` is stored, `carol` still sees it once

#### Scenario: Joining while a message is being saved, with none

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `none`, whose server cannot store messages, where `alice` sent `pending` and stays
- **WHEN** `carol`, holding `chatRead`, joins the meeting
- **THEN** `carol`'s chat panel does not show `pending`

#### Scenario: More than 20 messages being saved

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, whose server cannot store messages, where `alice` sent `message-1` to `message-25` and stays
- **WHEN** `carol`, holding `chatRead`, joins the meeting
- **THEN** `carol`'s chat panel shows `message-6` to `message-25`, in order, and not `message-1` to `message-5`
- **AND** once storage is back, all 25 are stored, and `carol` sees `message-1` to `message-5` after reloading the page and scrolling to the top

#### Scenario: Reloading while a message is being saved

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, whose server cannot store messages, where `alice` sent `pending` and `bob`, a room member holding `chatRead`, received it
- **WHEN** `bob` reloads the page and enters the meeting again
- **THEN** `bob`'s chat panel shows `pending`, once

#### Scenario: Granted chatRead while a message is being saved

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, whose server cannot store messages, where `alice` sent `pending` and `bob` has no `chatRead`
- **WHEN** a room manager updates `bob`'s member with `chatRead` true
- **THEN** `bob`'s chat panel shows `pending`, once

### Requirement: Saving is invisible in the meeting

What the server does to save a meeting's chat SHALL NOT show as a participant: it SHALL NOT appear in the participants panel or in `participantList`, count in `participantCount`, towards `maxParticipants` or as someone connected when `recordingStart` or `broadcastStart` checks the meeting has participants, emit `participantJoined` or `participantLeft` as a webhook or embedded event, or keep the meeting going once every participant has left. To save the chat the server SHALL join no participant to the meeting and SHALL create no LiveKit room.

#### Scenario: Participants of a meeting that saves its chat

- **GIVEN** a meeting of a room that saves its chat with two participants
- **WHEN** an integrator calls `participantList` and `meetingGet`
- **THEN** both list two participants
- **AND** no `participantJoined` webhook or embedded event is emitted beyond those two participants

#### Scenario: Recording once every participant has left

- **GIVEN** a meeting of a room that saves its chat, with recording and live broadcast enabled and a broadcast destination saved, whose participants have all left, before it ends
- **WHEN** an integrator calls `recordingStart` or `broadcastStart`
- **THEN** the server answers `409`

#### Scenario: Last free place

- **GIVEN** a room that saves its chat with `maxParticipants` 2 and one participant in its meeting
- **WHEN** a second participant joins
- **THEN** they are admitted

#### Scenario: Meeting ends as before

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** its last participant leaves
- **THEN** the meeting ends after the same wait as in a room that does not save, and `meetingEnded` is emitted once
- **AND** no `participantLeft` webhook is sent for anyone but the participants who were in it

#### Scenario: Nothing joins the meeting to save it

- **GIVEN** a meeting of a room that saves its chat, with one participant who sent `hello`
- **WHEN** LiveKit lists the participants of its room, the hidden ones included
- **THEN** it lists that participant only

### Requirement: Saving with several replicas

With several Meet replicas, each message of a meeting SHALL be stored once, whichever replicas handle the meeting. When a replica that was saving messages of a meeting stops, the others SHALL go on saving them while the meeting goes on (the browsers it served reconnect to the others), and the messages sent meanwhile SHALL be stored once their senders send them again.

#### Scenario: Two replicas, one meeting

- **GIVEN** two Meet replicas and a meeting of a room that saves its chat whose events reach both
- **WHEN** a participant sends `hello`
- **THEN** the room's history holds `hello` once

#### Scenario: The saving replica stops

- **GIVEN** two Meet replicas and a meeting of a room that saves its chat, saved through replica A
- **WHEN** replica A stops and a participant who stays in the meeting sends `are you there`
- **THEN** once its sender's client has sent it again to replica B, a participant who joins sees `are you there` in the history, once

#### Scenario: Replicas with different clocks

- **GIVEN** two Meet replicas whose clocks differ by a minute and a meeting of a room that saves its chat whose saving moves from one to the other
- **WHEN** a participant sends `one` before the move and `two` after it
- **THEN** the history holds `one` before `two`

#### Scenario: The only server restarts

- **GIVEN** one Meet server and a meeting of a room that saves its chat
- **WHEN** the server restarts and a participant who stays in the meeting sends `back`
- **THEN** once its sender's client has sent it again to the restarted server, a participant who joins sees `back` in the history, once

### Requirement: Reading the history needs chatRead

The server SHALL serve the meeting interface's history (`chatListMeetingMessages`) only to a participant in its meeting (a join token of the room with `chatRead` whose identity is in the meeting) while the room saves its chat; other valid tokens SHALL get `403`, revoked ones such as a kicked participant's `401` (`meeting-moderation`). `maxItems` (20 by default, at most 100) and `nextPageToken` SHALL follow `roomList` (`422`, `400`), and the server SHALL answer `503` when the media server refuses the connection. The API key reads a room's history through `Chat history through the REST API`.

#### Scenario: Without chatRead

- **GIVEN** an identified guest with `chatRead` false in a meeting of a room that saves its chat
- **WHEN** their client asks the server for the history
- **THEN** the server answers `403`

#### Scenario: Token of another room

- **GIVEN** a room member token of room `B`
- **WHEN** its holder asks the server for the history of room `A`
- **THEN** the server answers `403`

#### Scenario: Token that does not join

- **GIVEN** a room member token of the room issued without `joinMeeting`, holding `chatRead`
- **WHEN** its holder asks the server for the history
- **THEN** the server answers `403`

#### Scenario: Participant no longer in the meeting

- **GIVEN** a participant who left the meeting of a room that saves its chat, holding the join token they joined with
- **WHEN** they ask the server for the history with that token
- **THEN** the server answers `403`

#### Scenario: No meeting in progress

- **GIVEN** a room that saves its chat with no meeting in progress, and a join token of it holding `chatRead`
- **WHEN** its holder asks the server for the history
- **THEN** the server answers `403`

#### Scenario: Kicked participant

- **GIVEN** a participant kicked from the meeting of a room that saves its chat
- **WHEN** they ask the server for the history with the token they held
- **THEN** the server answers `401`

#### Scenario: Without a room member token

- **WHEN** a client without a room member token asks the server for the history of a room
- **THEN** the server answers `401`

#### Scenario: Invalid page size

- **GIVEN** a participant holding `chatRead` in a meeting of a room that saves its chat
- **WHEN** their client asks the server for the history with `maxItems` 0
- **THEN** the server answers `422`

#### Scenario: Unknown page token

- **GIVEN** a participant holding `chatRead` in a meeting of a room that saves its chat
- **WHEN** their client asks the server for the history with a `nextPageToken` the server did not issue
- **THEN** the server answers `400`

#### Scenario: Media server unreachable

- **GIVEN** a participant holding `chatRead` in a meeting of a room that saves its chat
- **WHEN** their client asks the server for the history while the server cannot connect to the media server
- **THEN** the server answers `503`

#### Scenario: Room that does not save its chat

- **GIVEN** a participant holding `chatRead` in a meeting of a room with `config.chat.persist` false
- **WHEN** their client asks the server for the history
- **THEN** the server answers with no messages

### Requirement: Saved messages are deleted only with their room

A room's stored messages SHALL stay after each of its meetings ends and SHALL be deleted together with the room, however it is deleted: `roomDelete`, `roomBulkDelete`, a deletion that waited for the meeting to end, or auto-deletion. Turning saving or chat off, turning encryption on, removing a member or deleting a user SHALL NOT delete or change them; while the room does not save its chat, the server SHALL serve none of them.

#### Scenario: Room deleted

- **GIVEN** a room that saves its chat whose meetings exchanged messages
- **WHEN** the room is deleted with `roomDelete`
- **THEN** no chat message of that room remains stored

#### Scenario: Room deleted when its meeting ends

- **GIVEN** a room deleted while its meeting was in progress, so the deletion waits for the meeting to end
- **WHEN** the meeting ends
- **THEN** the room and every chat message of it are deleted

#### Scenario: Member removed during the meeting

- **GIVEN** an identified guest `diego` who sent `see you` in a meeting of a room that saves its chat with `chat.history` `current_meeting`
- **WHEN** a room manager removes `diego` from the room and a participant then joins the meeting
- **THEN** the participant's chat panel shows `see you` labelled `diego` and "Former member"

#### Scenario: Settings changed after a meeting

- **GIVEN** a room that saves its chat whose meeting stored `hello`, sent by the user `ana`, and ended
- **WHEN** its owner turns saving off and encryption on, and an administrator deletes `ana`
- **THEN** `hello` stays stored with `ana` as its sender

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

### Requirement: What people who join see is a room setting

In a meeting that saves its chat, `config.chat.history` SHALL decide which earlier messages a participant sees on joining, reloading, reconnecting or being granted `chatRead`: none (`none`), the current meeting's (`current_meeting`) or also earlier meetings' (`all_meetings`); messages are stored whatever its value. Default: `current_meeting` (`room-config`). A scenario that names no `chat.history` uses `current_meeting`.

#### Scenario: Existing room keeps showing the current meeting

- **GIVEN** a room created before `chat.history` existed, migrated, with saving turned on afterwards
- **WHEN** `roomGetConfig` is called
- **THEN** `chat.history` is `current_meeting`

### Requirement: No earlier messages

With `chat.history` `none`, the client SHALL load no history and no unconfirmed message SHALL be forwarded to it, so a participant sees only what they send and what the media server delivers to them in the meeting: nothing sent before they joined or reloaded, theirs included, or before a `chatRead` grant, and one sent during a connection loss only if delivered after it, never from the history. The server SHALL serve no history. The panel SHALL NOT say messages are removed when the meeting ends.

#### Scenario: No earlier messages

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `none`, where `alice` sent `hello`
- **WHEN** `carol`, holding `chatRead`, joins the meeting and opens the chat panel
- **THEN** the panel does not show `hello`
- **AND** a message `alice` sends afterwards appears in it

#### Scenario: Connection lost for a while, with none

- **GIVEN** a participant in a meeting of a room that saves its chat with `chat.history` `none`
- **WHEN** their connection drops, `alice` sends `missed you` meanwhile, and their connection comes back
- **THEN** their client does not load the history and their chat panel shows `missed you` at most once
- **AND** `missed you` stays stored in the room's history

#### Scenario: History asked for with none

- **GIVEN** a participant holding `chatRead` in a meeting of a room that saves its chat with `chat.history` `none`, where `hello` was sent
- **WHEN** a modified client of theirs asks the server for the history
- **THEN** the server answers with no messages

#### Scenario: Own messages are not shown again with none

- **GIVEN** a participant who sent `hello` in a meeting of a room that saves its chat with `chat.history` `none`
- **WHEN** they reload the page and enter the meeting again
- **THEN** their chat panel does not show `hello`
- **AND** `hello` stays stored in the room's history

#### Scenario: chatRead granted with none

- **GIVEN** a participant without `chatRead` in a meeting of a room that saves its chat with `chat.history` `none`, where `hello` was sent
- **WHEN** a room manager updates the member with `chatRead` true
- **THEN** the chat button appears and the chat panel does not show `hello`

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

### Requirement: Values of the history setting

`config.chat.history` SHALL be one of `none`, `current_meeting` or `all_meetings`, answered with `422` naming `chat.history` otherwise, at creation and on update, and SHALL keep its value when an update omits it, also while saving or chat is off.

#### Scenario: Unknown value on update

- **WHEN** `roomUpdateConfig` is called with `config` `{ "chat": { "enabled": true, "history": "forever" } }`
- **THEN** the server answers `422` naming `chat.history` and the stored config is unchanged

#### Scenario: Saving turned off keeps the history setting

- **GIVEN** a room with `chat.persist` `true` and `chat.history` `all_meetings`
- **WHEN** `roomUpdateConfig` is called with `config` `{ "chat": { "enabled": true, "persist": false } }`
- **THEN** `chat.history` stays `all_meetings`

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

With the chat panel open and scrolled to its end, a new message SHALL keep the list at its end. Scrolled up, a message from another participant SHALL NOT move the list: a button SHALL count the messages received since, saying so when one of them mentions the participant (`Mentions with the chat panel open`), and using it, or scrolling to the end, SHALL show the newest message and remove the button. A message the participant sends SHALL scroll to the end.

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

#### Scenario: Scrolled up when a mention arrives

- **GIVEN** a participant with the chat panel open, scrolled up to an earlier message
- **WHEN** another participant sends a message that mentions them
- **THEN** the button reads "You were mentioned · 1 new"

### Requirement: Chat panel on a phone

In a meeting 790 px wide or narrower, the chat panel SHALL take the full width above the meeting toolbar and offer a back arrow, in place of the close button, that goes from a chat to the list for a participant who reads both chats (`List of chats`), however they opened it, and otherwise closes the panel and returns to the meeting.

#### Scenario: Opening the chat on a phone

- **GIVEN** a participant in a meeting 390 px wide
- **WHEN** they open the chat panel
- **THEN** the panel takes the full width with a back arrow in its header
- **AND** using the back arrow closes the panel and shows the meeting

#### Scenario: Moderator on a phone

- **GIVEN** a moderator in a meeting 390 px wide with the moderators chat open
- **WHEN** they use the back arrow twice
- **THEN** the first shows the list of chats and the second closes the panel and shows the meeting

### Requirement: System messages through the REST API

`POST /api/v1/meetings/{roomId}/chat/messages` (`chatSendSystemMessage`) SHALL send the trimmed `text` to the chat `channel` names, `all` (the default) or `moderators`, of the room's meeting as a new system message (`sender.type` `system`) and answer 201 with it, also with no moderator in the meeting. With only the API key accepted (401 otherwise), it SHALL answer 404 without the room or a meeting, 409 with chat disabled, 422 for a blank `text`, one over 500 characters or another `channel`, 503 with the media server unreachable and 500 when a saving room cannot store it, delivering nothing.

#### Scenario: System message in a meeting

- **GIVEN** a meeting with two participants holding `chatRead` and one without it
- **WHEN** the integrator calls `chatSendSystemMessage` with the API key and `text` `The session ends in 5 minutes`
- **THEN** the request answers 201 with the message, whose `sender.type` is `system`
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
- **WHEN** the integrator calls `chatSendSystemMessage` for it
- **THEN** the request answers 404 and nothing is kept for a later meeting

#### Scenario: Chat disabled

- **GIVEN** a meeting of a room whose chat is disabled
- **WHEN** the integrator calls `chatSendSystemMessage` for it
- **THEN** the request answers 409 and nobody receives anything

#### Scenario: Invalid text

- **WHEN** the integrator calls `chatSendSystemMessage` with a blank `text`, or one of 501 characters
- **THEN** the request answers 422 and nobody receives anything

#### Scenario: Without the API key

- **WHEN** a client calls `chatSendSystemMessage` with a room member token holding `chatWrite`, or without any credential
- **THEN** the request answers 401

#### Scenario: Storage unavailable

- **GIVEN** a meeting of a room that saves its chat whose storage is unavailable
- **WHEN** the integrator calls `chatSendSystemMessage`
- **THEN** the request answers 500 and nobody receives the message

#### Scenario: Media server unreachable

- **GIVEN** a room whose media server refuses the connection
- **WHEN** the integrator calls `chatSendSystemMessage` for it
- **THEN** the request answers 503

#### Scenario: Each call is a new message

- **WHEN** the integrator calls `chatSendSystemMessage` twice with the same `text`
- **THEN** participants receive two messages with different `messageId`

#### Scenario: Two replicas

- **GIVEN** two Meet replicas sharing MongoDB and Redis, and a meeting of a room that saves its chat whose participants' messages are saved through the first replica
- **WHEN** the integrator's request reaches the second replica
- **THEN** the message is stored once and every participant holding `chatRead` receives it once

#### Scenario: System message for the moderators

- **GIVEN** a meeting with a moderator and a speaker holding `chatRead`
- **WHEN** the integrator calls `chatSendSystemMessage` with `text` `Two people are waiting` and `channel` `moderators`
- **THEN** the request answers 201 with the message, whose `channel` is `moderators`
- **AND** the moderator receives it in the moderators chat and the speaker does not receive it

#### Scenario: No moderator in the meeting

- **GIVEN** a meeting of a room that saves its chat, with `chat.history` `current_meeting` and only speakers in it
- **WHEN** the integrator sends a system message with `channel` `moderators` and a moderator joins afterwards
- **THEN** the request answers 201, no speaker receives the message and the moderator finds it in the moderators chat

#### Scenario: Unknown channel

- **WHEN** the integrator calls `chatSendSystemMessage` with `channel` `speakers`
- **THEN** the request answers 422 and nobody receives anything

### Requirement: Who receives a system message and how it shows

A system message SHALL reach live every participant holding `chatRead`, in any room, and nobody else, and SHALL be stored, before it is delivered, only when the room saves its chat. The chat panel SHALL show it as a centred line with its text, its links and its time, without a sender name or label, also when it comes from the history. For `New messages while reading earlier ones` it SHALL count as a message from another participant.

#### Scenario: System message received

- **GIVEN** a participant with the chat panel open
- **WHEN** the integrator sends the system message `Recording will start shortly`
- **THEN** the panel shows it as a centred notice with its time and no sender name

#### Scenario: Nobody holds chatRead

- **GIVEN** a meeting whose participants all lack `chatRead`
- **WHEN** the integrator calls `chatSendSystemMessage`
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

While the chat panel is closed, a system message SHALL raise, in the bottom-right corner of the meeting, a notification titled "Notice" that previews its text, cut with an ellipsis after two lines, with an action that opens the chat; it SHALL play the sound and add to the unread count as a participant's message does (`New-message notice`). A newer message SHALL replace the notification on screen, but while a mention notice is on screen a system message SHALL raise none and only add to the unread count (`How long a mention notice stays`). System messages that are not new messages in the sense of `New-message notice` SHALL raise none.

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

#### Scenario: Mention notice on screen

- **GIVEN** a participant with the chat panel closed and a mention notice on screen
- **WHEN** the integrator sends a system message
- **THEN** the mention notice stays, no "Notice" notification is raised and the unread count goes up by one

### Requirement: chatMessageReceived webhook

The server SHALL send the `chatMessageReceived` webhook at most once for every message it stores, participants' and system ones, carrying the message (see the OpenAPI), its sender under `sender` with their `participantIdentity`, `participantName` and `type`, once it is stored. A message a browser sends again SHALL NOT send it twice. Messages that are not stored (a room that does not save its chat, an encrypted meeting) SHALL send no webhook.

#### Scenario: Participant's message saved

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** a participant sends `hello`
- **THEN** one `chatMessageReceived` webhook is delivered whose `data` is the message, with its `roomId`, `meetingId`, `messageId`, `text` and the sender under `sender`
- **AND** `data.sender.participantIdentity` and `data.sender.participantName` are the sender's identity and display name

#### Scenario: System message saved

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** the integrator sends a system message
- **THEN** one `chatMessageReceived` webhook is delivered whose `data.sender.type` is `system`, without `participantIdentity` or `participantName`

#### Scenario: Message sent again

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a sender's browser sends the same message again because its confirmation did not arrive
- **THEN** exactly one `chatMessageReceived` webhook is delivered for it

#### Scenario: Room that does not save

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room with `config.chat.persist` false
- **WHEN** a participant sends a message and the integrator sends a system message
- **THEN** no `chatMessageReceived` webhook is delivered

### Requirement: chatMessageReceived embedded event

The embedded element SHALL dispatch `chatMessageReceived`, with the message as payload, its sender under `sender` with their `participantIdentity`, `participantName` and `type`, to a participant holding `chatRead` for every new message of the meeting in any room with chat: others' messages as they arrive, their own when sent, and system messages. `sendDate` SHALL follow `One date per message`, in every room. Messages that are not new in the sense of `New-message notice` SHALL NOT be dispatched.

#### Scenario: Message from another participant

- **GIVEN** two embedded participants holding `chatRead` in a meeting
- **WHEN** one of them sends `hello`
- **THEN** both hosts receive `chatMessageReceived` with `text` `hello` and the sender under `sender`
- **AND** its `sender.participantIdentity` and `sender.participantName` are the sender's identity and display name

#### Scenario: System message

- **GIVEN** an embedded participant holding `chatRead` in a meeting
- **WHEN** the integrator sends a system message
- **THEN** the host receives `chatMessageReceived` whose `sender.type` is `system`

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

The embedded command `chatSendMessage({ text, channel, replyTo, files })`, whose iframe `payload` is that same object, SHALL send `text`, `files` (`chat-files`) or both in one message to the chat `channel` names, `all` (the default) or `moderators`, as the local participant, exactly as if they typed it, gated by `chatWrite` (execution rules in `embedded-api`), as a reply to the message the chat shows with `replyTo.messageId`, and mentioning whom its text names (`Mentions written in the text`). Its promise SHALL resolve with the sent message as `data`, in the shape of the `chatMessageReceived` payload. A command whose text is absent or blank and that carries no files, a text longer than 500 characters, as written or once its mentions are written as names, a text that mentions over 50 participants, another `channel`, and a `replyTo` naming a system message, a deleted one or one of the other chat SHALL fail with `invalid_parameters`; a `replyTo` naming no shown message with `not_found`; a room whose chat is disabled with `not_available`; a participant without `chatRead`, or who is not a moderator for `moderators`, with `permission_denied`. Each failure SHALL also log a console warning.

#### Scenario: Host sends a message

- **GIVEN** an embedded participant holding `chatWrite` who has joined the meeting
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** every participant holding `chatRead` sees `hello` from that participant
- **AND** the promise resolves with `success` `true` and `data` holding the message, with its `messageId` and `text` `hello`
- **AND** the host receives `chatMessageReceived` for it, with the same `messageId`

#### Scenario: Iframe host sends a message

- **GIVEN** a participant holding `chatWrite` in a meeting embedded in an iframe
- **WHEN** the host posts `{ command: 'chatSendMessage', payload: { text: 'hello' } }`
- **THEN** every participant holding `chatRead` sees `hello` from that participant

#### Scenario: Host sends a reply

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatSendMessage({ text: 'yes, at ten', replyTo })` `{ messageId }` from that event
- **THEN** every participant holding `chatRead` sees `yes, at ten` with a quote of that message
- **AND** the host receives `chatMessageReceived` whose `replyTo` holds that `messageId` and the `participantIdentity` of the original's sender

#### Scenario: Reply without the sender's identity

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message with a given `messageId`
- **WHEN** the host calls `chatSendMessage` with a `replyTo` holding only that `messageId`
- **THEN** the reply quotes that message

#### Scenario: Reply naming the wrong sender

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message of `alice`
- **WHEN** the host calls `chatSendMessage` with a `replyTo` holding its `messageId` and, as development builds took, the `participantIdentity` of `bob`
- **THEN** the identity is ignored and the reply quotes `alice`'s message

#### Scenario: Host mentions a participant

- **GIVEN** an embedded participant holding `chatWrite` in a meeting with `sara`, named `Sara Díaz`, whose `participantIdentity` the host learned through `participantJoined`
- **WHEN** the host calls `chatSendMessage({ text: '@' + participantIdentity + ' please check' })`
- **THEN** every participant holding `chatRead` reads `@Sara Díaz please check`, with `@Sara Díaz` highlighted
- **AND** `sara` gets the mention notice, or the message highlighted with the panel open
- **AND** `data.mentions` holds `{ type: 'participant' }` with her `participantIdentity` and `participantName`

#### Scenario: Host mentions the meeting

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage({ text: '@all we start in 5 minutes' })`
- **THEN** the message mentions everyone and reads `@all we start in 5 minutes`

#### Scenario: Malformed mentions

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage({ text: 'hi @ there, @Ana' })`
- **THEN** the promise resolves `{ success: true }` and every participant reads `hi @ there, @Ana`, which mentions nobody

#### Scenario: Mentions too large

- **GIVEN** an embedded participant holding `chatWrite` in a meeting with 51 other participants holding `chatRead`, users with 5-character `userId`s and names of at most 7 characters
- **WHEN** the host calls `chatSendMessage` with a text that names each of their identities after `@`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nobody receives a message

#### Scenario: Reply to an unknown message

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with a `replyTo` whose `messageId` the chat does not show
- **THEN** the promise resolves with `error.code` `not_found`, the console warns, and nobody receives a message

#### Scenario: Reply to a system message

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a system message
- **WHEN** the host calls `chatSendMessage` with a `replyTo` naming it
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nobody receives a message

#### Scenario: Chat disabled

- **GIVEN** an embedded participant holding `chatWrite` in a room whose chat is disabled
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** the promise resolves with `error.code` `not_available` and nobody receives a message

#### Scenario: Command without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** the promise resolves with `error.code` `permission_denied` and nobody receives a message

#### Scenario: Neither text nor files

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage({ text: '   ' })`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nobody receives a message

#### Scenario: Text too long

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with a text of 501 characters
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nobody receives a message

#### Scenario: Host writes to the moderators

- **GIVEN** an embedded moderator holding `chatRead` and `chatWrite`, with another moderator and a speaker in the meeting
- **WHEN** the host calls `chatSendMessage({ text: 'ready', channel: 'moderators' })`
- **THEN** the promise resolves with the message as `data`, with `channel` `moderators`
- **AND** the other moderator sees it in the moderators chat and the speaker does not receive it

#### Scenario: Speaker's host writes to the moderators

- **GIVEN** an embedded speaker holding `chatRead` and `chatWrite`
- **WHEN** the host calls `chatSendMessage({ text: 'ready', channel: 'moderators' })`
- **THEN** the promise resolves with `error.code` `permission_denied`, the console warns, and nobody receives a message

#### Scenario: Unknown channel

- **WHEN** the host calls `chatSendMessage` with `channel` `'speakers'`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nobody receives a message

#### Scenario: Reply to a message of the other chat

- **GIVEN** an embedded moderator whose chat with everyone shows a message
- **WHEN** the host calls `chatSendMessage` with `channel` `'moderators'` and a `replyTo` with its `messageId`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nobody receives a message

#### Scenario: Mentioning a speaker in the moderators chat

- **GIVEN** an embedded moderator and the speaker `lucia`
- **WHEN** the host calls `chatSendMessage` with `channel` `'moderators'` and a text with `@` and her `participantIdentity`
- **THEN** the moderators read the identity as written, and the message mentions nobody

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

### Requirement: Who may open a saving connection

The server SHALL open a saving connection only for a participant in the meeting who holds `chatRead` and `chatWrite`, in a meeting that saves its chat. It SHALL close any other as forbidden, and SHALL close one it cannot check so that the client tries again. It SHALL store the messages of a connection under that participant and the meeting they are in.

#### Scenario: Without chatWrite

- **GIVEN** a participant in the meeting holding `chatRead` and not `chatWrite`
- **WHEN** a modified client of theirs opens a saving connection with their room member token and sends a message on it
- **THEN** the server closes the connection as forbidden and stores nothing

#### Scenario: Token of someone who is not in the meeting

- **GIVEN** a room member token of the room holding `chatRead` and `chatWrite` whose holder is not in its meeting, or with no meeting in progress
- **WHEN** a client opens a saving connection with it
- **THEN** the server closes it as forbidden

#### Scenario: Meeting that does not save its chat

- **GIVEN** a participant holding `chatRead` and `chatWrite` in a meeting that does not save its chat or is encrypted
- **WHEN** a modified client of theirs opens a saving connection and sends a message on it
- **THEN** the server closes the connection as forbidden and stores nothing

#### Scenario: Media server unreachable when the connection opens

- **GIVEN** a participant in a meeting that saves its chat, while the server cannot connect to the media server
- **WHEN** their client opens the saving connection
- **THEN** the server closes it to be tried again, and the client opens it again later

### Requirement: A saving connection ends with the right to write

Once a participant loses `chatWrite` or `chatRead`, is kicked, leaves the meeting, or the meeting ends, the replica holding their saving connection SHALL close it as forbidden as soon as it learns of it, whichever replica handled the change. The client of a participant who can send again SHALL open a new one. The server SHALL check every saving connection again at least every 5 minutes, which ends one whose notice between replicas was lost.

#### Scenario: chatWrite revoked through another replica

- **GIVEN** two Meet replicas and an identified guest in a meeting that saves its chat, whose saving connection replica A holds
- **WHEN** replica B handles a member update that sets their `chatWrite` false
- **THEN** replica A closes their saving connection as forbidden
- **AND** a connection a modified client of theirs then opens with the token it held is closed as forbidden, and nothing it sends is stored or sent as a `chatMessageReceived` webhook

#### Scenario: Kicked participant

- **GIVEN** a participant in a meeting that saves its chat
- **WHEN** a moderator kicks them
- **THEN** the server closes their saving connection as forbidden
- **AND** a connection a modified client of theirs then opens with the token it held is closed as forbidden

#### Scenario: Participant who left

- **GIVEN** a participant in a meeting that saves its chat, whose modified client keeps its saving connection
- **WHEN** they leave the meeting
- **THEN** the server closes the connection as forbidden, and one the client then opens with the same token too

#### Scenario: Meeting ended

- **GIVEN** a meeting that saves its chat and a modified client that keeps its saving connection
- **WHEN** the meeting ends
- **THEN** the server closes the connection as forbidden
- **AND** one the client then opens with the same token is closed as forbidden, also once the room's next meeting has started without its participant

#### Scenario: chatWrite granted again

- **GIVEN** an identified guest whose `chatWrite` was revoked in a meeting that saves its chat
- **WHEN** a room manager updates the member with `chatWrite` true and they send `back`
- **THEN** the room's history holds `back`

#### Scenario: Notice lost between replicas

- **GIVEN** two Meet replicas, an identified guest whose saving connection replica A holds, and replica A's Redis subscription down
- **WHEN** replica B handles a member update that sets their `chatWrite` false
- **THEN** replica A closes the connection within 5 minutes

### Requirement: A saving connection that cannot be checked stays open

When the server cannot check an open saving connection again because Redis, MongoDB or the media server does not answer, it SHALL keep the connection open, keep storing its messages, and check it again at its next check. A loss of the right to write during that time (see `A saving connection ends with the right to write`) SHALL close the connection at the first check that can be done.

#### Scenario: Redis unreachable during a meeting

- **GIVEN** a participant with an open saving connection in a meeting that saves its chat
- **WHEN** Redis stops answering for longer than the time between two checks and they send `hello`
- **THEN** the connection stays open and the room's history holds `hello`

#### Scenario: Check possible again

- **GIVEN** a modified client that kept its saving connection while Redis did not answer, and whose participant left the meeting meanwhile
- **WHEN** Redis answers again
- **THEN** the server closes the connection as forbidden within 5 minutes

### Requirement: A stored copy is not compared with the delivered message

The server SHALL store the text the sender's browser sends it without comparing it with what the media server delivered: a modified client of a participant holding `chatRead` and `chatWrite` in the meeting MAY store, under its own participant, a message the others did not receive or received with another text. `chatMessageReceived` SHALL be sent for it, and `Saving the room's chat` and `Senders and their labels` SHALL hold.

#### Scenario: Copy that was never delivered

- **GIVEN** a participant `mallory` holding `chatRead` and `chatWrite` in a meeting that saves its chat
- **WHEN** a modified client of hers sends `only stored` on its saving connection and to no participant
- **THEN** no participant in the meeting receives it, the room's history holds it with `mallory` as its sender, and one `chatMessageReceived` webhook is delivered for it

#### Scenario: Copy claiming another sender

- **GIVEN** a participant `mallory` in a meeting that saves its chat
- **WHEN** a modified client of hers sends on its saving connection a message claiming it was sent by `alice`
- **THEN** the history holds the message with `mallory` as its sender

### Requirement: Saving connection that cannot open

While a participant's browser cannot open its saving connection, the meeting and its live chat SHALL go on, the participant SHALL see no error, and their messages SHALL stay unconfirmed and be stored once the connection opens. After three failed attempts in a row the browser console SHALL show, once per meeting, a warning naming the address it could not reach.

#### Scenario: Network that blocks the connection

- **GIVEN** a participant in a meeting that saves its chat, whose network blocks WebSocket connections to Meet
- **WHEN** they send `hello`
- **THEN** the other participants see `hello` at once and the sender sees no error
- **AND** the browser console shows a warning naming the address of the connection
- **AND** the room's history does not hold `hello`

#### Scenario: Connection opens later

- **GIVEN** a participant who sent `hello` in a meeting that saves its chat while their network blocked WebSocket connections to Meet
- **WHEN** the network lets the connection open and they stay in the meeting
- **THEN** the room's history holds `hello`, once

### Requirement: Saving after the media server restarts

A restart or a failure of the media server SHALL leave a meeting that saves its chat as it leaves one that does not: the same meeting, with the settings and the timeouts it started with. Its saving SHALL resume once a participant is back in it, and the messages sent meanwhile SHALL be stored once their senders send them again.

#### Scenario: Saving resumes after the restart

- **GIVEN** a meeting of a room that saves its chat, with two participants, whose media server restarts
- **WHEN** both participants are back in the meeting and one of them sends `back`
- **THEN** the other sees `back`, and once its sender's client has sent it again if it was not confirmed, the room's history holds `back`, once

### Requirement: Saving limit per sender

In a meeting that saves its chat, each Meet replica SHALL store and confirm, of the messages one participant's client asks it to save, a burst of at most 20 and, once it is spent, at most 5 per second. A message over that limit SHALL be neither stored nor confirmed, with no `chatMessageReceived`, and SHALL be stored when its sender's client sends it again within the limit. The limit SHALL be the same in every deployment and replicas SHALL NOT share its count.

#### Scenario: Flood from a modified client

- **GIVEN** a meeting of a room that saves its chat and a participant holding `chatRead` and `chatWrite`
- **WHEN** a modified client of theirs asks the server to save 100 different messages at once
- **THEN** the room's history holds at most 20 of them, plus 5 for each second the server took to receive them, and `chatMessageReceived` is sent for those only

#### Scenario: The limit refills

- **GIVEN** a participant whose modified client spent its burst of 20 messages
- **WHEN** two seconds later it asks the server to save 20 more different messages at once
- **THEN** the room's history gains at most 10 of them, plus 5 for each second the server took to receive them

### Requirement: What the saving limit leaves alone

A participant who reaches the saving limit SHALL keep their place in the meeting and their permissions, their messages SHALL still reach the other participants, and the messages of the others SHALL be stored as before. Messages sent again and messages confirmed without being stored SHALL count towards the limit; system messages SHALL NOT.

#### Scenario: Other senders during a flood

- **GIVEN** a meeting of a room that saves its chat where a modified client of `mallory` asks the server to save hundreds of messages per second
- **WHEN** `alice` sends `hello`
- **THEN** the room's history holds `hello` with `alice` as its sender, once
- **AND** `mallory` is still in the meeting, holding `chatWrite`, and the others keep seeing the messages `mallory` sends

#### Scenario: Burst from an embedding application

- **GIVEN** a participant in a meeting of a room that saves its chat, with `chat.history` `current_meeting`, embedded in an application that runs the `chatSendMessage` command 30 times in a row
- **WHEN** the client has sent again the messages that stayed unconfirmed
- **THEN** the participants in the meeting saw the 30 messages as they were sent
- **AND** a participant who joins then sees the 30 in the history, in the order they were sent, each once

#### Scenario: A message sent again counts

- **GIVEN** a participant whose modified client asks the server to save the same message 100 times at once
- **WHEN** it then asks, without waiting, to save `another`
- **THEN** the room's history holds the first message once and does not hold `another` until the client sends it again within the limit

#### Scenario: Each replica counts on its own

- **GIVEN** two Meet replicas, a meeting that saves its chat and a modified client that holds a saving connection of the same participant on each replica
- **WHEN** it sends each replica 30 different messages, one every 10 milliseconds
- **THEN** each replica stores at most 20 of them, plus 5 for each second the sending lasted

### Requirement: A saving connection that does not answer

A participant's client SHALL take a saving connection for lost when, 5 seconds after it opened, the server has not announced it is ready, or when, 5 seconds after a message was sent on it, the server has not confirmed that message. It SHALL then reopen it as it does with one that cannot open, waiting longer after each attempt in a row that fails, and send its unconfirmed messages again once it opens.

#### Scenario: Connection that opens and stays silent

- **GIVEN** a participant in a meeting that saves its chat, whose saving connection opens through a replica that stopped answering
- **WHEN** they send `hello` and 5 seconds pass without the connection being ready
- **THEN** their client closes it and opens another one, and the room's history holds `hello`, once, when a replica that answers takes it

#### Scenario: Message that is not confirmed

- **GIVEN** a participant with an open saving connection whose replica stops answering without closing it
- **WHEN** they send `are you there` and 5 seconds pass without its confirmation
- **THEN** their client opens another saving connection and sends `are you there` again
- **AND** the room's history holds it once

#### Scenario: Storage down for longer

- **GIVEN** a meeting that saves its chat whose server cannot store messages for a minute
- **WHEN** a participant sends `still here` during that minute
- **THEN** their client reopens the saving connection after 5 seconds without confirmation and then waits longer before each new attempt
- **AND** the room's history holds `still here`, once, after storage is back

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

Each change of a message's reactions SHALL dispatch the embedded event `chatMessageReactionsChanged` to each embedded participant holding `chatRead` who sees it, in any room with chat, their own changes included. In a room that saves its chat, each change the server stores SHALL send the webhook of the same name at most once. Both SHALL carry the whole message after the change, as `chatMessageReceived` does, its `reactions` naming each reacting participant by `participantIdentity` and `participantName` (see the typings and the OpenAPI).

#### Scenario: Event for a reaction

- **GIVEN** two embedded participants holding `chatRead` in a meeting, `alice` and `bob`, where `alice` sent `ready?`
- **WHEN** `bob` reacts to it with `thumbs_up`
- **THEN** both hosts receive `chatMessageReactionsChanged` whose payload is the message `ready?`, with its `messageId`, `channel` `all`, `text`, `sender` and `thumbs_up` from `bob` under `reactions`
- **AND** `bob` is listed under `thumbs_up` by his `participantIdentity` and `participantName`

#### Scenario: Event in a room that does not save

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room with `config.chat.persist` false
- **WHEN** another participant removes their reaction from a message
- **THEN** the host receives `chatMessageReactionsChanged` with the reactions left

#### Scenario: Webhook for a stored change

- **GIVEN** a registered webhook subscribed to `chatMessageReactionsChanged` and a meeting of a room that saves its chat
- **WHEN** a participant reacts to a message with `red_heart`
- **THEN** one `chatMessageReactionsChanged` webhook is delivered whose `data` is the message, with its `roomId`, `meetingId`, `messageId`, `channel` `all`, `sendDate` and `sender`, and `red_heart` from that participant under `reactions`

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

### Requirement: chatMessageUpdated webhook and embedded event

Each edit, and each deletion of one of a message's files through the REST API (`chat-files`), SHALL dispatch the embedded event `chatMessageUpdated`, whose payload is the message after the change (see the typings), to each embedded participant holding `chatRead` who sees it, in any room with chat, their own edits included. In a room that saves its chat, each edit and each such deletion the server stores SHALL send the webhook of the same name at most once, carrying the message as stored (see the OpenAPI). Edits and file deletions loaded with the history SHALL emit nothing.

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

#### Scenario: Webhook for a deleted file

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a stored message `for today` with `plan.pdf`
- **WHEN** an integrator deletes `plan.pdf` with `chatDeleteFile`
- **THEN** one `chatMessageUpdated` webhook is delivered whose `data` is the message, with `text` `for today`, no `editDate` and the entry of `plan.pdf` carrying its `deleteDate`

#### Scenario: Event for a deleted file

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room that saves its chat, whose chat shows a message with `plan.pdf`
- **WHEN** an integrator deletes `plan.pdf` with `chatDeleteFile`
- **THEN** the host receives `chatMessageUpdated` whose payload is the message, with the entry of `plan.pdf` carrying its `deleteDate`

### Requirement: chatEditMessage command

The embedded command `chatEditMessage({ messageId, text })` SHALL edit to `text` the message with that `messageId`, one of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join), gated by `chatWrite` (see `embedded-api`), and resolve `{ success: true }`; the edited message SHALL mention whom the new text names (`Mentions written in the text`) and keep each earlier mention whose `@name` the new text still holds. An edit SHALL notify nobody. An unchanged text SHALL change nothing and still succeed. A message the chat does not show SHALL fail with `not_found`; another participant's message with `permission_denied`; a deleted or system message, a blank text or one over 500 characters, as written or once its mentions are written as names, or one that mentions over 50 participants with `invalid_parameters`; chat off with `not_available`; no `chatRead` with `permission_denied`. Each failure SHALL also log a console warning.

#### Scenario: Host edits a message

- **GIVEN** an embedded participant holding `chatWrite` who sent a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatEditMessage({ messageId, text: 'see you at 6' })` with its `messageId`
- **THEN** every participant holding `chatRead` sees `see you at 6` marked "edited"
- **AND** the promise resolves `{ success: true }` and the host receives `chatMessageUpdated` for it

#### Scenario: Host replaces the mentions

- **GIVEN** an embedded participant's message `@Luis Pérez can you check?` that mentions `luis`, in a meeting with `sara`
- **WHEN** the host calls `chatEditMessage` with its `messageId` and a text holding `@` and `sara`'s `participantIdentity` and no `@Luis Pérez`
- **THEN** the message mentions only `sara`, reads `@Sara Díaz` in its place, and neither `sara` nor `luis` gets a notice

#### Scenario: Mentions left out

- **GIVEN** an embedded participant's message `@Luis Pérez can you check?` that mentions `luis`
- **WHEN** the host calls `chatEditMessage` with its `messageId` and `@Luis Pérez can you check it today?`
- **THEN** the message still mentions `luis`, and `luis` gets no notice

#### Scenario: Same text

- **GIVEN** an embedded participant whose message reads `see you at 5`
- **WHEN** the host calls `chatEditMessage` with that `messageId` and `see you at 5`
- **THEN** nothing changes, the promise resolves `{ success: true }` and the host receives no `chatMessageUpdated`

#### Scenario: Another participant's message

- **WHEN** the host calls `chatEditMessage` with the `messageId` of a message another participant sent
- **THEN** the promise resolves with `error.code` `permission_denied`, the console warns, and nothing changes

#### Scenario: Unknown message

- **WHEN** the host calls `chatEditMessage` with a `messageId` the chat does not show
- **THEN** the promise resolves with `error.code` `not_found`, the console warns, and nothing changes

#### Scenario: Deleted message

- **GIVEN** an embedded participant whose own message was deleted by a moderator
- **WHEN** the host calls `chatEditMessage` with its `messageId`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and the message stays deleted

#### Scenario: Text too long

- **WHEN** the host calls `chatEditMessage` with a text of 501 characters
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nothing changes

#### Scenario: Without chatRead

- **GIVEN** an embedded participant holding `chatWrite` but not `chatRead`
- **WHEN** the host calls `chatEditMessage`
- **THEN** the promise resolves with `error.code` `permission_denied`, the console warns, and nothing changes

#### Scenario: Without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatEditMessage`
- **THEN** the promise resolves with `error.code` `permission_denied` and no participant sees a change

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

A deleted message SHALL stay in its place with its sender and time, reading "This message was deleted" when its sender deleted it, "Message deleted" when the integrator deleted it through the REST API and "A moderator deleted this message" otherwise, naming nobody, with no text, reactions or action. Deleting an unread message SHALL close its notice and take it off the unread count and the new-messages button, raising no notice or sound. A browser SHALL drop an edit or a reaction it receives for a deleted message and SHALL NOT reapply its own unconfirmed ones to it.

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

#### Scenario: Deleted by the integrator

- **GIVEN** a meeting where `alice` sent `wrong room`
- **WHEN** the integrator deletes it through the REST API
- **THEN** the participants holding `chatRead` see "Message deleted" in its place, labelled `alice`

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

#### Scenario: Deletion through the REST API

- **GIVEN** an embedded participant holding `chatRead` and a registered webhook subscribed to `chatMessageDeleted`, in a meeting of a room that saves its chat
- **WHEN** the integrator deletes a message with `chatDeleteMessage` of the REST API
- **THEN** the host receives `chatMessageDeleted` and one webhook is delivered, both whose `deletedBy` is `{ type: 'system' }`

### Requirement: chatDeleteMessage command

The embedded command `chatDeleteMessage({ messageId })` SHALL delete, without asking, the message the chat shows with that `messageId`, gated by `chatWrite` (see `embedded-api`) and, unless the local participant sent it with their current identity (`Deleting a message`), `chatAdmin`, and resolve `{ success: true }`. A message already deleted SHALL change nothing and still succeed. A message the chat does not show SHALL fail with `not_found`; a system message with `invalid_parameters`; any other participant's message without `chatAdmin` and no `chatRead` with `permission_denied`; chat off with `not_available`. Each failure SHALL also log a console warning.

#### Scenario: Host deletes the participant's message

- **GIVEN** an embedded participant holding `chatWrite` who sent a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatDeleteMessage({ messageId })` with its `messageId`
- **THEN** every participant holding `chatRead` sees "This message was deleted" in its place
- **AND** the promise resolves `{ success: true }` and the host receives `chatMessageDeleted` for it

#### Scenario: Host of a moderator deletes another participant's message

- **GIVEN** an embedded participant holding `chatWrite` and `chatAdmin`, and a message of another participant
- **WHEN** the host calls `chatDeleteMessage` with its `messageId`
- **THEN** every participant holding `chatRead` sees "A moderator deleted this message" in its place

#### Scenario: Two senders' messages with the same id

- **GIVEN** an embedded participant holding `chatAdmin` whose chat shows a message of `alice`, and a modified client of `bob` that sent one with the same `messageId`
- **WHEN** the host calls `chatDeleteMessage` with that `messageId`
- **THEN** `alice`'s message is deleted, and `bob`'s was never shown

#### Scenario: Another participant's message without chatAdmin

- **GIVEN** an embedded participant holding `chatWrite` but not `chatAdmin`
- **WHEN** the host calls `chatDeleteMessage` with the `messageId` of another participant's message
- **THEN** the promise resolves with `error.code` `permission_denied`, the console warns, and nothing changes

#### Scenario: Same command twice

- **WHEN** the host calls `chatDeleteMessage` twice with the same `messageId`
- **THEN** the message is deleted once, the host receives one `chatMessageDeleted` and both promises resolve `{ success: true }`

#### Scenario: Unknown message

- **WHEN** the host calls `chatDeleteMessage` with a `messageId` the chat does not show
- **THEN** the promise resolves with `error.code` `not_found`, the console warns, and nothing changes

#### Scenario: System message

- **GIVEN** an embedded participant holding `chatAdmin` whose chat shows a system message
- **WHEN** the host calls `chatDeleteMessage` with its `messageId`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nothing changes

#### Scenario: Without chatRead

- **GIVEN** an embedded participant holding `chatWrite` but not `chatRead`
- **WHEN** the host calls `chatDeleteMessage`
- **THEN** the promise resolves with `error.code` `permission_denied`, the console warns, and nothing changes

#### Scenario: Without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatDeleteMessage`
- **THEN** the promise resolves with `error.code` `permission_denied` and no participant sees a change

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

### Requirement: Mentioning with @

While a participant holding `chatRead` and `chatWrite` types `@` in the chat input, it SHALL list `@all` first and then the other participants holding `chatRead`, filtered by what follows `@`, telling apart by role or join time names that differ only in accents or case; Enter inserts the `@name` chosen with the arrows. A participant who leaves SHALL leave the list. A message SHALL mention each inserted participant whose `@name` it still holds, and everyone in its chat when it holds `@all`.

#### Scenario: Mentioning someone

- **GIVEN** `ana`, `luis` and `sara` holding `chatRead` in a meeting, `ana` also holding `chatWrite`
- **WHEN** `ana` types `can you check it, @lu`, chooses `luis` with the arrows, presses Enter and sends the message
- **THEN** the message reads `can you check it, @luis` and mentions `luis`

#### Scenario: The list

- **GIVEN** `ana` holding `chatWrite` in a meeting with `luis`, who holds `chatRead`, and `pedro`, who does not
- **WHEN** she types `@` in the chat input
- **THEN** the list shows `@all` first, then `luis`, and neither `ana` nor `pedro`

#### Scenario: Names that read the same

- **GIVEN** a meeting with a moderator named `Ana López` and a speaker named `ana lopez`
- **WHEN** another participant types `@Ana`
- **THEN** both are listed, the first marked as moderator

#### Scenario: Someone who leaves

- **GIVEN** `ana` with the `@` list open showing `luis`
- **WHEN** `luis` leaves the meeting
- **THEN** the list no longer shows `luis`

#### Scenario: Mentioning the whole meeting

- **GIVEN** a speaker holding `chatWrite`
- **WHEN** they insert `@all` and send `@all we start in 5 minutes`
- **THEN** the message mentions the whole meeting

#### Scenario: Removed from the text

- **GIVEN** `ana` who inserted `@luis` in the input
- **WHEN** she deletes `@luis` from the text and sends the message
- **THEN** the message mentions nobody

### Requirement: How a mention shows

A message that mentions a participant, by name or the whole meeting, SHALL show highlighted to them, live and from the history, and every participant SHALL see highlighted in its text the `@name` of each mention it carries. Who is mentioned SHALL come from the message's `mentions`, never from its text alone. A deleted message SHALL show as deleted, without highlight.

#### Scenario: Highlighted for the mentioned participant

- **GIVEN** `sara` with the chat panel open
- **WHEN** `ana` sends `@Sara Díaz can you send the proposal?` mentioning her
- **THEN** `sara` sees the message highlighted and `@Sara Díaz` highlighted in it
- **AND** `luis` sees `@Sara Díaz` highlighted and the message not highlighted

#### Scenario: Text that names someone not mentioned

- **GIVEN** a message whose text reads `@luis hello` and whose `mentions` is empty
- **WHEN** `luis` sees it
- **THEN** the message is not highlighted for him and `@luis` is not highlighted

#### Scenario: From the history

- **GIVEN** a room that saves its chat where `ana` mentioned the member `sara` in an earlier part of the meeting
- **WHEN** `sara` reloads the page and opens the chat panel
- **THEN** that message shows highlighted to her, with no notice

#### Scenario: Deleted mention

- **GIVEN** `sara` whose chat shows a message of `ana` that mentions her
- **WHEN** `ana` deletes it
- **THEN** `sara` sees it as deleted, without highlight

### Requirement: Mention notice

While the chat panel is closed, a new message that mentions the participant SHALL raise, instead of the new-message notice, a notice reading "<sender> mentioned you" with its text and, only while they hold `chatWrite`, a field to reply; using it opens the chat, and sending from the field replies to that message and closes it. The chat button SHALL show a mention mark beside the unread count until the chat opens, they reply from the notice or no unread mention is left. Replying from the notice SHALL count the message it replies to as read, taking one from the unread count; the other unread messages stay counted.

#### Scenario: Mentioned with the chat closed

- **GIVEN** `sara` with the chat panel closed
- **WHEN** `ana` sends a message that mentions her
- **THEN** a notice reads "Ana López mentioned you" with the message's text and a field to reply, and a sound plays
- **AND** the chat button shows the mention mark and the unread count goes up by one

#### Scenario: Using the notice

- **GIVEN** `sara` with a mention notice on screen
- **WHEN** she uses it
- **THEN** the chat panel opens showing the message, and the mention mark goes away

#### Scenario: Replying from the notice

- **GIVEN** `sara` with the chat panel closed, an unread count of 3 and a mention notice from `ana`
- **WHEN** she types `on it` in the notice's field and sends it
- **THEN** every participant holding `chatRead` sees `on it` from `sara` as a reply to `ana`'s message
- **AND** the notice closes, the mention mark goes away and the unread count goes down to 2

#### Scenario: Read-only participant mentioned

- **GIVEN** `sara` holding `chatRead` but not `chatWrite`, with the chat panel closed
- **WHEN** `ana` sends a message that mentions her
- **THEN** the mention notice is raised and shows no field to reply

#### Scenario: Mentioning the whole meeting

- **GIVEN** `luis` and `sara` with the chat panel closed
- **WHEN** `ana` sends a message that mentions the whole meeting
- **THEN** both get a mention notice and `ana` gets none

#### Scenario: Mention added by an edit

- **GIVEN** `sara` with the chat panel closed
- **WHEN** `ana` edits one of her messages to mention her
- **THEN** no notice is raised, no sound plays and neither the unread count nor the mention mark changes
- **AND** once `sara` opens the chat panel, the message shows highlighted to her

### Requirement: How long a mention notice stays

The mention notice SHALL stay until it is used or closed, its message is deleted, the chat panel is opened, or a newer mention notice replaces it. While one is on screen, a newer message that does not mention the participant, a system message included, SHALL raise no notice and no sound and only add to the unread count.

#### Scenario: Plain message after a mention

- **GIVEN** `sara` with a mention notice from `ana` on screen
- **WHEN** `luis` sends a message that does not mention her
- **THEN** the mention notice stays, no other notice is raised, no sound plays and the unread count goes up by one

#### Scenario: Newer mention

- **GIVEN** `sara` with a mention notice from `ana` on screen
- **WHEN** `luis` sends a message that mentions her
- **THEN** the notice of `luis`'s message replaces the one of `ana`'s

#### Scenario: Panel opened from the toolbar

- **GIVEN** `sara` with a mention notice on screen
- **WHEN** she opens the chat panel with the chat button
- **THEN** the notice closes and the mention mark goes away

#### Scenario: Mentioning message deleted

- **GIVEN** `sara` with the chat panel closed and the mention notice of `ana`'s message on screen
- **WHEN** `ana` deletes that message
- **THEN** the notice closes, the unread count goes down by one and the mention mark goes away

### Requirement: Mentions with the chat panel open

With the chat panel open, a message that mentions the participant SHALL raise no notice and no sound and SHALL arrive highlighted. While the participant reads earlier messages, the new-messages button SHALL say that they were mentioned, with the count of new messages.

#### Scenario: Panel open at the end

- **GIVEN** `sara` with the chat panel open at the newest message
- **WHEN** `ana` sends a message that mentions her
- **THEN** no notice is raised, no sound plays and the message shows highlighted

#### Scenario: Panel scrolled up

- **GIVEN** `sara` with the chat panel open, scrolled up to an earlier message
- **WHEN** `luis` sends a message and `ana` sends one that mentions her
- **THEN** the list stays where she scrolled and the button reads "You were mentioned · 2 new"

### Requirement: What a message's mentions carry

A message SHALL carry `mentions`, each `{ type: 'all' }` or `{ type: 'participant', participantIdentity, participantName }`, in the `chatMessageReceived` and `chatMessageUpdated` webhooks and events and in the history (see the typings and the OpenAPI); its text SHALL keep each `@name` as the chat input inserted it or as `Mentions written in the text` wrote it. A list over 50 entries or 8 KB as JSON SHALL be dropped whole. In a meeting that saves its chat the server SHALL store them with the message; an edit SHALL replace them and a deletion drop them.

#### Scenario: Webhook of a mention

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** `ana` sends `@Sara Díaz can you send the proposal?` mentioning `sara`
- **THEN** the webhook's `data.text` is that text and `data.mentions` holds `{ type: 'participant' }` with `sara`'s `participantIdentity` and `participantName`

#### Scenario: Event of a mention of the meeting

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room that does not save its chat
- **WHEN** another participant sends `@all we start in 5 minutes` mentioning everyone
- **THEN** the host receives `chatMessageReceived` whose `mentions` holds `{ type: 'all' }`

#### Scenario: Someone who left

- **GIVEN** a room that saves its chat where `ana` mentioned `dave`, who then left the meeting
- **WHEN** a participant who joins later opens the chat panel
- **THEN** the message's text shows `@dave` highlighted

#### Scenario: Edit replaces the mentions

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a message of `ana` in a room that saves its chat that mentions `luis`
- **WHEN** `ana` edits it to mention `sara` instead
- **THEN** the `chatMessageUpdated` webhook's `mentions` holds only `sara`, and a participant who joins sees `sara`'s mention only

#### Scenario: Deletion drops the mentions

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a message that mentions `sara` in a room that saves its chat
- **WHEN** its author deletes it
- **THEN** the `chatMessageDeleted` webhook carries no `mentions`

### Requirement: Emoji picker in the chat input

The chat input of a participant holding `chatWrite` SHALL have an emoji button that opens a picker of every Unicode emoji by category, with search, skin tone and a row of favourites ordered by use, kept by the browser for each language. The picker SHALL show in the meeting's language and take the meeting's light or dark theme and the colours of the deployment's custom theme (`appearance`). Reactions to a message SHALL stay the 8 emoji of the meeting.

#### Scenario: Opening the picker

- **GIVEN** `ana` holding `chatWrite` in a meeting, with the chat panel open
- **WHEN** she presses the emoji button of the chat input
- **THEN** the picker opens above the input, with its categories, its search field and its favourites row

#### Scenario: Picker in the meeting's language

- **GIVEN** `ana` in a meeting whose language is Spanish
- **WHEN** she opens the picker and searches `corazón`
- **THEN** the picker's labels are in Spanish and the results hold ❤️

#### Scenario: Favourites follow use

- **GIVEN** `ana` who picked 🚀 three times in a meeting
- **WHEN** she opens the picker in a later meeting on the same browser, in the same language
- **THEN** 🚀 is in the favourites row

#### Scenario: Custom theme

- **GIVEN** an enabled custom theme with a dark base and its own `surfaceColor` and `accentColor`
- **WHEN** a participant opens the picker in a meeting
- **THEN** the picker takes the theme's surface and accent colours on a dark background

#### Scenario: Read-only chat

- **GIVEN** `luis` holding `chatRead` but not `chatWrite`
- **WHEN** he opens the chat panel
- **THEN** there is no emoji button

### Requirement: Inserting emoji

A picked emoji SHALL replace the selection, or go at the cursor, of the chat input, and the focus SHALL return there with the cursor after it. The picker SHALL stay open to pick several and SHALL close with Esc, without closing the chat panel or ending an edit or a reply, with a click outside it, or on send. It SHALL NOT insert an emoji that does not fit whole within the 500-character limit, and SHALL turn the characters counter red instead. This holds when writing, replying and editing.

#### Scenario: Several emoji at the cursor

- **GIVEN** `ana` whose chat input holds `ab` with the cursor between `a` and `b`, and the picker open
- **WHEN** she picks 😀 and then 😃
- **THEN** the input holds `a😀😃b` with the cursor before `b`, the focus in the input and the picker still open

#### Scenario: Esc closes only the picker

- **GIVEN** `ana` with the picker open in the chat panel
- **WHEN** she presses Esc
- **THEN** the picker closes and the chat panel stays open

#### Scenario: Esc while editing

- **GIVEN** `ana` editing her message `see you`, with the picker open
- **WHEN** she presses Esc
- **THEN** the picker closes and the input still edits `see you`

#### Scenario: Sending closes the picker

- **GIVEN** `ana` with the picker open and `great 🎉` in the input
- **WHEN** she presses Enter
- **THEN** the message `great 🎉` is sent and the picker closes

#### Scenario: Emoji that does not fit

- **GIVEN** `ana` whose chat input holds 499 characters, with the picker open
- **WHEN** she picks 👍
- **THEN** the input does not change and the characters counter shows `499 / 500` in red

#### Scenario: Emoji in an edit

- **GIVEN** `ana` editing her message `see you`
- **WHEN** she picks 👋 at the end and saves the edit
- **THEN** every participant sees the message `see you👋`, marked as edited

### Requirement: No emoji picker on narrow touch screens

On a device whose main pointer is coarse and cannot hover, with a screen whose shorter side is under 600 px, in either orientation, the chat input SHALL have no emoji button; the device's keyboard provides emoji, and messages typed with it behave like any other text. The answer field of a mention notice SHALL have no emoji button on any device.

#### Scenario: Phone

- **GIVEN** `ana` holding `chatWrite` on a touch phone 390 px wide
- **WHEN** she opens the chat panel
- **THEN** the chat input has no emoji button

#### Scenario: Phone held sideways

- **GIVEN** `ana` holding `chatWrite` on a touch phone of 844 x 390 px, held sideways
- **WHEN** she opens the chat panel
- **THEN** the chat input has no emoji button

#### Scenario: Tablet

- **GIVEN** `ana` holding `chatWrite` on a touch tablet of 820 x 1180 px
- **WHEN** she opens the chat panel
- **THEN** the chat input has the emoji button

#### Scenario: Narrow desktop window

- **GIVEN** `ana` holding `chatWrite` on a computer with a mouse, in a window 500 px wide
- **WHEN** she opens the chat panel
- **THEN** the chat input has the emoji button

### Requirement: Emoji data comes from the Meet server

The picker's data SHALL be served by the Meet server for each of Meet's languages and SHALL be downloaded only the first time a browser opens the picker in each language, never on joining a meeting nor from a third-party host. Later openings SHALL revalidate it without downloading it again, also in an element embedded on another origin. When the data cannot be loaded or stored, the picker SHALL show an error and the chat input SHALL keep working.

#### Scenario: Joining downloads no emoji data

- **GIVEN** a participant who never opened the picker in this browser
- **WHEN** they join a meeting and open the chat panel
- **THEN** the browser has downloaded no emoji data

#### Scenario: No third-party host

- **GIVEN** a Meet deployment whose browsers can reach only the Meet server
- **WHEN** a participant opens the picker
- **THEN** the picker shows its emoji

#### Scenario: Opening it again

- **GIVEN** a participant who already opened the picker in this browser
- **WHEN** they open it in another meeting
- **THEN** the browser revalidates the data and the server answers without sending it again

#### Scenario: Data unavailable

- **GIVEN** a browser where the emoji data cannot be loaded
- **WHEN** `ana` opens the picker, then types `hello` and presses Enter
- **THEN** the picker shows an error and `hello` is sent

#### Scenario: Embedded on another origin

- **GIVEN** the element on `https://app.example.com` showing a meeting of the Meet server on `https://meet.example.com`, where the participant already opened the picker
- **WHEN** they open the picker again
- **THEN** the data is revalidated and not downloaded again

### Requirement: Messages of only emoji

A message whose text is one to three emoji and nothing else, spaces aside, SHALL show them at double size, live and in the history; a message with any other character, or with more than three emoji, SHALL show them at the size of the text.

#### Scenario: Only emoji

- **GIVEN** a meeting with `ana` and `luis`
- **WHEN** `ana` sends `🎉🎉🎉`
- **THEN** `luis` sees the three emoji at double size

#### Scenario: Emoji next to text

- **GIVEN** a meeting with `ana` and `luis`
- **WHEN** `ana` sends `great news 🎉`
- **THEN** `luis` sees 🎉 at the size of the text

#### Scenario: Emoji between spaces

- **GIVEN** a meeting with `ana` and `luis`
- **WHEN** `ana` sends `🎉 🎉`
- **THEN** `luis` sees the two emoji at double size

#### Scenario: Four emoji

- **GIVEN** a meeting with `ana` and `luis`
- **WHEN** `ana` sends `🎉🎉🎉🎉`
- **THEN** `luis` sees them at the size of the text

### Requirement: One date per message

A message's `sendDate`, `editDate` and `deleteDate` SHALL each be the same value, in milliseconds since the epoch in UTC, on every surface unless `Message dates are bounded` changes it (embedded events, the chat panel, webhooks, the history): the date the sender's browser stamped when it sent that message, edit or deletion (`Message dates are bounded`), kept when it is delivered again to someone who joins. A system message's `sendDate`, and the `deleteDate` of a deletion through the REST API, SHALL be the server's time when it stored it.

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

#### Scenario: Deletion through the REST API

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a stored message of a room that saves its chat
- **WHEN** the integrator deletes it with `chatDeleteMessage` of the REST API
- **THEN** the REST answer and the webhook carry the same `deleteDate`, the server's time when it stored the deletion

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

### Requirement: Mentions written in the text

In the text of `chatSendMessage` and `chatEditMessage`, `@` and the `participantIdentity` of another participant holding `chatRead` (the longest run of `[a-z0-9_-]`) SHALL mention them once, written as `@` and their name, so readers get `@Name` and the message's `mentions`. `@all` SHALL mention everyone in the chat, as written. An `@` right after a letter, digit or `_`, as in the chat input, and any other `@` SHALL stay as written and mention nobody.

#### Scenario: Identity written as a name

- **GIVEN** a meeting with `ana`, named `Ana López`, holding `chatRead`
- **WHEN** a host calls `chatSendMessage` with `@` and `ana`'s `participantIdentity`, followed by `, can you see it?`
- **THEN** every participant holding `chatRead` reads `@Ana López, can you see it?`
- **AND** the message's `mentions` holds `{ type: 'participant' }` with `ana`'s `participantIdentity` and `participantName`

#### Scenario: Identity of nobody in the meeting

- **GIVEN** a meeting where `dave` left
- **WHEN** a host calls `chatSendMessage` with `@` and `dave`'s `participantIdentity`
- **THEN** the message reads the identity as written and mentions nobody

#### Scenario: Participant without chatRead

- **GIVEN** a meeting with `pedro`, who does not hold `chatRead`
- **WHEN** a host calls `chatSendMessage` with `@` and `pedro`'s `participantIdentity`
- **THEN** the message reads the identity as written and mentions nobody

#### Scenario: Own identity

- **WHEN** a host calls `chatSendMessage` with `@` and the local participant's own identity
- **THEN** the message reads the identity as written and mentions nobody

#### Scenario: @ inside a word

- **WHEN** a host calls `chatSendMessage` with `write to info@meeting.com`
- **THEN** the message reads `write to info@meeting.com` and mentions nobody

#### Scenario: Same participant twice

- **WHEN** a host calls `chatSendMessage` with a text that names `ana`'s identity after `@` twice
- **THEN** both read `@Ana López` and the message's `mentions` holds `ana` once

#### Scenario: Too long once written as names

- **GIVEN** a meeting with `ana`, whose name is longer than her identity
- **WHEN** a host calls `chatSendMessage` with a text of 500 characters that names her identity after `@`
- **THEN** the promise resolves with `error.code` `invalid_parameters` and nobody receives a message

### Requirement: A message id names one message of the room

`messageId` SHALL name one message of its room. A participant's SHALL be their `participantIdentity`, a colon and a UUID; a system message's SHALL be a UUID alone. A participant's message whose `messageId` does not carry the identity the media server or their saving connection gives its sender SHALL be neither shown nor stored, encrypted meetings included.

#### Scenario: Message of a participant

- **GIVEN** an embedded participant `alice` holding `chatWrite`
- **WHEN** she sends `hello`
- **THEN** her host receives `chatMessageReceived` whose `messageId` is her `participantIdentity`, a colon and a UUID

#### Scenario: System message

- **WHEN** the integrator sends a system message with `chatSendSystemMessage`
- **THEN** the `messageId` of the answer is a UUID alone

#### Scenario: Id copied from another participant

- **GIVEN** a meeting of a room that does not save its chat, or an encrypted one, where `alice` sent `hello`
- **WHEN** a modified client of `mallory` sends `fake` with the `messageId` of `hello`
- **THEN** no participant's chat panel shows `fake`, and `hello` stays as it was

#### Scenario: Copied id in a room that saves its chat

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat whose server cannot store messages, where `alice` sent `hello`
- **WHEN** a modified client of `mallory` sends the server `fake` with the `messageId` of `hello`, and storage is back
- **THEN** the history holds `hello` and not `fake`, and one `chatMessageReceived` webhook is delivered, for `hello`

#### Scenario: Message of the history

- **GIVEN** a participant whose chat panel shows a message loaded from the history
- **WHEN** their host calls `chatAddReaction` with the `messageId` the message came with
- **THEN** that message, and no other, gets the reaction

### Requirement: Moderators chat

A room whose chat is enabled SHALL have a second chat, the moderators chat: participants whose `role` is `moderator` SHALL read it with `chatRead` and write in it with `chatWrite`. Unless one on it or on the list of chats says otherwise, every requirement of this capability SHALL hold in each chat on its own: the panel is open for a chat while it shows it, and here these readers and writers stand for the holders of `chatRead` and `chatWrite`. Mentions and replies SHALL stay in their chat.

#### Scenario: Message between moderators

- **GIVEN** a meeting with two moderators, `ana` and `marcos`, holding `chatRead` and `chatWrite`, and a speaker holding both too
- **WHEN** `ana` sends `shall we admit them?` in the moderators chat
- **THEN** `marcos` sees it in his moderators chat, and neither of them in the chat with everyone
- **AND** the speaker's client receives nothing of it

#### Scenario: Moderator without chatWrite

- **GIVEN** a room whose moderator role denies `chatWrite`, and a moderator of it holding `chatRead`
- **WHEN** they open the moderators chat
- **THEN** it shows the messages and the read-only notice in place of the input

#### Scenario: Member short of a moderator permission

- **GIVEN** a member with the moderator base role whose `chatWrite` a room manager denied, so that `participantList` reports them as `speaker`
- **WHEN** they open the chat panel
- **THEN** it shows the chat with everyone, with no moderators chat

#### Scenario: Moderator without chatRead

- **GIVEN** a room whose moderator role denies `chatRead`
- **WHEN** a moderator joins and another participant writes in either chat
- **THEN** they see no chat button and receive nothing

#### Scenario: Chat disabled

- **GIVEN** a room with `config.chat.enabled` false
- **WHEN** a moderator joins its meeting
- **THEN** neither chat can be opened

#### Scenario: Reaction, edit and deletion

- **GIVEN** `ana` and `marcos` in the moderators chat, where `ana` sent `at ten`
- **WHEN** `marcos` reacts with `thumbs_up`, `ana` edits it to `at eleven` and then deletes it
- **THEN** each change shows to both as in the chat with everyone, and to no one else

#### Scenario: Mentioning in the moderators chat

- **GIVEN** a meeting with the moderators `ana` and `marcos` and the speaker `lucia`, all holding `chatRead` and with the chat panel closed but for `ana`
- **WHEN** `ana` types `@` in the moderators chat, sees `@all` and `marcos` listed and not `lucia`, and sends `@all two minutes left`
- **THEN** `marcos` gets the mention notice and `lucia` gets nothing

#### Scenario: Events of the moderators chat

- **GIVEN** an embedded moderator and an embedded speaker, both holding `chatRead`
- **WHEN** another moderator sends a message in the moderators chat and reacts to it
- **THEN** the moderator's host receives `chatMessageReceived` and `chatMessageReactionsChanged` with `channel` `moderators`
- **AND** the speaker's host receives neither

#### Scenario: Webhooks of the moderators chat

- **GIVEN** a registered webhook subscribed to the four chat events and a meeting of a room that saves its chat
- **WHEN** a moderator sends a message in the moderators chat, reacts to it, edits it and deletes it
- **THEN** `chatMessageReceived`, `chatMessageReactionsChanged`, `chatMessageUpdated` and `chatMessageDeleted` are delivered once each with `channel` `moderators`

#### Scenario: Earlier moderators' messages

- **GIVEN** a room that saves its chat with `chat.history` `all_meetings`, whose moderators wrote `old` in their chat in its previous meeting
- **WHEN** a moderator and a speaker join the next meeting
- **THEN** the moderator finds `old` in the moderators chat under that meeting's divider, and the speaker finds it nowhere

### Requirement: Gaining or losing the moderators chat

When a participant starts or stops reading the moderators chat during the meeting, it SHALL appear or go without rejoining, and the notice of their role or permissions change SHALL say so. A newly promoted moderator SHALL find in it what `chat.history` allows or, in a room that does not save its chat, only what is sent from then on. Whoever loses it SHALL keep none of its messages, notices or unread count, and a chat panel open on it or on the list SHALL show the chat with everyone.

#### Scenario: Promoted with the panel open

- **GIVEN** a speaker holding `chatRead` and `chatWrite` with the chat panel open, in a room that saves its chat with `chat.history` `current_meeting` whose moderators wrote `hello` in their chat
- **WHEN** a moderator promotes them
- **THEN** the notice reads "You have been promoted to moderator" and "You can now read and write in the moderators chat"
- **AND** the chat panel gains the back arrow to the list, and the moderators chat shows `hello` without a notice or an unread count for it

#### Scenario: Promoted without chatWrite

- **GIVEN** a room whose moderator role denies `chatWrite`, and a speaker without it
- **WHEN** a moderator promotes them
- **THEN** the second line of the notice reads "You can now read the moderators chat"

#### Scenario: Promoted in a room that does not save its chat

- **GIVEN** a meeting of a room with `config.chat.persist` false whose moderators wrote `hello` in their chat
- **WHEN** a speaker is promoted and a moderator then writes `welcome`
- **THEN** the moderators chat of the promoted participant shows `welcome` and not `hello`

#### Scenario: Demoted while reading the moderators chat

- **GIVEN** a promoted moderator with the chat panel open on the moderators chat
- **WHEN** a moderator demotes them
- **THEN** the panel shows the chat with everyone, without list or back arrow, and the notice reads "Your moderator role has been removed" and "The moderators chat is closed for you"
- **AND** the unread count of the chat button counts only the chat with everyone

#### Scenario: Demoted with a mention notice on screen

- **GIVEN** a promoted moderator with the chat panel closed and a mention notice of the moderators chat on screen
- **WHEN** they are demoted
- **THEN** that notice goes and its reply field can no longer be used

#### Scenario: Member given the moderator role

- **GIVEN** an identified guest with the speaker role and no custom permissions in the meeting
- **WHEN** a room manager changes their base role to moderator
- **THEN** the moderators chat appears to them without rejoining
- **AND** the notice that their permissions were updated says that they have it

### Requirement: Server enforcement of the moderators chat

The media server SHALL deliver the moderators chat only to its readers and accept it only from its writers, whatever a modified client sends, from the first message after a change of role. The server SHALL check the sender again before it stores a message, reaction, edit or deletion of it and sends its webhook, and SHALL answer `403` to any other valid token that asks for its history. `Moderators chat in encrypted meetings` rules what the media server cannot read.

#### Scenario: Speaker writes with a modified client

- **GIVEN** a speaker holding `chatRead` and `chatWrite` in a meeting of a room that saves its chat
- **WHEN** a modified client of theirs sends a message to the moderators chat, through the media server and through a saving connection
- **THEN** no moderator receives it, the history does not hold it and no webhook is sent

#### Scenario: Moderator writes to a speaker with a modified client

- **WHEN** a modified client of a moderator addresses a message of the moderators chat to a speaker
- **THEN** the media server does not deliver it to the speaker

#### Scenario: Speaker asks for the moderators' history

- **GIVEN** a speaker holding `chatRead` in a meeting of a room that saves its chat
- **WHEN** their client asks the server for the history of the moderators chat
- **THEN** the server answers `403`

#### Scenario: Speaker changes a moderators' message

- **GIVEN** a speaker holding `chatWrite` and `chatAdmin`, and a saved message of the moderators chat whose `messageId` they learned outside Meet
- **WHEN** a modified client of theirs reacts to it and deletes it through a saving connection
- **THEN** the stored message does not change and no webhook is sent

#### Scenario: First message after a promotion

- **GIVEN** a speaker who already wrote in the chat with everyone of a room that saves its chat, and is then promoted
- **WHEN** they send `thanks` in the moderators chat
- **THEN** the history holds `thanks` and one `chatMessageReceived` webhook is delivered for it

#### Scenario: Demotion handled by another replica

- **GIVEN** two Meet replicas and a promoted moderator whose saving connection replica A holds
- **WHEN** replica B handles their demotion and a modified client of theirs then sends a message of the moderators chat to replica A
- **THEN** the message is neither stored nor sent as a webhook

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

### Requirement: Notices of the two chats

Every notice of a message of the moderators chat SHALL carry the label "Moderators only" and open that chat, and a reply from a mention notice SHALL go to the chat of its message. With the chat panel open on the list or the other chat, a message SHALL only add to the unread count, but one that mentions the participant SHALL raise its mention notice. One notice at most SHALL show for both chats (`How long a mention notice stays`); opening the list SHALL close it and keep counts and marks.

#### Scenario: Message with the panel closed

- **GIVEN** a moderator with the chat panel closed
- **WHEN** another moderator sends a message in the moderators chat
- **THEN** the new-message notice carries "Moderators only", and using it opens the chat panel on the moderators chat

#### Scenario: System message for the moderators

- **GIVEN** a moderator with the chat panel closed
- **WHEN** the integrator calls `chatSendSystemMessage` with `channel` `moderators`
- **THEN** the "Notice" notification carries "Moderators only", and using it opens the moderators chat

#### Scenario: Replying from a mention notice

- **GIVEN** a moderator with a mention notice of the moderators chat on screen
- **WHEN** they write `on my way` in its field and send it
- **THEN** it is sent as a reply in the moderators chat, and no speaker receives it

#### Scenario: Opening the list with a mention notice on screen

- **GIVEN** a moderator with the chat panel closed and a mention notice of the moderators chat on screen
- **WHEN** they open the chat panel with the chat button
- **THEN** the notice closes, and the row of the moderators chat shows the mention mark and its unread count until they open it

#### Scenario: Message in the other chat

- **GIVEN** a moderator with the chat panel open on the chat with everyone
- **WHEN** another moderator sends a message that mentions nobody in the moderators chat
- **THEN** no notice is raised, no sound plays and the back arrow counts one more

#### Scenario: Mention in the other chat

- **GIVEN** a moderator with the chat panel open on the chat with everyone
- **WHEN** another moderator mentions them in the moderators chat
- **THEN** the mention notice is raised with "Moderators only", and using it changes the panel to the moderators chat

### Requirement: Moderators chat in encrypted meetings

In an encrypted meeting, where the media server cannot tell the two chats apart, a message of the moderators chat SHALL be sent only to its readers, and a reader's interface SHALL discard, without showing, counting or reporting it to the host, whatever reaches it in this chat from a participant the media server names who may not write in it. The different-key notice SHALL show in this chat only for a participant who is a moderator, and in the chat with everyone for anyone.

#### Scenario: Moderators of an encrypted room

- **GIVEN** an encrypted room with two moderators and a speaker who hold the same key
- **WHEN** a moderator sends a message in the moderators chat
- **THEN** the other moderator sees it in clear and the speaker's client receives nothing

#### Scenario: Speaker smuggles a message

- **GIVEN** an encrypted room with two moderators and a speaker who hold the same key
- **WHEN** a modified client of the speaker sends a message of the moderators chat to both moderators
- **THEN** neither sees it, their unread count does not change and their hosts receive no `chatMessageReceived`

#### Scenario: Different key of a speaker and of a moderator

- **GIVEN** an encrypted meeting with the moderator `ana`
- **WHEN** a speaker joins with another key, and then a moderator does
- **THEN** her chat with everyone shows two different-key notices and her moderators chat shows one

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

### Requirement: Notice of a finished recording

When a recording ends `complete` while its meeting runs, the server SHALL send to the chat with everyone once a system message `Recording finished: <link>`, the link to the recording view page `/recording/{recordingId}` without a secret (see `deployment`). It SHALL reach and be stored as any system message. A room with the chat disabled, a meeting already ended or any other final status SHALL get none; a failure leaves the end reported.

#### Scenario: Recording finished during the meeting

- **GIVEN** a meeting with a participant holding `chatRead` and a recording in progress
- **WHEN** the recording is stopped and ends `complete`
- **THEN** the participant sees the system message `Recording finished:` followed by the link to the recording view page of that recording in the chat with everyone

#### Scenario: Opening the link

- **GIVEN** a participant who joined with an access link and sees the notice of a finished recording
- **WHEN** they select its link
- **THEN** the recording view page of that recording opens in a new browser tab with the participant's access to the room, and answers as `Recording view page` of `recordings` specifies for that access

#### Scenario: Stored in a room that saves its chat

- **GIVEN** a room that saves its chat
- **WHEN** a recording of its meeting ends `complete`
- **THEN** the message is stored before it is delivered and one `chatMessageReceived` webhook carries it, with `sender.type` `system`

#### Scenario: End seen by the scheduled clean-up

- **GIVEN** a meeting whose recording ended `complete` without its end reaching Meet
- **WHEN** the scheduled clean-up finds the recording ended while the meeting still runs
- **THEN** the chat with everyone gets the message once

#### Scenario: Recording finished after the meeting

- **GIVEN** a meeting that ends while recording
- **WHEN** the recording ends `complete` after the meeting has ended, also when a newer meeting of the room runs
- **THEN** no message is sent or stored

#### Scenario: Recording that did not complete

- **WHEN** a recording ends `failed`, `aborted` or `limit_reached`
- **THEN** the chat gets no message about it

#### Scenario: Chat disabled

- **GIVEN** a room with the chat disabled
- **WHEN** a recording of its meeting ends `complete`
- **THEN** no message is sent or stored

#### Scenario: Notice that cannot be stored

- **GIVEN** a room that saves its chat whose storage is unavailable
- **WHEN** a recording ends `complete`
- **THEN** `recordingEnded` is sent and the chat gets no message

#### Scenario: Several replicas

- **GIVEN** a deployment with several Meet replicas that receive the end of the same recording
- **WHEN** the recording ends `complete`
- **THEN** the chat gets the message once

### Requirement: Chat history through the REST API

`GET /api/v1/rooms/{roomId}/chat/messages` (`chatListMessages`), API key only (401 otherwise), SHALL answer the room's stored messages newest first, of both chats and every meeting whatever `chat.history` says, deleted ones as `chatMessageDeleted` carries them, narrowed by `channel` and `meetingId`, in pages of `maxItems` (1 to 100, default 10) and `nextPageToken`. A room whose config does not save its chat SHALL answer none; an unknown room 404.

#### Scenario: Whole history

- **GIVEN** a room that saves its chat, with `chat.history` `none`, whose two meetings stored 12 messages in the chat with everyone and 3 in the moderators chat
- **WHEN** the integrator calls `chatListMessages` with the API key
- **THEN** the request answers 200 with the 10 newest of the 15, newest first, and a `nextPageToken`
- **AND** calling it again with that `nextPageToken` answers the other 5 and no `nextPageToken`

#### Scenario: One chat of one meeting

- **GIVEN** a room that saves its chat whose two meetings stored messages in both chats
- **WHEN** the integrator calls `chatListMessages` with `channel` `moderators` and the `meetingId` of the first meeting
- **THEN** the request answers only the messages of the moderators chat of that meeting

#### Scenario: Deleted message

- **GIVEN** a room that saves its chat where a moderator deleted `spam`
- **WHEN** the integrator calls `chatListMessages`
- **THEN** the message is listed in its place with `text` `""`, its `deleteDate` and `deletedBy`, and no `reactions` or `files`

#### Scenario: Room that does not save

- **GIVEN** a room with `config.chat.persist` false whose meeting exchanged messages
- **WHEN** the integrator calls `chatListMessages`
- **THEN** the request answers 200 with no message

#### Scenario: Unknown room

- **WHEN** the integrator calls `chatListMessages` for a room that does not exist
- **THEN** the request answers 404

#### Scenario: Without the API key

- **WHEN** a client calls `chatListMessages` with a room member token holding `chatRead`, an access token of an administrator, or no credential
- **THEN** the request answers 401

#### Scenario: Invalid parameters

- **WHEN** the integrator calls `chatListMessages` with `maxItems` 0 or `channel` `speakers`
- **THEN** the request answers 422

#### Scenario: Invalid page token

- **WHEN** the integrator calls `chatListMessages` with a `nextPageToken` it was not given
- **THEN** the request answers 400

### Requirement: Deleting a message through the REST API

`DELETE /api/v1/rooms/{roomId}/chat/messages/{messageId}` (`chatDeleteMessage`), API key only (401 otherwise), SHALL delete a stored message, system ones too, with or without a meeting, as a moderator's deletion does but with `deletedBy` `{ type: 'system' }`, answering 200 with it, again 200 without a second notice for one already deleted, 404 for an unknown room or message or a room that does not save its chat, and 500 when it cannot store it.

#### Scenario: During the meeting

- **GIVEN** a meeting of a room that saves its chat where `mallory` sent `spam`
- **WHEN** the integrator calls `chatDeleteMessage` with the API key and its `messageId`
- **THEN** the request answers 200 with the message, whose `text` is `""` and `deletedBy` `{ type: 'system' }`
- **AND** the participants holding `chatRead` see it deleted at once, and one `chatMessageDeleted` webhook is delivered

#### Scenario: After the meeting

- **GIVEN** a room that saves its chat whose ended meeting stored `spam`
- **WHEN** the integrator deletes it with `chatDeleteMessage` and a participant of a later meeting loads that message from the history
- **THEN** the request answers 200 and the participant sees "Message deleted" in its place

#### Scenario: System message

- **GIVEN** a stored system message
- **WHEN** the integrator deletes it with `chatDeleteMessage`
- **THEN** the request answers 200 and the message shows deleted

#### Scenario: Deleted twice

- **GIVEN** a message the integrator already deleted
- **WHEN** it calls `chatDeleteMessage` for it again
- **THEN** the request answers 200 with the message as it was deleted and no second webhook is delivered

#### Scenario: Message not stored

- **GIVEN** a meeting of a room with `config.chat.persist` false where a participant sent `hello`
- **WHEN** the integrator calls `chatDeleteMessage` with its `messageId`
- **THEN** the request answers 404 and the participants still see `hello`

#### Scenario: Unknown room

- **WHEN** the integrator calls `chatDeleteMessage` for a room that does not exist
- **THEN** the request answers 404

#### Scenario: Storage unavailable

- **GIVEN** a room that saves its chat whose storage does not answer
- **WHEN** the integrator calls `chatDeleteMessage`
- **THEN** the request answers 500 and the participants still see the message

#### Scenario: Without the API key

- **WHEN** a client calls `chatDeleteMessage` with a room member token holding `chatAdmin`, or without any credential
- **THEN** the request answers 401

#### Scenario: Two replicas

- **GIVEN** two Meet replicas sharing MongoDB and Redis, and a meeting of a room that saves its chat whose participants are connected through the first replica
- **WHEN** the integrator's `chatDeleteMessage` reaches the second replica
- **THEN** every participant holding `chatRead` sees the message deleted and one `chatMessageDeleted` webhook is delivered

### Requirement: chatAddReaction command

The embedded command `chatAddReaction({ messageId, reaction })` SHALL add the local participant's `reaction` to the message the chat shows with that `messageId`, gated by `chatWrite` (see `embedded-api`), and resolve `{ success: true }`, also when it was already there. It SHALL fail with a console warning: `not_found` for a message the chat does not show, `invalid_parameters` for a deleted or system message or another value, `not_available` with chat off, `permission_denied` without `chatRead`.

#### Scenario: Host adds a reaction

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message received through `chatMessageReceived`
- **WHEN** the host calls `chatAddReaction({ messageId, reaction: 'thumbs_up' })` with that message's `messageId`
- **THEN** every participant holding `chatRead` sees `thumbs_up` from that participant under the message
- **AND** the promise resolves `{ success: true }`

#### Scenario: Same command twice

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatAddReaction` twice with the same `messageId` and `thumbs_up`
- **THEN** the message shows one `thumbs_up` from that participant and the host receives one `chatMessageReactionsChanged`
- **AND** both promises resolve `{ success: true }`

#### Scenario: Unknown message

- **WHEN** the host calls `chatAddReaction` with a `messageId` the chat does not show
- **THEN** the promise resolves with `error.code` `not_found`, the console warns, and nothing changes

#### Scenario: System message

- **WHEN** the host calls `chatAddReaction` with the `messageId` of a system message
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nothing changes

#### Scenario: Chat disabled

- **GIVEN** an embedded participant holding `chatWrite` in a room whose chat is disabled
- **WHEN** the host calls `chatAddReaction`
- **THEN** the promise resolves with `error.code` `not_available`

#### Scenario: Deleted message

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a deleted message
- **WHEN** the host calls `chatAddReaction` with its `messageId` and `thumbs_up`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nothing changes

#### Scenario: Value that is not a reaction

- **WHEN** the host calls `chatAddReaction` with `reaction` `'👍'`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nothing changes

#### Scenario: Without chatRead

- **GIVEN** an embedded participant holding `chatWrite` but not `chatRead`
- **WHEN** the host calls `chatAddReaction`
- **THEN** the promise resolves with `error.code` `permission_denied`, the console warns, and nothing changes

#### Scenario: Without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatAddReaction`
- **THEN** the promise resolves with `error.code` `permission_denied` and no participant sees a reaction

#### Scenario: Former command

- **WHEN** the host calls `chatReactToMessage` with a `messageId` and `thumbs_up`
- **THEN** Meet ignores it and no reaction is added

### Requirement: chatRemoveReaction command

The embedded command `chatRemoveReaction({ messageId, reaction })` SHALL remove the local participant's `reaction` from the message the chat shows with that `messageId`, gated and failing as `chatAddReaction`, and resolve `{ success: true }`; a reaction that is not there SHALL change nothing and still succeed.

#### Scenario: Host removes a reaction

- **GIVEN** an embedded participant whose `thumbs_up` is on a message
- **WHEN** the host calls `chatRemoveReaction({ messageId, reaction: 'thumbs_up' })`
- **THEN** the participant's `thumbs_up` is removed from the message for every participant holding `chatRead`
- **AND** the promise resolves `{ success: true }`

#### Scenario: Reaction that is not there

- **GIVEN** an embedded participant without a `red_heart` on a message
- **WHEN** the host calls `chatRemoveReaction` with its `messageId` and `red_heart`
- **THEN** nothing changes, the host receives no `chatMessageReactionsChanged` and the promise resolves `{ success: true }`

#### Scenario: Others' reactions stay

- **GIVEN** a message with `thumbs_up` from `bob` and from the local participant
- **WHEN** the host calls `chatRemoveReaction` with its `messageId` and `thumbs_up`
- **THEN** the message keeps `thumbs_up` from `bob` only

#### Scenario: Unknown message

- **WHEN** the host calls `chatRemoveReaction` with a `messageId` the chat does not show
- **THEN** the promise resolves with `error.code` `not_found`, the console warns, and nothing changes
