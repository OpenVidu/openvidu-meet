# Spec Delta

## ADDED Requirements

### Requirement: A message id names one message of the room

`messageId` SHALL name one message of its room. A participant's SHALL be their `participantIdentity`, a colon and a UUID; a system message's SHALL be a UUID alone. A participant's message whose `messageId` does not carry the identity the media server or their saving connection gives its sender SHALL be neither shown nor stored, encrypted meetings included.

#### Scenario: Message of a participant

- **GIVEN** an embedded participant `alice` holding `chatWrite`
- **WHEN** she sends `hello`
- **THEN** her host receives `chatMessageReceived` whose `messageId` is her `participantIdentity`, a colon and a UUID

#### Scenario: System message

- **WHEN** the integrator sends a system message with `chatSendMessage`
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
- **WHEN** their host calls `chatReactToMessage` with the `messageId` the message came with
- **THEN** that message, and no other, gets the reaction

## MODIFIED Requirements

### Requirement: chatSendMessage command

The embedded command `chatSendMessage({ text, replyTo })`, whose iframe `payload` is that same object, SHALL send `text` to the meeting's chat as the local participant, exactly as if they typed it, gated by `chatWrite` (execution rules in `embedded-api`), as a reply to the message the chat shows with `replyTo.messageId`, and mentioning whom its text names (`Mentions written in the text`). Its promise SHALL resolve with the sent message as `data`, in the shape of the `chatMessageReceived` payload. A blank text or one longer than 500 characters, as written or once its mentions are written as names, a text that mentions over 50 participants, and a `replyTo` naming a system or a deleted message SHALL fail with `invalid_parameters`; a `replyTo` naming no shown message with `not_found`; a room whose chat is disabled with `not_available`; a participant without `chatRead` with `permission_denied`. Each failure SHALL also log a console warning.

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
- **WHEN** the host calls `chatSendMessage({ text: 'yes, at ten', replyTo })` with the `{ messageId }` of that event as `replyTo`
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

### Requirement: chatReactToMessage command

The embedded command `chatReactToMessage({ messageId, reaction, remove })` SHALL add, or with `remove` `true` remove, the local participant's `reaction` on the message the chat shows with that `messageId`, as if they used it, gated by `chatWrite` (see `embedded-api`), and resolve `{ success: true }`. A no-op SHALL change nothing and still succeed. A message the chat does not show SHALL fail with `not_found`; a deleted or system message and a value not among the eight with `invalid_parameters`; chat disabled with `not_available`; no `chatRead` with `permission_denied`. Each failure SHALL also log a console warning.

#### Scenario: Host adds a reaction

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message received through `chatMessageReceived`
- **WHEN** the host calls `chatReactToMessage({ messageId, reaction: 'thumbs_up' })` with that message's `messageId`
- **THEN** every participant holding `chatRead` sees `thumbs_up` from that participant under the message
- **AND** the promise resolves `{ success: true }`

#### Scenario: Host removes a reaction

- **GIVEN** an embedded participant whose `thumbs_up` is on a message
- **WHEN** the host calls `chatReactToMessage({ messageId, reaction: 'thumbs_up', remove: true })`
- **THEN** the participant's `thumbs_up` is removed from the message

#### Scenario: Same command twice

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatReactToMessage` twice with the same `messageId` and `thumbs_up`
- **THEN** the message shows one `thumbs_up` from that participant and the host receives one `chatMessageReactionsChanged`
- **AND** both promises resolve `{ success: true }`

#### Scenario: Unknown message

- **WHEN** the host calls `chatReactToMessage` with a `messageId` the chat does not show
- **THEN** the promise resolves with `error.code` `not_found`, the console warns, and nothing changes

#### Scenario: Wrong sender

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message of `alice`
- **WHEN** the host calls `chatReactToMessage` with its `messageId`, `thumbs_up` and, as development builds took, the `participantIdentity` of `bob`
- **THEN** the identity is ignored and `alice`'s message gets the reaction

#### Scenario: Deleted message

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a deleted message
- **WHEN** the host calls `chatReactToMessage` with its `messageId` and `thumbs_up`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nothing changes

#### Scenario: Value that is not a reaction

- **WHEN** the host calls `chatReactToMessage` with `reaction` `'👍'`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nothing changes

#### Scenario: Without chatRead

- **GIVEN** an embedded participant holding `chatWrite` but not `chatRead`
- **WHEN** the host calls `chatReactToMessage`
- **THEN** the promise resolves with `error.code` `permission_denied`, the console warns, and nothing changes

#### Scenario: Without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatReactToMessage`
- **THEN** the promise resolves with `error.code` `permission_denied` and no participant sees a reaction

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

### Requirement: chatMessageReactionsChanged webhook and embedded event

Each change of a message's reactions SHALL dispatch the embedded event `chatMessageReactionsChanged` to each embedded participant holding `chatRead` who sees it, in any room with chat, their own changes included. In a room that saves its chat, each change the server stores SHALL send the webhook of the same name at most once. Both SHALL carry the message's `roomId`, `meetingId`, `messageId` and `channel` and its whole `reactions` after the change, each reacting participant named by `participantIdentity` and `participantName` (see the typings and the OpenAPI).

#### Scenario: Event for a reaction

- **GIVEN** two embedded participants holding `chatRead` in a meeting, `alice` and `bob`, where `alice` sent `ready?`
- **WHEN** `bob` reacts to it with `thumbs_up`
- **THEN** both hosts receive `chatMessageReactionsChanged` naming `ready?`'s `messageId` and `channel` `all`, with `thumbs_up` from `bob`
- **AND** `bob` is listed under `thumbs_up` by his `participantIdentity` and `participantName`

#### Scenario: Event in a room that does not save

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room with `config.chat.persist` false
- **WHEN** another participant removes their reaction from a message
- **THEN** the host receives `chatMessageReactionsChanged` with the reactions left

#### Scenario: Webhook for a stored change

- **GIVEN** a registered webhook subscribed to `chatMessageReactionsChanged` and a meeting of a room that saves its chat
- **WHEN** a participant reacts to a message with `red_heart`
- **THEN** one `chatMessageReactionsChanged` webhook is delivered whose `data` names the room, the meeting, the message and its `channel` `all`, with `red_heart` from that participant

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
