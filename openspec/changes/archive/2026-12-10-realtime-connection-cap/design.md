# Design

## Context

`WebSocketService.open` (`meet-ce/backend/src/services/websocket.service.ts`) keeps the connections of a replica in a map keyed by room and address, each entry a list. When the list reaches `INTERNAL_CONFIG.WEBSOCKET_MAX_CONNECTIONS_PER_ADDRESS` (5) it closes the oldest with `MeetWebSocketCloseCode.REPLACED` (1008). The meeting client (`WebSocketService` of `shared-meet-components`) stops on that code without reconnecting, and `reconnect()` closes its socket before opening the next one.

## Decisions

- **One connection per key, ordered by handshake.** The map holds a `Connection` per room and address instead of a list. Each connection records when its upgrade reached the replica, on entering `handleUpgrade` before `guard.admit` awaits Redis and before its credential is resolved (`WEBSOCKET_CREDENTIAL_TIMEOUT` can pass in between). `open` keeps the one with the later handshake and closes the other with `REPLACED`: a late resolution of an attempt the client abandoned closes itself instead of the client's current connection. `forget` deletes the entry only when it still holds that connection, so the `close` of a replaced one never removes its successor. `deliver`, `checkLiveness`, `recheckConnections` and `close` read one connection instead of iterating a list.
- **The constant goes.** The spec states the number; a constant that can only be 1 is noise. `open` reads as "replace the earlier connection of this address".
- **No change to the client.** It already stops on `REPLACED`; the spec only names it.

## Risks

- A connection whose `close` the server has not processed when the client's next one opens on the same replica is replaced: harmless, since the client already dropped it (it ignores events of a socket that is no longer its session's).
- Without the handshake order, the check of an abandoned attempt finishing late (chat saving reopens exactly when the server is slow) would replace the live connection and stop the client for good.

## Tests

- Unit (`tests/unit/services/websocket.service.test.ts`): a second connection of one address closes the first with 1008 and keeps the second; an older handshake resolved after a newer one closes itself; a connection of another address or room is untouched; messages reach only the kept one. The delivery test that opens two `alice` connections on one replica and the test of the sixth connection are rewritten.
- Integration (`tests/integration/websocket/websocket.test.ts`): replace "closes the oldest of six connections" with a second connection on the same replica, an abandoned attempt whose credential resolves late (a test feature whose `resolve` waits), and one of the same address on the other replica that stays open.
- Frontend: `websocket.service.spec.ts` already proves no reconnection on `REPLACED`; `waiting-participant.service.spec.ts` gains a `replaced` stop (lost-place screen, `expired` to an embedded host).
