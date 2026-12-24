# Spec Delta

## MODIFIED Requirements

### Requirement: Console room detail page

The console SHALL open a room's detail page only for a user the server lets read the room, redirecting anyone else to the Rooms page. The page SHALL show the room id (copyable), owner, creation date, auto-deletion state and status with the same actions as the list, a Recordings tab that lists the room's recordings only when the user holds `recordingList` in the room (see `recordings`), and, only for users who manage the room, a Room Members tab (see `room-members`) and a Shared files tab (see `chat-files`).

#### Scenario: Member without recording access

- **GIVEN** a `room_member` user who is a member of a room without `recordingList`
- **WHEN** they open the room's detail page
- **THEN** the Recordings tab says they have no access to the recordings instead of listing them
- **AND** no Room Members tab and no Shared files tab are shown

#### Scenario: Room not readable

- **GIVEN** a `room_member` user who has no access to a room
- **WHEN** they open that room's detail URL
- **THEN** the console redirects to the Rooms page

#### Scenario: Owner of the room

- **GIVEN** a `room_manager` user who owns a room
- **WHEN** they open the room's detail page
- **THEN** the Recordings, Room Members and Shared files tabs are shown
