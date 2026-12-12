# Design

## Context

`add-chat-message-reactions` built every piece an edit needs: a chat change travels as a LiveKit text stream on a
topic of its own, addressed to the participants holding `chatRead` (`ChatService.deliver`), so the media server
enforces `chatRead`, `chatWrite` and the encryption as for messages; the receiving browser takes the sender from the
stream. In a meeting that saves its chat, the change also goes on the participant's saving connection with a
`changeId`, in the same ordered queue as their messages (`ChatService.unconfirmed`, one frame in flight), after
`ChatSaveLimiter.take`; `ChatReactionStoreService.apply` runs one atomic update whose filter a no-op does not match, so
a resend is confirmed without a second webhook, and answers `chat.saved` or `chat.missing`, which parks the change until
its message is stored. After `rename-chat-participant-fields`, a stored message is keyed by
`{ roomId, 'participant.participantIdentity', messageId }`.

No mechanism here is new to the codebase, so no spike was needed.

## Decisions

### What an edit names and carries

An edit is `{ messageId, text }`: a participant edits only their own messages, so the sender is the participant who
sends the edit, taken from the stream by browsers and from the saving connection by the server, never from the
payload. `text` is the whole new text, normalized as the input normalizes a message (spaces collapsed, at most 500
characters).

### Live delivery, in every room

A new topic `DataTopic.CHAT_EDIT` (`chat-edit`) carries the edit as JSON, addressed like a message. The receiving
browser applies it to the message it shows with that `messageId` whose sender identity is the stream's sender, only
when that message is not a system one and the text is valid; otherwise it drops it (`Edit of someone else's message`).
Applying replaces the text, sets `editDate` (the receiving browser's time) and keeps the reactions; an edit whose text
equals the shown one changes nothing and emits no event. Edits received before the chat is shown, or for a message not
shown yet, are held until the first history page or the gap reload is applied, as reaction changes are.

The editing browser applies its own edit at once, then delivers it.

### Saving: the edit and its confirmation

`MeetChatSaveMessageType.EDIT = 'chat.edit'` from the client, data `MeetChatEditChange { changeId, messageId, text }`,
confirmed with `chat.saved { changeId }` or answered `chat.missing { changeId }` as a reaction change is
(`MeetChatReactionMissing` is renamed `MeetChatChangeMissing`, internal).

`ChatReactionStoreService` becomes `ChatChangeStoreService`, holding `react` (today's `apply`) and the new `edit`, which
share the outcome type and the error handling. `ChatSaveRealtimeHandler.processorOf` routes `chat.edit` to it after the
limiter, one frame at a time. `edit`:

1. confirms without storing a text that is not a string, is blank once trimmed or is longer than
   `CHAT_MESSAGE_MAX_LENGTH`, as `ChatMessageStoreService.store` checks a message, or an id that is not a string;
2. runs one atomic update on `{ roomId, 'participant.participantIdentity': connection participant, messageId,
text: { $ne: text } }` that sets `text` and `editDate` (the server's time) and returns the document after the
   update. A system message has no sender identity, so no edit ever matches it, and another sender's message is never
   matched because the filter names the connection's participant (`Client claims another sender's message`);
3. when no document matched, tells "no such message" (`chat.missing`) from "already this text" (confirm) with one
   `exists` on the key;
4. when the update matched, confirms and sends `chatMessageUpdated` with the stored message (reactions included).

The client queue holds edits with messages and reaction changes in the order they were made, so an edit of a message
still unconfirmed reaches the server after it; `chat.missing` parks it exactly as a reaction change. Unconfirmed and
parked edits are forwarded to a participant who starts reading, after the unconfirmed messages. `ChatService.edit` sets
`hasSent`, so a first edit opens the saving connection.

### Stored and public shape

`MeetChatMessage.editDate?: number` (typings and public schema, so the history, the webhooks and the events carry it),
absent on a message never edited. The internal history schema references it. The earlier text is never stored.
Schema version: no bump and no migration (decision O2, taken by the user on 2026-12-11).

### Webhook and embedded event

`MeetWebhookEventType.CHAT_MESSAGE_UPDATED` and `EmbeddedEventName.CHAT_MESSAGE_UPDATED`, both `'chatMessageUpdated'`,
with the payload `MeetChatMessage` (the user's decision: no wrapper). `WebhookDispatcherService.sendChatMessageUpdatedWebhook`
is not awaited, as the other chat webhooks, and `CHAT_MESSAGE_UPDATED` joins its `CHAT_EVENTS`. The embedded event is
emitted by `MeetingEventHandlerService` for every live edit `ChatService` applies, own included, with the message as
the browser shows it (its `sendDate` is the browser's, as in `chatMessageReceived`); edits applied from the history,
held or recovered after a gap are quiet.

The payload is built from the `ChatMessage` alone, never from the live LiveKit participant: `emitChatMessageReceived`
looks the sender up among the room's participants and emits nothing without one, which would lose the event of an
edit whose sender left right after it. `ChatMessage` therefore keeps the sender's `type` (the history's
`participant.type`, or the type read from the sender's metadata when a live message arrives), and `meetingId` and
`meetingStartDate` come from the message (`ChatMessage.meeting` for a message of an earlier meeting, the current
meeting's otherwise), as `emitChatMessageReactionsChanged` takes its `meetingId`, not from the current room.

### Which messages are one's own

A message is editable only when it was sent with the participant's current identity. `ChatService` marks as
`isLocal` a history message this browser remembers sending (`rememberSent`), even under an earlier identity, and an
anonymous participant gets a new identity at each join; so Edit, the up arrow and `chatEditMessage` compare the
message's sender identity with the local participant's, not `isLocal`. A user's or an identified guest's identity is
the same in every meeting, so their messages of earlier meetings stay editable.

### Embedded command

`EmbeddedCommandName.CHAT_EDIT_MESSAGE` (`'chatEditMessage'`), payload `{ messageId: string; text: string }`,
`@permission chatWrite`. `EmbeddedCommandService` resolves `messageId` among the shown messages sent with the local
participant's current identity, checks the text and the chat state as `chatSendMessage` does, and calls
`ChatService.edit`. An unchanged text is accepted and does nothing. The parameter of `EmbeddedCommandService`, the
webcomponent's `app.ts` and `custom-element/wrapper.ts` is typed as
`EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_EDIT_MESSAGE>`, so the later changes that widen the payload widen
every caller.

### Interface

The menu's Edit (only on own messages while the participant holds `chatWrite`) and the up arrow put the chat panel's
input in an editing state: a header "Editing message" with a close button, the message's text in the input, the hint
"Enter saves · Esc cancels" in place of "Press Enter to send", and the draft kept aside until the edit closes. The
up arrow opens an edit only when the input is empty, starting at the newest own message and stepping back while the
opened text is unchanged. An edited message shows "edited" after its time, with a tooltip holding the edit time, and
never moves the list or touches the unread count. The screens follow the Design artboards "Editar", "EditarAtajo",
"Editado" and "AccionesPropio" of the deck's canvas. The wizard's note goes under "Save the room's chat" while it is
off. Texts are i18n keys in every language file.

After a gap in a room that saves (`connectionRestored`), every message on the history pages the reload fetches takes
the text and `editDate` the server serves, with the participant's own unconfirmed and parked edits applied on top;
older messages keep theirs (decision O1, taken by the user on 2026-12-11).

## Several replicas

Each edit is one atomic update of one document, which composes with a reaction change handled by another replica at
the same time (`Two replicas, an edit and a reaction at once`). A participant's edits come from one queue, one frame in
flight, so two edits of the same message never race. Two webhooks of the same message from two replicas (an edit and
a reaction) may arrive in either order, each with the state right after its update. A replica that stops after
updating and before confirming leaves the edit to be sent again, which then matches nothing (same text) and is
confirmed without a second webhook. No lock and no Redis key is needed.

## Risks

- A modified client can store an edit the others never saw, as with messages (`A stored copy is not compared with the
delivered message`); the edited message is still only one of its own participant's.
- An edit that brings back an earlier text (`a` to `b` and back to `a`) is stored, since each one changes the stored
  text; only a resend of the same edit while its text is current is a no-op.

## Files

- Typings: `chat.ts` (`EDIT`, `MeetChatEditChange`, `MeetChatChangeMissing`), `database/chat-message.entity.ts`
  (`editDate`), `webhook.ts`, `embedded/commands.ts`, `embedded/events.ts`, the embedded API contract test.
- Backend: `chat-save-realtime.handler.ts`, `chat-reaction-store.service.ts` renamed `chat-change-store.service.ts`,
  `chat-message.repository.ts` (`updateText`), `chat-message.schema.ts` (`editDate`), `webhook-dispatcher.service.ts`,
  the dependency injector, the OpenAPI chat message schemas, the webhook in `openapi/webhooks/` with its enums and
  `openapi/.redocly.lint-ignore.yaml`.
- Frontend library: `chat.service.ts`, `chat.model.ts`, `data-topic.model.ts`, `meeting-events.service.ts`, the chat
  panel (input editing state, the message item's "edited"), `chat-message-actions` (Edit), `meeting-event-handler.service.ts`,
  `embedded-command.service.ts`, `iframe-bridge.service.ts`, the wizard's Meeting step, i18n files and the icons list.
- Webcomponent: `custom-element/wrapper.ts` and `app.ts`, with `wrapper.test.ts` and `loader.test.ts`.
- Testapp: the command control and the event in its log.
