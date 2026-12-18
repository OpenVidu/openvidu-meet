# meeting-chat Delta

## MODIFIED Requirements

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
