# Tasks

Starts from `spec/chat-file-previews`, after `chat-file-encryption`, which gives encrypted meetings their files; rebase
onto `main` once those are merged.

## 1. Typings (main session)

- [x] 1.1 `MeetChatFileType` and its `mimeType` groups, and `MeetChatFileEntry` and the page of the endpoint, internal and
      with their TSDoc, in `meet-ce/typings/src/chat.ts` (design D1 and D2); a unit test of the groups against the
      backend's type table, so a known extension never falls out of its group

## 2. Backend: the endpoint

- [x] 2.1 The two partial indexes of the chat message schema and `ChatMessageRepository.findFiles` (design D2 and D3);
      `tests/unit/repositories/chat-message.repository.test.ts`: order, file order within a message, the type filter,
      deleted messages left out, a page boundary inside a message, a foreign token, and an `explain` that uses a
      partial index
- [x] 2.2 `ChatHistoryService.listFiles` sharing the checks of `listMessages`, the validator, the route and the internal
      OpenAPI (`openapi/meetings/internal/meetings.yaml` and `openvidu-meet-internal-api.yaml`);
      `tests/unit/services/chat-history.service.test.ts` for each `chat.history`, and
      `tests/integration/api/meetings/chat-messages.test.ts` (or a sibling `chat-files-list.test.ts`): every scenario of
      "What the list holds" the server answers and of "The server serves a chat's files only to its readers", a file of
      an earlier meeting with `all_meetings` and with `current_meeting`, and a page read through another replica

## 3. Frontend: the list

- [x] 3.1 `ChatFileListService` (design D4) with its two sources and the live merge; Karma specs for a saved chat with
      unloaded files, `none`, a room that does not save, an encrypted meeting, a deletion, the live deletion of a message
      the panel has not loaded (which also closes its viewer), a new file, the filter that reloads and a page that fails
      (`503`)
- [x] 3.2 `ChatFileListComponent`, the header button while `config.file.enabled`, the chips, the items, the empty states,
      the foot ("Kept while their message is kept", "Deleted when the meeting ends"), closing on losing the chat, and the
      download of a file of an encrypted meeting saved decrypted under its name;
      texts in every locale; Karma specs for "List of shared files" and "Filters of the list"
- [x] 3.3 The viewer's second source (design D5); Karma specs for "Opened from the list" and "Opened from the list for a
      message not loaded", and the existing viewer specs unchanged
- [x] 3.4 `meet-ce/frontend/e2e/chat-files.test.ts`: the list of a saved room holding a file of a message not loaded, the
      filters, opening a PDF from the list and closing back to it, downloading from it, a file sent and a message
      deleted with the list open, and the moderators chat's own list; the whole spec passes on a stack

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`: the files of the unreleased 3.11.0 are not released yet, so the list and its filters join the
      existing "Chat files" entry under UI; nothing for Integration or Deployment
- [x] 4.2 openvidu.io (`next`) `docs/meet/features/meetings/chat.md`: the list of shared files, its filters and what it
      holds in each kind of room. The screenshots of the chat panel are listed as stale for the release

## Workflow follow-up

- `./meet.sh verify`, `refactorer`, the tests of `./meet.sh affected`, `change-reviewer`.
- `/opsx:archive` inside the pull request, then `./meet.sh verify --only openspec --all`.
