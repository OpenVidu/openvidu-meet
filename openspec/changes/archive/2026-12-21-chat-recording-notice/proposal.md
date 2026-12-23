# Proposal

## Decisions

1. When a recording of a room finishes, the chat of its meeting gets a system message, like one an integrator sends through the REST API, with a link to the recording, so anyone in the chat sees it. (User, 2026-12-21.)
2. The link leads to the recording view page `/recording/{recordingId}` and opens in a new browser tab. (User, 2026-12-21.)
3. The link carries no secret: each person opens it with their own access to the room, and a link copied out of the meeting grants nothing by itself. (User, 2026-12-21.) The chat opens it carrying the participant's own access, as View recordings does, so a participant who joined with an access link or embedded keeps it in the new tab.
4. The message goes to the chat with everyone. (User, 2026-12-21.)
5. Only a recording that ends `complete` is announced; one that ends in any other final status sends nothing. (User, 2026-12-21.)
6. The text is in English, the same for everyone: `Recording finished: <link>`, as a system message sent through the REST API carries one text. (User, 2026-12-21.)
7. The notice is always on in a room with the chat enabled; no room setting turns it off. (User, 2026-12-21.)
8. A recording that finishes when its meeting has already ended sends nothing, as the REST API sends no system message without a meeting. (User, 2026-12-21, after spec review: storing it in the history would only show in the next meeting with `all_meetings` history, could not know whether the ended meeting saved its chat, and could land among a newer meeting's messages or in a room being deleted. This replaces the first answer, which stored it.)
9. No definition deck: the change is small and its decisions are taken here. (User, 2026-12-21.)
10. The link is the full URL of the recording view page when Meet knows its public address (`MEET_BASE_URL`); otherwise it is the path of the page (`<base path>/recording/{recordingId}`), which the chat turns into a link on the Meet address of each participant. The public address is decided by one rule shared with every other URL Meet builds, which now tells when it has none instead of answering `localhost`. (User, 2026-12-21, after spec review.)
11. A recording whose end only the scheduled clean-up sees, because the webhook of its end was lost, is announced too, by the same rules. (User, 2026-12-21, after spec review.)

## Why

The participants of a meeting learn that a recording finished only from the recording status, and reaching it takes the View recordings button and finding it in the list. A message in the chat with its link tells everyone and takes them to it in one click, and stays in the history of a room that saves its chat.

## What Changes

- A recording that ends `complete` sends the system message `Recording finished: <link>` to the chat with everyone of its meeting, once whichever replica sees its end.
- It is stored first in a room that saves its chat, and raises `chatMessageReceived` like any stored message; with the meeting over, or the chat disabled, nothing is sent.
- The link is a full URL with `MEET_BASE_URL` and a path without it; the chat opens either in a new tab carrying the participant's access.

## Capabilities

### Modified Capabilities

- `meeting-chat`: a new requirement, the notice of a finished recording.
- `deployment`: a URL built outside any request without `MEET_BASE_URL` is a path in the notice of a finished recording, where elsewhere it keeps `http://localhost:<SERVER_PORT>`.

## Impact

- Backend: `ChatSystemMessageService` (announces a recording, sharing the sending of a system message), `RecordingService.finishRecording` (calls it for the first report of a `complete` end, on every path), `url.utils` (one rule for the public address).
- Front end: the chat panel opens a link to the recording view page of its own deployment through `NavigationService.openInNewTab`.
- No new identifiers. The descriptions of `chatMessageReceived` (OpenAPI) and of the system message signal (TSDoc) add the notice of a finished recording as a system message the server sends.
- `CHANGELOG.md`: one line under the unreleased release.
- openvidu.io: `docs/meet/features/meetings/chat.md` (system messages) and `docs/meet/features/recordings` where they say how participants learn a recording finished.
