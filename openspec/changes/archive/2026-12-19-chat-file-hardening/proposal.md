# Proposal

## Decisions

Taken by the user after two adversarial testing rounds of the files of the chat (PR #342):

1. Markdown in the viewer shows the raw HTML it holds as text, and keeps the 2 MB limit. (User, 2026-12-19, "HTML como texto".)
2. The viewer shows at most the first 1,000 rows of a CSV, with a notice and the download. (User, 2026-12-19.)
3. A PDF page the viewer cannot draw, such as one with an extreme aspect ratio, says it cannot be shown and offers the download. (User, 2026-12-19.)
4. The limit of 10 unsent files holds under concurrent uploads through a per-participant Redis lock with retries; when the lock is not taken after about 2 seconds of retries, the upload is answered `503` and the file offers Retry. (User, 2026-12-19.)
5. A message sent right before leaving is saved: leaving with the leave button or `meetingLeave` waits up to 5 seconds for the messages still unconfirmed. Closing the tab is out of reach. (User, 2026-12-19.)
6. The characters that reverse the direction of text are removed from file names. (User, 2026-12-19.)
7. A text that is only whitespace, sent with files, is stored and served as no text. (User, 2026-12-19, "espacios en los ficheros si es que ese era el problema": the problem found was the text of the message, not the file names.)
8. The keyboard of the viewer stays at its minimum: an arrow moves to another file only when there is one in that direction, and otherwise is left to the page, so it scrolls the content; no focus trap. (User, 2026-12-19.)
9. Media links whose token expires after 2 hours are left as they are. (User, 2026-12-19.)
10. A moderator who ends the meeting for everyone (End option or `meetingEnd`) waits the same way, up to 5 seconds, for their own messages still being saved. (User, 2026-12-19, round 1 of the spec review.)
11. A Markdown file with hundreds of nested list levels may still freeze the tab of whoever opens it for a few seconds; this is accepted. (User, 2026-12-19, round 1 of the spec review.)
12. Leaving or ending does not wait for a message whose files are still uploading: such a message can be lost; the spec and the TSDoc say so. (User, 2026-12-19, after the change review.)

## Assumptions

- The CSV notice reads "Showing the first 1,000 rows. Download the file to see them all", in every locale of the meeting.
- The 5-second wait covers the leave button of every participant, the Leave and End options of the moderators' menu, `meetingLeave` and `meetingEnd`; a kick or a lost connection do not wait, since the client is no longer there to send.
- The characters removed from names are U+061C, U+200E, U+200F, U+202A to U+202E and U+2066 to U+2069.

## Why

Two testing rounds that tried to break the files of the chat found a tab frozen for half a minute by a hostile Markdown file, a 2 MB CSV that takes 7 seconds to draw, a PDF that shows blank, a limit of unsent files that refuses legitimate uploads when many go at once, a first message lost when the sender leaves at once, file names that disguise their extension and messages stored with blank text. The feature is unreleased, so these are fixed before it ships.

## What Changes

- The Markdown viewer escapes the HTML a document holds instead of sanitizing it, so it shows as text and cannot slow the sanitizer down.
- The CSV viewer draws at most 1,000 rows and says so.
- The PDF viewer says it cannot show a page it cannot draw.
- The server counts and records each upload under a per-participant lock, so 20 concurrent uploads accept exactly 10; a lock not taken answers `503`.
- Leaving, or ending the meeting for everyone, waits up to 5 seconds for the confirmation of the participant's messages still being saved.
- `normalizeFileName` removes the bidirectional control characters.
- A message with files and only whitespace in its text carries `text` `""`.
- Arrow keys in the viewer move between files only when there is another one in that direction.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-files`: names without direction controls and the limit under concurrency (Uploads are checked by the server), blank text with files (Files in chat messages for integrators), arrows of the viewer (File viewer), Markdown HTML as text and the CSV row cap (Documents in the viewer), a PDF page that cannot be drawn (What the viewer cannot show).
- `meeting-chat`: leaving waits for unconfirmed messages (Unconfirmed messages are sent again).
- `meeting-join`: leaving is no longer at once while a chat message is being saved (Leaving the meeting).

## Impact

- Typings: `normalizeFileName` in `meet-ce/typings/src/chat.ts`. No public contract changes: the REST API, the webhooks and the embedded API keep their names and payloads; `503` was already an answer of the upload.
- Backend: `FileService` upload limit under `MutexService.withRetryLock`; the chat store writes `""` for a blank text with files.
- Meeting UI: Markdown, CSV and PDF viewers, the keyboard of the viewer, and the leave paths (`ToolbarComponent.disconnect`, the Leave option of `meeting-toolbar-leave-button`, `meetingLeave`) and the end paths (the End option, `meetingEnd`) waiting on `ChatService`.
- Embedded API: `meetingLeave` and `meetingEnd` may take up to 5 seconds more to resolve while a message is being saved; their names and payloads are unchanged, and their TSDoc says so.
- openvidu.io: the chat page (`docs/meet/features/meetings/chat.md`) and the regenerated embedded commands reference; states the CSV row cap and that HTML in Markdown shows as text.
