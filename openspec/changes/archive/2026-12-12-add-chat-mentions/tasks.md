# Tasks

Fifth and last change of the chain that finishes chat phase 2, after `add-chat-message-replies` (archived first). The
tasks follow decisions O1 to O3 of the proposal and the user's decision that opening the chat panel from the toolbar
closes a mention notice, all taken on 2026-12-11.

## 1. Typings (main session)

- [x] 1.1 `MeetChatMessage.mentions?: MeetChatMessageMention[]` with `MeetChatMessageMention = { type: 'meeting' } | { type: 'participant'; participantIdentity; participantName }` and TSDoc (authoritative: who is notified and highlighted; the text keeps `@name` as typed; replaced by an edit, absent once deleted)
- [x] 1.2 `MeetChatSaveRequest.mentions?`, `MeetChatEditChange.mentions?` and `MeetChatStreamAttribute.MENTIONS`; internal
- [x] 1.3 `mentions?` in the `chatSendMessage` and `chatEditMessage` command payloads, with TSDoc (shape checked, at most 50 entries and 8 KB as JSON; on `chatEditMessage` absent keeps the current ones and an edit never notifies)

## 2. Backend

- [x] 2.1 `mentions` in `chat-message.schema.ts` and `toDomain`; `ChatMessageStoreService.store` and `ChatChangeStoreService.edit` keep the well-formed entries and drop a list over 50 entries or 8 KB as JSON; `chat.edit` always carries the whole list after the edit, and an empty or absent one unsets `mentions`; an edit is a no-op only when the text and the normalized mentions (duplicates collapsed, entries in the field order `type`, `participantIdentity`, `participantName`, a missing list equal to `[]`) are both unchanged; `markDeleted` unsets them; unit tests (a mention, `meeting`, malformed entries dropped, an edit changing only the mentions, a resend, a deletion)
- [x] 2.2 OpenAPI: `mentions` in the public chat message schema (the internal one references it) with examples, and in the `chatMessageReceived` and `chatMessageUpdated` webhook examples; run the OpenAPI lint
- [x] 2.3 Integration tests on a `./meet.sh stack`: "Webhook of a mention", "Edit replaces the mentions", "Deletion drops the mentions", and a history page serving `mentions`

## 3. Frontend

- [x] 3.1 `ChatService`: `mentions` on sending and editing (stream attribute, `chat-edit` body, `chat.save`, `chat.edit`; on an edit always the whole list after it, the command filling it from the shown message when `mentions` is left out), kept on receiving when well-formed (a list over 50 entries or 8 KB as JSON dropped whole), mapped from the history pages and the gap reload (`fetchPage`); an edit is a no-op only when the text and the normalized mentions are both unchanged; the `chatMessageReceived` and `chatMessageUpdated` events carry `mentions` (`meeting-event-handler.service.ts`), `chatMessageDeleted` does not; `append` stops counting the local participant's own messages; each new message from another participant classified as mentioning or not from `mentions` and the local identity; edits and messages that are not new never notify; unit tests
- [x] 3.2 Chat input: the `@` list (`@meeting` first, participants holding `chatRead` but oneself, filtered, names that differ only in accents or case told apart, updated when someone leaves), arrows, Enter, click and Esc; the mentions kept on send and on saving an edit; editing starts from the current mentions; as the Design artboard "MencionLista"; Karma tests
- [x] 3.3 Highlights in the message item (the message for the mentioned participant, every `@name` of a listed mention and `@meeting` in the text, links kept) and the new-messages button's "You were mentioned · N new", which drops "You were mentioned" when the mentioning message is deleted (as in "Deleted while scrolled up"); as the Design artboards "Mencionado" and "MencionadoLeyendo"; Karma tests
- [x] 3.4 The mention notice in place of the new-message notice with the panel closed: a `NotificationService` notification without `durationMs`, apart from the new-message notice, with `NotificationOptions.reply` (placeholder, 500-character limit, `send(text)`) rendered by `NotificationsComponent`; "<sender> mentioned you" with the name as set (not upper-cased), the text, the reply field only with `chatWrite`, sending a reply to that message, closing and clearing the mark without touching the count; kept until used, closed, replaced by a newer mention notice, its message deleted or the chat panel opened; while it is on screen, plain and system messages raise nothing and only count; the mention mark on both renderings of the chat button (`toolbar-panel-buttons.component.html`); as the Design artboard "AvisoMencion"; i18n keys in every language file; Karma tests, among them the own messages that never add to the unread count (from the notice and by `chatSendMessage` with the panel closed)
- [x] 3.5 Embedded `chatSendMessage` and `chatEditMessage` with `mentions`: validation and rejections, `chatEditMessage` without `mentions` keeping the current ones; their parameters in `EmbeddedCommandService`, the webcomponent's `app.ts` and `custom-element/wrapper.ts` typed from `EmbeddedCommandPayloadFor<...>`; `wrapper.test.ts` passes `mentions` through; unit tests
- [x] 3.6 Testapp: a mentions field (JSON) in the send and edit message controls
- [x] 3.7 E2E (`spa`, chat spec): "Mentioning someone", "The list", "Names that read the same", "Someone who leaves", "Mentioning the whole meeting" (both requirements), "Removed from the text", "Highlighted for the mentioned participant", "Text that names someone not mentioned", "From the history", "Deleted mention", "Mentioned with the chat closed", "Using the notice", "Replying from the notice", "Read-only participant mentioned", "Plain message after a mention", "Newer mention", "Panel opened from the toolbar", "Mention added by an edit", "Mentioning message deleted", "Mention notice on screen" (system message), "Panel open at the end", "Panel scrolled up", "Mention instead of the notice", "Scrolled up when a mention arrives", "Someone who left"
- [x] 3.8 E2E (`webcomponent`): "Event of a mention of the meeting", "Host mentions a participant", "Malformed mentions", "Host replaces the mentions", "Mentions left out", "Deleted message" (`chatEditMessage`), "Own message with the panel closed"

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`, unreleased release, Added: a UI line for mentions with `@` and `@meeting`, the mention notice with its reply field and the mark on the chat button, and an Integration line for `mentions` in chat messages and in the embedded `chatSendMessage` and `chatEditMessage` commands
- [x] 4.2 openvidu.io `next`, `docs/meet/features/meetings/configuration.md`: mentions in the chat section (the list, `@meeting` for anyone who can write, highlights, the notice and its reply field, the mark, edits never notify), `mentions` in the events and the commands and that the text alone mentions nobody, and that the REST `chatSendMessage` sends no mentions
- [x] 4.3 Regenerate the REST API reference (`./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html`) and the embedded reference (`./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`), absolute paths of the openvidu.io checkout
- [x] 4.4 When archiving, add "mentions" to the summary of the `meeting-chat` Purpose

## Workflow

- `./meet.sh verify`, then `refactorer`, then the tests `./meet.sh affected` lists, then `change-reviewer`.
- `/opsx:archive` inside the same pull request, before merging, and `./meet.sh verify --only openspec --all` afterwards.
