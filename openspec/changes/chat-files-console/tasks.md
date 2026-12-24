# Tasks

## 1. Typings

- [ ] 1.1 In `meet-ce/typings/src/database/chat-message.entity.ts`, add the optional `MeetChatFile.deleteDate` with its TSDoc (a file deleted on its own, at the server's time: `name` and `mimeType` `""`, `size` `0`); verify `./meet.sh build-typings` passes
- [ ] 1.2 In `meet-ce/typings/src/chat.ts`, make `MeetChatFileEntry` public with the shape `{ file, messageId, meetingId, channel, sendDate, sender }` (`sender` a `MeetChatHistoryMessageSender`), make `MeetChatFilesPage` and `MeetChatFileType` public too, and add the list options (`name`, `nameMatchMode`, `nameCaseInsensitive`, `type`, `channel`, `maxItems`, `nextPageToken`) and the bulk delete response (`message`, `deleted`, `failed` with `fileId` and `error`, as `recordingBulkDelete` returns); verify `./meet.sh build-typings` passes
- [ ] 1.3 Add `MeetSignalType` `chat.all.systemFileDelete` and `chat.moderators.systemFileDelete` (payload `{ roomId, messageId, sender, channel, fileId, deleteDate }`) to `frontend-signal.ts`, and state in the TSDoc of the `chatMessageUpdated` event and webhook that a deleted file also sends it; verify `./meet.sh verify` passes the typings step and the embedded API contract test still passes

## 2. Backend: deleting a file

- [ ] 2.1 In `ChatMessageRepository`, add the lookup of a message by `roomId` and `fileId` and the conditional update that marks one file deleted (design: Storing a deleted file), with the partial index on `roomId` and `files.fileId`, `deleteDate` in the Mongoose schema of `files`, and the `FileRepository` update that marks one record `deleting` by `roomId` and `fileId`; cover both in the repository's tests (a repeat matches nothing, a deleted message matches nothing)
- [ ] 2.2 Add `ChatChangeStoreService.deleteFileAsSystem` in the order of the design (read, already deleted, mark the record, store, remove the content, webhook, signal) and `FrontendEventService.sendChatSystemFileDeleteSignal`; unit-test the `404` before touching files, the already deleted file, the deletion stored elsewhere meanwhile and the normal path in `chat-change-store.service.test.ts`
- [ ] 2.3 Register `chatDeleteFile` and `chatBulkDeleteFiles` in `room.routes.ts` with the middleware chain of the member routes, their validators (`fileIds`, 1 to 100 distinct) and controllers, and their OpenAPI (`rooms/rooms.yaml`, `meet-chat-file.yaml` with `deleteDate`, the bulk responses); verify `pnpm --filter @openvidu-meet/backend run lint:api` passes
- [ ] 2.4 Prove the scenarios of `Deleting a file through the REST API`, `Files chatDeleteFile refuses`, `Deleting several files`, `Requests the bulk file operations refuse` for the deletion, `Message deleted after one of its files`, `File deleted on its own` of `How long files are kept` (content and preview gone), the webhook scenarios of `A deleted file reaches the meeting and the integrator` and of `chatMessageUpdated webhook and embedded event`, and `Deleted file in the history` in a new `tests/integration/api/rooms/chat-files.test.ts` (the two-replica one with `chat-save-replica.ts`, and that the replica the participant is not connected to sends the signal), added to the `chat-files` entry of `scripts/dev/test-areas.mjs`

## 3. Backend: listing and downloading

- [ ] 3.1 Extend the files aggregation of `ChatMessageRepository` with the room-wide window, the name match (the text match helper of the member list), the filter of deleted entries and the new item shape; rename the internal operation to `chatListMeetingFiles` (route handler, OpenAPI `meetings/internal/`, `meet-chat-file-entry.yaml`) and update its tests in `files.test.ts`
- [ ] 3.2 Add `chatListFiles` (`GET /api/v1/rooms/{roomId}/chat/files`) with `ChatHistoryService` marking former members, its validator and its OpenAPI; prove the scenarios of `Listing a room's files through the REST API` and `Filters and pages of the room's file list` in `chat-files.test.ts`
- [ ] 3.3 Move the ZIP writer out of `RecordingService` into a shared service both features use (design: The ZIP), and add `chatBulkDownloadFiles` with its OpenAPI; prove the scenarios of `Downloading several files as a ZIP` and the download ones of `Requests the bulk file operations refuse` in `chat-files.test.ts` and verify the recordings ZIP tests still pass
- [ ] 3.4 Accept the access token in `fileDownload` (design: Routes and credentials), OpenAPI included; update the `User access token` test of `files.test.ts` and add the three new scenarios of `Downloading a file`
- [ ] 3.5 Update "Chat files" in `meet-ce/backend/CLAUDE.md` with the four operations, the deletion order and `chatListMeetingFiles`; no verification beyond `./meet.sh verify`

## 4. Frontend: the meeting

- [ ] 4.1 Show "File deleted" for a file with `deleteDate` in the message (`chat-file`, `chat-file-card`), leave it out where a text stands for the message and out of the viewer's files, with the translation in every language file; add unit tests for the three scenarios added to `How files show in a message` and `Message with a deleted file`
- [ ] 4.2 Apply the `systemFileDelete` signals in `ChatService` and `meeting-events.service.ts`: mark the file deleted in the message it holds, also when its signal arrives before the history and when a page loaded after a reconnection carries it for a message already shown (`chat-channel-state.ts`), without emitting the event in that last case, drop the file from `chat-file-list.service.ts`, close the viewer on it and emit the embedded `chatMessageUpdated`; unit-test each in their specs
- [ ] 4.3 Move `chat-file-list.service.ts` and `chat-file-list.component.ts` to `chatListMeetingFiles` and the new item shape; verify `./meet.sh test-unit-frontend` passes
- [ ] 4.4 Add e2e tests to `e2e/chat-files.test.ts` (a file deleted through the REST API shows "File deleted", leaves the open list, closes the viewer, a participant who joins later finds it deleted, a participant who reconnects finds it deleted, and a file deleted in the moderators chat reaches the moderators and no speaker's host) and to the webcomponent `events.test.ts` (the host receives `chatMessageUpdated`), and run them narrowed with `-g` on a stack

## 5. Frontend: the console tab

- [ ] 5.1 Add `RoomFilesService` (list, delete, bulk delete, ZIP, download URL) in the `rooms` domain over `HttpService`, with its spec
- [ ] 5.2 Add the `room-files-list` component (rows, search, type and chat filters, Load more, refresh, selection bar, row menu with Copy file ID, the three empty states) and the Shared files tab in `room-detail`, with its `tab` query value, its icons in `rooms-material-symbols.ts` and its translations in every language file; verify `./meet.sh lint-frontend` passes
- [ ] 5.3 Make the meeting's renderers read content through an injectable source bound to `ChatFilesService` in the meeting, and add the preview dialog (dynamic import, the renderers, video and audio, arrows between the previewable loaded files, Download and Delete); verify the build keeps the initial bundle within its budget and `./meet.sh test-unit-frontend` passes
- [ ] 5.4 Add the delete confirmation (one file, a selection, from the preview), the ZIP download of a selection and the 100-file limit, with the notice of what could not be deleted
- [ ] 5.5 Add `e2e/console/room-files.test.ts` with the scenarios of the six console requirements and the new scenarios of `Console room detail page` and `Room detail keeps its tab in the URL`, add it and the path `${DOMAINS}rooms/**/*files*` to the `chat-files` entry of `scripts/dev/test-areas.mjs`, and run it on a stack

## 6. Release surfaces

- [ ] 6.1 Add the Shared files tab and the four REST operations to the 3.11.0 chat files entry of `CHANGELOG.md` (a feature of the unreleased version: no line of its own)
- [ ] 6.2 Update `docs/meet/features/meetings/chat.md` on openvidu.io `next` (a deleted file, the four operations in the REST table)
- [ ] 6.3 Add the Shared files tab to `docs/meet/features/rooms/management.md`
- [ ] 6.4 Update `docs/meet/embedded/reference/webhooks.md` (what sends `chatMessageUpdated`, a file with `deleteDate`)
- [ ] 6.5 Regenerate the REST reference with `./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html` and the embedded reference with `./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`
- [ ] 6.6 Update the canvas "Consola: ficheros compartidos de la room" to the decisions (no column sorting, no totals, no "Show files of") and the Purpose of `openspec/specs/chat-files/spec.md` with the new surfaces

## Workflow follow-up

- Archive the change inside the same pull request, before merging.
