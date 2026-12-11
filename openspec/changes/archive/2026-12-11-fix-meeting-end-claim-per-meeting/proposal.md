# Proposal

## Decisions

All taken by the user on 2026-12-11.

1. The room remembers which media server meeting it is running, in a field of the room document that no REST response, webhook or embedded API payload carries. Taken when approving the proposed fix, after asking whether it touched a public contract.
2. The room schema version goes from 12 to 13 with a step that transforms nothing. A room that is `active_meeting` during the upgrade has no recorded meeting and ends as it does today, by its status. Answer to round 1, question 1.
3. An end processed before its own start is corrected at once: after a start, Meet asks the media server whether that meeting still runs, at the cost of one request per meeting start. The 15 minutes of the periodic check are not accepted as the fix. Answer to round 1, question 2.
4. When the end of a meeting closes or deletes the room while a new meeting already runs in it, Meet ends the new meeting and sends no `meetingStarted` for it. Answer to round 1, question 3.
5. The start of a meeting that no longer runs, processed while the room records another meeting, is ignored: that meeting gets neither webhook. Answer to round 1, question 4.
6. This change is extended instead of opening a second one on the same requirement.

## Assumptions

- The room keeps the id of its last meeting after that meeting ends, so a start reported again for it is recognized and ignored.
- An end that deletes the room also ends a meeting already running in it at the media server, whichever of the two events is processed first (decision 4 in both orders).
- A meeting ended because a newer one already runs in the room is reported and applies its `meetingEndAction`, but the names, presence, broadcast and assistant state of the room are left to the running meeting, whose own end cleans them up. They are kept per room, not per meeting.
- An end that finds no meeting to end cleans up the room's names and state only when the media server runs no meeting in that room.
- When the media server cannot be reached for either check, nothing changes and the periodic check repairs the room, as today.
- `CHANGELOG.md` gets a `Fixed` line in 3.11.0: the defect shipped in 3.10.0.

## Why

A room knows that it is `active_meeting`, not which meeting it is running, so the start and the end of two consecutive meetings cannot be told apart. When a room is used again right after its meeting ended and the new start is processed before the old end, the new meeting gets no `meetingStarted` and no `meetingEnded` and the room reads `open` while it runs, accepting the changes a running meeting forbids. When an end is processed before its own start, the room stays `active_meeting` with no meeting for up to 15 minutes and answers `409` to configuration and access changes. The periodic check can also end a meeting that started a moment earlier.

## What Changes

- The room remembers which media server meeting is active; a start and an end act only on that meeting.
- A start reported while another meeting is still recorded ends the recorded one and starts the new one. A late end of the old meeting then changes nothing.
- A start whose meeting no longer runs at the media server is ended at once, so the room returns to `open` without waiting for the periodic check.
- When the end of the recorded meeting closes or deletes the room, the new meeting is ended.
- The end of a meeting whose start was never processed still releases its name reservations and cleanup state.
- The periodic check ends only the meeting it saw as active, and treats a room recorded with another meeting than the one running as an end and a start.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meetings`: new requirements "Each meeting is started and ended on its own", "A meeting end that closes or deletes the room ends the next meeting" and "A meeting reported after it ended is settled at once"; "meetingStarted webhook" no longer ignores every start of a room that is not `open`; "Meeting state is reconciled with the media server" gains the room recorded with another meeting than the one running.

## Impact

- Webhooks: `meetingStarted` and `meetingEnded` are sent once per meeting in the out-of-order cases, as the spec already promises. No payload changes.
- REST API: no contract change. `status` is correct while the new meeting runs and returns to `open` at once after an end processed before its start, so the `409` of a room without a meeting no longer lasts up to 15 minutes.
- Embedded API, meeting UI, console UI: not affected.
- Deployment: one internal field on the room document and a room schema migration from 12 to 13 at startup.
- Code: `meet-ce/backend` only (the room repository, the media server webhook handlers, the room status reconciliation, the room migrations). No typings change and no CE extension seam for PRO.
- openvidu.io: none.

## Source

3.10.0 pre-release audit, finding MT-2 (low, verified-live for a and b, static-plausible for c), introduced by #133, and the two findings of the December 2026 hunt on `room_started` and `room_finished` ordering (the recreated room, and the end processed before its start, seen in CI).
