# Design

## Context

- The sender's browser publishes each message, edit and deletion as a LiveKit text stream through
  `participantService.sendText` (`chat.service.ts:876`, `:1115`, `:1153`). livekit-client 2.25.0 stamps the stream
  header with the sender's `Date.now()`, readable by every receiver as `reader.info.timestamp` and returned to the sender
  by `sendText` (`TextStreamInfo.timestamp`, `node_modules/livekit-client/dist/src/room/types.d.ts:115-119`).
- Browsers stamp their own time instead (`chat.service.ts:518`, `:586`, `:1441`, `:1482`). The server stamps MongoDB's
  time (`chat-message.repository.ts:180`, `:241`, `:269`) and sorts and pages the history by `sendDate`
  (`:306`, `:319`; indexes `chat-message.schema.ts:183-185`).
- The browser already estimates the server's clock: `roomMemberContextService.serverTimeSkewMs()`, used for the
  meeting's start and end (`meeting-event-handler.service.ts:255-261`).

No mechanism is new: the date already travels in every stream. No spike was needed.

## Approach

### Browser

- Sending: the browser stamps the date once, before keeping the message to be sent again (`chat.service.ts:565-571`),
  and carries it in the `meet.sendDate` attribute (new `MeetChatStreamAttribute.SEND_DATE`) on every stream, the first
  one and those delivered again, in the `editDate` or `deleteDate` field of a change body, and in the request on the
  saving connection. This also covers a message nobody else reads, for which `deliver()` sends no stream
  (`chat.service.ts:1112-1121`). The stamp is the same `Date.now()` the stream header carries, read once.
- Receiving: the date is that attribute or field; the stream header's `timestamp` only for a client that sends none.
  A system message takes the `sendDate` of the signal that delivers it (`chat-system-message.service.ts:65-80`), not
  `Date.now()` (`chat.service.ts:533-537`).
- One function bounds a date: at least the meeting's start (or the message's `sendDate` for a change), at most
  `Date.now() + serverTimeSkewMs()`, left unchanged when it is at most 5 seconds above that (decision 2.2a): the skew is
  taken from a token's `iat` (`room-member-context.service.ts:294`), short of the server's time by that request's
  latency. Every date the chat shows and every event reports goes through it.

### Server

- `MeetChatSaveRequest.sendDate`, `MeetChatEditChange.editDate` and `MeetChatDeleteChange.deleteDate` (internal typings,
  `chat.ts`). A request without a numeric date is stored with the server's time, so a client that omits it is bounded
  like one that lies.
- The repository stores `sendDate: min(max(date, meetingStart), $$NOW)` in the same atomic upsert, and `editDate` and
  `deleteDate` with the message's `sendDate` as the lower bound, each in its existing single update. `storedDate` takes
  `$$NOW` on insert.
- History order, pagination tokens and both indexes move from `sendDate` to `storedDate`.
- Migration: `CHAT_MESSAGE_SCHEMA_VERSION` 2 to 3, transform `storedDate = sendDate`, refreshed `MIGRATION_REV`.

### Several replicas

The upper bound and `storedDate` are MongoDB's `$$NOW`, taken in the same atomic update, so every replica bounds by one
clock and the meeting's start it reads as today. Order comes from `storedDate`, as `sendDate` did before. Nothing new is
coordinated.

## Risks

- A sender's clock far behind makes all their messages show at the meeting's start until it is fixed. Accepted on
  slide `f2-dx-fechas`.
