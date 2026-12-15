# Tasks

Starts once openvidu-meet pull request 329 (`chat-mentions-in-text`) is in the base branch.

## 1. Typings (main session)

- [x] 1.1 `chatMessageIdOf` and `isChatMessageIdOf` (`@internal`, design D1) with their TSDoc, and the TSDoc of `MeetChatMessage.messageId` saying its form and that it is unique in the room, with the other texts that say otherwise corrected (`chat.ts`, `MeetChatMessageReplyTo` in `chat-message.entity.ts`)
- [x] 1.2 `participantIdentity` removed from the payloads of `chatReactToMessage` and `chatDeleteMessage` and from the `replyTo` of `chatSendMessage`, which takes `{ messageId }`; `channel` added to `MeetChatMessageReactionsChangedPayload`; `embedded-api-contract.test.ts` freezes names only, so it stays as it is; `./meet.sh build-typings` and `./meet.sh verify` pass

## 2. Backend

- [x] 2.1 `ChatMessageStoreService.store` checks the id against its sender and `validReplyTo` against the reply's `participantIdentity` (design D1 and Lengths); unit tests in `chat-message-store.service.test.ts` for the own id, another participant's, an identity that is the start of another, a bare UUID and a reply to a message of a sender with a long identity
- [x] 2.2 The `chatMessageReactionsChanged` webhook carries `channel`; `webhook-dispatcher.service.test.ts` and `chat-change-store.service.test.ts` updated
- [x] 2.3 `tests/helpers/chat-client.ts` gives its messages ids of their sender; `chat-saver.test.ts` covers "Copied id in a room that saves its chat" and `chat-messages.test.ts` "System message"
- [x] 2.4 OpenAPI: `messageId` in `meet-chat-message.yaml` (form, example, unique in the room), `replyTo` in the same file (its `participantIdentity` no longer says that an id is unique per sender only), and `channel` (required) in `meet-chat-message-reactions-changed-event.yaml`; the API lint passes

## 3. Frontend (shared-meet-components) and testapp

- [x] 3.1 `ChatService.sendMessage` creates the id with `chatMessageIdOf` and `addRemoteMessage` drops one that is not its sender's; Karma specs, with no notice, unread count or event for a dropped message, and a live reply to a message of a sender with a long identity that keeps its quote
- [x] 3.2 `EmbeddedCommandService` looks a message up by `messageId` alone (design D2) and the event `chatMessageReactionsChanged` carries `channel`; `embedded-command.service.spec.ts` and `iframe-bridge.service.spec.ts` updated, with the scenarios that pass an identity that is ignored
- [x] 3.3 Testapp: the three `participantIdentity (optional)` fields and `senderOf` removed

## 4. End-to-end

- [x] 4.1 `e2e/chat.test.ts`: "Id copied from another participant", in a plain room and an encrypted one, with `sendFromModifiedClient`
- [x] 4.2 `webcomponent/tests/e2e/commands.test.ts` and `events.test.ts`: the three commands with `messageId` alone, "Message of the history", and `channel` in `chatMessageReactionsChanged`; `command-results.test.ts`: the test of two senders with the same id is removed and the others pass `messageId` alone; the helpers of `testapp.helper.ts` lose the sender's identity

## 5. Release surfaces

- [x] 5.1 `CHANGELOG.md`, 3.11.0: the "Chat replies" line of the API says `replyTo: { messageId }` and no longer that the commands take `participantIdentity`, and the "Chat reactions" one that `chatMessageReactionsChanged` carries `channel`; no line of its own, since the feature is unreleased
- [x] 5.2 openvidu.io (`next`): regenerate the embedded API reference (`./meet.sh build-webcomponent-doc`) and the REST API reference (`./meet.sh build-rest-api-doc`); no feature page changes

## Workflow follow-up

- `./meet.sh verify`, `refactorer`, the tests of `./meet.sh affected`, `change-reviewer`.
- `/opsx:archive` inside the pull request, then `./meet.sh verify --only openspec --all`.
