# Design

## Context

A chat message travels as a LiveKit text stream on the topic `chat`, which the sender's browser addresses to the
participants holding `chatRead` (`ChatService.deliver`) with its `meet.messageId` attribute; the media server only lets a
participant holding `chatRead` and `chatWrite` publish data, and encrypts text streams in an encrypted meeting. The
receiving browser learns the sender from the stream (`MeetingEventsService`, `registerTextStreamHandler`). In a meeting
that saves its chat, the sender's browser also sends the message on its saving connection (`chat.save`), keeps it
unconfirmed in order, sends only the oldest to the server and sends it again after 5 seconds; any replica stores it
through `ChatSaveRealtimeHandler.onMessage` (after `ChatSaveLimiter.take`, one frame at a time per connection) and
`ChatMessageStoreService.store`, and answers `chat.saved`. Stored messages are unique per room, sender identity and
`messageId` (`MeetChatMessageSchema` index). The meeting's reaction values are `MeetReaction`.

No mechanism here is new to the codebase: reactions reuse the text streams, the saving connection and atomic MongoDB
updates, so no spike was needed.

## Decisions

### What a reaction names

A reaction change is `{ messageId, sender, reaction, remove }`: the target message's `messageId` and its sender's
identity (`sender`), since `messageId` is unique only per sender, one `MeetReaction` value and whether it removes it. The
embedded command takes `messageId` alone (deck decision) and the browser resolves `sender` from the message its chat
shows with that `messageId`, rejecting the command when two shown messages share it. Which participant reacted is never in the payload: browsers take it from the text stream,
the server from the saving connection.

### Live delivery, in every room

A new topic `DataTopic.CHAT_REACTION` (`chat-reaction`) carries the change as JSON, addressed like a message to the
participants holding `chatRead`, so the media server enforces `chatRead`, `chatWrite` and the encryption exactly as for
messages (`Server enforcement of chatWrite`, `chatRead holds in encrypted meetings`). The receiving browser applies it to
the message it shows with that `messageId` and `sender` only when that message is not a system one and the value is a
`MeetReaction`; otherwise it drops it. Its reacting participant is the stream's sender, with the name the browser shows
for them. Adding a reaction the participant already has, or removing one they do not have, changes nothing and emits no
event.

The sender's browser applies its own change at once, then delivers it. A reaction received before the participant's
chat is shown, or for a message not shown yet, is kept until the first history page, or the gap reload, has been
applied, and is then applied or dropped, without notice; in a room that shows no history (one that does not save, or `chat.history` `none`) it is dropped at once: forwarded reactions reach a newcomer as soon as they connect,
before their history loads. Once the history is in place, a reaction to a message the browser does not show (a message
sent before it joined a room that does not save) is dropped. The meeting's notices (different-key) have no action bar.

### Saving: the change, its confirmation and "not stored yet"

The saving connection gains two internal message types (`MeetChatSaveMessageType`):

- `chat.react` from the client, data `{ changeId, messageId, sender, reaction, remove }`, `changeId` a UUID the client
  gives each change;
- `chat.missing` from the server, data `{ changeId }`: the target message is not stored yet.

A stored or ignored change is confirmed with the existing `chat.saved`, whose data names `changeId` instead of
`messageId` for a change (`MeetChatSaveConfirmation` becomes `{ messageId } | { changeId }`).

`ChatSaveRealtimeHandler.onMessage` routes `chat.react` to a new `ChatReactionStoreService.apply(meeting, participant,
change)` after the limiter, which therefore counts reactions with messages (`Saving limit per sender` is unchanged: it
already counts what a client asks to save). The one-frame-at-a-time rule covers both kinds. `apply`:

1. confirms without storing a change whose `reaction` is not a `MeetReaction`, or whose ids are not strings;
2. runs one atomic update on the message `{ roomId, 'participant.identity': sender, messageId }`: to add, `$push`
   `{ reaction, identity, name }` with a filter requiring that no entry holds that `reaction` from that `identity`; to
   remove, `$pull` that pair with a filter requiring that an entry holds it (`$elemMatch`). Either way a no-op matches no
   document. It returns the document after the update, or nothing. A system message has no sender identity, so no
   change ever matches it;
3. when no document matched, tells apart "no such message" (answer `chat.missing`) from "already in that state"
   (confirm) with one `exists` on the target;
4. when the update matched, confirms and sends the `chatMessageReactionsChanged` webhook with the state it returned; a
   no-op (a resend, a repeated command) sends none, which is the "at most once" of the spec.

A change to a system message is answered `chat.missing` and parked by the client like any change to a message not
stored, and is never stored: only a modified client sends one, since the interface offers no reactions there.

A write failure leaves the change unconfirmed, as a message's.

### The client queue

`react` sets `hasSent` as `sendMessage` does, so a participant's first reaction opens the saving connection.
`ChatService.unconfirmed` holds messages and reaction changes in the order they were made; the oldest is the only one on
the server, and each is sent again after 5 seconds as today. `chat.missing` counts as the server's answer
(`saveSocket.answered()`): the change leaves the queue for a parked list, so the next item goes on and the
participant's own messages are never held back.

Parked changes have their own 5-second timer. When it fires, and only while nothing is in flight, the oldest parked
change is sent alone through the same single in-flight slot as the queue, and the queue takes the slot back after its
answer, so the server never receives two frames at once and the limiter is spent one frame per tick. A newer change of
a parked target is parked behind it without being sent, so the server applies a participant's changes of one message in
the order they were made. Parked changes end like unconfirmed messages: when the server confirms them or the participant
leaves, reloads or loses `chatWrite` or `chatRead`.

Unconfirmed and parked changes are forwarded with the unconfirmed messages to a participant who starts reading
(`forwardUnconfirmedTo`), with the `meet.forwarded` attribute, after the messages.

### Stored shape and the public shape

The document stores a flat list in the order reactions were added, in the document-only field `reactionEntries:
[{ reaction, identity, name? }]` (added to `MEET_CHAT_MESSAGE_DOCUMENT_ONLY_FIELDS`, since the document type extends
the domain type), which the atomic updates above need. `name` is the one the server authenticated, optional as a
sender's is. `ChatMessageRepository.toDomain` groups it into the public shape decided by the user,
`reactions: [{ reaction, participants: [{ identity, name }] }]`, ordered by each reaction's first appearance, and leaves
the field out when the list is empty. `MeetChatMessage` gains it as optional (public schema and typings), so the
history (`chatListMessages`), the `chatSendMessage` response (always without reactions) and later `chatMessageUpdated`
carry it.

Adding a field to the stored entity bumps `CHAT_MESSAGE_SCHEMA_VERSION` from 1 to 2 with a forward-only migration that
only moves the version, since a document without `reactionEntries` has none, and refreshes `MIGRATION_REV`
(`meet-ce/backend/src/migrations/README.md`).

### Webhook and embedded event

`MeetWebhookEventType.CHAT_MESSAGE_REACTIONS_CHANGED` and `EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED`, both
`'chatMessageReactionsChanged'`, share the payload `MeetChatMessageReactionsChangedPayload` `{ roomId, meetingId, messageId, reactions }`, declared in
`webhook.ts` with the other payloads
(`reactions` always present, empty when the last one was removed). The webhook is dispatched by
`WebhookDispatcherService.sendChatMessageReactionsChangedWebhook`, not awaited, with the message's own `meetingId` (an
earlier meeting's for a message of the history). The embedded event is emitted by `MeetingEventHandlerService` for
every change `ChatService` applies with `quiet` false: live changes, own included; changes loaded with the history, held,
forwarded or recovered after a gap are quiet. Its `meetingId` is the message's (`ChatMessage.meeting?.id`), or the
current meeting's when absent.

### Embedded command

`EmbeddedCommandName.CHAT_REACT_TO_MESSAGE` (`'chatReactToMessage'`), payload `{ messageId: string; reaction:
MeetReaction; remove?: boolean }`, `@permission chatWrite`. `EmbeddedCommandService` checks the value, the message
(shown, not a system one) and the chat state as `chatSendMessage` does, and calls the same `ChatService.react` the bar
uses. A change that would not change the state is accepted and does nothing.

### Interface

The bar and the menu are one component in the chat panel's message item. The bar shows on hover (and focus-within),
with a "React" button that unfolds the eight reactions and a "More" button that opens a `mat-menu` holding Copy
(the CDK `Clipboard` service, as the console does; `navigator.clipboard` needs a permission a cross-origin iframe
does not have). A long press (500 ms) opens the bar on a touch screen; a focused message offers the
"More" button to the keyboard. The reactions row under the bubble shows one chip per reaction with its emoji and count,
highlighted when it includes the local participant; a tooltip (hover, long press) lists the names. The chips follow the
Design artboards "Reacciones", "Reaccionar" and "AccionesPropio/Ajeno/Sistema" of the deck's canvas. Icons are declared
in the meeting domain's Material Symbols list and texts are i18n keys in every language file.

After a gap in a room that saves (`connectionRestored`), every message on the history pages the reload fetches, the
ones already shown included, takes the reactions the server serves; the participant's own unconfirmed and parked
changes are applied again on top. Older messages keep theirs until a reload (the user's answer of round 1).

## Several replicas

Each change is one atomic update of one document, so two replicas applying changes of the same message at once compose
(the spec's "Two replicas, two reactions at once"); no lock and no Redis key is needed. The only cross-replica effect is
the order of webhooks: each carries the state right after its own update, so two webhooks of the same message from two
replicas may arrive in either order. A replica that stops after updating and before confirming leaves the change to be
sent again, which is then a no-op confirmed without a second webhook. The limiter stays per replica, as today.

## Risks

- A modified client can store reactions the others never saw, as it can with messages (`A stored copy is not compared
with the delivered message`); the reacting participant is still the authenticated one.
- Parked changes of a participant who stays for hours on a message that is never stored are retried at each tick;
  they cost one `exists` each, bounded by the saving limit.

## Files

- Typings: `chat.ts` (save message types, `MeetChatReactionChange`), `database/chat-message.entity.ts` (`reactions`,
  `MeetChatMessageReaction`), `reaction.ts` (TSDoc), `webhook.ts` (`MeetChatMessageReactionsChangedPayload`),
  `embedded/commands.ts`, `embedded/events.ts`.
- Backend: `chat-save-realtime.handler.ts`, new `chat-reaction-store.service.ts`, `chat-message.repository.ts`,
  `chat-message.schema.ts`, `chat-message-migrations.ts`, `internal-config.ts`, `webhook-dispatcher.service.ts`, the
  OpenAPI chat message schemas, the webhook in `openapi/webhooks/` and `openapi/.redocly.lint-ignore.yaml`.
- Frontend library: `chat.service.ts`, `chat.model.ts`, `data-topic.model.ts`, `meeting-events.service.ts`, the chat
  panel message item, `meeting-event-handler.service.ts`, `embedded-command.service.ts`, `iframe-bridge.service.ts`,
  i18n files and the meeting icons list.
- Webcomponent: `custom-element/wrapper.ts` and `app.ts`, with `wrapper.test.ts` and `loader.test.ts`.
- Testapp: the command control and the event in its log.
