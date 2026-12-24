# Proposal

## Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                  | Taken by                                                                                       |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | `MeetChatMessage.participant` is renamed `sender`; a system message keeps `sender.type` `system`.                                                                                                                                                                                                         | User, 2026-12-23                                                                               |
| 2   | `chatMessageReactionsChanged`, webhook and embedded event, carries the whole `MeetChatMessage`, like the other three chat events; `MeetChatMessageReactionsChangedPayload` is removed.                                                                                                                    | User, 2026-12-23                                                                               |
| 3   | The REST `operationId` `chatSendMessage` becomes `chatSendSystemMessage`; the embedded command `chatSendMessage` keeps its name.                                                                                                                                                                          | User, 2026-12-23                                                                               |
| 4   | The API key gets `GET /api/v1/rooms/{roomId}/chat/messages` (history) and `DELETE /api/v1/rooms/{roomId}/chat/messages/{messageId}`.                                                                                                                                                                      | User, 2026-12-23                                                                               |
| 5   | The history serves every stored message of the room, newest first, deleted ones included, whatever `config.chat.history` says; optional filters `channel` (both chats without it) and `meetingId`; paginated with `maxItems` and `nextPageToken`.                                                         | User, 2026-12-23                                                                               |
| 6   | The API key deletes any stored message, system ones too, with a meeting running or not; participants in a running meeting see it deleted at once; it answers `200` with the deleted message, sends `chatMessageDeleted`, and `404` for a message that is not stored (a room that does not save its chat). | User, 2026-12-23                                                                               |
| 7   | A deletion through the API leaves `deletedBy` `{ type: 'system' }`, and the chat shows such a message as "Message deleted", naming nobody.                                                                                                                                                                | User, 2026-12-23                                                                               |
| 8   | Chat files follow the chat routes: download moves from `/api/v1/rooms/{roomId}/files/{fileId}` to `/api/v1/rooms/{roomId}/chat/files/{fileId}` without an alias; uploads go to `/meetings/{roomId}/chat/files`.                                                                                           | User, 2026-12-23                                                                               |
| 9   | `MeetChatFile.sizeBytes` is renamed `size`, the name `MeetRecording` uses.                                                                                                                                                                                                                                | User, 2026-12-23                                                                               |
| 10  | `chatReactToMessage({ messageId, reaction, remove })` is replaced by `chatAddReaction({ messageId, reaction })` and `chatRemoveReaction({ messageId, reaction })`, verb before object as the naming charter asks.                                                                                         | User, 2026-12-23                                                                               |
| 11  | The chat with everyone keeps `channel` `all`, and the mention of everyone becomes `@all` with mention `type` `all`, replacing `@meeting` / `meeting`; the reserved participant name becomes `all`.                                                                                                        | User, 2026-12-23                                                                               |
| 12  | Listing chat files and deleting a single file (`GET /rooms/{roomId}/chat/files`, `DELETE …/chat/files/{fileId}`) belong to the next change, the console's shared files tab.                                                                                                                               | User, 2026-12-23                                                                               |
| 13  | Everything renamed here is unreleased (only `config.chat.enabled`, `chatRead` and `chatWrite` shipped, in 3.10.0), so nothing gets a deprecated alias and stored chat data gets no migration.                                                                                                             | User, 2026-12-11 (rename unreleased drift without aliases or migrations), confirmed 2026-12-23 |
| 14  | The public deletion's `operationId` is `chatDeleteMessage`, the string of the embedded command: the action is the same and only who is recorded as deleting changes.                                                                                                                                      | User, 2026-12-23                                                                               |
| 15  | The public history's `operationId` is `chatListMessages`; the participants' internal history becomes `chatListMeetingMessages`.                                                                                                                                                                           | User, 2026-12-23                                                                               |

## Why

The chat contract of 3.11.0 grew over five phases and drifted: a system message's sender is called a
`participant`, one of four chat events carries a different payload, the REST operation and the embedded
command that send messages share a name but not a behavior, the integrator cannot read or moderate what it
receives through webhooks, and file routes and fields do not follow the chat's. 3.11.0 is not released, so
this is the last moment to fix it without deprecations.

## What Changes

- **BREAKING (unreleased)** `MeetChatMessage.participant` → `sender` in the REST response, the four chat
  webhooks and the four chat embedded events.
- **BREAKING (unreleased)** `chatMessageReactionsChanged` carries `MeetChatMessage`.
- **BREAKING (unreleased)** REST `operationId` `chatSendMessage` → `chatSendSystemMessage` (path and body
  unchanged).
- New `GET /api/v1/rooms/{roomId}/chat/messages` and `DELETE /api/v1/rooms/{roomId}/chat/messages/{messageId}`,
  API key only.
- New `deletedBy.type` value `system` and the chat line "Message deleted".
- **BREAKING (unreleased)** `fileDownload` moves to `/api/v1/rooms/{roomId}/chat/files/{fileId}`.
- **BREAKING (unreleased)** `MeetChatFile.sizeBytes` → `size`.
- **BREAKING (unreleased)** embedded command `chatReactToMessage` → `chatAddReaction` and `chatRemoveReaction`.
- **BREAKING (unreleased)** `@meeting` → `@all`, mention `type` `meeting` → `all`, reserved name `meeting` →
  `all`, in the chat input, the commands' text and the payloads.

Follows: the console's shared files tab (list, preview, download and delete chat files of a room), designed
on the canvas "Consola: ficheros compartidos de la room", which adds `GET /rooms/{roomId}/chat/files` and
`DELETE /rooms/{roomId}/chat/files/{fileId}`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: sender field, the reactions event payload, the REST operation's name, the history and
  deletion operations, how a message deleted by the server shows, the reaction commands and `@all`.
- `chat-files`: the download path and the `size` field.
- `embedded-api`: the command catalogue lists `chatAddReaction` and `chatRemoveReaction`.
- `meetings`: the reserved participant name is `all`.
- `room-members`: the reserved member name is `all`.
- `users`: `meeting` is no longer a reserved `userId`.

## Assumptions

- The history items are `MeetChatMessage` as webhooks carry them, without the panel's "Former member" mark.
- `maxItems` defaults to 10 and accepts 1 to 100, and a bad `nextPageToken` answers `400`, as the other
  public list operations.
- The internal file routes (send, preview, delete of a message's files) move under `/meetings/{roomId}/chat/files`
  with the upload, and the participants' file list stays at `/meetings/{roomId}/chat/files`.
- A room whose current config does not save its chat (chat off, `chat.persist` false or encryption on) answers an empty history and `404` to a deletion, even for messages it stored earlier, as `Saved messages are deleted only with their room` already says.
- `all` becomes the reserved display name of members and participants; a `userId` cannot be `all` (5 characters at least), so `userCreate` stops reserving `meeting`.
- Uploads keep their limits and the stored files are not moved: only the route changes.

## Impact

- **REST API** (public): renamed `operationId`, two new operations, moved `fileDownload` path, renamed
  fields; no aliases (unreleased).
- **Webhooks**: `sender` and `size` in the four chat webhooks; `chatMessageReactionsChanged` payload.
- **Embedded API**: `sender` and `size` in the four chat events; `chatAddReaction` and `chatRemoveReaction`
  replace `chatReactToMessage`; `@all`. The embedded API contract test and the testapp controls change.
- **Meeting UI**: the mention list offers `@all`; "Message deleted" for a message the server deleted.
- **Console UI**: none.
- **Deployment configuration**: none.
- **Stored data**: chat messages and files in MongoDB rename `participant` and `sizeBytes`, with no migration
  (decision 13).
- **openvidu.io** (`next`): `docs/meet/features/meetings/chat.md` (`@all`, deletion by the API),
  `docs/meet/embedded/reference/webhooks.md`, `docs/meet/embedded/reference/webcomponent.md` (`@meeting`), the REST reference `docs/meet/embedded/reference/api.html` and the
  embedded reference `shared/meet/webcomponent/{commands,events}.md`, regenerated.
- **Deltas**: 6 capabilities.
