## MODIFIED Requirements

### Requirement: Downloading a file

`fileDownload` (`GET /api/v1/rooms/{roomId}/chat/files/{fileId}`) SHALL serve a sent file under its name (`200`, or `206` for a `Range` and `416` for one outside it) to a room member token with `chatRead` of a participant in the meeting who reads the chat it was sent to, and to the API key in its `X-API-KEY` header for any file of the room, of any meeting and either chat, whatever `chat.history` says, except one of an encrypted meeting while it runs (`403`); once that meeting ends its files are deleted (`404`). Any other credential SHALL get `401`, and a participant who may not read it `403`. A file of an encrypted meeting SHALL be served as Meet stores it, encrypted, under its `fileId` as name and with type `application/octet-stream`; the download button SHALL save it decrypted, under the name the message carries. A file that does not exist, was deleted or is not sent yet, and for a participant one of an earlier meeting their history does not show, SHALL get `404`, and any `503` while the storage or the media server is unavailable.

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

#### Scenario: Former path

- **WHEN** an integrator calls `GET /api/v1/rooms/{roomId}/files/{fileId}` with the API key for a sent file
- **THEN** the request answers 404

### Requirement: Deleting a message deletes its files

Deleting a message (`meeting-chat`) SHALL remove its cards for everyone and delete its files, in any room: from then on `fileDownload` answers `404`. Only who may delete the message, the integrator through the REST API included, may have its files deleted. A file that cannot be deleted from the storage at that moment SHALL stop being served at once and be deleted later. In a room that does not save its chat, files whose deletion does not reach the server SHALL be deleted when the meeting ends.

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

### Requirement: Files in chat messages for integrators

A chat message with files SHALL carry `files`, one `{ fileId, name, mimeType, size }` per file in order, wherever it is served: the `chatMessageReceived` and `chatMessageUpdated` webhooks and embedded events and the history, `chatListMessages` of the REST API included. Its `text` SHALL be `""` when it has none or holds only whitespace. A message without files, a deleted one included, SHALL carry no `files`. In a stored message the server SHALL write `files` from what was uploaded, not from what the sender's client says.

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
