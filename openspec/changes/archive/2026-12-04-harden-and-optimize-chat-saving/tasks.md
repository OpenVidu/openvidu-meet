# Tasks

Groups 2 and 3 are the robustness part and go first. Groups 4 to 6 are the optimizations: each one is measured before
and after on the phase bench (`.bench/`, outside the repository) and kept only if it wins.

## 1. Typings

- [x] 1.1 `MeetChatMessageSavedPayload` (`meet-ce/typings/src/frontend-signal.ts`) carries `messageIds: string[]`
      instead of `messageId`, with its TSDoc; build the typings (reverted in 4.7 if 4.6 is not kept). Reverted: 4.6
      was not kept

## 2. Backend: the chat saver withdraws and returns (design decision 1)

- [x] 2.1 `ChatSaverService`: leave the meeting on the binding's `reconnecting` event, acting on the handler's own
      `Room` only; remove `roomSidChanged` and `leaveIfMeetingChanged`
- [x] 2.2 `LiveKitService.isParticipantConnected` (an `UpdateParticipant` that changes nothing: true when it answers,
      false on `not_found` and `unavailable`, an error otherwise) and `roomHasConnectedParticipant` (the person
      who joined last among those listed: a standard participant, by `joinedAtMs`)
- [x] 2.3 `ChatSaverService.joinIfNeeded` joins when the saver's identity is not connected and the room has a
      connected participant, replacing this replica's connection if it still holds one; remove
      `rejoinChatSaverWhileParticipantsRemain`, whose callers call `ensureSaver` without awaiting it, and the call from
      `handleRoomStarted`
- [x] 2.4 Unit tests (`chat-saver.service.test.ts`, `livekit-webhook.service.test.ts`, the LiveKit service's): the
      saver leaves on `reconnecting` and joins nothing by itself; a late `reconnecting` of a replaced connection leaves
      its successor alone; a listed saver that is not connected is replaced; nothing joins a room without a connected
      person, the sweep included, and a room whose newest listed participant is an egress or an agent counts as nobody
      in it; the three answers of the check and its error
- [x] 2.5 Integration tests (`api/meetings/chat-saver.test.ts`): the check answers true for a participant in a
      meeting, whose client sees no change, and false for an identity LiveKit does not know; no saver joins a LiveKit
      room of Meet nobody is in; with two replicas that both receive the events of a meeting whose saver was removed,
      LiveKit lists one saver and a message sent afterwards is stored once; the meeting ends after the usual wait with
      one `meetingEnded`
- [x] 2.6 Update the chat saver section of `meet-ce/backend/CLAUDE.md` (when it joins, when it leaves)
- [x] 2.7 Chaos check on the phase harness, `participant`: restart LiveKit five times (one with meetings older than the
      empty timeout), pause LiveKit, cut the connection between the saving replica and LiveKit for 10 seconds, kill a
      replica, baseline; all with zero unconfirmed messages

## 3. Backend: limit per sender (design decision 2)

- [x] 3.1 `INTERNAL_CONFIG`: the burst (20) and the rate (5 per second); `ChatSaveLimiter`, a token bucket per room and
      participant identity with an injectable clock, whose idle entries are dropped
- [x] 3.2 `ChatSaveRealtimeHandler.onMessage` asks the limiter before anything else; a refused message is neither
      stored nor confirmed; one warning per connection
- [x] 3.3 `ChatSaverService` asks the limiter before reading a text stream and closes the reader of a refused one; one
      warning per sender and saver connection
- [x] 3.4 Unit tests: the limiter (burst, refill and idle entries with a fake clock, one count per sender); the handler
      and the saver (a refused message is not stored, not confirmed and raises no webhook; a message sent again counts;
      another sender is stored)
- [x] 3.5 Integration tests (`api/meetings/chat-saver.test.ts`, both transports): a flood of 100 messages stores at
      most 20 with `chatMessageReceived` for those only, the sender stays in the meeting with `chatWrite`, and another
      sender's message is stored; with two replicas (`tests/helpers/chat-save-replica.ts`) and `websocket`, each
      replica stores at most 20; 30 messages sent one after another, each once the previous is confirmed or sent
      again, are all stored once and in order. The test replicas take a limiter whose clock the test moves, so that
      no test depends on a refill or waits for one
- [x] 3.6 Flood check on the phase harness, both transports (one modified client at 1,000 messages per second): record
      what the other meetings lose and the replica's load; if the `participant` replica still saturates, write the
      data and the options down for the user and change nothing else

## 4. Backend: grouped writes (design decision 3)

- [x] 4.1 Bench baseline before the group: both transports at 50, 200 and 500 messages per second, one replica
- [x] 4.2 `ChatMessageRepository.saveMany`: one unordered `bulkWrite` of the upserts and one read of the inserted
      documents; a duplicate counts as stored, another write error leaves that message out
- [x] 4.3 `ChatMessageStoreService`: a queue with one flush in flight; a lone message keeps `save`, a group uses
      `saveMany`; each caller gets whether to confirm, and `chatMessageReceived` goes out once per message stored
- [x] 4.4 Unit tests (`chat-message-store.service.test.ts`): messages that arrive during a flush go in one group; a
      duplicate is confirmed with no webhook; a failed write leaves its group unconfirmed; each sender's order
- [x] 4.5 Integration test (`api/meetings/chat-saver.test.ts`, both transports): 50 messages of 10 senders sent at once are each
      stored once, with one webhook each, and the history keeps each sender's order
- [x] 4.6 `participant`: `FrontendEventService` sends one saved signal per meeting and flush with the ids confirmed
      and the senders as destinations; `ChatSaverService` groups the confirmations of a meeting while the previous
      signal is in flight; unit tests; `tests/helpers/chat-client.ts` reads `messageIds`. Built, measured and removed
      (4.7)
- [x] 4.7 Bench after 4.3 and after 4.6; keep each only if it lowers the replica's processor time or the confirmation
      latency at 200 and 500 messages per second without raising them at 50; record the numbers in the pull request.
      4.3 is kept. 4.6 is not: no change in meetings of 5, about a tenth less latency in meetings of 25 with the
      replica already saturated

## 5. Meeting interface: saving connection (design decision 4)

- [x] 5.1 `ChatService` and `MeetingEventsService` take `messageIds` from the saved signal (`chat.service.spec.ts`,
      `meeting-events.service.spec.ts`). Removed with 4.6
- [x] 5.2 `ChatService`: the saving connection opens once the participant has sent a message in the meeting and closes
      when they leave it
- [x] 5.3 `WebSocketService`: reopen as a failed attempt on request, and count attempts in a row until the caller says
      the connection answered; `ChatService` asks for it when a message is unconfirmed for 5 seconds on an open
      connection or `chat.ready` does not arrive within 5 seconds, and reports the answer on each `chat.saved`
- [x] 5.4 Karma tests (`chat.service.spec.ts`, the WebSocket service spec): no connection before the first message; the
      first message opens it and is sent on `chat.ready`; an unanswered connection is reopened with a growing wait and
      raises no console warning; a confirmation resets the count, and so does `chat.ready` with nothing unconfirmed
- [x] 5.5 e2e (`chat.test.ts`, `websocket` project): a participant who only reads opens no saving connection; the first
      message is stored; a connection that opens and never answers is reopened, with the page clock and a routed
      WebSocket, never waiting; adapt the tests that assumed a connection from the join; a test that needs more than 20 stored
      messages of one sender spreads them over two senders or advances the page clock
- [x] 5.6 Update the chat saving notes of `meet-ce/frontend/CLAUDE.md` and the `websocket` notes of
      `meet-ce/backend/CLAUDE.md`
- [x] 5.7 Bench: idle cost of 200 and 500 meetings of two with `websocket`, before and after 5.2. Measured with 200 meetings: 0.03 to 0.01 cores and 273 to 216 MB; 500 meetings not
      measured

## 6. Cost per meeting of the `participant` transport

- [x] 6.1 Profile one replica at 200 messages per second after group 4 and list what is left above 3 % of its active
      time. Left: MongoDB driver 21 %, HTTP requests (webhooks and signals) 11 %, the binding 10 %
- [x] 6.2 Open sockets per saved meeting (100 to 140 in the chaos runs): find whether the binding's connect options
      keep it from gathering candidates on every interface; apply it only if the saving, restart and replica-kill runs
      of the harness still pass, and record sockets and memory per meeting before and after; with the chat saver unit test of the connect options. Applied: about 80 sockets per saver to about 5
- [x] 6.3 Parse a sender's metadata once per sender and metadata change instead of once per message, if 6.1 shows it,
      with its unit test. Not done: 6.1 shows the parsing below 1 %
- [x] 6.4 Bench after each of 6.2 and 6.3, same rule as 4.7
- [x] 6.5 Found by 6.1: each stored message read the registered webhooks and the signing key from MongoDB.
      `WebhookDispatcherService.sendChatMessageReceivedWebhooks` reads them once for the messages one write stored;
      unit tests (`webhook-dispatcher.service.test.ts`, `chat-message-store.service.test.ts`); bench, same rule as 4.7. Kept: at 500 messages per second `websocket` goes from 1.11 to 0.83 cores
- [x] 6.6 The log line of a `chatMessageReceived` delivery goes at `debug` (user, 2026-12-04)

## 7. Release surfaces

- [x] 7.1 `CHANGELOG.md`: no line. Chat saving belongs to the unreleased version and these are changes to it
      (`.claude/rules/changelog.md`)
- [x] 7.2 openvidu.io: no page changes; neither the limit nor the transports are documented behavior. `docs-writer`
      confirms the page of the embedded `chatSendMessage` command needs no line
