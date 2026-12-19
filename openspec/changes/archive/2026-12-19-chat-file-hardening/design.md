# Design

## Context

Each fix touches code that already exists. Only one piece coordinates replicas: the limit of unsent files, and it uses the `MutexService` that the backend already has.

## Decisions

### Markdown HTML as text

`renderMarkdown` overrides marked's `html` renderer so that it returns the escaped token text. DOMPurify stays, with the same allow-list, as a second barrier for anything marked builds itself, and it now receives text where it used to receive thousands of elements.

A spike ran marked 18.4.2 with this renderer in Node:

- 100,000 `<div>` (500 KB): 47 ms, against 26.9 s before.
- 20,000 `<em>`: 43 ms.

### CSV row cap

`CsvViewerComponent` keeps the header and slices the body to `MAX_CSV_ROWS = 1000`. When the body has more rows, a line under the table carries the notice and a download button; `CsvViewerComponent` emits `downloadRequested`, which the viewer binds to its `download(file)`. `parseCsv` still reads the whole file, which stays linear and under 2 MB.

### PDF page that cannot be drawn

Before it creates the canvas, `PdfViewerComponent` checks the size it computed. When a side rounds to 0, or a side exceeds 32,767 px, or the area exceeds 16,777,216 px (the canvas limit of iOS Safari, the strictest of the supported browsers), it emits `failed('unreadable')`, as it already does when `page.render` rejects. The viewer already turns `unreadable` into its message and the download.

### Unsent-files limit under concurrency

`FileService` today creates the record first and then counts the unsent files, refusing above 10, which races between concurrent uploads. Now both run inside `mutexService.withRetryLock(MeetLock.getChatFilesLock(roomId, participantIdentity), ms('10s'), …, 40, 50)`: 40 attempts 50 ms apart, about 2 seconds, so a legitimate burst of 10 gets through. Inside the lock the server counts the unsent files and answers `409` when there are already 10, and only then creates the record, so a refused upload leaves no record. The lock covers those two database operations only, never the transfer of the content.

When the lock is not taken, the call throws the existing `503` error, which the browser already shows as "Couldn't upload" with Retry. Redis is shared, so the lock holds across replicas.

### Leaving waits for unconfirmed messages

`ChatSaveQueue` exposes `settled(): Promise<void>`, which resolves when no message or change is unconfirmed; parked changes, which may never be confirmed, are not waited for. `ChatService.settle(timeoutMs)` races it against the timeout.

`ChatService` already injects `MeetingLiveKitService`, so the wait cannot live in `MeetingLiveKitService.disconnect`. It goes in the client-initiated callers that leave or end the meeting instead:

- `ToolbarComponent.disconnect`, the leave button of every participant without `meetingEnd`;
- the Leave option of `meeting-toolbar-leave-button`;
- `EmbeddedCommandService.meetingLeave`, whose TSDoc says it may wait up to 5 seconds;
- the End option of `meeting-toolbar-leave-button` and `EmbeddedCommandService.meetingEnd`, before they call `meetingModerationService.endMeeting`, and the `MEETING_END` TSDoc says the same.

Each awaits `chatService.settle(5_000)` before it disconnects. A leave pressed again while waiting joins the first one, so it still leaves once and emits one `meetingLeft`. Neither a page unload nor a kick waits.

### Names without direction controls

`normalizeFileName` adds U+061C, U+200E, U+200F, U+202A-U+202E and U+2066-U+2069 to the characters it already removes. The frontend and the backend both use it, so the browser shows the same name the server stores. In an encrypted meeting the server never sees the name, so the receiving client also passes the `files` of a received message through `normalizeFileName`.

### Blank text with files

In `chat-message-store.service.ts`, the store writes `text.trim() ? text : ''` for a message with files.

Where `ChatService` turns a received text stream into a message, the client does the same. This covers the embedded event and the panel, so live delivery and history agree.

### Viewer keyboard

`FileViewerComponent.onKeydown` handles an arrow only when `viewer.move` has a file in that direction. Otherwise it returns before `preventDefault`, and the browser scrolls the focused element. Arrow scrolling starts at the focused element and goes up, never down, so the text, Markdown and CSV renderers take `tabindex="0"` on their scrolling host, as the PDF one has, and the viewer focuses the renderer when it shows a file instead of its root.

`move` already clamps at the ends: the check is whether the index changes. The PDF viewer keeps its PageUp and PageDown.

## Risks / Trade-offs

- Markdown with deeply nested lists still costs marked itself about 3.5 s for 800 levels (640 KB), with or without HTML; accepted by the user (decision 11).
- With storage down, leaving takes up to 5 seconds more. The leave button gives no feedback meanwhile, beyond the meeting still showing.
- A burst of concurrent uploads that waits longer than about 2 seconds for the lock gets `503`, and those files offer Retry.
