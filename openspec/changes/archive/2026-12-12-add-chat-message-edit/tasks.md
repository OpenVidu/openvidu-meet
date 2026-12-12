# Tasks

Second change of the chain that finishes chat phase 2, after `rename-chat-participant-fields` (archived first) and
before `add-chat-message-delete`, `add-chat-message-replies` and `add-chat-mentions`. The tasks follow decisions O1 and
O2 of the proposal, taken by the user on 2026-12-11.

## 1. Typings (main session)

- [x] 1.1 `MeetChatMessage.editDate?: number` with TSDoc (absent when never edited; the time the server stored the edit, or the browser's in the embedded event and in a room that does not save)
- [x] 1.2 Saving connection: `MeetChatSaveMessageType.EDIT = 'chat.edit'`, `MeetChatEditChange { changeId; messageId; text }`, `MeetChatReactionMissing` renamed `MeetChatChangeMissing` and its TSDoc widened to every change; all internal
- [x] 1.3 `MeetWebhookEventType.CHAT_MESSAGE_UPDATED` with `MeetChatMessage` in `MeetWebhookPayload`; `EmbeddedEventName.CHAT_MESSAGE_UPDATED` (payload `MeetChatMessage`) and `EmbeddedCommandName.CHAT_EDIT_MESSAGE` (`{ messageId; text }`, `@permission chatWrite`) with TSDoc and payload map entries
- [x] 1.4 Update the embedded API contract test that freezes the command and event lists

## 2. Backend

- [x] 2.1 `editDate` in `chat-message.schema.ts` and in `toDomain`; no schema version bump (decision O2); unit tests for the mapping
- [x] 2.2 `ChatReactionStoreService` renamed `ChatChangeStoreService` with `react` and `edit`; `ChatMessageRepository.updateText` (atomic, filter by the connection's participant and a different text, returns the document after the update); the `chat.edit` route of `ChatSaveRealtimeHandler.processorOf` after the limiter, one frame at a time; `chat.saved` with `changeId`, `chat.missing` for a message not stored, confirmation without storing for a text that is not a string, is blank once trimmed or is longer than `CHAT_MESSAGE_MAX_LENGTH` (the check `ChatMessageStoreService.store` makes on a message), webhook only when the update matched; unit tests for each outcome, a resend, another sender's message, a system message and a limited frame
- [x] 2.3 `WebhookDispatcherService.sendChatMessageUpdatedWebhook`, and `CHAT_MESSAGE_UPDATED` in its `CHAT_EVENTS` (logged at debug like the other chat events); OpenAPI: `editDate` in the public chat message schema (the internal one references it) with examples, the `chatMessageUpdated` webhook in `webhooks/webhooks.yaml`, the event type in the enums of `webhooks/schemas/meet-webhook.yaml`, `webhooks/schemas/meet-webhook-endpoint.yaml` and `webhooks/requests/webhook-options.yaml`, and `'#/chatMessageUpdated/post'` in `openapi/.redocly.lint-ignore.yaml`; run the OpenAPI lint
- [x] 2.4 Integration tests on a `./meet.sh stack` (`tests/helpers/chat-client.ts`): "Joining after an edit", "Client claims another sender's message", "Edit of a system message", "Oversized edit", "Two edits in a row", "Edit of a message being saved", "Edits spend the saving limit", "Two replicas, an edit and a reaction at once", "Webhook for a stored edit", "Edit sent again", "Room that does not save" (webhook), and the webhook catalogue's "Filtering by an event type"

## 3. Frontend

- [x] 3.1 `ChatService.edit(message, text)`: sets `hasSent`, applies at once, delivers on `DataTopic.CHAT_EDIT` to the readers and queues the edit with the messages and reaction changes; `chat.missing` parks it like a reaction change; unconfirmed and parked edits forwarded to newcomers; an edit received before the chat shows, or for a message not shown yet, held until the first history page or the gap reload is applied; after a gap every message of the fetched pages takes the served text and `editDate` with the own unconfirmed and parked edits on top (O1); the receiving side in `MeetingEventsService` drops an edit whose stream sender is not the message's sender, a system or unknown message or an invalid text; each applied live edit emits `chatMessageUpdated` in embedded modes, built from the `ChatMessage` (which now keeps its sender's `type`, from the history's `participant.type` or the live metadata) with its own `meetingId` and `meetingStartDate`, not from the live participant or the current room; editing, the up arrow and the command offer only messages sent with the current identity (`isLocal` of a history message sent by this browser under an earlier identity is not enough); unit tests for each case, the queue order, a resend, an event for an edit whose sender left right after it and one for a message of an earlier meeting
- [x] 3.2 Chat panel: Edit in the menu of own messages for `chatWrite` holders; the input's editing state ("Editing message", close button, "Enter saves · Esc cancels"), the draft set aside and restored, blank text refused, unchanged text closing without a mark; the up arrow in an empty input and its steps back; the "edited" mark with the edit time on hover; no notice, sound, unread count or scroll on an edit; as the Design artboards "Editar", "EditarAtajo", "Editado" and "AccionesPropio"; i18n keys in every language file; Karma tests
- [x] 3.3 Wizard Meeting step: the note under "Save the room's chat" while it is off; Karma test
- [x] 3.4 Embedded command `chatEditMessage` in `EmbeddedCommandService` through `ChatService.edit`, with the checks of the spec; the `CHAT_EDIT_MESSAGE` case in `iframe-bridge.service.ts`, `chatEditMessage` in the webcomponent `wrapper.ts` and `app.ts`, its parameter in those two and in `EmbeddedCommandService` typed as `EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>` rather than by hand, and their entries in `wrapper.test.ts` and `loader.test.ts`; unit tests
- [x] 3.5 Testapp: an "Edit message" control (message id, text) and `chatMessageUpdated` in its log
- [x] 3.6 E2E (`spa`, chat spec): "Editing a message", "Cancelling", "Draft set aside", "Blank text", "Unchanged text", "Message of an earlier meeting", "Anonymous participant who joined again", "Anonymous participant who reloaded", "Another participant's message", "Up arrow in an empty input", "Up arrow with a draft", "Edit seen by another participant", "Reactions kept", "No notice", "Room that does not save its chat", "Encrypted meeting", "Edit of someone else's message", "Without chatWrite", "Joining while an edit is being saved", "Connection lost for a while", the changed "Pointer over another participant's message", "Own message", "Read-only participant"; and, in the describe 'Saving connection opened at the first message' of `chat.test.ts`, "First edit opens the connection" and the changed "Participant who never writes"
- [x] 3.7 E2E (`console`): "Saving turned off disables the question" with the wizard's note
- [x] 3.8 E2E (`webcomponent`): "Event for an edit", "Event in a room that does not save", "Edited message in the history", "Host edits a message", "Same text", "Another participant's message", "Unknown message", "Text too long", "Without chatRead", "Without the permission"

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`, unreleased release, Added: a UI line for editing one's chat messages, and an Integration line for the `chatMessageUpdated` webhook and event and the `chatEditMessage` command
- [x] 4.2 openvidu.io `next`, `docs/meet/features/meetings/configuration.md`: editing in the chat section (who edits what, the up arrow, "edited" and its time, no notice), the event and the command, and that in a room that does not save its chat someone who reconnects keeps the earlier text and someone who joins later sees nothing earlier; the wizard's note in the chat saving section
- [x] 4.3 openvidu.io `next`, `docs/meet/embedded/reference/webhooks.md`: `chatMessageUpdated`, sent at most once per stored edit and only in rooms that save their chat, carrying the message
- [x] 4.4 Regenerate the REST API reference (`./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html`) and the embedded reference (`./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`), absolute paths of the openvidu.io checkout
- [x] 4.5 When archiving, add `chatEditMessage` and `chatMessageUpdated` to the surfaces of the `meeting-chat` Purpose, and "edits" to its summary

## Workflow

- `./meet.sh verify`, then `refactorer`, then the tests `./meet.sh affected` lists, then `change-reviewer`.
- `/opsx:archive` inside the same pull request, before merging, and `./meet.sh verify --only openspec --all` afterwards.
