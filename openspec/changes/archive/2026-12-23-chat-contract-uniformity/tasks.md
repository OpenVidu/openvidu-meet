# Tasks

## 1. Typings

- [x] 1.1 In `meet-ce/typings/src`, rename `MeetChatMessage.participant` to `sender` (type `MeetChatMessageSender`), `MeetChatFile.sizeBytes` to `size`, the mention `{ type: 'meeting' }` to `{ type: 'all' }`, `MeetChatHistoryMessage.participant` and `MeetChatHistoryMessageParticipant` likewise, and state in the TSDoc of `deletedBy` that `system` is a deletion through the REST API; verify `./meet.sh build-typings` passes
- [x] 1.2 Make `chatMessageReactionsChanged` carry `MeetChatMessage` in `EmbeddedEventPayloads` and the webhook payload map, and delete `MeetChatMessageReactionsChangedPayload`; verify `rg MeetChatMessageReactionsChangedPayload meet-ce` finds nothing
- [x] 1.3 Replace `EmbeddedCommandName.CHAT_REACT_TO_MESSAGE` with `CHAT_ADD_REACTION` (`chatAddReaction`) and `CHAT_REMOVE_REACTION` (`chatRemoveReaction`), each with its payload `{ messageId, reaction }`, TSDoc with `@permission chatWrite`, no alias; fix the `@meeting` and "room's size limit" wording of `chatSendMessage`'s TSDoc; update the embedded API contract test (`meet-ce/backend/tests/unit/typings/embedded-api-contract.test.ts`) and verify it passes
- [x] 1.4 Add `MeetSignalType` `chat.all.systemDelete` and `chat.moderators.systemDelete` (payload `MeetChatMessage`) to `frontend-signal.ts`; verify `./meet.sh verify` passes the typings step

## 2. Backend

- [x] 2.1 Rename `participant` to `sender` and `sizeBytes` to `size` in the Mongoose schemas, repositories, services and the saving connection, without a version bump (design: Stored data keeps its version); verify `./meet.sh test-unit-backend -t chat` passes
- [x] 2.2 Send the whole stored message in the `chatMessageReactionsChanged` webhook; update `chat-saver.test.ts` and verify the reactions webhook test asserts `sender` and `sendDate`
- [x] 2.3 Rename the `operationId` `chatSendMessage` to `chatSendSystemMessage` and every `participant` / `sizeBytes` / `meeting` mention in `meet-ce/backend/openapi/` (schemas `meet-chat-message.yaml`, `meet-chat-file.yaml`, `meet-chat-message-mention.yaml`, webhooks), removing `meet-chat-message-reactions-changed-event.yaml`, adding `system` to the `deletedBy.type` enum and rewording `deletedBy` and `deleteDate` for a deletion through the REST API; verify `pnpm --filter @openvidu-meet/backend run lint:api` passes
- [x] 2.4 Add `chatListMessages` (`GET /api/v1/rooms/{roomId}/chat/messages`, API key, `channel`, `meetingId`, `maxItems`, `nextPageToken`) with its OpenAPI (500 when MongoDB fails included), and rename the internal history `chatListMeetingMessages`; prove every scenario of `Chat history through the REST API` in a new `tests/integration/api/rooms/chat-messages.test.ts`, added to the `meeting-chat` entry of `scripts/dev/test-areas.mjs`
- [x] 2.5 Add `chatDeleteMessage` (`DELETE /api/v1/rooms/{roomId}/chat/messages/{messageId}`, API key) with its OpenAPI (422 for a malformed `messageId` included): take the sender from the `messageId`, `markDeleted` with `deletedBy` `{ type: 'system' }` and the server's `deleteDate` (system messages matched by `sender.type`), delete its files, send the webhook and the system-delete signal; prove the scenarios of `Deleting a message through the REST API` and the `Deleted by the integrator` scenario of `chat-files` in the same test file, the two-replica one with `chat-save-replica.ts`
- [x] 2.6 Move `fileDownload` to `/api/v1/rooms/{roomId}/chat/files/{fileId}` and the internal file routes under `/internal-api/v1/meetings/{roomId}/chat/files`, OpenAPI included, keeping the preview download free of the rate limit; update `files.test.ts` and `files-hardening.test.ts` with the `Former path` scenario, and verify they pass
- [x] 2.7 Make `INTERNAL_CONFIG.RESERVED_NAME` `all`, used by `Unique participant names` and the room member schema, and stop checking it in the user schema; update the unit and integration tests of the three (`Reserved name`, `Reserved user ID`) and verify they pass

## 3. Frontend and webcomponent

- [x] 3.1 Rename `participant` to `sender`, `sizeBytes` to `size` and `@meeting` to `@all` in `shared-meet-components` (chat service, wire, mention list, parser, file cards) and `reserved-word.validator.ts` (`all` for members, nothing for users); verify `./meet.sh test-unit-frontend` passes
- [x] 3.2 Apply the system-delete signal as a deletion and show "Message deleted" for `deletedBy.type` `system` (translations included); add a unit test of `How a deleted message shows` for it and verify it passes
- [x] 3.3 Run `chatAddReaction` and `chatRemoveReaction` in `EmbeddedCommandService` with the gates and failures of their requirements, and dispatch the whole message in `chatMessageReactionsChanged`; update `commands.test.ts`, `command-results.test.ts`, `events.test.ts` and the webcomponent unit tests, and run the changed e2e tests with `-g` on a stack
- [x] 3.4 Update the testapp controls and helpers (`commands-panel.html`, `meet-commands.ts`, `openvidu-meet-element.ts`, `iframe-host.ts`, `testapp.helper.ts`) to the two reaction commands; verify `./meet.sh lint-webcomponent` and the testapp build pass
- [x] 3.5 Run the chat and file e2e tests that quote `@meeting`, the reactions event or the file path, narrowed with `-g`, and verify `rg -n "@meeting|sizeBytes|chatReactToMessage|participant\.type" meet-ce testapp openspec/specs` finds only the e-mail example of `Mentions written in the text`, and `rg -n "participant\.type" meet-ce` finds none in chat files (`chat*`, `meet-chat-*`)

## 4. Release surfaces

- [x] 4.1 Reword the 3.11.0 chat lines of `CHANGELOG.md` with the new names (the `[3.11-chat-send]` link to `#/operations/chatSendSystemMessage`) and add the history and deletion operations to them (a feature of the unreleased version: no line of its own)
- [x] 4.2 Update `docs/meet/features/meetings/chat.md` on openvidu.io `next` (`@all`, deletion by the integrator, history through the API)
- [x] 4.3 Update `docs/meet/embedded/reference/webcomponent.md` (`@all`) and `docs/meet/embedded/reference/webhooks.md` (`sender`, `size`, the `chatMessageReactionsChanged` payload)
- [x] 4.4 Regenerate the REST reference with `./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html` and the embedded reference with `./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`
- [x] 4.5 Update `meet-ce/backend/CLAUDE.md` ("Chat files", "Chat saving") with the new routes and `chatListMeetingMessages`; no verification beyond `./meet.sh verify`

## Workflow follow-up

- Archive the change inside the same pull request, before merging.
