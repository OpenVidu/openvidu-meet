# Design

## Context

- The browser gives each message `crypto.randomUUID()` (`ChatService.sendMessage`); the server only checks that it is a
  UUID (`UUID_PATTERN` in `chat-message-store.service.ts`). `ChatSystemMessageService` gives a system message its own.
- Both sides already key a message by its sender and its id: the browser in `messageKey`, the server in
  `ChatMessageKey` and in the unique index `{ roomId, participant.participantIdentity, messageId }`.
- The sender is authenticated on both paths: the media server names the sender of each packet, also of an encrypted
  one, and the saving connection is opened with the participant's token.

## Decisions

### D1. The id carries its author (proposal decision 3)

`chatMessageIdOf(participantIdentity, uuid)` in the typings (`@internal`) returns `<participantIdentity>:<uuid>`, and
`isChatMessageIdOf(messageId, participantIdentity)` checks it: what follows the identity and the colon has to be exactly
a UUID, so no other identity can match the same id. A single definition serves the browser that writes it and the two
places that check it:

- `ChatMessageStoreService.store` uses it in place of `UUID_PATTERN`. A message that fails is left unconfirmed, as one
  without a valid id is today.
- `ChatService.addRemoteMessage` drops a message that fails, before it counts, notifies or reaches the host.

Uniqueness follows from what is already there: two participants cannot produce the same id, and the index stores once
the one a participant repeats. The index, the internal `sender` of a change and `messageKey` stay as they are.

Rejected (round 1, question 3): a unique index `{ roomId, messageId }`. It needs the old index dropped, does nothing in
a room that does not save its chat, and lets a modified client store a copied id before its author does.

### D2. The commands look for the id alone

`EmbeddedCommandService.shownMessages` and `shownMessage` become one lookup by `messageId`. `chatSendMessage` fills the
`participantIdentity` of the reply it sends from the message it found, so what participants, webhooks and the history
carry does not change. `chatEditMessage` already takes the id alone and drops its search among several matches.

### D3. `channel` in `chatMessageReactionsChanged`

`MeetChatMessageReactionsChangedPayload` gains a required `channel`, of the type of `MeetChatMessage.channel`. The
webhook takes it from the stored message and the event from the message shown.

### Lengths

`validReplyTo` limits `messageId` to `CHAT_FIELD_MAX_LENGTH`, which an id with a long identity can exceed although the
identity itself fits. It checks the id with `isChatMessageIdOf` against the reply's `participantIdentity` instead, or
as a bare UUID for a message stored by a development build. The browser's `replyToOf` makes the same check in place of
its own length limit.

## Several replicas

Nothing new is coordinated: the check reads only the message and its sender, and storing once stays in the index.

## Migration Plan

None. Stored messages keep their id (proposal, Assumptions); browsers load them from the history without the check,
which applies only to what another participant sends live.

## Risks / Trade-offs

- [The id shows who wrote the message] → every surface that carries the id carries the author too, but for
  `chatMessageReactionsChanged`, whose readers already received the message.
- [A test or a tool that assumes a UUID breaks] → the tests that build ids are listed in the tasks; the OpenAPI says
  the new form.
