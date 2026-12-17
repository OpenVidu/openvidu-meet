# Proposal

## Decisions

Third change of phase 3 (moderators chat) of the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose screens are the last row, "Escribiendo", of the canvas
https://claude.ai/artifact/1325a123-b3dc-4cf0-958a-75be58e6cfc9. The user asked for the feature on 2026-12-16 (everyone
sees who is typing in each chat, through another data channel event that turns it on and off, never saved) and accepted
the six recommendations below on 2026-12-17.

Product:

-   1. The notice shows above the input of the open chat and, in the list of the two chats, in place of the last message of
       the row. With the panel closed nothing shows (slides `f3-escribe` and `f3-escribe-lista`).
-   2. It names one or two people and says "Several people are typing" from three on (slides `f3-escribe-chat` and
       `f3-escribe-varios`).
-   3. It goes away on sending, on emptying the input, on closing the chat and after 5 seconds without typing. It is renewed
       every few seconds while the person types and expires by itself for the others, so a lost connection does not leave it on
       and someone who joins meanwhile sees it (slide `f3-escribe-fin`).
-   4. Editing a message raises none. A new message and a reply do, the one written in a mention notice included (slide
       `f3-escribe-fin`).
-   7. Screen readers find the notice when they read the panel, but do not announce it: it would interrupt every few seconds.
       The user accepted it on 2026-12-17 with the proposal.

Public contract:

-   5. It is always on with the chat: no room setting, no permission, and no embedded event or command and no webhook for
       now (slide `f3-escribe-api`).

Architecture:

- The request: one more data channel event per chat, `chat.all.typing` and `chat.moderators.typing`, sent from browser to
  browser under the topic permissions each chat already has (slide `f3-escribe-evento`).

Delivery:

-   6. A pull request of its own on top of https://github.com/OpenVidu/openvidu-meet/pull/333.

### Assumptions

- The notice is renewed every 2.5 seconds and expires 6 seconds after the last renewal, so one lost renewal does not make
  it blink.
- Two people are named in the order in which they started.
- The line above the input has its space always reserved, so the messages do not move when it appears.

## Why

In a chat nobody knows whether an answer is on its way, so people write over each other or stop waiting. Saying who is
typing is what every chat application does, and a meeting with two chats needs it in each of them.

## What Changes

- The chat panel shows who is typing in the open chat, above the input.
- The list of chats shows it in the row of the chat, in place of its last message.
- Only who reads a chat sees who is typing in it: a speaker never learns that a moderator is typing in the moderators chat.
- Nothing is stored, sent to the server or counted as unread, and no sound plays.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: who is typing in each chat, how it shows, when it goes away and who sees it; the row of the list of chats
  can show it in place of the last message.

## Impact

- Meeting UI: the chat conversation, the list of chats and the reply field of the mention notice.
- Public contracts (REST API, webhooks, embedded API, room config, permissions, environment variables): no change.
- Backend and persisted data: no change. The media grant already lets a participant publish `chat.<chat>.*` where they
  write and receive it where they read.
- Console UI and deployment configuration: no change.
- openvidu.io: `docs/meet/features/meetings/chat.md`.
