# Design

Frontend only, in the meeting domain of `shared-meet-components`, plus TSDoc in the typings. No architecture
decision: nothing is stored and no replica is involved, so several Meet replicas behave as one.

- **Connect.** `ParticipantService.connect()` (`openvidu-components/services/participant/participant.service.ts`)
  awaits the room connection, sets the local participant, adds the remote participants and returns; it starts
  `LocalMediaService.publish()` without awaiting it. `MeetingViewComponent._connectToRoom()` then goes `live` and
  emits `onParticipantConnected` as today, which sends `meetingJoined`. The template-registry ordering invariant of
  the meeting view holds: `live` is still entered after a successful connect. A failed connection still rejects
  `connect()`, so the "could not connect" dialog stays for that case only.
- **Own tile.** While the local participant has no published camera, the local camera stream takes its video from
  `LocalMediaService.camera.track()` and its on/off state from `LocalMediaService.camera.enabled()`, in every place
  that reads them: `ParticipantModel.isCameraEnabled` of the local participant reads `camera.enabled()` until the
  camera is published, which covers the avatar condition (`stream.component.ts`), the speaking ring
  (`stream.component.html`) and the layout's choice between video and poster (`base-layout.component.ts`).
  `ParticipantStream` carries the video track and whether it is live instead of only a publication, so the fallback
  needs none. Once the camera is published the stream uses the publication; it is the same `LocalVideoTrack`, so the
  video element is not reattached.
- **Publish failure.** `LocalMediaService.publish()` publishes each open track on its own and never rejects. A track
  that fails is stopped and dropped from its `LocalDevice` (a new `drop()` that forgets the track and keeps
  `acquired`); its intent goes back to off, so `enabled()` reads off and the next turn-on goes through `openOne()` →
  `adopt()`, which publishes it. One notice (10 s) names the failed devices: `reportUnavailable` and the new path share one
  private notice helper, so its existing callers keep `ERRORS.*_UNAVAILABLE`, and the new keys are `ERRORS.CAMERA_NOT_SENT`,
  `ERRORS.MICROPHONE_NOT_SENT` and `ERRORS.DEVICES_NOT_SENT`. A publish that fails because the room disconnected or
  the entry was released (the participant left, the meeting ended) changes no intent, shows no notice and signals no failed kind, so the host gets no `system` event either.
- **Host event.** Before turning the failed device off, the handler reports it as `system`, the way the moderator path
  reports `moderator` before touching the state (`MeetingEventHandlerService.notifyMediaStatus(..., origin)`), so the
  status effect then sees no transition left to attribute to the participant. `LocalMediaService` signals the failed
  kinds (an output the handler subscribes to) instead of reaching the event handler.
- Toggles pressed while the publish is in flight wait in `LocalMediaService`'s queue, as every device operation does.
