# Design

## Context

Every command reaches `EmbeddedCommandService` (`shared-meet-components`, `domains/embedded/services/embedded-command.service.ts`),
from the element's methods (`webcomponent/src/app/custom-element/wrapper.ts` through `app.ts`) and from the iframe
(`iframe-bridge.service.ts`). Its `run()` (`embedded-command.service.ts:446-471`) checks the permission and the meeting
phase, logs a warning and returns; each command's own checks do the same; an exception is logged at `run()`. The element's
methods return `void` (`wrapper.ts:52-157`), and `_run()` warns when there is no component yet (`wrapper.ts:177-187`), as
does the loader's stub before the bundle loads (`main.loader.ts:309-316`). The iframe's `chatSendMessage` reads
`payload.message` (`iframe-bridge.service.ts:303-307`), the only wrapped payload (`commands.ts:328-330`). A target
message is found by `messageId` alone and refused when two shown messages share it (`shownMessage`,
`embedded-command.service.ts:366-370`).

No mechanism is new to the codebase; the change stays in typings and the frontend packages, so no spike was needed.

## Approach

- **Typings** (`embedded/commands.ts`): `EmbeddedCommandErrorCode` (string enum, the five codes) and
  `EmbeddedCommandResult<T = void>` = `{ success: true; data?: T } | { success: false; error: { code; message } }`, with
  TSDoc. `CHAT_SEND_MESSAGE`'s payload becomes `{ text; replyTo?: MeetChatMessageReplyTo-shaped { messageId;
participantIdentity? }; mentions? }`; `CHAT_REACT_TO_MESSAGE` and `CHAT_DELETE_MESSAGE` gain `participantIdentity?`.
  The command TSDoc says what each rejection returns.
- **`EmbeddedCommandService`**: every method returns `Promise<EmbeddedCommandResult>`. A private `fail(code, message)`
  logs the warning (as today) and returns the failure, so each early `return` of today becomes `return this.fail(...)`.
  `run()` returns `permission_denied` or `not_available`, turns a thrown error into a failure through one mapping
  (`HttpErrorResponse.status` 403, 404, 400/422, else `failed`) and never throws. A feature the room has off (recording, broadcast) is checked against the room's configuration before the request and fails with `not_available`, because the server answers it with `403` (`recording.middleware.ts:43-46`, `error.model.ts:171-181`, `:245-247`); any other `403` maps to `permission_denied`. The `canSend()` check (`chat.service.ts:335`) is split into chat disabled (`not_available`) and no `chatRead` (`permission_denied`). `shownMessage(messageId,
participantIdentity?)` filters by both when the identity is given.
- **`chatSendMessage` data**: `ChatService.sendMessage` returns the `ChatMessage` it appended. The payload builder of
  `chatMessageReceived` in `meeting-event-handler.service.ts:746-790` moves to one function both the event and the
  command use, so `data` and the event's payload are the same object shape.
- **Element**: `wrapper.ts` methods return the component's promise; `_run()` resolves `not_available` without a
  component; deprecated aliases `return` their canonical method; the loader stub resolves `not_available`. `app.ts`
  returns the service's promises.
- **Iframe**: `iframe-bridge.service.ts` passes the flat `chatSendMessage` payload and the `participantIdentity` of `chatReactToMessage` and `chatDeleteMessage` (`:311-320`, `:337-347`), and drops the result.
- **Testapp**: `meet-commands.ts` logs each element command's result and sends the flat iframe payload.

Several Meet replicas: nothing here runs on the server or depends on coordination between replicas.

## Risks

- A host using `@typescript-eslint/no-floating-promises` gets a warning on calls it did not await. The runtime is
  unchanged for it, so this is accepted.
