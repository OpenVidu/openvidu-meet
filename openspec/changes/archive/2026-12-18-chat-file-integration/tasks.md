# Tasks

Starts from `spec/chat-file-previews`, after `chat-file-encryption` (which says how a meeting is told encrypted and how
an encrypted file uploads) and `chat-file-list`; rebase onto `main` once those are merged.

## 1. Typings (main session)

- [x] 1.1 `chatSendMessage` payload with `text?` and `files?: File[]`, and the TSDoc of `CHAT_SEND_MESSAGE` and of its
      payload with the new failures and the wait for uploads (design D1); the embedded API contract test
      (`meet-ce/backend/tests/unit/typings/embedded-api-contract.test.ts`) checked: no new name or code

## 2. Backend: download with the API key

- [x] 2.1 `fileDownload` with `apiKeyValidator`, `chatRead` only for a room member token, and `FileService` serving the
      API key as design D3 says; OpenAPI of `fileDownload` in `meet-ce/backend/openapi/rooms/rooms.yaml` (`apiKeyHeader`,
      the `403`, what each credential reaches); `tests/integration/api/rooms/files.test.ts`: every scenario of
      "Downloading a file" with the API key (a webhook's `fileId`, an earlier meeting outside the history, the moderators
      chat, an encrypted meeting, an ended meeting that did not save, a meeting that ends between the webhook and
      `kept` that still answers `200`, a user access token, a `Range` request), and the room member token scenarios
      unchanged. Before implementing, the MODIFIED "Downloading a file" of this change is rebased on the text
      `chat-file-encryption` archives, which its own review may still edit

## 3. Frontend: the command

- [x] 3.1 The checks of size, type and emptiness shared by `attachFiles` and the command, and `ChatService.sendFiles`
      (design D2); Karma specs in `chat.service.spec.ts` for files sent in order with their previews, a preview that
      fails, an upload that fails and discards the others, a send that fails, and the draft left alone
- [x] 3.2 `EmbeddedCommandService.chatSendMessage` with files and the codes of round 5, and the iframe bridge, which
      passes the whole payload, covered by a spec with a `File` in `payload.files`; Karma specs in `embedded-command.service.spec.ts` for every scenario of "Files the chatSendMessage command
      refuses" and "Failures of the chatSendMessage command while sending files", and "Neither text nor files" A Karma spec covers a renamed program in an encrypted meeting failing with `invalid_parameters`.
- [x] 3.3 The testapp's commands panel (`testapp/src/app/components/commands-panel/`) gains a file input for
      `chatSendMessage`; `meet-ce/frontend/webcomponent/tests/e2e/commands.test.ts` and `command-results.test.ts`: a
      message with text and a file seen by another participant, `data.files` in the result and in `chatMessageReceived`,
      files only, the moderators chat, the draft left alone, a file too large and a participant without `fileShare`;
      the iframe sends a `File` in `payload.files`. The whole specs pass on a stack started with `--testapp`

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`: the files of the unreleased 3.11.0 are not released yet, so the existing "Chat files" entry
      under Integration gains the `files` of the `chatSendMessage` command and the API key on `fileDownload` (which then
      no longer reads "room member token" alone); nothing for UI or Deployment
- [x] 4.2 Regenerate the embedded API reference: `./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet` (absolute
      path of the sibling checkout from the worktree), which rewrites `shared/meet/webcomponent/commands.md`
- [x] 4.3 Regenerate the REST API reference: `./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html`
- [x] 4.4 openvidu.io (`next`) `docs/meet/features/meetings/chat.md`: sending files from the host with `chatSendMessage`
      and downloading them with the API key, and that a file of an encrypted meeting is refused to it
- [x] 4.5 openvidu.io (`next`) `docs/meet/embedded/reference/webhooks.md`: the `fileId` of `files` downloads with
      `fileDownload` and the API key

## Workflow follow-up

- `./meet.sh verify`, `refactorer`, the tests of `./meet.sh affected`, `change-reviewer`.
- `/opsx:archive` inside the pull request, then `./meet.sh verify --only openspec --all`.
