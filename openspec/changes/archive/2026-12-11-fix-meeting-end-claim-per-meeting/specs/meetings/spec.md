## ADDED Requirements

### Requirement: Each meeting is started and ended on its own

The server SHALL send `meetingStarted` and `meetingEnded` once for each meeting the media server reports, in whatever order the starts and ends of a room's consecutive meetings are processed, except the meetings the next two requirements leave without webhooks. An end SHALL end only the meeting it reports. A start processed before the end of the room's previous meeting SHALL end that meeting, applying its pending `meetingEndAction` (see `rooms`), and start the new one.

#### Scenario: Start processed before the previous end

- **GIVEN** two Meet replicas and a room whose meeting A has finished at the media server
- **WHEN** one replica processes the start of meeting B while the other has not yet processed the end of meeting A
- **THEN** `meetingEnded` is sent for A and `meetingStarted` for B
- **AND** the room stays `active_meeting` while B runs and B's end is reported later

#### Scenario: Late end of the previous meeting

- **GIVEN** a room running meeting B, started while the end of meeting A was still unprocessed
- **WHEN** the end of meeting A is processed
- **THEN** meeting B keeps running and the room stays `active_meeting`
- **AND** no further `meetingEnded` is sent

#### Scenario: Reconciliation meets a meeting that just started

- **GIVEN** a room the reconciliation found without a meeting at the media server
- **WHEN** a new meeting starts before the reconciliation claims the end
- **THEN** the new meeting is not ended

### Requirement: A meeting end that closes or deletes the room ends the next meeting

When the end of a meeting closes or deletes the room (its `meetingEndAction`, see `rooms`) while a new meeting already runs in it, the server SHALL end the new meeting at once and send no `meetingStarted` for it.

#### Scenario: Previous meeting ends with a scheduled close

- **GIVEN** a room with `meetingEndAction` `close` whose meeting A has finished at the media server, and a meeting B already running in it
- **WHEN** the start of B is processed before the end of A
- **THEN** `meetingEnded` is sent for A and the room is `closed`
- **AND** the server ends meeting B at once and sends no `meetingStarted` for it

#### Scenario: Previous meeting ends with a scheduled deletion

- **GIVEN** a room with `meetingEndAction` `delete` whose meeting A has finished at the media server, and a meeting B already running in it
- **WHEN** the start of B is processed before the end of A
- **THEN** `meetingEnded` is sent for A and the room is deleted with its members and recordings
- **AND** the server ends meeting B at once and sends no `meetingStarted` for it

### Requirement: A meeting reported after it ended is settled at once

A start whose meeting no longer runs at the media server SHALL be handled as started and ended at once, unless the room is `active_meeting` for another meeting, in which case it SHALL be ignored and that meeting gets neither webhook. The end of a meeting whose start was never processed SHALL still release its participant names and clean up its state, unless another meeting runs in the room.

#### Scenario: End processed before its own start

- **GIVEN** an open room whose meeting has already finished at the media server and whose end was processed first
- **WHEN** the start of that meeting is processed
- **THEN** `meetingStarted` and then `meetingEnded` are sent for it
- **AND** the room is `open` again without waiting for the periodic check

#### Scenario: Late start of an earlier meeting

- **GIVEN** a room running meeting B
- **WHEN** the start of an earlier meeting A, which no longer runs at the media server, is processed
- **THEN** meeting B keeps running and the room stays `active_meeting`
- **AND** no webhook is sent for A

#### Scenario: Start never processed

- **GIVEN** a meeting whose start was lost and whose participants reserved names
- **WHEN** its end is processed and no other meeting runs in the room
- **THEN** its name reservations are released

## MODIFIED Requirements

### Requirement: meetingStarted webhook

The server SHALL send the `meetingStarted` webhook exactly once per meeting, when it starts, carrying the room including its `config` and `roles` (delivery rules in `webhooks`). A start reported again for the room's last meeting SHALL be ignored, whether that meeting still runs or has ended; a start reported again for an earlier meeting is not recognized as repeated.

#### Scenario: Webhook on start

- **GIVEN** a registered webhook subscribed to `meetingStarted`
- **WHEN** the first participant presses Join in a room without a meeting
- **THEN** one `meetingStarted` webhook is delivered whose payload is that room with its `config` and `roles`

#### Scenario: Two replicas handle the same start

- **GIVEN** two Meet replicas sharing MongoDB and Redis
- **WHEN** replica A handles the start of a meeting and replica B's periodic consistency check examines the same room at the same time
- **THEN** exactly one `meetingStarted` webhook is sent for that meeting

#### Scenario: Start reported again after the meeting ended

- **GIVEN** a room that is `open` again after its meeting ended and `meetingEnded` was sent
- **WHEN** the start of that same meeting is reported again
- **THEN** the room stays `open` and no webhook is sent

### Requirement: Meeting state is reconciled with the media server

Meet SHALL check, at least every 15 minutes and once per cluster, that the rooms' meeting status matches the media server: a room marked `active_meeting` whose meeting no longer exists SHALL be handled as ended (sending `meetingEnded`), a room marked `open` whose meeting is running SHALL be handled as started (sending `meetingStarted`), and a room marked `active_meeting` for another meeting than the one running SHALL be handled as both, the recorded meeting ended and the running one started.

#### Scenario: Missed end

- **GIVEN** a room marked `active_meeting` whose meeting no longer exists in the media server
- **WHEN** the periodic check runs
- **THEN** the room returns to `open` and `meetingEnded` is sent

#### Scenario: A different meeting runs in an active room

- **GIVEN** a room marked `active_meeting` for meeting A, with no pending `meetingEndAction`, while the media server runs meeting B in it
- **WHEN** the periodic check runs
- **THEN** `meetingEnded` is sent for A and `meetingStarted` for B
- **AND** the room stays `active_meeting` and B's end is reported later

#### Scenario: Check runs once in a cluster

- **GIVEN** two Meet replicas sharing MongoDB and Redis
- **WHEN** the time for the periodic check comes
- **THEN** only one replica runs it, and each inconsistent room is handled once
