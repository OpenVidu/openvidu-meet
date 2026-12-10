## ADDED Requirements

### Requirement: One realtime connection per address on a replica

A replica SHALL keep at most one realtime connection per room and address. When it holds two of the same room and address, it SHALL keep the one whose handshake reached it last and close the other with code `1008` (replaced), even when the credential of the newer one was checked first. Connections of the same room and address held by other replicas SHALL stay open.

#### Scenario: Second saving connection of a participant on one replica

- **GIVEN** a participant with a saving connection held by a replica
- **WHEN** a client opens another saving connection of the same participant on that replica
- **THEN** the replica closes the first connection with code `1008`
- **AND** the new connection is announced ready, and a chat message sent on it is stored and confirmed on it

#### Scenario: Abandoned attempt checked late

- **GIVEN** a client whose first connection attempt is still being checked by a replica when it opens a second one on that replica
- **WHEN** the second opens and the check of the first ends afterwards
- **THEN** the second connection stays open and the first is closed with code `1008`

#### Scenario: Wait continued in a duplicated tab

- **GIVEN** a participant waiting to be let in, whose tab holds the wait's realtime connection on a replica
- **WHEN** a duplicate of that tab continues the same wait and opens its connection on that replica
- **THEN** the replica closes the first tab's connection with code `1008`
- **AND** the first tab does not reconnect it and says they lost their place, offering to ask again; embedded, its host receives `waitingParticipantStatusChanged` with `expired`
- **AND** the participant keeps waiting in the duplicate and `waitingParticipantList` lists them once

#### Scenario: Connection of the same address on another replica

- **GIVEN** a participant with a realtime connection held by replica A
- **WHEN** a client opens a connection of the same participant on replica B
- **THEN** both connections stay open

#### Scenario: Client reconnects through the same replica

- **GIVEN** a meeting client whose connection died without the replica noticing yet
- **WHEN** the client reconnects through the same replica
- **THEN** the new connection stays open and receives the current state of its feature

## MODIFIED Requirements

### Requirement: Realtime connections are resumed

The meeting client SHALL reconnect after losing a connection it did not close, or after 50 seconds without receiving anything, with growing, randomly spread delays, and at once when the network comes back or the page becomes visible again after a silence. It SHALL NOT reconnect a connection the server closed as forbidden (see `authentication`) or as replaced (`One realtime connection per address on a replica`). Every feature using the channel SHALL send its current state to a connection when it opens and SHALL recover on its own from a message that never arrived, so a client never depends on any single message.

#### Scenario: Dead connection the browser keeps open

- **GIVEN** a meeting client whose network path to Meet dies without the browser closing the connection
- **WHEN** nothing reaches the client for 50 seconds
- **THEN** the client reconnects and receives the current state of the features that use the channel

#### Scenario: Replica stops

- **GIVEN** two replicas behind a load balancer and a meeting client whose realtime connection is held by replica A
- **WHEN** replica A stops
- **THEN** the client reconnects through replica B
- **AND** it receives the current state of the features that use the channel
