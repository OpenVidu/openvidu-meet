# Design

## Context

A chat message travels as a LiveKit text stream on the topic `chat` whose body is the text and whose attributes carry
`meet.messageId` (and `meet.forwarded` when forwarded) (`MeetChatStreamAttribute`); in a meeting that saves its chat
the sender's client also sends `chat.save { messageId, text }` and `ChatMessageStoreService.store` upserts it. The chat
panel loads the history 20 messages at a time (`chatListMessages` with `nextPageToken`) as the participant scrolls up.
After `add-chat-message-delete`, messages carry `editDate`, `deleteDate` and `deletedBy`.

A reply is a message with one more field, so no new mechanism is needed and no spike was made.

## Decisions

### What a reply carries and how it travels

`MeetChatMessage.replyTo?: MeetChatMessageReplyTo { messageId: string; participantIdentity: string }`, the original's
`messageId` and its sender's identity (the user's decision). The replying browser takes both from the message it shows;
the embedded command gives only `messageId` and the browser resolves the identity the same way, rejecting a
`messageId` shared by two shown messages.

Live, `replyTo` rides on the message's own text stream as two attributes, `MeetChatStreamAttribute.REPLY_TO_MESSAGE_ID`
(`meet.replyToMessageId`) and `REPLY_TO_PARTICIPANT_IDENTITY` (`meet.replyToParticipantIdentity`), so the text body is
unchanged and older paths (forwarding, resend) carry it without a new topic. A receiving browser keeps `replyTo` only
when both attributes are strings within the length limit.

Saving: `MeetChatSaveRequest` gains `replyTo?`; `ChatMessageStoreService.store` stores it when both ids are strings of
at most 256 characters, and stores the message without it otherwise (proposal's Assumptions). It never looks the
original up. The `chatMessageReceived` webhook, the history and the events carry it as part of the message.

Deleting a reply drops `replyTo` (decision O3, taken by the user on 2026-12-11): `ChatMessageRepository.markDeleted` also unsets
it, and the receiving browser does the same when it applies a deletion.

### The quote

The chat panel resolves each quote at render time against the messages it shows, by `messageId` and
`participantIdentity`, never from a stored copy: the original's sender name and its current text (edited or not), or
"Deleted message" for a deleted original. When the browser does not show the original (decision O1, taken by the user on
2026-12-11), the quote shows the original sender's name when the browser knows it (a participant of the meeting, or the
sender of another shown message with that identity) and "Earlier message". It reads "Message not available" when the
room shows no history (a room that does not save, or `chat.history` `none`) or when the history has been loaded to its
first message without finding it.

The history pages (`ChatService.fetchPage`) and the gap reload map `replyTo` from the served messages, as they map the
text and the reactions. When the participant is replying to a message that a deletion reaches, the input leaves
"Replying to" and keeps its text (`Original deleted while replying`).

### Going to the original

Using a quote scrolls to the original and highlights it for about two seconds. When the original is not shown and
earlier history remains, the panel loads the next earlier page with the same request as scrolling up, shows "Loading
earlier messages", and repeats until the original is shown or no page is left, keeping the list where the participant
was until it scrolls to the original. A participant who scrolls meanwhile stops the search.

### Interface

Reply in the bar (a button before the reactions) and in the menu, on any message but system and deleted ones, for a
participant holding `chatWrite`. The reply bar above the input shows "Replying to <name>", the start of the original on
one line and a close button; Esc cancels it; it and the editing state exclude each other. The quote above a reply is a
compact block with the original's sender and first line, focusable and usable with Enter. The screens follow the Design
artboards "Responder", "CitaOriginal", "Borrados" (a quote of a deleted original) and "AccionesPropio" and
"AccionesAjeno" of the deck's canvas. Texts are i18n keys in every language file.

### Embedded command

`EmbeddedCommandPayloads[CHAT_SEND_MESSAGE]` gains `replyTo?: { messageId: string }` (decision O2, taken by the user on
2026-12-11, following deck slide `f2-datos-2`), with TSDoc. The `chatSendMessage` parameter of
`EmbeddedCommandService`, of the webcomponent's `app.ts` and of `custom-element/wrapper.ts` is typed by hand as
`{ text: string }` today; it becomes `EmbeddedCommandPayloadFor<EmbeddedCommandName.CHAT_SEND_MESSAGE>['message']`, so
`replyTo` reaches the browser from both embedding paths. `EmbeddedCommandService` resolves it before calling `ChatService.sendMessage(text, replyTo)`, and
rejects the command for a `messageId` the chat does not show, two shown messages with it, a system or a deleted one.
The REST `chatSendMessage` request schema does not change (the user's decision).

### Stored and public shape

`replyTo` in the public chat message schema (the internal one references it), absent on a message that replies to
nothing. Schema version: no bump (decision O2 of `add-chat-message-edit`, taken by the user on 2026-12-11).

### Embedded events

`MeetingEventHandlerService` builds the payload of `chatMessageReceived` and `chatMessageUpdated` field by field, so
both gain `replyTo` when the message has one; `chatMessageDeleted` carries none, since a deletion drops it.

## Several replicas

A reply is stored as any message, once, by whichever replica holds its sender's connection; nothing compares it with
its original, so no coordination is added.

## Risks

- A modified client can store a `replyTo` naming a message that does not exist or that its participant never saw; the
  quote then reads "Message not available", and nothing of another message leaks because nothing is copied.
- Going to a very old original in a room with `all_meetings` may load many pages one after the other; the search stops
  when the participant scrolls and costs what scrolling up costs.

## Files

- Typings: `database/chat-message.entity.ts` (`replyTo`, `MeetChatMessageReplyTo`), `chat.ts`
  (`MeetChatSaveRequest.replyTo`, the two stream attributes), `embedded/commands.ts` (`replyTo` of `chatSendMessage`).
- Backend: `chat-message-store.service.ts`, `chat-save-realtime.handler.ts` (passes `replyTo`),
  `chat-message.repository.ts`, `chat-message.schema.ts`, the OpenAPI chat message schemas and webhook examples.
- Frontend library: `chat.service.ts`, `chat.model.ts`, `meeting-events.service.ts`, `meeting-event-handler.service.ts`
  (the events' `replyTo`), the chat panel (reply bar, quote, going to the original), `chat-message-actions` (Reply),
  `embedded-command.service.ts`, i18n files and the icons list.
- Webcomponent: `app/app.ts` and `app/custom-element/wrapper.ts` (the `chatSendMessage` parameter typed from the payload
  map), with `wrapper.test.ts` passing `replyTo` through.
- Testapp: a reply field in the send control.
