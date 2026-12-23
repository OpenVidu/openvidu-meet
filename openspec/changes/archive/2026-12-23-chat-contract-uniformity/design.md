# Design

## Context

Most of the change is renames across the typings, the backend, the shared components, the webcomponent and the
testapp (about 100 files quote one of the old names). Two operations are new: the public history and the public
deletion. Motivation: proposal.md, Why.

## Decisions

### Renames go through the typings first, with no alias

`MeetChatMessage.sender`, `MeetChatFile.size`, `MeetChatMessageMention` `{ type: 'all' }`, the `system` value of
`deletedBy.type`, `EmbeddedCommandName.CHAT_ADD_REACTION` / `CHAT_REMOVE_REACTION` and the `chatMessageReactionsChanged`
payload (`MeetChatMessage`) are written in `meet-ce/typings` first; the compiler then lists every consumer. No
`@deprecated` alias and no entry in `EMBEDDED_COMMAND_ALIASES` (decision 13). The internal wire between browsers and the
saving connection follow the same names, since both ends ship in one release.

### Stored data keeps its version

The Mongoose schemas of chat messages and files rename `participant` to `sender` and `sizeBytes` to `size` without a
migration or a bumped `CHAT_MESSAGE_SCHEMA_VERSION` / `FILE_SCHEMA_VERSION` (decision 13): no released deployment stores
chat. A development database that stored chat before this change shows those messages without a sender; dropping the
`chatmessages` and `files` collections fixes it.

### History: a new public route over the existing repository

`chatListMessages` (public, `rooms/{roomId}/chat/messages`) reads `ChatMessageRepository` with the room, optional
`channel` and `meetingId`, newest first, with the cursor pagination the internal history already uses. Without `channel` the query names `channel: { $in: ['all', 'moderators'] }`, which the existing indexes (all with `channel` after `roomId` / `meetingId`) answer with a merge sort; no new index. It does not
apply `config.chat.history` nor the moderator check of the participants' history, and answers an empty page, and the deletion
404, unless the room's current config saves its chat (`chat.enabled`, `chat.persist` and not `e2ee.enabled`, the rule
`metadataSavesChat` already applies; `Saved messages are deleted only with their room`). The internal participants'
history, today also `chatListMessages`, is renamed `chatListMeetingMessages`, so each `operationId` names one operation.
Its route `meetings/{roomId}/chat/messages` stays.

### Deletion: the store's own deletion, then a signal

`chatDeleteMessage` (public) calls the same atomic update the saving connection uses (`markDeleted`, files marked
`deleting` and removed after), with `deletedBy` `{ type: 'system' }` and no sender check. When the update matched, it
sends `chatMessageDeleted` and, when a meeting of the room runs, a new `MeetSignalType` per chat (`chat.all.systemDelete`,
`chat.moderators.systemDelete`, beside the system message signals, so the check that browsers accept those only from
the server covers them) carrying the deleted message; browsers apply it as
they apply a deletion received from another browser. A message already deleted answers 200 without a webhook or signal; a missing one 404.

The filter of `markDeleted` needs the sender's identity, which the `messageId` already carries (`A message id names one
message of the room`): the part before the colon, or none for a system message's bare UUID, which the update matches by
`sender.type` `system` with `sender.participantIdentity` absent. The route first reads the message by that key: a missing one answers 404 before
its files are touched, an already deleted one answers 200 as it is, and only then does it run `markDeleted` on the
unique index `{ roomId, sender.participantIdentity, messageId }`. `deleteDate` is the server's time (`One date per message`).

### Files: routes only

The public download moves to `rooms/{roomId}/chat/files/{fileId}`; the internal upload, send, preview and per-message
routes move under `meetings/{roomId}/chat/files`. Storage keys (`files/<roomId>/<fileId>`), limits and locks do not
change. The preview download keeps no rate limit: it is registered before `internalMeetingRouter.use(apiLimiter)`, or
the limiter moves to each route.

### `@all`

The chat input, the parser of `Mentions written in the text` and the reserved name (`INTERNAL_CONFIG.RESERVED_NAME`,
which the user and member schemas read, and the frontend's `reserved-word.validator.ts`) use `all` where they used
`meeting`; the user schema stops checking it, since a `userId` of `all` is already too short. The mention list's localized label is reviewed with the translations.

## Several replicas

The history is a read of MongoDB. The deletion is one conditional update in MongoDB, so two replicas deleting the same
message at once send one webhook and one signal; the signal goes through LiveKit, so it reaches every participant
whichever replica holds their saving connection. A participant's browser that deletes the same message meanwhile finds
it deleted and is confirmed without a webhook, as today.

## Risks / Trade-offs

- [A browser that loaded before the deploy calls `chatReactToMessage` or reads `participant`] → 3.11.0 is unreleased;
  no running host depends on them.
- [Missed old name in a template or a test fixture] → the typings drop every old name, so the compiler and the embedded
  API contract test catch the TypeScript ones; a grep for `@meeting`, `sizeBytes`, `participant.type` and
  `chatReactToMessage` closes the task groups.
