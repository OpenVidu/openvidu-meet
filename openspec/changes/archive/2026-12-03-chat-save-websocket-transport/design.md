# Design

## Context

Today a meeting that saves its chat has one hidden participant, joined by one replica through the native WebRTC binding
(`ChatSaverService`). Browsers add it to the destinations of each chat text stream; it stores the message with
`ChatMessageRepository.save` (an upsert keyed by room, sender and message id, with the time of the database) and the
server confirms it to the sender with a LiveKit data signal. System messages (`ChatSystemMessageService`) and the
history (`ChatHistoryService`) never go through it.

The realtime connections (`WebSocketService`, `<base path>/internal-api/v1/ws`) carry messages from the server to a
browser only. A feature registers a credential query parameter and how it resolves to a room and an address; client
frames are ignored. The waiting participants are its one feature.

What the spike showed. `ws-store-server.mjs` in the bench harness (`.claude/worktrees/chat-saved/.bench/`, results in
`RESULTS.md`, runs `h1` to `h5`, 2026-12-03) is this design outside Meet: token checked when the socket opens, Meet's
upsert per message, confirmation on the socket. Against the hidden participant with the patched binding: 200 meetings of
two cost 0.11 cores and 116 MB (0.95 and 940 MB); 200 messages per second cost 0.18 cores (1.05) and no LiveKit CPU for
confirmations; 1,000 messages per second were all confirmed with 0.85 cores (the hidden participant confirms none); a
killed replica lost nothing and the longest confirmation took 1.04 s (28 s). The spike checked neither presence nor
revocation; this change adds both off the path of a message.

## Decisions

Each one is recorded in the proposal as taken by the user (request, round 1 and round 2, 2026-12-03).

### The variable and the transport of a meeting (round 1, points 1 and 3)

- `environment.ts` reads `MEET_CHAT_SAVE_TRANSPORT` into `MEET_ENV.CHAT_SAVE_TRANSPORT`; any value other than
  `participant` or `websocket` becomes `participant` with a warning. `logEnvVars()` prints it.
- `MeetRoomHelper.toLivekitRoomMetadata` writes `chatSaveTransport: 'websocket'` when the variable says so; the key is
  absent otherwise, so the metadata of a default deployment and of every meeting that started before the upgrade reads
  as `participant` and does not change by a byte. `MeetRoomHelper.metadataChatSaveTransport` (backend) and
  `parseMeetingChatSaveTransport` (meeting client, `room-metadata.utils.ts`) are the only readers.
- `ChatSaverService.savesChat` also requires the meeting's transport to be `participant`, which is its one gate:
  every trigger of `ensureSaver` stays as it is and joins nothing in a `websocket` meeting. Both paths are live in every
  server whatever its variable, since a meeting keeps the transport it started with.

### What a realtime connection gains (request; round 1, points 6 and 7)

`WebSocketService` and `WebSocketFeature` grow three things, none of them specific to the chat:

- **Client messages.** A feature may declare `onMessage(connection, type, data)`. A text frame that parses as
  `{ type: string, data? }` goes to the hook of the feature that opened the connection; anything else, and every frame
  of a feature without the hook, is ignored as today. The 4,096-byte frame limit stays: a 500-character message fits.
- **Context.** `resolve` may return, with the room and the address, a value the connection keeps for its feature, so a
  hook does not look anything up to know who is on the other end.
- **Checking again.** `recheck(roomId, address?)` publishes a control message on the Redis channel the connections
  already use (`ov_meet:realtime:<db>`); each replica runs the `onRecheck(connection)` hook of the matching connections
  it holds (all the connections of the room when no address is given) instead of writing to their sockets. A connection
  can be closed with a close code by its feature.

### Chat saving over the connection (request; round 1, points 4 and 6)

A new feature, `ChatSaveRealtimeHandler`, registered like `WaitingParticipantRealtimeHandler`, with the credential
parameter `roomMemberToken`. The address of a connection is the participant's identity, which is what `recheck` names;
a waiting participant's address is the id of their wait, so the two never meet.

- **Open** (`resolve`): `TokenService.verifyRoomMemberToken` (signature, expiry, revocation and the permission
  timestamps, as a REST request); the token names a participant and holds `chatRead` and `chatWrite`; the LiveKit room
  of the token's room exists, is a meeting of Meet, saves its chat and carries the `websocket` transport; LiveKit lists
  the participant as a standard one. One MongoDB and Redis round, one LiveKit room read and one participant read, once
  per connection. The context kept is the token, the participant's identity, name and type as LiveKit has them, the
  meeting id (room sid) and the meeting start date. Not allowed resolves to null (closed as forbidden, `4403`), and so
  does the `401` `verifyRoomMemberToken` throws for a token it refuses (expired, revoked, outdated); only a failure to
  check (LiveKit, MongoDB or Redis unreachable) is thrown, which the channel already turns into
  `1013 try again later`. The LiveKit reads are `LivekitService.findRoom` and `findParticipant`, the ones that tell
  "not there" from "could not ask"; `getParticipant`, `participantExists` and `getRoomMetadata` read a failure as
  absence and would close a connection as forbidden during a LiveKit outage.
- **Ready** (`onOpen`): the server sends `chat.ready`, with no data, once the connection is accepted. The browser's
  `open` event fires at the upgrade, before the credential is checked, so the client takes `chat.ready`, not `open`,
  as the connection opening: only then does it send its oldest unconfirmed message and count the attempt as
  successful. A close with no `chat.ready` before it is a failed attempt, which keeps the backoff growing while the
  server answers `1013` and counts towards the console warning.
- **Message** (`onMessage`, type `chat.save`, data `{ messageId, text }`): the store step below, then
  `connection.send('chat.saved', { messageId })`. Nothing is read from Redis, LiveKit or MongoDB; the only I/O is the
  upsert. One message of a connection is stored at a time: a `chat.save` that arrives while the previous one is being
  stored is ignored, and its sender sends it again. The meeting client never has two on their way, so only a modified
  client meets this, and it cannot pile up writes and webhooks faster than MongoDB answers.
- **The store step is shared.** What `ChatSaverService.saveMessage` does after reading its stream moves to one place
  both transports call (`ChatMessageStoreService.store(meeting, participant, { messageId, text })`): a message id that
  is not a UUID is dropped unconfirmed; a blank text or one over `CHAT_MESSAGE_MAX_LENGTH` is confirmed without being
  stored; otherwise the upsert, the `chatMessageReceived` webhook when the upsert created the message, and the
  confirmation; a failed write confirms nothing. Each transport only differs in how it confirms (LiveKit signal or
  socket).

### When a connection ends (round 1, point 7; round 2, point 8)

- `onRecheck` repeats the open check with the token the connection keeps and compares the meeting id; a connection that
  no longer passes is closed as forbidden. A check that fails (Redis, MongoDB or LiveKit not answering) is logged and
  changes nothing: the connection stays open, keeps storing, and is checked again at its next periodic check. Only
  `resolve`, at the opening, turns a failure to check into `1013`. Meet's Redis clients retry a command forever
  (`maxRetriesPerRequest: null`), so during an outage a read hangs instead of failing: a check is bounded by
  `WEBSOCKET_CREDENTIAL_TIMEOUT`, as `resolve` is, a timeout counts as a check that failed, and a connection whose
  check is still running starts no other.
- `recheck` is published from the places where Meet already learns of the change, not from each use case:
  `ParticipantTokenRevocationService.revokeIssuedTokens` (kick, demotion),
  `FrontendEventService.sendParticipantPermissionsUpdatedSignal` (a member update, a user's role change) and the
  LiveKit webhooks `participant_left` (that identity) and `room_finished` (the whole room). A promotion takes nothing
  away and a room's roles cannot change during its meeting, so neither publishes. A `recheck` is published without being
  awaited, so a kick or a member update never waits for Redis; one that cannot be published is logged and never fails
  the request that triggered it.
- The safety net: each connection is checked again every `CHAT_SAVE_RECHECK_INTERVAL` (5 minutes, with jitter, on the
  liveness cycle the channel already runs), which also ends a connection whose token expired. This is the bound for a
  lost Redis message; a replica whose subscription is down keeps its connections, as the `deployment` spec says.
- The meeting client leaves the connection when the participant leaves the meeting, loses `canSend` or gets a newer
  token; in the last case it opens another with it. Tokens are refreshed before they expire
  (`RoomMemberContextService`), so an honest client always holds one the server accepts.

### Meeting client (request; round 1, point 5)

- `ChatService` keeps its buffer, its 5-second timer and its forwarding. The two places that address the hidden
  participant (`deliver` with the saver among the destinations, `sendOldest`) branch once each on the meeting's
  transport, so removing the transport that loses deletes one branch: `participant` adds `MEET_CHAT_SAVER_IDENTITY` as
  today;
  `websocket` sends the text stream to the readers only and the copy as `chat.save` on the saving connection when it is
  open. `chat.saved` calls the existing `confirmSaved`. When `chat.ready` arrives, `sendOldest()` runs at once.
- The meeting-side `WebSocketService` gains `send(type, data)`. The saving connection is a session of its own, never
  the waiting participant's: the session logic (reconnection with backoff, silence detection, close codes) is reused
  through a second instance, not copied.
- A connection closed as forbidden is not reopened with the same token, with two exceptions that keep a short absence
  from leaving a participant unsaved until their token expires, two hours later. While the participant is connected to
  the meeting and can still send, a forbidden close renews the token once by calling
  `RoomMemberContextService.refreshToken` directly, never through `updateTokenInMeeting`, which sends the participant
  to the "access revoked" page on a `401`, `403` or `404`: a renewal that is refused or fails leaves the participant in
  the meeting with the saving connection closed, and never navigates. `refreshToken` falls back to `regenerateToken`
  on a `401`, and that join-token request, unlike the refresh, goes through the sign-in recovery, which logs out a
  participant without a session and opens the login page (a kick revokes before it disconnects, so a kicked guest
  would get there). This renewal therefore sends the fallback with the `SKIP_AUTH_RECOVERY` header too:
  `refreshToken` and `regenerateToken` gain the optional headers `generateToken` already takes, and the scheduled
  refresh keeps calling them without any. The saving connection is open only while the participant is
  connected to the meeting (`MeetingLiveKitService.isConnected()`, false from the start of a reconnection until it
  ends), since LiveKit may not list the participant meanwhile: it closes when a reconnection starts and opens again
  with the current token when the meeting is back.
- After three failed attempts in a row, one `console.warn` per meeting names `WebSocketService.endpoint()`, with the
  wording the waiting participants use for a blocked WebSocket.

### Typings

`chat.ts`: `MeetChatSaveTransport` (`participant`, `websocket`) and the three message types with their payloads
(`chat.ready`, `chat.save`, `chat.saved`), with TSDoc that marks them internal. `websocket.ts`: `MeetWebSocketMessage` documents both
directions. Nothing under `embedded/`, nothing in the OpenAPI.

## Several replicas

- A message is stored by whichever replica holds the sender's connection; the upsert keyed by room, sender and message
  id and timed by the database is what already makes two replicas storing the same message safe and ordered.
- No replica holds a meeting, so there is nothing to take over: when a replica stops, its clients reconnect through the
  load balancer with the channel's backoff (1 s first, jittered) and resend. A stopping replica closes its sockets
  (`WebSocketService.close()`), as today.
- The only coordination is `recheck`, on the existing channel, and it is off the path of a message. Losing it costs at
  most 5 minutes of a modified client storing what LiveKit already refuses to deliver, counted from the moment the
  check can be done: an outage of Redis, MongoDB or LiveKit postpones it (round 2, point 8).
- The transport is state of the meeting in LiveKit, not of a process, so replicas with different values of the variable
  agree on every meeting.

## Risks / Trade-offs

- A stored copy can differ from the delivered message for a modified client (round 1, point 4, accepted; stated in the
  spec).
- Two code paths until the decision. The store step, the buffer and the tests are shared so the difference is the
  transport only; removing the loser is a later change.
- The handshake counts against the API rate limit of its client address. Many participants behind one address
  reconnecting after a replica stops may get `429` and retry with backoff: recovery there takes longer than the
  measured second.
- The room member token travels in the query of the connection, as it already may for recordings; reverse proxies that
  log URLs see it. A one-use ticket was the alternative the user declined (round 1, point 6).
- The native binding stays in the image with `websocket`; it is only never loaded.
- While Redis, MongoDB or LiveKit does not answer, a revocation does not end a saving connection that was already open
  (round 2, point 8, accepted): saving survives the outage, as it does with the hidden participant, and a modified
  client may keep storing what LiveKit no longer delivers until the first check that can be done.

## Open Questions

None.

## Measurement

Not in this change (the user, 2026-12-03): it goes after the optimization phase of both strategies. It will use the
same harness and runs as 2026-12-03 (`run.mjs`, `e1` to `e5` for `participant`, `h1` to `h5` for `websocket`), with the
hybrid worker pointed at the real backend and a room member token (`chat.ready`, `chat.save`, `chat.saved`) instead of
the throwaway server. The harness is git-excluded; the user is told before any run, since another session shares the
machine.
