# Tasks

## 1. Typings

- [x] 1.1 `normalizeFileName` in `meet-ce/typings/src/chat.ts` removes U+061C, U+200E, U+200F, U+202A-U+202E and U+2066-U+2069; a unit test in `meet-ce/backend/tests/unit/helpers/file-type.helper.test.ts` proves `invoice_` + U+202E + `fdp.zip` becomes `invoice_fdp.zip`

## 2. Backend

- [x] 2.1 `MeetLock.getChatFilesLock(roomId, participantIdentity)`; `FileService` counts the unsent files and then creates the upload's record inside `mutexService.withRetryLock` with that key (40 attempts, 50 ms apart), answering `409` at 10 and the existing `503` when the lock is not taken; integration tests in `files.test.ts`: 20 concurrent uploads give exactly 10 accepted and 10 `409`, and a lock that cannot be taken gives `503`
- [x] 2.2 The chat store writes `text` `""` for a message with files whose text is only whitespace; an integration test checks the history and the `chatMessageReceived` webhook

## 3. Frontend

- [x] 3.1 `renderMarkdown` escapes the HTML a document holds through marked's `html` renderer; Karma specs: `<script>` and `<div style>` show as text, and 100,000 `<div>` render in under a second
- [x] 3.2 `CsvViewerComponent` shows the header and at most 1,000 more rows, and, when there are more, the notice "Showing the first 1,000 rows. Download the file to see them all" with a download button that emits `downloadRequested`, bound by the viewer to its download, in every locale of the meeting; Karma spec with 1,001 data rows
- [x] 3.3 `PdfViewerComponent` emits `unreadable` for a page whose canvas would have a side of 0, a side over 32,767 px or an area over 16,777,216 px; Karma spec with a 10 x 100,000 pt page
- [x] 3.4 `ChatSaveQueue.settled()` (parked changes not waited for) and `ChatService.settle(timeoutMs)`; `ToolbarComponent.disconnect`, the Leave and End options of `meeting-toolbar-leave-button`, `EmbeddedCommandService.meetingLeave` and `meetingEnd` await `settle(5_000)` before disconnecting or ending, and a leave pressed again while waiting joins the first one; the `MEETING_LEAVE` and `MEETING_END` TSDoc in `meet-ce/typings/src/embedded/commands.ts` say each may first wait up to 5 seconds for messages still being saved; Karma specs for the wait that resolves on confirmation, the one that gives up after 5 s and the repeated press
- [x] 3.5 A received message with files and a blank text becomes a message with `text` `""`, and the names of its `files` pass through `normalizeFileName`; Karma spec
- [x] 3.6 `FileViewerComponent.onKeydown` leaves an arrow to the page when there is no file in its direction; the text, Markdown and CSV renderers take `tabindex="0"` on their scrolling host and the viewer focuses the renderer; Karma spec
- [x] 3.7 E2E in `chat-files.test.ts`: a long CSV shows the notice, a Markdown with HTML shows the tags as text, and in a single wide `sales.csv` ArrowRight makes the table's `scrollLeft` grow
- [x] 3.8 Webcomponent e2e: `chatSendMessage` with `bye` followed at once by `meetingLeave`, and `bye` is in the history of the room

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`: none, the files of the chat are unreleased and these fixes belong to their entry
- [x] 4.2 openvidu.io `docs/meet/features/meetings/chat.md` on `next`: the CSV viewer shows up to 1,000 rows and HTML in Markdown shows as text
- [x] 4.3 Regenerate the embedded API reference with `./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet` for the `meetingLeave` and `meetingEnd` TSDoc
