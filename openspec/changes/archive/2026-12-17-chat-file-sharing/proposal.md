# Proposal

## Decisions

First of the five changes of phase 4 (files) of the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose screens are the canvas
https://claude.ai/artifact/DyqWRDZdZYkVv1STYGoZqN. All of them were taken by the user: those of the deck on 2026-12-16 and
2026-12-17, and those of the two rounds below on 2026-12-17.

Product:

- A message carries files, with text or without it; they are attached with a button, pasted or dropped (slides
  `f4-adjuntar` and `f4-arrastrar`). It is sent once every file has uploaded (slide `f4-subida-decidir`).
- 50 MB per file, 10 files per message and a list of allowed types. The deployment sets size and types; there is no limit
  per room (slides `f4-limites` and `f4-concesion-disco`). A refused file says why and the others are sent.
- Sharing needs `fileShare`, which moderators and speakers hold by default and which has no effect without `chatWrite`.
  Who reads the chat downloads its files (slides `f4-sin-permiso` and `f4-permiso`).
- `config.file.enabled` is `true` in new rooms and `false` in those that exist (slides `f4-sala` and `f4-ajuste`).
- The moderators chat has files of its own, only for moderators (slide `f4-moderadores`).
- Deleting a message deletes its files, and editing it changes only its text (slide `f4-borrado`).
- In a room that does not save its chat, and for a file never sent, files last until the meeting ends (slides
  `f4-no-guarda` and `f4-vida`).
- Until the third change an encrypted meeting offers no files (slide `f4-reparto-decidir`).

Public contracts:

- `files` in the chat message, with `fileId`, `name`, `mimeType` and `sizeBytes`; no new webhook or event (slide
  `f4-contratos`).
- `GET /rooms/{roomId}/files/{fileId}`: `200`, `206` with `Range`, `404` when missing or deleted (slides `f4-rest-decidir`
  and `f4-descarga`).
- `MEET_FILE_MAX_SIZE_MB` and `MEET_FILE_ALLOWED_TYPES`, as extensions (slide `f4-despliegue-decidir`).

Architecture:

- The content streams through Meet to the object storage of the recordings and back, with no signed URL (slide
  `f4-camino-decidir`). Only the message travels through the media server (slide `f4-por-que-http`).
- A collection of its own in MongoDB holds the record of each file; the content goes to the object storage (slide
  `f4-datos-decidir`).
- The type is checked by extension and by content (slide `f4-tipos-decidir`).
- A periodic task deletes what a replica that stops leaves behind (slide `f4-vida`).

Round 1 (the user, accepting every recommended option):

-   1. `fileShare` is granted to both roles and to every member of the rooms that exist; nothing changes there until the
       room turns files on.
-   2. Default types: `pdf, md, txt, csv, docx, xlsx, pptx, odt, ods, odp, zip, png, jpg, jpeg, gif, webp, mp4, webm, mov,
mp3, m4a, ogg, wav`. `svg`, `html` and the old Office formats stay out. A type the deployment adds and Meet does not
       know is checked by its extension alone.
-   3. `files` appears in the webhooks and events in this change; the command and the API key wait for the fifth.
-   4. In this change only who is in the meeting and can read that chat downloads, at the definitive path.
-   5. An encrypted room keeps its `config.file.enabled`, offers no files, refuses uploads, and the wizard says it is not
       available yet with encryption.
-   6. At most 10 files per participant uploaded and not sent.

Round 2 (the user, accepting every recommended option):

-   1. One change, as an exception to the limit of 10 spec deltas (see "Size").
-   2. Meet does not start with an invalid `MEET_FILE_MAX_SIZE_MB` or `MEET_FILE_ALLOWED_TYPES`, and names the variable.
-   3. Where text stands for a message, one without text shows the name of its first file and how many more. Its menu has
       no Copy, it can be given text by editing it, and an edit never leaves a message blank. A failed upload offers Retry
       and Remove.
-   4. A room that turns files off keeps serving those it already had.
-   5. The content is checked with a small table of Meet's own, without a new dependency.

### Size

29 spec deltas: 13 of the new capability, 4 of the chat and 12 that only adjust a list, a number or a default of
`permissions`, `room-members`, `room-config` and `deployment`. Taking the permission and the setting out first would
leave toggles that do nothing, and what remained would still exceed 10.

## Assumptions

- `fileDownload` is the `operationId` of the download: `file` is already a registered module, and `recordingDownload` the
  precedent.
- An empty file is refused, with "This file is empty".
- A name over 255 bytes is shortened, keeping its extension, and a MB is 1,048,576 bytes.
- The card of this change has no preview and no Open button: both come with the second change.
- Texts in English follow the screens of the canvas, which are in Spanish.
- The requests of the meeting interface to upload, send and discard files are internal and have no compatibility promise.

## Why

People in a meeting need to hand over the document they are talking about, and today they leave for the mail or another
chat to do it. The chat already saves, replies, reacts and deletes, and Meet already has an object storage: a file can
live and die with the message that carries it.

## What Changes

- A participant with `fileShare` attaches up to 10 files to a message of either chat, and everyone who reads that chat
  sees their cards and downloads them.
- New permission `fileShare`, new room setting `config.file.enabled` and its toggles in the console.
- New environment variables for the size and the types.
- Chat messages carry `files` in the webhooks, the events and the history.
- Files are deleted with their message, with their room or at the end of the meeting, as the room saves its chat or not.

The changes that follow: 2, previews and the viewer; 3, encrypted rooms; 4, the list of files and its filters; 5,
integration (files in the `chatSendMessage` command and download with the API key).

## Capabilities

### New Capabilities

- `chat-files`: sharing, downloading and deleting the files of the chat, with its setting, its limits and its contract.

### Modified Capabilities

- `permissions`: `fileShare`, its defaults and its value in older data.
- `room-members`: the `fileShare` toggle of the member form.
- `room-config`: `file` among the features of a room.
- `deployment`: the body limit leaves out uploads, the storage also holds chat files, and their clean-up is one more
  scheduled task.
- `meeting-chat`: a message without text when it has files, Copy only on text, and what the chat says when it is not saved.

`webhooks`, `embedded-api`, `rooms`, `recordings` and `embedded-distribution` were read: what they say stays true.

## Impact

- Meeting UI: the chat input, the message card, the list of chats and the quotes.
- Console UI: "Share files" in the Meeting step, and `fileShare` in the Room Access step and the member form.
- REST API: `fileDownload`, `config.file` and `fileShare`. Additive.
- Webhooks and embedded events: `files` in the chat message. Additive, but `text` can now be `""` in a message that is not
  deleted, which the changelog says.
- Embedded commands: none. `chatSendMessage` still needs text.
- Deployment: two optional variables. The object storage grows with what is shared, with no limit per room.
- Persisted data: a new collection, `config.file` in rooms, `fileShare` in rooms and members, and the files of a stored
  message. Forward-only migrations of rooms, members and chat messages.
- Depends on openvidu-meet pull requests 330 and 333 and, through them, on OpenVidu/openvidu-livekit pull request 42.
- openvidu.io: `docs/meet/features/meetings/chat.md`, `docs/meet/features/meetings/configuration.md`,
  `docs/meet/features/meetings/e2e-encryption.md`, `docs/meet/features/rooms/access.md`,
  `docs/meet/embedded/reference/webhooks.md` and `docs/docs/self-hosting/configuration/reference.md`; the embedded API and
  REST API references are regenerated.
- PRO: no new seam. The upload, the download and the clean-up are injectable services, as the rest of the backend.
