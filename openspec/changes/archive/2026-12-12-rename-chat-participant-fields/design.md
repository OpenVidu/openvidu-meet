# Design

A rename across the packages, with no architecture decision and no new mechanism.

## Approach

- **Typings**: `MeetChatMessageParticipant { participantIdentity?; participantName?; type }` and
  `MeetChatMessageReactionParticipant { participantIdentity; participantName? }` in
  `database/chat-message.entity.ts`, with the TSDoc moved over. `MeetChatHistoryMessageParticipant` inherits them. No
  alias.
- **Backend**: `chat-message.schema.ts` stores `participant.participantIdentity` and `participant.participantName`,
  and `reactionEntries` items as `{ reaction, participantIdentity, participantName? }`; the unique index becomes
  `{ roomId, 'participant.participantIdentity', messageId }`, which `MigrationService.runIndexMigrations`
  (`syncIndexes`) creates at startup while dropping the old one. `CHAT_MESSAGE_SCHEMA_VERSION` and `MIGRATION_REV`
  do not move: no document is rewritten (the user's decision). Every reader follows: `ChatMessageRepository` (the
  upsert, the reaction update and `messageExists` filters, `toDomain`'s grouping), `ChatHistoryService` (the former
  member check reads the sender identity), `ChatMessageStoreService`, `ChatReactionStoreService`,
  `ChatSaveRealtimeHandler` (the connection's participant, its address and the limiter key), `ChatSystemMessageService`
  and `WebhookDispatcherService`.
- **OpenAPI**: `meetings/schemas/meet-chat-message.yaml` (`participant` properties and the `reactions` example),
  `meetings/schemas/meet-chat-message-reaction.yaml` (`participants` items), the internal
  `meetings/internal/schemas/meet-chat-message.yaml`, which defines its own `participant` object inline with the
  property keys `identity` and `name` (renamed there, not only in the `$ref` paths they point to), and every example that shows a chat message or a
  reactions payload (`responses/success/send-chat-system-message.yaml`, `internal/responses/success/list-chat-messages.yaml`,
  `webhooks/webhooks.yaml`, `webhooks/schemas/meet-chat-message-reactions-changed-event.yaml`).
- **Frontend library**: where `ChatService` maps a served `MeetChatHistoryMessage` to `ChatMessage` and where the
  embedded events build a `MeetChatMessage` or a reactions payload (`meeting-event-handler.service.ts`,
  `meeting-events.service.ts`); `withReaction` and the reactions tooltip compare `participantIdentity`.
- **Webcomponent and testapp**: the e2e helpers and assertions that read `participant.identity`
  (`tests/e2e/events.test.ts`, `tests/e2e/commands.test.ts`, `tests/helpers/*`), and the testapp event log if it
  prints the field.
- **Tests**: every unit and integration test that builds or asserts these fields (`chat-message.repository.test.ts`,
  `chat-history.service.test.ts`, `chat-message-store.service.test.ts`, `chat-reaction-store.service.test.ts`,
  `chat-system-message.service.test.ts`, `webhook-dispatcher.service.test.ts`, `mongoose-schemas.test.ts`,
  `chat-messages.test.ts`, `chat-saver.test.ts`, `tests/helpers/chat-client.ts`, `chat.service.spec.ts`,
  `chat-panel.component.spec.ts`).

A `rg -n "participant\.(identity|name)|identity:|'participant\.identity'"` over `meet-ce/` and `testapp/` after the
change finds only the internal names the proposal keeps (`MeetChatReactionChange.sender`, the frontend's
`ChatMessage.identity`, LiveKit's `participant.identity`).

## Several replicas

Nothing changes: all replicas run the same version and the documents have one shape.

## Risks

- A development database holding chat messages stored by the earlier code reads them without a sender identity, and
  the old unique index is dropped at startup; such databases are dropped (proposal's Assumptions).
