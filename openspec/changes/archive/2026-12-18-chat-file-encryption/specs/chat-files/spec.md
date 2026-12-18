## MODIFIED Requirements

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

### Requirement: Downloading a file

`fileDownload` SHALL serve a sent file under its name (`200`, or `206` for a `Range` and `416` for one outside it) only to a room member token with `chatRead` of a participant in the meeting who reads the chat it was sent to (`401` without a valid token, `403` otherwise). A file of an encrypted meeting SHALL be served as Meet stores it, encrypted, under its `fileId` as name and with type `application/octet-stream`; the download button SHALL save it decrypted, under the name the message carries. A file that does not exist, was deleted, is not sent yet, or is of an earlier meeting whose history the room does not serve SHALL get `404`, and any of them `503` while the storage or the media server is unavailable.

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

- **WHEN** an integrator calls `fileDownload` with the API key
- **THEN** the server answers `401`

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

## ADDED Requirements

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
