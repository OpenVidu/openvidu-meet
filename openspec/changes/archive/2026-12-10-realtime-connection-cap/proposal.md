# Proposal

## Decisions

1. A replica keeps at most **one** realtime connection per room and address: a newer one closes the earlier as replaced. Taken by the user on 2026-12-10 ("prepara la propuesta con N = 1"), after noting that the `deployment` spec says nothing about the cap the code applies today (five per room and address, `WEBSOCKET_MAX_CONNECTIONS_PER_ADDRESS`).
2. The cap counts per replica, not across the cluster: a connection on another replica is not closed. Taken by the user on 2026-12-10 (answer "Por réplica").
3. The spec states the number, as it states the 20-second ping. Taken by the user on 2026-12-10 (answer "Dar el número").
4. One cap for every feature of the channel, not one per feature. The user asked for a per-feature cap only if a wait can legitimately be open in two tabs (2026-12-10, "si puede, lo limpio es que cada funcionalidad declare su propio tope"). It cannot: `locked-room` makes a wait belong to one tab ("The page SHALL remember its tab's wait"), and asking again from another tab starts a new wait that ends the earlier one as `replaced`. A saving connection is addressed by a participant identity, which LiveKit admits once per meeting (`duplicate_identity`).
5. A client whose connection was replaced does not reconnect it, as today, and its interface does not change: the saving connection stops, the waiting screen ends as it does today when its connection stops. Taken by the user on 2026-12-10 together with decision 4 (the alternative, a notice in the replaced tab, was not chosen).
6. Of two connections of one address on a replica, the one whose handshake reached it last stays, even if its credential was checked first, so the late check of an attempt the client abandoned never replaces the client's current connection. Taken by the user on 2026-12-10 (answer "La del handshake más reciente"), after `spec-reviewer` found that with a cap of one a single late check would stop the client for good.
7. In the tab a duplicate replaced, an embedded host still receives `waitingParticipantStatusChanged` with `expired` (`connection_lost`), as today, while the wait goes on in the duplicate. Taken by the user on 2026-12-10 (answer "Sí, como hoy").

8. A member or user who joins from a second tab while the first opens its saving connection at that very moment may have the second tab's saving connection replaced by the first's, stopping it until they leave. The window is the time the first tab takes to receive `duplicate_identity`; the change accepts it and the saving connection keeps stopping on `replaced`. Taken by the user on 2026-12-10 ("no, lo dejamos así").

## Why

The realtime channel caps the connections one replica keeps for a room and address at five, closing the oldest with code `1008` when a sixth opens. No spec says so, so the code chose what Meet does, and five has no reason behind it: a meeting client opens one connection per feature and closes it before opening the next one, and a second connection of the same address only comes from a duplicated tab or a modified client. One connection per address bounds what a client can hold on a replica to what it needs, and makes the replacement the spec's behavior instead of an internal constant.

## What Changes

- A replica keeps at most one realtime connection per room and address: the one whose handshake reached it last. The other is closed with code `1008` (replaced).
- The meeting client does not reconnect a connection the server closed as replaced or forbidden. This is today's behavior; the spec of resumed connections now names both.
- Connections of the same address on other replicas are untouched.
- `WEBSOCKET_MAX_CONNECTIONS_PER_ADDRESS` leaves the internal configuration.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `deployment`: a new requirement caps the realtime connections of a replica at one per room and address; the requirement on resumed connections names the closes the client does not reconnect (forbidden, replaced).

## Impact

- Public contracts: none. The close code `1008` (`MeetWebSocketCloseCode.REPLACED`) already exists in the internal typings.
- Backend: `WebSocketService` keeps one connection per room and address, ordered by the arrival of its handshake; the constant goes.
- Frontend: none (it already stops on `replaced`).
- Users: a tab duplicated while waiting to be let in now takes the wait's connection from the original tab, whose screen ends as when its connection stops. Before, both tabs listened (up to five).
- PRO: does not use the realtime channel's cap.
- `CHANGELOG.md`: one line under the unreleased release, for the locked room (shipped in 3.10.0); the saving connection is unreleased and gets none.
- openvidu.io: `docs/meet/features/meetings/locked-room.md` names the duplicated tab.

## Assumptions

- A meeting client never needs two connections of the same address on one replica at the same time: its own reconnection closes the old socket before opening the new one (`WebSocketService.reconnect` in `shared-meet-components`), and a server that still holds the dead one replaces it.
