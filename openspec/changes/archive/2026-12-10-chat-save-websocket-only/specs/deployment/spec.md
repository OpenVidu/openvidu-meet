## MODIFIED Requirements

### Requirement: Realtime connections carry only their participant's messages

A realtime connection SHALL NOT receive messages addressed to another participant or another room. The server SHALL ignore whatever a client sends on it, except the messages the feature that opened the connection accepts (chat saving, see `meeting-chat`).

#### Scenario: Another participant of the same room

- **GIVEN** two participants of the same room, each with a realtime connection
- **WHEN** the server produces a message for the first one
- **THEN** the second one's connection receives nothing

#### Scenario: Client sends a message

- **WHEN** a client sends, on its realtime connection, a message the feature that opened it does not accept
- **THEN** the server ignores it and the connection stays open

#### Scenario: Client sends a message its feature accepts

- **GIVEN** a participant's saving connection in a meeting that saves its chat
- **WHEN** their client sends a chat message on it
- **THEN** the server stores it and confirms it on the same connection

## REMOVED Requirements

### Requirement: Meet joins meetings that save their chat

**Reason**: The server saves the chat through the participants' saving connections and opens no WebRTC connection to a meeting, so it needs no WebRTC reach to the media servers.

**Migration**: None: a deployment whose Meet server cannot reach the media servers over WebRTC saves the chat as any other.

### Requirement: Chat save transport

**Reason**: There is one way to save the chat, so `MEET_CHAT_SAVE_TRANSPORT` has nothing to choose and is no longer read.

**Migration**: None: the variable was experimental, undocumented and never released. A deployment that sets it can drop it; Meet ignores it.
