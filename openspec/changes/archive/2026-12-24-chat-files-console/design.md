# Design

## Context

See `proposal.md` for the motivation and the decisions. What already exists and shapes the approach:

- A stored message keeps its files in `files` (`MeetChatFile[]`). Each file also has a record
  (`MeetFile`: `kept`, `deleting`, its `messageId` and `channel`) and its content in the storage, with an
  optional preview.
- The meeting's list of shared files (`chatListFiles`, internal) pages the files of one chat with an
  aggregation over the messages that carry files, and a page token that can end inside a message.
- `chatDeleteMessage` (`deleteAsSystem`) is the model for a deletion by the server: read first, one
  conditional update that a repeat does not match, the webhook, and a signal the server sends to the meeting
  in progress.
- Recordings already write a ZIP (`writeRecordingsZip`) with a guard that keeps it from blocking other
  downloads.
- The console's Room Members tab, its routes (`withAuth(apiKeyValidator, accessTokenValidator(...))` and
  `authorizeRoomManagement`) and its list component are the model for the new tab.

No mechanism is new to the codebase, so there was no spike.

## Goals / Non-Goals

**Goals:**

- One deletion path for a file, shared by `chatDeleteFile` and `chatBulkDeleteFiles`, that is safe to
  repeat and safe on several replicas.
- One list query for the meeting's list and the room's list.
- The console reuses the meeting's renderers without loading the meeting with the console.

**Non-Goals:**

- A participant deleting one file of their own message from the meeting.
- Totals, sorting and a filter by sender (proposal, decisions 8 and 9).
- Live updates of the console tab.

## Decisions

### Storing a deleted file

One conditional update of the message: it matches the message that carries the `fileId` with no
`deleteDate` on that entry and no `deleteDate` on the message, and sets the entry's `deleteDate`, `name`
`""`, `mimeType` `""` and `size` `0`. A repeat or a second replica matches nothing, so the webhook and the
signal are sent once. This is the scheme of `react`, `edit` and `delete` in `ChatChangeStoreService`, where
the new method lives (`deleteFileAsSystem`).

The message is found by `roomId` and `files.fileId`, with a new partial index on those two, over the
messages that carry files; the query repeats that filter (`'files.0': { $exists: true }`) so that the index
serves it. Finding it through the file's record was the alternative. It was discarded because a retry after
a failure has to work when the record is already gone.

The field is optional and the chat collection is unreleased, so there is no migration step and no schema
version bump (proposal, decision 14).

### Order of a deletion

1. Read the room (`404`, also when it does not save its chat) and the message by `fileId` (`404`).
2. If the entry is already deleted, answer `200` with the message. Nothing else happens.
3. Mark the file's record `deleting`, whatever its `kept`, so that it stops being served (a new
   `FileRepository` update by `roomId` and `fileId`).
4. Store the deletion. A failure answers `500`: the message still shows the file, which is no longer
   served, and a retry completes it. When the update matches nothing, read the message by `fileId` again:
   `200` with it when the entry is deleted, `404` when no message carries the file any more.
5. Remove the content and the preview without waiting for them (`FileService.removeFiles`; the clean-up
   task finishes what fails), send `chatMessageUpdated` and the signal, and answer `200` with the message.

The record is marked before the deletion is stored, as `chatDeleteMessage` does, so that a file whose
deletion is stored can never still be downloaded. The content is removed after, without waiting, so that a
storage that does not answer does not hold the request.

`fileCleanupGC` needs no change: it asks whether a message lists a file only for a record that is not
`deleting`, and the record of a deleted file is `deleting` or gone.

### Telling the meeting in progress

Two new server signals, `chat.all.systemFileDelete` and `chat.moderators.systemFileDelete`, carry
`{ roomId, messageId, sender, channel, fileId, deleteDate }`. The client marks that one file deleted in the
message it holds, drops it from the open list, closes the viewer when it shows that file, and emits the
embedded `chatMessageUpdated` with the message it now holds. A client that does not hold the message only
updates its list. Because a signal names one file, the order in which two signals of one message arrive
does not matter. Carrying the whole message was discarded for that reason: an older copy that arrives last
would show a deleted file again.

The history serves the deleted files of a message as it serves its edits, so a page loaded after a
reconnection marks them in the messages already shown. A signal that arrives before the history waits for
it, as the other changes do.

Reusing `systemDelete` was discarded: its handler marks the whole message as deleted.

### The list

The existing aggregation gains a window over the whole room (no `meetingId`, one chat or both), the name
match, and a filter that drops entries with `deleteDate`. Both lists return the same item:
`{ file, messageId, meetingId, channel, sendDate, sender }`. The room's list marks former members with the
method the room history uses. The name match reuses the text match helper of the members and users lists.

The both-chats window sorts by `storedDate` across channels. If the existing partial indexes do not serve
it, it gets one on `roomId` and `storedDate` over the messages that carry files.

### The ZIP

The ZIP writer moves out of `RecordingService` into a function both features use (`utils/zip.utils.ts`),
with its guard. A service was discarded: a new dependency would change the constructor of `RecordingService`,
which PRO extends. `RecordingService` is exported to PRO with `ZipEntry`, `ZipEntries` and `zipEntriesOf`: they stay
exported and overridable. The ZIP's entries are the requested files that the API-key path of `fileDownload`
would serve. A name already in the ZIP gets a numbered suffix before its extension.

### Routes and credentials

The four operations are registered in `room.routes.ts` with the middleware chain of the member routes. The
bulk routes (`/chat/files` with `fileIds`, `/chat/files/download`) are registered before
`/chat/files/:fileId`.

`fileDownload` adds the access token validator. A request with an API key, or with an access token that
passes `authorizeRoomManagement`, takes the API-key path. A request with a room member token takes the
participant path, as today. `withRoomPermission('chatRead')` applies only to a room member token; the other
two credentials go through `authorizeRoomManagement`. The console sends no room member token: the library
attaches it only on the `/room/` and `/recording/` pages.

### The console tab

A `room-files-list` component in the `rooms` domain, built like `room-members-list`, with a
`RoomFilesService` over `HttpService`. The room detail page adds the tab and its `tab` query value.

The preview is a dialog loaded with a dynamic import. It reuses the meeting's renderers (image, PDF,
Markdown, text, CSV). The renderers read content through `ChatFilesService` today, which belongs to a
meeting. They will read it through a small injectable source instead. The meeting binds it to
`ChatFilesService`, and the dialog binds one that builds `fileDownload` URLs with the user's access token
and is never encrypted. Video and audio play in a native player in the same dialog.

The alternative was a second set of renderers for the console. It was discarded because it duplicates the
PDF and CSV code.

## Risks / Trade-offs

- [The database fails between stopping the file and storing the deletion] → the file's card stays and says
  "This file is no longer available" until the request is sent again. The spec states it (`500`: the file
  "may no longer be downloaded, and the request can be sent again").
- [A signal is lost] → the participant sees the file until their history reloads; its download already
  answers `404`, so the card says "This file is no longer available".
- [The name filter runs inside the aggregation, without an index] → it scans only the room's messages that
  carry files, which the partial index bounds.
- [The dialog pulls PDF.js into the console] → it is loaded only when a preview opens. The initial bundle
  and the console chunk do not grow, which the budget check of the build confirms.
- [Moving the ZIP writer touches recordings] → the recordings ZIP tests run with this change.

## Several replicas

The deletion is one atomic update in MongoDB, so two replicas that receive it at once send one webhook. The
signal goes through the media server, which reaches a participant whatever replica served them. The file's
content is removed by whichever replica handles the request, and the clean-up task, which runs once per
cluster, finishes what a replica that stops leaves behind. The list and the ZIP only read.
