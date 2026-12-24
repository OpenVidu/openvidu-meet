# Proposal

## Decisions

Questions 1 to 6 are the red stickies of the design canvas "Consola: ficheros compartidos de la room"
(https://claude.ai/artifact/DZ164b3H8vkFVVAxXeXbjf); the rest were asked while writing this proposal.

| #   | Decision                                                                                                                                                                                                                                                                                                  | Taken by                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1   | Deleting from the console or the API removes only the file. The message stays and shows "File deleted" where its card was. The file's entry in `files` keeps its `fileId`, gets a `deleteDate`, and has `name`, `mimeType` and `size` emptied (`""`, `""`, `0`), as a deleted message empties its `text`. | User, 2026-12-24 (canvas sticky 1, round 3) |
| 2   | Deleting a file sets no `editDate`. It is reported with `chatMessageUpdated`, both the webhook and the embedded event, and the meeting in progress sees it at once.                                                                                                                                       | User, 2026-12-24 (canvas sticky 1)          |
| 3   | Listing and deleting are public operations on `/api/v1/rooms/{roomId}/chat/files[/{fileId}]`. They accept the API key, or the access token of a user who manages the room (as Room Members does). Files of the moderators chat are listed too.                                                            | User, 2026-12-24 (canvas stickies 2 and 5)  |
| 4   | `fileDownload` also accepts that access token, so the console can preview and download. What it serves is what the API key reaches.                                                                                                                                                                       | User, 2026-12-24 (canvas stickies 2 and 5)  |
| 5   | Nothing is listed for a room that does not save its chat or that has end-to-end encryption on: the page is empty. The tab shows "This room does not keep its files", and "File sharing is off" when `config.file.enabled` is off and the room has no files (decision 15).                                 | User, 2026-12-24 (canvas stickies 3 and 4)  |
| 6   | Several selected files download as one ZIP, through a new operation modelled on `recordingBulkDownload`.                                                                                                                                                                                                  | User, 2026-12-24 (canvas sticky 6)          |
| 7   | Several selected files are deleted through one bulk operation, with the response of `recordingBulkDelete`.                                                                                                                                                                                                | User, 2026-12-24 (round 2)                  |
| 8   | The list filters by `name` (the search of `roomListMembers`), `type` (`documents`, `images`, `multimedia`) and `channel` (`all`, `moderators`), always newest first. The design drops sorting by column and "Show files of X".                                                                            | User, 2026-12-24 (round 2)                  |
| 9   | The list returns no totals. The tab counts what it has loaded, as Recordings and Room Members do, and the design drops "18 files · 64.2 MB".                                                                                                                                                              | User, 2026-12-24 (round 2)                  |
| 10  | Each list item is `{ file, messageId, meetingId, channel, sendDate, sender }`, with `sender` as in the chat history (`formerMember` included). The internal list of the meeting takes the same shape.                                                                                                     | User, 2026-12-24 (round 2)                  |
| 11  | The operations belong to the chat module. The public list is `chatListFiles` and the internal one is renamed `chatListMeetingFiles`. Deleting is `chatDeleteFile` and `chatBulkDeleteFiles`, and the ZIP is `chatBulkDownloadFiles`. `fileDownload` keeps its name.                                       | User, 2026-12-24 (round 4)                  |
| 12  | `chatDeleteFile` answers `200` with the updated message. A file that is already deleted answers `200` with no second webhook, as `chatDeleteMessage` does.                                                                                                                                                | User, 2026-12-24 (round 4)                  |
| 13  | The bulk delete and the ZIP accept up to 100 `fileIds` and answer `422` to more, and the ZIP is named `files.zip`, as for recordings. The list takes `maxItems` from 1 to 100 (default 10) and `nextPageToken`.                                                                                           | User, 2026-12-24 (round 4)                  |
| 14  | `MeetChatFile` and the stored chat are unreleased (3.11.0), so the new field gets no migration and the renamed internal operation gets no alias.                                                                                                                                                          | User, 2026-12-11, confirmed 2026-12-23      |
| 15  | A room that saves its chat lists the files it keeps also while `config.file.enabled` is off: they can still be downloaded and deleted. "File sharing is off" shows only when there is nothing to list.                                                                                                    | User, 2026-12-24                            |
| 16  | This change stays one change and one pull request, above the limit of 10 spec deltas, as the earlier chat changes.                                                                                                                                                                                        | User, 2026-12-24                            |

## Why

A room that saves its chat keeps every file shared in it until the room is deleted. Today nobody can see
those files outside a meeting, or remove one without deleting the whole message. Room managers need to
review and moderate them from the console, and integrators need the same through the REST API that
already announces the files in its webhooks.

## What Changes

- New public `GET /api/v1/rooms/{roomId}/chat/files` (`chatListFiles`): the files of the room's stored
  messages, from every meeting and both chats, newest first, filtered by `name`, `type` and `channel`.
- New public `DELETE /api/v1/rooms/{roomId}/chat/files/{fileId}` (`chatDeleteFile`) and
  `DELETE /api/v1/rooms/{roomId}/chat/files?fileIds=…` (`chatBulkDeleteFiles`). They delete the file and
  leave its message, whose entry becomes a deleted one.
- New public `GET /api/v1/rooms/{roomId}/chat/files/download?fileIds=…` (`chatBulkDownloadFiles`): a
  `files.zip`.
- These four, and `fileDownload` from now on, accept the API key or the access token of a user who manages
  the room.
- New optional `MeetChatFile.deleteDate`. `chatMessageUpdated` is also sent when a file of a message is
  deleted.
- Meeting: a deleted file shows "File deleted" in its message and leaves the list of shared files.
- Console: a Shared files tab in the room detail page (list, filters, preview, download, delete, empty
  states).
- **BREAKING (internal, unreleased)**: the internal `chatListFiles` becomes `chatListMeetingFiles`, and its
  items take the public shape.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-files`: listing, deleting and downloading a room's files through the REST API, how a deleted file
  shows and how messages carry it, the access token on `fileDownload`, and the console tab.
- `meeting-chat`: `chatMessageUpdated` also reports a deleted file.
- `rooms`: the room detail page gets the Shared files tab.
- `console`: the room detail keeps the Shared files tab in its URL.

## Impact

- **REST API (public)**: grows additively, with four new operations, a new security option on `fileDownload`
  and the optional `deleteDate` in `MeetChatFile`.
- **REST API (internal)**: `chatListFiles` is renamed `chatListMeetingFiles` and its items change shape.
  There is no compatibility promise and it is unreleased.
- **Webhooks**: no new event. `chatMessageUpdated` has one more cause, and its payload can carry a file with
  `deleteDate`.
- **Embedded API**: no new command or event. The `chatMessageUpdated` event has one more cause.
- **Meeting UI**: the "File deleted" card, and the list of shared files drops a deleted file.
- **Console UI**: the Shared files tab of the room detail page.
- **Persisted data**: the stored messages' `files` entries get an optional `deleteDate`. There is no
  migration (unreleased).
- **Deployment configuration**: none.
- **Typings**: `MeetChatFile.deleteDate`, a public `MeetChatFileEntry` (it moves out of `@internal`) and its
  page, and the request options of the list.
- **openvidu.io**:
    - `docs/meet/features/meetings/chat.md` (deleted files; the REST table gets the four operations).
    - A new section on the Shared files tab, in `docs/meet/features/rooms/management.md`.
    - `docs/meet/embedded/reference/webhooks.md` (`chatMessageUpdated` causes).
    - The regenerated `docs/meet/embedded/reference/api.html`.

## Assumptions

- A file of a message that is not stored (a room that does not save its chat, or an encrypted meeting)
  answers `404` to `chatDeleteFile`. `chatBulkDeleteFiles` reports it in `failed`.
- `chatListFiles` and the deletions read the room's current config, as `chatListMessages` and
  `chatDeleteMessage` do.
- `chatDeleteFile` answers `500` when the deletion cannot be stored. The file can no longer be downloaded
  and the request can be sent again, as with `chatDeleteMessage`.
- The bulk operations answer `422` to an empty `fileIds`, as the recordings ones do.
- The ZIP leaves out what the caller cannot get, and answers `400` when nothing is left, as
  `recordingBulkDownload` does. Files with the same name get a numbered suffix inside the ZIP.
- Deleting two files of one message in one bulk request sends two `chatMessageUpdated` webhooks, one per
  file.
- Where a text stands for a message (the list of chats, a reply's quote), a deleted file does not count:
  "slides.pdf and 2 more" counts only the files that are still there, and a message whose files are all
  deleted and that has no text reads "File deleted".
- After a reconnection the meeting reloads its newest messages, as it does for edits and deleted messages
  today. A file deleted meanwhile in a message further back keeps its card until the chat is reloaded, and
  its download says the file is no longer available.
- The meeting's viewer closes when the file it shows is deleted, as it does when its message is deleted,
  and its arrows skip the deleted files of a message.
- The console previews the types the meeting's viewer shows, and plays video and audio, as the canvas shows
  (artboards "Pestaña Shared files" and "Previsualizar un fichero"). Its arrows move between the files the
  tab has loaded and can preview.
- The console's search matches any part of the name, in any letter case.
- A tab whose list cannot be loaded shows a notice, as the Recordings and Room Members tabs do.
- "Edit room" in an empty state is disabled while the room has a meeting in progress, as the edit button of
  the page's header (User, 2026-12-24).
- A ZIP whose files were all deleted meanwhile answers `400`, which the browser saves as `files.zip`, as the
  recordings ZIP does today (User, 2026-12-24).
- In an encrypted room the "does not keep its files" state leaves out the hint about saving the chat, which
  would not make it keep them. "No files shared yet" offers Refresh. A row's download checks first that the
  file is still there.
- The console tab does not update on its own while a meeting shares files: it has a refresh button, as the
  canvas shows.
