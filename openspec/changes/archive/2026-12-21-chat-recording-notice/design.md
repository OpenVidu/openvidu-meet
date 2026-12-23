# Design

## Where the notice is sent

`RecordingService.finishRecording` is the one place that reports the end of a recording, for the LiveKit webhook and the scheduled clean-up alike, and returns `true` only for the first caller on any replica. When it reports the end of a `complete` recording, after `recordingEnded`, it asks `ChatSystemMessageService.announceRecording(recording)`. A failure there is logged and changes nothing of how the end is reported.

## Sending

`ChatSystemMessageService.send` is split so the REST operation and the notice build the message and deliver it the same way: stored first when the meeting saves its chat, `chatMessageReceived` for a stored message, then `sendChatSystemMessageSignal`. `announceRecording` reads the room config and the live meeting (`livekitService.findRoomOrUnavailable`) and stops when the chat is disabled or no meeting of Meet runs; otherwise it sends the notice to `all`. It also stops when the live meeting started after the recording did: its own meeting has ended (a lost webhook seen by the clean-up, or an upload that ends after a new meeting started). A room deleted meanwhile has no meeting, so nothing is stored for it. `ChatSystemMessageService` reads the room through `RoomRepository.findByRoomId`, answering `errorRoomNotFound` itself as `RoomService.getMeetRoom` does, instead of through `RoomService`, so `RecordingService` can inject it without a construction cycle (`RoomService` injects `RecordingService`).

## The link

`url.utils` gets a module-private `getPublicBaseUrl(): string | undefined`, the address Meet is reached at with its base path: from `MEET_BASE_URL`, otherwise from the origin of the current request, otherwise `undefined`. `getBaseUrl()` becomes that value or `http://localhost:<SERVER_PORT>` with the base path, so every other URL keeps its behavior. The notice uses `getPublicUrlOrPath('/recording/<recordingId>')`: that address and the path, or the base path alone and the path without it.

## Front end

In webcomponent mode "its own deployment" is the origin of the Meet server, not `window.location`. In the chat panel, a system message whose text holds the path or the URL of the recording view page of its own deployment (same origin and base path) shows it as a link; selecting it calls `NavigationService.openInNewTab('/recording/<recordingId>', { secret: roomSecret })`, as View recordings does, so the new tab carries the participant's access (the room secret, and in webcomponent mode the tokens). Other links keep the linkifier's `target="_blank"`.

## Contracts

The TSDoc of the system message signal (`frontend-signal.ts`) and the OpenAPI description of `chatMessageReceived` (`webhooks.yaml`) name the notice of a finished recording as a system message the server sends, besides `chatSendMessage`.

## Tests

- Unit (Jest): `url.utils` with and without `MEET_BASE_URL` and a request; `chat-system-message.service` for the live meeting, no meeting, chat disabled and the text of the link; `recording.service` that only the first report of a `complete` end announces it and that a failure of the notice still reports the end.
- Unit (Karma): the chat opens the link of a recording view page, as a path or a URL of its own deployment, through `openInNewTab` with the room secret, and leaves other links as they are.
- Integration: the recordings suite stops a recording in a meeting of a room that saves its chat and reads the stored system message with its link from the chat history, once.
- E2E: a participant who joined with an access link sees the notice when a recording stops, selects its link and the recording view page opens in a new tab and plays it.
