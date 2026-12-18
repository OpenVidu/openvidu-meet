# Design

## Context

A stored chat message keeps its `files` with its sender, `sendDate`, `channel` and `meetingId`, and `chatListMessages`
(`ChatHistoryService.listMessages` in the backend) decides which stored messages a participant sees: none when the
meeting does not save or `chat.history` is `none`, the meeting's with `current_meeting` (`findByMeeting`), the room's with
`all_meetings` (`findByRoom`), newest first by `storedDate`, over the indexes `{ roomId, meetingId, channel, storedDate,
_id }` and `{ roomId, channel, storedDate, _id }`. In the browser each chat keeps its messages in a `ChatChannelState`,
and `FileViewerService` holds the message whose files are open, closing when that message is no longer shown. See
proposal.md for the decisions.

## Goals / Non-Goals

**Goals:** one list per chat with the files a participant can see, the ones the panel has not loaded included, filtered
by type, with no new stored field.

**Non-Goals:** search by name and going to the message (round 2); a list for integrators (`chat-file-integration`);
previews in the list; video and audio in the viewer.

## Decisions

### D1. The type groups live in the typings

`MeetChatFileType` (`documents`, `images`, `multimedia`) and the `mimeType`s of each, in `meet-ce/typings/src/chat.ts`
beside the chat constants, so the endpoint and the interface group a file the same way. They are internal: the type is
not exported in a public payload and carries `@internal`. Documents: PDF, Markdown, text, CSV, the three Office
(`docx`, `xlsx`, `pptx`) and three OpenDocument types; images: PNG, JPEG, GIF, WebP; multimedia: every `mimeType` the
backend's type table gives `mp4`, `webm`, `mov`, `mp3`, `m4a`, `ogg` and `wav`. A file of any other `mimeType` matches no
group.

### D2. `GET /internal-api/v1/meetings/{roomId}/chat/files`

On `internalMeetingRouter`, with the middleware of `chatListMessages` (room member token, `withValidRoomId`, `chatRead`)
and a validator of `channel` (`all` by default), `type` (optional, one of D1), `maxItems` (1 to 100, 30 by default) and
`nextPageToken`. The controller checks `chatAccessOf` for the channel, as `listChatMessages` does. `ChatHistoryService.listFiles`
repeats the checks of `listMessages` (in the meeting, through `findRoomOrUnavailable`, so `503` without the media server,
and the saving and history of the meeting's metadata) through one private method both share, and answers
`{ items, pagination }` like it, an empty page where the history shows nothing.

Each item is `MeetChatFileEntry`: the `MeetChatFile`, the `messageId`, the sender's `participantIdentity` and
`participantName`, and the message's `sendDate`, internal in the typings.

`ChatMessageRepository.findFiles(filter, { type, maxItems, nextPageToken })` is one aggregation: `$match` on the window
(`roomId`, `channel`, `meetingId` with `current_meeting`) and `files.0` present (a deletion unsets `files`); `$sort` by
`storedDate` and `_id` descending; `$unwind` of `files` with its index; `$match` on the group's `mimeType`s; then the
page. The token encodes the last item's `storedDate`, `_id` and file index, and a page starts after it with a `$match`
on that triple, so files of one message never split or repeat across pages. A token this API did not issue answers
`400`, as `chatListMessages` does.

### D3. Two partial indexes

`{ roomId: 1, meetingId: 1, channel: 1, storedDate: -1, _id: -1 }` and `{ roomId: 1, channel: 1, storedDate: -1,
_id: -1 }` with `partialFilterExpression: { 'files.0': { $exists: true } }`, declared in the chat message schema. The query
of D2 repeats `files.0: { $exists: true }` and names the index of its window with `hint`, since the planner
otherwise prefers the full index with a filter, and a room with thousands of messages and few files
reads only the latter. `MigrationService` syncs them at startup under its lock, as every index; no schema version
changes and no `MIGRATION_REV` is needed, since no document changes.

### D4. The list in the browser

A `ChatFileListService` (library, `services/chat/`) gives a chat its list as a signal:

- **Saved with history** (`metadataSavesChat` and `chat.history` not `none`, as `ChatService` already knows): pages of D2
  for the chat and the filter, loaded on open and on scroll; on top, the files of messages shown in the chat's
  `ChatChannelState` that are newer than the first page, deduplicated by `fileId`.
- **Elsewhere** (not saved, `none`, encrypted): the files of the messages of the chat's `ChatChannelState`, newest first,
  filtered by D1, with no request. In an encrypted meeting those are the messages that were decrypted.
- Either way a deletion removes the message's files, and a new message adds its files at the top (`The list follows the
chat`). `ChatService` hands every live deletion of a chat to `ChatFileListService` and `FileViewerService` before
  looking the message up in its state, so a file of a message the panel has not loaded leaves the list and closes its
  viewer. Changing the filter reloads from the first page in the saved case.

`ChatFileListComponent` (library, `components/panel/chat-panel/chat-file-list/`) draws the chips, the items (badge with
the extension, name, sender, time or date and time, size, download button with `ChatFilesService.download`) and the
empty states, inside the chat panel instead of the conversation, with its back arrow. The header button shows while the
room has `config.file.enabled` `true`; the list closes when the participant stops reading the chat, as the conversation
does.

### D5. The viewer opened from the list

`FileViewerService` holds a source: `{ kind: 'message', message, index }` as today, or `{ kind: 'file', file, messageId,
channel }`. The second has one file, so `move` does nothing and the arrows and "x of y" are not drawn. It closes when
that `messageId` is deleted in the chat's state, or when the channel is no longer read, instead of requiring the
message to be shown. Closing returns to whatever the panel showed, the list.

## Several replicas

The endpoint reads only MongoDB and LiveKit's metadata, as `chatListMessages`; any replica serves any page, and the
token holds the position, not a cursor of a process. The indexes are synced under the migration lock by one replica.

## Risks / Trade-offs

- [An aggregation with `$unwind` per page] → bounded by the partial indexes to messages with files, and by 10 files a
  message; the page stops at `maxItems`.
- [A message stored after the first page loaded] → it reaches the list through the chat's state, which receives it live.
- [Files of a message still on its way to the database, in a saved chat] → shown from the chat's state, deduplicated by
  `fileId` when a later page also brings them.

## Migration Plan

None: no document changes. The two indexes are created at the first startup of the new version.
