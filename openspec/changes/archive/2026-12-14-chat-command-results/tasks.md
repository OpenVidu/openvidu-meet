# Tasks

First of the three developer experience changes of chat phase 2, archived before `chat-mentions-in-text`, which
modifies `chatSendMessage` again. The tasks follow the decisions of the proposal, taken by the user on 2026-12-14.

## 1. Typings (main session)

- [x] 1.1 `EmbeddedCommandErrorCode` and `EmbeddedCommandResult<T>` in `embedded/commands.ts`, exported, with TSDoc on each member
- [x] 1.2 Flat `CHAT_SEND_MESSAGE` payload with `replyTo.participantIdentity?`; `participantIdentity?` in `CHAT_REACT_TO_MESSAGE` and `CHAT_DELETE_MESSAGE`; the TSDoc of the four chat commands names the code of each rejection
- [x] 1.3 Update the embedded API contract test for the new payload shapes

## 2. Frontend (shared-meet-components)

- [x] 2.1 `EmbeddedCommandService`: every method returns `Promise<EmbeddedCommandResult>`; `fail()`, the status mapping in `run()`, never throws; Karma spec for the mapping, the phase and permission codes and an exception turned into `failed`
- [x] 2.2 Chat commands: the codes of the delta specs, `shownMessage` with the optional identity, `chatSendMessage` resolving with the sent message; `ChatService.sendMessage` returns it and the `chatMessageReceived` payload builder is shared; Karma specs for each code and for `data`
- [x] 2.3 `iframe-bridge.service.ts`: flat `chatSendMessage` payload; `participantIdentity` passed for `chatReactToMessage` and `chatDeleteMessage`; Karma spec

## 3. Webcomponent and testapp

- [x] 3.1 `wrapper.ts`, `app.ts` and `main.loader.ts` return the result; aliases return their canonical method's; Jest unit test for `_run()` without a component and for the loader stub
- [x] 3.2 Testapp: log each command's result; flat iframe payload for `chatSendMessage`
- [x] 3.3 E2E (`webcomponent`): "Command that runs", "Server refuses the action", "Missing permission", "Before Meet starts", "Feature switched off", "Nothing to stop", "Server error", "Deprecated method", "Host that ignores the result", "Host sends a message" (with `data`), "Reply naming the wrong sender", "Two senders' messages with the same id", "Wrong sender", "Host sends a reply", "Same command twice" and "Same text"; the codes of the chat commands are asserted in `command-results.test.ts` and in the Karma specs of `EmbeddedCommandService`, the existing chat command tests of `commands.test.ts` keep asserting their effects
- [x] 3.4 E2E (`webcomponent`, iframe): "Iframe host sends a message" and "Iframe" (no reply)

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`: one line under 3.11.0 Integration, "Improved": the element's command methods return a result; the chat command changes (flat iframe payload, sender identity) belong to the unreleased chat entries, which are reworded where they quote the old shape
- [x] 4.2 openvidu.io `next`: regenerate the embedded reference (`./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`), with `scripts/generate-webcomponent-docs.js` writing above the commands table that every method returns `Promise<EmbeddedCommandResult>` and listing the codes
- [x] 4.3 openvidu.io `next`: the embedded chat section of `docs/meet/features/meetings/configuration.md` (the result, the flat iframe payload, the optional sender identity)
