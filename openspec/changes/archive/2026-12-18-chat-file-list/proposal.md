# Proposal

## Decisions

Fourth of the five changes of phase 4 (files) of the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose screens are the canvas
https://claude.ai/artifact/DyqWRDZdZYkVv1STYGoZqN. All of them were taken by the user: those of the deck on 2026-12-16 and
2026-12-17, and those of rounds 2 and 4 below on 2026-12-18.

Product:

- Every file shared in a chat is in a list opened from the header of that chat, newest first. Selecting one opens it when
  the viewer can show it, and its arrow downloads it (slide `f4-compartidos`).
- The list is filtered by type: documents, images or multimedia (slide `f4-filtros`).
- In rooms that save the chat, the list holds every file that person can see in the history, even of messages not loaded
  yet (slide `f4-compartidos-decidir`).

Public contracts: none. The list is part of the meeting interface; integrators get no list (round 2 of
`chat-file-integration`, 2026-12-18).

Architecture: a new internal endpoint over the stored messages (round 4, answer 1).

Round 2 (the user, accepting every recommended option, 2026-12-18):

-   1. The list has no search by name, only the filters.
-   2. An item of the list does not lead to its message in the chat.
-   3. In an encrypted meeting there is a list, built from the messages that participant received and decrypted in the
       meeting.

Round 4 (the user, accepting every recommended option, 2026-12-18):

-   1. The list of a room that saves its chat comes from a new internal `GET /internal-api/v1/meetings/{roomId}/chat/files`,
       beside `chatListMessages` and with its checks, taking `channel`, `type` (`documents`, `images` or `multimedia`,
       absent for all), `maxItems` and `nextPageToken`. It reads the stored, not deleted messages that carry files in the
       window `chatListMessages` uses, one entry per file, newest message first and the files of a message in the order
       they were attached, filtered by type on the server, 30 per page. Two partial indexes of the chat collection, the two
       the history uses restricted to messages with files, are built at startup by the index sync; no stored field, no
       migration. Rejected: the same endpoint over the file records, which needs a new stored field, and the browser
       reading the whole history.
-   2. The viewer opened from the list shows that file alone, without arrows or "2 of 5", and closing it returns to the
       list.
-   3. A chat offers the list while the room has `config.file.enabled` `true`; a list without files says so.

## Assumptions

- Each item shows a badge with the file's extension, its name, the sender's name, the time of its message (with the date
  when the message is not of today) and its size, and a download button, as the screen of slide `f4-compartidos` draws
  it. The header reads "Shared files".
- The filters follow the screen of slide `f4-filtros`: All, Documents (`pdf`, `md`, `txt`, `csv`, `docx`, `xlsx`, `pptx`,
  `odt`, `ods`, `odp`), Images (`png`, `jpg`, `jpeg`, `gif`, `webp`) and Multimedia (`mp4`, `webm`, `mov`, `mp3`, `m4a`,
  `ogg`, `wav`), chosen by the file's `mimeType`. ZIP and the types a deployment adds that Meet does not know are only
  in All, as `entrevistas.zip` is on the screens.
- The foot of the list says "Kept while their message is kept" where the chat is saved, as the screen does, and "Deleted
  when the meeting ends" where it is not.
- Video and audio, which the viewer does not show, are only downloaded from the list: they play in their message.
- In a room that saves its chat with `chat.history` `none`, the history shows nothing earlier, so the list holds the files
  of the messages received in the meeting, as in a room that does not save.
- The list follows the chat while open: a file sent appears at its top and one whose message is deleted leaves it.
- The list loads more files as it is scrolled, as the history does, and says when it cannot load them.

## Why

A meeting that shares a dozen files buries them among the messages: finding "the PDF Marcos sent" means scrolling the
chat and, in a room that keeps its history, loading earlier meetings page by page. A list per chat brings every file
together, with a filter for what the participant is looking for.

## What Changes

- **List.** The header of each chat gains a button that opens its shared files, newest first, each with its badge, name,
  sender, time and size; selecting one opens the viewer when it can show it, and its arrow downloads it.
- **Filters.** All, Documents, Images and Multimedia above the list.
- **Contents.** Where the chat is saved and the history shows earlier messages, the list holds every file of the history
  the participant can see, loaded from the server as it is scrolled; elsewhere, and in encrypted meetings, the files of
  the messages the participant received in the meeting. The moderators chat has its own list, only for moderators.
- **Server.** A new internal endpoint serves the files of a chat's history to the participants who read it.

No public contract changes: no new field, endpoint, webhook, event, command, permission, room setting or environment
variable.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-files`: the list of shared files, its filters, what it holds in each kind of room, who the server serves it to,
  and the viewer opened from it.

`meeting-chat` was read: the header of a chat gains a button, which `chat-files` owns, and nothing it says changes.
`embedded-api`, `webhooks` and `permissions` were read: what they say stays true.

## Size

One spec delta: five requirements added to `chat-files` and `File viewer` modified. The work is in the meeting interface
(the button, the list, its filters and its merging of loaded and live messages) and small on the server (one internal
endpoint and two indexes).

## Impact

- **Meeting UI** (`shared-meet-components`): a button in the header of each chat, the list panel with its filters, and
  new translations in every locale.
- **Internal REST API** (`meet-ce/backend/openapi/meetings/internal/`): `GET /internal-api/v1/meetings/{roomId}/chat/files`.
- **Data**: no persisted field changes; two partial indexes of the chat collection, built by the index sync at startup.
- **Not reached**: public REST API, webhooks, embedded API, console UI, deployment configuration, PRO seams.
- **Depends on** `chat-file-encryption`, which gives encrypted meetings their files, for the list of an encrypted meeting.
- **openvidu.io** (`next`): `docs/meet/features/meetings/chat.md` (the list and its filters). No other page changes.
