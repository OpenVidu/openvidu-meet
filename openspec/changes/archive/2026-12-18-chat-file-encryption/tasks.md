# Tasks

Starts from `spec/chat-file-previews`, which this change needs; rebase onto `main` once that one is merged. The spike
commits no code, so the typings group is still the first group of code.

## 1. Spike (main session)

- [x] 1.1 Throwaway page against a running stack (design "Spike"): the derivation of D1 and the format of D2 round-trip
      in Chromium (Firefox and WebKit are not installed on the machine: a gap left to manual testing), and a moved, a swapped and a cut chunk fail; a PDF of 40 MB encrypted, uploaded
      and opened through a `PDFDataRangeTransport`, its first page drawn after `Range` requests that do not cover the
      file; a video of 50 MB decrypted to a `Blob` and played. The result is written under "Spike" in design.md; no
      spike code is committed

## 2. Typings (main session)

- [x] 2.1 `MEET_ENCRYPTED_FILE_CHUNK_BYTES`, `MEET_ENCRYPTED_FILE_HEADER_BYTES` and `encryptedFileSize(size)` in
      `meet-ce/typings/src/chat.ts` (design D2), with TSDoc that marks them internal. `fileExtensionOf`,
      `mimeTypeOfExtension`, `headMatchesExtension` (over a `Uint8Array`), `FILE_HEAD_BYTES` and `normalizeFileName`
      move there from `meet-ce/backend/src/helpers/file-type.helper.ts` (design D4); the backend imports them from the
      typings and the library's `fileExtensionOf` of `models/chat.model.ts` is replaced by the shared one;
      `./meet.sh build-typings`, and the backend unit tests of those helpers still pass

## 3. Backend

- [x] 3.1 `MeetRoomHelper.metadataSharesFiles` without the encryption condition and `MeetRoomHelper.metadataIsEncrypted`
      (design D3, D8); unit tests for both with chat, files and encryption on and off
- [x] 3.2 `FileService.upload` and `uploadPreview` in an encrypted meeting (design D3): the limit with
      `encryptedFileSize`, `413` naming `MEET_FILE_MAX_SIZE_MB`, no extension, head or image check, `name` = `fileId`
      and `application/octet-stream`; unit tests for a body at the limit plus overhead, one byte over it, a body named
      `installer.exe` that is accepted, a preview over `encryptedFileSize(PREVIEW_MAX_BYTES)` and one that is not an
      image and is accepted
- [x] 3.3 OpenAPI wording: `config.file.enabled` (`meet-ce/backend/openapi/rooms/schemas/meet-room-config.yaml`) and
      `fileDownload` (an encrypted file is served as stored, as `application/octet-stream` under its `fileId`). In the
      internal `rooms.yaml`: `X-File-Name` not required in an encrypted meeting (`:53-56`), the end-to-end-encryption-off
      condition of `fileUpload` (`:43-45`) and of `filePreviewUpload` (`:220-222`), the preview image check that does
      not apply in an encrypted meeting (`:207-212`), and `fileSend`'s sentence on name, type and size (`:127-129`);
      `pnpm run lint:api`
- [x] 3.4 `tests/integration/api/rooms/files.test.ts`, in an encrypted room: an upload without `X-File-Name` that is
      accepted and whose record and `send` answer hold the `fileId` as name and `application/octet-stream`; `413` one
      byte over the limit plus overhead; `403` with `config.file.enabled` `false`; a preview of 2 MB answered `413` and
      one from another participant `403`; `fileDownload` answering `200` with `application/octet-stream` and the `fileId`
      in `Content-Disposition`; every file of the meeting deleted when it ends; a file uploaded through one replica and
      served by another (scenarios of "Files of encrypted meetings", "Accepted files", "Previews are checked by the
      server" and "Downloading a file" of the delta)

## 4. Frontend: encryption and sending

- [x] 4.1 `ChatFileCryptoService` (design D1, D2): the meeting file key derived once per meeting from the passphrase of
      `MeetingUiConfigService`, the per-file key, `encrypt(file)` to a `Blob` read one chunk at a time, `decrypt` of a
      whole body and of chunk ranges, dropped on leave; Karma specs for the round-trip of sizes 1, 65,535, 65,536,
      65,537 and 3 chunks plus one byte, `encryptedFileSize` matching the output, a moved, a swapped, a cut and a
      truncated-header file failing, two files of the same content giving different bytes, another passphrase failing,
      and, with the additional data of design D2, another file of the same size and a preview served as its file
      failing
- [x] 4.2 `ChatService` and `ChatChannelState` in an encrypted meeting (design D3, D4): the attach gate of
      `domains/rooms/utils/features.utils.ts:20` without `&& !roomConfig.e2ee.enabled`, the attach button, paste and
      drop available, the browser checks of "Accepted files" before encrypting (the head of the file through
      `headMatchesExtension`), the encrypted file and preview uploaded, and the message carrying `normalizeFileName` of
      the name, `mimeTypeOfExtension` of its extension and the size, with the `fileId` of the server; Karma specs for a
      message sent with two files, a renamed program refused in the browser, `sales.csv` carrying `text/csv` whatever
      `File.type` says, limits that cannot be read uploading nothing and offering Retry, and the embedded
      `chatMessageReceived` payload with the real name

## 5. Frontend: reading

- [x] 5.1 `ChatFilesService.decryptedBlob` and `decryptedPreview`, and the download through an object URL saved under
      the message's name (design D5); Karma specs for a length that does not match, a `404` and a tampered chunk giving
      "This file could not be decrypted" without a download
- [x] 5.2 The renderers and `chat-file` with a source that is a URL or a loader (design D5), object URLs revoked on
      destroy; the preview, the image, Markdown, text and CSV renderers decrypting; Karma specs for "Encrypted files
      open in the meeting" and the viewer's unreadable state
- [x] 5.3 The pdf.js transport and `PdfjsService.open` with `range` (design D6); Karma specs for a range across two
      chunks, the last chunk, a length that differs from the message and a destroyed task that stops fetching
- [x] 5.4 The encrypted players (design D7): play button, progress, playback, cancellation on leaving the message and the
      card when the browser cannot play; Karma specs for each scenario of "Video and audio play in the message" in an
      encrypted meeting
- [x] 5.5 `ENCRYPTED_BODY`, `MODERATORS_ENCRYPTED_BODY` and "This file could not be decrypted" in the 10 locales of
      `domains/meeting/lang/`, and the Karma specs of both encryption notices

## 6. Frontend: console

- [x] 6.1 The wizard (design D9): no warning beside "Share files" and no encryption condition on it or on `fileShare` in
      Room Access, and the two restrictions under encryption in the 10 locales of `domains/rooms/lang/`; Karma specs for
      the toggles; `meet-ce/frontend/e2e/console/room-wizard.test.ts`: encryption on keeps "Share files" available, lists
      both restrictions, and turning it off removes them

## 7. End-to-end

- [x] 7.1 `meet-ce/frontend/e2e/chat-files.test.ts`, in an encrypted room with two participants with the same key and
      one with another: an image whose preview the second sees and opens; a PDF of 40 MB whose first page shows while
      the requests to `fileDownload` are `Range` requests that have not covered the file; a video that downloads nothing
      until play and then plays; a downloaded file equal to the one attached, while `fileDownload` of the sent file
      returns bytes different from it; the third participant sees no message and no file; a participant who joins later
      sees none. One participant joins with `e2ee-key` and the other types the key. The whole spec passes on a stack, and `e2ee.test.ts` still
      passes

## 8. Release surfaces

- [x] 8.1 `CHANGELOG.md`: the files of the unreleased 3.11.0 are not released yet, so the UI "Chat files" entry changes
      "unavailable while end-to-end encryption is on, which offers no files yet" into files shared in encrypted
      meetings encrypted in the browser with the meeting's key, which the server stores without being able to read and
      deletes when the meeting ends. The Deployment "Chat files" entry adds that a reverse proxy's request body limit
      must exceed `MEET_FILE_MAX_SIZE_MB` by what encryption adds (32 bytes plus 16 per 64 KB, under 13 KB for 50 MB);
      nothing for Integration
- [x] 8.2 openvidu.io (`next`) `docs/meet/features/meetings/e2e-encryption.md`: replace "Sharing files is not available
      yet" with: files shared in an encrypted room are encrypted too, with a key derived from the meeting's key, and the
      server cannot see them; they are deleted when the meeting ends; Meet cannot check their type
- [x] 8.3 openvidu.io (`next`) `docs/meet/features/meetings/chat.md`: files in encrypted meetings (encrypted too, the
      server cannot see them, video and audio download when played), replacing the two stale lines, `:50` ("not
      available yet in rooms with end-to-end encryption") and `:116` ("Share files is also unavailable, with a
      warning..."); the screenshot of the wizard's encryption restrictions listed as stale for the release
- [x] 8.4 openvidu.io (`next`) `docs/docs/self-hosting/configuration/reference.md:93`, `MEET_FILE_MAX_SIZE_MB`: a
      reverse proxy needs a request body limit a little above this size, as encryption adds 32 bytes plus 16 per 64 KB

## Workflow follow-up

- `./meet.sh verify`, `refactorer`, the tests of `./meet.sh affected`, `change-reviewer`.
- `/opsx:archive` inside the pull request, then `./meet.sh verify --only openspec --all`.
