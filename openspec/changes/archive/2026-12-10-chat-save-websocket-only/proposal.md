# Proposal

## Decisions

1. `main` keeps only the `websocket` save transport. The `participant` transport (the hidden participant that joins each meeting through a native WebRTC binding), its tests and the flag that chooses between the two live on the branch `feat/chat-save-participant`, cut from `main` at the merge of #300, so that production carries no dead code. Taken by the user in the session of 2026-12-09 ("main solo tendrá la vía websocket y se sacará a una rama aparte la implementación participant, con su flag ... también sus tests").
2. The production image goes back to Alpine. Taken by the user on 2026-12-09 ("mantener alpine"), after checking that Alpine builds and that only the `participant` transport needs glibc.
3. `MEET_CHAT_SAVE_TRANSPORT` is removed: `main` reads no variable to choose a transport. Taken by the user on 2026-12-10 (answer "Eliminarla").
4. The LiveKit room metadata key `chatSaveTransport` is removed: `main` neither writes nor reads it. Taken by the user on 2026-12-10 (answer "Quitarla").
5. This change absorbs the open change `pin-docker-node-image`: the production stage pins the exact Node version of the other stages in its Alpine variant, and `pin-docker-node-image` is deleted. Taken by the user on 2026-12-10 (answer "Absorberlo aquí"). It also settles that change's open question: the version is pinned and bumped together with CI.
6. `@livekit/rtc-node` leaves `main` entirely, also as a test dependency: it and the tests that need it belong to the `participant` branch. The integration tests of the saving connection put their participants in the meeting with the `lk` CLI, so delivery through the media server and system messages are proven by the Playwright suites only. Taken by the user on 2026-12-10, after `spec-reviewer` found that the integration test client joins meetings through it (answer "en main, al no utilizarlo, se elimina la dependencia").

## Why

The chat of a room is saved today through either of two transports, `participant` by default. The `participant` transport needs `@livekit/rtc-node`, a native binding that waits for two upstream fixes, needs a pnpm patch and a glibc image, and makes the Meet server reach the media servers over WebRTC. The `websocket` transport needs none of that and is the one chosen for production. Shipping both, behind an experimental variable, ships code that runs nowhere.

## What Changes

- Every meeting of a room that saves its chat saves it through the participants' saving connections, the behavior of today's `websocket` transport. The server never joins a participant to a meeting to save its chat.
- `MEET_CHAT_SAVE_TRANSPORT` is no longer read. A deployment that sets it gets no warning and no effect (it was undocumented and never released).
- The server needs no WebRTC reach to the media servers to save the chat.
- The `openvidu/openvidu-meet` image is based on Alpine again, on the exact Node version CI tests. Nothing of this was released: the unreleased `CHANGELOG.md` lines about Debian slim and WebRTC reach are removed.
- `@livekit/rtc-node`, its pnpm patch and the code and tests of the `participant` transport leave `main`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: the requirements that choose between two save transports and those of the `participant` transport are removed; the requirements of the saving connection hold for every meeting that saves its chat instead of naming a transport.
- `deployment`: the requirements of `MEET_CHAT_SAVE_TRANSPORT` and of the WebRTC reach the `participant` transport needs are removed, and the realtime connection scenario stops naming `websocket`.
- `authentication`: the scenario of a realtime connection opened with a room member token stops naming a save transport.

## Impact

- REST API, webhooks, embedded API: not affected. `chatMessageReceived` and `chatListMessages` behave as with today's `websocket` transport.
- Meeting UI: no visible change; the browser always opens its saving connection when it sends in a room that saves its chat.
- Console UI: not affected.
- Deployment configuration: `MEET_CHAT_SAVE_TRANSPORT` disappears (never documented, never released); the Meet server no longer needs WebRTC reach to the media servers; the image is Alpine.
- Internal contracts: the internal typings that only the `participant` transport uses (the saver's identity, the transport enum, the `MEET_CHAT_MESSAGE_SAVED` signal and its payload) leave `@openvidu-meet/typings`; the LiveKit room metadata loses `chatSaveTransport`. Neither is a public contract.
- Code: backend (environment, room metadata helper, webhook handler, room status sweep, the saver service and its wiring), frontend chat service and room metadata utils, Dockerfile, `pnpm-workspace.yaml`, `patches/`, `scripts/dev/stack.mjs`, the CI job matrix and the tests of both transports.
- PRO: removing the saver changes the constructor parameters of `LivekitWebhookService` and `RoomScheduledTasksService`, which PRO may subclass; checked with `meet-pro/` cloned before the pull request.
- openvidu.io: `docs/meet/deployment/overview.md` loses its `Chat saving` section (the WebRTC reach the server needs to save the chat), and `docs/meet/features/meetings/configuration.md` its sentence pointing there.

## Assumptions

- The `MeetChatStreamAttribute` typings stay: the browsers use them to tell each other the id of a message.
- A deployment that still sets `MEET_CHAT_SAVE_TRANSPORT` gets no warning: the variable never reached a release.
- The branch `feat/chat-save-participant` is not kept in sync with `main` by this change.
