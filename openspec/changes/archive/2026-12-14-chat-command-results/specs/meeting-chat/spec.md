## MODIFIED Requirements

### Requirement: chatSendMessage command

The embedded command `chatSendMessage({ text, replyTo, mentions })`, whose iframe `payload` is that same object, SHALL send `text` to the meeting's chat as the local participant, exactly as if they typed it, gated by `chatWrite` (execution rules in `embedded-api`), as a reply to the message the chat shows with `replyTo.messageId` and, when given, sent by `replyTo.participantIdentity`, and mentioning what `mentions` lists. Its promise SHALL resolve with the sent message as `data`, in the shape of the `chatMessageReceived` payload. A blank text or one longer than 500 characters, malformed `mentions` or a list over 50 entries or 8 KB as JSON, and a `replyTo` naming a system or a deleted message SHALL fail with `invalid_parameters`; a `replyTo` naming no shown message, one two shown messages share without a `participantIdentity`, or a sender who did not send it with `not_found`; a room whose chat is disabled with `not_available`; a participant without `chatRead` with `permission_denied`. Each failure SHALL also log a console warning.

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
- **WHEN** the host calls `chatSendMessage({ text: 'yes, at ten', replyTo })` with `replyTo` `{ messageId, participantIdentity }` built from that event's `messageId` and `participant.participantIdentity`
- **THEN** every participant holding `chatRead` sees `yes, at ten` with a quote of that message
- **AND** the host receives `chatMessageReceived` whose `replyTo` holds that `messageId` and its sender's `participantIdentity`

#### Scenario: Reply without the sender's identity

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows one message with a given `messageId`
- **WHEN** the host calls `chatSendMessage` with a `replyTo` holding only that `messageId`
- **THEN** the reply quotes that message

#### Scenario: Reply naming the wrong sender

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message of `alice`
- **WHEN** the host calls `chatSendMessage` with a `replyTo` holding its `messageId` and the `participantIdentity` of `bob`
- **THEN** the promise resolves with `error.code` `not_found`, the console warns, and nobody receives a message

#### Scenario: Host mentions a participant

- **GIVEN** an embedded participant holding `chatWrite` in a meeting with `sara`, whose identity the host learned through `participantJoined`
- **WHEN** the host calls `chatSendMessage({ text: '@Sara Díaz please check', mentions: [{ type: 'participant', participantIdentity, participantName: 'Sara Díaz' }] })`
- **THEN** `sara` gets the mention notice, or the message highlighted with the panel open, and `@Sara Díaz` shows highlighted to everyone

#### Scenario: Malformed mentions

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with `mentions` `[{ type: 'participant' }]`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, and nobody receives a message

#### Scenario: Mentions too large

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with 50 well-formed `mentions` whose identities and names hold 256 characters each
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

The embedded command `chatReactToMessage({ messageId, participantIdentity, reaction, remove })` SHALL add, or with `remove` `true` remove, the local participant's `reaction` on the message the chat shows with that `messageId` and, when `participantIdentity` is given, that sender, as if they used it, gated by `chatWrite` (see `embedded-api`), and resolve `{ success: true }`. A no-op SHALL change nothing and still succeed. A message the chat does not show, one two shown messages share without a `participantIdentity`, or a sender who did not send it SHALL fail with `not_found`; a deleted or system message and a value not among the eight with `invalid_parameters`; chat disabled with `not_available`; no `chatRead` with `permission_denied`. Each failure SHALL also log a console warning.

#### Scenario: Host adds a reaction

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message received through `chatMessageReceived`
- **WHEN** the host calls `chatReactToMessage({ messageId, participantIdentity, reaction: 'thumbs_up' })` with that message's `messageId` and its sender's `participantIdentity`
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
- **WHEN** the host calls `chatReactToMessage` with its `messageId`, the `participantIdentity` of `bob` and `thumbs_up`
- **THEN** the promise resolves with `error.code` `not_found` and nothing changes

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

### Requirement: chatEditMessage command

The embedded command `chatEditMessage({ messageId, text, mentions })` SHALL edit to `text` the message with that `messageId`, one of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join), gated by `chatWrite` (see `embedded-api`), and resolve `{ success: true }`; `mentions`, when given, SHALL replace the message's mentions, and without it they SHALL stay. An edit SHALL notify nobody. An unchanged text and mentions SHALL change nothing and still succeed. A message the chat does not show SHALL fail with `not_found`; another participant's message with `permission_denied`; a deleted or system message, a blank text or one over 500 characters, malformed `mentions` or a list over 50 entries or 8 KB as JSON with `invalid_parameters`; chat off with `not_available`; no `chatRead` with `permission_denied`. Each failure SHALL also log a console warning.

#### Scenario: Host edits a message

- **GIVEN** an embedded participant holding `chatWrite` who sent a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatEditMessage({ messageId, text: 'see you at 6' })` with its `messageId`
- **THEN** every participant holding `chatRead` sees `see you at 6` marked "edited"
- **AND** the promise resolves `{ success: true }` and the host receives `chatMessageUpdated` for it

#### Scenario: Host replaces the mentions

- **GIVEN** an embedded participant's message that mentions `luis`
- **WHEN** the host calls `chatEditMessage` with its `messageId`, a new text and `mentions` naming only `sara`
- **THEN** the message mentions only `sara`, and neither `sara` nor `luis` gets a notice

#### Scenario: Mentions left out

- **GIVEN** an embedded participant's message that mentions `luis`
- **WHEN** the host calls `chatEditMessage` with its `messageId` and a new text, without `mentions`
- **THEN** the message still mentions `luis`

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

### Requirement: chatDeleteMessage command

The embedded command `chatDeleteMessage({ messageId, participantIdentity })` SHALL delete, without asking, the message the chat shows with that `messageId` and, when `participantIdentity` is given, that sender, gated by `chatWrite` (see `embedded-api`) and, unless the local participant sent it with their current identity (`Deleting a message`), `chatAdmin`, and resolve `{ success: true }`. A message already deleted SHALL change nothing and still succeed. A message the chat does not show, one two shown messages share without a `participantIdentity`, or a sender who did not send it SHALL fail with `not_found`; a system message with `invalid_parameters`; any other participant's message without `chatAdmin` and no `chatRead` with `permission_denied`; chat off with `not_available`. Each failure SHALL also log a console warning.

#### Scenario: Host deletes the participant's message

- **GIVEN** an embedded participant holding `chatWrite` who sent a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatDeleteMessage({ messageId })` with its `messageId`
- **THEN** every participant holding `chatRead` sees "This message was deleted" in its place
- **AND** the promise resolves `{ success: true }` and the host receives `chatMessageDeleted` for it

#### Scenario: Host of a moderator deletes another participant's message

- **GIVEN** an embedded participant holding `chatWrite` and `chatAdmin`, and a message of another participant
- **WHEN** the host calls `chatDeleteMessage` with its `messageId` and its sender's `participantIdentity`
- **THEN** every participant holding `chatRead` sees "A moderator deleted this message" in its place

#### Scenario: Two senders' messages with the same id

- **GIVEN** an embedded participant holding `chatAdmin` whose chat shows a message of `alice` and one of `bob` with the same `messageId`
- **WHEN** the host calls `chatDeleteMessage` with that `messageId` and the `participantIdentity` of `bob`
- **THEN** only `bob`'s message is deleted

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
