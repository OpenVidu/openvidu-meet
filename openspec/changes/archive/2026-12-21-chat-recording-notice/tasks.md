# Tasks

## 0. Contracts

- [x] 0.1 TSDoc of the system message signal in `meet-ce/typings/src/frontend-signal.ts` and the OpenAPI description of `chatMessageReceived` in `meet-ce/backend/openapi/webhooks/webhooks.yaml` name the notice of a finished recording

## 1. Backend

- [x] 1.1 `url.utils`: one rule for the public address, `getBaseUrl()` and `getPublicUrlOrPath()` on top of it, with unit tests
- [x] 1.2 `ChatSystemMessageService`: share the building and delivery of a system message between `send` and a new `announceRecording(recording)` (live meeting of Meet with the chat enabled, nothing otherwise), reading the room through `RoomRepository`, not `RoomService`, with unit tests
- [x] 1.3 `RecordingService.finishRecording`: after reporting the first end of a `complete` recording, call `announceRecording`; a failure is logged; unit tests for the other final statuses, a repeated end and a failing notice
- [x] 1.4 Integration test in the recordings suite: a recording stopped in a meeting of a room that saves its chat leaves the system message with its link in the chat history, once

## 2. Front end

- [x] 2.1 The chat panel opens the link of a recording view page of its own deployment, as a path or a URL, through `NavigationService.openInNewTab` with the room secret; Karma spec
- [x] 2.2 E2E: a participant who joined with an access link sees the notice when a recording stops and its link opens the recording view page in a new tab, playing the recording

## 3. Release surfaces

- [x] 3.1 `CHANGELOG.md`: one line under the unreleased release
- [x] 3.2 openvidu.io `docs/meet/features/meetings/chat.md` (system messages) and the recordings page that says how participants learn a recording finished
