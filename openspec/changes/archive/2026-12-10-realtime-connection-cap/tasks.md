# Tasks

## 1. Backend

- [x] 1.1 `WebSocketService` keeps one connection per room and address: each connection records when its handshake reached the replica, `open` keeps the later handshake and closes the other with `MeetWebSocketCloseCode.REPLACED`, `forget` removes the entry only while it holds that connection; remove `WEBSOCKET_MAX_CONNECTIONS_PER_ADDRESS` from `internal-config.ts`. The handshake time is taken on entering `handleUpgrade`, before `guard.admit`; the TSDoc of `MeetWebSocketCloseCode.REPLACED` says the connection with the newer handshake took this one's place.
- [x] 1.2 Unit tests in `tests/unit/services/websocket.service.test.ts`: a second connection replaces the first; an older handshake resolved after a newer one closes itself; other addresses and rooms are untouched; a message reaches only the kept connection. Rewrite the delivery test that opens two `alice` connections on one replica and replace the test of the sixth connection.
- [x] 1.3 Integration tests in `tests/integration/websocket/websocket.test.ts`: two connections of one address on one replica replace each other with 1008; an abandoned attempt whose credential resolves late (a test feature whose `resolve` waits) is closed and the newer stays; one on the other replica stays open. Run them on a stack.

## 2. Frontend

- [x] 2.1 `waiting-participant.service.spec.ts`: a connection stopped as `replaced` after hearing from the wait shows the lost-place screen and reports `expired` to an embedded host (`websocket.service.spec.ts` already proves there is no reconnection).

## 3. Release surfaces

- [x] 3.1 `CHANGELOG.md`, 3.11.0 › Improved › the first UI group: `- **Locked rooms:** A waiting screen duplicated into another tab takes over the wait when both reach the same server, and the original tab says the participant lost their place.`
- [x] 3.2 `meet-ce/backend/CLAUDE.md`, "WebSocket channel": one clause on the one connection per room and address, ordered by handshake.
- [x] 3.3 openvidu.io `next`, `docs/meet/features/meetings/locked-room.md`: next to the tab and device cases, a copy of the waiting tab takes over the wait and the original tab says the place was lost.
