## ADDED Requirements

### Requirement: Mentions written in the text

In the text of `chatSendMessage` and `chatEditMessage`, `@` and the `participantIdentity` of another participant holding `chatRead` (the longest run of `[a-z0-9_-]`) SHALL mention them once, written as `@` and their name, so readers get `@Name` and the message's `mentions`. `@meeting` SHALL mention the whole meeting, as written. An `@` right after a letter, digit or `_`, as in the chat input, and any other `@` SHALL stay as written and mention nobody.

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

## MODIFIED Requirements

### Requirement: chatSendMessage command

The embedded command `chatSendMessage({ text, replyTo })`, whose iframe `payload` is that same object, SHALL send `text` to the meeting's chat as the local participant, exactly as if they typed it, gated by `chatWrite` (execution rules in `embedded-api`), as a reply to the message the chat shows with `replyTo.messageId` and, when given, sent by `replyTo.participantIdentity`, and mentioning whom its text names (`Mentions written in the text`). Its promise SHALL resolve with the sent message as `data`, in the shape of the `chatMessageReceived` payload. A blank text or one longer than 500 characters, as written or once its mentions are written as names, a text that mentions over 50 participants, and a `replyTo` naming a system or a deleted message SHALL fail with `invalid_parameters`; a `replyTo` naming no shown message, one two shown messages share without a `participantIdentity`, or a sender who did not send it with `not_found`; a room whose chat is disabled with `not_available`; a participant without `chatRead` with `permission_denied`. Each failure SHALL also log a console warning.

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
- **WHEN** the host calls `chatSendMessage({ text: 'yes, at ten', replyTo })` with that event's `replyTo`-shaped `{ messageId, participantIdentity }`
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

### Requirement: What a message's mentions carry

A message SHALL carry `mentions`, each `{ type: 'meeting' }` or `{ type: 'participant', participantIdentity, participantName }`, in the `chatMessageReceived` and `chatMessageUpdated` webhooks and events and in the history (see the typings and the OpenAPI); its text SHALL keep each `@name` as the chat input inserted it or as `Mentions written in the text` wrote it. A list over 50 entries or 8 KB as JSON SHALL be dropped whole. In a meeting that saves its chat the server SHALL store them with the message; an edit SHALL replace them and a deletion drop them.

#### Scenario: Webhook of a mention

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** `ana` sends `@Sara Díaz can you send the proposal?` mentioning `sara`
- **THEN** the webhook's `data.text` is that text and `data.mentions` holds `{ type: 'participant' }` with `sara`'s `participantIdentity` and `participantName`

#### Scenario: Event of a mention of the meeting

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room that does not save its chat
- **WHEN** another participant sends `@meeting we start in 5 minutes` mentioning the meeting
- **THEN** the host receives `chatMessageReceived` whose `mentions` holds `{ type: 'meeting' }`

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
