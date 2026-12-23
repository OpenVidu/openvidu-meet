# Proposal

## Decisions

Fifth and last of the five changes of phase 4 (files) of the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose screens are the canvas
https://claude.ai/artifact/DyqWRDZdZYkVv1STYGoZqN. All of them were taken by the user: those of the deck on 2026-12-16 and
2026-12-17, and those of the three rounds below on 2026-12-18.

Product:

- The `chatSendMessage` embedded command also sends files: a message carries text and files at once, as on the screen,
  and the command returns the message created (slide `f4-comando-decidir`).
- Downloading with the API key waits for this change (round 1, answer 3, of `chat-file-sharing`, 2026-12-17).

Public contracts:

- `chatSendMessage` takes `files?: File[]` beside `text?` and `channel?` (slide `f4-comando-decidir`); `replyTo` stays.
  `text` becomes optional, which loosens the payload additively.
- `fileDownload` accepts the API key (round 1, answer 3, of `chat-file-sharing`; round 5, answers 1 and 2).

Architecture: none new. The command uploads through the path the chat input already uses.

Round 1 (the user, accepting the recommended option, 2026-12-18):

-   1. A file of an encrypted meeting is refused to the API key with `403`.

Round 2 (the user, accepting every recommended option, 2026-12-18):

-   1. Nothing else opens to integrators in this phase: no public list of files, no files in the system messages of the
       REST `chatSendMessage`, and previews stay internal.

Round 5 (the user, accepting every recommended option, 2026-12-18):

-   1. Besides the room member token, `fileDownload` accepts the API key alone, in its `X-API-KEY` header. User access
       tokens stay refused with `401`: no screen of the console shows a chat or its files.
-   2. The API key reaches every file sent in the room and not deleted, of any meeting and either chat, whatever
       `chat.history` says. A file of an encrypted meeting answers `403` (round 1), told from the metadata of the
       meeting in progress as `chat-file-encryption` designs it, with no stored flag; once such a meeting ends its files
       are deleted and answer `404`.
-   3. A file the command cannot send (over the size limit, of a type out of `MEET_FILE_ALLOWED_TYPES`, empty, not a
       `File`) or more than 10 files fail the whole command with `invalid_parameters` before anything uploads.
-   4. With nothing sent, every file the command uploaded discarded and a console warning: without `fileShare`,
       `permission_denied`; a room with `config.file.enabled` `false`, `not_available`; content the server finds does not
       match its type, `invalid_parameters`; the participant's limit of 10 files uploaded and not sent (which the files
       attached in the chat input share), an unavailable storage or media server and a lost connection, `failed`. The
       promise waits for the uploads however long they take.

## Assumptions

- The command leaves the chat input alone: the text typed and the files attached there stay, and the participant sees
  the message once it is sent, without its upload progress.
- Files sent by the command get their previews as attached ones do.
- In an iframe the host posts the `File` objects in `payload.files`, which `postMessage` copies; a `Blob` without a name
  is not a `File` and is refused (round 5, answer 3).
- In an encrypted meeting the command encrypts its files as attaching does (`chat-file-encryption`), since it sends
  "exactly as if they typed it".

## Why

An integrator that embeds Meet can send a message on behalf of its participant, but not the document the conversation is
about, and it receives the `fileId` of every file shared in the chat with no way to fetch it from its backend to keep it
or index it. This change closes both, so the files of the chat reach the host application as their messages already do.

## What Changes

- **Command.** `chatSendMessage` takes `files`, sends them with or without text, and resolves with the message, its
  `files` included. The webcomponent passes the host's `File` objects; an iframe receives them in its `payload`.
- **Download.** `fileDownload` accepts the API key for every sent, not deleted file of the room, and answers `403` to it
  for a file of an encrypted meeting.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-files`: the files of the `chatSendMessage` command and its failures, and the download with the API key.
- `meeting-chat`: `chatSendMessage` sends text, files or both, and fails without either.

`embedded-api` was read: its catalogue, result codes and execution rules hold for the command as they are. `webhooks`,
`permissions` and `room-members` were read: what they say stays true.

## Size

Two spec deltas: `chatSendMessage` in `meeting-chat`, and in `chat-files` three requirements added and `Downloading a
file` modified. The work is in the embedded command service and the iframe bridge, and
small on the server (one more credential on one route).

## Impact

- **Embedded API**: `chatSendMessage` payload gains `files?: File[]` and its `text` becomes optional, in
  `meet-ce/typings/src/embedded/commands.ts` with its TSDoc and errors. Additive.
- **Public REST API**: `fileDownload` (`meet-ce/backend/openapi/rooms/rooms.yaml`) gains the `apiKeyHeader` security
  scheme and a `403` for a file of an encrypted meeting. Additive.
- **Meeting UI** (`shared-meet-components`): no new screen; the command reuses the upload, preview and send of the chat
  input.
- **Not reached**: webhooks, embedded events, console UI, deployment configuration, persisted data, PRO seams.
- **Depends on** `chat-file-encryption`, which says how the server tells a file of an encrypted meeting.
- **openvidu.io** (`next`): the embedded API reference regenerated (`shared/meet/webcomponent/commands.md`), the REST API
  reference regenerated (`docs/meet/embedded/reference/api.html`), `docs/meet/features/meetings/chat.md` (sending files
  from the host and downloading them with the API key) and `docs/meet/embedded/reference/webhooks.md` (the `fileId` of
  `files` can be downloaded with the API key).
