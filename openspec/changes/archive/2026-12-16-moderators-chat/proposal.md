# Proposal

## Decisions

Second and last change of phase 3 (moderators chat) of the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose screens are the canvas
https://claude.ai/artifact/1325a123-b3dc-4cf0-958a-75be58e6cfc9. The deck has no open question in this phase.

Product:

- A participant whose role is moderator reads the chat with `chatRead` and writes with `chatWrite`. There is no new
  permission (slides `f3-hilo` and `f3-rol-decidir`) and no room setting: every room with chat has this one, and a room
  with the chat off has neither (slide `f3-sala-decidir`).
- A moderator's chat panel opens on a list of the two chats, each with its last message and its unread count; the
  moderators one is labelled "Moderators only" and the chat button adds up both (slides `f3-lista` and `f3-lista-boton`).
  Inside a chat, the back arrow carries the unread count of the other. A participant who is not a moderator goes
  straight to the chat with everyone, without list or arrow (slide `f3-lista-uno-decidir`).
- Whoever loses the role goes to the chat with everyone and a notice says so; whoever gains it sees the list at once
  (slide `f3-hilo`), with the history `chat.history` allows, or only what is sent from then on in a room that does not
  save its chat (slide `f3-promocion-decidir`). `chat.history` governs both chats (slide `f3-historial-decidir`).
- A notice in the chat says that only the moderators of the meeting read it and whether it is saved. Reactions, edits
  and replies work as in the chat with everyone (slide `f3-inicio`). `@` offers only moderators and `@meeting` notifies
  only moderators (slide `f3-menciones-decidir`); a reply quotes only a message of its own chat
  (slide `f3-respuestas-decidir`).
- A mention notice carries the label and its reply goes to the same chat (slide `f3-aviso`).

Public contracts:

- No new operation or event (slide `f3-contratos`). `channel` takes the value `moderators`; the list stays open for
  later ones (slide `f3-datos`).
- `chatSendMessage({ text, channel? })`, `all` by default (slide `f3-comando-decidir`).
- The REST `chatSendMessage` takes `channel` and is accepted with no moderator present (slide `f3-sistema-decidir`).
- The four chat webhooks carry the moderators' messages too, with `channel: "moderators"`; the changelog tells
  integrators that show the chat to everyone to filter by it (slide `f3-webhooks-decidir`).

Architecture:

- Its data travels on `chat.moderators.*`, addressed to the moderators who hold `chatRead`
  (slide `f3-entrega-decidir`). The media server filters by the attribute `openvidu.data.permissions`, and Meet checks
  again when it stores and sends webhooks (slide `f3-servidor-decidir`).
- In an encrypted room the media server cannot read the topic, so each moderator's browser discards, without showing it,
  a message of this chat whose sender may not write in it (slide `f3-cifrado-decidir`).
- The stored message does not change: `channel` gains a value, and only moderators are served this history
  (slide `f3-datos`).

Accepted limits (slide `f3-bloqueos`): a moderator can copy what they read, and in an encrypted room a message smuggled
into this chat reaches the browser, which does not show it. As `data-topic-permissions` already accepts, a participant
the deployment puts in the room without a room member token, such as the captions assistant, receives every topic.

Round 1 (the user, 2026-12-15, accepting every recommended option):

-   1. Phase 3 is two changes; `chat-unique-message-id` goes first.
-   4. `chatSendMessage` with `channel: 'moderators'` fails with `permission_denied` without the moderator role, and with
       `invalid_parameters` for an unknown channel (`422` in REST) or a `replyTo` of the other chat. An `@` naming a
       participant who does not read the moderators chat stays as text and mentions nobody.

Round 2 (the user, 2026-12-15, accepting every recommended option):

-   5. With the panel open on the list or on the other chat, a message only adds to the unread count; one that mentions
       the participant raises its mention notice.
-   6. Every notice of the moderators chat carries the "Moderators only" label and opens that chat: a message, a mention
       and a system message.
-   7. The different-key notice shows always in the chat with everyone and, when that participant is a moderator, in the
       moderators chat too.
-   8. The two indexes of the history gain `channel`. They are rebuilt at startup, and only the internal schema version of
       the stored messages changes.

Round 3 (the user, 2026-12-15, after the first spec review, accepting every recommended option):

-   9. A moderator is a participant whose `role` is `moderator` as `participantList` reports it. A member who lacks any
       permission of the room's moderator role is a speaker there, so they have no moderators chat, and one who loses such a
       permission during the meeting loses it.
-   10. The panel opens on the list each time, also after being closed inside a chat, with the chat with everyone first.
        On a phone, the arrow of a chat opened from a notice goes back to the list too. Each chat keeps its own draft. A row
        without messages says "No messages yet", a deleted last message shows as deleted and a system one without a name.
-   11. Opening the panel on the list closes a mention notice on screen; the row of that chat keeps the mention mark and
        the unread count until the chat opens.
-   12. Who is promoted without `chatWrite` is told "You can now read the moderators chat". Who loses the role and gains it
        again in a room that does not save its chat finds the moderators chat empty.

## Assumptions

- Texts in English: "Everyone", "Moderators", "Moderators only", "Write to everyone" and "Write to the moderators", and
  those of the requirements, which follow the screens of the canvas. Who has only the chat with everyone keeps today's
  placeholder.
- A demoted participant cannot edit, delete or react to what they wrote in the moderators chat: they no longer read it.
- The internal `chatListMessages` takes a `channel` parameter. It is not a public contract.

## Why

Moderators who run a meeting together have nowhere to agree on admitting someone, cutting a question or giving the
floor without the whole meeting reading it, so they use another application. The chat already saves, edits, replies and
mentions, the media server already filters each participant's topics, and each message already carries `channel`: a
second chat reuses all of it.

## What Changes

- Every room with chat has a moderators chat, with everything the chat with everyone has.
- A moderator's chat panel opens on the list of the two chats; notices, unread counts and the phone's back arrow
  follow which chat is on screen.
- Gaining or losing the role gives or takes the chat during the meeting.
- `channel: 'moderators'` in the `chatSendMessage` command and REST operation, and in the messages of the existing events
  and webhooks.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: the moderators chat, the list of chats, its notices, its enforcement, and `channel` in
  `chatSendMessage` (command and REST).

`permissions`, `meeting-moderation`, `webhooks` and `embedded-api` were read: the rules they share stay true as written.

## Impact

- Meeting UI: the list of chats and the moderators chat, only for moderators.
- Embedded API: `chatSendMessage` gains the optional `channel`, and `channel` can be `moderators` in the four chat
  events, which reach only moderators' hosts. Additive.
- Webhooks: the four chat webhooks can carry `channel: "moderators"`. Additive, and an integrator that republishes the
  chat has to filter by it.
- REST API: `chatSendMessage` gains the optional `channel`. Additive.
- Console UI and deployment configuration: no change.
- Persisted data: `channel` accepts `moderators`, and the two history indexes include it. Stored messages only change
  their internal schema version.
- Depends on `chat-unique-message-id`, on openvidu-meet pull request 330 (`data-topic-permissions`) and, through it, on
  OpenVidu/openvidu-livekit pull request 42 in the `openvidu-server:main` image. It merges last.
- openvidu.io: `docs/meet/features/meetings/configuration.md` (the chat section), `docs/meet/features/rooms/access.md`
  (what the moderator role gives), `docs/meet/features/meetings/e2e-encryption.md` (the chat in encrypted rooms) and
  `docs/meet/embedded/reference/webhooks.md` (filtering by `channel`); the embedded API and REST API references are
  regenerated.
- PRO: the data topics of a participant stay in the `protected` method PRO can extend.
