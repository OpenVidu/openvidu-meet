# Tasks

The tasks follow the decisions of the proposal, taken on 2026-12-14. The end-to-end tests of groups 2 to 4 need a
media server with OpenVidu/openvidu-livekit PR #42 (the `openvidu/openvidu-server:main` image once it merges); until
then they are reported as not run, and the pull request does not merge without them (decision 3a).

## 1. Typings (main session)

- [x] 1.1 `frontend-signal.ts`: `MeetSignalType` marked `@internal` with the values of decision 4a (`chat.all.system` for the system message), and `MeetDataTopicPrefix` (`@internal`, `CHAT`, `SIGNALS`, `WAITING_ADMINS`) with TSDoc on each member; `./meet.sh build-typings` and `./meet.sh verify` pass

## 2. Backend

- [x] 2.1 Move the captions participant set (key, add, remove, membership) from `AiAssistantService` to a new `AiAssistantStateService` registered in the container, with no change of behavior; `ai-assistant.service.test.ts` gets the new constructor argument and the `api/meetings/ai-assistant.test.ts` integration tests pass unchanged
- [x] 2.2 `RoomMemberService.buildDataTopics` (`protected`, design D2) and `canPublishData` derived from it; `getLiveKitPermissions` and `buildLiveParticipantPermission` return the attribute with the grant; a constant for `openvidu.data.permissions`; unit tests in `room-member-grant.test.ts` for each row of the D2 table, `canPublishData` true only with a pattern to publish, and equal inputs giving the same string
- [x] 2.3 `TokenService.generateRoomMemberToken` puts the attribute in the token (check the `attributes` option against the `livekit-server-sdk` version pinned, through context7); tokens never carry `lk.transcription` (design D2); integration tests in `generate-room-member-token.test.ts` and `refresh-room-member-token.test.ts` decode the attribute for a speaker, a moderator and a room without chat
- [x] 2.4 `updateParticipantRole` and `applyPermissionsToLiveParticipant` read the captions set inside the metadata lock and push the attribute with `metadata` and `permission`; integration tests in `update-participant.test.ts` and `room-members/update-room-member.test.ts` read the live attribute after a promotion, a demotion and a `chatRead` and `waitingParticipantAdmin` change, and after a permission change of a participant using captions (scenario "Permission change while captions are on", the attribute part)
- [x] 2.5 `RoomMemberService.applyDataTopicsToLiveParticipant` (design D3), called by `createLiveCaptionsAssistant` after the assistant lock is released and by `cancelAssistant` always, skipped for a caller not in the meeting; a failed push on create is undone through `deactivateParticipant`; the captions set counts sessions (`sid`), and `participant_left` removes the session that left; integration tests in the captions API tests: the attribute gains `lk.transcription` when `aiCreateAssistant` answers `201` and loses it when `aiCancelAssistant` answers `200`, also on a repeated cancel; concurrent `aiCreateAssistant` and promotion of one participant end with both (scenario "Captions turned on during a promotion"); a caller not in the meeting still gets `201`/`200` (existing `ai-assistant.test.ts`); unit tests for the rollback after a new dispatch (the assistant stops), for the `409` of scenario "Captions turned on while the participant is being updated" for the late `participant_left` of an old session and for a reload
- [x] 2.6 `FrontendEventService`: `sendChatSystemMessageSignal` and `sendWaitingParticipantStatusChangedSignal` without identities; `ChatSystemMessageService.deliver` and `WaitingParticipantService.tellAdmitters` stop listing participants; `ChatSystemMessageService.send` drops its delivery `try/catch`; `frontend-event.service.test.ts`, the waiting participant and chat system message unit tests and `chat-messages.test.ts` (the system message sent once to its topic, also with no reader) updated; `./meet.sh verify` passes

## 3. Frontend (shared-meet-components)

- [x] 3.1 `DataTopic` values `chat.all.message`, `chat.all.reaction`, `chat.all.edit`, `chat.all.delete`; `RECORDING_STARTED` removed; the topic literals of `chat.service.spec.ts` updated; Karma spec asserting every `DataTopic` starts with `MeetDataTopicPrefix.CHAT` and every `MeetSignalType` with the prefix of its audience
- [x] 3.2 `meeting-events.service.ts`, `waiting-participants-admin.service.ts`, `meeting-event-handler.service.ts` and their specs follow the renamed signals; the discarding of signals not sent by the server is unchanged and its spec still passes; `./meet.sh verify` passes
- [x] 3.3 `MeetingCaptionsService` calls `aiCreateAssistant` again on `RoomEvent.Reconnected` while captions are on (decision 3.1a); Karma spec

## 4. End-to-end (spa)

- [x] 4.1 `e2e/helpers`: a modified client that joins with a participant's own token and records the topics it receives, next to `sendFromModifiedClient`
- [ ] 4.2 `chat.test.ts`: "Modified client writes to a participant without chatRead", "Reading granted during the meeting", "System message to a meeting with readers and non-readers", and `permissions.test.ts`: "Chat read revoked mid-meeting", "Data on a topic not granted", "Participant widens their own data topics" (LiveKit's refusal of a participant's own attribute change is the proof); the topic literals passed to `sendFromModifiedClient` in `chat.test.ts` updated; the existing `chatWrite` scenarios keep passing
- [x] 4.3 `e2ee.test.ts`: "Encrypted data" (permissions)
- [ ] 4.4 `captions.test.ts`: "Captions off", "Turning captions on", "Turning captions off", "Permission change while captions are on", "Reconnection with captions on" and "Reload with captions on", with the speech agent stand-in, which joins without a Meet token; check whether the real speech agent also sends transcriptions without a topic (design, Risks)
- [ ] 4.5 `locked-room.test.ts`: "Speaker without waitingParticipantAdmin", "Permission granted during the meeting" and "Several admitters" (three admitters, concurrent admit and knock against one backend: what replicas share is the Redis lock and the media server)
- [ ] 4.6 `room-features.test.ts` or `locked-room.test.ts`: "OpenVidu deployment" (deployment), shared with 4.5 if one test proves both
- [ ] 4.7 `recordings.test.ts` (or the spec that starts a recording): "Forged signal from a listed participant" asserts that the modified listener of 4.1 receives nothing

## 5. Release surfaces

- [x] 5.1 `CHANGELOG.md`: one line under 3.11.0 "Improved", UI: the media server delivers the chat, the waiting list notices and the live captions only to the participants whose permissions and captions state allow them, and captions stay on after a full reconnection; an `Upgrade notes` line: Meet 3.11.0 needs the OpenVidu media server of its OpenVidu release, and with another LiveKit server system messages and waiting list notices reach every participant
- [x] 5.2 openvidu.io: no page describes the data topics, the signals or the media grant, so none changes (proposal Impact)

## Workflow follow-up

- `./meet.sh verify`, `refactorer`, the tests of `./meet.sh affected`, `change-reviewer`.
- `/opsx:archive` inside the pull request, then `./meet.sh verify --only openspec --all`.
- Draft pull request; it merges only after OpenVidu/openvidu-livekit PR #42 is in `openvidu/main`.
