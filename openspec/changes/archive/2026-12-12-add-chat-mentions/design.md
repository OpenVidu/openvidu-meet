# Design

## Context

After `add-chat-message-replies`, a chat message travels as a text stream on `chat` with its `messageId` and `replyTo`
in stream attributes, and as `chat.save { messageId, text, replyTo? }` in rooms that save; an edit travels on
`chat-edit` and as `chat.edit { changeId, messageId, text }`, stored by one atomic update whose filter a no-op does not
match; a deletion empties the message. Each browser knows the participants of the meeting and their permissions from
their LiveKit metadata (`canReadChatOf`), their role badge and when they joined. The new-message notice and its sound
are raised by `ChatService.receive`/`announceMessage`; the unread count is the toolbar's, which adds the messages
`ChatService` counts as new while the panel is closed.

Mentions add a field to the message and the edit and a notice to the meeting; no mechanism is new, so no spike was
needed.

## Decisions

### What a mention is

`MeetChatMessage.mentions?: MeetChatMessageMention[]`, `MeetChatMessageMention = { type: 'meeting' } | { type:
'participant'; participantIdentity: string; participantName: string }` (the user's decision), a discriminated union so
that later types fit (slide `f2-datos-2`). `mentions` is authoritative (the user's decision): each receiving browser is
mentioned when the list holds its own identity or `meeting` and the message is not its own. The text is never parsed
to decide it.

### Composing

The chat input watches the text before the caret: an `@` at the start or after a space opens the list, and what
follows filters it. The list holds `@meeting` first, then the participants in the meeting whose metadata grants
`chatRead`, but the local one, from the participants the meeting already tracks (so one who leaves drops out), with the
role badge or the join time beside names that differ only in accents or case (Meet renames a second participant
who takes a name already in the meeting, so two names are never equal). Arrows move, Enter or a click inserts `@<name> ` and remembers the
mention; Esc closes. On sending (and on saving an edit), the browser keeps each remembered participant whose `@name`
the text still holds, and `meeting` when the text holds `@meeting`, collapsing duplicates. Editing a message starts
from its current mentions whose `@name` its text holds.

### How it travels and is stored

Live, `mentions` rides as JSON in a stream attribute of the message, `MeetChatStreamAttribute.MENTIONS`
(`meet.mentions`), and as a field of the `chat-edit` body. A receiving browser and the server drop the whole list
when it holds over 50 entries or over 8 KB as JSON (UTF-8), and keep the well-formed entries of a list within it
(decision O2, taken by the user on 2026-12-11 and amended on 2026-12-12: the header of a LiveKit text stream holds at
most 15,000 bytes, and also carries the message id, the reply and one identity per reader). Saving: `MeetChatSaveRequest` and `MeetChatEditChange` gain `mentions?`; `ChatMessageStoreService.store`
and `ChatChangeStoreService.edit` store the well-formed entries, dropping the rest.

On the `chat-edit` body and on `chat.edit` the browser always sends the whole list after the edit (the command fills it
from the shown message when `mentions` is left out); an empty or absent list means none, and the server then unsets
`mentions`. Browser and server treat an edit as a no-op only when the text and the normalized mentions (duplicates
collapsed, each entry in the field order `type`, `participantIdentity`, `participantName`, a missing list equal to
`[]`) are both unchanged. The edit's filter becomes "text or normalized mentions differ" (`$or` of `text: { $ne }`
and `mentions: { $ne }` on the normalized list), so a resend stays a no-op and an edit that only changes the mentions
is stored and marks the message edited. `markDeleted` unsets `mentions`. Schema version: no bump (decision O2 of
`add-chat-message-edit`, taken by the user on 2026-12-11).

### Notices

`ChatService` classifies each new message from another participant as mentioning or not. With the panel closed, a
mentioning one raises the mention notice in place of the new-message notice: "<sender> mentioned you", the text on two
lines, a field to reply (only while the participant holds `chatWrite`) and a close button; the same sound and the same
unread count. The sender's name shows as the participant set it, as the Design artboard "AvisoMencion" draws it, not
upper-cased as the new-message notice shows it today. The notice stays until used, closed, replaced by a newer mention
notice, its message deleted or the chat panel opened (decision O3, taken by the user on 2026-12-11, and the user's
decision of 2026-12-11 that opening the panel from the toolbar closes it); while it is on screen a newer message that
does not mention the participant, a system message included, raises no notice and no sound and only counts.

The unread count counts only messages from other participants: the participant's own messages, sent from the notice or
by `chatSendMessage` with the panel closed, never add to it (they still emit `chatMessageReceived`). Today
`ChatService.append` counts every non-quiet message, own ones included, and the toolbar adds them while the panel is
closed; `append` stops counting the local participant's messages. Sending from its field calls `ChatService.sendMessage(text, replyTo)` with that message
as `replyTo`, closes the notice and clears the mention mark without touching the unread count. The chat button shows
the mark while an unread message that mentions the participant is left and the panel has not been opened. With the
panel open and scrolled up, the new-messages button reads "You were mentioned · N new" while one of the N mentions
them. Edits never classify: `ChatService.edit` applies new mentions as highlight only. Messages that are not new
(history, gap, forwarded) are highlighted and never notify.

### Highlights

The message item highlights itself when it mentions the local participant, and highlights in the text every
occurrence of `@<participantName>` of each participant mention and `@meeting` when `meeting` is listed, after the
links are found so neither breaks the other.

### Embedded commands

`chatSendMessage` and `chatEditMessage` payloads gain `mentions?: MeetChatMessageMention[]`, with TSDoc.
`EmbeddedCommandService` validates the shape (decision O2) and rejects malformed lists with a console warning;
`chatEditMessage` without `mentions` keeps the message's current ones (decision O1), both taken by the user on
2026-12-11. Neither command notifies on edit. The `chatSendMessage` and `chatEditMessage` parameters of
`EmbeddedCommandService`, the webcomponent's `app.ts` and `custom-element/wrapper.ts` are typed from
`EmbeddedCommandPayloadFor<...>` (since `add-chat-message-edit` and `add-chat-message-replies`), so `mentions` reaches
the browser from both embedding paths; `wrapper.test.ts` passes it through.

### Embedded events

`MeetingEventHandlerService` builds the `chatMessageReceived` and `chatMessageUpdated` payloads field by field, so both
gain `mentions` when the message has some; `chatMessageDeleted` carries none.

### Interface

The `@` list is an overlay above the input. The mention notice is a `NotificationService` notification without
`durationMs`, kept apart from the new-message notice, and `NotificationOptions` gains an optional `reply` field
(placeholder, 500-character limit, `send(text)`) that `NotificationsComponent` renders. The mark is a small dot on the
chat button beside the unread count, on both of its renderings in `toolbar-panel-buttons.component.html`. The screens follow the Design artboards
"MencionLista", "Mencionado", "MencionadoLeyendo" and "AvisoMencion" of the deck's canvas. Texts are i18n keys in every
language file; the `@meeting` entry reads "Notify everyone in the meeting".

## Several replicas

A mention is part of a message or an edit, stored by the replica that stores them; who is notified is decided in each
browser, so no coordination is added.

## Risks

- A modified client, or an integrator, can mention anyone, `@meeting` included, as often as it can send messages; the
  saving limit and the 500-character text bound it, and nothing beyond a notice reaches the mentioned.
- A mention's `participantName` is what the sender's browser showed; a participant renamed later keeps the earlier name
  in the mentions of earlier messages, by design (slide `f2-datos-decidir-2`).

## Files

- Typings: `database/chat-message.entity.ts` (`mentions`, `MeetChatMessageMention`), `chat.ts`
  (`MeetChatSaveRequest.mentions`, `MeetChatEditChange.mentions`, `MeetChatStreamAttribute.MENTIONS`),
  `embedded/commands.ts` (`mentions` of `chatSendMessage` and `chatEditMessage`).
- Backend: `chat-message-store.service.ts`, `chat-change-store.service.ts`, `chat-save-realtime.handler.ts`,
  `chat-message.repository.ts`, `chat-message.schema.ts`, the OpenAPI chat message schemas and webhook examples.
- Frontend library: `chat.service.ts`, `chat.model.ts`, `meeting-events.service.ts`, the chat panel (input and its
  `@` list, highlights, new-messages button), the toolbar's chat button (`toolbar-panel-buttons.component.html`, the
  mark), `meeting-event-handler.service.ts` (the events' `mentions`), `shared/models/notification.model.ts`
  (`NotificationOptions.reply`) and `shared/components/notifications/` with its spec, `embedded-command.service.ts`,
  i18n files and the icons list.
- Webcomponent: `app/app.ts` and `app/custom-element/wrapper.ts` with `wrapper.test.ts` (the payloads' `mentions`).
- Testapp: a mentions field in the send and edit controls.
