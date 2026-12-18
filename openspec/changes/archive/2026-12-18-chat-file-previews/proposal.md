# Proposal

## Decisions

Second of the five changes of phase 4 (files) of the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose screens are the canvas
https://claude.ai/artifact/DyqWRDZdZYkVv1STYGoZqN. All of them were taken by the user: those of the deck on 2026-12-16 and
2026-12-17, and those of the three rounds below on 2026-12-18.

Product:

- Images show in the conversation, and selecting one opens it large in the viewer (slide `f4-imagenes`).
- Video and audio play in the message, without downloading them; when the browser cannot play the format, the download
  remains (slide `f4-multimedia`).
- PDF, Markdown and text open without downloading; Office documents and ZIP are only downloaded (slide `f4-documentos`).
- The viewer opens over the video: the meeting goes on, people are heard and seen and the chat stays usable (slide
  `f4-visor`).
- The viewer is individual: nobody turns the pages of anyone else; screen sharing is the way to show a document to all
  (slide `f4-visor-propio`).
- Markdown shows with its format (headings, lists, tables, code) and runs nothing it carries (slide `f4-visor-markdown`).
- Images zoom in and out in the viewer (slide `f4-visor-imagen`).
- On a phone the viewer takes the whole screen; its arrow goes back to the chat, and the meeting is still heard (slide
  `f4-visor-movil`).
- A file the viewer cannot show (damaged, a PDF with a password) offers its download (slide `f4-visor-error`).

Public contracts: none change (round 1, question 2).

Architecture:

- The preview is made by the sender's browser, which reduces the image or the first page and uploads it with the file. A
  modified client could upload a preview that does not match its file (slide `f4-previas-decidir`).
- The PDF is drawn with pdf.js, which asks for the PDF in parts (slide `f4-pdf-decidir`).

Round 1 (the user, accepting every recommended option):

-   1. Images (PNG, JPEG, GIF and WebP) and PDF, by their first page, have a preview. Video and audio have their player
       and no thumbnail; every other type keeps the card of the first change.
-   2. Previews are internal: the `files` of messages, webhooks and embedded events do not change. Whether integrators
       see them is for the fifth change.
-   3. A file without a preview (shared before this change, or whose preview the sender's browser could not make) shows
       the card, with Open when the viewer can show its type. Nothing is downloaded to draw it.
-   4. Markdown is turned into HTML by marked and cleaned by DOMPurify; PDF is drawn by pdf.js. Both are part of the Meet
       bundle, served by Meet without a CDN, and downloaded the first time a file of their type is opened.

Round 2 (the user, accepting every recommended option):

-   1. Markdown, text and CSV open up to 2 MB; a larger one says it is too large to show and offers the download.
-   2. CSV shows as a table, its first row as the header; when it cannot be read as a table, as text.
-   3. In the viewer, arrows on screen and the keyboard move between the files of the message that opened it, with
       "2 of 5".
-   4. The message waits for the preview as it waits for its file. A file whose preview cannot be made goes without one
       and does not wait.

Round 3 (the user, accepting every recommended option):

-   1. The viewer loads no image a Markdown links from elsewhere: it shows its alternative text.
-   2. Links of a Markdown or a PDF open in a new tab, only `http`, `https` and `mailto`; any other shows as text.

Round 4 (the user, accepting the recommended option, after the first review of the specification):

-   1. In the webcomponent, whose bundle is one file by `embedded-distribution`, pdf.js, marked and DOMPurify go inside
       `openvidu-meet.esm.js` for every host; only the pdf.js worker is served apart from the assets of the Meet server,
       as the E2EE worker is.

## Why

The first change lets participants share and download files, but every file is a card: to look at a picture, read a
PDF or hear a recording, a participant has to download it and leave the meeting to open it. This change shows files
where they are shared, so the conversation can go on around them.

## What Changes

- **Previews.** When a participant attaches an image or a PDF, their browser makes a small preview (the image reduced,
  or the first page) and uploads it right after the file; the message is sent once both have uploaded. Readers see the
  preview in the message instead of the card.
- **Players.** Video and audio play inside the message, from the file Meet serves, without downloading it whole.
- **Viewer.** Images, PDF, Markdown, text and CSV open in a viewer over the meeting's video, one per participant, with
  zoom for images, pages for PDF, the format of Markdown and a table for CSV, and arrows between the files of the message.
  Anything it cannot show offers the download.
- **Card.** A file the viewer can show gains an Open button, also when it has no preview.
- **Server.** Meet stores each preview next to its file and deletes it with it. Only the sender uploads it, before the
  message is sent, and the server checks that it is a small image. Readers fetch it like the file.

No public contract changes: no new field, endpoint, webhook, event, command, permission, room setting or environment
variable. The previews travel through two internal endpoints.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-files`: how files show in a message (previews, players, the Open button), the new requirements of the viewer
  and of previews, and the deletion and download of previews with their file.
- `embedded-distribution`: the server also exposes `Content-Range`, `Accept-Ranges` and `Content-Length` to the origin
  of the element, so its PDF viewer reads a file in parts.

## Size

Two spec deltas. The work is mostly in the meeting interface (the previews, the players and the viewer with its four
renderers) and small on the server (two internal endpoints and one more object per file).

## Impact

- **Meeting UI** (`shared-meet-components`): the file card, the preview made at attach, the players, the viewer and its
  renderers; new translations in every locale.
- **Internal REST API** (`meet-ce/backend/openapi/rooms/internal/`): `PUT` and `GET
/internal-api/v1/rooms/{roomId}/files/{fileId}/preview`.
- **Backend**: the preview is an object next to the file in the storage of the recordings and is deleted with it, by
  every path that deletes a file today. CORS exposes `Content-Range`, `Accept-Ranges` and `Content-Length`, which pdf.js
  needs when Meet is embedded from another origin.
- **Data**: none; no persisted field changes.
- **Webcomponent**: the renderers and their libraries are inside its single bundle, about 180 KB compressed more; the
  pdf.js worker is served from the assets of the Meet server.
- **Dependencies**: `marked`, `dompurify` and `pdfjs-dist` in the frontend; the pdf.js worker is copied into the assets
  by `meet-ce/frontend/scripts/copy-livekit-assets.mjs`.
- **Not reached**: public REST API, webhooks, embedded API commands and events, console UI, deployment, PRO seams.
- **openvidu.io** (`next`): `docs/meet/features/meetings/chat.md` (previews, players and viewer). No other page changes.
