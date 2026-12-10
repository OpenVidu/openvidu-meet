# Design

## Approach

The `websocket` save transport becomes the only path, so the work is mostly deletion. Every place that asks which transport a meeting uses stops asking, and every place that exists for the `participant` transport goes. Behavior with any number of replicas is today's `websocket` behavior: any replica stores what a saving connection brings, `recheck` crosses replicas through Redis, and no replica holds a meeting. Nothing new is coordinated and nothing is persisted, so no migration.

The `participant` code is not lost: `feat/chat-save-participant` is `main` at `b26106f4` (the merge of #300), with both transports, their flag and their tests.

## What goes, by package

- **Typings**: `MEET_CHAT_SAVER_IDENTITY` and `MeetChatSaveTransport` (`chat.ts`), and the saver's confirmation signal `MeetSignalType.MEET_CHAT_MESSAGE_SAVED` with `MeetChatMessageSavedPayload` (`frontend-signal.ts`) go. `MeetChatStreamAttribute` stays (the browsers use `MESSAGE_ID` and `FORWARDED` between themselves), and so do the saving connection's types.
- **Backend**:
    - `environment.ts`: `CHAT_SAVE_TRANSPORT`, `parseChatSaveTransport` and its line in `logEnvVars()`.
    - `helpers/room.helper.ts`: `chatSaveTransport` in the room metadata, `metadataChatSaveTransport`, `CHAT_SAVER_ROOM_METADATA` and what recognizes a room the saver created.
    - `helpers/participant.helper.ts`: `isChatSaver` and `CHAT_SAVER_ATTRIBUTES`, and the places that skip or wait for the saver: `livekit-webhook.service.ts` (`liveRoomBelongsToOpenViduMeet`, the `leave` on `room_finished`), `LiveKitService.roomHasParticipants`, the open-room reconciliation of `room-scheduled-tasks.service.ts`, and `RoomService.findLivekitRoomOutlivingChatSaver`, so `createLivekitRoom` reads the room once.
    - `services/chat-saver.service.ts`, its binding in `config/dependency-injector.config.ts`, its start and stop in `server.ts`, its triggers in `livekit-webhook.service.ts` and `room-scheduled-tasks.service.ts`, the `CHAT_SAVER_*` constants of `config/internal-config.ts`, `LiveKitService.isParticipantConnected` and `roomHasConnectedParticipant` (only it calls them), and `FrontendEventService.sendChatMessageSavedSignal`.
    - `chat-save-realtime.handler.ts`: the check "the meeting saves through websocket" becomes "the meeting saves its chat".
    - `chat-message-store.service.ts`: its comment stops naming two transports.
    - `@livekit/rtc-node` leaves `package.json`; `patches/@livekit__rtc-node@1.2.3.patch` and its `patchedDependencies` entry in `pnpm-workspace.yaml` go; the lockfile is regenerated in this worktree (it has no `meet-pro/`).
- **Frontend** (`shared-meet-components`): `ChatService` always saves through the saving connection (no `savesOverWebSocket`, no stream addressed to the saver); the `MEET_CHAT_MESSAGE_SAVED` branch of `MeetingEventsService` goes and `confirmSaved` becomes private; `parseMeetingChatSaveTransport` leaves `room-metadata.utils.ts`.
- **Docker**: the `prod-deps` stage is `node:24.22.3-alpine`, the production stage `node:24.22.3-alpine` with `apk upgrade` and `tzdata` as before Debian; the `patches/` copies go. `openspec/changes/pin-docker-node-image/` is deleted.
- **Dev and CI**: `scripts/dev/stack.mjs` stops passing `MEET_CHAT_SAVE_TRANSPORT` through, `meet.sh` drops its help line, `scripts/dev/affected-tests.mjs` (and its test) drop the extra WebSocket run, `.github/workflows/ci.yaml` drops the `Chat saved over WebSocket` job and the `chat-websocket-e2e` output, `scripts/ci/changed-suites.mjs` drops `CHAT_WEBSOCKET`, and `.claude/rules/ci.md` its paragraph. `scripts/dev/test-areas.mjs` keeps mapping `meeting-chat` to the chat suites.
- **Documentation for agents**: the "Chat saver" section of `meet-ce/backend/CLAUDE.md` describes one transport; the frontend `CLAUDE.md` gotcha stops saying "`websocket` save transport".

## Tests

- `tests/helpers/chat-client.ts` stops joining meetings through `@livekit/rtc-node`: its participant is a fake `lk` CLI participant (`tests/helpers/livekit-cli-helpers.ts`), which the saving connection's check finds in the meeting. It no longer reads what the media server delivers, so the integration tests stop asserting delivery and system messages; `meet-ce/frontend/e2e/chat.test.ts` already proves both.

- `tests/integration/api/meetings/chat-saver.test.ts`: the `participant` describe blocks go, but the requirements they prove that stay (`Saving is invisible in the meeting`, the saving limit, grouped writes, `Saving with several replicas`) are proven again through saving connections, reusing the websocket blocks' helpers. A block already covered by its websocket twin is not duplicated.
- `chat-messages.test.ts`: the cases parametrized on the transport keep the websocket case only.
- Unit: `chat-saver.service.test.ts` goes; `environment.test.ts`, `room-metadata.helper.test.ts`, `livekit-webhook.service.test.ts`, `room.service.test.ts`, `room-scheduled-tasks.service.test.ts`, `livekit.service.test.ts` and `chat.service.spec.ts` lose their saver and transport cases.
- `meet-ce/frontend/e2e/chat.test.ts`: both `test.skip` on `MEET_CHAT_SAVE_TRANSPORT` go, so the saving connection blocks run in the regular `frontend-e2e` jobs; `e2e/helpers/chat.helper.ts` drops its variable check and what waits for the saver.
