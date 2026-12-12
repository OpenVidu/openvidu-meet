# Proposal

## Decisions

Second change of the chain that finishes chat phase 2 ("Reacciones, menciones y ediciones"). It depends on
`rename-chat-participant-fields`, which must be archived first: this change's delta specs and contracts use
`participantIdentity` and `participantName`. The next ones, `add-chat-message-delete`, `add-chat-message-replies` and
`add-chat-mentions`, build on it.

The product record is the definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4),
whose 36 phase 2 questions (D2.1 to D2.36) the user answered in the deck before 2026-12-11; each decision cites its
slide. The rest are the user's answers of 2026-12-11.

Editing (deck, the user, before 2026-12-11):

- The author corrects their message and the others see it marked as edited: slides `f2-edit`, `f2-edit-5`.
- A message can be edited at any moment while it exists: slide `f2-edit-2`.
- Edit opens the message in the message input: slide `f2-edit-3`.
- With the focus in the input, the up arrow edits one's last message, and each further press the one before: slide
  `f2-edit-4`. The arrow edits only when the input is empty; choosing Edit with a draft in the input sets the draft
  aside and brings it back on saving or cancelling; Esc or the close button cancel without changing anything: slide
  `f2-edit-decidir-3`.
- The others do not see that someone is editing, only the result marked "edited": slide `f2-edit-5`. The earlier text
  is not kept: slides `f2-edit-6`, `f2-datos-3`.
- A member or a user keeps their identity and edits their messages of any meeting; an anonymous participant gets a new
  identity at each join and edits only while they stay in the meeting: slide `f2-edit-decidir`.
- An empty text cannot be saved (deleting is always the Delete action); the limit stays at 500 characters; saving an
  unchanged text closes the edit without marking the message as edited: slide `f2-edit-decidir-2`.
- An edited message keeps its send time and its place in the chat; the time of the edit shows when hovering over
  "edited": slide `f2-edit-decidir-4`.
- Editing never raises a notice, a sound or an unread count: slide `f2-aviso-decidir-3`.
- Actions: Edit on one's own messages; without `chatWrite` only Copy; system messages only Copy: slide
  `f2-acciones-decidir-2`. Editing uses `chatWrite`: slide `f2-contratos-3`.
- Everything works in any chat, also when the room does not save its messages: slide `f2-alcance`.

Contract and data (deck, the user, before 2026-12-11):

- Editing emits `chatMessageUpdated` with the whole message; command `chatEditMessage`; commands always take one
  object: slide `f2-contratos`.
- The webhooks are sent only in rooms that save their chat, the embedded events in any room: slide
  `f2-contratos-decidir`.
- Editing updates the same stored message; `editDate` marks it edited and the earlier text is not stored: slides
  `f2-datos`, `f2-datos-3`.
- A browser accepts an edit only from the author's identity; in a room that saves, the server checks it again before
  storing: slide `f2-datos-decidir`.
- In a room that saves, the history always brings the current state; in one that does not, someone who loses the
  connection for a moment keeps the old text and someone who joins later sees nothing earlier. An accepted trade-off,
  documented in openvidu.io and, briefly, in the wizard: slides `f2-datos-decidir-4`, `f2-bloqueos`.
- Sending, editing, deleting and reacting spend the same saving limit of each participant: slide
  `f2-datos-decidir-5`.

The user, 2026-12-11:

1. The webhook and the embedded event `chatMessageUpdated` carry the `MeetChatMessage` itself as their payload, with no
   `{ message }` wrapper, as `chatMessageReceived` does (this replaces the `{ message }` of slide `f2-contratos`).
   Webhook only in rooms that save their chat, event in every room.
2. Editing keeps the message's reactions.
3. The command is `chatEditMessage({ messageId, text })` (`add-chat-mentions` adds `mentions?`), following the API
   naming charter.
4. The architecture follows the reactions change: an edit travels live as a LiveKit text stream to the participants
   holding `chatRead` and, in rooms that save, through the saving connection with a `changeId`, answered `chat.saved`
   or `chat.missing`, within the per-sender saving limit, as one atomic update whose no-op matches nothing so a resend
   sends no second webhook. Browsers enforce who may edit (the author's identity) and the server checks again before
   storing.

Decided by the user on 2026-12-11, answering the questions this proposal raised (each took the recommended answer;
O2 of `add-chat-message-replies` follows deck slide `f2-datos-2`):

- **O1. What a participant sees of the edits made while their connection was lost, in a room that saves.** Decided:
  as the user decided for reactions on 2026-12-11, every message on the history pages the reload fetches, the ones
  already shown included, takes the text the server serves; older messages keep what they had until the page
  reloads. Alternative: fetch every page already shown again (costs one request per 20 messages shown).
- **O2. The chat message schema version of the fields phase 2 adds** (`editDate` here, then `deleteDate` and
  `deletedBy`, `replyTo`, `mentions`). Decided: no version bump and no migration, for the reason the user gave for
  `rename-chat-participant-fields` (3.11.0 is unreleased and nobody stored chat messages): an absent field reads as
  "not edited". Alternative: bump `CHAT_MESSAGE_SCHEMA_VERSION` with a migration that only moves the version in each
  change, as `add-chat-message-reactions` did (2 to 3 here), and refresh `MIGRATION_REV`.

## Assumptions

- `editDate` follows `sendDate`: the time the server stored the edit in the webhook and the history, and the time the
  browser received or made the edit in the embedded event and in a room that does not save.
- The menu lists its actions in the order of the Design artboard "AccionesPropio": Reply, Edit, Copy, Delete; this
  change adds Edit after the reactions' Copy, and later changes insert theirs in place.
- While a message opened with the up arrow is unchanged, a further up arrow opens the participant's previous editable
  message; once its text is changed, the arrow moves the cursor.
- Editing names the message by its sender identity and `messageId`; since a participant edits only their own
  messages, `chatEditMessage` resolves `messageId` among the local participant's messages, where it is unique.
- A participant's own messages, for editing, are those sent with their current identity: a user's or an identified
  guest's from any meeting, an anonymous participant's only from their current join, since an anonymous participant
  gets a new identity each time they join. A message this browser sent under an earlier identity still shows as their
  own (`Senders and their labels`) but offers no Edit.
- An edit received for a message the browser does not show (yet) is handled as a reaction change is: kept until the
  history is in place, then applied or dropped without notice.
- An edit of a message of an earlier meeting (history `all_meetings`) sends its webhook with that message's
  `meetingId`.
- An edit still unconfirmed when someone starts reading the chat is forwarded to them after the unconfirmed messages,
  as reactions are.
- While a participant edits a message, a live edit or a newer state of it from the server does not change what they
  are typing; saving replaces it.
- The wizard's note, under "Save the room's chat" while it is off, reads "Without saving, people who join later do not
  see earlier messages, and people who reconnect miss what changed while they were away".
- The embedded command applies the same text rules as the input: spaces collapse before the 500-character check and
  the comparison with the current text.

## Why

A typo in a chat message can only be fixed today by sending another message, which splits the conversation and leaves
the wrong text in the history and in the integrator's records. Editing is the second action of the message's menu that
phase 2 opened with reactions, and it brings the first change of a message's text that the saved history, the
webhooks and the embedded API must follow.

## What Changes

- A participant holding `chatWrite` edits their own messages from the message's menu, or with the up arrow in an empty
  input, in the message input, at any moment while the message exists.
- An edited message keeps its time, place and reactions and shows "edited", with the time of the edit on hover; editing
  raises no notice, sound or unread count.
- In a room that saves its chat the server stores the new text on the same message, serves it in the history and sends
  the new webhook `chatMessageUpdated` for each stored edit, within the per-sender saving limit.
- New embedded event `chatMessageUpdated` in any room and new embedded command `chatEditMessage`.
- `MeetChatMessage` gains the optional `editDate`.
- The wizard says briefly, under "Save the room's chat" while it is off, what people who join later or reconnect miss.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: editing, how an edited message shows, saving edits, the webhook, the event, the command; the menu
  gains Edit; a first edit opens the saving connection; the wizard's note.
- `embedded-api`: the command catalogue gains `chatEditMessage` and the event catalogue `chatMessageUpdated`.
- `webhooks`: the event catalogue gains `chatMessageUpdated`.

## Impact

- **REST API**: no new operation. `MeetChatMessage` (public schema, `chatSendMessage` response, never edited there) and
  the internal history message gain the optional `editDate`; additive.
- **Webhooks**: new event type `chatMessageUpdated`, filterable like the others; additive.
- **Embedded API**: new command `chatEditMessage` (`@permission chatWrite`) and event `chatMessageUpdated`; additive.
  The testapp gains a control and logs the event.
- **Meeting UI**: Edit in the message menu, the editing state of the input, the up arrow, the "edited" mark.
- **Console UI**: the wizard's note under "Save the room's chat".
- **Persisted data**: chat message documents gain `editDate` (no schema version bump, decision O2 of `add-chat-message-edit`).
- **Internal contracts**: the saving connection gains an edit request; browsers exchange edits on a new chat topic. No
  compatibility promise.
- **Deployment configuration, permissions**: none.
- **PRO**: no new seam; the chat panel's input keeps its inputs and outputs.
- **openvidu.io** (`next`): the chat section of `docs/meet/features/meetings/configuration.md` (editing, the event, the
  command, the trade-off of rooms that do not save), `docs/meet/embedded/reference/webhooks.md` (`chatMessageUpdated`,
  sent only for stored edits) and the regenerated REST and embedded references.
