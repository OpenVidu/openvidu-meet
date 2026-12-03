## MODIFIED Requirements

### Requirement: Credentials of a realtime connection

A realtime connection (see `deployment`) SHALL open only with a credential that a feature using the channel accepts, given in the query of the connection: the locked room's is the waiting ticket (see `locked-room`), and chat saving's is a current room member token of its participant in the meeting (see `meeting-chat`). The server SHALL refuse the connection before it opens when the query carries no such credential, and SHALL close it before sending any message, as forbidden, when the feature does not know the credential or refuses it.

#### Scenario: Connection without a credential

- **WHEN** a client opens a realtime connection with no credential
- **THEN** the server refuses it before it opens

#### Scenario: Unknown credential

- **GIVEN** a credential parameter a feature registered, with a value it does not know
- **WHEN** a client opens a realtime connection with it
- **THEN** the server closes it as forbidden without sending any message
- **AND** the client does not reconnect

#### Scenario: Known credential

- **GIVEN** a credential a feature knows, for a room
- **WHEN** a browser opens a realtime connection with it
- **THEN** the connection stays open, addressed as that feature decides

#### Scenario: Room member token of a participant in the meeting

- **GIVEN** a participant holding `chatRead` and `chatWrite` in a meeting that saves its chat through `websocket`
- **WHEN** their browser opens a realtime connection with their current room member token
- **THEN** the connection stays open

#### Scenario: Room member token that is no longer valid

- **GIVEN** a room member token that expired, was revoked, or was issued before its permissions changed
- **WHEN** a client opens a realtime connection with it
- **THEN** the server closes it as forbidden without sending any message
