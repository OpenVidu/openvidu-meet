# Tasks

## 1. Typings

- [x] 1.1 TSDoc of `MEETING_JOINED` and of the deprecated `JOINED` in `meet-ce/typings/src/embedded/events.ts`: emitted when the local participant is connected and the meeting shows, before their camera and microphone are sent.
- [x] 1.2 TSDoc of `MeetEventOrigin` (the enum summary and `SYSTEM`) in `meet-ce/typings/src/event-origin.ts`: Meet caused the change itself, neither the participant nor a moderator (room defaults, limits, timers, a device that could not be sent).

## 2. Meeting (frontend)

- [x] 2.1 `ParticipantService.connect()` returns once the room is connected and the remote participants are added, starting the publish without awaiting it; verify with a library unit test that `connect()` resolves while the publish is still pending and that the remote participants are added before it settles.
- [x] 2.2 The local camera stream falls back to `LocalMediaService.camera` while no camera is published; `ParticipantStream` carries the video track and whether it is live, and the local `isCameraEnabled` reads the device until the camera is published; verify with library unit tests that the local tile shows the camera and no avatar before the publication, that the speaking ring's camera condition holds, and that the same video element is kept after the publication.
- [x] 2.3 `LocalMediaService.publish()` publishes each track on its own and never rejects; a failed one is dropped from its `LocalDevice` (new `drop()`), its intent goes off and one 10 s notice names the failed devices (`reportUnavailable` takes the key; new keys `ERRORS.CAMERA_NOT_SENT`, `ERRORS.MICROPHONE_NOT_SENT`, `ERRORS.DEVICES_NOT_SENT` in every `meeting/lang/*.json`); verify with library unit tests for the camera failing (microphone published, camera off, notice), both failing (one notice), turning the camera on again after a failure (published), and leaving while the publish is pending (no notice, no intent change, no failed kind signalled).
- [x] 2.4 The embedded host gets `mediaVideoStatusChanged` / `mediaAudioStatusChanged` with `active` `false` and `origin` `system` for a device that could not be sent, and no second event attributed to the participant; verify with a unit test of `MeetingEventHandlerService`.
- [x] 2.5 Run the e2e tests `./meet.sh affected` lists for the meeting entry and the embedded `meetingJoined` and media status events.

## 3. Release surfaces

- [x] 3.1 `CHANGELOG.md`, `## 3.11.0 (unreleased)` → `### Improved`: under `#### Integration`, after the existing Cross-origin entry, "- **Joining a meeting:** `meetingJoined` is emitted when the meeting shows, before the participant's camera and microphone are sent, and a device that cannot be sent is reported with `origin` `system`."; add `#### UI` after `#### Integration` with "- **Joining a meeting:** The meeting and its participants show as soon as the connection is established, without waiting for the participant's camera and microphone to be sent; a device that cannot be sent turns off with a notice instead of stopping the entry."
- [x] 3.2 openvidu.io `next`: regenerate the embedded API reference (`./meet.sh build-webcomponent-doc <abs path of ../openvidu.io>/shared/meet`) so `events.md` carries the new `meetingJoined`, `joined` and `origin` texts.
