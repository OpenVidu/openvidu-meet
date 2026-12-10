## MODIFIED Requirements

### Requirement: Delivery and display

A sent message SHALL reach, through the media server, only the participants of the meeting who hold `chatRead` when it is sent, in the order it was sent, so a participant without `chatRead` does not receive it even with a client that bypasses the interface. In a room that saves its chat (`Saving the room's chat`) it SHALL also reach the server, in that order, through the sender's saving connection (`Saving connection of a participant`). In a room that saves its chat and whose `chat.history` is not `none`, it SHALL also reach those who start holding `chatRead` while it is unconfirmed (`Messages still being saved reach those who join`). It SHALL be shown labelled with the sender's display name; the sender sees it labelled as their own. Addresses in a message SHALL be shown as links.

#### Scenario: Receiving a message

- **GIVEN** two participants in a meeting, `sender` and `receiver`
- **WHEN** `sender` sends `hello from sender`
- **THEN** `receiver` sees that message labelled `sender`
- **AND** `sender` sees it labelled as their own

#### Scenario: Several messages in a row

- **GIVEN** a participant in a meeting
- **WHEN** they send `message-1`, `message-2` and `message-3` quickly
- **THEN** every participant sees them in that order

#### Scenario: Link in a message

- **GIVEN** a participant in a meeting
- **WHEN** they send `demos.openvidu.io`
- **THEN** the message shows it as a link

#### Scenario: Participant without chatRead

- **GIVEN** a meeting with a participant whose permissions deny `chatRead`, connected with a client that bypasses the interface
- **WHEN** another participant sends a message
- **THEN** the media server does not deliver the message to that participant

#### Scenario: chatRead granted during the meeting

- **GIVEN** a participant in a meeting of a room that does not save its chat, whose `chatRead` was just granted
- **WHEN** another participant sends a message afterwards
- **THEN** the participant receives and sees it, and does not see the messages sent before the grant

### Requirement: Senders and their labels

The server SHALL store each message with the sender it authenticated, whatever the client claims: the participant whose room member token opened the saving connection. It SHALL store the display name and participant type (`user`, `identified_guest` or `anonymous`) that participant has in the meeting. A participant SHALL see their own saved messages as their own: a user or identified guest in every meeting of the room, an anonymous participant in the same meeting and the same browser. Other participants SHALL see an anonymous sender's messages labelled "Anonymous" next to the name in every room, saved or live. A saved message whose sender no longer has access to the room SHALL be shown with the name it was saved with and labelled "Former member", worked out when the history is served, without rewriting the stored message: an identified guest whose room member was removed, a deleted user account, or a user who is neither a member, the owner nor an administrator while the room's user access is off. A sender whose identity is a current member's never has it.

#### Scenario: Anonymous participant reloads

- **GIVEN** an anonymous participant who sent `hello` in a meeting of a room that saves its chat with `chat.history` `current_meeting`
- **WHEN** they reload the page and enter the same meeting again in the same browser
- **THEN** their chat panel shows `hello` labelled as their own

#### Scenario: Anonymous participant joins again from another browser

- **GIVEN** an anonymous participant `dave` who sent `hello` in a meeting of a room that saves its chat with `chat.history` `current_meeting`
- **WHEN** they enter the same meeting again through the room link from another browser
- **THEN** their chat panel shows `hello` labelled `dave` and "Anonymous", as a message of another participant

#### Scenario: Member back in a later meeting

- **GIVEN** a room member `bob` who sent `hello` in a meeting of a room with `chat.history` `all_meetings`
- **WHEN** `bob` joins the room's next meeting
- **THEN** his chat panel shows `hello` as his own

#### Scenario: Anonymous sender

- **GIVEN** an anonymous participant `sara` in a meeting of a room that does not save its chat
- **WHEN** she sends `hi`
- **THEN** the other participants see `hi` labelled `sara` and "Anonymous"

#### Scenario: Removed member

- **GIVEN** a room with `chat.history` `all_meetings` whose identified guest `diego` sent `figures soon` in an earlier meeting
- **WHEN** a room manager removes `diego` from the room's members and a participant then joins a meeting of the room
- **THEN** the chat panel shows `figures soon` labelled `diego` and "Former member"
- **AND** the stored message is unchanged

#### Scenario: Deleted user account

- **GIVEN** a room with `chat.history` `all_meetings` whose member, the user `eva`, sent `see you` in an earlier meeting
- **WHEN** an administrator deletes `eva`'s account and a participant then joins a meeting of the room
- **THEN** the chat panel shows `see you` labelled `eva` and "Former member"

#### Scenario: Owner is never a former member

- **GIVEN** a room with `chat.history` `all_meetings` whose owner sent `welcome` in an earlier meeting and is not one of its members
- **WHEN** a participant joins a meeting of the room
- **THEN** the chat panel shows `welcome` labelled with the owner's name and without "Former member"

#### Scenario: User entering through the room's user access

- **GIVEN** a room with `chat.history` `all_meetings` and user access on, where the user `ines`, not a member, sent `hello` in an earlier meeting
- **WHEN** a participant joins a meeting of the room
- **THEN** the chat panel shows `hello` labelled `ines` and without "Former member"
- **AND** once the room's user access is turned off, a participant who joins sees it labelled "Former member"

#### Scenario: Client claims another sender

- **GIVEN** a participant `mallory` in a meeting of a room that saves its chat
- **WHEN** a modified client of hers sends a message claiming it was sent by `alice`
- **THEN** the history holds the message with `mallory` as its sender

### Requirement: Saving is invisible in the meeting

What the server does to save a meeting's chat SHALL NOT show as a participant: it SHALL NOT appear in the participants panel or in `participantList`, count in `participantCount`, towards `maxParticipants` or as someone connected when `recordingStart` or `broadcastStart` checks the meeting has participants, emit `participantJoined` or `participantLeft` as a webhook or embedded event, or keep the meeting going once every participant has left. To save the chat the server SHALL join no participant to the meeting and SHALL create no LiveKit room.

#### Scenario: Participants of a meeting that saves its chat

- **GIVEN** a meeting of a room that saves its chat with two participants
- **WHEN** an integrator calls `participantList` and `meetingGet`
- **THEN** both list two participants
- **AND** no `participantJoined` webhook or embedded event is emitted beyond those two participants

#### Scenario: Recording with only the saver left

- **GIVEN** a meeting of a room that saves its chat, with recording and live broadcast enabled and a broadcast destination saved, whose participants have all left, before it ends
- **WHEN** an integrator calls `recordingStart` or `broadcastStart`
- **THEN** the server answers `409`

#### Scenario: Last free place

- **GIVEN** a room that saves its chat with `maxParticipants` 2 and one participant in its meeting
- **WHEN** a second participant joins
- **THEN** they are admitted

#### Scenario: Meeting ends as before

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** its last participant leaves
- **THEN** the meeting ends after the same wait as in a room that does not save, and `meetingEnded` is emitted once
- **AND** no `participantLeft` webhook is sent for anyone but the participants who were in it

#### Scenario: Nothing joins the meeting to save it

- **GIVEN** a meeting of a room that saves its chat, with one participant who sent `hello`
- **WHEN** LiveKit lists the participants of its room, the hidden ones included
- **THEN** it lists that participant only

### Requirement: Saving with several replicas

With several Meet replicas, each message of a meeting SHALL be stored once, whichever replicas handle the meeting. When a replica that was saving messages of a meeting stops, the others SHALL go on saving them while the meeting goes on (the browsers it served reconnect to the others), and the messages sent meanwhile SHALL be stored once their senders send them again.

#### Scenario: Two replicas, one meeting

- **GIVEN** two Meet replicas and a meeting of a room that saves its chat whose events reach both
- **WHEN** a participant sends `hello`
- **THEN** the room's history holds `hello` once

#### Scenario: The saving replica stops

- **GIVEN** two Meet replicas and a meeting of a room that saves its chat, saved through replica A
- **WHEN** replica A stops and a participant who stays in the meeting sends `are you there`
- **THEN** once its sender's client has sent it again to replica B, a participant who joins sees `are you there` in the history, once

#### Scenario: Replicas with different clocks

- **GIVEN** two Meet replicas whose clocks differ by a minute and a meeting of a room that saves its chat whose saving moves from one to the other
- **WHEN** a participant sends `one` before the move and `two` after it
- **THEN** the history holds `one` before `two`

#### Scenario: The only server restarts

- **GIVEN** one Meet server and a meeting of a room that saves its chat
- **WHEN** the server restarts and a participant who stays in the meeting sends `back`
- **THEN** once its sender's client has sent it again to the restarted server, a participant who joins sees `back` in the history, once

### Requirement: Saving connection of a participant

The client of a participant who can send SHALL open one realtime connection to have theirs saved, with their current room member token, when they send their first message of the meeting, or their first since they were given `chatWrite` again, and SHALL keep it until they leave. It SHALL reopen it when lost, on a renewed token and when their connection to the meeting comes back, and SHALL send its unconfirmed messages again, in order, once it opens. Any replica SHALL store what it receives on one, one message at a time, and confirm it on that connection; no replica holds a meeting.

#### Scenario: Message stored and confirmed

- **GIVEN** a meeting of a room that saves its chat and a participant holding `chatRead` and `chatWrite`
- **WHEN** they send `hello`
- **THEN** the room's history holds `hello` with that participant as its sender, and their client stops sending it again

#### Scenario: Message sent before the previous one is confirmed

- **GIVEN** a participant's saving connection in a meeting that saves its chat
- **WHEN** a modified client of theirs sends `second` while the server is still storing `first`
- **THEN** the server ignores `second` and confirms `first`
- **AND** the history holds `second` once the client sends it again

#### Scenario: Connections on different replicas

- **GIVEN** two Meet replicas and a meeting that saves its chat, with `alice`'s saving connection held by replica A and `bob`'s by replica B
- **WHEN** `alice` sends `one` and, once it is confirmed, `bob` sends `two`
- **THEN** the room's history holds `one` before `two`, each once

#### Scenario: The replica holding the connection stops

- **GIVEN** two Meet replicas and a participant whose saving connection is held by replica A
- **WHEN** replica A stops and the participant sends `are you there`
- **THEN** their client opens a saving connection through replica B and sends it again without waiting 5 seconds
- **AND** the room's history holds `are you there` once

#### Scenario: Connection to the meeting lost and back

- **GIVEN** a participant in a meeting that saves its chat, whose network drops long enough for the media server to report them gone
- **WHEN** their connection to the meeting comes back and they send `back`
- **THEN** the room's history holds `back`

#### Scenario: Participant who never writes

- **GIVEN** a meeting of a room that saves its chat and a participant holding `chatRead` and `chatWrite` who reads the chat and sends nothing
- **WHEN** the meeting goes on
- **THEN** their client opens no saving connection

#### Scenario: First message opens the connection

- **GIVEN** a participant holding `chatRead` and `chatWrite` who has sent nothing in a meeting that saves its chat
- **WHEN** they send `first` and, later, `second`
- **THEN** the other participants see `first` at once, their client opens a saving connection and the room's history holds `first`
- **AND** `second` is stored through the same connection

### Requirement: Who may open a saving connection

The server SHALL open a saving connection only for a participant in the meeting who holds `chatRead` and `chatWrite`, in a meeting that saves its chat. It SHALL close any other as forbidden, and SHALL close one it cannot check so that the client tries again. It SHALL store the messages of a connection under that participant and the meeting they are in.

#### Scenario: Without chatWrite

- **GIVEN** a participant in the meeting holding `chatRead` and not `chatWrite`
- **WHEN** a modified client of theirs opens a saving connection with their room member token and sends a message on it
- **THEN** the server closes the connection as forbidden and stores nothing

#### Scenario: Token of someone who is not in the meeting

- **GIVEN** a room member token of the room holding `chatRead` and `chatWrite` whose holder is not in its meeting, or with no meeting in progress
- **WHEN** a client opens a saving connection with it
- **THEN** the server closes it as forbidden

#### Scenario: Meeting that does not save through websocket

- **GIVEN** a participant holding `chatRead` and `chatWrite` in a meeting that does not save its chat or is encrypted
- **WHEN** a modified client of theirs opens a saving connection and sends a message on it
- **THEN** the server closes the connection as forbidden and stores nothing

#### Scenario: Media server unreachable when the connection opens

- **GIVEN** a participant in a meeting that saves its chat, while the server cannot connect to the media server
- **WHEN** their client opens the saving connection
- **THEN** the server closes it to be tried again, and the client opens it again later

### Requirement: A saving connection ends with the right to write

Once a participant loses `chatWrite` or `chatRead`, is kicked, leaves the meeting, or the meeting ends, the replica holding their saving connection SHALL close it as forbidden as soon as it learns of it, whichever replica handled the change. The client of a participant who can send again SHALL open a new one. The server SHALL check every saving connection again at least every 5 minutes, which ends one whose notice between replicas was lost.

#### Scenario: chatWrite revoked through another replica

- **GIVEN** two Meet replicas and an identified guest in a meeting that saves its chat, whose saving connection replica A holds
- **WHEN** replica B handles a member update that sets their `chatWrite` false
- **THEN** replica A closes their saving connection as forbidden
- **AND** a connection a modified client of theirs then opens with the token it held is closed as forbidden, and nothing it sends is stored or sent as a `chatMessageReceived` webhook

#### Scenario: Kicked participant

- **GIVEN** a participant in a meeting that saves its chat
- **WHEN** a moderator kicks them
- **THEN** the server closes their saving connection as forbidden
- **AND** a connection a modified client of theirs then opens with the token it held is closed as forbidden

#### Scenario: Participant who left

- **GIVEN** a participant in a meeting that saves its chat, whose modified client keeps its saving connection
- **WHEN** they leave the meeting
- **THEN** the server closes the connection as forbidden, and one the client then opens with the same token too

#### Scenario: Meeting ended

- **GIVEN** a meeting that saves its chat and a modified client that keeps its saving connection
- **WHEN** the meeting ends
- **THEN** the server closes the connection as forbidden
- **AND** one the client then opens with the same token is closed as forbidden, also once the room's next meeting has started without its participant

#### Scenario: chatWrite granted again

- **GIVEN** an identified guest whose `chatWrite` was revoked in a meeting that saves its chat
- **WHEN** a room manager updates the member with `chatWrite` true and they send `back`
- **THEN** the room's history holds `back`

#### Scenario: Notice lost between replicas

- **GIVEN** two Meet replicas, an identified guest whose saving connection replica A holds, and replica A's Redis subscription down
- **WHEN** replica B handles a member update that sets their `chatWrite` false
- **THEN** replica A closes the connection within 5 minutes

### Requirement: A saving connection that cannot be checked stays open

When the server cannot check an open saving connection again because Redis, MongoDB or the media server does not answer, it SHALL keep the connection open, keep storing its messages, and check it again at its next check. A loss of the right to write during that time (see `A saving connection ends with the right to write`) SHALL close the connection at the first check that can be done.

#### Scenario: Redis unreachable during a meeting

- **GIVEN** a participant with an open saving connection in a meeting that saves its chat
- **WHEN** Redis stops answering for longer than the time between two checks and they send `hello`
- **THEN** the connection stays open and the room's history holds `hello`

#### Scenario: Check possible again

- **GIVEN** a modified client that kept its saving connection while Redis did not answer, and whose participant left the meeting meanwhile
- **WHEN** Redis answers again
- **THEN** the server closes the connection as forbidden within 5 minutes

### Requirement: A stored copy is not compared with the delivered message

The server SHALL store the text the sender's browser sends it without comparing it with what the media server delivered: a modified client of a participant holding `chatRead` and `chatWrite` in the meeting MAY store, under its own participant, a message the others did not receive or received with another text. `chatMessageReceived` SHALL be sent for it, and `Saving the room's chat` and `Senders and their labels` SHALL hold.

#### Scenario: Copy that was never delivered

- **GIVEN** a participant `mallory` holding `chatRead` and `chatWrite` in a meeting that saves its chat
- **WHEN** a modified client of hers sends `only stored` on its saving connection and to no participant
- **THEN** no participant in the meeting receives it, the room's history holds it with `mallory` as its sender, and one `chatMessageReceived` webhook is delivered for it

#### Scenario: Copy claiming another sender

- **GIVEN** a participant `mallory` in a meeting that saves its chat
- **WHEN** a modified client of hers sends on its saving connection a message claiming it was sent by `alice`
- **THEN** the history holds the message with `mallory` as its sender

### Requirement: Saving connection that cannot open

While a participant's browser cannot open its saving connection, the meeting and its live chat SHALL go on, the participant SHALL see no error, and their messages SHALL stay unconfirmed and be stored once the connection opens. After three failed attempts in a row the browser console SHALL show, once per meeting, a warning naming the address it could not reach.

#### Scenario: Network that blocks the connection

- **GIVEN** a participant in a meeting that saves its chat, whose network blocks WebSocket connections to Meet
- **WHEN** they send `hello`
- **THEN** the other participants see `hello` at once and the sender sees no error
- **AND** the browser console shows a warning naming the address of the connection
- **AND** the room's history does not hold `hello`

#### Scenario: Connection opens later

- **GIVEN** a participant who sent `hello` in a meeting that saves its chat while their network blocked WebSocket connections to Meet
- **WHEN** the network lets the connection open and they stay in the meeting
- **THEN** the room's history holds `hello`, once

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

- **GIVEN** two Meet replicas, a meeting that saves its chat and a modified client that holds a saving connection of the same participant on each replica
- **WHEN** it sends each replica 30 different messages, one every 10 milliseconds
- **THEN** each replica stores at most 20 of them, plus 5 for each second the sending lasted

### Requirement: A saving connection that does not answer

A participant's client SHALL take a saving connection for lost when, 5 seconds after it opened, the server has not announced it is ready, or when, 5 seconds after a message was sent on it, the server has not confirmed that message. It SHALL then reopen it as it does with one that cannot open, waiting longer after each attempt in a row that fails, and send its unconfirmed messages again once it opens.

#### Scenario: Connection that opens and stays silent

- **GIVEN** a participant in a meeting that saves its chat, whose saving connection opens through a replica that stopped answering
- **WHEN** they send `hello` and 5 seconds pass without the connection being ready
- **THEN** their client closes it and opens another one, and the room's history holds `hello`, once, when a replica that answers takes it

#### Scenario: Message that is not confirmed

- **GIVEN** a participant with an open saving connection whose replica stops answering without closing it
- **WHEN** they send `are you there` and 5 seconds pass without its confirmation
- **THEN** their client opens another saving connection and sends `are you there` again
- **AND** the room's history holds it once

#### Scenario: Storage down for longer

- **GIVEN** a meeting that saves its chat whose server cannot store messages for a minute
- **WHEN** a participant sends `still here` during that minute
- **THEN** their client reopens the saving connection after 5 seconds without confirmation and then waits longer before each new attempt
- **AND** the room's history holds `still here`, once, after storage is back

## REMOVED Requirements

### Requirement: Save transport of a meeting

**Reason**: Every meeting that saves its chat saves it through its participants' saving connections: there is no transport to choose.

**Migration**: None: the meetings that saved through `participant` never reached a release.

### Requirement: Requirements hold with both save transports

**Reason**: There is one way to save the chat, so every requirement holds for it without naming it.

**Migration**: None.

### Requirement: Saving is marked as an internal OpenVidu service

**Reason**: The server no longer joins a participant to a meeting to save its chat, nor creates a LiveKit room for it; `Saving is invisible in the meeting` states that nothing joins.

**Migration**: None: nothing is left for the OpenVidu analytics or the OpenVidu Dashboard to leave out.

### Requirement: The saving participant does not return by itself

**Reason**: There is no saving participant.

**Migration**: None.
