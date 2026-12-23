## MODIFIED Requirements

### Requirement: Senders and their labels

The server SHALL store each message with the sender it authenticated, whatever the client claims: the participant whose room member token opened the saving connection. It SHALL store the display name and participant type (`user`, `identified_guest` or `anonymous`) that participant has in the meeting. A participant SHALL see their own saved messages as their own: a user or identified guest in every meeting of the room, an anonymous participant in the same meeting and the same browser tab. Other participants SHALL see an anonymous sender's messages labelled "Anonymous" next to the name in every room, saved or live. A saved message whose sender no longer has access to the room SHALL be shown with the name it was saved with and labelled "Former member", worked out when the history is served, without rewriting the stored message: an identified guest whose room member was removed, a deleted user account, or a user who is neither a member, the owner nor an administrator while the room's user access is off. A sender whose identity is a current member's never has it.

#### Scenario: Anonymous participant reloads

- **GIVEN** an anonymous participant who sent `hello` in a meeting of a room that saves its chat with `chat.history` `current_meeting`
- **WHEN** they reload the page and enter the same meeting again in the same browser tab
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

#### Scenario: Two people in two tabs of one browser

- **GIVEN** a meeting of a room that saves its chat, where anonymous `dave` sent `hello` from one tab and anonymous `erin` joined from another tab of the same browser
- **WHEN** `erin` opens the chat
- **THEN** `hello` is labelled as `dave`'s, not as her own
