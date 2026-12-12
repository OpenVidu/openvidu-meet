# Design

## Context

After `add-chat-message-edit`, a change to a message travels live on a chat topic of its own to the participants
holding `chatRead` and, in a meeting that saves its chat, through the saving connection with a `changeId`
(`ChatChangeStoreService`, one atomic update whose no-op matches nothing, `chat.saved` or `chat.missing`, parked
changes, forwarding to newcomers). Browsers read each participant's permissions from the participant's LiveKit
metadata, which only the server writes and updates on every permission change (`canReadChatOf` in
`participant.model.ts`); the grant lets a participant publish data only with `chatRead` and `chatWrite`
(`RoomMemberService`), and a saving connection opens only with both (`ChatSaveRealtimeHandler.check`).

No mechanism here is new to the codebase, so no spike was needed.

## Decisions

### What a deletion names

A deletion is `{ messageId, sender }`: the message's `messageId` and its sender's identity, since `messageId` is unique
only per sender. Who deletes is never in the payload: browsers take it from the stream, the server from the saving
connection.

### Who may delete, in the browser

The menu offers Delete on own messages to a participant holding `chatRead` and `chatWrite`, and on others' when they
also hold `chatAdmin` (decision O1, taken by the user on 2026-12-11), never on a system or a deleted message. Own
messages are the ones sent with the participant's current identity, compared with the sender identity and not with
`isLocal`, as `add-chat-message-edit` does for Edit. A receiving
browser applies a deletion to the message it shows with that `messageId` and `sender` only when the stream's sender is
that sender, or when the stream sender's metadata permissions grant `chatAdmin` and `chatRead` (publishing at all
needed `chatWrite`). It builds `deletedBy` from the stream's sender (identity, the name it shows, type from the
metadata). A deletion of a system or an already deleted message, or from anyone else, is dropped
(`Deletion from someone without the permission`).

### Live delivery, in every room

A browser drops an edit or a reaction it receives for a message it shows deleted, and `ChatService.reapplyOwnChanges`,
which puts the participant's own unconfirmed and parked changes back on top of the served state after a gap, skips
those of a deleted message and drops them from the queue (`How a deleted message shows`).

A new topic `DataTopic.CHAT_DELETE` (`chat-delete`) carries the deletion as JSON, addressed like a message. Applying it
empties the text, drops the reactions and the edit mark, sets `deleteDate` (the receiving browser's time) and
`deletedBy`, closes the notice of that message if it is on screen and takes it off the unread count and the
new-messages button when it was counted. Deletions received before the chat is shown, or for a message not shown yet,
are held as edits are. The deleting browser applies its own deletion at once, then delivers it; the confirmation
dialog is the panel's, before `ChatService.delete`.

### Saving: the deletion, its check and its confirmation

`MeetChatSaveMessageType.DELETE = 'chat.delete'` from the client, data `MeetChatDeleteChange { changeId, messageId,
sender }`, confirmed with `chat.saved { changeId }` or answered `chat.missing { changeId }`.
`ChatChangeStoreService.delete(meeting, participant, change)`, routed by `ChatSaveRealtimeHandler.processorOf` after
the limiter:

1. confirms without storing a change whose ids are not strings;
2. when `sender` is not the connection's participant, reads that participant's current permissions with
   `LiveKitService.findParticipant` (the metadata browsers read) and confirms without storing when they do not grant
   `chatAdmin`; a failure to ask leaves the change unconfirmed, to be sent again;
3. runs one atomic update on `{ roomId, 'participant.participantIdentity': sender, messageId, deleteDate: { $exists:
false } }` that sets `text` to `""`, `deleteDate` (the server's time) and `deletedBy` (the connection's participant:
   `participantIdentity`, `participantName`, `type`), and unsets `reactionEntries` and `editDate`, returning the
   document after the update. A system message has no sender identity, so no deletion matches it;
4. when nothing matched, one `exists` on the key tells "no such message" (`chat.missing`) from "already deleted"
   (confirm);
5. when the update matched, confirms and sends `chatMessageDeleted` with the stored message.

The reaction and edit updates gain `deleteDate: { $exists: false }` in their filters, so a change to a deleted message
matches nothing and, the message existing, is confirmed without a webhook (`Edit or reaction after the deletion`).

The client queue, parking and forwarding treat deletions as edits. A deletion reaching the server before the message
it names (a moderator's, while the author's client still resends) is parked and applied once the message is stored
(`Moderator's deletion reaches the server first`).

### Stored and public shape

`MeetChatMessage` gains `deleteDate?: number` and `deletedBy?: MeetChatMessageParticipant` (the shape of `participant`,
as slide `f2-datos-decidir-3` says); `text` stays required and is `""` once deleted; `reactions` and `editDate` are
absent. The internal history schema references them. Schema version: no bump (decision O2 of
`add-chat-message-edit`, taken by the user on 2026-12-11).

### Webhook and embedded event

`MeetWebhookEventType.CHAT_MESSAGE_DELETED` and `EmbeddedEventName.CHAT_MESSAGE_DELETED`, both `'chatMessageDeleted'`,
payload `MeetChatMessage` (no wrapper). `WebhookDispatcherService.sendChatMessageDeletedWebhook`, not awaited, with
`CHAT_MESSAGE_DELETED` in its `CHAT_EVENTS`. The event is emitted by `MeetingEventHandlerService` for every live
deletion `ChatService` applies, own included; deletions loaded with the history, held or recovered after a gap are
quiet. A deletion sends neither `chatMessageReactionsChanged` nor `chatMessageUpdated`, webhook or event, although it
drops the reactions and the edit mark: the server sends only the deletion's webhook, and `ChatService` applies it
without going through the reaction and edit paths that emit those events.

The payload is built from the `ChatMessage`, as `add-chat-message-edit` builds `chatMessageUpdated`: the sender's
`type` kept on `ChatMessage` (the history's `participant.type`, or the live metadata when the message arrived), and its
`meetingId` and `meetingStartDate` from the message, never from the live participant or the current room.
`emitChatMessageReceived` looks the sender up among the room's participants and emits nothing without one, which would
lose the event of a moderator's deletion of a message whose sender left (`Message of someone who left`).

### Embedded command

`EmbeddedCommandName.CHAT_DELETE_MESSAGE` (`'chatDeleteMessage'`), payload `{ messageId: string }`,
`@permission chatWrite`, its TSDoc saying that another participant's message also needs `chatAdmin`.
`EmbeddedCommandService` resolves `messageId` among the shown messages (rejected when two share it), checks the
message, the permissions and the chat state, and calls `ChatService.delete` without the dialog. A deleted message is
accepted and nothing happens.

### The permission

`chatAdmin` joins `MeetRoomMemberPermissions` (TSDoc: deletes other participants' chat messages, only effective with
`chatRead` and `chatWrite`) and therefore `MEET_PERMISSION_KEYS`, which the Mongoose schemas and the zod schema derive
from (a key missing there reads as `false`). Defaults: granted in the moderator role and denied in the speaker role of
`RoomService`. It has no deprecated alias, so nothing is added to `MEET_PERMISSION_ALIASES`. Migrations of their own,
as `meet-ce/backend/CLAUDE.md` asks: `room` v13 to v14 (re-run the permission normalization, then grant it to the
moderator role and deny it to the speaker role) and `roomMember` v7 to v8 (re-run it, then grant it to members whose
base role is moderator, as the v6 to v7 step did for the locked room permissions), each with its bumped
`*_SCHEMA_VERSION` and refreshed `MIGRATION_REV`. A token without it reads as denying it, through the same completion
of older tokens (`Permissions missing from older data`). The LiveKit grant does not change; the participant metadata
already carries the whole permission set browsers read.

`chatAdmin: false` joins `UNALIASED_PERMISSION_DEFAULTS` (`room-member-permissions.ts`), what a complete input that
omits it completes to, and `'chatAdmin'` joins `MEET_ROOM_MEMBER_PERMISSIONS_FIELDS` (`response/room-member-response.ts`).

The console: a `chatAdmin` toggle in the Chat group of the member form (`permissions.model.ts`) and in the wizard's
role permissions (`room-access.component.ts`, `wizard-state.service.ts`, `features.utils.ts`), disabled while chat is
off and while the role lacks `chatRead` or `chatWrite`, keeping its value. `DEPENDENT_PERMISSIONS` takes one
`dependsOn` key today (`permissions.model.ts`, read by `syncDependentPermissions` in `permission-dependencies.ts`); it
becomes a list, so `chatAdmin` depends on `chatRead` and `chatWrite`. Its label and description are
`ROOM_MEMBERS.PERMISSIONS.ITEMS.chatAdmin` in every `room-members/lang/*.json`.

### Interface

Delete in the menu opens a dialog ("Delete this message?", "This cannot be undone.", Cancel, Delete). The deleted
message renders as a line in the message's place, with the sender's name and time, "This message was deleted" or "A
moderator deleted this message", and no action bar. The screens follow the Design artboards "Borrados",
"BorrarConfirmar", "AccionesPropio" and "AccionesAjeno". When the message the participant is editing is deleted, the
input leaves the editing state and gives back the draft. Texts are i18n keys in every language file.

## Several replicas

Each deletion is one atomic update of one document. A deletion and an edit or a reaction of the same message on two
replicas compose: whichever comes second either matches nothing (a change after the deletion) or is erased by the
deletion, and the webhooks are at most one `chatMessageUpdated` and exactly one `chatMessageDeleted`
(`Two replicas, a deletion and an edit at once`), in either order. The `chatAdmin` check reads LiveKit, which every
replica shares, so it gives the same answer whichever replica holds the connection. The room and member migrations run
at startup under the migration lock, once per cluster.

## Risks

- Between a demotion and the metadata update a removed moderator's deletion may still be applied by browsers; the
  window is the one every permission change has.
- A modified client holding `chatAdmin` can store a deletion the others never saw, as with any change
  (`A stored copy is not compared with the delivered message`).

## Files

- Typings: `chat.ts` (`DELETE`, `MeetChatDeleteChange`), `database/chat-message.entity.ts` (`deleteDate`,
  `deletedBy`), `database/room-member-permissions.ts` (`chatAdmin` and its default),
  `response/room-member-response.ts`, `webhook.ts`, `embedded/commands.ts`,
  `embedded/events.ts`, the embedded API contract test.
- Backend: `chat-save-realtime.handler.ts`, `chat-change-store.service.ts`, `chat-message.repository.ts`,
  `chat-message.schema.ts`, `room.service.ts` (defaults), `room-migrations.ts`, `room-member-migrations.ts`,
  `internal-config.ts`, `webhook-dispatcher.service.ts`, the OpenAPI (`rooms/schemas/meet-permissions.yaml` and the
  room and member examples, the chat message schemas, the webhook with its enums, `.redocly.lint-ignore.yaml`).
- Frontend library: `chat.service.ts`, `chat.model.ts`, `data-topic.model.ts`, `meeting-events.service.ts`,
  `participant.model.ts` (`canAdminChatOf`), the chat panel (dialog, deleted line, editing state), `chat-message-actions`,
  `meeting-event-handler.service.ts`, the chat notice and unread count, `embedded-command.service.ts`,
  `iframe-bridge.service.ts`, the member form and the wizard (`permissions.model.ts`, `permission-dependencies.ts`), i18n
  files and the icons list.
- Webcomponent: `custom-element/wrapper.ts` and `app.ts`, with `wrapper.test.ts` and `loader.test.ts`.
- Testapp: the command control and the event in its log.
