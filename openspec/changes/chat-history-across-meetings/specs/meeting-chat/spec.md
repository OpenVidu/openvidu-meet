# Spec Delta

## ADDED Requirements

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

### Requirement: Meetings are separated by a date chip

With `chat.history` `all_meetings`, the chat panel SHALL show, centered above the messages of each meeting, a chip with the meeting's start date ("Today", "Yesterday" or the date in the interface language); when two meetings shown started on the same day, their chips SHALL add each one's start time. The current meeting SHALL have its chip when the messages of an earlier meeting are shown above it.

#### Scenario: Two meetings on different days

- **GIVEN** a room with `chat.history` `all_meetings` whose meeting of 11 November exchanged `hello`, and a meeting today where `hi` was sent
- **WHEN** a participant joins today's meeting and scrolls up
- **THEN** `hello` is under a chip for 11 November and `hi` under a chip reading "Today"

#### Scenario: Two meetings on the same day

- **GIVEN** a room with `chat.history` `all_meetings` whose meeting earlier today, started at 10:00, exchanged `hello`, and a meeting started at 16:30 today where `hi` was sent
- **WHEN** a participant joins the second meeting
- **THEN** `hello` is under a chip reading "Today" with 10:00 and `hi` under a chip reading "Today" with 16:30

#### Scenario: Only the current meeting shown

- **GIVEN** a meeting of a room with `chat.history` `current_meeting` where `hi` was sent
- **WHEN** a participant joins it
- **THEN** the chat panel shows `hi` and no date chip

### Requirement: Values of the history setting

`config.chat.history` SHALL be one of `none`, `current_meeting` or `all_meetings`, answered with `422` naming `chat.history` otherwise, at creation and on update, and SHALL keep its value when an update omits it, also while saving or chat is off.

#### Scenario: Unknown value on update

- **WHEN** `roomUpdateConfig` is called with `config` `{ "chat": { "enabled": true, "history": "forever" } }`
- **THEN** the server answers `422` naming `chat.history` and the stored config is unchanged

#### Scenario: Saving turned off keeps the history setting

- **GIVEN** a room with `chat.persist` `true` and `chat.history` `all_meetings`
- **WHEN** `roomUpdateConfig` is called with `config` `{ "chat": { "enabled": true, "persist": false } }`
- **THEN** `chat.history` stays `all_meetings`

## MODIFIED Requirements

### Requirement: Delivery and display

A sent message SHALL reach, through the media server, only the participants of the meeting who hold `chatRead` when it is sent, and the server in a room that saves its chat (`Saving the room's chat`), in the order it was sent, so a participant without `chatRead` does not receive it even with a client that bypasses the interface. In a room that saves its chat and whose `chat.history` is not `none`, it SHALL also reach those who start holding `chatRead` while it is unconfirmed (`Messages still being saved reach those who join`). It SHALL be shown labelled with the sender's display name; the sender sees it labelled as their own. Addresses in a message SHALL be shown as links.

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

### Requirement: What a participant who joins sees

In a meeting of a room that saves its chat, a participant holding `chatRead` who joins, reloads, reconnects or is granted it during the meeting SHALL find in the chat panel, before newer messages and each once, the stored messages `chat.history` allows: none with `none` (`No earlier messages`), the current meeting's with `current_meeting`, and the room's earlier meetings' too with `all_meetings`. With `current_meeting` or `all_meetings`, loaded messages, and those received while the connection was lost until the history reloads, are not new messages (`New-message notice`): they SHALL NOT raise a notice, play a sound or add to the unread count.

#### Scenario: Late joiner

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `alice` sent `hello` and `bob` sent `hi alice`
- **WHEN** `carol`, holding `chatRead`, joins the meeting and opens the chat panel
- **THEN** the panel shows `hello` labelled `alice` followed by `hi alice` labelled `bob`

#### Scenario: Earlier meeting not shown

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
- **THEN** the panel shows `old-1` to `old-15` under the previous meeting's chip, followed by `new-1` to `new-10` under the current meeting's chip

#### Scenario: History unavailable

- **GIVEN** a meeting of a room that saves its chat whose server cannot read its history
- **WHEN** a participant joins and another participant then sends `hello`
- **THEN** the chat panel shows `hello` and no error

### Requirement: Senders and their labels

The server SHALL store each message with the sender the media server reports, whatever the client claims, with that sender's display name and participant type (`user`, `identified_guest` or `anonymous`). A participant SHALL see their own saved messages as their own: a user or identified guest in every meeting of the room, an anonymous participant in the same meeting and the same browser. Other participants SHALL see an anonymous sender's messages labelled "Anonymous" next to the name in every room, saved or live. A saved message whose sender no longer has access to the room SHALL be shown with the name it was saved with and labelled "Former member", worked out when the history is served, without rewriting the stored message: an identified guest whose room member was removed, a deleted user account, or a user who is neither a member, the owner nor an administrator while the room's user access is off. A sender whose identity is a current member's never has it.

#### Scenario: Anonymous participant reloads

- **GIVEN** an anonymous participant who sent `hello` in a meeting of a room that saves its chat with `chat.history` `current_meeting`
- **WHEN** they reload the page and enter the same meeting again in the same browser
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

### Requirement: New-message notice

While the chat panel is closed, a message from another participant SHALL raise a notice naming the sender with an action that opens the chat, play a sound and add to the unread count on the chat button. A newer message SHALL replace the notice on screen, and opening the panel SHALL clear the unread count. Messages loaded from the history, received while the connection was lost in a room that saves its chat and whose `chat.history` is not `none` until its history reloads, received before the participant's chat appeared, or forwarded while unconfirmed (`What a participant who joins sees`, `Messages still being saved reach those who join`) are not new messages.

#### Scenario: Message with the panel closed

- **GIVEN** a participant with the chat panel closed
- **WHEN** another participant sends a message
- **THEN** a notice names the sender and offers to open the chat
- **AND** using it opens the chat panel showing the message

#### Scenario: No messages yet

- **GIVEN** a participant who has just joined a meeting without messages
- **WHEN** the meeting is shown
- **THEN** the chat button shows no unread count

### Requirement: Chat saving toggle in the room wizard

The console room wizard's Meeting step SHALL show a "Save the room's chat" toggle bound to `config.chat.persist`, nested under the chat toggle and disabled keeping its value while chat is off, and under it the question "People who join the meeting see" bound to `config.chat.history`, with the answers "No earlier messages" (`none`), with the help line "As without saving: only what is written while they are in the meeting; reloading clears it", "What was said in this meeting" (`current_meeting`) and "Also earlier meetings" (`all_meetings`), disabled keeping its value while saving or chat is off. While end-to-end encryption is on, the saving toggle SHALL be disabled and off, the question disabled, and the restrictions the wizard lists for encryption SHALL say that chat messages are not saved; turning encryption off again, from any step of the wizard, SHALL restore the toggle's value.

#### Scenario: Chat turned off disables the saving toggle

- **GIVEN** a room manager creating a room in the wizard, with "Save the room's chat" on
- **WHEN** they turn chat off in the Meeting step
- **THEN** the saving toggle and the question are shown disabled, the toggle still on
- **AND** turning chat on again enables both, the toggle still on

#### Scenario: Defaults of a new room

- **GIVEN** a room manager on the Meeting step of the wizard for a new room
- **WHEN** they read the chat options
- **THEN** "Save the room's chat" is on and "People who join the meeting see" answers "What was said in this meeting"

#### Scenario: Saving turned off disables the question

- **GIVEN** a wizard with "Save the room's chat" on and "Also earlier meetings" chosen
- **WHEN** the room manager turns saving off
- **THEN** the question is disabled and keeps "Also earlier meetings"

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
- **THEN** "Save the room's chat" is off and the question, disabled, answers "Also earlier meetings"
