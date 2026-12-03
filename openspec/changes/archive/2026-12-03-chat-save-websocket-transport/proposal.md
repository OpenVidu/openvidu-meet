# Proposal

## Decisions

Follows phase 1 of the chat roadmap (`chat-history`, `chat-history-across-meetings`, `chat-integration-api`, all
archived on `feat/chat-history`, #287). The deck "Chat · Fases 1 a 5" records the hidden participant as the way Meet
saves the chat (slides `flujo-replicas` and `flujo-replicas-cerrar`, D1.10 and D1.11, the user, 2026-11-26); that
decision stands and stays the default. This change adds a second way behind a flag so that both can be measured
finished, and reverses nothing.

From the request (the user, 2026-12-03):

- The WebSocket strategy is implemented behind an internal feature flag, next to the hidden participant. The flag is
  not documented but may ship in a release to be tried in the field, so it is production code. The goal is to polish and
  measure both strategies finished and decide with data.
- Branch `feat/chat-ws` stacked on `feat/chat-history`; its pull request goes on top of #287 and merges after it.
- The design is the hybrid measured on 2026-12-03: live delivery stays on LiveKit; the browser also sends each message
  over Meet's WebSocket to any replica, only to be stored, with today's idempotent write and a confirmation on the same
  socket; no Redis on the path of a message and no room affinity.
- It keeps what the hidden participant guarantees: resending until confirmed, recovery when a replica stops, `chatWrite`
  and its revocation, encrypted rooms unsaved, system messages through the REST API. The chat tests pass with both
  values of the flag.
- Batched MongoDB writes, batched confirmations and failure detection by confirmation timeout belong to a later
  optimization phase.
- Both strategies are measured with the harness of `.claude/worktrees/chat-saved/.bench/`, after telling the user
  (moved out of this change, see below).

Round 1, answered by the user on 2026-12-03:

1. The flag is `MEET_CHAT_SAVE_TRANSPORT`, `participant` or `websocket`, `participant` by default. An unknown value
   starts Meet with `participant` and logs a warning.
2. The spec describes both strategies: the common requirements of `meeting-chat` name no transport, the ones that are
   the hidden participant's are scoped to `participant`, and `deployment` gains a requirement for the variable, kept
   out of the documentation on purpose as `/health` and `/info` are. No openvidu.io page and no `CHANGELOG.md` line.
3. A meeting's transport is read when it starts and written in its LiveKit room metadata, next to the chat config it
   already carries. Browsers and replicas follow it for the whole meeting; a change of the variable reaches the
   meetings that start afterwards, so both paths stay live in every server.
4. With `websocket`, a modified client holding `chatWrite` can store, under its own identity, a message it did not send
   live or sent with another text, and `chatMessageReceived` is sent for it. Accepted for the trial and stated in the
   spec.
5. When the browser cannot open the WebSocket, the meeting and the live chat go on, the messages stay unsaved and are
   retried, the participant sees nothing and the browser console shows a warning with the address. In the later
   optimization phase the chat panel will show that saving is not possible, for both strategies; not in this change.
6. The socket opens with the room member token the participant joined with, the one the history asks for, in the query
   as the waiting ticket is. The server validates the token and checks in LiveKit that its holder is in the meeting and
   that the meeting saves; it looks nothing up per message.
7. A revocation, a kick, a departure and the end of the meeting reach the replica that holds the socket through events
   on the Redis channel the realtime connections already use, off the path of a message. As a safety net each socket is
   checked again every few minutes.

Round 2, answered by the user on 2026-12-03:

8. A saving connection the server cannot check again (Redis, MongoDB or the media server not answering at a notice or
   at the periodic check) stays open and keeps storing until the next check, as the realtime connections of a replica
   without Redis already do and as the hidden participant keeps saving through a Redis outage. Accepted cost: while the
   outage lasts, a revocation does not end a connection that was already open. Opening a new connection is still
   refused to be tried again when the check cannot be done.

On starting the implementation (the user, 2026-12-03):

- The measurement goes at the very end, after the optimization phase of both strategies. This change measures
  nothing; it leaves both transports finished and tested.

## Assumptions

- The saving connection opens when a participant who can send (`chatRead` and `chatWrite`) is in a meeting that saves
  through `websocket`, and closes when they leave. Opening it at the first message instead is left to the optimization
  phase, so the idle cost measured is the one of the 2026-12-03 runs.
- The client keeps its buffer as it is: one unconfirmed message on its way to the server per sender, the next one after
  the confirmation, a resend after 5 seconds. The only addition is a resend as soon as the connection reopens.
- The name and the type stored with a message are the ones the participant has in LiveKit when the connection opens,
  the source the hidden participant reads.
- A server whose meetings all save through `websocket` never loads the native WebRTC binding, which is loaded on the
  first join. The image does not change.
- No rate limit on the copies a connection sends, as decided for phase 1; the handshake keeps the limit every realtime
  connection has. The server stores one message of a connection at a time and ignores one that arrives meanwhile, which
  costs the meeting client nothing (it never has two on their way) and keeps a modified client from piling up writes.
- The safety net checks each connection again every 5 minutes, spread so they do not all run at once.
- The console warning shows after three failed attempts in a row, once per meeting.
- The variable is printed with the effective configuration at startup.
- Internal names, with no compatibility promise: the query parameter `roomMemberToken`, the client message `chat.save`
  `{ messageId, text }` and the server messages `chat.ready` and `chat.saved` `{ messageId }`.
- The backend integration tests of the chat run each transport-neutral case with both values in one process; the
  Playwright chat spec runs a second time in CI against a backend started with `websocket`, only when the change
  touches the chat.
- The deck is not updated until the user decides with the measurements. Removing the transport that loses, and the
  variable with it, is a later change.

## Why

The measurements of 2026-12-03 show that storing through a WebSocket costs the server about a fifth of the CPU per
message and recovers from a stopped replica in about a second instead of about 25, but they compare a finished feature
with a throwaway server. Choosing between the two needs both finished, with the same guarantees, measured with the same
harness and, if needed, tried in a real deployment.

## What Changes

- New environment variable `MEET_CHAT_SAVE_TRANSPORT` (`participant` by default, `websocket`), undocumented on purpose.
- A meeting that saves its chat carries its transport from start to end. With `participant` nothing changes. With
  `websocket` the server joins no participant: each sender's browser sends a copy of every message over a realtime
  connection to any replica, which stores it and confirms it on the same connection.
- A realtime connection now carries messages from the client to the server, for the features that accept them; chat
  saving is the first one.
- The server opens a saving connection only for a participant in the meeting holding `chatRead` and `chatWrite`, and
  ends it when that stops being true, on whichever replica holds it.
- `meeting-chat` words its common requirements without naming how a message reaches the server.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: the save transport of a meeting, the saving connection, its end with the right to write, the
  connection that cannot be checked again, the copy that is not compared with the delivered message, the connection
  that cannot open; common requirements reworded without the transport and the hidden participant's scoped to
  `participant`.
- `deployment`: the variable; a realtime connection accepts client messages a feature takes; Meet joins meetings to
  save their chat only with `participant`.
- `authentication`: the room member token as the credential of a saving connection.

## Impact

- REST API, webhooks and embedded API: no contract changes. `chatMessageReceived` keeps its payload and its
  at-most-once rule with both transports.
- Meeting UI: no visible change.
- Console UI: none.
- Deployment configuration: one new variable, additive, not documented. With `websocket` the Meet server does not need
  to reach the media server's WebRTC ports to save the chat.
- Internal API: the realtime connection accepts a new credential and client messages; no compatibility promise.
- Persisted data: none. Stored messages have the same shape with both transports; no migration.
- Code: `meet-ce/typings` (chat and WebSocket contracts), `meet-ce/backend` (environment, room metadata, WebSocket
  channel, chat saving), the `meeting` domain of `shared-meet-components` (chat service, WebSocket service), tests and
  the CI selection of the chat spec.
- PRO: no new seam; the new backend pieces are injectable services with protected members, as the rest.
- openvidu.io: no page changes. `CHANGELOG.md`: no line, the variable is internal and undocumented.
