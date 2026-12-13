# Tasks

First change of the chain that finishes chat phase 2, before `add-chat-message-edit`, `add-chat-message-delete`,
`add-chat-message-replies` and `add-chat-mentions`, each archived before the next is implemented.

## 1. Typings (main session)

- [x] 1.1 `MeetChatMessageParticipant { participantIdentity?; participantName?; type }` and `MeetChatMessageReactionParticipant { participantIdentity; participantName? }` with their TSDoc; no deprecated alias
- [x] 1.2 Build the typings and fix every compile error the rename reveals in the backend, the library and the webcomponent, so the next groups start from a building tree

## 2. Backend

- [x] 2.1 `chat-message.schema.ts`: `participant.participantIdentity`, `participant.participantName`, `reactionEntries` items `{ reaction, participantIdentity, participantName? }`, the unique index on `participant.participantIdentity`; no schema version bump and no migration; `ChatMessageRepository` filters and `toDomain`, `ChatHistoryService`, `ChatMessageStoreService`, `ChatReactionStoreService`, `ChatSaveRealtimeHandler`, `ChatSystemMessageService`, `WebhookDispatcherService`; unit tests updated
- [x] 2.2 OpenAPI: the public and internal chat message schemas, the reaction schema and every example of a chat message or a reactions payload (REST responses and webhooks); run the OpenAPI lint
- [x] 2.3 Integration tests (`chat-messages.test.ts`, `chat-saver.test.ts`, `tests/helpers/chat-client.ts`) assert the new names, including `chatMessageReceived` "Participant's message saved" and `chatMessageReactionsChanged` "Webhook for a stored change"

## 3. Frontend, webcomponent and testapp

- [x] 3.1 Library: the mapping of served messages in `ChatService`, the `MeetChatMessage` and reactions payloads the embedded events emit, `withReaction` and the reactions tooltip; Karma tests updated
- [x] 3.2 Webcomponent e2e (`events.test.ts`, `commands.test.ts`, helpers) and the testapp read `participantIdentity` and `participantName`: in `tests/e2e/events.test.ts`, 'should tell both hosts about a message, with who sent it, and about a system message' (its sender assertions) and 'should tell both hosts the whole state of the reactions of a message, with who reacted' (its participant assertions), and the `reactionsOf` helper they share; run both in the `webcomponent` e2e project

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`: no line. The 3.11.0 lines of the chat do not name the renamed fields, and a change to a feature of the unreleased version belongs to that feature's entry (`.claude/rules/changelog.md`)
- [x] 4.2 Regenerate the embedded reference (`./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`) and the REST API reference (`./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html`), absolute paths of the openvidu.io checkout on `next`; no hand-written page names the fields

## Workflow

- `./meet.sh verify`, then the tests `./meet.sh affected` lists, then `change-reviewer`. No `refactorer`: the change
  adds no product code.
- `/opsx:archive` inside the same pull request, before merging, and `./meet.sh verify --only openspec --all`
  afterwards.
