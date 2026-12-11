# Proposal

## Decisions

First change of phase 2 of the chat roadmap ("Reacciones, menciones y ediciones"). The product record is the
definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose 36 phase 2 questions
(D2.1 to D2.36) the user answered by 2026-12-11; each decision cites the slide it was taken on. The rest are the user's
answers in this session, on 2026-12-11.

Scope and order of phase 2 (the user, 2026-12-11):

- Phase 2 ships as six changes: this one (the message's action bar and menu, and reactions), then
  `add-chat-message-edit`, `add-chat-message-delete` (with the new permission), `add-chat-message-replies`,
  `add-chat-mentions` (with the mention notice), and `add-chat-emoji-picker`, which depends on none of the others.
- The public names of the deck stay: commands `chatEditMessage`, `chatDeleteMessage`, `chatReactToMessage`; events and
  webhooks `chatMessageUpdated`, `chatMessageDeleted`, `chatMessageReactionsChanged`; permission `chatAdmin`.
- `replyTo` and `mentions` are added to the embedded command `chatSendMessage` only; the public REST operation
  `chatSendMessage` keeps sending plain system messages (concerns `add-chat-message-replies` and `add-chat-mentions`).

Reactions (deck):

- Whoever can write in the chat (`chatWrite`) reacts to any message, and everyone sees the count under it:
  slides `f2-react`, `f2-react-2`.
- The reactions are the meeting's eight: 👍 👎 😀 🙁 😕 😮 👏 ❤️: slides `f2-react-3`, `f2-react-decidir`.
- One reaction of each kind per person: slide `f2-react-4`.
- Reacting never raises a notice, a sound or an unread count: slide `f2-react-5`.
- Clicking one's own reaction removes it; clicking someone else's adds one's own. Hovering or long-pressing a reaction
  shows the names of who reacted: slide `f2-react-decidir-2`.
- On a touch screen a long press on the message opens the same bar and menu; with the keyboard the message takes the
  focus and a button opens the menu: slide `f2-acciones-decidir`.
- Actions per message: on one's own, Reply, Edit, Copy and Delete; on others', Reply and Copy, and Delete with the
  permission; without `chatWrite`, only Copy; on system messages, only Copy: slide `f2-acciones-decidir-2`. This change
  ships Copy and reactions; each later change adds its action.
- System messages are informative: no reactions, no replies, no deletion: slide `f2-delete-decidir-4`.
- Everything works in any chat, also when the room does not save its messages: slide `f2-alcance`.

Contract and data (deck):

- Reacting emits its own event and webhook carrying only the message's reactions: slide `f2-contratos-2`.
- The webhooks are sent only in rooms that save their chat; the embedded events in any room. Each change of the
  reactions sends one webhook with their whole state: slide `f2-contratos-decidir`.
- `chatReactToMessage` takes `{ messageId, reaction, remove? }`; `remove` is optional and false by default, and
  repeating the same command changes nothing. The host learns the `messageId` from the events: slide
  `f2-contratos-decidir-3`.
- Commands always take one object: slide `f2-contratos`.
- `reactions` is a list keyed by the meeting's reaction values, never by emoji: slide `f2-datos`.
- Reacting updates the same stored message: slide `f2-datos`.
- Each browser applies the rules; in a room that saves, the server checks them before storing: slide
  `f2-datos-decidir`.
- In a room that saves, the history always brings the current state. In one that does not, someone who loses the
  connection for a moment keeps what they had, and someone who joins later sees nothing earlier; this is an accepted
  trade-off, documented in openvidu.io: slides `f2-datos-decidir-4`, `f2-bloqueos`.
- Sending, editing, deleting and reacting spend the same saving limit of each participant, a burst of 20 changes and
  then 5 per second: slide `f2-datos-decidir-5`.

Answers of the user in this session, 2026-12-11:

1. Each reaction stores who reacted with their identity and their name, so the names of people who left or reacted in
   an earlier meeting can be shown: `reactions: [{ reaction, participants: [{ identity, name }] }]`. This replaces the
   deck's provisional `participantIdentities`.
2. In a room that saves, a reaction the server receives for a message it has not stored yet is not confirmed: the
   reacting browser sends it again until the message is stored or the participant leaves, without holding back their
   own messages.
3. `chatMessageReactionsChanged`, webhook and embedded event, carries `{ roomId, meetingId, messageId, reactions }`:
   the deck's payload plus the message's room and meeting, as every webhook names its room.
4. The public `MeetChatMessage` gains the optional `reactions` field now, absent when a message has none.

Round 1 of the spec review, answered by the user on 2026-12-11:

1. In a room that saves its chat, when a participant's connection comes back, every message on the history pages the
   reload fetches, the ones already shown included, takes the reactions the server serves; older messages keep theirs
   until the page reloads.
2. Reactions to chat messages are independent of the meeting's reactions: neither `config.reactions.enabled` nor
   `participantSendReaction` gates them, only `chatWrite`.
3. An anonymous participant gets a new identity at each join, so after a reload they cannot remove a reaction they made
   before and can add another of the same kind. This is accepted and documented in openvidu.io.

## Assumptions

- The action bar shows on hovering a message, over its top right corner, with the eight reactions folded behind one
  "React" button and a "More" button that opens the menu; the menu of this change holds Copy only, which copies the
  message's text.
- A participant reacts to a message as its sender identity and `messageId` name it; the browser resolves a
  `chatReactToMessage` `messageId` among the messages its chat shows and rejects one it does not show.
- The live reaction reaches the participants holding `chatRead`, encrypted like a chat message in an encrypted room;
  a receiving browser takes the reacting participant from the media server, never from the payload.
- A reaction still unconfirmed when someone starts reading the chat is sent to them, as an unconfirmed message is.
- `chatReactToMessage` is rejected with a console warning when the chat shows two messages with that `messageId` (ids
  are unique per sender only).
- The meeting's notices (the different-key notice) have no actions.
- The embedded event `chatMessageReactionsChanged` fires for every change a participant holding `chatRead` sees, their
  own included; the webhook carries the state the server stored, so two replicas storing two changes of one message at
  once may deliver them in either order, each with the state after its own change.
- A reaction to a message of an earlier meeting (history `all_meetings`) is stored on that message; its webhook
  carries that message's `meetingId`.

## Why

A message in the chat can only be read today. Participants answer "ok" or "+1" with a message of their own, which
pushes the conversation out of view, and nobody can tell at a glance how a proposal landed. Phase 2 lets people act on
a message; reactions come first because they are the smallest of those actions and they bring the message's action bar
and menu that editing, deleting and replying will use.

## What Changes

- Every message of the chat panel gets an action bar and a menu (hover, long press, keyboard), holding the eight
  reactions and Copy.
- A participant holding `chatWrite` reacts to any message but system ones, once per reaction kind, and removes it by
  clicking it again; the counts show under the message and the names of who reacted show on hover or long press.
- Reactions raise no notice, sound or unread count.
- In a room that saves its chat the server stores the reactions with the message, serves them in the history, sends
  the new webhook `chatMessageReactionsChanged` for each stored change, and counts them in the per-sender saving limit.
- New embedded event `chatMessageReactionsChanged` in any room and new embedded command `chatReactToMessage`.
- `MeetChatMessage` gains the optional `reactions` field.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: the message actions, reacting, saving reactions, the webhook, the embedded event and the command;
  a first reaction opens the saving connection as a first message does.
- `embedded-api`: the command catalogue gains `chatReactToMessage` and the event catalogue
  `chatMessageReactionsChanged`.
- `webhooks`: the event catalogue gains `chatMessageReactionsChanged`.

## Impact

- **REST API**: no new operation. `MeetChatMessage` (public schema, `chatSendMessage` response) and the internal history
  message gain the optional `reactions`; additive.
- **Webhooks**: new event type `chatMessageReactionsChanged`, filterable like the others; additive.
- **Embedded API**: new command `chatReactToMessage` (`@permission chatWrite`) and event `chatMessageReactionsChanged`;
  additive. The testapp gains a control and logs the event.
- **Meeting UI**: action bar and menu on each message, reactions row under it with the names on hover or long press.
- **Persisted data**: chat message documents gain `reactions`; schema version 1 to 2 with a forward-only migration.
- **Internal contracts**: the saving connection gains a reaction request and a "not stored yet" answer; the browsers
  exchange reactions on a new chat topic. No compatibility promise.
- **Console UI, deployment configuration, permissions**: none. The `reactions` capability's Purpose says that
  meeting reactions are not stored and no webhook reports them; it is reworded at archive time to leave chat message
  reactions out of that statement.
- **openvidu.io** (`next`): the chat section of `docs/meet/features/meetings/configuration.md` (reactions, the event,
  the command, the trade-off of rooms that do not save), `docs/meet/embedded/reference/webhooks.md` (the new webhook,
  sent only for saved changes), and the regenerated REST and embedded references.
