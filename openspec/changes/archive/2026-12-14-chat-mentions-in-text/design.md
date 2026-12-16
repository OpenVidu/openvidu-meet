# Design

## Context

- `chatSendMessage` and `chatEditMessage` take `mentions` from the host, check them with `isChatMentionList` and pass
  them to `ChatService.sendMessage` and `ChatService.edit` (`embedded-command.service.ts:259-264`, `:330-335`). The
  chat input builds the same list from the names it inserted, and `ChatService` delivers it in the
  `meet.mentions` stream attribute and on the saving connection; the server and the readers never parse the text.
- A participant's identity is one of a lowercase hex suffix after a name prefix of `[a-z0-9_]`, `guest-` and a
  `secureUid`, or a `userId` of `^[a-z0-9_]+$` (`room-member.service.ts`), so `[a-z0-9_-]` covers every identity.
- Names are reserved per meeting in Redis by `ParticipantNameService.reserveUniqueName`
  (`participant-name.service.ts:78-100`), suffixing a taken name; `userId` is validated by `UserOptionsSchema`
  (`user.schema.ts:8-12`) and a member's `name` by `RoomMemberOptionsSchema` (`room-member.schema.ts:139-145`); the
  console forms check the `userId` pattern on the client (`create-user.component.ts:56`, `member-form.component.ts:83`).

Nothing is new: the translation happens in the browser before the existing send and edit paths. No spike was needed.

## Approach

- **Typings**: `mentions` leaves both payloads; the TSDoc of both commands states the `@participantIdentity` rule.
- **Frontend**: one pure function `writeMentions(text, readers)` returns `{ text, mentions }`: it scans `@` followed by
  the longest `[a-z0-9_-]+` run, replaces the run when it is `meeting` (kept as written, `{ type: 'meeting' }`) or the
  identity of a participant in `readers` (the remote participants holding `chatRead`, as the `@` list computes them in
  `chat-panel.component.ts:290-296`), and leaves any other `@` as it is. `chatSendMessage` calls it, then checks the 500-character and
  50-mention limits on its result, then sends through `ChatService.sendMessage` as the chat input does.
  `chatEditMessage` keeps the message's earlier mentions whose `@` + `participantName` the new text holds and adds those
  `writeMentions` returns, then edits through `ChatService.edit`.
- **Backend**: `reserveUniqueName` treats `meeting`, in any case, as a taken base when the room is not encrypted (the name it receives is plain), so it suffixes it with the same Lua
  script; `UserOptionsSchema` and `RoomMemberOptionsSchema` refuse `meeting` (case-insensitive for the name) with a
  `422` message naming the field.
- **Console**: the same check in the two forms' validators, with its error text in every locale of the users and room
  members bundles.

Several Meet replicas: the reservation already runs in one Redis script for every replica; adding a reserved base does
not change that. Translation happens in one browser.
