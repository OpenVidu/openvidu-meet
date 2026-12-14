# Proposal

## Decisions

Second of three changes that close the developer experience questions of chat phase 2, next to `chat-command-results`
and `chat-mentions-in-text`. It touches requirements neither of them modifies, so it can be implemented before, after
or between them.

The product record is the definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4).

From the deck (the user, 2026-12-14):

- A message has one date, the one its sender's browser stamped on its text stream, in UTC. Every browser, the webhook
  and the REST history read that same value, and so do `editDate` and `deleteDate`: slide `f2-dx-fechas` (16 of 20).
- The server bounds that date between the meeting's start and its own time, and orders the history with an internal
  field of its own: slide `f2-dx-fechas` (16 of 20).

Round 1 (the user, 2026-12-14, accepting every recommended option):

- 1a. The developer experience decisions are three changes, each its own pull request.
- 6a. Each browser bounds the date too, between the meeting's start and its clock, so the difference from the stored
  date stays within the clocks' drift and no message shows dated in the future.

Round 2 (the user, 2026-12-14, accepting the recommended option, after the first spec review):

- 2.2a. A browser leaves a date unchanged unless it is more than 5 seconds after its estimate of the server's time, so
  a message from a correct clock keeps one date everywhere; a message can show up to 5 seconds in the future. This
  refines 6a: the browser's estimate of the server's time is off by the latency of the request it was taken from.

## Assumptions

- A browser's "clock" for the bound is its own clock corrected by the server time skew it already estimates when it
  joins, so that its bound matches the server's.
- `editDate` and `deleteDate` are bounded below by the message's `sendDate` instead of the meeting's start, so an edit
  never predates its message.
- A system message has no sender browser: its date is the server's time when it sends it, as today.
- A message, an edit or a deletion its sender delivers again to a participant who joins carries its original date in
  the stream, since the stream that delivers it again is stamped later.
- The internal ordering field is named `storedDate`, holds the server's time when it stored the message, and never
  leaves the server. Messages stored before this change get it from their `sendDate` in a forward-only migration,
  as `meet-ce/backend/src/migrations/README.md` requires for a new persisted field.

## Why

A message has two dates today: the webhook and the history carry the time MongoDB stored it
(`chat-message.repository.ts:180`), while each browser reports in `chatMessageReceived` the time it received or sent
the message (`chat.service.ts:518`, `:586`). An integrator joining webhooks and embedded events cannot match a message
by date, two hosts of one meeting see different `sendDate` values for one message, and edits and deletions repeat the
problem (`chat.service.ts:1441`, `:1482`; `chat-message.repository.ts:241`, `:269`). The chat is unreleased (3.11.0),
so the date can still be unified without a deprecation.

## What Changes

- `sendDate`, `editDate` and `deleteDate` become the sender's text stream date on every surface: embedded events,
  webhooks, the history and the chat panel.
- The server bounds each stored date and orders the history by an internal stored time; each browser bounds the date
  it reports in the same way.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: new requirements "One date per message" and "Message dates are bounded"; "Saving the room's chat", "Saving edits" and
  "chatMessageReceived embedded event" point to it instead of naming another time.

## Impact

- **Webhooks**: `chatMessageReceived`, `chatMessageReactionsChanged`, `chatMessageUpdated` and `chatMessageDeleted` keep
  their fields; their dates change meaning before their first release. The OpenAPI descriptions change.
- **REST API**: the internal history serves the same fields with the new meaning; its order and page tokens follow the
  stored time. `chatSendMessage` (system messages) is unchanged.
- **Embedded API**: no new field; the TSDoc of `MeetChatMessage.sendDate`, `editDate` and `deleteDate` changes and the
  reference is regenerated.
- **Meeting UI**: the time shown beside each message is the sender's, bounded.
- **Persisted data**: chat message documents gain the internal `storedDate`; schema version 2 to 3 with a migration.
- **Internal contracts**: the saving connection's save, edit and deletion requests carry their date; a message
  delivered again carries its original date in a stream attribute. No compatibility promise.
- **Console UI, deployment configuration, permissions**: none.
- **PRO**: no new seam.
- **openvidu.io** (`next`): the chat section of `docs/meet/features/meetings/configuration.md` where it describes the
  message dates, and the regenerated embedded (`shared/meet/webcomponent/events.md`) and REST references.
