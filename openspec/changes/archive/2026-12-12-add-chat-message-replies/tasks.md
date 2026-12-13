# Tasks

Fourth change of the chain that finishes chat phase 2, after `add-chat-message-delete` (archived first) and before
`add-chat-mentions`. The tasks follow decisions O1 to O3 of the proposal, taken by the user on 2026-12-11.

## 1. Typings (main session)

- [x] 1.1 `MeetChatMessage.replyTo?: MeetChatMessageReplyTo { messageId; participantIdentity }` with TSDoc (absent when the message replies to nothing and once it is deleted; no copy of the original)
- [x] 1.2 `MeetChatSaveRequest.replyTo?` and the stream attributes `MeetChatStreamAttribute.REPLY_TO_MESSAGE_ID` and `REPLY_TO_PARTICIPANT_IDENTITY`; internal
- [x] 1.3 `replyTo?: { messageId }` in the `chatSendMessage` command payload, with TSDoc saying when it is rejected

## 2. Backend

- [x] 2.1 `replyTo` in `chat-message.schema.ts` and `toDomain`; `ChatSaveRealtimeHandler` passes it from `chat.save`; `ChatMessageStoreService.store` keeps it only when both ids are strings of at most 256 characters; `markDeleted` unsets it; unit tests for a valid, a malformed and a deleted reply
- [x] 2.2 OpenAPI: `replyTo` in the public chat message schema (the internal one references it) with examples, and in the `chatMessageReceived` and `chatMessageUpdated` webhook examples; run the OpenAPI lint
- [x] 2.3 Integration tests on a `./meet.sh stack`: "Webhook of a reply", "Joining after a reply" (history), "Original never stored" (the reply stored without its original), "Deleted reply" (webhook without `replyTo`)

## 3. Frontend

- [x] 3.1 `ChatService.sendMessage(text, replyTo?)` puts `replyTo` in the stream attributes and `chat.save`; the receiving side keeps a valid `replyTo`; forwarded messages carry it; the history pages (`fetchPage`) and the gap reload map `replyTo` from the served messages; applying a deletion drops it, and closes "Replying to" when it deletes the message being replied to, keeping the input's text; the `chatMessageReceived` and `chatMessageUpdated` events carry `replyTo` (`meeting-event-handler.service.ts`), `chatMessageDeleted` does not; unit tests
- [x] 3.2 Chat panel: Reply in the bar and the menu (not on system or deleted messages, only with `chatWrite`); the reply bar above the input, its close button and Esc, excluded with the editing state; the quote above a reply resolved at render time (current text, "Deleted message", the sender's name and "Earlier message" while not loaded, "Message not available"); using the quote scrolls and highlights, loading earlier pages until found or none left, stopped by a scroll; double click left alone; as the Design artboards "Responder", "CitaOriginal", "Borrados", "AccionesPropio" and "AccionesAjeno"; i18n keys in every language file; Karma tests, among them a quote whose original is in no page that reads "Message not available" once no earlier page is left, and the quote of "Original never stored"
- [x] 3.3 Embedded `chatSendMessage` with `replyTo`: resolution of the sender identity and the rejections of the spec in `EmbeddedCommandService`; the `chatSendMessage` parameter of `EmbeddedCommandService`, the webcomponent's `app.ts` and `custom-element/wrapper.ts`, typed by hand as `{ text: string }` today, typed as `EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>['message']`; `wrapper.test.ts` passes `replyTo` through; unit tests
- [x] 3.4 Testapp: a "reply to message id" field in the send message control
- [x] 3.5 E2E (`spa`, chat spec): "Replying", "Reply from the menu", "Cancelling", "Double click", "The original's sender is not notified twice", "Room that does not save its chat", "Original deleted while replying", "Edited original", "Deleted original", "Original sent before joining a room that does not save", "Original not loaded yet", "Original shown", "Original in history not loaded yet", "Joining after a reply", "Deleted reply" (the deleted line without a quote), "Pointer over another participant's message", "Own message", "Another participant's message with chatAdmin", "Read-only participant" (actions)
- [x] 3.6 E2E (`webcomponent`): "Event of a reply", "Host sends a reply", "Reply to an unknown message", "Reply to a system message"

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`, unreleased release, Added: a UI line for replying to chat messages with a quote that leads to the original, and an Integration line for `replyTo` in chat messages and in the embedded `chatSendMessage` command
- [x] 4.2 openvidu.io `next`, `docs/meet/features/meetings/configuration.md`: replies in the chat section (Reply, the quote and what it says for edited, deleted and unavailable originals, going to the original), `replyTo` in the events and the command, and that the REST `chatSendMessage` sends no replies
- [x] 4.3 Regenerate the REST API reference (`./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html`) and the embedded reference (`./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`), absolute paths of the openvidu.io checkout
- [x] 4.4 When archiving, add "replies" to the summary of the `meeting-chat` Purpose

## Workflow

- `./meet.sh verify`, then `refactorer`, then the tests `./meet.sh affected` lists, then `change-reviewer`.
- `/opsx:archive` inside the same pull request, before merging, and `./meet.sh verify --only openspec --all` afterwards.
