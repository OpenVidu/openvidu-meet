# Design

## Context

Both save transports end in the same step: `ChatMessageStoreService.store` writes the message with an idempotent
upsert (`ChatMessageRepository.save`) and sends `chatMessageReceived` when that call stored it. With `participant`,
`ChatSaverService` holds one hidden participant per meeting through `@livekit/rtc-node`, reads each text stream and
confirms with a LiveKit data signal (`FrontendEventService.sendChatMessageSavedSignal`, one HTTP request per message).
With `websocket`, `ChatSaveRealtimeHandler` stores what each sender's connection sends, one message at a time, and
confirms on the socket.

Three facts of the media server shape the first part. They were read in `livekit/livekit` (`roomallocator.go`,
`room.go`) and seen in the chaos runs:

- A room that is in LiveKit's store and not in the memory of a node (after a restart, or when its node failed) is
  loaded by the first join, and that join's token room configuration overwrites the stored metadata and timeouts.
- A room loaded that way whose only participant is a dependent one (agent, egress) closes at the next idle check when
  it is older than its empty timeout.
- After a restart LiveKit keeps listing the participants it had, the hidden one included, until each joins again or the
  room closes. It sends `room_started` again, with the same room sid, when the first participant loads the room.

## Goals / Non-Goals

**Goals:**

- A media server restart never leaves a meeting with a foreign room configuration, and saving resumes by itself.
- One sender cannot take the saving of other meetings down, nor fill storage and the integrator's webhook.
- Fewer round trips to MongoDB and to the media server per stored message, with no wait added.
- A participant who never writes costs a replica nothing with `websocket`.

**Non-Goals:**

- A meeting whose LiveKit room is lost altogether (store wiped, or closed while everybody was away) and created again
  by a reconnecting client without Meet's metadata. It happens with either transport and without chat saving, and is
  written down for the user as a separate problem.
- Shorter takeover after a replica dies with `participant` (decision 10).
- The visible "cannot save" state of the chat panel, which gets its own decisions.
- The comparative measurement of both transports.

## Decisions

### 1. The chat saver withdraws on `reconnecting` and joins only where a liveness check finds people

`ChatSaverService` subscribes to the binding's `reconnecting` event and leaves the meeting there, so the engine never
reconnects with the saver's token. `roomSidChanged` and `leaveIfMeetingChanged` go away: a saver that never reconnects
never lands in another meeting. The handler acts on its own `Room` object only, so a late event of a replaced
connection does not close its successor.

What LiveKit lists cannot say who is in a meeting after a restart, so `joinIfNeeded` stops reading the list and asks
the node instead. `LiveKitService.isParticipantConnected` sends an `UpdateParticipant` that changes nothing: the
request is routed to the node that holds the participant's session, so it answers for a live participant, `not_found`
for one LiveKit does not know and `unavailable` for one it lists and no node holds. `joinIfNeeded` joins a saver when:

- the saver's identity is not connected (today it asks whether LiveKit lists it), and
- the person who joined last among those LiveKit lists is connected (`LiveKitService.roomHasConnectedParticipant`: a
  standard participant, `MeetParticipantHelper.isStandardParticipant`, by `joinedAtMs`). An egress or an agent is not
  a person in the meeting. After a restart the people who came back are the ones who joined last, so one request is
  enough.

Every trigger goes through that check: `participant_joined`, the saver's own `participant_left` or
`participant_connection_aborted`, and the 15-minute sweep. `room_started` stops being one: nobody is connected yet when
it arrives (22 of 22 meetings in the spike), and the `participant_joined` of the person who started the meeting
follows it. So the saver is never the first to
enter a room on any path, a stale saver is replaced at the first notice that follows a restart, and a lost notice is
made up for by the next one or by the sweep. `rejoinChatSaverWhileParticipantsRemain` is no longer needed: its callers
call `ensureSaver`.

The token keeps its room configuration: it is what marks a room the saver's own join creates (requirement "Saving is
marked as an internal OpenVidu service"), which can now happen only if the last person leaves and the room closes
between the check and the join.

Spikes (thrown away, `.bench/robust`, 2026-12-03 and 04), 20 meetings of two senders, two replicas, LiveKit restarted
in the middle of the burst:

- Leaving on `reconnecting` works: `disconnect()` resolves at once and the engine stops. Alone it is not enough:
  `participant_joined` finds the stale saver LiveKit still lists and joins nothing, so all 20 meetings stayed unsaved.
- A variant that joined on the `room_started` LiveKit sends again when it loads a room passed 5 of 5 restarts with no
  unconfirmed message. It is not kept: it hangs on one notice, and the check below covers it and every other trigger.
- The no-op `UpdateParticipant`: a connected participant answers in about 5 ms, an unknown one gets `404 not_found` in
  about 3 ms, and one LiveKit lists after a restart and no node holds gets `503 unavailable` after 3 seconds, also
  once other participants have come back.
- The design as written: 4 of 4 restarts with no unconfirmed message among the simulated senders, everything confirmed
  about 23 seconds after LiveKit was back, and the rooms kept their sid, metadata and timeouts. A 20-second freeze of
  LiveKit, a killed replica and a run with no fault passed too; after the freeze saving resumed about 29 seconds
  later, once LiveKit reported the departure of the saver that had left. In the run whose meetings were older than
  their empty timeout, the two meetings of real browsers stopped saving: the browsers left during the outage, LiveKit
  closed their rooms, and a client that reconnected created them again without Meet's metadata (the first Non-Goal).

Alternatives: removing the room configuration from the token (rejected by the user, decision 2); a heartbeat of each
replica in Redis saying which meetings it saves (a coordination scheme the user declined for the takeover, decision
10).

With several replicas: the check asks LiveKit, not the replica's memory, so any replica that receives a notice can
act on it. When two receive the same notice both may join, and LiveKit keeps the last, as today; the displaced one
forgets its connection on `DUPLICATE_IDENTITY`.

### 2. Limit per sender: a token bucket in memory, in front of both transports

A small `ChatSaveLimiter` (capacity 20, 5 tokens per second, both in `INTERNAL_CONFIG`) keyed by room and participant
identity. `ChatSaveRealtimeHandler.onMessage` asks it before anything else, and `ChatSaverService` asks it in the text
stream handler before reading the stream, closing the reader of a refused one. Keying by identity and not by
connection keeps a client from refilling by reconnecting. An entry untouched for capacity / rate seconds is full
again, so it is dropped the next time the map is swept; nothing is kept per meeting.

The warning is logged once per saving connection with `websocket` and once per sender and saver connection with
`participant`.

Each replica counts on its own (decision 6): the map lives in the process and no key is written to Redis. With
`participant` one replica saves a meeting, so the count is exact; with `websocket` a modified client is held to the
limit once per replica it connects to.

### 3. Grouped writes in the shared store step

`ChatMessageStoreService.store` keeps its signature. Valid messages go to a queue; one flush runs at a time and takes
everything queued while the previous one was in flight, so a group forms only under load and a lone message is written
at once, as today (`ChatMessageRepository.save`). A group goes through a new `ChatMessageRepository.saveMany`: one
unordered `bulkWrite` of the same upserts, then one read of the documents it inserted, which carry the `sendDate`
MongoDB gave them and feed `chatMessageReceived`. A duplicate key in the group means "already stored", any other
failure leaves that message unconfirmed, and a failed `bulkWrite` leaves the whole group unconfirmed for the clients
to send again.

The `chatMessageReceived` events of the messages one write stored read the registered webhooks and the signing key
once for all of them (`WebhookDispatcherService.sendChatMessageReceivedWebhooks`) instead of twice per message, which
the profile of task 6.1 showed to be most of what a loaded replica asked MongoDB. Each event is still its own signed
request. Its log line goes at `debug`: at `info` it was one line per message (user, 2026-12-04).

Messages of one group were sent at the same time by different senders: their order among themselves is unspecified,
and each sender's order holds because a sender has one message in flight.

Confirmations stay one per message in both transports. Grouping those of `participant` per meeting (one data signal
whose payload lists the message ids, sent to the senders it concerns) was built and measured: with 200 senders in
meetings of 5 it changes neither the replica's processor time nor the latency, and in meetings of 25 it lowers the
latency by about a tenth with the replica already saturated. It was not kept.

Each step is measured before and after on the same bench (`participant` and `websocket` at 50, 200 and 500 messages
per second) and kept only if it wins.

Queues live in the process, per replica, and hold only messages nobody has been told are stored: a replica that dies
loses nothing a client will not send again.

### 4. `websocket`: connection at the first message, and broken when unanswered

In `ChatService`, `savesOverConnection` gains a condition: the participant has sent a message in this meeting. The
first message is queued as unconfirmed, the connection opens, and `chat.ready` sends it, as a reconnection does today.

A message unconfirmed for 5 seconds on an open connection, or a connection without `chat.ready` 5 seconds after it
opened, makes `ChatService` ask `WebSocketService` to reopen it. An unanswered connection counts as a failed attempt
for the wait before the next one; the count resets on a confirmation, or on `chat.ready` when no message is
unconfirmed, so the wait grows while storage is down and does not for a participant whose idle connection drops now
and then. The console warning of "Saving connection that cannot open" counts only attempts that did not open. The 50
seconds of silence stay for an idle connection.

No replica state is involved: any replica takes the reopened connection.

### 5. Order of work

Robustness first (decisions 1 and 2), each with its regression tests, then decisions 3 and 4 one at a time with their
measurements. The limiter sits in front of the store step, so it goes in before the queue.

## Risks / Trade-offs

- [A later LiveKit answers the no-op `UpdateParticipant` differently] → an integration test pins the three answers
  that need no restart (connected, unknown, and no change seen by the participant's client), and the chaos run
  "restart LiveKit" of the phase harness pins the stale one; a failure of the check other than those is an error, and
  the meeting waits for the next trigger as it does today.
- [The check of a stale saver takes 3 seconds] → no webhook handler awaits `ensureSaver`, and it happens only after a
  restart. A sweep over many meetings right after one can outlast its 59-second lock; a second replica that sweeps
  meanwhile joins savers twice, which converges as two replicas answering one notice do.
- [A false "not connected" for a healthy saver] → a second saver joins and displaces it; the messages of that second
  are sent again by their senders.
- [With `participant`, a refused stream still crosses the native binding] → the flood run is repeated after decision 2;
  if the replica still saturates, the data goes back to the user (decision 4 of the proposal).
- [A burst over 20 from an embedding application is saved about 6 seconds late with `websocket`, since the refused
  message waits for the 5-second rule] → accepted in the proposal's assumptions; nothing is lost.
- [The read after a successful `bulkWrite` fails] → its group stays unconfirmed and is sent again, which finds the
  messages stored and confirms them without a `chatMessageReceived`: the requirement says at most once.
- [The read after `bulkWrite` makes a group of two cost what two single writes cost] → groups of one keep today's
  path, and the before and after decides the smallest group that uses `saveMany`.
