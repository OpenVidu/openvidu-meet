# Tasks

Starts from a base with `chat-unique-message-id` and `data-topic-permissions` (openvidu-meet pull request 330). The
end-to-end tests that a modified client needs fail until `openvidu/openvidu-server:main` contains
OpenVidu/openvidu-livekit pull request 42; until then they are reported as not run, and this pull request does not merge
without them.

## 1. Typings (main session)

- [x] 1.1 `MeetChatChannel`, `channel` in `MeetChatMessage`, `chatMessageReactionsChanged`, the `chatSendMessage` payload and the internal saving requests, `MeetDataTopicPrefix.CHAT_MODERATORS`, the signal `chat.moderators.system` and the function that says who reads and writes a channel (design D1), with their TSDoc and unit tests; `./meet.sh build-typings` and `./meet.sh verify` pass

## 2. Backend

- [x] 2.1 `buildDataTopics` takes the role (design D2); `room-member-grant.test.ts` covers a moderator with and without `chatWrite`, one without `chatRead`, a speaker with both and the chat off; `update-participant.test.ts` and `update-room-member.test.ts` read the live attribute after a promotion, a demotion and a change of base role
- [x] 2.2 Saving connection (design D3): the right read on each request, left unconfirmed when LiveKit cannot be read or does not list the participant, and the channel of each change; `chat-save-realtime.handler.test.ts` and `chat-change-store.service.test.ts`; `chat-saver.test.ts` covers the saving part of "Speaker writes with a modified client", "Speaker changes a moderators' message", "First message after a promotion", "Demotion handled by another replica" and "Webhooks of the moderators chat"
- [x] 2.3 `channel` in the Mongoose schema, the two indexes, the v3 to v4 migration with its version and `MIGRATION_REV` (design D4); `chat-message-migrations.test.ts`, `mongoose-schemas.test.ts` and `chat-message.repository.test.ts`
- [x] 2.4 `chatListMessages` with `channel`; `chat-messages.test.ts` covers `403` for a speaker, `401` for the token held before a demotion, `422`, and each channel served apart with `current_meeting` and `all_meetings`
- [x] 2.5 REST `chatSendMessage` with `channel`: request schema, topic, storage and webhook; `chat-messages.test.ts` covers "System message for the moderators", "No moderator in the meeting" and "Unknown channel"
- [x] 2.6 OpenAPI: `channel` in `meet-chat-message.yaml`, `send-chat-system-message.yaml`, `meet-chat-message-reactions-changed-event.yaml` and the internal `chatListMessages`, and the note about filtering by `channel` in the four webhooks; the API lint passes

## 3. Frontend: one state per channel, no new behavior

- [x] 3.1 `ChatChannelState` out of `ChatService` and `ChatConversationComponent` out of `ChatPanelComponent` (design D5 and D6), with the single channel `all`; the current Karma specs and `e2e/chat.test.ts` pass without changing an assertion

## 4. Frontend: the moderators chat

- [x] 4.1 Second channel in `ChatService`: topics, readers, `@` list, the discarding of what a participant who may not write sends, history, forwarding of unconfirmed messages, the state created or thrown away with the role and what arrives between a promotion and the new token; Karma specs
- [x] 4.2 `ChatListComponent` and the header of the panel: rows, unread counts, label, arrow, phone; the sum in the chat button; what the chat says above its messages and when it is empty; the icons it uses declared in `icons/`; Karma specs
- [x] 4.3 Notices: label, chat they open, reply to its chat, the panel open on the other chat or the list, the different-key notice and the second line of the role notice and of the permissions notice; Karma specs
- [x] 4.4 Texts in the 10 languages
- [x] 4.5 `EmbeddedCommandService.chatSendMessage` with `channel` and its failures, and the chat events with the channel of their message (`storedChatMessageOf` writes `all` today); `embedded-command.service.spec.ts` and `iframe-bridge.service.spec.ts`; testapp: the channel field of `chatSendMessage`

## 5. End-to-end

- [x] 5.1 New `e2e/moderators-chat.test.ts`, added to `scripts/dev/test-areas.mjs`: the scenarios of "Moderators chat" (except the events and the webhooks), "Gaining or losing the moderators chat", "List of chats", "Notices of the two chats", "What the moderators chat says about itself" and "Moderator on a phone"
- [x] 5.2 In the same file, with the modified client: "Speaker writes with a modified client" (the media server part) and "Moderator writes to a speaker with a modified client"
- [x] 5.3 `e2ee.test.ts`: the three scenarios of "Moderators chat in encrypted meetings"
- [x] 5.4 `webcomponent/tests/e2e/commands.test.ts` and `events.test.ts`: the new scenarios of `chatSendMessage` and "Events of the moderators chat"

## 6. Release surfaces

- [x] 6.1 `CHANGELOG.md`, 3.11.0: one line in the API section (`channel: 'moderators'` in `chatSendMessage`, command and REST, and in the events and webhooks, with the warning to filter by `channel` before showing the chat to everyone) and one in the UI section (the moderators chat and the list of chats)
- [x] 6.2 openvidu.io (`next`) `docs/meet/features/meetings/configuration.md`: the two chats, who reads each one and that the moderators chat has no setting
- [x] 6.3 openvidu.io `docs/meet/features/rooms/access.md`: the moderator role gives the moderators chat
- [x] 6.4 openvidu.io `docs/meet/features/meetings/e2e-encryption.md`: the moderators chat in an encrypted room and its limit
- [x] 6.5 openvidu.io `docs/meet/embedded/reference/webhooks.md`: filtering by `channel`
- [x] 6.6 openvidu.io: regenerate the embedded API reference (`./meet.sh build-webcomponent-doc`) and the REST API reference (`./meet.sh build-rest-api-doc`)
- [x] 6.7 `## Purpose` of `openspec/specs/meeting-chat/spec.md`: the moderators chat, its list and `docs/meet/embedded/reference/webhooks.md`

## Workflow follow-up

- `./meet.sh verify`, `refactorer`, the tests of `./meet.sh affected`, `change-reviewer`.
- `/opsx:archive` inside the pull request, then `./meet.sh verify --only openspec --all`.
