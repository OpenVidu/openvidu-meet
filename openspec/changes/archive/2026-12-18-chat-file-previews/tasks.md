# Tasks

Starts from `spec/chat-file-sharing` (openvidu-meet pull request 336), which this change needs; rebase onto `main` once
that one is merged. No typings group: the public contract does not change, and the preview state lives in the library.

## 1. Spike (main session)

- [x] 1.1 Throwaway page against a running stack: pdf.js opens a PDF of 40 MB from `fileDownload` with the token in the
      query, asking for parts, same-origin and from another origin (webcomponent mode) with the headers of design D7,
      its worker loaded from `assets/pdfjs/` of the Meet server by a page of another origin, both to draw and to make a
      preview;
      it also draws page 1 to a canvas encoded as WebP and as JPEG in Chromium (Firefox and Safari were not available, see "Spike" in `design.md`). The result is written
      under "Spike" in design.md; no spike code is committed

## 2. Backend: previews

- [x] 2.1 The preview key next to the file key, and the check of a PNG, JPEG or WebP header with its size; unit tests
      per format, an oversized image and a body that is not an image
- [x] 2.2 `PUT` and `GET /internal-api/v1/rooms/{roomId}/files/{fileId}/preview` (design D2), internal OpenAPI;
      `tests/integration/api/rooms/files.test.ts`: every scenario of "Previews are checked by the server", a second
      `PUT` that replaces the first, a preview stored while its file is discarded or sent (design D2), a `GET` from another
      replica, and several previews read in a row with no `429`, and a `GET` for a file without a preview that answers `404` and logs no error with S3, Azure and GCS (each provider reports a missing object as not found)
- [x] 2.3 Every deletion of a file also deletes its preview (design D4), and `Content-Range`, `Accept-Ranges` and
      `Content-Length` in the exposed CORS headers (design D7); integration tests for a deleted message, a deleted room,
      the end of a meeting of a room that does not save, the clean-up task with a preview left behind, and a
      cross-origin `Range` request that reads `Content-Range`

## 3. Frontend: previews and players

- [x] 3.1 `marked`, `dompurify` and `pdfjs-dist` as dependencies, the pdf.js worker copied into the assets by
      `meet-ce/frontend/scripts/copy-livekit-assets.mjs`; `pnpm run build` within its budget with the three in lazy
      chunks, and the webcomponent build as one file holding them (design D6)
- [x] 3.2 Making and uploading the preview at attach, its state in the draft and `readyToSend` waiting for it (design D1
      and D3), with removal, permission loss and leaving cancelling it; Karma specs for an image, a PDF, a PDF with a
      password, a GIF, a slow preview given up after 10 seconds and a failed upload that does not hold the message back
- [x] 3.3 In the message: the preview of an image or PDF with its fallback to the card on `404` or any other error of the `GET`, the video and audio
      players with their fallback to the card, and Open on the card of a type the viewer shows; Karma specs for the
      scenarios of "How files show in a message" and "Video and audio play in the message"

## 4. Frontend: viewer

- [x] 4.1 The viewer service and component in the meeting layout (design D6): open from a preview or from Open, the
      arrows, the keyboard, "2 of 5", Escape, the full screen on a phone, and closing on deletion, loss of reading and
      leaving; icons and texts in every locale; Karma specs for the scenarios of "File viewer"
- [x] 4.2 The image renderer with zoom and drag, and the PDF renderer page by page with its links; Karma specs, and a
      PDF with a password that offers the download
- [x] 4.3 The Markdown, text and CSV renderers with the 2 MB limit and the link and image rules; Karma specs for every
      scenario of "Documents in the viewer" and "What the viewer cannot show"
- [x] 4.4 `meet-ce/frontend/e2e/chat-files.test.ts`: an image shown by its preview to another participant, a PDF opened
      in the viewer that keeps the meeting going and turns pages for one participant only, a Markdown with a script and
      a remote image and a style, a video that plays in the message and answers `206` when it seeks, a PDF of 40 MB whose
      first page shows while the requests to `fileDownload` are `Range` requests that have not covered the file, and
      moving between the files of a message; the whole spec
      passes on a stack. The webcomponent spec opens a PDF from another origin

## 5. Release surfaces

- [x] 5.1 `CHANGELOG.md`: the files of the unreleased 3.11.0 are not released yet, so the previews, players and viewer
      join its existing "Chat files" entry under UI; nothing for Integration or Deployment
- [x] 5.2 openvidu.io (`next`) `docs/meet/features/meetings/chat.md`: previews, players, the viewer and what it cannot
      show. The screenshots of the chat with files are listed as stale for the release

## Workflow follow-up

- `./meet.sh verify`, `refactorer`, the tests of `./meet.sh affected`, `change-reviewer`.
- `/opsx:archive` inside the pull request, then `./meet.sh verify --only openspec --all`.
