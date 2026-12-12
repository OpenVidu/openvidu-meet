# Proposal

## Decisions

Fifth and last change of the chain that finishes chat phase 2 (`add-chat-emoji-picker`, decided earlier as part of
phase 2, depends on none of them). It depends on `add-chat-message-replies`, which must be archived first (and, through
it, on `add-chat-message-delete`, `add-chat-message-edit` and `rename-chat-participant-fields`): the mention notice
answers with a reply, an edit replaces the mentions and a deletion drops them, and its delta specs quote the
requirements as those changes leave them.

The product record is the definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4),
whose 36 phase 2 questions (D2.1 to D2.36) the user answered in the deck before 2026-12-11; each decision cites its
slide. The rest are the user's answers of 2026-12-11.

Mentioning (deck, the user, before 2026-12-11):

- Typing `@` shows the list of the people in the meeting: slide `f2-mention`. One mentions someone in the meeting, or
  everyone with `@meeting`: slide `f2-mention-2`. The arrows choose the person and Enter inserts them: slide
  `f2-mention-3`. The message shows highlighted to whoever is mentioned: slide `f2-mention-4`.
- The list holds who is in the meeting and can read the chat, not oneself, with `@meeting` first; who leaves stops
  being listed; two equal names are told apart by their role or the time they joined: slide `f2-mention-decidir`.
- Anyone who can write in the chat can notify the whole meeting with `@meeting`, with no new permission: slide
  `f2-mention-decidir-2`.
- A mentioned person gets a notice of their own even with the chat closed: slide `f2-aviso`. It shows who mentioned
  them, with a field to answer without opening the chat: slide `f2-aviso-2`. Using the notice opens the chat: slide
  `f2-aviso-3`. The chat button carries a mention mark and the number of unread messages; answering from the notice
  without opening the chat removes the mark and keeps the number: slide `f2-aviso-4`. Only new messages and mentions
  notify: slide `f2-aviso-5`.
- Only mention notices carry the answer field; what is written is sent as a reply quoting that message, and the notice
  closes: slide `f2-aviso-decidir`.
- With the chat open there is no notice and no sound: the message that mentions the participant arrives highlighted;
  reading earlier messages, the new-messages button says there is a mention: slide `f2-aviso-decidir-2`.
- A mention added by an edit does not notify: editing never raises a notice, a sound or a count; the mentioned person
  only sees the message highlighted: slide `f2-aviso-decidir-3`.
- `mentions` holds typed objects; `@meeting` is `{ type: meeting }` and new types fit: slide `f2-datos-2`. A mention
  stores the identity and the name, to show it when the person is gone: slide `f2-datos-decidir-2`.
- A deleted message that mentioned the participant shows as deleted, and its notice closes: slide
  `f2-delete-decidir-5`.
- The embedded `chatSendMessage` gains `mentions?`: slide `f2-contratos`.
- Everything works in any chat, also when the room does not save its messages: slide `f2-alcance`.

The user, 2026-12-11 (and, for the REST operation, at the start of phase 2):

1. `mentions: [{ type: 'meeting' } | { type: 'participant', participantIdentity, participantName }]` in the public
   message.
2. `mentions` is authoritative: the text keeps "@Ana López" as typed; the list says who is notified and highlighted,
   and the panel highlights the `@name` of each listed mention. An integrator sends both through the embedded
   `chatSendMessage`.
3. `chatEditMessage({ messageId, text, mentions? })`: the new list replaces the old one, and an edit never notifies.
4. `mentions` is added to the embedded command `chatSendMessage` only; the public REST operation `chatSendMessage`
   keeps sending plain system messages.
5. The architecture follows the reactions change: mentions travel with the message (or the edit) live and through the
   saving connection; each receiving browser decides from `mentions` whether it is mentioned.
6. Opening the chat panel from the toolbar closes a mention notice that is on screen.

Decided by the user on 2026-12-11, answering the questions this proposal raised (each took the recommended answer;
O2 of `add-chat-message-replies` follows deck slide `f2-datos-2`):

- **O1. `chatEditMessage` without `mentions` on a message that has some.** Decided: the message keeps its mentions
  (an integrator that edits only the text does not wipe them); `mentions: []` removes them. Alternative: absent means
  none, so every edit restates the whole list, as the panel does.
- **O2. What `chatSendMessage` and `chatEditMessage` check in `mentions`.** Decided: the shape only (`type`
  `meeting`, or `participant` with non-empty `participantIdentity` and `participantName` of at most 256 characters),
  at most 50 entries, duplicates collapsed, rejecting the command with a console warning otherwise; whether the
  identity is in the meeting is not checked (someone who left a moment ago can still be named, and is simply not
  notified). Alternative: reject a participant mention whose identity is not in the meeting holding `chatRead`, as the
  `@` list does. Amended by the user on 2026-12-12: the list also holds at most 8 KB as JSON (UTF-8), because the
  mentions travel in the header of the LiveKit text stream, which livekit-client refuses over 15,000 bytes; a list of
  50 entries of 256-character fields (about 29 KB) would reach nobody. The commands reject a longer list and a browser
  and the server drop it whole. Alternatives: 64-character fields, or the mentions in the stream body.
- **O3. A newer message while a mention notice is on screen.** Today a newer message replaces the notice on screen
  (`New-message notice`). Decided: a mention notice stays until it is used, dismissed, its message deleted or a
  newer mention notice replaces it (and, by decision 6, until the chat panel is opened); plain and system messages
  after it raise nothing and only add to the unread count. Alternative: any newer
  message replaces it, as today, and the mention mark on the chat button is what remains.

## Assumptions

- The `@` list filters by the start of any word of the name as the participant types after `@`, closes with Esc, with
  a click outside or when the text after `@` matches nobody, and shows at most 8 entries with `@meeting` described as
  "Notify everyone in the meeting".
- Names that differ only in accents or case (Meet never gives two participants the same name) are told apart by the role badge ("Moderator") when the roles differ, and by "Joined at <time>"
  otherwise, as the Design artboard "MencionLista" shows.
- Inserting puts `@` and the display name followed by a space; the message mentions each inserted participant whose
  `@name` the text still holds when it is sent, and `@meeting` when the text holds `@meeting` (typed or inserted).
- The participant is mentioned when `mentions` holds their identity or `meeting`; the sender is never notified of
  their own message. An anonymous participant is matched by their identity of this visit only, so a mention of an
  earlier visit does not highlight for them.
- The mention notice plays the sound of the new-message notice and adds to the unread count as any message does; it
  previews the text as the system message notification does (two lines, ellipsis).
- The mention mark goes away when the chat panel opens, when the participant answers from the notice, or when no unread
  message that mentions them is left (one deleted).
- The answer field of the notice is a plain input with the 500-character limit and no `@` list, offered only while
  the participant holds `chatWrite`.
- The mention notice shows the sender's name as they set it, as the Design artboard "AvisoMencion" draws it.
- The unread count counts only other participants' messages: the participant's own, sent from the notice or by the
  embedded `chatSendMessage` with the panel closed, never add to it. Today the browser counts those too; the spec never
  said they count, so this change states it.
- In the text, the `@name` of each listed mention is highlighted at every occurrence; a mention whose `@name` is not in
  the text (an integrator's) highlights nothing in the text but still highlights the message for the mentioned person.
- A message that mentions a participant and is loaded from the history, received while the connection was lost, or
  forwarded while unconfirmed, is highlighted and raises no notice, like any message that is not new.
- `mentions` is absent on a message without mentions, and the server stores what the client sends when it has the
  shape of O2, dropping malformed entries.

## Why

In a meeting with many participants, a question for one person is lost among the others' messages, and someone who
keeps the chat closed never learns they were asked. Mentions call one person, or the whole meeting, with a notice of
their own, a mark on the chat button and a way to answer without opening the chat. Integrators receive who was
mentioned in the chat events and webhooks and can mention from their application.

## What Changes

- Typing `@` in the chat input lists `@meeting` and the participants who can read the chat; choosing one inserts
  `@Name` and the message mentions them.
- A message that mentions the participant shows highlighted, and the `@name` of each mention is highlighted for
  everyone.
- With the chat closed, a mention raises a notice of its own, "<name> mentioned you", with a field to answer with a
  reply, and the chat button carries a mention mark; with the chat open and scrolled up, the new-messages button says
  the participant was mentioned. Edits never notify.
- `MeetChatMessage` gains the optional `mentions`, stored with the message in rooms that save, carried by the history,
  the webhooks and the events, replaced by an edit and dropped by a deletion.
- The embedded commands `chatSendMessage` and `chatEditMessage` gain the optional `mentions`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: mentioning, how a mention shows, the mention notice, what a message's mentions carry; the
  new-message notice and the new-messages button learn about mentions, and own messages never add to the unread count;
  a system message's notification yields to a mention notice on screen; `chatSendMessage` and `chatEditMessage` take
  `mentions`.

## Impact

- **REST API**: `MeetChatMessage` and the internal history message gain the optional `mentions`; additive. The REST
  `chatSendMessage` request does not change.
- **Webhooks**: `chatMessageReceived` and `chatMessageUpdated` carry `mentions`; additive, no new event type.
- **Embedded API**: `chatSendMessage` and `chatEditMessage` gain the optional `mentions`; `chatMessageReceived` and
  `chatMessageUpdated` carry them; additive. The testapp's send and edit controls gain a mentions field.
- **Meeting UI**: the `@` list in the input, the highlights, the mention notice with its answer field, the mention mark
  on the chat button, the new-messages button's wording.
- **Persisted data**: chat message documents gain `mentions` (no schema version bump, decision O2 of `add-chat-message-edit`).
- **Internal contracts**: the message stream, `chat.save`, the edit stream and `chat.edit` carry `mentions`. No
  compatibility promise.
- **Console UI, deployment configuration, permissions**: none (`@meeting` needs no permission).
- **PRO**: no new seam; the notice is a component of the library.
- **openvidu.io** (`next`): the chat section of `docs/meet/features/meetings/configuration.md` (mentions, `@meeting`,
  the notice and its answer field, the mark, `mentions` in the events and the commands) and the regenerated REST and
  embedded references.
