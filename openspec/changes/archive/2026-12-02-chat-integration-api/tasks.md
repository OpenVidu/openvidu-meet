# Tasks

`chat-history` and `chat-history-across-meetings` are archived; this change goes on the same branch (`feat/chat-history`,
#287).

## 1. Typings (main session)

- [x] 1.1 `MeetWebhookEventType.CHAT_MESSAGE_RECEIVED = 'chatMessageReceived'` with TSDoc (sent at most once, only for saved messages) and `MeetChatMessage` added to the `MeetWebhookPayload` union
- [x] 1.2 `EmbeddedEventName.CHAT_MESSAGE_RECEIVED` (payload `MeetChatMessage`) and `EmbeddedCommandName.CHAT_SEND_MESSAGE` (payload `{ message: { text: string } }`, `@permission chatWrite`), with TSDoc and payload map entries; `MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE` with payload `MeetChatMessage`; update the TSDoc of `MeetChatMessage` (a message of a meeting, saved or not, as integrators receive it), including `sendDate` (stored time for REST and webhooks in a room that saves, the replica's time otherwise, the browser's time in the embedded event), `messageId` (given by the server for system messages) and `channel`
- [x] 1.3 Update the embedded API contract test that freezes the command and event lists

## 2. Backend

- [x] 2.1 Public operation `chatSendMessage` (`POST /api/v1/meetings/{roomId}/chat/messages`, API key only): zod body (`text` trimmed, 1 to 500 characters, 422), 404 without room or meeting, 409 with chat disabled; the service of the design (build, store when the meeting saves, signal the identities holding `chatRead`, webhook when stored); unit tests for validation, the trimmed text, which identities receive it, nobody holding `chatRead` (no signal), a storage failure (500, no signal) and a LiveKit room that is not a Meet meeting (404)
- [x] 2.2 `ChatMessageRepository.save` returns the stored message (with its `sendDate`) when it created it and `undefined` for a resend; the saver sends `chatMessageReceived` with it only then (`WebhookDispatcherService.sendChatMessageReceivedWebhook`); unit tests for a first save and a resend
- [x] 2.3 OpenAPI: public `meet-chat-message.yaml` schema (the internal one extends it with `formerMember`), the operation in `meetings/meetings.yaml` and `openvidu-meet-api.yaml` with request, 201 and error examples, the `chatMessageReceived` webhook in `webhooks/webhooks.yaml`, and the event type in the enums of `webhooks/schemas/meet-webhook.yaml`, `meet-webhook-endpoint.yaml` and `requests/webhook-options.yaml`; run the OpenAPI lint
- [x] 2.4 Integration tests on a `./meet.sh stack`: "System message in a meeting", "Stored in a room that saves its chat", "Not stored in a room that does not save", "Encrypted meeting" (REST), "No meeting running", "Chat disabled", "Invalid text", "Without the API key", "Storage unavailable", "Media server unreachable", "Each call is a new message", "Two replicas" (the stack holds the saver, the test process answers the request), "Nobody holds chatRead", "Participant's message saved", "System message saved", "Message sent again", "Room that does not save" (webhook), and the webhook catalogue's "Filtering by an event type"

## 3. Frontend

- [x] 3.1 `ChatService`: a new `messageId` on every message sent, saving or not, while keeping, sending to the saver and resending only when `savesChat()`, not when a `messageId` exists; handle `meet_chat_system_message` (once per `messageId`, also when the history already brought it), mark system messages from live signals and history pages, count them in the "new messages" button; expose each message appended with `quiet` false so `MeetingEventHandlerService` emits `chatMessageReceived` in embedded modes, with the payload of the design; unit tests for what emits and what does not (history, forwarded, held, gap recovery, without `chatRead`) and for a payload with `messageId` in a room that does not save
- [x] 3.2 Chat panel: system message as a centred notice line with links and time; notification titled "Notice" with a two-line preview in the bottom-right corner, action, sound and unread count while the panel is closed; i18n keys in every language file; Karma tests
- [x] 3.3 Embedded command `chatSendMessage` in `EmbeddedCommandService`, through the composer's send path and checks (blank, 500 characters, chat disabled, `chatWrite`, `chatRead`, meeting phase); unit tests
- [x] 3.4 Testapp: a "Send chat message" control and the `chatMessageReceived` event in its log
- [x] 3.5 E2E (`spa`, existing chat spec): "System message received", "Panel closed", "Long text", "Panel open", "Scrolled up when a system message arrives", "System message from the history", "Loaded from the history" (notification)
- [x] 3.6 E2E (`webcomponent`): "Message from another participant", "System message", "Encrypted meeting", "Without chatRead", "History is not replayed", "Host sends a message", "Command without the permission", "Text too long"

## 4. Docs and release

- [x] 4.1 `CHANGELOG.md` 3.11.0 Added: Integration lines for the REST system message, the webhook, the event and the command, and a UI line for system messages and their notification
- [x] 4.2 openvidu.io `next`: chat section of `docs/meet/features/meetings/configuration.md` (system messages, webhook, event, command) and `docs/meet/embedded/reference/webhooks.md` (the chat webhook at most once and only for saved messages; each REST call sends a new message, so a retry duplicates it)
- [x] 4.3 Regenerate the REST API reference (`./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html`) and the embedded reference (`./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`), absolute paths of the openvidu.io checkout
- [x] 4.4 When archiving, update the `meeting-chat` Purpose: surfaces add `chatSendMessage` (REST and command) and `chatMessageReceived` (webhook and event); remove "Chat has no public REST operation, webhook or embedded command or event of its own"

## Workflow

- `./meet.sh verify`, then `refactorer`, then the tests `./meet.sh affected` lists, then `change-reviewer`.
- `/opsx:archive` inside the same pull request, before merging, and `./meet.sh verify --only openspec --all` afterwards.
