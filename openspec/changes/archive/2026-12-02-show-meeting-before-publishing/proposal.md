# Proposal

Level: `spec`. A participant sees the meeting, with the participants already in it, as soon as they are connected,
instead of after their own camera and microphone have been sent. The moment `meetingJoined` reaches a host
application moves with it, and a device that cannot be sent no longer stops the entry.

## Decisions

Taken by the user on 2026-12-02 (finding M-P2 of the meeting performance audit):

1. The meeting shows as soon as the participant is connected to it; their camera and microphone are sent to the
   others afterwards.
2. When sending the camera or the microphone fails after the meeting is shown, the participant stays in the meeting,
   that device shows off and a notice shown for 10 seconds says it could not be sent. Today the entry fails with the
   "could not connect to the meeting" dialog.
3. `meetingJoined` (and the deprecated `joined`) is emitted when the meeting shows, before the participant's camera
   and microphone are sent.
4. Until their camera is sent, the participant's own tile shows their camera as it is, not their avatar.
5. A device turned off because it could not be sent is reported to the embedded host with `origin` `system`, whose
   meaning widens from "the server applied room configuration" to "neither the participant nor a moderator changed
   it".

## Assumptions

- The notice text is new ("Your camera could not be sent to the meeting", and the same for the microphone and for
  both), translated into every language the meeting ships.
- Failing to connect to the meeting itself still shows the "could not connect to the meeting" dialog: only sending
  the devices moves after the meeting shows.

## Why

Pressing join waits today for the connection, then for the participant's camera and microphone to be sent, before it
shows anything: about 0.3 s more with a 60 ms round trip and 0.9 s more with 150 ms (measured 2026-12-02). The
participant's own preview never needed that wait, and neither do the other participants' videos.

## What Changes

- The meeting, with the participants already in it, shows once the participant is connected; the camera and the
  microphone are sent right after.
- A device that cannot be sent at that point is turned off with a 10 second notice instead of ending the entry.
- `meetingJoined` and `joined` reach the host when the meeting shows.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-join`: a new requirement for when the meeting shows after pressing join, and "meetingJoined event" states
  that the event comes before the camera and microphone are sent.
- `meeting-media`: a new requirement for a device that cannot be sent when entering, and "Origin of media status
  events" gains `system` for it.

## Impact

- Embedded API: `meetingJoined` and `joined` keep their name and payload and arrive earlier, before the participant's
  media is sent; their TSDoc says so. `mediaAudioStatusChanged` and `mediaVideoStatusChanged` can now carry the
  existing `origin` value `system`, whose TSDoc widens accordingly. No contract grows or breaks.
- Meeting UI: the meeting shows sooner; a new notice for a device that could not be sent.
- REST API, webhooks, console UI, deployment configuration: no change. The `participantJoined` webhook still follows
  the connection.
- Extension seam: none needed.

## openvidu.io pages (branch `next`)

- `shared/meet/webcomponent/events.md`, regenerated from the TSDoc of `meetingJoined`, `joined` and `MeetEventOrigin`.
