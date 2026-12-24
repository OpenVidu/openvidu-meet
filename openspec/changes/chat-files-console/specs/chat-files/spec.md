# Spec Delta

## ADDED Requirements

### Requirement: Listing a room's files through the REST API

`chatListFiles` (`GET /api/v1/rooms/{roomId}/chat/files`) SHALL return, to the callers allowed to manage the room (`rooms`), the files of the room's stored messages that are not deleted, of every meeting and both chats, newest message first, whatever `chat.history` says, each with the `messageId`, `meetingId`, `channel`, `sendDate` and `sender` of its message (see the OpenAPI). The page SHALL be empty for a room that does not save its chat.

#### Scenario: Files of two meetings

- **GIVEN** a room that saves its chat with `chat.history` `current_meeting`, whose first meeting shared `old.pdf` and whose second shared `plan.pdf`
- **WHEN** an integrator calls `chatListFiles` with the API key
- **THEN** the server answers `200` with `plan.pdf` first and `old.pdf` after it, each with its `meetingId`

#### Scenario: Both chats

- **GIVEN** a room that saves its chat where `plan.pdf` was sent to the chat with everyone and `notes.md` to the moderators chat
- **WHEN** an integrator calls `chatListFiles` with the API key
- **THEN** the page holds both, `plan.pdf` with `channel` `all` and `notes.md` with `channel` `moderators`

#### Scenario: Several files in one message

- **GIVEN** a stored message of `alice` with `slides.pdf` and then `panel.png`
- **WHEN** an integrator calls `chatListFiles`
- **THEN** the page holds two items with the same `messageId`, `slides.pdf` before `panel.png`, and `sender.participantIdentity` `alice`

#### Scenario: Deleted message

- **GIVEN** a stored message with `plan.pdf` that its sender deleted
- **WHEN** an integrator calls `chatListFiles`
- **THEN** the page does not hold `plan.pdf`

#### Scenario: Deleted file

- **GIVEN** a stored message with `plan.pdf` and `notes.md`, whose `plan.pdf` was deleted with `chatDeleteFile`
- **WHEN** an integrator calls `chatListFiles`
- **THEN** the page holds `notes.md` and not `plan.pdf`

#### Scenario: Sender who is no longer a member

- **GIVEN** a stored message with `figures.xlsx` of a member who was removed from the room
- **WHEN** an integrator calls `chatListFiles`
- **THEN** its item carries `sender.formerMember` `true`

#### Scenario: Room that does not save its chat

- **GIVEN** a room with `config.chat.persist` `false` whose meeting in progress shared `plan.pdf`
- **WHEN** an integrator calls `chatListFiles`
- **THEN** the server answers `200` with no items

#### Scenario: Room with end-to-end encryption

- **GIVEN** a room with `config.e2ee.enabled` `true` whose meeting in progress shared a file
- **WHEN** an integrator calls `chatListFiles`
- **THEN** the server answers `200` with no items

#### Scenario: Owner of the room

- **GIVEN** a user with the `room_manager` role who owns a room that saves its chat, where `plan.pdf` was shared
- **WHEN** their access token calls `chatListFiles`
- **THEN** the server answers `200` with `plan.pdf`

#### Scenario: User who does not manage the room

- **GIVEN** a user with the `room_manager` role who is a member of a room and does not own it
- **WHEN** their access token calls `chatListFiles` for that room
- **THEN** the server answers `403`

#### Scenario: Room member token

- **WHEN** a participant's room member token calls `chatListFiles`
- **THEN** the server answers `401`

#### Scenario: Unknown room

- **WHEN** an integrator calls `chatListFiles` for a room that does not exist
- **THEN** the server answers `404`

### Requirement: Filters and pages of the room's file list

`chatListFiles` SHALL keep only the files whose name matches `name` (with `nameMatchMode` and `nameCaseInsensitive`, as in `roomListMembers`), of the `type` given (`documents`, `images` or `multimedia`, as in `Filters of the list`) and of the `channel` given (`all` or `moderators`). It SHALL return up to `maxItems` files, 1 to 100 and 10 by default, with a `nextPageToken` while more follow, and answer `422` to any other value and `400` to a `nextPageToken` it did not issue.

#### Scenario: Search by part of the name

- **GIVEN** a room whose stored files are `Hoja-de-ruta.pdf`, `boceto.png` and `ruta-norte.md`
- **WHEN** an integrator calls `chatListFiles` with `name=ruta`, `nameMatchMode=partial` and `nameCaseInsensitive=true`
- **THEN** the page holds `Hoja-de-ruta.pdf` and `ruta-norte.md`

#### Scenario: Only images

- **GIVEN** a room whose stored files are `contrato.docx`, `boceto.png`, `demo.mp4` and `entrevistas.zip`
- **WHEN** an integrator calls `chatListFiles` with `type=images`
- **THEN** the page holds only `boceto.png`

#### Scenario: Only the moderators chat

- **GIVEN** a room where `plan.pdf` was sent to the chat with everyone and `notes.md` to the moderators chat
- **WHEN** an integrator calls `chatListFiles` with `channel=moderators`
- **THEN** the page holds only `notes.md`

#### Scenario: Pages

- **GIVEN** a room with 25 stored files
- **WHEN** an integrator calls `chatListFiles` and then calls it again with each `nextPageToken` it receives
- **THEN** it receives 10, 10 and 5 files, each file once, and the last page has no `nextPageToken`

#### Scenario: A message split between two pages

- **GIVEN** a room whose newest stored message carries 3 files
- **WHEN** an integrator calls `chatListFiles` with `maxItems=2` and then with the `nextPageToken` it receives
- **THEN** the first page holds the first two files of that message and the second starts with its third

#### Scenario: Type that does not exist

- **WHEN** an integrator calls `chatListFiles` with `type=archives`
- **THEN** the server answers `422`

#### Scenario: Too many items

- **WHEN** an integrator calls `chatListFiles` with `maxItems=101`
- **THEN** the server answers `422`

#### Scenario: Invalid page token

- **WHEN** an integrator calls `chatListFiles` with a `nextPageToken` the server did not issue
- **THEN** the server answers `400`

### Requirement: Deleting a file through the REST API

`chatDeleteFile` (`DELETE /api/v1/rooms/{roomId}/chat/files/{fileId}`) SHALL, for the callers allowed to manage the room (`rooms`), delete a file of a stored message, with a meeting running or not, and answer `200` with its message (see the OpenAPI). The message SHALL keep its text, its other files and its place, and get no `editDate`. From then on `fileDownload` SHALL answer `404` for that file. A file already deleted SHALL answer `200` and change nothing.

#### Scenario: File deleted after the meeting

- **GIVEN** a room that saves its chat whose ended meeting stored a message `for today` with `plan.pdf` and `notes.md`
- **WHEN** an integrator calls `chatDeleteFile` with the `fileId` of `plan.pdf` and the API key
- **THEN** the server answers `200` with the message, whose `text` is `for today` and whose `files` hold the entry of `plan.pdf` with a `deleteDate` and `notes.md` as it was
- **AND** `fileDownload` answers `404` for `plan.pdf` and `200` for `notes.md`

#### Scenario: Only file of a message without text

- **GIVEN** a stored message with `plan.pdf` and no text
- **WHEN** an integrator calls `chatDeleteFile` for it
- **THEN** the message stays in the history, not deleted, with `text` `""` and the entry of `plan.pdf` with its `deleteDate`

#### Scenario: Deleted by the owner of the room

- **GIVEN** a user with the `room_manager` role who owns a room with a stored `plan.pdf`
- **WHEN** their access token calls `chatDeleteFile` for it
- **THEN** the server answers `200` and `fileDownload` answers `404` for `plan.pdf`

#### Scenario: File already deleted

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a file deleted with `chatDeleteFile`
- **WHEN** an integrator calls `chatDeleteFile` for it again
- **THEN** the server answers `200` with the message as it is, and no second webhook is delivered

#### Scenario: Storage unavailable

- **GIVEN** a deployment whose storage does not answer
- **WHEN** an integrator calls `chatDeleteFile` for a stored `plan.pdf`
- **THEN** the server answers `200`, `fileDownload` answers `404` for it, and its content is deleted once the storage is back

#### Scenario: Two deletions at once

- **GIVEN** two Meet replicas and a registered webhook subscribed to `chatMessageUpdated`
- **WHEN** each replica receives `chatDeleteFile` for the same file at the same time
- **THEN** both answer `200` and exactly one webhook is delivered

### Requirement: Files chatDeleteFile refuses

`chatDeleteFile` SHALL answer `404` when the room does not exist or does not save its chat, and when no stored message of the room carries that `fileId`; `403` to a user who may not manage the room; `401` to any other credential; and `500` when the deletion cannot be stored: the message still shows the file, which may no longer be downloaded, and the request can be sent again.

#### Scenario: Unknown file

- **WHEN** an integrator calls `chatDeleteFile` with a `fileId` no message of the room carries
- **THEN** the server answers `404`

#### Scenario: File of another room

- **GIVEN** a stored `plan.pdf` of room A
- **WHEN** an integrator calls `chatDeleteFile` with its `fileId` on room B
- **THEN** the server answers `404` and `fileDownload` still serves `plan.pdf` from room A

#### Scenario: File not sent yet

- **GIVEN** a file a participant uploaded and has not sent
- **WHEN** an integrator calls `chatDeleteFile` with its `fileId`
- **THEN** the server answers `404`

#### Scenario: Room that does not save its chat

- **GIVEN** a room with `config.chat.persist` `false` whose meeting in progress shared `plan.pdf`
- **WHEN** an integrator calls `chatDeleteFile` for it
- **THEN** the server answers `404` and the participants still download `plan.pdf`

#### Scenario: User who does not manage the room

- **GIVEN** a user with the `room_manager` role who is a member of a room and does not own it
- **WHEN** their access token calls `chatDeleteFile` for a file of that room
- **THEN** the server answers `403` and the file can still be downloaded

#### Scenario: Room member token

- **WHEN** the room member token of a participant holding `chatAdmin` calls `chatDeleteFile`
- **THEN** the server answers `401`

#### Scenario: Deletion that cannot be stored

- **GIVEN** a stored message with `plan.pdf` and a database that fails when the deletion is written
- **WHEN** an integrator calls `chatDeleteFile` for `plan.pdf`, and calls it again once the database is back
- **THEN** the first call answers `500` and the history still lists `plan.pdf` in its message
- **AND** the second answers `200` with the entry of `plan.pdf` carrying its `deleteDate`

### Requirement: A deleted file reaches the meeting and the integrator

Each file deleted through the REST API SHALL send the `chatMessageUpdated` webhook once, with the message as stored (`meeting-chat`), and SHALL reach at once the participants of a meeting in progress who read its chat: their chat SHALL show "File deleted" in its place, the file SHALL leave their list of shared files, and their embedded hosts SHALL receive `chatMessageUpdated`. A participant who joins later SHALL find it deleted.

#### Scenario: Webhook

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a stored message with `plan.pdf`
- **WHEN** an integrator calls `chatDeleteFile` for `plan.pdf`
- **THEN** one `chatMessageUpdated` webhook is delivered whose `data` is the message, with the entry of `plan.pdf` carrying its `deleteDate` and no `editDate`

#### Scenario: Meeting in progress

- **GIVEN** a meeting of a room that saves its chat where `alice` sent `plan.pdf`, shown in `bob`'s chat
- **WHEN** an integrator calls `chatDeleteFile` for `plan.pdf`
- **THEN** `bob` sees "File deleted" in that message without reloading, and its download button is gone

#### Scenario: Participant connected through another replica

- **GIVEN** two Meet replicas and a meeting where `bob`'s chat shows `plan.pdf`
- **WHEN** `chatDeleteFile` for `plan.pdf` is handled by the replica `bob` is not connected to
- **THEN** `bob` sees "File deleted" in that message

#### Scenario: Moderators chat

- **GIVEN** a meeting where `notes.md` was sent to the moderators chat
- **WHEN** an integrator calls `chatDeleteFile` for `notes.md`
- **THEN** the moderators see "File deleted" in that message, and the hosts of embedded speakers receive no `chatMessageUpdated`

#### Scenario: Embedded host

- **GIVEN** an embedded participant holding `chatRead` whose chat shows a message with `plan.pdf`
- **WHEN** an integrator calls `chatDeleteFile` for `plan.pdf`
- **THEN** the host receives `chatMessageUpdated` whose payload is the message, with the entry of `plan.pdf` carrying its `deleteDate`

#### Scenario: Participant who joins later

- **GIVEN** a room that saves its chat with `chat.history` `current_meeting`, where `plan.pdf` was deleted with `chatDeleteFile` during the meeting
- **WHEN** `carol` joins and opens the chat
- **THEN** its message shows "File deleted", and the list of shared files does not hold `plan.pdf`

#### Scenario: Connection lost for a while

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `carol` sees `plan.pdf`
- **WHEN** her connection drops, an integrator deletes `plan.pdf` with `chatDeleteFile` meanwhile, and her connection comes back
- **THEN** her chat shows "File deleted" in its place, with no notice

### Requirement: Deleting several files

`chatBulkDeleteFiles` (`DELETE /api/v1/rooms/{roomId}/chat/files?fileIds=…`) SHALL delete each of its `fileIds` as `chatDeleteFile` does, SHALL answer `200` when every one is deleted, and SHALL otherwise answer `400` listing the deleted ids and each failed id with its reason, keeping the deletions it made (see the OpenAPI).

#### Scenario: All deleted

- **GIVEN** a room with the stored files `plan.pdf`, `panel.png` and `notes.md`
- **WHEN** an integrator calls `chatBulkDeleteFiles` with their three `fileIds`
- **THEN** the server answers `200` with the three in `deleted` and `failed` empty, and `fileDownload` answers `404` for each

#### Scenario: Partial result

- **WHEN** an integrator calls `chatBulkDeleteFiles` with the `fileId` of a stored `plan.pdf` and one no message of the room carries
- **THEN** the server answers `400` with `plan.pdf`'s in `deleted` and the other in `failed`
- **AND** `plan.pdf` is deleted

#### Scenario: Two files of one message

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a stored message with `slides.pdf` and `panel.png`
- **WHEN** an integrator calls `chatBulkDeleteFiles` with both `fileIds`
- **THEN** the message keeps both entries, each with its `deleteDate`, and two webhooks are delivered

#### Scenario: Repeated ids

- **WHEN** an integrator calls `chatBulkDeleteFiles` with the same `fileId` of a stored file twice
- **THEN** the server answers `200` with that `fileId` once in `deleted`

### Requirement: Downloading several files as a ZIP

`chatBulkDownloadFiles` (`GET /api/v1/rooms/{roomId}/chat/files/download?fileIds=…`) SHALL answer the callers allowed to manage the room (`rooms`) with a `files.zip` attachment holding, each under its name and no two under the same one, the requested files that `fileDownload` would serve them. It SHALL answer `400` when the caller can get none of them (unknown, deleted, not sent or of an encrypted meeting in progress), and SHALL leave out a file whose content the storage fails to give, as `recordingBulkDownload` does.

#### Scenario: Three files

- **GIVEN** a room with the stored files `plan.pdf`, `panel.png` and `notes.md`
- **WHEN** an integrator calls `chatBulkDownloadFiles` with their three `fileIds`
- **THEN** the server answers `200` with `files.zip`, which holds the three with the content their senders uploaded

#### Scenario: A deleted file among them

- **GIVEN** a stored `plan.pdf` and a `notes.md` deleted with `chatDeleteFile`
- **WHEN** an integrator calls `chatBulkDownloadFiles` with both `fileIds`
- **THEN** the ZIP holds only `plan.pdf`

#### Scenario: Two files with the same name

- **GIVEN** two stored files both named `plan.pdf`, with different content
- **WHEN** an integrator calls `chatBulkDownloadFiles` with both `fileIds`
- **THEN** the ZIP holds both, under two different names

#### Scenario: Nothing to download

- **WHEN** an integrator calls `chatBulkDownloadFiles` with `fileIds` no message of the room carries
- **THEN** the server answers `400`

### Requirement: Requests the bulk file operations refuse

`chatBulkDeleteFiles` and `chatBulkDownloadFiles` SHALL accept up to 100 distinct `fileIds`, and SHALL answer `422` to more or to none, `404` for a room that does not exist, `403` to a user who may not manage the room and `401` to any other credential, deleting nothing and building no ZIP.

#### Scenario: Too many ids to delete

- **WHEN** an integrator calls `chatBulkDeleteFiles` with 101 distinct `fileIds`
- **THEN** the server answers `422` and deletes nothing

#### Scenario: Too many ids to download

- **WHEN** an integrator calls `chatBulkDownloadFiles` with 101 distinct `fileIds`
- **THEN** the server answers `422` and builds no ZIP

#### Scenario: No ids

- **WHEN** an integrator calls `chatBulkDeleteFiles` without `fileIds`
- **THEN** the server answers `422`

#### Scenario: User who does not manage the room

- **GIVEN** a user with the `room_manager` role who is a member of a room and does not own it
- **WHEN** their access token calls `chatBulkDeleteFiles` and `chatBulkDownloadFiles` for files of that room
- **THEN** the server answers `403` to both, and the files can still be downloaded

#### Scenario: Room member token

- **WHEN** a participant's room member token calls `chatBulkDeleteFiles` and `chatBulkDownloadFiles`
- **THEN** the server answers `401` to both

#### Scenario: Unknown room

- **WHEN** an integrator calls `chatBulkDownloadFiles` for a room that does not exist
- **THEN** the server answers `404`

### Requirement: Shared files tab of the console

For a room the user can manage (an admin or its owner), the console room detail page SHALL show a Shared files tab listing the room's files (`chatListFiles`), newest first: each row with the file's type, name, sender, chat (Everyone or Moderators), the date and time of its message and its size. It SHALL load more rows on request, offer a refresh, and show in its label how many files it has loaded. A sender who is no longer a member SHALL be labelled "Former member".

#### Scenario: Opening the tab

- **GIVEN** an administrator and a room where `Marcos` sent `hoja-de-ruta.pdf` of 2.4 MB to the chat with everyone and then `Lucía` sent `presupuesto.xlsx` to the moderators chat
- **WHEN** the administrator opens the Shared files tab of the room
- **THEN** `presupuesto.xlsx` is listed first, with "Lucía" and "Moderators", and `hoja-de-ruta.pdf` after it, with "Marcos", "Everyone" and "2.4 MB"

#### Scenario: Files of earlier meetings

- **GIVEN** a room with `chat.history` `current_meeting` whose meeting of last week shared `old.pdf`
- **WHEN** its owner opens the Shared files tab
- **THEN** it lists `old.pdf` with the date of its message

#### Scenario: Load more

- **GIVEN** a room with 25 stored files
- **WHEN** a room manager opens the tab and uses Load more until it is gone
- **THEN** the tab lists the 25 files and its label shows 25

#### Scenario: Former member

- **GIVEN** a stored file of a member who was removed from the room
- **WHEN** a room manager opens the tab
- **THEN** its row shows "Former member"

#### Scenario: File shared while the tab is open

- **GIVEN** a room manager with the tab open
- **WHEN** a participant of the meeting in progress sends `panel.png` and the room manager uses the refresh button
- **THEN** `panel.png` is listed first

### Requirement: Filters of the Shared files tab

The Shared files tab SHALL offer a search by name, matching any part of it in any letter case, a filter by type with All, the default, Documents, Images and Multimedia, and a filter by chat with All chats, the default, Everyone and Moderators. The filters SHALL combine, and a search or filter that finds nothing SHALL say so and offer to clear it.

#### Scenario: Search

- **GIVEN** a tab listing `Hoja-de-ruta.pdf`, `boceto.png` and `ruta-norte.md`
- **WHEN** the room manager searches `ruta`
- **THEN** the tab lists `Hoja-de-ruta.pdf` and `ruta-norte.md`

#### Scenario: Images of the moderators chat

- **GIVEN** a room with `boceto.png` in the chat with everyone and `captura.png` and `notas.md` in the moderators chat
- **WHEN** the room manager selects Images and Moderators
- **THEN** the tab lists only `captura.png`

#### Scenario: Nothing found

- **WHEN** the room manager searches a name no file has
- **THEN** the tab says no files match and offers to clear the search

### Requirement: Empty states of the Shared files tab

A Shared files tab with no files and no search or filter SHALL say why: "This room does not keep its files" when the room does not save its chat, with a way to edit the room; otherwise "File sharing is off" when `config.file.enabled` is `false`, with a way to edit the room; otherwise that no files have been shared yet.

#### Scenario: Nothing shared yet

- **GIVEN** a room that saves its chat with `config.file.enabled` `true` where nobody shared a file
- **WHEN** a room manager opens the Shared files tab
- **THEN** it says "No files shared yet"

#### Scenario: Room that does not save its chat

- **GIVEN** a room with `config.chat.persist` `false` whose meeting in progress shared `plan.pdf`
- **WHEN** a room manager opens the Shared files tab
- **THEN** it says "This room does not keep its files", lists nothing and offers Edit room

#### Scenario: Room with end-to-end encryption

- **GIVEN** a room with `config.e2ee.enabled` `true`
- **WHEN** a room manager opens the Shared files tab
- **THEN** it says "This room does not keep its files"

#### Scenario: File sharing off

- **GIVEN** a room that saves its chat with `config.file.enabled` `false` and no stored files
- **WHEN** a room manager opens the Shared files tab
- **THEN** it says "File sharing is off" and offers Edit room

#### Scenario: File sharing turned off after files were shared

- **GIVEN** a room that saves its chat where `plan.pdf` was shared and `config.file.enabled` was then set to `false`
- **WHEN** a room manager opens the Shared files tab
- **THEN** it lists `plan.pdf`

### Requirement: Previewing from the Shared files tab

Each row of a type the meeting's viewer shows, and each video or audio, SHALL offer a preview over the page: it SHALL show the file with its name, sender, chat, date and size, offer Download and Delete, move between the listed files it can show, and close with its button or Escape.

#### Scenario: Preview of a PDF

- **WHEN** a room manager uses the preview button of `hoja-de-ruta.pdf`
- **THEN** a preview over the room detail shows its first page, with its name, sender, chat, date and size

#### Scenario: File with no preview

- **WHEN** a room manager looks at the row of `contrato.docx`
- **THEN** it offers the download and no preview

#### Scenario: Video

- **WHEN** a room manager uses the preview button of `demo.mp4`
- **THEN** the preview plays `demo.mp4`

#### Scenario: Next file

- **GIVEN** a tab listing `hoja-de-ruta.pdf`, then `contrato.docx`, then `boceto.png`
- **WHEN** a room manager with the preview of `hoja-de-ruta.pdf` open uses its next arrow
- **THEN** the preview shows `boceto.png`

#### Scenario: File no longer there

- **GIVEN** a tab that still lists `plan.pdf`, deleted meanwhile by an integrator
- **WHEN** the room manager uses its preview button
- **THEN** the preview says "This file is no longer available"

### Requirement: Downloading from the Shared files tab

Each row SHALL offer to download its file, and a selection of rows to download them as one ZIP (`chatBulkDownloadFiles`), disabled with an explanation above 100 files. A row's menu SHALL offer to copy its `fileId`.

#### Scenario: Download of one file

- **WHEN** a room manager uses the download button of `contrato.docx`
- **THEN** their browser saves `contrato.docx` with the content its sender uploaded

#### Scenario: ZIP of the selected files

- **WHEN** a room manager selects `hoja-de-ruta.pdf`, `boceto.png` and `presupuesto.xlsx` and uses Download
- **THEN** their browser saves `files.zip` with the three files

#### Scenario: More than 100 selected

- **GIVEN** a room manager who selected 101 files
- **WHEN** they look at the actions of the selection
- **THEN** Download and Delete are disabled with an explanation of the 100-file limit

### Requirement: Deleting from the Shared files tab

A row's menu and the preview SHALL offer to delete the file, and a selection of up to 100 rows to delete them all (`chatBulkDeleteFiles`), after a confirmation that names the files and says that their messages stay in the chat showing "File deleted", that a meeting in progress sees it at once and that it cannot be undone. Deleted files SHALL leave the list, and the console SHALL say how many could not be deleted.

#### Scenario: One file

- **GIVEN** a room manager on the Shared files tab of a room with `plan.pdf`
- **WHEN** they choose Delete file in the menu of `plan.pdf` and confirm
- **THEN** `plan.pdf` leaves the list, and a participant of the meeting in progress sees "File deleted" in its message

#### Scenario: Confirmation cancelled

- **WHEN** a room manager chooses Delete file for `plan.pdf` and cancels the confirmation
- **THEN** `plan.pdf` stays listed and can still be downloaded

#### Scenario: Three selected files

- **WHEN** a room manager selects `hoja-de-ruta.pdf`, `boceto.png` and `presupuesto.xlsx`, uses Delete and confirms "Delete 3 files"
- **THEN** the three leave the list and the selection is cleared

#### Scenario: Deleted from the preview

- **GIVEN** a room manager with the preview of `plan.pdf` open
- **WHEN** they use its Delete and confirm
- **THEN** the preview closes and `plan.pdf` leaves the list

#### Scenario: One of several cannot be deleted

- **GIVEN** a selection of `plan.pdf` and `notes.md`, where `notes.md` was deleted meanwhile with its message
- **WHEN** the room manager deletes the selection and confirms
- **THEN** `plan.pdf` leaves the list and a notice says one file could not be deleted

## MODIFIED Requirements

### Requirement: How files show in a message

Each file of a message SHALL show by its type: an image with a preview SHALL show its preview, a PDF with a preview its preview over a footer with the PDF icon, its name and its size, a video or an audio its player, and any other file a card with its name, its type and its size and a button to download it. The card of a file the viewer can show SHALL also have Open. Where the text of a message stands for it (the list of chats, the quote of a reply, "Replying to"), a message without text SHALL show the name of its first file and how many more it has, as "slides.pdf and 2 more". Editing a message SHALL change its text alone, and a message with only files can be given one; an edit SHALL NOT leave it blank (`meeting-chat`). A file deleted on its own (`Deleting a file through the REST API`) SHALL show "File deleted" where it was, without its name, and with nothing to open or download, and SHALL NOT count where a text stands for the message.

#### Scenario: Card of a document

- **WHEN** a participant opens a chat that shows a message with `contract.docx` of 312 KB
- **THEN** its card shows `contract.docx`, "Word", "312 KB" and the download button, and no Open

#### Scenario: Image with its preview

- **WHEN** a participant opens a chat that shows a message with `panel.png` and its preview
- **THEN** the message shows the preview of `panel.png` instead of its card

#### Scenario: PDF with its preview

- **WHEN** a participant opens a chat that shows a message with `plan.pdf` of 2.4 MB and its preview
- **THEN** the message shows the preview of the first page of `plan.pdf` over a footer with the PDF icon, `plan.pdf` and 2.4 MB

#### Scenario: PDF shared before previews existed

- **GIVEN** a message with `plan.pdf`, which has no preview
- **WHEN** a participant opens the chat
- **THEN** `plan.pdf` shows as a card with Open and the download button

#### Scenario: Reply to a message with only files

- **GIVEN** a message of `alice` with `slides.pdf`, `panel.png` and `notes.md` and no text
- **WHEN** `bob` replies to it
- **THEN** the quote above his reply shows `alice` and "slides.pdf and 2 more"

#### Scenario: Text added to a message with only files

- **GIVEN** `alice`, holding `chatRead` and `chatWrite`, who sent `slides.pdf` without text
- **WHEN** she edits the message and saves `final version`
- **THEN** everyone sees `final version` and `slides.pdf` in it, marked "edited"

#### Scenario: File deleted on its own

- **GIVEN** a message `for today` with `plan.pdf` and `notes.md`, whose `plan.pdf` was deleted with `chatDeleteFile`
- **WHEN** a participant opens the chat
- **THEN** the message shows `for today`, "File deleted" where the card of `plan.pdf` was and the card of `notes.md`, without "edited"

#### Scenario: Only file of a message deleted

- **GIVEN** a message of `alice` with `plan.pdf` and no text, whose `plan.pdf` was deleted with `chatDeleteFile`
- **WHEN** `bob` opens the chat and replies to it
- **THEN** the message shows "File deleted", and the quote above his reply shows `alice` and "File deleted"

#### Scenario: Deleted file among several

- **GIVEN** a message of `alice` with `slides.pdf`, `panel.png` and `notes.md` and no text, whose `slides.pdf` was deleted with `chatDeleteFile`
- **WHEN** `bob` replies to it
- **THEN** the quote above his reply shows `alice` and "panel.png and 1 more"

### Requirement: Downloading a file

`fileDownload` (`GET /api/v1/rooms/{roomId}/chat/files/{fileId}`) SHALL serve a sent file under its name (`200`, or `206` for a `Range` and `416` for one outside it) to a room member token with `chatRead` of a participant in the meeting who reads the chat it was sent to, and to the API key in its `X-API-KEY` header, or the access token of a user allowed to manage the room (`rooms`), for any file of the room, of any meeting and either chat, whatever `chat.history` says, except one of an encrypted meeting while it runs (`403`); once that meeting ends its files are deleted (`404`). Any other credential SHALL get `401`, and a participant who may not read it, or a user who may not manage the room, `403`. A file of an encrypted meeting SHALL be served as Meet stores it, encrypted, under its `fileId` as name and with type `application/octet-stream`; the download button SHALL save it decrypted, under the name the message carries. A file that does not exist, was deleted or is not sent yet, and for a participant one of an earlier meeting their history does not show, SHALL get `404`, and any `503` while the storage or the media server is unavailable.

#### Scenario: Participant downloads a file

- **GIVEN** a participant holding `chatRead` whose chat shows `plan.pdf`
- **WHEN** they use its download button
- **THEN** their browser saves `plan.pdf` with the content its sender uploaded

#### Scenario: Part of a file

- **WHEN** a participant's client calls `fileDownload` with `Range: bytes=0-999`
- **THEN** the server answers `206` with the first 1000 bytes

#### Scenario: Speaker asks for a file of the moderators chat

- **GIVEN** a file sent to the moderators chat
- **WHEN** a speaker holding `chatRead` calls `fileDownload` with its `fileId`
- **THEN** the server answers `403`

#### Scenario: Moderator demoted

- **GIVEN** a moderator who was demoted to speaker during the meeting
- **WHEN** their client calls `fileDownload`, with its renewed token, for a file of the moderators chat
- **THEN** the server answers `403`

#### Scenario: Participant who left

- **GIVEN** a participant who left the meeting with a token that has not expired
- **WHEN** they call `fileDownload`
- **THEN** the server answers `403`

#### Scenario: File of an earlier meeting

- **GIVEN** a room that saves its chat with `chat.history` `current_meeting` and a file sent in its previous meeting
- **WHEN** a participant of the current meeting calls `fileDownload` with its `fileId`
- **THEN** the server answers `404`

#### Scenario: File of an earlier meeting in the history

- **GIVEN** a room that saves its chat with `chat.history` `all_meetings` and a file sent in its previous meeting
- **WHEN** a participant of the current meeting calls `fileDownload` with its `fileId`
- **THEN** the server answers `200`

#### Scenario: Range outside the file

- **WHEN** a participant's client calls `fileDownload` for a file of 1000 bytes with `Range: bytes=5000-`
- **THEN** the server answers `416`

#### Scenario: Storage unavailable when downloading

- **GIVEN** a deployment whose storage does not answer
- **WHEN** a participant calls `fileDownload` for a sent file
- **THEN** the server answers `503`

#### Scenario: API key

- **GIVEN** a webhook `chatMessageReceived` whose `data.files` holds `plan.pdf`
- **WHEN** the integrator's backend calls `fileDownload` with its `fileId` and the API key
- **THEN** the server answers `200` with the content its sender uploaded, under the name `plan.pdf`

#### Scenario: API key and an earlier meeting outside the history

- **GIVEN** a room that saves its chat with `chat.history` `current_meeting` and a file sent in its previous meeting
- **WHEN** an integrator calls `fileDownload` with its `fileId` and the API key
- **THEN** the server answers `200`

#### Scenario: API key and the moderators chat

- **GIVEN** a file sent to the moderators chat
- **WHEN** an integrator calls `fileDownload` with its `fileId` and the API key
- **THEN** the server answers `200`

#### Scenario: API key and a file of an encrypted meeting

- **GIVEN** an encrypted meeting where a participant sent a file
- **WHEN** an integrator calls `fileDownload` with its `fileId` and the API key
- **THEN** the server answers `403`

#### Scenario: API key after the meeting ended before the file was kept

- **GIVEN** a room that saves its chat, whose meeting ended right after a `chatMessageReceived` webhook announced `plan.pdf`
- **WHEN** the integrator calls `fileDownload` with its `fileId` and the API key
- **THEN** the server answers `200`

#### Scenario: API key after a meeting that did not save its chat

- **GIVEN** a room with `config.chat.persist` `false` whose ended meeting shared `plan.pdf`
- **WHEN** an integrator calls `fileDownload` for it with the API key
- **THEN** the server answers `404`

#### Scenario: User access token

- **GIVEN** a user with the `room_manager` role who is a member of a room holding `chatRead` and does not own it
- **WHEN** their access token calls `fileDownload` for a file of that room
- **THEN** the server answers `403`

#### Scenario: File that has not been sent

- **GIVEN** a file `alice` uploaded and has not sent
- **WHEN** another participant calls `fileDownload` with its `fileId`
- **THEN** the server answers `404`

#### Scenario: File no longer there

- **GIVEN** a participant whose chat still shows the card of a file that was deleted
- **WHEN** they use its download button
- **THEN** the card says "This file is no longer available"

#### Scenario: Another replica serves it

- **GIVEN** two Meet replicas and a file uploaded through replica A
- **WHEN** a participant downloads it through replica B
- **THEN** replica B serves it

#### Scenario: Encrypted file downloaded from the chat

- **GIVEN** an encrypted meeting where `alice` sent `plan.pdf`
- **WHEN** `bob`, with the same key, uses its download button
- **THEN** his browser saves `plan.pdf` with the content `alice` attached

#### Scenario: Encrypted file asked for directly

- **GIVEN** an encrypted meeting where `alice` sent `plan.pdf`
- **WHEN** a participant's client calls `fileDownload` with its `fileId`
- **THEN** the server answers `200` with type `application/octet-stream`, the `fileId` as the name to save it under, and content that is not the content of `plan.pdf`

#### Scenario: Former path

- **WHEN** an integrator calls `GET /api/v1/rooms/{roomId}/files/{fileId}` with the API key for a sent file
- **THEN** the request answers 404

#### Scenario: Access token of who manages the room

- **GIVEN** a user with the `room_manager` role who owns a room that saves its chat, where `plan.pdf` was sent to the moderators chat of an ended meeting
- **WHEN** their access token calls `fileDownload` with its `fileId`
- **THEN** the server answers `200` with the content its sender uploaded, under the name `plan.pdf`

#### Scenario: Administrator and a file of an encrypted meeting

- **GIVEN** an encrypted meeting where a participant sent a file
- **WHEN** an administrator's access token calls `fileDownload` with its `fileId`
- **THEN** the server answers `403`

#### Scenario: File deleted on its own

- **GIVEN** a stored `plan.pdf` deleted with `chatDeleteFile`
- **WHEN** a participant whose history shows its message calls `fileDownload` with its `fileId`
- **THEN** the server answers `404`

### Requirement: Deleting a message deletes its files

Deleting a message (`meeting-chat`) SHALL remove its cards for everyone and delete its files, in any room: from then on `fileDownload` answers `404`. Only who may delete the message, the integrator through the REST API included, may have its files deleted with it; who may delete one file on its own is in `Deleting a file through the REST API`. A file that cannot be deleted from the storage at that moment SHALL stop being served at once and be deleted later. In a room that does not save its chat, files whose deletion does not reach the server SHALL be deleted when the meeting ends.

#### Scenario: Own message deleted

- **GIVEN** `alice` sent `plan.pdf` in a room that saves its chat
- **WHEN** she deletes the message
- **THEN** everyone sees "This message was deleted" without its card, and `fileDownload` answers `404`

#### Scenario: Deleted by a moderator in a room that does not save its chat

- **GIVEN** a room with `config.chat.persist` `false` where `mallory` sent `spam.pdf`
- **WHEN** a participant holding `chatRead`, `chatWrite` and `chatAdmin` deletes the message
- **THEN** `fileDownload` answers `404` for `spam.pdf`

#### Scenario: Server out of reach when deleting in a room that does not save its chat

- **GIVEN** a room with `config.chat.persist` `false` where `alice` sent `plan.pdf`
- **WHEN** she deletes the message and her client cannot reach the server
- **THEN** everyone sees the message deleted without its card, and `plan.pdf` is deleted when the meeting ends

#### Scenario: Deletion without the permission

- **GIVEN** `alice` sent `plan.pdf`
- **WHEN** a modified client of `mallory`, who does not hold `chatAdmin`, asks the server to delete it
- **THEN** the server answers `403` and `plan.pdf` can still be downloaded

#### Scenario: Storage unavailable

- **GIVEN** a deployment whose storage does not answer
- **WHEN** `alice` deletes her message with `plan.pdf`
- **THEN** the message shows deleted and `fileDownload` answers `404`
- **AND** the content is deleted once the storage is back

#### Scenario: Deleted by the integrator

- **GIVEN** a stored message with `plan.pdf`
- **WHEN** the integrator deletes it with `chatDeleteMessage` of the REST API
- **THEN** `fileDownload` answers `404` for `plan.pdf`

### Requirement: How long files are kept

A file of a stored message SHALL be kept until it, its message or its room is deleted, however the room is. A file removed before sending SHALL be deleted at once, and any other (never sent, or of a message that is not stored) when its meeting ends or, if it was sent in a room that saves its chat, by the next clean-up. A periodic clean-up, run once per cluster, SHALL delete whatever a replica that stops or a storage failure leaves behind.

#### Scenario: Room that saves its chat

- **GIVEN** a room that saves its chat whose meeting shared `plan.pdf` and ended
- **WHEN** the room is deleted
- **THEN** `plan.pdf` was kept until then and is deleted with the room

#### Scenario: Room that does not save its chat

- **GIVEN** a room with `config.chat.persist` `false` whose meeting shared `plan.pdf`
- **WHEN** the meeting ends
- **THEN** `plan.pdf` is deleted from the storage

#### Scenario: File never sent

- **GIVEN** a meeting of a room that saves its chat where a participant uploaded `draft.pdf`, did not send it and left
- **WHEN** the meeting ends
- **THEN** `draft.pdf` is deleted from the storage

#### Scenario: Replica that stops at the end of the meeting

- **GIVEN** two Meet replicas, and the one handling the end of a meeting of a room that does not save its chat stops before deleting its files
- **WHEN** the next periodic clean-up runs
- **THEN** the other replica deletes them

#### Scenario: Upload that finishes after the room was deleted

- **GIVEN** a participant uploading a large file
- **WHEN** the room is deleted with its meeting before the upload finishes
- **THEN** the upload fails and nothing of that file stays in the storage

#### Scenario: File deleted on its own

- **GIVEN** a room that saves its chat with a stored message that carries `plan.pdf` and `notes.md`
- **WHEN** `plan.pdf` is deleted with `chatDeleteFile`
- **THEN** `plan.pdf` is deleted from the storage, with its preview, and `notes.md` is kept

### Requirement: Files in chat messages for integrators

A chat message with files SHALL carry `files`, one `{ fileId, name, mimeType, size }` per file in order, wherever it is served: the `chatMessageReceived` and `chatMessageUpdated` webhooks and embedded events and the history, `chatListMessages` of the REST API included. Its `text` SHALL be `""` when it has none or holds only whitespace. A file deleted on its own SHALL stay in `files`, in its place, with its `fileId`, a `deleteDate`, `name` and `mimeType` `""` and `size` `0`. A message without files, a deleted one included, SHALL carry no `files`. In a stored message the server SHALL write `files` from what was uploaded, not from what the sender's client says.

#### Scenario: Webhook for a message with only files

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** a participant sends `plan.pdf` without text
- **THEN** one webhook is delivered whose `data` has `text` `""` and `files` with one entry holding its `fileId`, `name` `plan.pdf`, `mimeType` `application/pdf` and `size`

#### Scenario: Files with a blank text

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a modified client sends `plan.pdf` with the text `"   "`
- **THEN** the history and the `chatMessageReceived` webhook carry `text` `""`

#### Scenario: Embedded event in a room that does not save

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room with `config.chat.persist` `false`
- **WHEN** another participant sends `plan.pdf`
- **THEN** the host receives `chatMessageReceived` with `files`

#### Scenario: Deleted message

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a stored message with `plan.pdf`
- **WHEN** its sender deletes it
- **THEN** the webhook's `data` carries no `files`

#### Scenario: Client that lies about a file

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a modified client uploads `plan.pdf` and sends a message that calls it `salary.xlsx`
- **THEN** the history and the webhook carry `name` `plan.pdf`

#### Scenario: Deleted file in the history

- **GIVEN** a stored message `for today` with `plan.pdf` and `notes.md`, whose `plan.pdf` was deleted with `chatDeleteFile`
- **WHEN** an integrator calls `chatListMessages`
- **THEN** the message carries `text` `for today` and two `files`: the first with the `fileId` of `plan.pdf`, a `deleteDate`, `name` `""`, `mimeType` `""` and `size` `0`, and the second with `notes.md` as it was

#### Scenario: Message deleted after one of its files

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a stored message whose `plan.pdf` was deleted with `chatDeleteFile`
- **WHEN** its sender deletes the message
- **THEN** the webhook's `data` carries no `files`

### Requirement: File viewer

Images, PDF, Markdown, text and CSV SHALL open in a viewer in the area of the meeting video, for the participant who opens it alone, while the meeting goes on: the viewer SHALL take that area next to the side panel and the videos of the meeting SHALL move to a column on its left, where they are still seen, until it closes, where the meeting is wider than 790 px, as the side panels (`meeting-layout`), and the area next to the side panel leaves the viewer at least 480 px beside the column; otherwise the viewer SHALL cover the videos. While the column shows, the participant's own floating video SHALL be one more video of the column and float again where it was when the viewer closes, and live captions SHALL show under the viewer and the column together. Opened from a message, it SHALL move between the files of that message, with arrows and the keyboard, showing "2 of 5", leaving out the deleted ones; an arrow key with no file in its direction SHALL scroll the content instead. Opened from the list of shared files, it SHALL show that file alone and return to the list when closed. It SHALL close with its button or Escape, and when the file it shows is deleted. On a phone it SHALL take the whole screen, and its arrow SHALL go back to the chat, or to the list when opened from it.

#### Scenario: PDF opened during the meeting

- **WHEN** `bob` opens `plan.pdf` from a message
- **THEN** the viewer shows `plan.pdf`, the videos of the meeting move to a column on its left, and `bob` still sees and hears the meeting and can write in the chat

#### Scenario: Own video while a file is open

- **GIVEN** `bob`, whose own video floats over the meeting
- **WHEN** he opens `plan.pdf`
- **THEN** his own video is one more video of the column, and floats again where it was when he closes the viewer

#### Scenario: Captions while a file is open

- **GIVEN** `bob` with live captions on
- **WHEN** he opens `plan.pdf`
- **THEN** the captions show in a band under the viewer and the column together

#### Scenario: Area too narrow for the column

- **GIVEN** `bob` in a meeting 900 px wide with the chat panel open
- **WHEN** he opens `plan.pdf`
- **THEN** the viewer covers the videos of the meeting, and he still hears the meeting

#### Scenario: Viewer closed

- **GIVEN** `bob` with `plan.pdf` open in the viewer
- **WHEN** he closes it
- **THEN** the videos of the meeting take the whole area again

#### Scenario: Nobody else sees it

- **WHEN** `bob` opens `plan.pdf` and turns to its third page
- **THEN** nobody else's screen changes

#### Scenario: Moving between files

- **GIVEN** a message with `slides.pdf`, `panel.png` and `notes.md`
- **WHEN** `bob` opens `panel.png` and presses the right arrow
- **THEN** the viewer shows `notes.md` and "3 of 3"

#### Scenario: Arrow with no file in its direction

- **GIVEN** a message with `sales.csv` alone, whose table is wider than the viewer
- **WHEN** `bob` opens it and presses the right arrow
- **THEN** the table scrolls to the right

#### Scenario: Image zoom

- **WHEN** `bob` opens `panel.png` and zooms in
- **THEN** the image grows in the viewer, and he can move around it

#### Scenario: Phone

- **WHEN** `bob`, on a phone, opens `plan.pdf`
- **THEN** the viewer takes the whole screen, and its arrow takes him back to the chat

#### Scenario: Message deleted while open

- **WHEN** the message whose `plan.pdf` `bob` has open is deleted
- **THEN** the viewer closes

#### Scenario: Reading lost while open

- **WHEN** `bob`, demoted, loses the moderators chat while he has one of its files open
- **THEN** the viewer closes

#### Scenario: Opened from the list

- **GIVEN** a message with `slides.pdf`, `panel.png` and `notes.md`
- **WHEN** `bob` opens `panel.png` from the list of shared files
- **THEN** the viewer shows `panel.png` without arrows or "2 of 3", and closing it shows the list again

#### Scenario: Opened from the list for a message not loaded

- **GIVEN** a room that saves its chat, whose list holds `old.pdf` of a message the chat panel has not loaded
- **WHEN** `bob` opens `old.pdf` from the list
- **THEN** the viewer shows `old.pdf` until he closes it or its message is deleted

#### Scenario: File deleted while open

- **GIVEN** `bob` with `plan.pdf` open in the viewer
- **WHEN** an integrator deletes `plan.pdf` with `chatDeleteFile`
- **THEN** the viewer closes and its message shows "File deleted"

#### Scenario: Message with a deleted file

- **GIVEN** a message with `slides.pdf`, `panel.png` and `notes.md`, whose `panel.png` was deleted with `chatDeleteFile`
- **WHEN** `bob` opens `slides.pdf` from it and uses the next arrow
- **THEN** the viewer shows `notes.md` and "2 of 2"

### Requirement: The list follows the chat

A file that is deleted, on its own or with its message, SHALL leave the open list and SHALL NOT be listed again, and one sent while it is open SHALL appear at its top, without reloading it. A participant who stops reading a chat SHALL lose its list.

#### Scenario: Message deleted while the list is open

- **GIVEN** a participant with the list open, which shows `plan.pdf`
- **WHEN** its sender deletes the message of `plan.pdf`
- **THEN** `plan.pdf` leaves the list

#### Scenario: File sent while the list is open

- **GIVEN** a participant with the list open
- **WHEN** another participant sends `panel.png`
- **THEN** `panel.png` appears at the top of the list

#### Scenario: Message not loaded deleted while the list is open

- **GIVEN** a room that saves its chat, whose list holds `old.pdf` of a message the chat panel has not loaded
- **WHEN** its sender deletes that message
- **THEN** `old.pdf` leaves the list

#### Scenario: Demoted with the list open

- **GIVEN** a moderator with the list of the moderators chat open
- **WHEN** they are demoted to speaker
- **THEN** that list closes

#### Scenario: File deleted while the list is open

- **GIVEN** a participant with the list open, which shows `plan.pdf` and `notes.md` of one message
- **WHEN** an integrator deletes `plan.pdf` with `chatDeleteFile`
- **THEN** `plan.pdf` leaves the list and `notes.md` stays

#### Scenario: List opened after a file was deleted

- **GIVEN** a room that saves its chat where `plan.pdf` was deleted with `chatDeleteFile`
- **WHEN** a participant who joins later opens the list
- **THEN** it does not hold `plan.pdf`
