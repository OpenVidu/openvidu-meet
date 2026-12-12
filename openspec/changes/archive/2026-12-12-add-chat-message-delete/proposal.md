# Proposal

## Decisions

Third change of the chain that finishes chat phase 2. It depends on `add-chat-message-edit`, which must be archived
first (and, through it, on `rename-chat-participant-fields`): its delta specs quote the requirements as that change
leaves them, and it reuses its saving path. `add-chat-message-replies` and `add-chat-mentions` follow.

The product record is the definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4),
whose 36 phase 2 questions (D2.1 to D2.36) the user answered in the deck before 2026-12-11; each decision cites its
slide. The rest are the user's answers of 2026-12-11.

Deleting (deck, the user, before 2026-12-11):

- The author deletes their messages; the message leaves a line so that replies keep their place: slides `f2-delete`,
  `f2-delete-3`. The message menu offers Reply, Edit, Copy and Delete: slide `f2-delete-2`.
- A new permission lets a participant delete other participants' messages: slides `f2-delete-4`, `f2-contratos-3`.
- Deleting asks for confirmation in a short dialog, "Delete this message? This cannot be undone."; the action is
  called Delete, without "for everyone": there is no delete for me only. The text is removed, not the message, which
  stays as deleted in the history: slide `f2-delete-decidir`.
- The line reads "This message was deleted" when its author deleted it and "A moderator deleted this message"
  otherwise, without naming who. It keeps its author and time, loses its reactions, offers no actions and does not
  disappear: slide `f2-delete-decidir-2`.
- The permission is on for the moderator and off for the speaker, also in rooms that already exist; it has its
  checkbox in the wizard and takes effect only with `chatRead`: slide `f2-delete-decidir-3` (see O1 below).
- System messages are informative: they are not deleted: slide `f2-delete-decidir-4`. With the permission, messages of
  earlier meetings and of people who left are deleted too; the author deletes their own of earlier meetings: same
  slide.
- When a message not read yet is deleted, its notice on screen closes and the unread count goes down; the panel shows
  it as deleted, also if it mentioned the participant: slide `f2-delete-decidir-5`.
- Actions: Delete on one's own messages, on others' with the permission; without `chatWrite` only Copy: slide
  `f2-acciones-decidir-2`.
- Everything works in any chat, also when the room does not save its messages: slide `f2-alcance`.

Contract and data (deck, the user, before 2026-12-11):

- Deleting emits `chatMessageDeleted`, with the message already empty; command `chatDeleteMessage({ messageId })`:
  slides `f2-contratos`, `f2-contratos-2`.
- Webhooks only in rooms that save their chat, embedded events in any room: slide `f2-contratos-decidir`.
- `deleteDate` empties the text and leaves the line: slide `f2-datos-3`. `deletedBy` is stored next to it, with the
  shape of `participant`, and travels in `chatMessageDeleted`, so the panel tells a moderator's deletion apart and the
  integrator can audit it: slide `f2-datos-decidir-3`.
- A browser accepts another participant's deletion only from a sender whose attributes, published by the server, hold
  the permission; in a room that saves, the server checks it again before storing: slide `f2-datos-decidir`. The
  permission follows the rules every permission follows (keys, migration, the grant and the attributes browsers
  read): slide `f2-datos-decidir`.
- Saving, the trade-off of rooms that do not save and the shared saving limit as in `add-chat-message-edit`: slides
  `f2-datos-decidir-4`, `f2-datos-decidir-5`, `f2-bloqueos`.

The user, 2026-12-11:

1. The webhook and the embedded event `chatMessageDeleted` carry the `MeetChatMessage` itself, no `{ message }`
   wrapper, as `chatMessageReceived`. Webhook only in rooms that save their chat, event in every room.
2. A deleted message keeps `text` as `""` (the field stays required), gains `deleteDate` and `deletedBy
{ participantIdentity, participantName, type }`, and its reactions are dropped.
3. No internal REST endpoint to delete in this phase: slide `f2-contratos-decidir-2` is deferred. Deleting goes through
   the saving connection, as reactions and edits do.
4. The permission is named `chatAdmin` (final name, replacing the provisional one of the deck): it deletes other
   participants' messages; on for the moderator role, off for the speaker role, also in existing rooms; its wizard
   checkbox. It is added as `meet-ce/backend/CLAUDE.md` "Permission naming migration" says: `MEET_PERMISSION_KEYS`,
   migration steps of its own for rooms and room members, and the permissions browsers read for each participant.
5. The command is `chatDeleteMessage({ messageId })`, following the API naming charter.
6. The architecture follows the reactions change (live text streams, the saving connection with a `changeId`,
   `chat.saved` and `chat.missing`, the shared limit, an atomic update whose no-op matches nothing); browsers enforce
   who may delete (the author, or a sender whose permissions hold `chatAdmin`) and the server checks again before
   storing.

Decided by the user on 2026-12-11, answering the questions this proposal raised (each took the recommended answer;
O2 of `add-chat-message-replies` follows deck slide `f2-datos-2`):

- **O1. `chatAdmin` without `chatWrite`.** Decision 6 sends a deletion as a text stream and through the saving
  connection, and the media server lets a participant publish data, and the server opens a saving connection, only
  with `chatRead` and `chatWrite` (`Server enforcement of chatWrite`, `Who may open a saving connection`). So a holder
  of `chatAdmin` and `chatRead` without `chatWrite` cannot delete, against "takes effect only with `chatRead`" of slide
  `f2-delete-decidir-3`; slide `f2-acciones-decidir-2` ("without `chatWrite`, only Copy") agrees with requiring it.
  Decided: `chatAdmin` takes effect with `chatRead` and `chatWrite`, and the wizard and the member form disable it
  while either is off, keeping its value. Alternative: grant publishing data with `chatRead` and `chatAdmin` and let
  the saving connection open for them, then make every browser and the server drop the messages, reactions and edits
  of a sender without `chatWrite`; this weakens `Server enforcement of chatWrite` from the media server to the clients.
- **O2. Inherited from `add-chat-message-edit`**: what a participant sees of the deletions made while their connection
  was lost (its O1) and the schema version of `deleteDate` and `deletedBy` (its O2) follow the decisions taken there on
  2026-12-11 (only the fetched history pages are refreshed; no version bump).

## Assumptions

- A deletion names the message by its sender identity and `messageId` (`{ messageId, sender }`); `chatDeleteMessage`
  resolves `messageId` among the messages the chat shows and is rejected when two shown messages share it, as
  `chatReactToMessage` is.
- `chatDeleteMessage` deletes without the confirmation dialog, which belongs to the panel; repeating it on a message
  already deleted is accepted and changes nothing.
- `deleteDate` follows `sendDate` and `editDate`: the server's time in the webhook and the history, the browser's in
  the embedded event and in a room that does not save.
- `deletedBy.type` is the deleting participant's type (`user`, `identified_guest` or `anonymous`); a deletion is never
  `system`. The line says "This message was deleted" when `deletedBy.participantIdentity` is the sender's, whatever
  their permissions.
- The server checks `chatAdmin` against the deleting participant's current permissions as the media server reports
  them (the participant's metadata, which browsers read too), not against the token that opened the connection, so a
  promotion or a demotion counts at once.
- A room member token issued before the upgrade, which lacks `chatAdmin`, is read as denying it, as the earlier
  permissions of `Permissions missing from older data` are in a token.
- A deleted message also loses its `editDate`: the line shows no "edited" mark.
- An author's own message still unconfirmed when they delete it is stored and then deleted, so its
  `chatMessageReceived` and `chatMessageDeleted` webhooks are both sent.
- A deletion received for a message the browser does not show (yet) is handled as a reaction change is: held until the
  history is in place, then applied or dropped. One still unconfirmed when someone starts reading is forwarded to them.
- When the message being edited is deleted, the author's input leaves the editing state and gives the draft back.
- The wizard and the member form label the permission "Delete others' messages", in the Chat group after `chatWrite`.
- `chatAdmin` has no deprecated twin (it is new) and is listed with the permissions without a deprecated name.
- A participant's own messages, for deleting without `chatAdmin`, are those sent with their current identity, as for
  editing in `add-chat-message-edit`.
- An edit or a reaction that reaches a browser after the deletion of its message is dropped, and the participant's own
  unconfirmed ones are not put back on it after a gap; `chatReactToMessage` and `chatEditMessage` reject a deleted
  message.

## Why

Nobody can take back a chat message today: a message sent to the wrong meeting, a pasted secret or an offensive line
stays in front of everyone and, in a room that saves its chat, in the history and in the integrator's records.
Participants need to delete their own messages, and the people who run a meeting need to delete anyone's. Deletion
completes the message's menu that reactions and editing opened.

## What Changes

- A participant holding `chatWrite` deletes their own messages from the message's menu, after a confirmation; a
  participant who also holds the new permission `chatAdmin` deletes anyone's, of any meeting the chat shows, never a
  system message.
- A deleted message stays as a line, "This message was deleted" or "A moderator deleted this message", with its author
  and time, without its text, reactions or actions; its unread notice closes and the unread count goes down.
- In a room that saves its chat the server checks who deletes, stores the deletion on the same message and sends the
  new webhook `chatMessageDeleted` for each stored deletion, within the per-sender saving limit.
- New embedded event `chatMessageDeleted` in any room and new embedded command `chatDeleteMessage`.
- `MeetChatMessage` gains the optional `deleteDate` and `deletedBy`.
- New permission `chatAdmin`: on for the moderator role and off for the speaker role, in new and existing rooms, with
  its toggle in the wizard and in the member form.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: deleting, how a deleted message shows, saving deletions, the webhook, the event, the command; the
  menu gains Delete; a first deletion opens the saving connection; the wizard's `chatAdmin` toggle;
  `chatReactToMessage` and `chatEditMessage` reject a deleted message.
- `permissions`: the new key `chatAdmin`, its defaults and its value in rooms and members stored before it.
- `room-members`: the member form's `chatAdmin` toggle.
- `embedded-api`: the command catalogue gains `chatDeleteMessage` and the event catalogue `chatMessageDeleted`.
- `webhooks`: the event catalogue gains `chatMessageDeleted`.

## Impact

- **REST API**: `MeetPermissions` gains `chatAdmin` (room `roles`, member `customPermissions` and
  `effectivePermissions`, the room in `meetingStarted` and `meetingEnded`); `MeetChatMessage` and the internal history
  message gain the optional `deleteDate` and `deletedBy`. Additive. No delete operation.
- **Webhooks**: new event type `chatMessageDeleted`, filterable like the others; additive.
- **Embedded API**: new command `chatDeleteMessage` (`@permission chatWrite`, another participant's message also needs
  `chatAdmin`) and event `chatMessageDeleted`; additive. The testapp gains a control and logs the event.
- **Meeting UI**: Delete in the message menu, the confirmation dialog, the deleted line.
- **Console UI**: the `chatAdmin` toggle in the wizard's role permissions and in the member form.
- **Persisted data**: rooms (moderator role grants `chatAdmin`, speaker role denies it) and room members (moderator
  members grant it) through migration steps of their own, with bumped schema versions and `MIGRATION_REV`; chat
  message documents gain `deleteDate` and `deletedBy` and lose `reactionEntries` when deleted.
- **Internal contracts**: the saving connection gains a delete request; browsers exchange deletions on a new chat
  topic. No compatibility promise.
- **Deployment configuration**: none.
- **PRO**: PRO's role or permission surfaces that list the CE permissions take the new key through
  `MEET_PERMISSION_KEYS`; `./meet.sh verify` builds PRO when it is cloned.
- **openvidu.io** (`next`): `docs/meet/features/meetings/configuration.md` (deleting, the event, the command, the
  trade-off of rooms that do not save), `docs/meet/features/rooms/access.md` (Predefined roles: the moderator deletes
  other participants' chat messages, the speaker does not), `docs/meet/embedded/reference/webhooks.md`
  (`chatMessageDeleted`) and the regenerated REST and embedded references.
