# Proposal

## Decisions

Fourth change of the chain that finishes chat phase 2. It depends on `add-chat-message-delete`, which must be archived
first (and, through it, on `add-chat-message-edit` and `rename-chat-participant-fields`): its delta specs quote the
requirements as those changes leave them, and a quote shows the original's edits and its deletion. `add-chat-mentions`
follows and uses replies (answering from the mention notice).

The product record is the definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4),
whose 36 phase 2 questions (D2.1 to D2.36) the user answered in the deck before 2026-12-11; each decision cites its
slide. The rest are the user's answers of 2026-12-11.

Replying (deck, the user, before 2026-12-11):

- A reply points to another message and shows it above itself: slide `f2-reply`. Reply, in the message's bar or menu,
  quotes the message above the message input: slide `f2-reply-2`. The quote above the reply says what it answers:
  slide `f2-reply-3`. If the original is deleted, the quote says so: slide `f2-reply-4`.
- No double click to reply: Reply is in the bar and the menu, and a double click still selects text: slide
  `f2-reply-decidir`.
- Using the quote goes to the original and highlights it for a moment; if it is in history not loaded yet, it loads
  it. If it does not exist for the participant (a room that does not save, joined later), the quote says "Message not
  available": slide `f2-reply-decidir-2`.
- A reply notifies as any new message; to call someone's attention there is the mention: slide `f2-reply-decidir-3`.
- Actions: Reply on one's own and on others' messages; without `chatWrite` only Copy; on system messages only Copy:
  slide `f2-acciones-decidir-2`. System messages are not replied to: slide `f2-delete-decidir-4`. A deleted message
  offers no actions: slide `f2-delete-decidir-2`.
- `replyTo` is an object, so it can carry more of the quote later: slide `f2-datos-2`. The quote stores only the
  original's id, no copy of its text, so a deleted message disappears from its quotes too: slide
  `f2-datos-decidir-2`.
- The embedded `chatSendMessage` gains `replyTo?`: slide `f2-contratos`.
- Everything works in any chat, also when the room does not save its messages: slide `f2-alcance`.

The user, 2026-12-11 (and, for the REST operation, at the start of phase 2):

1. The public message carries `replyTo: { messageId, participantIdentity }`, the original's `messageId` and its
   sender's identity, since a `messageId` is unique per sender only. The command takes only the `messageId` and the
   browser adds the identity. The quote stores no copy of the text.
2. Using a quote whose original is in history not loaded yet pages back with the existing loading of earlier messages
   until it is found; no new API parameter.
3. `replyTo` is added to the embedded command `chatSendMessage` only; the public REST operation `chatSendMessage` keeps
   sending plain system messages.
4. The architecture follows the reactions change: a reply is a chat message, sent, delivered and saved as one, with
   what it replies to.

Decided by the user on 2026-12-11, answering the questions this proposal raised (each took the recommended answer;
O2 of `add-chat-message-replies` follows deck slide `f2-datos-2`):

- **O1. What the quote shows when the participant's browser does not show the original** (it is in history not loaded
  yet, or it arrived while the browser did not have it). The quote stores no copy and the original may be anywhere in
  the history. Decided: the quote shows the original sender's name when the browser knows it (a participant of the
  meeting or the sender of a message it shows) and "Earlier message" as its text; using it pages back as decision 2
  says, and once the original is shown the quote shows it. Alternative: the internal history serves each reply with
  its original's sender name and current text (or deleted state), resolved when served and never stored; costs one
  more read per history page and a field of the internal schema, and still leaves live replies to unloaded messages
  with a placeholder.
- **O2. The command's shape**: `chatSendMessage({ text, replyTo: { messageId } })`, an object like the public
  `replyTo`, or `replyTo: '<messageId>'`, a string. Decided: the object, as slide `f2-datos-2` says of `replyTo`.
- **O3. What a deleted reply keeps of `replyTo`.** Decided: nothing; deleting drops it, as it drops the text and the
  reactions, so `chatMessageDeleted` and the history carry no `replyTo` and the line shows no quote. Alternative: keep
  it, so an integrator still knows what a deleted reply answered.

## Assumptions

- Reply opens a bar above the input reading "Replying to" and the original sender's name, with the start of its text
  on one line and a close button; Esc in the input cancels it too. Sending, or choosing Reply on another message,
  replaces it. Editing a message is not a reply: choosing Edit closes the reply bar and choosing Reply closes the edit.
- The quote above a reply shows the original sender's name and the first line of its text, cut with an ellipsis; an
  edited original shows its current text.
- The highlight of the original lasts about two seconds. Loading earlier pages to find it shows "Loading earlier
  messages" as scrolling up does, and stops when there is no earlier page, after which the quote reads "Message not
  available", or when the participant scrolls meanwhile.
- The server stores `replyTo` as the client sends it when both ids are strings of at most 256 characters, and stores
  the message without it otherwise; it never checks that the original exists or is visible, since the quote shows
  nothing stored.
- `replyTo` travels with the message's text stream as stream attributes, and in `chat.save` with the text.
- `chatSendMessage` with a `replyTo` naming a message the chat does not show, two shown messages, a system message or a
  deleted one is rejected with a console warning.
- A reply to a message of an earlier meeting (history `all_meetings`) is allowed.
- Forwarded unconfirmed messages carry their `replyTo`.

## Why

In a busy chat an answer loses what it answers: "yes, at ten" a few messages below two questions means nothing.
Participants quote the message they answer, and integrators that keep the chat need to know which message each reply
belongs to. Replies take the action bar and the message states of the earlier changes (an edited original shows its
current text, a deleted one says so) and are the last action of the message's menu.

## What Changes

- A participant holding `chatWrite` replies to any message but system and deleted ones, from Reply in the message's bar
  or menu; the input shows what they reply to until they send or cancel.
- A reply shows a quote of its original above its text, with the original's current text, "Deleted message" or
  "Message not available"; using the quote scrolls to the original, loading earlier history if needed, and highlights
  it.
- A reply notifies as any message.
- `MeetChatMessage` gains the optional `replyTo { messageId, participantIdentity }`, stored with the message in rooms
  that save, carried by the history, the `chatMessageReceived` webhook and embedded event.
- The embedded command `chatSendMessage` gains the optional `replyTo: { messageId }`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: replying, how a reply shows, going to the original, what a reply carries; the bar and the menu gain
  Reply; `chatSendMessage` takes `replyTo`.

## Impact

- **REST API**: `MeetChatMessage` (public schema, also the `chatSendMessage` response, which never carries it) and the
  internal history message gain the optional `replyTo`; additive. The REST `chatSendMessage` request does not change.
- **Webhooks**: `chatMessageReceived` and `chatMessageUpdated` payloads may carry `replyTo`; `chatMessageDeleted` does
  not (decision O3); additive, no new event type.
- **Embedded API**: `chatSendMessage` gains the optional `replyTo`; `chatMessageReceived` and `chatMessageUpdated` carry
  it; additive. The testapp's send control gains a reply field.
- **Meeting UI**: Reply in the bar and the menu, the reply bar above the input, the quote, going to the original.
- **Persisted data**: chat message documents gain `replyTo` (no schema version bump, decision O2 of `add-chat-message-edit`).
- **Internal contracts**: the chat message stream and `chat.save` carry `replyTo`. No compatibility promise.
- **Console UI, deployment configuration, permissions**: none.
- **openvidu.io** (`next`): the chat section of `docs/meet/features/meetings/configuration.md` (replying, the quote,
  going to the original, `replyTo` in the events and the command) and the regenerated REST and embedded references.
  `docs/meet/embedded/reference/webhooks.md` does not change (no new event).
