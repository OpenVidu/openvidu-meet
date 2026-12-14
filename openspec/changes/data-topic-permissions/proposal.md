# Proposal

## Decisions

The base that chat phase 3 (moderators' chat) needs, specified apart from it. Phase 3 of the definition deck
"Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4) already decided that each channel travels on
topics of its own (slide `f3-entrega-decidir`, 2 of 4 of its architecture) and that the OpenVidu fork of LiveKit
enforces who publishes and who receives each one (slide `f3-servidor-decidir`, 3 of 4), with the topic names and the
attribute format marked provisional there. This change settles both for every data Meet sends, not only the chat.

From the request (the session that started this change on behalf of the user, 2026-12-14):

- One attribute per participant, `openvidu.data.permissions`, as the fork of
  https://github.com/OpenVidu/openvidu-livekit/pull/42 reads it: `{"publish":[patterns],"subscribe":[patterns]}`,
  computed where the media grant is computed, set in the join token and in every live update that already pushes
  the participant's metadata and grant. A feature's topics appear only when the room enables it.
- Topics are named after who receives them, so each permission is one prefix and no two prefixes overlap: the chat
  on `chat.all.*`, system message included; one prefix for the holders of `waitingParticipantAdmin`; one common
  prefix for the signals to everyone, which always holds the permission refresh signal.
- The server sends to a topic instead of computing recipients: the system message and the waiting signals stop
  listing the participants who may receive them.
- The transcription topic `lk.transcription` is in a participant's `subscribe` only while their captions are on,
  added and removed by the requests that turn them on and off.
- `canPublishData` is `true` exactly when `publish` is not empty.
- The unused chat topic `recordingStarted` is removed.
- The attribute has the same value for every participant of the same permissions and room (and captions state).
  Topics never carry an identity: the direct chats of phase 5 will use `destinationIdentities` on a common
  `chat.direct.*`.
- Unchanged: the readers a client addresses chat to (`destinationIdentities`), because the fork cannot read the topic
  of an end-to-end encrypted packet; the forwarding of unconfirmed chat; the authority checks on receipt (such as
  `chatAdmin` for a deletion); the discarding of signals not sent by the server.
- Meet adapts to the fork, which is generic, and not the other way round. This version of Meet is not in production,
  so internal renames need no migration.

Round 1 (the user, 2026-12-14, accepting every recommended option):

- 1a. No definition deck of its own: this proposal cites the phase 3 slides above and records the new decisions.
- 2a. The values of `MeetSignalType` are internal, not a public contract: they are renamed without a deprecated alias
  and marked `@internal`, like `DataTopic`.
- 3a. The change is implemented now and its pull request merges once PR #42 is in `openvidu/main`, so the `main` image
  of the local deployment that CI uses enforces it and the end-to-end suites prove it. The Meet release ships with the
  OpenVidu release that contains it. There is no fallback for a media server without the fork.
- 4a. Topic names follow `<domain>.<audience>.<event>`, events in camelCase:
    - chat: `chat.all.message`, `chat.all.reaction`, `chat.all.edit`, `chat.all.delete`, `chat.all.system`;
    - signals to everyone: `meet.all.recordingUpdated`, `meet.all.broadcastUpdated`, `meet.all.reactionSent`,
      `meet.all.permissionsUpdated`, `meet.all.mediaMuted`;
    - signals to the holders of `waitingParticipantAdmin`: `meet.waitingAdmins.listUpdated`,
      `meet.waitingAdmins.statusChanged`.

Round 2 (the user, 2026-12-14, accepting every recommended option):

- 5a. `meet.all.*` is always in `subscribe`, whatever the room config: only the server sends those topics, and only for
  a feature that exists. "Only when the room enables it" applies to what participants publish (the chat) and to
  `lk.transcription`.
- 6a. Chat writers publish on the prefix `chat.all.*`. A `chat.all.system` forged by a participant is discarded by the
  clients, which keep ignoring signals the server did not send.
- 7a. A participant's attribute shows whether their captions are on, and LiveKit hands attributes to every client.
  This is accepted: the interface does not show it and the metadata already carries the participant's permissions.
- 8a. The patterns are computed by a `protected` method next to the media grant, so the PRO edition can add its own.

Round 3 (the user, 2026-12-14, after the first spec review, accepting the recommended option):

- 3.1a. A join token never grants the transcription: a new session starts with captions off, as the meeting already
  shows after a reload. After a full reconnection, which the server sees as a leave and a join, captions stay on: the
  meeting asks for the assistant again (`aiCreateAssistant`) without the participant doing anything.
- The dependency of decision 3a is stated where operators read it: a `deployment` requirement and an `Upgrade notes`
  line of the changelog.

## Assumptions

- The attribute is computed from the participant's effective permissions (base merged with a promotion), the room's
  `config.chat.enabled`, and whether the participant is counted as using the room's captions assistant. Nothing new
  is stored.
- Only the live pushes read the captions state; the attribute of a join or renewed token never carries
  `lk.transcription` (decision 3.1a).
- Participants without a Meet token (the captions assistant, recorders, SIP participants) carry no attribute and keep
  LiveKit's behavior, which is what lets the captions assistant publish `lk.transcription`. They also receive the
  system message and the waiting notices, which today are addressed by identity; none of them shows data to a person.
- No openvidu.io page describes the topics, the signals or the media grant, so none changes.

## Why

LiveKit lets any participant who may publish data send any topic to anyone, and delivers everything sent to the room
to everyone. Meet makes up for it by having the sender pick the recipients: the server lists the participants who
may read the chat or admit waiting participants before each system message or waiting notice, and the client
addresses its chat messages to the readers it sees. A modified client can still reach participants who should not
read it, every participant receives the live transcription whether or not they turned captions on, and the waiting
list notice reaches everyone. The OpenVidu fork of LiveKit can now enforce, per participant, which topics they
publish and receive. Phase 3 of the chat (a moderators' channel) depends on it, and every data topic Meet already uses
gains the same enforcement.

## What Changes

- Every Meet participant gets the server-only attribute `openvidu.data.permissions` in their join token, updated live
  with every permission change, promotion and demotion: they publish the chat only while they may write it, and they
  receive the chat only while they may read it, the waiting signals only while they hold `waitingParticipantAdmin`,
  the server's signals to everyone always, and the transcription only while their captions are on.
- Every data topic is renamed to the `<domain>.<audience>.<event>` scheme of decision 4a (`DataTopic` and
  `MeetSignalType`, both internal); `DataTopic.RECORDING_STARTED`, sent and read by no one, is removed.
- The system message and the waiting status notices are sent once to their topic; the server no longer lists the
  participants of the meeting to pick their recipients.
- Turning captions on adds the transcription to the caller's attribute and turning them off removes it, in the same
  requests (`aiCreateAssistant`, `aiCancelAssistant`); the media server stops sending the transcription to everyone
  else.
- After a full reconnection the meeting asks for the captions assistant again while captions are on, so they keep
  working; a reload starts with captions off, as today.
- `canPublishData` of the media grant is derived from the attribute (`true` exactly when it grants a topic to
  publish), which keeps its current value.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `permissions`: the media grant enforces, per data topic, what a participant publishes and receives, and follows
  permission changes and the room config.
- `meeting-chat`: the media server enforces `chatRead` too, not only `chatWrite`, outside end-to-end encryption.
- `live-captions`: only participants with captions on receive the transcription.
- `locked-room`: the waiting notices reach only the holders of `waitingParticipantAdmin`.
- `meetings`: a participant's packet on a server signal topic is forwarded to nobody (the client check stays for
  encrypted packets).
- `deployment`: Meet needs the OpenVidu media server of its release (decision 3a).

`recordings`, `live-broadcast`, `reactions`, `room-access` and `meeting-moderation` were read: their signals keep
reaching the same participants, so they need no delta.

## Impact

- Surfaces: meeting UI (captions stay on after a full reconnection; nothing else visible outside a modified client),
  the media server grant and attributes of every Meet participant, and the media server Meet runs with (deployment).
  REST API, webhooks, embedded API, console UI and deployment configuration variables: no change. No public
  contract changes; `MeetSignalType`, exported by `@openvidu-meet/typings` but documented nowhere and read only by
  Meet's own frontend, is renamed as internal (decision 2a).
- Dependency: OpenVidu's LiveKit fork with PR #42. Without it the attribute is ignored and, since the server no longer
  picks recipients, the system message and the waiting status notices would reach every participant: the pull request
  merges only after PR #42 (decision 3a).
- Backend: `room-member.service.ts` (grant and attribute), `frontend-event.service.ts`,
  `chat-system-message.service.ts`, `waiting-participants/waiting-participant.service.ts`, `ai-assistant.service.ts`
  and the controller of the captions requests.
- Frontend: `data-topic.model.ts`, `meeting-events.service.ts`, `chat.service.ts`, the waiting participants service
  that matches topics, and `meeting-captions.service.ts`, which asks for the assistant again after a reconnection.
- Typings: `frontend-signal.ts` (renamed values, `@internal`) and `MeetDataTopicPrefix`.
- PRO: overrides nothing of this today; the `protected` pattern method is a new seam (decision 8a).
- openvidu.io: no page changes.
- Other open changes touching the same specs: `spec/chat-dx-contract` and `spec/chat-sender-date` (`meeting-chat`)
  and `spec/captions-grouped-lines` (`live-captions`) modify other requirements of those specs.
