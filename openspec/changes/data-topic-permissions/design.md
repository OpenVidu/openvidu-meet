# Design

## Context

- The media grant is built in one place, `RoomMemberService.buildPublishGrant` (`room-member.service.ts`), reached from
  the join token (`mintJoinToken`), the token renewal (`refreshRoomMemberToken`) and the two live pushes
  (`updateParticipantRole` and `applyPermissionsToLiveParticipant`, both under the participant's metadata lock).
  `canPublishData` is `chatEnabled && chatRead && chatWrite` today.
- The fork reads the attribute `openvidu.data.permissions` from the participant's claims, set by the token or by an
  admin `UpdateParticipant`; its semantics are in the proposal and in PR #42's `README-openvidu.md`. It caches each
  distinct value it parses, at most 256 per node.
- Participant attributes are already written by the server for the raised hand (`MeetParticipantAttribute`, through
  `LiveKitService.updateParticipant`, which leaves the attributes it does not name as they are).
- The participants using captions are a Redis set per room (`AiAssistantService`, `RedisKeyName.AI_ASSISTANT_PARTICIPANTS`),
  written by `aiCreateAssistant` and `aiCancelAssistant` and emptied by leave and meeting end.
- The system message and the waiting status notices compute their recipients with `listRoomParticipants` and send
  with `destinationIdentities`; the waiting list notice goes to everyone.

## Goals / Non-Goals

**Goals:** one function decides, from a participant's effective permissions, the room's chat switch and their
captions state, both their data topics and `canPublishData`; every path that writes the grant writes the attribute
with it, under the same lock.

**Non-Goals:** the client's own addressing of chat (`readers()`, `destinationIdentities`, `forwardUnconfirmedTo`),
the receive-side authority checks and the discarding of signals not sent by the server stay as they are. No PRO topic
is added.

## Decisions

### D1. Topic names live in the typings, the patterns in the backend

`frontend-signal.ts` keeps `MeetSignalType` (now `@internal`) with the values of proposal decision 4a, the system
message being `chat.all.system`, and gains `MeetDataTopicPrefix` (`@internal`): `CHAT = 'chat.all.'`,
`SIGNALS = 'meet.all.'`, `WAITING_ADMINS = 'meet.waitingAdmins.'`. `DataTopic` stays in the frontend (only clients
publish chat) with the values `chat.all.message`, `chat.all.reaction`, `chat.all.edit`, `chat.all.delete`;
`RECORDING_STARTED` is removed. A unit test on each side asserts that every topic starts with the prefix of its
audience, so a new topic cannot fall outside every pattern. The attribute name is a backend constant: only the server
writes it and no client reads it.

Alternative: move `DataTopic` into the typings. Rejected: the backend never sends a participant's chat topic, and
the request keeps `DataTopic` where it is.

### D2. One `protected` method builds the topics and the grant

`RoomMemberService.buildDataTopics(permissions, chatEnabled, captionsOn)` (decision 8a) returns
`{ publish, subscribe }`, always in the same order so that equal inputs give the same string (one fork cache entry per
role and captions state):

| Pattern                | `subscribe` when          | `publish` when                                       |
| ---------------------- | ------------------------- | ---------------------------------------------------- |
| `meet.all.*`           | always (decision 5a)      | never                                                |
| `meet.waitingAdmins.*` | `waitingParticipantAdmin` | never                                                |
| `chat.all.*`           | `chatEnabled && chatRead` | `chatEnabled && chatRead && chatWrite` (decision 6a) |
| `lk.transcription`     | `captionsOn`              | never                                                |

`buildPublishGrant` takes the topics and sets `canPublishData: publish.length > 0`. `getLiveKitPermissions` and
`buildLiveParticipantPermission` return the grant and the attribute value together, so no caller can write one
without the other: `generateRoomMemberToken` passes the attribute in the token's `attributes`, and the two live pushes
pass it in the same `updateParticipant` call as `metadata` and `permission`. A token Meet issues is built with `captionsOn = false`
(proposal decision 3.1a): a session starts with captions off. A full reconnection rejoins with the token LiveKit
refreshed itself, which carries the live attribute, `lk.transcription` included; the meeting's re-ask (D3) makes the
server count the new session, and a failed re-ask cancels, which recomputes the attribute without it.

### D3. Captions state is read where the attribute is written

For a live push, `captionsOn` is whether the participant is in the room's captions set. The set's key and reads move from
`AiAssistantService` to a small `AiAssistantStateService` (Redis only), which both `AiAssistantService` and
`RoomMemberService` inject, so that `RoomMemberService` can read it without depending on `AiAssistantService`.

`aiCreateAssistant`, after adding the caller to the set, and `aiCancelAssistant`, always (also when the caller was not
counted, so a retry repairs an earlier failure), call `RoomMemberService.applyDataTopicsToLiveParticipant(roomId,
identity)`. It takes the participant's metadata lock, reads their effective permissions from their LiveKit metadata,
the room's `config.chat.enabled` and the set, and pushes the attribute alone. The push runs after the assistant lock is
released, and the request answers after it, so the transcription flows from the `201` on and stops at the `200`. A
caller not in the meeting gets no push and the request answers as today (`201`, or `200` on cancel). Any other push
failure on create (the participant's metadata lock busy: `409`; the media server: `500`) is undone through
`deactivateParticipant`, which also stops an assistant left without users, and that error is answered; the client shows
captions off. On cancel the error is answered after the set was updated, and a retry repeats the push.

After a full reconnection (`RoomEvent.Reconnected` after a rejoin) `MeetingCaptionsService` calls `aiCreateAssistant`
again while captions are on: the server saw the old session leave and dropped it from the set. The captions set counts
the caller's LiveKit session (`sid`), read from the participant the push already looks up; a caller not in the meeting
is counted by identity, as today. `participant_left` removes only the session that left, so the late leave of an old
session never touches the new one: after a reconnection the new session is counted again by the re-ask, and after a
reload it is not counted at all.

Each writer reads the set inside the participant's metadata lock and writes the set before taking it, so a captions
toggle and a permission change, on one replica or two, end with an attribute that reflects both.

Alternative: keep the captions flag in the participant's metadata. Rejected: it is persisted state of the meeting
that duplicates the set and needs its own cleanup.

### D4. The server sends to a topic, not to a list

`sendChatSystemMessageSignal(message)` and `sendWaitingParticipantStatusChangedSignal(payload)` lose their identities
argument; `ChatSystemMessageService.deliver` and `WaitingParticipantService.tellAdmitters` stop listing the
participants (the room-exists check of `tellAdmitters` stays, as `onlyIfRoomExists`). Delivery errors keep being
logged as they are today, so `deliver` no longer throws: `ChatSystemMessageService.send` drops its delivery `try/catch`
and the TSDoc line about failing to list the readers. Participants without a Meet token (the captions assistant,
recorders) now receive these two signals too, as they receive every topic; none of them shows them to a person. The signals addressed to some participants (permission refresh, media muted, the recording
and broadcast state to a participant who just joined) keep their `destinationIdentities`: their topics are in every
participant's `subscribe`.

### D5. No spike

Meet adds no mechanism of its own: it writes one more server-side participant attribute, as it already does for the
raised hand, through the same token and `updateParticipant` calls. The filtering is the fork's, proven by the unit
tests of PR #42 (publish and receive by pattern, streams following their header, a revoked topic stopping its stream,
only the server setting the attribute), and end to end by Meet's Playwright suites once CI's image contains it
(proposal decision 3a).

## Several replicas

Nothing is kept in process memory. The attribute is recomputed from the participant's LiveKit metadata, the room in
MongoDB and the captions set in Redis, under the existing Redis lock of the participant's metadata, so writes from
different replicas apply one after the other (D3). Sending to a topic removes a read of the participant list, which
could miss a participant that joined through another replica meanwhile.

## Risks / Trade-offs

- [A media server without PR #42 ignores the attribute and, with no recipient list, delivers the system message and
  the waiting status notices to everyone] → the pull request merges only after PR #42 is in `openvidu/main`
  (decision 3a); the end-to-end tests of the deltas fail against an image without it; the `deployment` delta and an
  `Upgrade notes` line state it for operators.
- [Every client re-renders a participant whose attribute changes] → it changes only with a captions toggle or a
  permission change, both rare.
- [The data topics of a participant are visible to the others] → accepted (decision 7a).
- [A chat writer can publish `chat.all.system`] → clients act on it only from the server (decision 6a).
- [The speech agent might also send transcriptions without a topic, which the fork does not restrict] → checked
  while writing the captions end-to-end tests (task 4.4); the client reads only the `lk.transcription` text streams.
- [Open changes `chat-dx-contract`, `chat-sender-date` and `captions-grouped-lines` edit other requirements of the same
  specs] → the deltas here touch other requirements; the archive order only matters for textual conflicts.

## Migration Plan

None: nothing is persisted, and every participant gets the attribute at their next join or permission change. Meet
and the media server are released together.
