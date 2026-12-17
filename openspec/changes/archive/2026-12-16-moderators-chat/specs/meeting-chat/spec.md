# Spec Delta

## ADDED Requirements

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
- **WHEN** `ana` types `@` in the moderators chat, sees `@meeting` and `marcos` listed and not `lucia`, and sends `@meeting two minutes left`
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

Opening the chat panel SHALL show a participant who reads both chats a list: the chat with everyone and then the moderators chat, labelled "Moderators only", each with its last message, the time of it and its unread count. Opening one SHALL clear only its count and show a back arrow to the list with the unread count of the other. The chat button SHALL count the unread messages of both. A participant who reads only the chat with everyone SHALL go straight to it, with no list or arrow to one.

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

### Requirement: Notices of the two chats

Every notice of a message of the moderators chat SHALL carry the label "Moderators only" and open that chat, and a reply from a mention notice SHALL go to the chat of its message. With the chat panel open on the list or the other chat, a message SHALL only add to the unread count, but one that mentions the participant SHALL raise its mention notice. One notice at most SHALL show for both chats (`How long a mention notice stays`); opening the list SHALL close it and keep counts and marks.

#### Scenario: Message with the panel closed

- **GIVEN** a moderator with the chat panel closed
- **WHEN** another moderator sends a message in the moderators chat
- **THEN** the new-message notice carries "Moderators only", and using it opens the chat panel on the moderators chat

#### Scenario: System message for the moderators

- **GIVEN** a moderator with the chat panel closed
- **WHEN** the integrator calls `chatSendMessage` with `channel` `moderators`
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

Above its messages, the moderators chat SHALL say "Only moderators read this chat. Messages will be saved" in a room that saves its chat, "Only moderators read this chat. It is deleted when the meeting ends" in one that does not, and "End-to-end encrypted. Only the moderators of this meeting can read these messages. They are not saved when it ends" in an encrypted one. With no message it SHALL say "No messages yet" and "Only the moderators of this meeting write here".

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
- **THEN** it says that it is end-to-end encrypted, that only the moderators of the meeting can read it and that it is not saved

## MODIFIED Requirements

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

`POST /api/v1/meetings/{roomId}/chat/messages` (`chatSendMessage`) SHALL send the trimmed `text` to the chat `channel` names, `all` (the default) or `moderators`, of the room's meeting as a new system message (`participant.type` `system`) and answer 201 with it, also with no moderator in the meeting. With only the API key accepted (401 otherwise), it SHALL answer 404 without the room or a meeting, 409 with chat disabled, 422 for a blank `text`, one over 500 characters or another `channel`, 503 with the media server unreachable and 500 when a saving room cannot store it, delivering nothing.

#### Scenario: System message in a meeting

- **GIVEN** a meeting with two participants holding `chatRead` and one without it
- **WHEN** the integrator calls `chatSendMessage` with the API key and `text` `The session ends in 5 minutes`
- **THEN** the request answers 201 with the message, whose `participant.type` is `system`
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
- **WHEN** the integrator calls `chatSendMessage` for it
- **THEN** the request answers 404 and nothing is kept for a later meeting

#### Scenario: Chat disabled

- **GIVEN** a meeting of a room whose chat is disabled
- **WHEN** the integrator calls `chatSendMessage` for it
- **THEN** the request answers 409 and nobody receives anything

#### Scenario: Invalid text

- **WHEN** the integrator calls `chatSendMessage` with a blank `text`, or one of 501 characters
- **THEN** the request answers 422 and nobody receives anything

#### Scenario: Without the API key

- **WHEN** a client calls `chatSendMessage` with a room member token holding `chatWrite`, or without any credential
- **THEN** the request answers 401

#### Scenario: Storage unavailable

- **GIVEN** a meeting of a room that saves its chat whose storage is unavailable
- **WHEN** the integrator calls `chatSendMessage`
- **THEN** the request answers 500 and nobody receives the message

#### Scenario: Media server unreachable

- **GIVEN** a room whose media server refuses the connection
- **WHEN** the integrator calls `chatSendMessage` for it
- **THEN** the request answers 503

#### Scenario: Each call is a new message

- **WHEN** the integrator calls `chatSendMessage` twice with the same `text`
- **THEN** participants receive two messages with different `messageId`

#### Scenario: Two replicas

- **GIVEN** two Meet replicas sharing MongoDB and Redis, and a meeting of a room that saves its chat whose participants' messages are saved through the first replica
- **WHEN** the integrator's request reaches the second replica
- **THEN** the message is stored once and every participant holding `chatRead` receives it once

#### Scenario: System message for the moderators

- **GIVEN** a meeting with a moderator and a speaker holding `chatRead`
- **WHEN** the integrator calls `chatSendMessage` with `text` `Two people are waiting` and `channel` `moderators`
- **THEN** the request answers 201 with the message, whose `channel` is `moderators`
- **AND** the moderator receives it in the moderators chat and the speaker does not receive it

#### Scenario: No moderator in the meeting

- **GIVEN** a meeting of a room that saves its chat, with `chat.history` `current_meeting` and only speakers in it
- **WHEN** the integrator sends a system message with `channel` `moderators` and a moderator joins afterwards
- **THEN** the request answers 201, no speaker receives the message and the moderator finds it in the moderators chat

#### Scenario: Unknown channel

- **WHEN** the integrator calls `chatSendMessage` with `channel` `speakers`
- **THEN** the request answers 422 and nobody receives anything

### Requirement: chatSendMessage command

The embedded command `chatSendMessage({ text, channel, replyTo })`, whose iframe `payload` is that same object, SHALL send `text` to the chat `channel` names, `all` (the default) or `moderators`, as the local participant, exactly as if they typed it, gated by `chatWrite` (execution rules in `embedded-api`), as a reply to the message the chat shows with `replyTo.messageId`, and mentioning whom its text names (`Mentions written in the text`). Its promise SHALL resolve with the sent message as `data`, in the shape of the `chatMessageReceived` payload. A blank text or one longer than 500 characters, as written or once its mentions are written as names, a text that mentions over 50 participants, another `channel`, and a `replyTo` naming a system message, a deleted one or one of the other chat SHALL fail with `invalid_parameters`; a `replyTo` naming no shown message with `not_found`; a room whose chat is disabled with `not_available`; a participant without `chatRead`, or who is not a moderator for `moderators`, with `permission_denied`. Each failure SHALL also log a console warning.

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
- **WHEN** the host calls `chatSendMessage({ text: '@meeting we start in 5 minutes' })`
- **THEN** the message mentions the whole meeting and reads `@meeting we start in 5 minutes`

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
