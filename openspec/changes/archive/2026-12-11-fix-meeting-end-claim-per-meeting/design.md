## Context

`activateMeeting(roomId)` and `finishMeeting(roomId)` condition on the room's `status` only, so neither can tell two meetings of one room apart. LiveKit gives every meeting its own `sid`; `handleRoomStarted` and `handleRoomFinished` already receive it and the claim ignores it. LiveKit does not promise that the `room_finished` of one meeting reaches Meet before the `room_started` of the next one, nor before its own `room_started`.

## Approach

The decisions are the ones of `proposal.md`; this is how the backend applies them.

**The recorded meeting.** `meetingId`, an optional string on `MeetRoomDocument` only: listed in `MEET_ROOM_DOCUMENT_ONLY_FIELDS` and dropped in `RoomRepository.toDomain()`, as `broadcastDestinationUrls` is, so the `MeetRoom` of the typings, the REST responses and the webhook payloads do not change. It holds the last meeting the room started and is written in the same conditional update as the status:

- `activateMeeting(roomId, meetingId)`: `{ status: open, meetingId: { $ne: meetingId } }` to `{ status: active_meeting, meetingId }`. A start processed again after its meeting ended therefore activates nothing.
- `finishMeeting(roomId, meetingId?)`: adds `meetingId: { $in: [meetingId, null] }` to its read and to every write of `applyMeetingEndAction`, so a room that records another meeting returns `null` instead of retrying, and a document without the field (active during the upgrade) matches any meeting. The id is kept after the end. A call without `meetingId` claims by status as today.

**Start (`handleRoomStarted`, meeting S).** A closed room deletes the LiveKit room, as today. Otherwise:

1. `activateMeeting(roomId, S)`. When it wins, arm the duration timer and send `meetingStarted`, then read the room from LiveKit (`findRoom`): if it is gone or has another `sid`, end S through `handleRoomFinished`, telling it whether a newer meeting runs.
2. When it does not win, read the status and the recorded `meetingId`. If the id is S, whatever the status, or the room is active without one, the start is repeated: ignore it. If the room is no longer `active_meeting`, handle the start again, once.
3. Another meeting P is recorded as active: read the room from LiveKit. If its `sid` is not S, the start is stale: ignore it. If it is S, end P through `handleRoomFinished`, telling it that a newer meeting runs, and handle the start again, once. The room is then `open` (S starts), `closed` (the LiveKit room is deleted, as today) or deleted (the end of P deleted the LiveKit room, see below).

**End (`handleRoomFinished`, meeting S).** `finishMeeting(roomId, S)` claims it. Only the claimer cancels the duration timer, which is kept per room, sends `meetingEnded` and applies the end action as today.

- A claimed end runs today's cleanup. When the start path said a newer meeting runs and the room stays open for it, the participant names, the presence, the broadcast state and the assistant state are left to that meeting; the recording lock release still runs, since it checks the egresses itself. An end reported by a webhook or by the reconciliation does not ask LiveKit and cleans up as today.
- A claimed end that deletes the room reads the room from LiveKit and deletes a LiveKit room with that name and another `sid`: the start of that meeting can no longer be handled, because Meet drops the events of a room it does not have.
- When nothing is claimed, the same cleanup runs only if LiveKit has no room with that name.

**Reconciliation (`RoomScheduledTasksService`).** The active rooms are read with their `meetingId` and a room gone from LiveKit is finished with it. The other direction lists the LiveKit rooms and calls `handleRoomStarted` for those whose Meet room is `open`, or `active_meeting` with another recorded `sid`; an active room without a recorded meeting is left alone.

## Alternatives

- A Redis key per room holding the `sid` keeps MongoDB unchanged but splits the claim over two stores and is lost when Redis is flushed.
- A marker of the ends that found nothing to end, read by the next start, needs a second store and a lifetime to tune. Asking LiveKit needs neither.
- A lock per room around both handlers orders their writes but not the events: a late event is still late.

## Several replicas

Every transition stays one conditional update of the room document, so of the replicas and the periodic check that see the same start or end only one wins and sends the webhook; the others read the room as already handled and do nothing. Ending the recorded meeting and starting the new one are two such updates: a replica that loses either one finds the room recording S and stops. The requests to LiveKit are reads, and deleting a LiveKit room twice is harmless. No new lock and no new Redis key.

## Migration

`ROOM_SCHEMA_VERSION` 12 to 13 with a refreshed `MIGRATION_REV` and a step `schema_room_v12_to_v13` that returns the document unchanged: the field is absent until the room's next meeting starts, and a room that is active during the upgrade ends by status.

## Risks

- The check after a start relies on LiveKit no longer listing a meeting once it has reported its end. In LiveKit's source (`master`, `RoomManager.getOrCreateRoom`, read on 2026-12-11; OpenVidu ships its own build) the room's close handler queues `room_finished` and then deletes the room from its store, so the webhook can in principle be delivered a moment before the room stops being listed. The integration test of task 2.5 passes on a real LiveKit. Should LiveKit still list the meeting, the room stays `active_meeting` until the periodic check, which is today's behavior.
- When LiveKit cannot be reached, the check after a start and the stale-start check change nothing and log a warning; the periodic check repairs the room.
- A meeting whose start and end are both processed after the next meeting is recorded gets no webhooks (decision 5).
- The check after a start also relies on LiveKit listing a meeting whose start it has reported. Should LiveKit not list it yet, the meeting is ended at once although it runs: the room reads `open` for the whole meeting, its real end sends nothing, and neither a repeated start nor the periodic check repairs it, because the room already recorded that meeting. In the same source the room is stored (`StandardRoomAllocator.CreateRoom`) before `room_started` is queued, so a reported meeting is listed; the integration test creates a real LiveKit room and finds it listed.
- The room remembers only its last meeting. A start redelivered for an earlier one, after a later meeting has ended, is not recognized as repeated: it is reported again as started and ended at once. Before this change it left the room `active_meeting` until the periodic check.
- The cleanup is per room, so an end processed while the next meeting's first participant has reserved a name, and LiveKit has no room for it yet, releases that reservation. A claimed end already did; an end that claims nothing now does too, where it used to change nothing. The reservation is made as the LiveKit room is created, so the window is the time between the two.
