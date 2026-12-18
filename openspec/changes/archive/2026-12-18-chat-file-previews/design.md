# Design

## Context

The first change (`chat-file-sharing`) stores each file as a `MeetFile` record in MongoDB and an object
`files/<roomId>/<fileId>` in the storage of the recordings. `fileDownload` serves it with `Range`, taking the room member
token in the query, so an `<img>`, a `<video>` or pdf.js can use its URL as it is. The card is drawn by
`chat-file-card`, the upload by `ChatService` and `ChatFilesService`, and a draft is sent once `ChatChannelState.readyToSend`
holds. See proposal.md for the decisions.

## Goals / Non-Goals

**Goals:** previews made in the sender's browser and stored by Meet; players and viewer that read the file from
`fileDownload`; nothing new in the public contract.

**Non-Goals:** previews and viewing in encrypted meetings (third change); the list of files (fourth); previews for
integrators (fifth); server-side rendering of any file; office documents in the viewer.

## Decisions

### D1. The preview is made at attach, in the sender's browser

When an image or a PDF is attached, the browser makes its preview while the file uploads: an image through
`createImageBitmap` (its first frame for a GIF), a PDF by drawing its first page with pdf.js, loaded for that. The result
is at most 480 pixels on its longest side, encoded as WebP, or JPEG where the browser cannot encode WebP (Safari), at
about 50 KB. A preview that is not ready 10 seconds after its file uploaded, or whose making throws (a PDF with a
password, an image too large to decode), is given up: the file goes without one.

Alternative: the server makes it. Rejected in slide `f4-previas-decidir`, since it needs image and PDF libraries on every
replica and cannot work with encryption.

### D2. Two internal endpoints, one object per preview

- `PUT /internal-api/v1/rooms/{roomId}/files/{fileId}/preview`, raw body as for the file (`application/octet-stream`). The server checks that the
  caller is the owner of the file, that the file is uploaded and not sent and of an image or PDF type, that the body is
  at most 512 KB, and, from its first bytes, that it is a PNG, JPEG or WebP image of at most 640 pixels a side, with
  the route permissions and the statuses of the file upload (`chatRead`, `chatWrite` and `fileShare`; `411`, `413`,
  `415`, `503`). It stores it at `files/<roomId>/<fileId>.preview` with its content type (the one its first bytes showed, not the one the client sent), so a second `PUT` replaces it.
  Then it reads the record again: when the file is gone, being deleted or sent meanwhile, it deletes the object it just
  stored and answers `404` or `409`, as `discardFailedUpload` does for a file, so no preview outlives the record the
  clean-up task lists.
- `GET /internal-api/v1/rooms/{roomId}/files/{fileId}/preview`, with the access check of `fileDownload` and, like it,
  without `apiLimiter` (every reader asks for every preview of its chat), streams the object with the content type
  stored with it and a long private cache, or answers `404` when the record or the object is missing.

Nothing is written on the record: whether a preview exists is whether its object does.

The sender knows the preview went up; a reader asks for it for the image and PDF types and shows the card on `404`.
Telling readers in the message would add a field to the public `MeetChatFile`, which round 1 left out.

### D3. Sending waits for the preview

A draft file gains a preview state (`making`, `uploading`, `done`, `none`). `readyToSend` also waits for every preview in
`making` or `uploading`; `none` never holds the message back. Removing the file, losing `fileShare` or leaving cancels
the preview as it cancels the upload, and Retry of a file makes its preview again for the new `fileId`. `POST .../files/send` is unchanged: the server already refuses a preview of a file
that a message holds (`409`).

### D4. A preview goes with its file

Every path that deletes the object of a file (the deletion of its message, of its room, the clean-up task, a failed
upload) deletes `<key>.preview` with it, in the same storage call (`BlobStorageService.deleteFiles`), and the deletion of
a room removes the prefix that holds both. A preview whose record is gone is deleted by the `PUT` that stored it (D2).

### D5. Players are the browser's

`<video>` and `<audio>` with `controls`, `preload="metadata"` and the URL of `fileDownload`, so the browser asks for the
ranges it plays. An `error` event shows the card instead.

### D6. One viewer for the meeting, its renderers loaded on use

A `FileViewerService` holds what is open (the message, the index of the file) as signals; the viewer component sits in
the meeting layout over the video, outside the chat panel, so it stays when the panel closes and covers the screen on a
phone. It closes when the message is deleted or no longer shown, when the participant stops reading its chat, and when
they leave. Each renderer is a component loaded with a dynamic import, a lazy chunk in the SPA. The webcomponent is one
file by `embedded-distribution`, so there the renderers and their libraries are inside `openvidu-meet.esm.js` (round 4);
the pdf.js worker is served from the assets of the Meet server in both, as the E2EE worker of livekit-client is.

- Image: the file itself, with zoom by buttons, wheel and pinch, and drag.
- PDF: `pdfjs-dist` with range requests and no automatic full download, its worker copied into `assets/pdfjs/` by the
  assets script as the emoji data are, and links of the annotation layer rewritten as in D7.
- Markdown: `marked` to HTML, then `DOMPurify` with `ALLOWED_TAGS` limited to what marked emits (`h1` to `h6`, `p`,
  `ul`, `ol`, `li`, `table`, `thead`, `tbody`, `tr`, `th`, `td`, `pre`, `code`, `blockquote`, `em`, `strong`, `del`,
  `hr`, `br`, `a`, and `img` for the hook), `ALLOWED_ATTR` `href`, `alt` and `title`, so no `style`, no media and no
  SVG get through; and a hook that turns every `<img>` into its `alt` text and every `<a>` into a link that opens in a
  new tab (`rel="noopener noreferrer"`) when its scheme is `http`, `https` or `mailto`, and into text otherwise.
- Text: the file read as UTF-8 into a `<pre>`.
- CSV: a small parser of RFC 4180 in the library; a file whose rows do not all have the same number of fields is shown
  as text. No dependency for it.

Markdown, text and CSV are fetched only when `sizeBytes` is at most 2 MB, and their read stops at 2 MB whatever
`sizeBytes` says, since in a room that does not save its chat it comes from the sender's client.

### D7. CORS for pdf.js when embedded

pdf.js reads `Content-Range` and `Accept-Ranges` to ask for parts. When Meet is embedded as a webcomponent the requests
are cross-origin, so `server.ts` adds them, with `Content-Length`, to `exposedHeaders`, which the `embedded-distribution`
delta records.

### D8. Data

No persisted field changes: the preview is an object of the storage, found by its key (D2).

### Several replicas

Both endpoints read the record in MongoDB and the object in the shared storage, so any replica serves a preview
uploaded through another. A preview stored by one replica while another discards, deletes or sends its file is removed
by the second read of D2. Nothing is held in memory between requests.

## Spike

Run on 2026-12-18 with `pdfjs-dist` 6.5.438 in Chromium 1243 (Playwright), a page on one origin and a server on another
that serves a PDF of 40 MB (a text page and a 40 MB image page) with `Range`, the token in the query, and the pdf.js
worker as an asset. With `disableStream` and `disableAutoFetch`:

- The worker loads from the other origin through pdf.js's own wrapper, with no error.
- The first page draws in about 300 ms after reading 0.95 MB in three requests: the first `GET` without `Range`, which
  pdf.js cancels once it sees `Accept-Ranges`, and two ranges.
- Without `Content-Range`, `Accept-Ranges` and `Content-Length` among the exposed headers, pdf.js reads the whole 40 MB
  in that first request, which confirms D7.
- The link of the page comes out of `getAnnotations`, and page 1 drawn at 480 pixels encodes as WebP in 3.5 KB and as
  JPEG in 5 KB.

Not covered: Firefox and Safari, which this machine has no Playwright build of; the JPEG fallback of D1 is for Safari,
and CI runs Chromium only.

## Risks / Trade-offs

- [A modified client uploads a preview that does not match its file] → accepted in slide `f4-previas-decidir`; the
  server bounds what it can be (an image of 640 pixels at most) and the viewer always shows the file itself.
- [pdf.js, marked and DOMPurify weigh on the bundle] → lazy chunks in the SPA, downloaded only by whoever opens a PDF or
  Markdown or attaches a PDF; in the webcomponent about 180 KB compressed more for every host (round 4). The budgets are
  checked by the build.
- [Decoding a very large image to make its preview can stall a phone] → the 10-second limit of D1, after which the file
  goes without a preview.
- [Range requests through a reverse proxy that strips them] → pdf.js falls back to downloading the whole PDF; the viewer
  still works, later.
- [Spike] pdf.js reading a PDF in parts from `fileDownload`, with the token in the query and cross-origin, and its
  worker loaded from the Meet server by a page of another origin, are new to the codebase: it is the first task, and its result is recorded here before the viewer is built on it.

## Migration Plan

None: no persisted field changes, and only new code writes preview objects.
