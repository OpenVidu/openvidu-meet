# Tasks

Branch `feat/chat-ws`, stacked on `feat/chat-history` (#287); its pull request targets that branch and is retargeted to
`main` once #287 merges. Nothing is measured in this change: the measurement goes after the optimization phase of both
strategies (proposal, Decisions).

## 1. Typings (main session)

- [x] 1.1 `chat.ts`: `MeetChatSaveTransport` (`participant`, `websocket`) and the saving connection's messages (`chat.ready` without data, `chat.save` with `{ messageId, text }`, `chat.saved` with `{ messageId }`) and credential parameter (`roomMemberToken`), each with a TSDoc that says it is internal; the TSDoc of `MEET_CHAT_SAVER_IDENTITY` says it applies with the `participant` save transport; re-export through `index.ts`
- [x] 1.2 `websocket.ts`: the TSDoc of `MeetWebSocketMessage` covers both directions (a client message goes to the feature that opened the connection) and the one of `MeetWebSocketCloseCode.FORBIDDEN` says no feature knows the credential or its feature refuses it

## 2. Backend: the variable, the meeting's transport and the shared store step

- [x] 2.1 `environment.ts`: `MEET_ENV.CHAT_SAVE_TRANSPORT` from `MEET_CHAT_SAVE_TRANSPORT`, `participant` by default and for an unknown value, with a warning that names the variable and the value; printed by `logEnvVars()`; unit test for the three cases
- [x] 2.2 `MeetRoomHelper.toLivekitRoomMetadata` writes `chatSaveTransport` only for `websocket`; `MeetRoomHelper.metadataChatSaveTransport` reads it (absent is `participant`); unit tests, including metadata of a default deployment unchanged
- [x] 2.3 `ChatSaverService.savesChat` requires the `participant` transport; integration tests "Default transport", "Nothing joins with the websocket transport" and "Variable changed while a meeting goes on" (a meeting stamped `participant` keeps its saver with the variable at `websocket`)
- [x] 2.4 Move what `ChatSaverService.saveMessage` does after reading its stream into one store step both transports call (`ChatMessageStoreService`, design "The store step is shared"): dropped, confirmed unstored, stored with its webhook, failed; `ChatSaverService` keeps only reading the stream, finding the sender and confirming by signal; its existing tests pass unchanged; unit tests of the store step

## 3. Backend: client messages, context and recheck on the realtime channel

- [x] 3.1 `WebSocketFeature.onMessage`, a context returned by `resolve` and kept on the connection, `WebSocketFeature.onRecheck`, `WebSocketService.recheck(roomId, address?)` over the existing Redis channel, and closing a connection with a code from its feature (design "What a realtime connection gains"); update the comment of `WEBSOCKET_MAX_PAYLOAD_BYTES`
- [x] 3.2 `tests/integration/websocket/websocket.test.ts`: "Client sends a message" (a frame its feature does not accept, a frame that is not JSON, a feature without the hook: ignored, connection open), a frame its feature accepts reaches the hook with the connection's context, `recheck` runs the hook on the replica that holds the connection when another one publishes it, for one address and for a whole room, and nothing is written to the socket for it

## 4. Backend: chat saving over the connection

- [x] 4.1 `ChatSaveRealtimeHandler` registered in the container and created at startup next to the waiting participants' handler: `resolve` (design "Open": a refused token resolves to null, only a failure to check is thrown, LiveKit read through `findRoom` and `findParticipant`), `chat.ready` from `onOpen`, `onMessage` for `chat.save` through the store step with the confirmation on the socket (one at a time per connection, one that arrives meanwhile is ignored), `onRecheck` (bounded by `WEBSOCKET_CREDENTIAL_TIMEOUT`, one at a time per connection; a check that fails or times out is logged and leaves the connection open), and the 5-minute check with jitter (`CHAT_SAVE_RECHECK_INTERVAL` in `internal-config.ts`, shortened with `setInternalConfig` only by the tests of the periodic check, so that the others prove the notice)
- [x] 4.2 Publish `recheck` from `ParticipantTokenRevocationService.revokeIssuedTokens`, `FrontendEventService.sendParticipantPermissionsUpdatedSignal`, and the `participant_left` and `room_finished` handlers of `LivekitWebhookService`, without a construction cycle (backend `CLAUDE.md`, DI); the publish is not awaited, and one that fails is logged and does not fail its caller
- [x] 4.3 Integration tests, in the existing chat suites, of the scenarios of `Saving connection of a participant` ("Message stored and confirmed", "Message sent before the previous one is confirmed", "Connection to the meeting lost and back" on the server side, "Connections on different replicas", "The replica holding the connection stops"), `Who may open a saving connection` (its four scenarios), `A saving connection ends with the right to write` (its six scenarios, also for a user whose role change takes `chatWrite` away; "Notice lost between replicas" with the interval shortened), `A saving connection that cannot be checked stays open` (both, with the interval shortened and the check's Redis read made to never settle), `A stored copy is not compared with the delivered message` (both), `Save transport of a meeting` ("websocket transport", "Replicas with different values"), `Chat save transport` and "Media server unreachable over WebRTC, with websocket" of `deployment` (`LIVEKIT_URL_PRIVATE` unreachable, the history holds `hello`), and the two new scenarios of `Credentials of a realtime connection`
- [x] 4.4 `meet-ce/backend/CLAUDE.md`: the WebSocket channel paragraph (client messages, context, recheck) and the chat saver paragraph (the transport of a meeting, the shared store step, the saving connection)

## 5. Backend: both transports in the chat suites

- [x] 5.1 `tests/helpers/chat-client.ts` sends a participant's message through either transport, so one test body serves both
- [x] 5.2 Run with both transports (`describe.each`) every transport-neutral case of `chat-saver.test.ts` and `chat-messages.test.ts`: stored with its sender, `$` texts, the same message id from two senders, the client that claims another sender, over 500 characters and blank confirmed unstored, an invalid message id dropped, a failed write stored on the resend (with `websocket`, the scenario "Resend with the websocket transport"), the `chatMessageReceived` cases, "Saving is invisible in the meeting", "Saving with several replicas", and "Two replicas" of the system messages (the history reads seed their messages through the repository, so they are the same with both and run once); the cases that are the hidden participant's (its mark, the room its join creates, the stream size, the binding release, the takeover) stay `participant` only

## 6. Frontend

- [x] 6.1 `parseMeetingChatSaveTransport` in `room-metadata.utils.ts` with its spec
- [x] 6.2 Meeting-side `WebSocketService`: `send(type, data)`, and a second session for the saving connection that reuses the session logic without sharing the waiting participant's connection, its `isConnected` or its `stopReason`; a session may name the message that marks it open, so that a close before it counts as a failed attempt and keeps the backoff growing; specs
- [x] 6.3 `ChatService`: the two branches of the design ("Meeting client"); with `websocket`, open the saving connection while the participant can send in a meeting that saves through it, treat `chat.ready` as its opening and resend at once then, reopen it with a renewed room member token, after a forbidden close renew the token once through `refreshToken` (not `updateTokenInMeeting`) and try again, never leaving the meeting when that renewal is refused (its `regenerateToken` fallback sends `SKIP_AUTH_RECOVERY`, through optional headers the scheduled refresh does not pass), keep the connection closed while the participant is not connected to the meeting (`MeetingLiveKitService.isConnected()`) and open it when they are again, close it on leaving; `chat.saved` confirms; one console warning per meeting after three failed attempts in a row; Karma specs for both transports (stored once on resend, order kept, connection lost and reopened, nothing sent before `chat.ready`, forbidden not retried with the same token beyond the two exceptions, a refused renewal after a forbidden close keeps the participant in the meeting, a forbidden close during a kick with refresh and regeneration both refused with `401` neither logs out nor navigates, "Connection to the meeting lost and back", the warning, nothing opened in a meeting that does not save, is encrypted or saves through `participant`)
- [x] 6.4 E2E (`spa`, `chat.test.ts`): "Network that blocks the connection" and "Connection opens later", which run only against a backend started with `websocket`

## 7. Both transports in the e2e suites and CI

- [x] 7.1 `scripts/dev/stack.mjs` lets `MEET_CHAT_SAVE_TRANSPORT` through to the backend it starts (it drops the caller's `MEET_*` variables today), and `./meet.sh stack up` documents it in its help
- [x] 7.2 CI: a job of its own (`chat-websocket-e2e`, "Chat saved over WebSocket") runs `chat.test.ts` against a backend started with `websocket`, selected when `frontend-e2e` is and the diff touches the saved chat or the realtime channel (the `chat-websocket-e2e` output of `scripts/ci/changed-suites.mjs`), and `All tests passed` waits for it; in `scripts/dev/test-areas.mjs` the `meeting-chat` area gains the WebSocket files of the backend, the meeting client and the typings; `./meet.sh affected` prints the command of that second run
- [x] 7.3 Run `chat.test.ts`, `e2ee.test.ts` and the webcomponent chat tests locally on a `./meet.sh stack` with each value through `test-runner`; the run with `websocket` is what proves "Late joiner with the websocket transport"

## 8. Release surfaces

- [x] 8.1 `CHANGELOG.md`: no line, the variable is internal and undocumented and no documented behavior changes (`.claude/rules/changelog.md`)
- [x] 8.2 openvidu.io: no page changes
- [ ] 8.3 When archiving, the Purpose of `meeting-chat` names `MEET_CHAT_SAVE_TRANSPORT` (`deployment`) among its surfaces and the Purpose of `deployment` keeps it under "undocumented on purpose"

## Workflow

- `./meet.sh verify`, then `refactorer`, then the tests `./meet.sh affected` lists, then `change-reviewer`.
- `/opsx:archive` inside the same pull request, before merging, and `./meet.sh verify --only openspec --all` afterwards.
