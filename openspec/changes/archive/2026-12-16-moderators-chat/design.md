# Design

## Context

- `RoomMemberService.buildDataTopics` gives each participant their topics from their permissions, the room's chat switch
  and their captions state, and every path that writes the media grant writes them with it (`data-topic-permissions`).
- `ChatSaveRealtimeHandler.check` runs when a saving connection opens, on every `recheck` and every 5 minutes. A
  demotion revokes the token the connection was opened with, so its recheck closes it; a promotion revokes nothing and
  asks for no recheck, so an open connection does not learn of it.
- `ChatMessageStoreService` and `ChatSystemMessageService` write `channel: 'all'`; `ChatHistoryService` and
  `ChatMessageRepository` do not read it.
- `ChatService` (frontend, 1886 lines) holds one list of messages with its reactions, edits, deletions, history pages,
  unconfirmed messages, unread count and notices. `ChatPanelComponent` draws it.

## Goals / Non-Goals

**Goals:** one rule, "who reads and writes a channel", written once on each side; everything else of the chat runs per
channel without a second implementation.

**Non-Goals:** the direct chats of phase 5 (`toIdentity`, `conversationId`); encrypting the chat in Meet, which is
LiveKit's.

## Decisions

### D1. Typings

`MeetChatChannel` is `'all' | 'moderators'`, the type of `MeetChatMessage.channel`, of the `channel` of
`chatMessageReactionsChanged`, of the optional one of `chatSendMessage` and of the internal saving requests
(`chat.save`, `chat.react`, `chat.edit`, `chat.delete`). `MeetDataTopicPrefix` gains `CHAT_MODERATORS =
'chat.moderators.'`, and the system message to moderators is the signal `chat.moderators.system`. One pure function
(`@internal`) answers for both sides whether a role and permissions read or write a channel, so the server and the
browsers cannot disagree.

### D2. Topics

`buildDataTopics` also takes the participant's role, from their badge. With the chat enabled, a moderator with
`chatRead` subscribes to `chat.moderators.*` and one who also holds `chatWrite` publishes on it, always in the same
order. The join token and the live pushes already have the badge at hand, so a promotion and a demotion change the
topics in the same update as the permissions. `ChatSystemMessageService` sends to the topic of the channel.

### D3. Who may save in the channel

Each saving request names its `channel`, `all` when absent.

- Each request for `moderators` reads the participant's current LiveKit metadata and asks the function of D1 whether
  they write there, as `holdsChatAdmin` already does for a deletion. A promotion and a demotion count at once on any
  replica.
- A request of a participant LiveKit lists without the right is confirmed without being stored, as a refused text is. If
  LiveKit cannot be read, or does not list the participant, it stays unconfirmed: the client sends it again once they are
  back, and the connection of one who left is closed by its recheck.
- A change looks its message up by `channel` too, so a request that names the wrong one finds nothing and answers
  `chat.missing`. A participant cannot reach a moderators' message through `all`.

The cost is one read of LiveKit per request of the moderators chat, which the saving limit of each participant bounds.
Rejected: keeping the right in the connection's context. A demoted moderator's message would be stored until the notice
reaches the replica that holds the connection, up to 5 minutes if it is lost.

### D4. History and indexes (proposal decision 8)

`chatListMessages` takes `channel` (`all` by default, `422` for another value) and answers `403` for `moderators` unless
the token carries the moderator role. A demotion revokes the earlier tokens and a promoted participant's client renews
its own before it asks. `findByMeeting` and `findByRoom` filter by `channel`.

The history indexes become `{ roomId, meetingId, channel, storedDate, _id }` and `{ roomId, channel, storedDate, _id }`.
`channel` in the Mongoose schema accepts both values. Every stored message already carries `channel: 'all'`, so the
migration v3 to v4 only moves the version, as the repository asks of a schema change; `syncIndexes`, which each replica
runs at startup under the migration lock, drops the two old indexes and creates the new ones. `MIGRATION_REV` is
refreshed.

### D5. One chat per channel in the browser

The state `ChatService` keeps for the chat moves to a plain class, `ChatChannelState`, with one instance per channel:
messages, reactions, edits, deletions, history pages, unread count, unread mentions and draft. `ChatService` keeps what
they share: the topics, the one notice on screen, which channel is on screen (`activeChannel`: one of the two, or none
on the list) and the saving connection with its unconfirmed messages, parked changes and probe, each with its `channel`,
because the server takes one frame of a connection at a time. A moderators' message that stays unconfirmed while LiveKit
cannot be read therefore also holds back the saving of what the same participant wrote later to everyone; both are
delivered live meanwhile and saved once LiveKit answers. Readers of a channel are the remote participants the
function of D1 says, so sending, forwarding unconfirmed messages and the `@` list follow it.

What a participant sends on a topic of the moderators chat is dropped before anything else unless the function says they
write there, from the metadata the server wrote. It runs in every room and decides only in an encrypted one.

When the local participant stops reading the channel, its state is thrown away, with its notices and its items of the
saving connection; when they start, it is created and loads its history. The media server grants the topic before the
client has its new token, so what arrives meanwhile is held and shown when the chat appears, as `ChatService.held` does
today. The different-key notice goes to the moderators' state when the participant it is about is a moderator, also if
they are promoted later.

### D6. Panel

`ChatPanelComponent` becomes the shell that chooses between `ChatListComponent` (new) and the current conversation,
which moves to `ChatConversationComponent` and takes its channel as an input. The shell owns the header and its arrow,
the phone's included. The chat button reads the sum of the unread counts. A participant with one chat never sees the
list.

The role notice, and the one that says the permissions were updated, get a second line when the change gives or takes
the moderators chat; its texts are in the 10 languages.

## Several replicas

The right to write in the channel is read from LiveKit, which every replica shares, on each request and is kept nowhere,
so a promotion or a demotion another replica handled counts at once. The topics are written under the participant's
metadata lock. The indexes change under the migration lock before the replica that runs it serves; repeating it in the
next one changes nothing.

## Risks / Trade-offs

- [A moderator's browser may receive a message before the metadata that promotes its sender, and drop it] → the sender
  can write only after their own client learns of the promotion and renews its token, later than the update the media
  server sends to everyone. In a room that saves its chat the message is in the history anyway.
- [Moving the state out of `ChatService` touches code every chat test goes through] → it is the first frontend group,
  with no change of behavior and the current specs and end-to-end tests passing, before the second channel exists.
- [An integrator that republishes `chatMessageReceived` to everyone would leak the moderators chat] → the changelog and
  the webhooks page say it (proposal, Impact).
- [A media server without pull request 42 filters nothing] → same dependency as `data-topic-permissions`; this change
  merges after it.

## Migration Plan

The v3 to v4 migration of D4, forward only. Rebuilding the two indexes takes longer the more saved chat a deployment
has, which is none before 3.11.0.
