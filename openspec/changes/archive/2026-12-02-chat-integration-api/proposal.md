# Proposal

## Decisions

Third change of phase 1 of the chat roadmap, after `chat-history` and `chat-history-across-meetings`. The product
record is the review deck "Chat · Fases 1 a 5" (slides `contrato-api`, `contrato-reglas`, `contratos-resumen`); the
rest are the user's answers in the sessions named below.

- Phase 1 has an integration contract on three surfaces: a REST operation that sends a system message, the webhook and
  embedded event `chatMessageReceived`, and the embedded command `chatSendMessage`; this reverses the earlier "no API in
  phase 1": the user, 2026-11-25.
- The REST operation only ever sends system messages (`participant.type` `system`), with the deployment's API key, and
  the chat shows them as a notice, never like a participant's message: the user, 2026-11-26.
- The webhook and the embedded event share the name `chatMessageReceived`, never `chatMessageSent`: the user,
  2026-11-26.
- The webhook is sent only for saved messages (rooms that save their chat, never encrypted ones), and the openvidu.io
  webhooks page says so; the embedded event works in every room with chat: the user, 2026-11-26.
- Webhooks are emitted only for the general chat (`channel` `all`); later channels get none: the user, 2026-11-26.
- The message is one public type with `participant` `{ identity, name, type }`, never `author`; `type` reuses the
  participant types plus `system`: the user, 2026-11-26.
- Commands take one object, so later phases add fields without breaking a host; the contract only grows with optional
  fields and open value lists: deck, slides `contrato-api-2` and `contrato-reglas`, 2026-11-26.
- No rate limit and no per-room storage cap in phase 1; at most 500 characters, as today: the user, 2026-11-26.
- Contract accepted as recommended on 2026-12-02 (eight points), by the user:
    1. The names stay: `chatMessageReceived`, `chatSendMessage`, and `POST /api/v1/meetings/{roomId}/chat/messages`
       whose `operationId` is also `chatSendMessage`.
    2. A system message reaches the participants holding `chatRead` live in every room with chat, encrypted rooms
       included; it is stored, and its webhook sent, only when the room saves its chat. A room with chat disabled
       answers `409`.
    3. Without a meeting running the operation answers `404`, as the other operations of `/meetings/{roomId}` do;
       nothing is kept for a later meeting.
    4. The embedded event is emitted to a participant holding `chatRead` for every new message: other participants',
       their own and system ones; the history is not replayed. In a room that does not save, `sendDate` is the time
       the browser received it (extended to every room by Round 1, point 3).
    5. A saved system message also sends `chatMessageReceived`; a message sends it once however many times a browser
       resends it.
    6. `chatSendMessage` is rejected like any command without `chatWrite`, with an empty text or one over 500
       characters, or before the participant is in the meeting.
    7. "Former member" stays out of the public contract.
    8. Same branch and pull request as `chat-history` (`feat/chat-history`, #287), shipping in 3.11.0.
- A system message sent through the REST API raises a notification in the meeting that previews its text: the user,
  2026-12-02.
- Round 1 of the review, answered by the user on 2026-12-02:
    1. The REST 201 body, the webhook `data` and the `chatMessageReceived` payload are the message itself
       (`MeetChatMessage`), as the recording events carry the recording; not wrapped in `{ message }`.
    2. While the chat panel is closed, a system message raises a notification titled "Notice" that previews two lines
       of its text, in the bottom-right corner of the meeting (participants' message notices stay where they are); it
       plays the chat sound and adds to the unread count; in the panel it is a centred line with its time and no
       sender, and it counts in the "new messages" button.
    3. The embedded event's `sendDate` is the browser's time in every room, system messages included; the webhook
       carries the server's, and `messageId` ties them.

## Assumptions

- The REST operation accepts the API key alone; any other credential is refused like a missing API key (`401`).
- The text of a system message is trimmed and follows the participants' rules: blank or over 500 characters answers
  `422`. Each call sends a new message, so an integrator that retries sends it twice.
- Messages recovered from the history (after a reload, a connection loss or a `chatRead` grant) or forwarded while
  unconfirmed emit no embedded event, as they raise no notice.
- The command is `chatSendMessage(message)` with `message` `{ text }`; through an iframe its `payload` is
  `{ message: { text } }`.

## Why

An application that embeds Meet or drives it from its backend cannot take part in the chat: it cannot post an
announcement to a meeting, cannot keep a copy of what was said for its own records, and cannot send a message on its
user's behalf from its own interface. Phase 1 already saves the chat; this change opens it to integrators with the
smallest contract the later phases can grow from.

## What Changes

- New public REST operation `chatSendMessage` (`POST /api/v1/meetings/{roomId}/chat/messages`) that sends a system
  message to the room's meeting, shown in the chat as a notice and announced by a notification that previews it.
- New webhook `chatMessageReceived` for every saved message, participants' and system ones.
- New embedded event `chatMessageReceived` for every new message a participant receives, and command
  `chatSendMessage` that sends a message as the local participant.
- The meeting's chat panel shows system messages, live and from the history.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: system messages (REST operation, panel and notification), the webhook, the embedded event and the
  command; the rule that chat had no public surface is replaced, and encrypted meetings receive system messages
  unencrypted.
- `embedded-api`: the command and event catalogues gain `chatSendMessage` and `chatMessageReceived`.
- `webhooks`: the event catalogue gains `chatMessageReceived`.

## Impact

- **REST API**: new public operation `chatSendMessage`, API key only; `MeetChatMessage` becomes a public schema.
- **Webhooks**: new event type `chatMessageReceived`, which a webhook can filter like the others.
- **Embedded API**: new command `chatSendMessage` and event `chatMessageReceived`, additive; the testapp gains them.
- **Typings** (additive): the webhook event and payload, the embedded command and event with their payloads, a signal
  for system messages; `MeetChatMessage` keeps its fields.
- **Meeting UI**: system message line in the panel and its notification with a preview.
- **Persisted data**: none; system messages use the stored message shape with `participant.type` `system`.
- **openvidu.io** (`next`): the chat section of `docs/meet/features/meetings/configuration.md` (system messages, the
  webhook, the event and the command), `docs/meet/embedded/reference/webhooks.md` (the chat webhook is sent only for
  saved messages), and the regenerated REST and embedded references.
