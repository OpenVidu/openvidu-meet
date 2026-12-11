# Proposal

## Decisions

First change of the chain that finishes chat phase 2 after `add-chat-message-reactions` (archived 2026-12-11). The
chain is implemented in this order, each change archived before the next one starts: this change,
`add-chat-message-edit`, `add-chat-message-delete`, `add-chat-message-replies` and `add-chat-mentions`. This change
depends on none of them and every later one is written against the field names it sets.

The product record of phase 2 is the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose questions D2.1 to D2.36 the user answered before
2026-12-11.

- The public chat contract names a participant as the rest of Meet does: `participantIdentity`: deck slide
  `f2-datos-4` (the user, before 2026-12-11). Every public field of the chat that names a participant is
  `participantIdentity` and `participantName` (the user, 2026-12-11).
- `MeetChatMessageParticipant.identity` becomes `participantIdentity` and `name` becomes `participantName`;
  `MeetChatMessageReactionParticipant` the same. `type` and `formerMember` keep their names (the user, 2026-12-11).
- No deprecated alias and no MongoDB migration: the chat contract belongs to the unreleased 3.11.0, the chat was never
  released and nobody deployed it (the user, 2026-12-11). This is the one exception to the rule that a rename keeps the
  old name as a deprecated alias, which protects released contracts only.
- Internal wire fields may keep their names, such as `MeetChatReactionChange.sender` (the user, 2026-12-11).

No decision is open.

## Assumptions

- The stored chat message document takes the new names too (`participant.participantIdentity`,
  `participant.participantName`, and the document-only `reactionEntries` items `{ reaction, participantIdentity,
participantName? }`), so that the repository maps a document to the public shape without renaming fields. The
  unique index moves to `participant.participantIdentity`; the startup index synchronization drops the old one.
- Development and test databases that stored chat messages with the earlier code are dropped rather than migrated; a
  message stored with the old names would read without a sender identity.
- The frontend's internal chat model (`ChatMessage.identity`, `ChatSender`) keeps its names; only what maps from or to
  the public types changes.
- `CHAT_MESSAGE_SCHEMA_VERSION` stays at 2: no document is rewritten.

## Why

The chat is the only public contract of Meet that names a participant `identity` and `name`: the webhooks, the
embedded events and the commands say `participantIdentity` everywhere else (`participantJoined`, `participantKick`,
`waitingParticipantGet`). The next changes of phase 2 add more fields naming participants (`deletedBy`, `replyTo`,
`mentions`), and an integrator should not learn two spellings. 3.11.0 is unreleased, so the rename costs nothing to
anyone and is done before more fields copy the old spelling.

## What Changes

- **BREAKING (unreleased contract only)**: `MeetChatMessage.participant.identity` and `.name` become
  `participantIdentity` and `participantName`, in the typings, the public and internal OpenAPI schemas and their
  examples, the `chatSendMessage` response, the `chatMessageReceived` webhook and event, and the chat history.
- **BREAKING (unreleased contract only)**: `MeetChatMessageReactionParticipant.identity` and `.name` become
  `participantIdentity` and `participantName`, in `reactions` of every message and in the
  `chatMessageReactionsChanged` webhook and event.
- The backend stores, indexes and reads the new names; the frontend, the webcomponent, the testapp and the tests use
  them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: the requirements of the chat webhooks and embedded events name the sender and the reacting
  participants with `participantIdentity` and `participantName`.

## Impact

- **REST API**: `chatSendMessage` response (`MeetChatMessage`) and the internal `chatListMessages` items rename two
  fields of `participant` and of each `reactions[].participants[]` entry. Breaking for 3.11.0 development builds only;
  no released contract changes.
- **Webhooks**: `chatMessageReceived` and `chatMessageReactionsChanged` payloads, the same rename.
- **Embedded API**: `chatMessageReceived` and `chatMessageReactionsChanged` payloads, the same rename. No command
  changes.
- **Meeting UI, console UI, deployment configuration**: none.
- **Persisted data**: chat message documents use the new names; no migration (decided by the user).
- **Internal contracts**: the saving connection is unchanged.
- **PRO**: no seam changes; PRO code that reads `MeetChatMessage.participant.identity` (none known) would follow.
- **openvidu.io** (`next`): the regenerated embedded API events reference (`shared/meet/webcomponent/events.md` shows
  the payloads) and the REST API reference (`docs/meet/embedded/reference/api.html`). No hand-written page names the
  fields (`docs/meet/features/meetings/configuration.md` and `docs/meet/embedded/reference/webhooks.md` checked).
