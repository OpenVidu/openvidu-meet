# chat-files Delta

## MODIFIED Requirements

### Requirement: Downloading a file

`fileDownload` SHALL serve a sent file under its name (`200`, or `206` for a `Range` and `416` for one outside it) to a room member token with `chatRead` of a participant in the meeting who reads the chat it was sent to, and to the API key in its `X-API-KEY` header for any file of the room, of any meeting and either chat, whatever `chat.history` says, except one of an encrypted meeting while it runs (`403`); once that meeting ends its files are deleted (`404`). Any other credential SHALL get `401`, and a participant who may not read it `403`. A file of an encrypted meeting SHALL be served as Meet stores it, encrypted, under its `fileId` as name and with type `application/octet-stream`; the download button SHALL save it decrypted, under the name the message carries. A file that does not exist, was deleted or is not sent yet, and for a participant one of an earlier meeting their history does not show, SHALL get `404`, and any `503` while the storage or the media server is unavailable.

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

- **WHEN** an administrator's access token calls `fileDownload`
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
