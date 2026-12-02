# Design

## Context

`chat-history` stores every message of a meeting that saves its chat (collection `MeetChatMessage`, with `roomId`,
`meetingId`, `meetingStartDate`, `sendDate` and the sender's `identity`, `name` and `type`) and serves the current
meeting's through the internal `chatListMessages`, which reads the meeting's config from the LiveKit room metadata
(`MeetRoomHelper.metadataSavesChat`) and pages with `findByMeeting`, newest first. The frontend reads the same metadata
(`room-metadata.utils.ts`) to decide whether a meeting saves, loads the history in pages of 20 and forwards a sender's
unconfirmed messages to newcomers. A room's config cannot change during a meeting (`roomUpdateConfig` answers `409`),
so the metadata a meeting started with is its config for its whole life. Participant identities are the `memberId` (the
`userId` for a user member) or `userId` for members and users, stable across meetings, and a random one for anonymous
participants.

## Decisions

### The setting

`MeetChatConfig.history` in the typings, an enum `MeetChatHistory` (`none`, `current_meeting`, `all_meetings`) with
TSDoc (`MeetChatConfigOptions` in `room-request.ts` takes it optionally); the zod chat schema accepts it optionally, the
room creation fills `current_meeting` when the `chat` object omits it, as it does for `persist`, and the default `config`
of `roomCreate` and the wizard's new room carry it. The Mongoose chat sub-schema of `room.schema.ts` gains `history`
(String, enum, required): strict mode would drop it otherwise. It is documented in `meet-ce/backend/openapi/rooms/schemas/meet-room-config.yaml`,
which the webhook payloads already reference. `ROOM_SCHEMA_VERSION` goes to 12 with its own migration step (v11 to
v12) setting `chat.history: current_meeting` and a refreshed `MIGRATION_REV`; a step of its own, not folded into the v11
step of `chat-history`, so a database already at 11 (any test or manual stack of this branch) gets it too; folding it into the v11 step would
save a version but leave those databases without the field. The value is
kept as is while saving or chat is off and is not touched by the end-to-end encryption rules: it only matters while
saving is on.

### Serving the history

`ChatHistoryService.listMessages` reads `history` from the same metadata it already reads (a `MeetRoomHelper` accessor
next to `metadataSavesChat`):

- `none`: an empty page, as for a meeting that does not save; the client never asks, and a modified one gets nothing.
- `current_meeting`: `findByMeeting`, as today.
- `all_meetings`: a new `findByRoom(roomId, page)`, the same query without `meetingId`, newest first by `sendDate` then
  `_id`, which needs a new index `{ roomId: 1, sendDate: 1, _id: 1 }` (the existing one starts with `meetingId` after
  `roomId`, so it cannot serve a sort over the whole room). The page token keeps the cursor across meetings, so paging
  goes on into earlier meetings without the client knowing where one ends.

Each served message keeps the stored shape and gains, only in the internal response, `participant.formerMember: true`
when its sender no longer has access to the room. For each page the service collects the identities of its `user` and
`identified_guest` senders and resolves them in two queries, the room's members among them (`memberId` in the set) and
the users among them (`userId` in the set), plus the room (`owner`, `access.user.enabled`) read once per request. A
sender whose identity is a member's `memberId` is never a former member (a logged-in user on a guest's personal link
sends as `user` with the guest's `memberId` as identity). Otherwise a former member is:

- an `identified_guest`;
- a `user` for whom no account has their identity as `userId`;
- a `user` whose account is neither the room's `owner` nor an administrator, while the room's user access is off.

Anonymous and `system` senders are never former members. Nothing is written back: a member added again loses the label.
At most 20 senders per page: two indexed queries per page and one room read per request.

### The meeting panel

`room-metadata.utils.ts` gains the history value of the meeting. The chat service:

- `none`: behaves as in a meeting that does not save: no history read on joining, reloading, reconnecting or a
  `chatRead` grant, and no unconfirmed message forwarded to newcomers. It still sends each message to the saver and
  resends it until confirmed, so it is stored. There is no connection gap, so messages after a reconnection notify as
  usual, and the panel shows no "removed at the end of the meeting" text: `savesChat` stays true for that text and for
  sending to the saver, and a separate "shows history" value gates the reads and the forwarding.
- `current_meeting`: as today.
- `all_meetings`: loads pages until the server says there are no more; a participant's own messages from earlier
  meetings are recognized by identity, as in the current meeting; an anonymous participant's earlier identity is
  another, so those show as someone else's, labelled "Anonymous".

A live or sent message belongs to the current meeting: the room's sid, started at the metadata's `startDate`. The chat
panel inserts a centered chip before the first message of each meeting it shows (by `meetingId`), with
`meetingStartDate` formatted as "Today", "Yesterday" or the date in the interface language (the year only when it is not
the current one), adding the start time when two shown meetings started the same day. The current meeting's chip shows
only when an earlier meeting's messages are above it. A message with `participant.formerMember` shows the "Former
member" chip after the name, like "Anonymous"; live messages never carry it, since their sender is in the meeting.

### The wizard

The Meeting step nests a radio group "People who join the meeting see" one more level under "Save the room's chat",
bound to `config.chat.history`, disabled while saving or chat is off or encryption is on, keeping its value; the wizard
state service carries it like `persist`.

### Several replicas

Nothing is coordinated: the setting is room config, the history read is a query any replica serves the same, and the
former-member check reads members and users at serving time.

## Risks / Trade-offs

- [A room with years of saved chat and `all_meetings` is paged 20 at a time] → each page is one indexed query; the
  client only loads more as the participant scrolls up.
- [The former-member check costs two queries per page and a room read] → indexed lookups on at most 20 identities.
- [With `none`, what is sent during a participant's connection loss is lost for them] → as on `main` today: decided by
  the user.
- [A member removed and added again loses the label on their old messages] → accepted: the label says whether they have
  access now, which is what the user decided.
- [An anonymous participant's own messages of earlier meetings show as someone else's] → their identity changes on each
  join; recognizing them would need a stable anonymous identity, which Meet does not have.
- [The new index is built when a replica starts on an existing collection] → the collection is new in this release, so
  it is small when the index is first built.
