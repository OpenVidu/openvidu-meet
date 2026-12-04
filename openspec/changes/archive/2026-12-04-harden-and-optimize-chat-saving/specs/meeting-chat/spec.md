## ADDED Requirements

### Requirement: Saving after the media server restarts

A restart or a failure of the media server SHALL leave a meeting that saves its chat as it leaves one that does not: the same meeting, with the settings and the timeouts it started with. Its saving SHALL resume once a participant is back in it, and the messages sent meanwhile SHALL be stored once their senders send them again.

#### Scenario: Saving resumes after the restart

- **GIVEN** a meeting of a room that saves its chat, with two participants, whose media server restarts
- **WHEN** both participants are back in the meeting and one of them sends `back`
- **THEN** the other sees `back`, and once its sender's client has sent it again if it was not confirmed, the room's history holds `back`, once

### Requirement: The saving participant does not return by itself

With the `participant` save transport, the participant the server joins to save the chat SHALL leave the meeting when it loses its connection to the media server instead of reconnecting by itself. The server SHALL join one again only while a participant is in the meeting, so that it is never the first to enter the meeting's room.

#### Scenario: The media server is back before the participants

- **GIVEN** a meeting of a room that saves its chat through `participant`, older than the wait after which an empty meeting ends, whose media server restarts and is reachable again before any participant has reconnected
- **WHEN** its participants reconnect
- **THEN** they are in the same meeting, whose LiveKit room keeps the metadata and the timeouts it started with
- **AND** the server joins its saving participant only after one of them is in the meeting

#### Scenario: The saving replica loses the media server for a moment

- **GIVEN** a meeting of a room that saves its chat through `participant`, whose saving replica loses its connection to a media server that keeps running
- **WHEN** a participant sends `hello` while the saving participant is out of the meeting
- **THEN** the other participants see `hello` at once
- **AND** once a replica has joined a saving participant again and the sender's client has sent `hello` again, the room's history holds it, once

#### Scenario: Meeting ends as one that does not save

- **GIVEN** a meeting of a room that saves its chat through `participant` whose media server restarted and whose participants came back
- **WHEN** its last participant leaves
- **THEN** the meeting ends after the same wait as in a room that does not save, and `meetingEnded` is emitted once

#### Scenario: Two replicas learn of the restart

- **GIVEN** two Meet replicas that both receive the media server's events, and a meeting of a room that saves its chat through `participant` whose media server restarted
- **WHEN** its participants are back and one of them sends `back`
- **THEN** LiveKit lists one saving participant in the meeting, and the room's history holds `back`, once

### Requirement: Saving limit per sender

In a meeting that saves its chat, each Meet replica SHALL store and confirm, of the messages one participant's client asks it to save, a burst of at most 20 and, once it is spent, at most 5 per second. A message over that limit SHALL be neither stored nor confirmed, with no `chatMessageReceived`, and SHALL be stored when its sender's client sends it again within the limit. The limit SHALL be the same in every deployment and replicas SHALL NOT share its count.

#### Scenario: Flood from a modified client

- **GIVEN** a meeting of a room that saves its chat and a participant holding `chatRead` and `chatWrite`
- **WHEN** a modified client of theirs asks the server to save 100 different messages at once
- **THEN** the room's history holds at most 20 of them, plus 5 for each second the server took to receive them, and `chatMessageReceived` is sent for those only

#### Scenario: The limit refills

- **GIVEN** a participant whose modified client spent its burst of 20 messages
- **WHEN** two seconds later it asks the server to save 20 more different messages at once
- **THEN** the room's history gains at most 10 of them, plus 5 for each second the server took to receive them

### Requirement: What the saving limit leaves alone

A participant who reaches the saving limit SHALL keep their place in the meeting and their permissions, their messages SHALL still reach the other participants, and the messages of the others SHALL be stored as before. Messages sent again and messages confirmed without being stored SHALL count towards the limit; system messages SHALL NOT.

#### Scenario: Other senders during a flood

- **GIVEN** a meeting of a room that saves its chat where a modified client of `mallory` asks the server to save hundreds of messages per second
- **WHEN** `alice` sends `hello`
- **THEN** the room's history holds `hello` with `alice` as its sender, once
- **AND** `mallory` is still in the meeting, holding `chatWrite`, and the others keep seeing the messages `mallory` sends

#### Scenario: Burst from an embedding application

- **GIVEN** a participant in a meeting of a room that saves its chat, with `chat.history` `current_meeting`, embedded in an application that runs the `chatSendMessage` command 30 times in a row
- **WHEN** the client has sent again the messages that stayed unconfirmed
- **THEN** the participants in the meeting saw the 30 messages as they were sent
- **AND** a participant who joins then sees the 30 in the history, in the order they were sent, each once

#### Scenario: A message sent again counts

- **GIVEN** a participant whose modified client asks the server to save the same message 100 times at once
- **WHEN** it then asks, without waiting, to save `another`
- **THEN** the room's history holds the first message once and does not hold `another` until the client sends it again within the limit

#### Scenario: Each replica counts on its own

- **GIVEN** two Meet replicas, a meeting that saves its chat through `websocket` and a modified client that holds a saving connection of the same participant on each replica
- **WHEN** it sends each replica 30 different messages, one every 10 milliseconds
- **THEN** each replica stores at most 20 of them, plus 5 for each second the sending lasted

### Requirement: A saving connection that does not answer

With the `websocket` save transport, a participant's client SHALL take a saving connection for lost when, 5 seconds after it opened, the server has not announced it is ready, or when, 5 seconds after a message was sent on it, the server has not confirmed that message. It SHALL then reopen it as it does with one that cannot open, waiting longer after each attempt in a row that fails, and send its unconfirmed messages again once it opens.

#### Scenario: Connection that opens and stays silent

- **GIVEN** a participant in a meeting that saves its chat through `websocket`, whose saving connection opens through a replica that stopped answering
- **WHEN** they send `hello` and 5 seconds pass without the connection being ready
- **THEN** their client closes it and opens another one, and the room's history holds `hello`, once, when a replica that answers takes it

#### Scenario: Message that is not confirmed

- **GIVEN** a participant with an open saving connection whose replica stops answering without closing it
- **WHEN** they send `are you there` and 5 seconds pass without its confirmation
- **THEN** their client opens another saving connection and sends `are you there` again
- **AND** the room's history holds it once

#### Scenario: Storage down for longer

- **GIVEN** a meeting that saves its chat through `websocket` whose server cannot store messages for a minute
- **WHEN** a participant sends `still here` during that minute
- **THEN** their client reopens the saving connection after 5 seconds without confirmation and then waits longer before each new attempt
- **AND** the room's history holds `still here`, once, after storage is back

## MODIFIED Requirements

### Requirement: Saving connection of a participant

With the `websocket` save transport, the client of a participant who can send SHALL open one realtime connection to have theirs saved, with their current room member token, when they send their first message of the meeting, or their first since they were given `chatWrite` again, and SHALL keep it until they leave. It SHALL reopen it when lost, on a renewed token and when their connection to the meeting comes back, and SHALL send its unconfirmed messages again, in order, once it opens. Any replica SHALL store what it receives on one, one message at a time, and confirm it on that connection; no replica holds a meeting.

#### Scenario: Message stored and confirmed

- **GIVEN** a meeting of a room that saves its chat through `websocket` and a participant holding `chatRead` and `chatWrite`
- **WHEN** they send `hello`
- **THEN** the room's history holds `hello` with that participant as its sender, and their client stops sending it again

#### Scenario: Message sent before the previous one is confirmed

- **GIVEN** a participant's saving connection in a meeting that saves its chat through `websocket`
- **WHEN** a modified client of theirs sends `second` while the server is still storing `first`
- **THEN** the server ignores `second` and confirms `first`
- **AND** the history holds `second` once the client sends it again

#### Scenario: Connections on different replicas

- **GIVEN** two Meet replicas and a meeting that saves its chat through `websocket`, with `alice`'s saving connection held by replica A and `bob`'s by replica B
- **WHEN** `alice` sends `one` and, once it is confirmed, `bob` sends `two`
- **THEN** the room's history holds `one` before `two`, each once

#### Scenario: The replica holding the connection stops

- **GIVEN** two Meet replicas and a participant whose saving connection is held by replica A
- **WHEN** replica A stops and the participant sends `are you there`
- **THEN** their client opens a saving connection through replica B and sends it again without waiting 5 seconds
- **AND** the room's history holds `are you there` once

#### Scenario: Connection to the meeting lost and back

- **GIVEN** a participant in a meeting that saves its chat through `websocket`, whose network drops long enough for the media server to report them gone
- **WHEN** their connection to the meeting comes back and they send `back`
- **THEN** the room's history holds `back`

#### Scenario: Participant who never writes

- **GIVEN** a meeting of a room that saves its chat through `websocket` and a participant holding `chatRead` and `chatWrite` who reads the chat and sends nothing
- **WHEN** the meeting goes on
- **THEN** their client opens no saving connection

#### Scenario: First message opens the connection

- **GIVEN** a participant holding `chatRead` and `chatWrite` who has sent nothing in a meeting that saves its chat through `websocket`
- **WHEN** they send `first` and, later, `second`
- **THEN** the other participants see `first` at once, their client opens a saving connection and the room's history holds `first`
- **AND** `second` is stored through the same connection
