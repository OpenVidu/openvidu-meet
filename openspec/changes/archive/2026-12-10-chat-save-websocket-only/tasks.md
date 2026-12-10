# Tasks

## 1. Typings

- [x] 1.1 Remove `MEET_CHAT_SAVER_IDENTITY` and `MeetChatSaveTransport` from `meet-ce/typings/src/chat.ts`, and `MeetSignalType.MEET_CHAT_MESSAGE_SAVED` with `MeetChatMessageSavedPayload` from `frontend-signal.ts`; keep `MeetChatStreamAttribute` and the saving connection's types, with TSDoc that names no transport.

## 2. Backend

- [x] 2.1 Remove `MEET_ENV.CHAT_SAVE_TRANSPORT`, `parseChatSaveTransport` and its `logEnvVars()` line from `environment.ts`, and their cases from `tests/unit/environment.test.ts`.
- [x] 2.2 Remove `chatSaveTransport`, `metadataChatSaveTransport`, `CHAT_SAVER_ROOM_METADATA` and the recognition of a room the saver created from `MeetRoomHelper`; remove `isChatSaver` and `CHAT_SAVER_ATTRIBUTES` from `MeetParticipantHelper` and every skip of the saver (`livekit-webhook.service.ts` `liveRoomBelongsToOpenViduMeet`, `LiveKitService.roomHasParticipants`, the open-room reconciliation of `room-scheduled-tasks.service.ts`), and `RoomService.findLivekitRoomOutlivingChatSaver`, so `createLivekitRoom` reads the room once; update their unit tests.
- [x] 2.3 Delete `ChatSaverService` and `chat-saver.service.test.ts`, with its binding, its start and stop in `server.ts`, its triggers in `livekit-webhook.service.ts` and `room-scheduled-tasks.service.ts` (and their unit tests), the `CHAT_SAVER_*` constants, the `LiveKitService` methods only it called (`isParticipantConnected`, `roomHasConnectedParticipant`) and `FrontendEventService.sendChatMessageSavedSignal`, with their tests.
- [x] 2.4 `ChatSaveRealtimeHandler` admits a saving connection in any Meet meeting that saves its chat; `ChatMessageStoreService`'s comment names one path; update `chat-save-realtime.handler.test.ts`.
- [x] 2.5 Remove `@livekit/rtc-node` from `meet-ce/backend/package.json` (dependencies and tests alike), `patches/@livekit__rtc-node@1.2.3.patch` and its `patchedDependencies` entry in `pnpm-workspace.yaml`; regenerate `pnpm-lock.yaml` in this worktree.
- [x] 2.6 `tests/integration/api/meetings/chat-saver.test.ts`: delete the `participant` blocks and prove through saving connections what only they proved of the requirements that stay (`Saving is invisible in the meeting` with its new scenario `Nothing joins the meeting to save it`, the saving limit, grouped writes, `Saving with several replicas`); drop the transport parameter of `chat-messages.test.ts`; `tests/helpers/chat-client.ts` joins its participant through the `lk` CLI instead of `@livekit/rtc-node`, and the assertions on what the media server delivers (delivery, system messages) leave the integration tests, which `e2e/chat.test.ts` already covers. Run them on a stack. The client:
    - joins with `--identity` set to the token's `sub` and `--metadata` set to its `metadata` claim, without `--publish-demo`;
    - sets its display name after joining with `RoomServiceClient.updateParticipant` (`lk room join` has no name flag, and the stored sender name is asserted);
    - can leave and rejoin on its own (one process per client, or a per-participant leave in `livekit-cli-helpers.ts`), for "Participant who left" and "Connection to the meeting lost and back";
    - in `chat-messages.test.ts`, the spy on `sendChatSystemMessageSignal` that checks who is addressed stays; only the receipt of system messages goes.
- [x] 2.7 Rewrite the "Chat saver" section of `meet-ce/backend/CLAUDE.md` for the one path left.

## 3. Frontend

- [x] 3.1 `ChatService` always saves through the saving connection: remove `savesOverWebSocket`, the stream to the saver and its confirmation by signal; remove the `MEET_CHAT_MESSAGE_SAVED` branch of `MeetingEventsService` (`confirmSaved` becomes private) and `parseMeetingChatSaveTransport`; update `chat.service.spec.ts`, `meeting-events.service.spec.ts` and `room-metadata.utils.spec.ts`.
- [x] 3.2 `e2e/chat.test.ts`: remove both `test.skip` on `MEET_CHAT_SAVE_TRANSPORT`; `e2e/helpers/chat.helper.ts` drops its variable check and stops waiting for the saver. Run the saved chat blocks on a stack.
- [x] 3.3 Update the "Chat saving connection" gotcha of `meet-ce/frontend/CLAUDE.md`.

## 4. Image, dev tooling and CI

- [x] 4.1 `meet-ce/docker/Dockerfile`: `prod-deps` and production on `node:24.22.3-alpine` (production with `apk upgrade --no-cache` and `tzdata`, and the removal of npm, npx, corepack and yarn), no `patches/` copies; build the image (`docker build`, with a placeholder `info.json`) and check that the backend starts.
- [x] 4.2 Delete `openspec/changes/pin-docker-node-image/`.
- [x] 4.3 `scripts/dev/stack.mjs` stops passing `MEET_CHAT_SAVE_TRANSPORT`; `meet.sh` drops its help line; `scripts/dev/affected-tests.mjs` and its test drop the extra WebSocket run.
- [x] 4.4 `.github/workflows/ci.yaml` drops the `Chat saved over WebSocket` job, the `chat-websocket-e2e` output of the `changes` job and the final job's `needs` entry; `scripts/ci/changed-suites.mjs` drops `CHAT_WEBSOCKET` and its output; `.claude/rules/ci.md` drops its paragraph.
- [x] 4.5 With `meet-pro/` cloned (`./meet.sh clone-pro`), `./meet.sh verify` passes: the constructors of `LivekitWebhookService` and `RoomScheduledTasksService` change.

## 5. Release surfaces

- [x] 5.1 `CHANGELOG.md`: remove the unreleased lines on the Debian slim image and on the WebRTC reach the server needs to save the chat, and the `### Upgrade notes` heading they leave empty; no new line (nothing of this was released).
- [x] 5.2 openvidu.io `next`: `docs/meet/deployment/overview.md` loses its whole `Chat saving` section (heading and paragraph); `docs/meet/features/meetings/configuration.md` loses its sentence on WebRTC reach and the link to `#chat-saving`.
- [x] 5.3 At archive time: the Purpose of `meeting-chat` stops naming `MEET_CHAT_SAVE_TRANSPORT` and that of `deployment` reads `` `<base path>/info` (undocumented on purpose) ``; then `/opsx:archive` in this pull request and, after it, rename in `openspec/specs/meeting-chat/spec.md` the scenarios `Recording with only the saver left` to `Recording once every participant has left` and `Meeting that does not save through websocket` to `Meeting that does not save its chat`.
