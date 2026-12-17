# Proposal

## Decisions

First of the two changes of phase 3 (moderators chat) of the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4): it leaves the chat contract ready for a second chat. The second
change is `moderators-chat`, which builds on this one.

From the deck (phase 3, with no question open):

- `messageId` names one message of the room, whatever its chat, and the server guarantees it. `chatEditMessage`,
  `chatDeleteMessage` and `chatReactToMessage` take `messageId` alone, without `participantIdentity`, and no event
  needs the author's identity to point at a message (slide `f3-messageid-decidir`).
- `chatMessageReactionsChanged`, the event and the webhook, always carries `channel`, also for the chat with everyone
  (slides `f3-contratos-decidir` and `f3-channel-decidir`).

Round 1 (the user, 2026-12-15, accepting every recommended option):

-   1. Phase 3 is two changes and two pull requests, this one first, because a single one exceeds 10 deltas.
-   2. `chatSendMessage` takes `replyTo: { messageId }`. The message received keeps `replyTo.participantIdentity`, which
       says who is answered when the original is not loaded.
-   3. A participant's `messageId` is `<participantIdentity>:<uuid>`, and the server and the browsers discard one that
       does not carry the identity of whoever sends it. It holds in rooms that do not save their chat and changes no index.
       Accepted cost: longer ids that are no longer a UUID.

Round 3 (the user, 2026-12-15, after the first spec review, accepting the recommended option):

-   12. A host that still passes `participantIdentity` to a command gets it ignored, not an error. A system message keeps
        a bare UUID: it has no sender, and no participant's id can look like it.

## Assumptions

- Messages stored by development builds of 3.11.0 keep their bare UUID and go on working. No release saved chat before
  3.11.0, so there is nothing to migrate.
- `openspec/changes/archive/2026-12-14-chat-mentions-in-text` (openvidu-meet pull request 329) merges before this
  change: the `chatSendMessage command` delta starts from its text.

## Why

The sender's browser generates `messageId` and the server accepts the same one from two senders, so a host needs the
author's identity too to name a message, and a modified client can give its message the id of another. With a second
chat in the room that ambiguity reaches further: a command or an event could point at a message of either chat. Fixing
it before 3.11.0 is released breaks nobody.

## What Changes

- A participant's `messageId` carries their identity, and a message whose id carries another one is neither stored nor
  shown.
- `chatReactToMessage` and `chatDeleteMessage` lose `participantIdentity`, and the `replyTo` of `chatSendMessage` too.
- `chatMessageReactionsChanged` (event and webhook) gains `channel`, required, with the value `all`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: what `messageId` guarantees, the three commands that take one, and the payload of
  `chatMessageReactionsChanged`.

## Impact

- Embedded API: `participantIdentity` goes from `chatReactToMessage`, `chatDeleteMessage` and the `replyTo` of
  `chatSendMessage`; the event `chatMessageReactionsChanged` gains `channel`. It breaks only development builds of
  3.11.0, which introduces all of them.
- Webhooks: `chatMessageReactionsChanged` gains `channel`. REST API: the schema of a message describes the new form of
  `messageId`; no operation changes.
- Meeting UI: nothing visible. Console UI and deployment configuration: no change.
- Persisted data: no field, index or migration changes.
- Testapp: the author's identity fields of the three commands go.
- openvidu.io: no feature page changes; the embedded API reference and the REST API reference are regenerated.
- PRO: no seam changes.
