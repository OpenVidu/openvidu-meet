# Proposal

## Decisions

Follows `chat-save-websocket-transport` (archived on `feat/chat-ws`, #299): both save transports are finished, and the
phase that comes next hardens and optimizes both before they are measured. This change holds what the robustness part
of that phase found and the optimizations that change what a requirement says. It reverses one earlier decision, named
in round 5: the saving connection no longer opens when the participant joins.

From the request (the user, 2026-12-03):

- Robustness comes before the optimizations and is shared by both transports: a final-state verifier, chaos (a replica
  killed, the network cut, Redis, MongoDB and LiveKit restarted in the middle of a burst) and leak runs.
- A behavior change found on the way is an OpenSpec change whose decisions are asked first; a pure fix is not.
- The optimizations apply to both strategies and come before any comparative measurement: batched MongoDB writes,
  batched confirmations and failure detection by confirmation timeout, implemented once in the step both transports
  share. Opening the saving connection at the first message is a candidate for `websocket`.
- Branch `feat/chat-save-hardening` stacked on `feat/chat-ws`, one pull request for the whole phase. The chaos harness
  stays out of the repository; each failure it finds gets a deterministic regression test in the repository.

Round 1, answered by the user on 2026-12-03:

1. Whether a saving connection gets a cap is decided with data: a modified client floods a meeting in the chaos runs
   and the result comes back before the optimization phase.

Round 2, answered by the user on 2026-12-03, on the chaos results (see "Why"):

2. With `participant`, the participant the server joins to save the chat never comes back to a meeting by itself. When
   it loses the media server it leaves, and it joins again only once a person is in the meeting, through the notices
   Meet already receives. Removing the room configuration from its token was rejected as not enough: the media server
   also closes at once a room older than its empty timeout when a hidden participant is the first to enter it.
3. A limit per sender in both transports: 5 messages per second sustained with a burst of 20, which a legitimate client
   never reaches. The server neither stores nor confirms what exceeds it. Whether it is enough to keep the saving
   replica responsive with `participant` is measured once implemented.

Round 3, answered by the user on 2026-12-03:

4. Nothing else happens to a participant who exceeds the limit: they stay in the meeting with their permissions, and
   the server logs a warning. Stronger measures (withdrawing `chatWrite`, removing them from the meeting) come back to
   the user with data only if the measurement of decision 3 shows the replica still saturates.
5. The limit is a fixed internal value. No environment variable is added.

Round 4, answered by the user on 2026-12-03:

6. With several Meet replicas each one counts on its own, in memory, with no Redis operation per message. A modified
   client that opens a saving connection on every replica is held to the limit once per replica; a legitimate client
   holds one connection.

Round 5, answered by the user on 2026-12-03, on the optimizations:

7. Batching happens in the server only. A replica groups the messages of different senders that arrive while its
   previous write is in flight, writes them at once and confirms them at once, with no wait added to form a group. Each
   sender still has one message stored at a time. No requirement changes; it is built and measured in this phase.
   Measured on 2026-12-04, the grouped writes are kept and the grouped confirmations of `participant` are not, by the
   user: they change nothing in meetings of 5 and lower the latency by about a tenth in meetings of 25 only with the
   replica already saturated.
8. With `websocket`, a saving connection that does not answer within 5 seconds is taken for broken: the client reopens
   it and sends again. The 5 seconds after which an unconfirmed message is sent again stay, in both transports.
9. With `websocket`, the saving connection opens when the participant sends their first message of the meeting and
   stays open until they leave, instead of opening when they join. Accepted with it: the chat panel can tell a
   participant that their messages cannot be saved only after they have written.
10. With `participant`, the time another replica takes to resume the saving of a replica that dies (about 30 seconds,
    against about one with `websocket`) stays as it is and is told in the comparison. No coordination between replicas
    is added for it.

Round 6, answered by the user on 2026-12-04, on what the profiles of the optimized code showed:

11. The log line of each `chatMessageReceived` delivery goes at `debug`.
12. `chatMessageReceived` stays one event per message: several messages are never sent to an integrator in one request.
13. The registered webhooks and the signing key are not remembered between writes for now. Remembering them for one
    second lowered a replica's processor time by 17 to 28 % at every load, and a change made on another replica would
    take up to a second to apply.
14. The chat saver keeps confirming through the media server's API for now. Confirming through its own connection
    lowered the replica's main thread load by 3 to 14 % and halved the 99th percentile of the confirmation latency at
    500 messages per second in a spike; it gives the saver permission to publish data.

## Assumptions

- The limit counts every message a participant's client asks the server to save, the ones sent again and the ones
  confirmed without being stored (blank, oversized) included. System messages (`chatSendMessage` of the REST API) are
  not a participant's and are not counted.
- A message over the limit is treated as one that never arrived. The client sends it again 5 seconds later, as it does
  with any unconfirmed message, and it is stored once its sender is within the limit. A legitimate burst over 20 (an
  embedding application that runs the `chatSendMessage` command many times in a row) is therefore shown to everyone at
  once and saved a few seconds late, never lost.
- The warning is not logged once per message: once per saving connection with `websocket`, once per sender and
  meeting with `participant`.
- Whether somebody is in a meeting is asked to the media server with an update that changes nothing, since what it
  lists after a restart includes who is no longer there. Every notice that can bring the saving participant back
  uses it, and so does the check of active meetings every 15 minutes, which now also resumes the saving of a meeting
  whose notices were lost.
- The spec gives no time bound for saving to resume after a media server restart. The chaos runs measure it; the
  expected order is the one of a replica that stops (about 30 seconds).
- With `participant`, a short loss of the connection between the saving replica and a media server that keeps running
  is handled the same way: the saving participant leaves and another join follows the media server's notice of its
  departure. Saving resumes later than with today's silent reconnection and no message is lost, since senders send
  again what stays unconfirmed.
- A saving connection that does not answer counts as a failed attempt for the wait before the next one, which grows as
  it does for a connection that cannot open. The console warning stays for connections that could not open: its text
  blames the network, which would be false for a server that answers and stores nothing.
- A participant who loses `chatWrite` and gets it back opens a saving connection at their next message.
- No `CHANGELOG.md` line: chat saving is a feature of the unreleased version, and these are fixes to it.
- No openvidu.io page changes. The limit is out of reach of the interface and of a normal use of the embedded command,
  and the transport variable stays undocumented. `docs-writer` confirms it for the page of the `chatSendMessage`
  command.
- The integration tests lower or raise the limit in process, as they do with other internal bounds; no variable of the
  deployment does.

## Why

The chaos runs of 2026-12-03 (20 meetings of two senders, two replicas, four real browsers as witnesses) lost or
duplicated nothing with either transport when a replica was killed, stopped or frozen, when the network between
browsers and Meet was cut or reset, and when Redis or MongoDB were paused or restarted. Two cases failed:

- **Media server restart with `participant`.** In every run, 1 to 4 of 20 meetings stopped saving for good and Meet
  stopped recognising them as its own. When the saving participant reconnects before the people do, the media server
  reloads the meeting's room with the configuration of that participant's token (its own metadata, an empty timeout of
  one second) instead of the meeting's. `websocket` joins nothing and passed every run.
- **A modified client that sends 1,000 messages per second.** With `participant` it saturated the replica that saves
  its meeting (event loop at 99 %, 1.3 GB of memory): 27 % of the messages of the other meetings that replica saves
  were still unconfirmed a minute after the flood ended. With `websocket` the others were unaffected, but 156 messages
  per second of the flooder were stored (11,700 in 75 seconds), each with its `chatMessageReceived` webhook to the
  integrator.

The measurements that led to the second transport (2026-12-03, one replica) also showed where each one spends:

- With `participant` at 200 messages per second, MongoDB takes 27 % of the active processor time of the replica and the
  confirmations, one HTTP request to the media server per message, another 9 %. It stops confirming in time between
  200 and 300 messages per second.
- With `websocket` every participant who may write holds a connection from the moment they join, which the server
  pings every 20 seconds and checks against the media server every 4 to 5 minutes, whether they ever write or not. A
  connection that opens and gets no answer is reopened only after 50 seconds of silence.

Both strategies are made as efficient as they reasonably can be before they are compared, so that the comparison
measures the transports and nothing else.

## What Changes

Robustness:

- With `participant`, the participant the server joins to save the chat leaves a meeting when it loses the media
  server and joins it again only when a person is in it. A media server restart leaves a meeting that saves its chat
  as it leaves one that does not, and its saving resumes when its participants are back.
- Each Meet replica stores and confirms, per participant and meeting, a burst of 20 messages and 5 per second after
  it, with both transports. The excess is neither stored nor confirmed and raises no `chatMessageReceived`.

Efficiency:

- With `websocket`, a participant's saving connection opens at their first message of the meeting, so one who only
  reads costs the server nothing, and a connection that does not answer within 5 seconds is reopened instead of
  waiting for 50 seconds of silence.
- Each replica writes to MongoDB in groups, with both transports. No requirement changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: adds what a media server restart does to a meeting that saves its chat and how the saving
  participant returns to it, a limit of saved messages per sender and when a saving connection that does not answer
  is reopened; changes when a participant's saving connection opens.
- `deployment`: the requirement that every rate limit counts across the cluster names the limit of saved messages as
  the one that counts per replica.

## Impact

- Backend: the chat saver, the saving connection handler of the realtime channel and what they share to store and
  confirm a message.
- Meeting interface (`shared-meet-components`): when the saving connection opens and when it is taken for broken.
  Nothing changes on screen.
- Typings: the internal confirmation signal of `participant` carries several message ids. No public type changes.
- REST API, embedded API, room config fields, permission keys and environment variables: no change.
- Webhooks: no contract change. `chatMessageReceived` is not sent for a message over the limit until it is stored.
- Internal realtime channel and internal signal: a `chat.save` over the limit gets no `chat.saved`; a confirmation can
  name several messages. Both are internal, with no compatibility promise, and all replicas run the same version.
- Deployment: no new configuration. The behavior holds on Single Node, Elastic and High Availability, where a media
  node that fails has the same effect on its meetings as the restart tested here.
- openvidu.io: no page changes.
- No CE extension seam for PRO is needed.
