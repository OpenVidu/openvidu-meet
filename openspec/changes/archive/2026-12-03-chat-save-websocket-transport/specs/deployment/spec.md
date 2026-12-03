## ADDED Requirements

### Requirement: Chat save transport

`MEET_CHAT_SAVE_TRANSPORT` SHALL choose how the meetings a replica starts save their chat (see `meeting-chat`): `participant`, the default, or `websocket`. With any other value Meet SHALL start with `participant` and log a warning naming the variable and the value. A meeting in progress SHALL keep the transport it started with across a restart that changes the variable. The variable is experimental and SHALL stay out of the documentation on purpose.

#### Scenario: Variable not set

- **GIVEN** `MEET_CHAT_SAVE_TRANSPORT` is not set
- **WHEN** Meet starts and a meeting of a room that saves its chat begins
- **THEN** the meeting saves its chat through `participant`

#### Scenario: websocket

- **GIVEN** `MEET_CHAT_SAVE_TRANSPORT=websocket`
- **WHEN** Meet starts and a meeting of a room that saves its chat begins
- **THEN** the meeting saves its chat through `websocket`

#### Scenario: Unknown value

- **GIVEN** `MEET_CHAT_SAVE_TRANSPORT=redis`
- **WHEN** Meet starts
- **THEN** it logs a warning naming `MEET_CHAT_SAVE_TRANSPORT` and `redis`, and the meetings it starts save their chat through `participant`

## RENAMED Requirements

- FROM: `### Requirement: Realtime connections carry only the server's messages to their participant`
- TO: `### Requirement: Realtime connections carry only their participant's messages`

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

- **GIVEN** a participant's saving connection in a meeting that saves its chat through `websocket`
- **WHEN** their client sends a chat message on it
- **THEN** the server stores it and confirms it on the same connection

### Requirement: Meet joins meetings that save their chat

To save the chat of a meeting through the `participant` save transport (see `meeting-chat`), Meet SHALL join it through `LIVEKIT_URL_PRIVATE` with a WebRTC connection of its own, carrying no media, so the server SHALL reach the media server's WebRTC ports the way a browser does. When it cannot, the meeting and its live chat SHALL go on unsaved and the server SHALL log an error naming the room on each failed join. With `websocket` Meet SHALL open no WebRTC connection to save a meeting's chat.

#### Scenario: Meeting hosted on a media node

- **GIVEN** an OpenVidu Elastic deployment whose meeting of a room that saves its chat through `participant` runs on a media node
- **WHEN** a participant sends a message
- **THEN** the Meet server, on the master node, receives it through its own connection to that media node and stores it

#### Scenario: Media server unreachable over WebRTC

- **GIVEN** a deployment where the Meet server cannot reach the media server's WebRTC ports
- **WHEN** a meeting of a room that saves its chat through `participant` takes place
- **THEN** the meeting and its live chat work, no message is stored, and the server logs an error naming the room each time it fails to join

#### Scenario: Media server unreachable over WebRTC, with websocket

- **GIVEN** a deployment where the Meet server cannot reach the media server's WebRTC ports
- **WHEN** a meeting of a room that saves its chat through `websocket` takes place and a participant sends `hello`
- **THEN** the room's history holds `hello`
