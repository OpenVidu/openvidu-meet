# Proposal

## Decisions

First of three changes that close the developer experience questions of chat phase 2. The other two are
`chat-sender-date` (one date per message) and `chat-mentions-in-text` (mentions written in the text, `meeting`
reserved). `chat-mentions-in-text` modifies `chatSendMessage` again, so this change is archived before it.

The product record is the definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4).
Each decision cites its slide, all of them answered by the user in the deck on 2026-12-14. The rest are the user's
answers of 2026-12-14 in this session, round 1, where the user accepted every recommended option.

From the deck (the user, 2026-12-14):

- Every method of the `<openvidu-meet>` element that runs a command returns a promise that always resolves, never
  rejects: `{ success: true, data? }` or `{ success: false, error: { code, message } }`. Code that ignores the return
  value keeps working. Commands sent to the iframe keep getting no reply: slide `f2-dx-resultado` (13 of 20).
- In the iframe, `chatSendMessage` takes the message as its `payload`, flat, like every other command and like the
  element's method: `{ command: 'chatSendMessage', payload: { text, replyTo? } }`. The `message` wrapper is removed
  without a deprecated alias, because no release has shipped it: slide `f2-dx-iframe` (14 of 20).
- `replyTo` of `chatSendMessage`, and `chatReactToMessage` and `chatDeleteMessage`, take an optional
  `participantIdentity` of the message's sender, which makes a `messageId` never ambiguous. `replyTo` has the same shape
  in the command and in the message, so a host passes on what it received: slide `f2-dx-cita` (15 of 20).
- The chat history and deletion are not opened through the REST API: an integrator reads the chat through the webhooks
  of rooms that save it, and deletes through `chatDeleteMessage` in the browser of a participant holding `chatAdmin`.
  `POST /api/v1/meetings/{roomId}/chat/messages` stays as it is, and the history operation stays internal: slide
  `f2-dx-backend` (17 of 20). This change writes no delta for it: the specs already say so.

Round 1 (the user, 2026-12-14):

- 1a. The developer experience decisions are three changes, each its own pull request: this one, `chat-sender-date`
  and `chat-mentions-in-text`.
- 2a. A failed result carries one of five codes: `permission_denied`, `not_available` (the meeting phase or a feature
  that is off), `invalid_parameters`, `not_found` and `failed` (the server or the action failed). The list can grow.
- 3a. Only `chatSendMessage` resolves with `data`: the message it sent, in the shape of the `chatMessageReceived`
  payload. Every other command resolves `{ success: true }`.
- 4a. The promise resolves when the action is done in the browser: the message is published, or the server answered.
  It does not wait for a message to be stored.
- 5a. The console warning of a rejected command stays, next to the result. The deprecated aliases (`endMeeting`,
  `leaveRoom`, `kickParticipant`) resolve exactly as their command does.

Round 2 (the user, 2026-12-14, accepting every recommended option, after the first spec review):

- 2.1a. `@openvidu-meet/typings` exports the result type `EmbeddedCommandResult<T>` and the codes as the string enum
  `EmbeddedCommandErrorCode`, as `EmbeddedCommandName` is exported.
- 2.3a. A command with nothing to act on (`recordingStop` without a recording in progress, `broadcastStopAll` with
  none running or starting) fails with `not_found`; a parameter outside its type (`participantSendReaction` with a
  value that is not a reaction, `broadcastStop` without `broadcastId`) with `invalid_parameters`.

## Assumptions

- A server answer maps to a code by its status: `403` to `permission_denied` (except a feature the room has off, `not_available` as decision 2a says), `404` to `not_found`, `400` and `422` to
  `invalid_parameters`, any other status, a network error or an exception while running to `failed`.
- A chat command in a room whose chat is disabled fails with `not_available`; without `chatRead` or `chatWrite`, with
  `permission_denied`, and so does editing another participant's message or deleting it without `chatAdmin`. A
  `messageId` the chat does not show, one two shown messages share without a `participantIdentity`, or a
  `participantIdentity` that does not match it fail with `not_found`; a system or a deleted message as the target, a
  blank or oversized text, malformed or oversized `mentions` and a value that is not a reaction fail with
  `invalid_parameters`.
- A command that changes nothing (the same reaction twice, deleting a deleted message, editing to the same text)
  resolves `{ success: true }`.
- `error.message` is the English text of the console warning or error the command logs; it is meant for a developer
  and carries no compatibility promise.
- A method called before the element's bundle has loaded or before Meet has started resolves with `not_available`.

## Why

A host calling a command today learns nothing back: the methods return nothing, so a rejected command is visible
only in the console, and a host that sent a message cannot tell its `messageId` without waiting for the event. Two
chat contracts are also unlike the rest: the iframe's `chatSendMessage` is the only command whose payload wraps the
message, and a reply, a reaction or a deletion names its message only by `messageId`, which two senders can share.
None of the chat commands is released yet (3.11.0), so this is the moment to fix their shape.

## What Changes

- Every command method of the element returns `Promise<EmbeddedCommandResult>`, which always resolves: success, with
  the sent message for `chatSendMessage`, or failure with one of five codes and a message. The iframe is unchanged.
- The iframe's `chatSendMessage` payload is the message itself: `{ text, replyTo?, mentions? }`. **BREAKING** only
  against the unreleased 3.11.0 development builds; no release has the `message` wrapper.
- `replyTo.participantIdentity`, and a `participantIdentity` in `chatReactToMessage` and `chatDeleteMessage`, optional,
  name the sender of the message the command targets.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `embedded-api`: "Commands report no result" becomes "Commands return their result".
- `meeting-chat`: `chatSendMessage`, `chatReactToMessage`, `chatEditMessage` and `chatDeleteMessage` resolve with
  their result; `chatSendMessage` takes a flat iframe payload; the optional sender identity of the targeted message.

## Impact

- **Embedded API**: additive for the methods, which returned `void` and now return a promise a host may ignore (a host
  linting floating promises sees a new warning). The iframe payload of `chatSendMessage` changes before its first
  release, with no alias. New optional fields `participantIdentity` in `chatReactToMessage`, `chatDeleteMessage` and
  `chatSendMessage`'s `replyTo`. The embedded API contract test and the commands reference change.
- **REST API, webhooks**: none.
- **Meeting UI, console UI, deployment configuration, permissions**: none.
- **Testapp**: its controls show the result of each command, and its `chatSendMessage` iframe call sends the flat
  payload.
- **PRO**: no new seam; PRO adds no embedded commands.
- **openvidu.io** (`next`): the regenerated commands reference (`shared/meet/webcomponent/commands.md`) and the embedded
  chat section of `docs/meet/features/meetings/configuration.md` (the result, the flat iframe payload, the optional
  sender identity).
