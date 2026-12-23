## ADDED Requirements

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

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: chatReactToMessage command

**Reason**: One command that adds or, with `remove`, removes a reaction reads as neither; the naming charter puts the verb first.
**Migration**: Call `chatAddReaction({ messageId, reaction })` or `chatRemoveReaction({ messageId, reaction })`. The command was never released, so no alias is kept.
