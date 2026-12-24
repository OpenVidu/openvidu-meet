# chat-files Specification

## Purpose

Files shared in the chat of a meeting: who may share them and where, which ones are accepted, how they travel with their message, who downloads them, who lists and deletes them and when they are deleted. Participants share and download them, room managers decide whether a room has them and who shares and manage the ones a room keeps, integrators list, download and delete them and learn of them through the chat messages they already receive, and operators set their size and types.

Surfaces: the message input and the messages of the meeting's chat panel; the room config field `config.file.enabled` (`roomCreate`, `roomUpdateConfig`, `roomGetConfig`; `meet-ce/backend/openapi/rooms/`) with its toggle in the console room wizard; the permission `fileShare` (`permissions`); the Shared files tab of the console's room detail page; the public REST operations `fileDownload` (`GET /rooms/{roomId}/chat/files/{fileId}`), `chatListFiles`, `chatDeleteFile`, `chatBulkDeleteFiles` and `chatBulkDownloadFiles` (`meet-ce/backend/openapi/rooms/`); the `files` of a chat message in the chat webhooks and embedded events (`meeting-chat`); the environment variables `MEET_FILE_MAX_SIZE_MB` and `MEET_FILE_ALLOWED_TYPES`. Uploading is internal to the meeting interface. Documented in openvidu.io `docs/meet/features/meetings/chat.md`, `docs/meet/features/meetings/configuration.md`, `docs/meet/features/meetings/e2e-encryption.md`, `docs/meet/features/rooms/access.md`, `docs/meet/features/rooms/management.md`, `docs/meet/embedded/reference/webhooks.md` and `docs/docs/self-hosting/configuration/reference.md`.

## Requirements

### Requirement: Who can share files

The chat input SHALL offer to attach files only to a participant holding `fileShare`, `chatRead` and `chatWrite`, in the chats they can write in, while the room has `config.chat.enabled` and `config.file.enabled` `true`, with end-to-end encryption or without it. Permission changes SHALL apply without rejoining, and whoever stops sharing in a chat SHALL lose the files attached there, which are deleted. Whoever reads a chat SHALL see and download its files without `fileShare`.

#### Scenario: Participant with fileShare

- **GIVEN** a room with files enabled and a participant holding `chatRead`, `chatWrite` and `fileShare`
- **WHEN** they open the chat
- **THEN** the input shows the attach button

#### Scenario: Participant without fileShare

- **GIVEN** a participant holding `chatRead` and `chatWrite` but not `fileShare`
- **WHEN** they open a chat that shows a message with `plan.pdf`
- **THEN** the input shows no attach button, dropping or pasting a file attaches nothing, and they can download `plan.pdf`

#### Scenario: Files disabled in the room

- **GIVEN** a room with `config.file.enabled` `false`
- **WHEN** a moderator holding `fileShare` opens the chat
- **THEN** the input shows no attach button

#### Scenario: fileShare revoked during the meeting

- **GIVEN** a participant with a file attached and not sent
- **WHEN** a room manager updates the member with `fileShare` `false`
- **THEN** the attach button and the attached file disappear, and the text typed stays

#### Scenario: Demoted with a file attached in the moderators chat

- **GIVEN** a moderator with a file attached and not sent in the moderators chat
- **WHEN** they are demoted to speaker
- **THEN** that file is deleted, and they can attach files in the chat with everyone

#### Scenario: Encrypted meeting

- **GIVEN** a room with `config.e2ee.enabled` and `config.file.enabled` `true`
- **WHEN** a participant holding `chatRead`, `chatWrite` and `fileShare` joins with the encryption key and opens the chat
- **THEN** the input shows the attach button

#### Scenario: Encrypted meeting without files

- **GIVEN** a room with `config.e2ee.enabled` `true` and `config.file.enabled` `false`
- **WHEN** a modified client of a participant holding `fileShare` uploads a file
- **THEN** the server answers `403` and stores nothing

### Requirement: Room file switch

`config.file.enabled` SHALL be `true` in a room created without it and `false` in the rooms that existed before the upgrade. Turning the chat off or end-to-end encryption on SHALL NOT change it. Turning it off SHALL only stop new files: those already shared stay downloadable while their message can be seen.

#### Scenario: Room created without file config

- **WHEN** `roomCreate` is called without `config.file`
- **THEN** the room's `config.file.enabled` is `true`

#### Scenario: Room that existed before the upgrade

- **GIVEN** a room created by a previous version of Meet
- **WHEN** `roomGetConfig` is called for it after the upgrade
- **THEN** it returns `file.enabled` `false`

#### Scenario: Encryption turned on

- **GIVEN** a room with `config.file.enabled` `true`
- **WHEN** `roomUpdateConfig` sets `e2ee.enabled` to `true`
- **THEN** the server answers `200` and `file.enabled` stays `true`

#### Scenario: Switched off with files already shared

- **GIVEN** a room with `chat.history` `all_meetings` where `plan.pdf` was shared in an earlier meeting
- **WHEN** its owner sets `config.file.enabled` to `false` and a participant joins the next meeting and scrolls to it
- **THEN** they can download `plan.pdf` and share no other file

### Requirement: File sharing in the room wizard

The wizard's Meeting step SHALL offer a "Share files" toggle, disabled while chat is off, keeping its value, and available whether end-to-end encryption is on or off. While encryption is on, the restrictions the wizard lists for encryption SHALL say "Files shared in the chat are encrypted too: the server stores them without being able to see them" and "Files shared in the chat are deleted when the meeting ends". The Room Access step SHALL show a role's `fileShare` disabled, keeping its value, while chat or files are off or the role lacks `chatRead` or `chatWrite`.

#### Scenario: Files turned off

- **GIVEN** a room manager creating a room in the wizard, where "Share files" starts on
- **WHEN** they turn it off and open the role permissions
- **THEN** the `fileShare` toggles of both roles are disabled and still on

#### Scenario: Encryption turned on in the wizard

- **GIVEN** the wizard with "Share files" on
- **WHEN** the user turns end-to-end encryption on
- **THEN** "Share files" stays on and available, without a warning beside it
- **AND** the `fileShare` toggles of the Room Access step stay available

#### Scenario: Restrictions of encryption

- **GIVEN** the wizard in any of its languages
- **WHEN** the user turns end-to-end encryption on
- **THEN** the restrictions listed for encryption say that the files shared in the chat are encrypted too, that the server cannot see them, and that they are deleted when the meeting ends
- **AND** turning encryption off removes both sentences

### Requirement: Attaching files

A participant who can share SHALL attach files with the attach button, by pasting them or by dropping them on the chat, which says with whom they will be shared, and SHALL remove any before sending. Each SHALL upload as soon as it is attached and show its name, size and progress, and each chat SHALL keep its own with its draft. One whose upload fails SHALL say "Couldn't upload" and offer Retry and Remove.

#### Scenario: Two files attached

- **GIVEN** a participant holding `fileShare` with the chat open
- **WHEN** they attach `slides.pdf` and `panel.png`
- **THEN** both show in the input with their upload progress, and each can be removed

#### Scenario: Dragging over the chat with everyone

- **GIVEN** a participant holding `fileShare` with the chat with everyone open
- **WHEN** they drag a file over it
- **THEN** it says "Drop to share with everyone"

#### Scenario: Dragging over the moderators chat

- **GIVEN** a moderator holding `fileShare` with the moderators chat open
- **WHEN** they drag a file over it
- **THEN** it says "Drop to share with the moderators", and dropping attaches the file there and not in the chat with everyone

#### Scenario: Drafts of both chats over ten files

- **GIVEN** a moderator with 6 files attached in the chat with everyone
- **WHEN** they attach 5 in the moderators chat
- **THEN** four upload and the fifth says "Couldn't upload" with Retry and Remove

#### Scenario: Upload interrupted

- **GIVEN** a participant whose connection drops while `slides.pdf` uploads
- **WHEN** the upload fails
- **THEN** the file says "Couldn't upload", and using Retry once the connection is back uploads it

### Requirement: Accepted files

A message SHALL carry at most 10 files. Each file SHALL be at most `MEET_FILE_MAX_SIZE_MB` and hold at least one byte, have an extension of `MEET_FILE_ALLOWED_TYPES`, in any letter case, and hold content of the type its extension names, when Meet knows how that type starts. The browser SHALL mark a file that does not comply with the reason and keep it out of the message, without affecting the others. The server SHALL check every upload again, whatever the client did, except in an encrypted meeting, where it cannot read the file: there it SHALL check only the size, letting the stored file exceed the limit by what encryption adds, and the browser alone SHALL check the extension and the start of the content, give the message the type its extension names, never the one the system reports, and upload nothing while it cannot read the limits.

#### Scenario: One file too large and one not allowed

- **GIVEN** a deployment with the default limits
- **WHEN** a participant attaches `slides.pdf` of 4 MB, `demo.mov` of 180 MB and `installer.exe`
- **THEN** `demo.mov` says "180 MB. The limit is 50 MB" and `installer.exe` "This type of file is not allowed"
- **AND** sending delivers the message with `slides.pdf` alone

#### Scenario: Eleventh file

- **GIVEN** a participant with 10 files attached
- **WHEN** they attach another one
- **THEN** it is not attached and the input says "Up to 10 files per message"

#### Scenario: Renamed program

- **WHEN** a participant attaches a Windows program renamed to `report.pdf`
- **THEN** the server refuses it with `415` and the file says "The content of this file does not match its type"

#### Scenario: Oversized upload from a modified client

- **WHEN** a modified client of a participant holding `fileShare` uploads a file over the limit
- **THEN** the server answers `413`, naming the limit, and stores nothing

#### Scenario: Extension Meet does not know

- **GIVEN** a deployment whose `MEET_FILE_ALLOWED_TYPES` includes `dwg`
- **WHEN** a participant attaches `floor.dwg`
- **THEN** it is accepted by its extension alone

#### Scenario: File at the limit in an encrypted meeting

- **GIVEN** a deployment with the default limits and an encrypted meeting
- **WHEN** a participant attaches `demo.mp4` of exactly 50 MB
- **THEN** it uploads and is sent, as it would be in a room without encryption

#### Scenario: Renamed program in an encrypted meeting

- **GIVEN** an encrypted meeting
- **WHEN** a participant attaches a Windows program renamed to `report.pdf`
- **THEN** their browser marks it "The content of this file does not match its type" and uploads nothing

#### Scenario: Type of an encrypted file

- **GIVEN** an encrypted meeting and a participant whose system reports no type for `sales.csv`
- **WHEN** they send `sales.csv`
- **THEN** the message carries `mimeType` `text/csv`

#### Scenario: Limits unavailable in an encrypted meeting

- **GIVEN** an encrypted meeting and a participant whose browser cannot read the deployment's limits
- **WHEN** they attach `plan.pdf`
- **THEN** nothing is uploaded and the file says "Couldn't upload" with Retry

#### Scenario: Modified client in an encrypted meeting

- **GIVEN** an encrypted meeting
- **WHEN** a modified client of a participant holding `fileShare` encrypts and uploads `installer.exe`
- **THEN** the server accepts it, as it cannot see its type
- **AND** an upload larger than the limit plus what encryption adds is answered `413`

### Requirement: Uploads are checked by the server

The server SHALL accept an upload only from a participant in the meeting whose token grants `chatRead`, `chatWrite` and `fileShare`, in a room that can share files, and answer `403` otherwise. It SHALL hold at most 10 unsent files of one participant, in both chats and across all replicas, also when several uploads arrive at once, answering `409` to one more, and SHALL answer `503` while the storage or the media server is unavailable or while it cannot count the participant's files within about 2 seconds. An upload cut halfway SHALL leave no file that can be sent or downloaded. The name of a file SHALL be stored, and shown to those who receive it, without the characters that change the direction of text.

#### Scenario: Upload without fileShare

- **WHEN** a modified client of a participant without `fileShare` uploads a file
- **THEN** the server answers `403` and stores nothing

#### Scenario: Token that is not in the meeting

- **GIVEN** a room member token of the room granting `fileShare`, whose holder is not in its meeting
- **WHEN** they upload a file
- **THEN** the server answers `403`

#### Scenario: Eleventh unsent file on another replica

- **GIVEN** two Meet replicas and a participant whose modified client uploaded 10 files through replica A without sending them
- **WHEN** it uploads another one through replica B
- **THEN** the server answers `409`

#### Scenario: Many uploads at once

- **GIVEN** two Meet replicas and a participant with no unsent files
- **WHEN** their client uploads 20 files at the same time, 10 through each replica
- **THEN** exactly 10 are accepted and the other 10 are answered `409`

#### Scenario: Files that cannot be counted in time

- **GIVEN** a participant whose unsent files the server is still counting for another upload after about 2 seconds
- **WHEN** they attach a file
- **THEN** the server answers `503` and the file says "Couldn't upload" with Retry

#### Scenario: Page reloaded with files attached

- **GIVEN** a room member who attached 10 files, sent none and reloaded the page
- **WHEN** they join the meeting again and attach a file
- **THEN** it is accepted, and the 10 earlier ones are deleted

#### Scenario: Storage unavailable

- **GIVEN** a deployment whose storage does not answer
- **WHEN** a participant attaches a file
- **THEN** the server answers `503` and the file says "Couldn't upload" with Retry

#### Scenario: Name that reverses its extension

- **WHEN** a participant uploads `invoice_` followed by U+202E and `fdp.zip`
- **THEN** the file is stored and shown as `invoice_fdp.zip`

### Requirement: Sending files

Attached files SHALL be sent in the message, with or without text and in the order they were attached, once every accepted one has uploaded; such a message SHALL be delivered, notified and stored as any other (`meeting-chat`). The server SHALL let a participant send only their own files, uploaded in the current meeting and not sent yet, to a chat they can write in; if it does not confirm them, nothing SHALL be sent and the input SHALL keep text and files.

#### Scenario: Message with text and files

- **GIVEN** a participant with `here they are` typed and `slides.pdf` and `panel.png` uploaded
- **WHEN** they send the message
- **THEN** every participant holding `chatRead` sees one message with that text and both files, in that order

#### Scenario: Still uploading

- **GIVEN** a participant with one file uploaded and another uploading
- **WHEN** they press Enter
- **THEN** nothing is sent, and the send button is enabled once the second one has uploaded

#### Scenario: Only files

- **GIVEN** a participant with `slides.pdf` uploaded and no text
- **WHEN** they send the message
- **THEN** every participant holding `chatRead` sees a message with `slides.pdf` and no text

#### Scenario: Another participant's file

- **GIVEN** `alice` uploaded a file and did not send it
- **WHEN** a modified client of `mallory` sends a message that names it
- **THEN** the server answers `409`, and neither the history nor any webhook holds that file in `mallory`'s message

#### Scenario: Server out of reach when sending

- **GIVEN** a participant with `here it is` typed and `slides.pdf` uploaded
- **WHEN** they press Enter and their client cannot reach the server
- **THEN** no participant receives the message, and the input keeps the text and the file and says "Couldn't send. Try again"

#### Scenario: Joining later

- **GIVEN** a meeting of a room that saves its chat with `chat.history` `current_meeting`, where `alice` sent `slides.pdf`
- **WHEN** `carol` joins and opens the chat
- **THEN** she sees the message with `slides.pdf` and can download it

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

### Requirement: File limits of the deployment

`MEET_FILE_MAX_SIZE_MB` SHALL set the largest size of a file in MB, 50 by default, and `MEET_FILE_ALLOWED_TYPES` the accepted extensions, separated by commas, by default `pdf,md,txt,csv,docx,xlsx,pptx,odt,ods,odp,zip,png,jpg,jpeg,gif,webp,mp4,webm,mov,mp3,m4a,ogg,wav`. The input SHALL name the number of files and the size allowed, never the list of extensions. Meet SHALL refuse to start, naming the variable, when the first is not a whole number above 0 or the second is empty or holds something that is not an extension.

#### Scenario: Smaller limit

- **GIVEN** `MEET_FILE_MAX_SIZE_MB=10`
- **WHEN** a participant attaches a file of 12 MB
- **THEN** it says "12 MB. The limit is 10 MB"

#### Scenario: Only PDF

- **GIVEN** `MEET_FILE_ALLOWED_TYPES=PDF`
- **WHEN** a participant attaches `plan.pdf` and `panel.png`
- **THEN** `plan.pdf` is accepted and `panel.png` is refused by its type

#### Scenario: Limits named by the input

- **GIVEN** a deployment with the default limits
- **WHEN** a participant who can share files attaches `plan.pdf`
- **THEN** under the input it says "Up to 10 files of 50 MB" and names no extension

#### Scenario: Invalid size

- **GIVEN** `MEET_FILE_MAX_SIZE_MB=50MB`
- **WHEN** Meet starts
- **THEN** it logs that `MEET_FILE_MAX_SIZE_MB` must be a whole number above 0 and exits with a non-zero status, without serving

#### Scenario: Invalid extension list

- **GIVEN** `MEET_FILE_ALLOWED_TYPES=` empty
- **WHEN** Meet starts
- **THEN** it logs that `MEET_FILE_ALLOWED_TYPES` must list at least one extension and exits with a non-zero status, without serving

### Requirement: Previews of images and PDF

When a participant attaches a PNG, JPEG, GIF or WebP image or a PDF, their browser SHALL make a reduced preview of the image or of the first page of the PDF and upload it after the file. The message SHALL be sent once the previews of its files have uploaded. A file whose preview cannot be made, or fails to upload, SHALL go without one and SHALL NOT hold the message back.

#### Scenario: Photo with its preview

- **GIVEN** `alice` in a room with files on, holding `fileShare`, `chatRead` and `chatWrite`
- **WHEN** she attaches `photo.jpg` and sends the message
- **THEN** the message is sent once `photo.jpg` and its preview have uploaded, and `bob` sees the preview in it

#### Scenario: PDF with a password

- **WHEN** `alice` attaches `secret.pdf`, which needs a password to open
- **THEN** the message is sent without a preview of `secret.pdf`, and readers see its card

#### Scenario: Animated GIF

- **WHEN** a participant opens a chat that shows `party.gif`, which is animated
- **THEN** its preview shows its first frame, and the viewer shows it animated

#### Scenario: Preview that fails to upload

- **GIVEN** `alice`, whose `photo.jpg` has uploaded
- **WHEN** the upload of its preview fails
- **THEN** the message is sent without the preview, and readers see the card of `photo.jpg`

### Requirement: Previews are checked by the server

Meet SHALL accept a preview only from the participant in the meeting who uploaded its file, holding `chatRead`, `chatWrite` and `fileShare` (`403`), before its message is sent (`409`), for a file of an image or PDF type, as a PNG, JPEG or WebP image of at most 640 pixels a side (`415`) and 512 KB (`413`). In an encrypted meeting, where it cannot read the file or the preview, it SHALL accept a preview for any file under the same conditions of sender and moment, of at most 512 KB plus what encryption adds (`413`), without checking its type or its image. A preview SHALL be served to whoever may download its file, from any replica, and deleted with it. Meet does not check that it shows its file.

#### Scenario: Preview from another participant

- **WHEN** `bob` uploads a preview for a file that `alice` uploaded
- **THEN** the server answers `403` and the file keeps no preview

#### Scenario: Preview after the message was sent

- **WHEN** `alice` uploads a preview for a file of a message already sent
- **THEN** the server answers `409`

#### Scenario: Preview that is not an image

- **WHEN** a modified client uploads a ZIP file as the preview of `photo.jpg`
- **THEN** the server answers `415` and the file keeps no preview

#### Scenario: Preview of a document

- **WHEN** a modified client uploads a preview for `contract.docx`
- **THEN** the server answers `415`

#### Scenario: Another replica serves it

- **GIVEN** two Meet replicas and `photo.jpg` with its preview uploaded through replica A
- **WHEN** `bob` opens the chat through replica B
- **THEN** he sees the preview of `photo.jpg`

#### Scenario: Preview of a deleted message

- **GIVEN** a message with `photo.jpg` and its preview, deleted by its sender
- **WHEN** a participant asks for the preview
- **THEN** the server answers `404`

#### Scenario: Encrypted preview

- **GIVEN** an encrypted meeting where `alice` attached `photo.jpg`
- **WHEN** her browser uploads its encrypted preview
- **THEN** the server stores it, and `bob`, with the same key, sees the preview in the message

#### Scenario: Oversized encrypted preview

- **GIVEN** an encrypted meeting
- **WHEN** a modified client uploads a preview of 2 MB for its file
- **THEN** the server answers `413` and the file keeps no preview

#### Scenario: Encrypted preview from another participant

- **GIVEN** an encrypted meeting where `alice` uploaded `photo.jpg`
- **WHEN** `bob` uploads a preview for it
- **THEN** the server answers `403`

### Requirement: Video and audio play in the message

A video or an audio of a message SHALL play inside the message, fetching only the parts it plays. When the browser cannot play its format, the message SHALL show its card with the download button instead. In an encrypted meeting the message SHALL show the player with its play button and download nothing until it is pressed; pressing it SHALL download the whole file, showing its progress, decrypt it and then play it.

#### Scenario: Recording played in the chat

- **WHEN** `bob` plays `demo.mp4` in a message and jumps to its middle
- **THEN** it plays from there without downloading the whole file

#### Scenario: Format the browser cannot play

- **WHEN** a participant whose browser cannot play `clip.mov` opens the chat
- **THEN** `clip.mov` shows as a card with the download button

#### Scenario: Encrypted video

- **GIVEN** an encrypted meeting where `alice` sent `demo.mp4`
- **WHEN** `bob`, with the same key, opens the chat
- **THEN** the message shows the player of `demo.mp4` and nothing of it has been downloaded
- **AND** when he presses play, the player shows the download progress and then plays the video

#### Scenario: Encrypted audio the browser cannot play

- **GIVEN** an encrypted meeting where `alice` sent `voice.m4a`, and a participant whose browser cannot play it
- **WHEN** they press play
- **THEN** once downloaded and decrypted, `voice.m4a` shows as a card with the download button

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

### Requirement: Documents in the viewer

The viewer SHALL show a PDF page by page, fetching the parts it shows; Markdown with its format, showing the HTML it holds as text and loading no images from elsewhere, which show their alternative text; text as it is; and CSV as a table with its first row as the header and at most 1,000 more rows, saying "Showing the first 1,000 rows. Download the file to see them all" with its download when it has more, or as text when it is not a table. Links SHALL open in a new tab, and only `http`, `https` and `mailto` ones.

#### Scenario: Markdown with a script

- **WHEN** `bob` opens `notes.md`, which holds a `<script>` and a heading
- **THEN** the viewer shows the heading and the `<script>` as text, and runs nothing

#### Scenario: Markdown with an image from another site

- **WHEN** `bob` opens `notes.md`, which shows `![logo](https://example.com/logo.png)`
- **THEN** the viewer shows "logo" and asks `example.com` for nothing

#### Scenario: Markdown with styles

- **WHEN** `bob` opens `notes.md`, which holds `<div style="background:url(https://example.com/t.png)">` and a `<style>`
- **THEN** the viewer shows those tags as text, asks `example.com` for nothing and the meeting looks the same

#### Scenario: Markdown full of HTML

- **WHEN** `bob` opens `notes.md` of 500 KB that holds 100,000 `<div>` tags
- **THEN** the viewer shows them as text within a second, and the meeting goes on responding

#### Scenario: Link of a document

- **WHEN** `bob` selects a link to `https://openvidu.io` in `notes.md`
- **THEN** it opens in a new tab, and the meeting stays in its own

#### Scenario: Link of another scheme

- **WHEN** `notes.md` holds a `javascript:` link
- **THEN** the viewer shows it as text

#### Scenario: CSV

- **WHEN** `bob` opens `sales.csv`
- **THEN** the viewer shows a table whose header is the first row of `sales.csv`

#### Scenario: Long CSV

- **WHEN** `bob` opens `log.csv` of 2 MB with 100,000 rows
- **THEN** the viewer shows its header and its next 1,000 rows, and says "Showing the first 1,000 rows. Download the file to see them all" with its download

#### Scenario: Large PDF

- **WHEN** `bob` opens a PDF of 40 MB at its first page
- **THEN** the first page shows before the whole file has downloaded

### Requirement: What the viewer cannot show

A Markdown, text or CSV file of more than 2 MB, and a file the viewer cannot draw (damaged, a PDF with a password, or a PDF page too long or too narrow to draw), SHALL show in the viewer with what happened and its download button.

#### Scenario: Text too large

- **WHEN** `bob` opens `log.txt` of 3 MB
- **THEN** the viewer says it is too large to show and offers its download

#### Scenario: PDF with a password

- **WHEN** `bob` opens `secret.pdf`, which needs a password
- **THEN** the viewer says it cannot show it and offers its download

#### Scenario: PDF page that cannot be drawn

- **WHEN** `bob` opens `strip.pdf`, whose page is 10 points wide and 100,000 points tall
- **THEN** the viewer says it cannot show it and offers its download

#### Scenario: File no longer there when opened

- **WHEN** `bob` opens `plan.pdf`, deleted meanwhile
- **THEN** the viewer says "This file is no longer available"

### Requirement: Files of encrypted meetings

In an encrypted meeting the browser SHALL encrypt each file and its preview before uploading them, with a key derived from the meeting's encryption key they joined with, so no other key is shared. Name, type and size SHALL travel only in the encrypted message, which the embedded `chatMessageReceived` carries; the server SHALL store it unreadable, without name or type. Only participants with the sender's key read it, and it SHALL be deleted when the meeting ends (`How long files are kept`).

#### Scenario: File shared with the same key

- **GIVEN** an encrypted meeting with `alice` and `bob` joined with the same key
- **WHEN** `alice` sends `plan.pdf`
- **THEN** `bob` sees `plan.pdf` with its name, type and size, and can open and download it

#### Scenario: Files with the meeting's key

- **GIVEN** two participants who joined an encrypted room with the same encryption key, given by the host to one and typed by the other
- **WHEN** one of them shares `plan.pdf` in the chat
- **THEN** the other opens it without typing anything else

#### Scenario: What the server keeps

- **GIVEN** an encrypted meeting where `alice` sent `plan.pdf`
- **WHEN** an operator reads its record and its content in the database and the storage
- **THEN** neither holds the name `plan.pdf`, its type, nor its content in clear

#### Scenario: Different key

- **GIVEN** an encrypted meeting with `alice` and `bob` with one key and `carol` with another
- **WHEN** `alice` sends `plan.pdf`
- **THEN** `carol`'s chat shows no message and no file

#### Scenario: Joining later

- **GIVEN** an encrypted meeting where `alice` sent `plan.pdf`
- **WHEN** `dave` joins with the same key and opens the chat
- **THEN** he sees neither the message nor `plan.pdf`

#### Scenario: Content changed in the storage

- **GIVEN** an encrypted meeting where `alice` sent `plan.pdf`, whose stored content was then altered
- **WHEN** `bob` opens it
- **THEN** the viewer says "This file could not be decrypted" and offers no download

#### Scenario: Meeting ends

- **GIVEN** an encrypted meeting where `alice` sent `plan.pdf`
- **WHEN** the meeting ends
- **THEN** `plan.pdf` is deleted from the storage

#### Scenario: Embedded event

- **GIVEN** an embedded participant holding `chatRead` in an encrypted meeting
- **WHEN** another participant with the same key sends `plan.pdf`
- **THEN** the host receives `chatMessageReceived` whose `files` carry `name` `plan.pdf`, `mimeType` `application/pdf` and the size of the file attached

#### Scenario: Another replica serves it

- **GIVEN** two Meet replicas and an encrypted meeting where `alice` uploaded `plan.pdf` through replica A
- **WHEN** `bob` opens it through replica B
- **THEN** replica B serves it and `bob` reads it

### Requirement: Encrypted files open in the meeting

In an encrypted meeting, previews, the viewer and the download SHALL decrypt files in the browser, as this capability says for each type. The viewer SHALL fetch and decrypt only the parts of a PDF it draws; images, Markdown, text and CSV are decrypted whole before they show. A file that cannot be decrypted SHALL say "This file could not be decrypted" on its card and in the viewer, without a download.

#### Scenario: Encrypted image

- **GIVEN** an encrypted meeting where `alice` sent `panel.png` with its preview
- **WHEN** `bob`, with the same key, opens the chat and selects the preview
- **THEN** the message shows the preview, and the viewer shows `panel.png` with its zoom

#### Scenario: Large encrypted PDF

- **GIVEN** an encrypted meeting where `alice` sent a PDF of 40 MB
- **WHEN** `bob` opens it at its first page
- **THEN** the first page shows before the whole file has downloaded

#### Scenario: Encrypted Markdown

- **GIVEN** an encrypted meeting where `alice` sent `notes.md`, which holds a `<script>` and a heading
- **WHEN** `bob` opens it
- **THEN** the viewer shows the heading and runs nothing

### Requirement: List of shared files

While the room has `config.file.enabled` `true`, the header of each chat SHALL offer the list of its shared files, newest first, to whoever reads it, saying so when it has none. Each item SHALL show the file's type, name, sender, the time of its message and its size, and a download button. Selecting an item SHALL open the file in the viewer when the viewer can show its type. The list SHALL offer no search, and an item SHALL NOT lead to its message.

#### Scenario: Opening the list

- **GIVEN** a chat where `Marcos` sent `boceto.png` at 10:05 and then `Diego` sent `contrato.docx` of 312 KB at 10:15
- **WHEN** a participant reading that chat opens the list from its header
- **THEN** `contrato.docx` is listed first, with "Diego", "10:15", "312 KB" and its download button, and `boceto.png` after it

#### Scenario: Room with files off

- **GIVEN** a room with `config.file.enabled` `false`
- **WHEN** a participant opens the chat
- **THEN** its header offers no list of files

#### Scenario: No files yet

- **WHEN** a participant opens the list of a chat where no file was shared
- **THEN** the list says no files have been shared

#### Scenario: Opening a file the viewer shows

- **WHEN** a participant selects `hoja-de-ruta.pdf` in the list
- **THEN** the viewer shows `hoja-de-ruta.pdf`, with the videos of the meeting in a column on its left

#### Scenario: A file the viewer does not show

- **WHEN** a participant selects `contrato.docx` in the list
- **THEN** no viewer opens, and its download button saves it

#### Scenario: Download from the list

- **WHEN** a participant uses the download button of `demo.mp4` in the list
- **THEN** their browser saves `demo.mp4`

#### Scenario: Moderators chat

- **GIVEN** a meeting where `plan.pdf` was sent to the chat with everyone and `notes.md` to the moderators chat
- **WHEN** a moderator opens the list of the moderators chat
- **THEN** it holds `notes.md` and not `plan.pdf`

### Requirement: Filters of the list

The list SHALL be filtered by type with All, the default, Documents, Images and Multimedia. Documents SHALL hold PDF, Markdown, text, CSV and the Office and OpenDocument files; Images the PNG, JPEG, GIF and WebP images; Multimedia video and audio. Any other file, a ZIP included, SHALL show only under All.

#### Scenario: Only documents

- **GIVEN** a list with `entrevistas.zip`, `contrato.docx`, `notas.md`, `hoja-de-ruta.pdf`, `demo.mp4` and `boceto.png`
- **WHEN** the participant selects Documents
- **THEN** the list shows `contrato.docx`, `notas.md` and `hoja-de-ruta.pdf`, newest first

#### Scenario: Filter with nothing to show

- **GIVEN** a chat whose files are all documents
- **WHEN** the participant selects Multimedia
- **THEN** the list says there are no files of that type

### Requirement: What the list holds

In a meeting of a room that saves its chat with `chat.history` `current_meeting` or `all_meetings`, the list SHALL hold every file of the messages that chat's history shows that participant (`meeting-chat`), whether the chat panel has loaded them or not, and those received since. Anywhere else, encrypted meetings and `chat.history` `none` included, it SHALL hold the files of the messages that participant received in the meeting, in an encrypted meeting those they could decrypt.

#### Scenario: File of a message not loaded yet

- **GIVEN** a room that saves its chat with `chat.history` `current_meeting`, where `plan.pdf` was sent and then 40 messages without files
- **WHEN** `carol` joins, opens the chat, which shows the last 20 messages, and opens the list
- **THEN** the list holds `plan.pdf`

#### Scenario: Earlier meeting in the history

- **GIVEN** a room with `chat.history` `all_meetings` whose previous meeting shared `old.pdf`
- **WHEN** a participant of the current meeting opens the list
- **THEN** it holds `old.pdf`, with the date of its message

#### Scenario: Earlier meeting outside the history

- **GIVEN** a room with `chat.history` `current_meeting` whose previous meeting shared `old.pdf`
- **WHEN** a participant of the current meeting opens the list
- **THEN** it does not hold `old.pdf`

#### Scenario: Room that does not save its chat

- **GIVEN** a room with `config.chat.persist` `false` where `alice` sent `plan.pdf` before `carol` joined and `notes.md` after
- **WHEN** `carol` opens the list
- **THEN** it holds `notes.md` and not `plan.pdf`

#### Scenario: Encrypted meeting

- **GIVEN** an encrypted meeting where `alice` and `bob` share one key and `mallory` joined with another
- **WHEN** `alice` and `mallory` each send a file and `bob` opens the list
- **THEN** it holds `alice`'s file and not `mallory`'s
- **AND** its download button saves `alice`'s file decrypted, under its name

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

### Requirement: The server serves a chat's files only to its readers

The server SHALL serve the files of a chat's history only to a participant in the meeting whose room member token grants `chatRead` and who reads that chat (`403` otherwise), with the history `chat.history` allows, and SHALL answer `503` while the media server is unavailable. Any replica SHALL serve them.

#### Scenario: Speaker asks for the files of the moderators chat

- **WHEN** a modified client of a speaker holding `chatRead` asks the server for the files of the moderators chat
- **THEN** the server answers `403`

#### Scenario: Participant who left

- **GIVEN** a participant who left the meeting with a token that has not expired
- **WHEN** they ask the server for the files of the chat
- **THEN** the server answers `403`

#### Scenario: Media server unavailable

- **GIVEN** a media server that does not answer
- **WHEN** a participant opens the list of a room that saves its chat
- **THEN** the server answers `503` and the list says it cannot load the files

#### Scenario: Another replica serves the list

- **GIVEN** two Meet replicas and `plan.pdf` sent through replica A in a room that saves its chat
- **WHEN** a participant joins through replica B and opens the list
- **THEN** it holds `plan.pdf`

### Requirement: Files in the chatSendMessage command

The `chatSendMessage` embedded command (`meeting-chat`) SHALL send its `files`, the host's `File` objects, in its message, with or without text and in the order given, as if the local participant attached them (`Who can share files`, `Accepted files`). Its promise SHALL resolve once the message is sent, with it as `data`, `files` included. The chat input's text and attached files SHALL stay as they were.

#### Scenario: Host sends text and a file

- **GIVEN** an embedded participant holding `chatRead`, `chatWrite` and `fileShare` in a room with files on
- **WHEN** the host calls `chatSendMessage({ text: 'the plan', files: [plan] })` with a `File` named `plan.pdf`
- **THEN** every participant holding `chatRead` sees one message with `the plan` and `plan.pdf`
- **AND** the promise resolves with `success` `true` and `data.files` holding one entry with `name` `plan.pdf` and its `fileId`
- **AND** the host receives `chatMessageReceived` for it, with the same `files`

#### Scenario: Host sends only files

- **GIVEN** an embedded participant holding `chatRead`, `chatWrite` and `fileShare`
- **WHEN** the host calls `chatSendMessage({ files: [slides, panel] })` with `slides.pdf` and `panel.png`
- **THEN** every participant holding `chatRead` sees one message without text holding `slides.pdf` and then `panel.png`
- **AND** `data.text` is `""`

#### Scenario: Iframe host sends a file

- **GIVEN** a participant holding `chatRead`, `chatWrite` and `fileShare` in a meeting embedded in an iframe
- **WHEN** the host posts `{ command: 'chatSendMessage', payload: { files: [plan] } }` with a `File` named `plan.pdf`
- **THEN** every participant holding `chatRead` sees a message with `plan.pdf`, and Meet posts no reply

#### Scenario: Draft left alone

- **GIVEN** an embedded participant who typed `see you` and attached `notes.md` in the chat input without sending them
- **WHEN** the host calls `chatSendMessage({ files: [plan] })`
- **THEN** a message with `plan.pdf` alone is sent, and the input still holds `see you` and `notes.md`

#### Scenario: File to the moderators chat

- **GIVEN** an embedded moderator holding `chatRead`, `chatWrite` and `fileShare`, with a speaker in the meeting
- **WHEN** the host calls `chatSendMessage({ files: [plan], channel: 'moderators' })`
- **THEN** the other moderators see `plan.pdf` in the moderators chat and the speaker does not receive it

### Requirement: Files the chatSendMessage command refuses

A `chatSendMessage` command with more than 10 files, an entry that is not a `File`, or a file empty, over `MEET_FILE_MAX_SIZE_MB` or out of `MEET_FILE_ALLOWED_TYPES` SHALL fail with `invalid_parameters` before anything uploads, send nothing and log a console warning.

#### Scenario: One file too large

- **GIVEN** a deployment with the default limits and an embedded participant holding `chatWrite` and `fileShare`
- **WHEN** the host calls `chatSendMessage({ text: 'both', files: [plan, demo] })` with `plan.pdf` of 4 MB and `demo.mov` of 180 MB
- **THEN** the promise resolves with `error.code` `invalid_parameters`, the console warns, nothing uploads and nobody receives a message

#### Scenario: Eleven files

- **WHEN** the host calls `chatSendMessage` with 11 files
- **THEN** the promise resolves with `error.code` `invalid_parameters` and nobody receives a message

#### Scenario: Not a File

- **WHEN** the host calls `chatSendMessage({ files: ['plan.pdf'] })`
- **THEN** the promise resolves with `error.code` `invalid_parameters` and nobody receives a message

### Requirement: Failures of the chatSendMessage command while sending files

A `chatSendMessage` command with files SHALL wait for its uploads however long they take, and when it fails SHALL send nothing, discard what it uploaded and log a console warning: `invalid_parameters` for content the server finds does not match its type, `permission_denied` without `fileShare`, `not_available` with `config.file.enabled` `false`, and `failed` past the participant's 10 unsent files or with the storage, the media server or the connection unavailable.

#### Scenario: Renamed program

- **WHEN** the host calls `chatSendMessage` with `notes.md` and a Windows program renamed to `report.pdf`
- **THEN** the promise resolves with `error.code` `invalid_parameters`, nobody receives a message and `notes.md` is not kept on the server

#### Scenario: Without fileShare

- **GIVEN** an embedded participant holding `chatRead` and `chatWrite` but not `fileShare`
- **WHEN** the host calls `chatSendMessage({ text: 'here', files: [plan] })`
- **THEN** the promise resolves with `error.code` `permission_denied` and nobody receives a message

#### Scenario: Files off in the room

- **GIVEN** an embedded participant holding `fileShare` in a room with `config.file.enabled` `false`
- **WHEN** the host calls `chatSendMessage({ files: [plan] })`
- **THEN** the promise resolves with `error.code` `not_available` and nobody receives a message

#### Scenario: Unsent files of the input

- **GIVEN** an embedded participant with 9 files attached in the chat input and not sent
- **WHEN** the host calls `chatSendMessage` with 2 files
- **THEN** the promise resolves with `error.code` `failed`, nobody receives a message and the 9 files stay in the input

#### Scenario: Storage unavailable

- **GIVEN** a deployment whose storage does not answer
- **WHEN** the host calls `chatSendMessage({ files: [plan] })`
- **THEN** the promise resolves with `error.code` `failed` and nobody receives a message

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

`chatBulkDownloadFiles` (`GET /api/v1/rooms/{roomId}/chat/files/download?fileIds=…`) SHALL answer the callers allowed to manage the room (`rooms`) with a `files.zip` attachment holding, each under its name and no two under the same one, the requested files that `fileDownload` would serve them. It SHALL answer `400` when none of them is a file the caller may download, and SHALL leave out a file whose content the storage fails to give, as `recordingBulkDownload` does.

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
