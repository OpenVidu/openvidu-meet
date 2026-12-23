## ADDED Requirements

### Requirement: Broadcast format and quality in the wizard

While live broadcast is allowed and the chosen layout uses an encoding, the Live broadcast step of the console room wizard (for the users of "Console room wizard" and "Editing a room in the wizard" of `rooms`) SHALL offer the format choices of the Recording step for the room's `broadcast.encoding`, preset to its current one, and its upload note SHALL give the Mbps each destination takes at that encoding and, with destinations saved, the total. Options objects: see `rooms`.

#### Scenario: Broadcast in 1080p

- **GIVEN** a user creating a room in the advanced wizard with live broadcast allowed and one destination
- **WHEN** they choose Landscape, 1080p and 30 fps and finish
- **THEN** the room is created with `broadcast.encoding` `H264_1080P_30`

#### Scenario: Upload with two destinations

- **GIVEN** the wizard on the Live broadcast step with two destinations saved
- **WHEN** the user chooses Landscape, 1080p and 60 fps
- **THEN** the step's only upload note reads about 6.1 Mbps per destination and about 12.3 Mbps in total

## MODIFIED Requirements

### Requirement: Going live from the activity

Before the meeting goes live, the activity SHALL list the room's destinations, all chosen by default, let the participant leave any out but never change them, show the upload the chosen ones need at the room's `broadcast.encoding`, and go live to the chosen ones; while live, the upload shown SHALL follow the `encoding` the live broadcasts report. The destinations left out and those added for the meeting SHALL hold for the whole meeting entry, whatever panel opens or closes. Going live SHALL be disabled, telling why, while nobody in the meeting publishes audio or video.

#### Scenario: One destination left out

- **GIVEN** a room with destinations A and B and a moderator in its meeting
- **WHEN** the moderator unticks B and goes live
- **THEN** the meeting streams to A only

#### Scenario: Upload at 1080p

- **GIVEN** a room whose `broadcast.encoding` is `H264_1080P_60`, with two destinations
- **WHEN** a moderator in its meeting opens the Live broadcast activity
- **THEN** it shows about 12.3 Mbps of upload for both

#### Scenario: Choices kept while the panel is closed

- **GIVEN** a room with destinations A and B and a moderator in its meeting who unticks A and adds destination C for the meeting
- **WHEN** they open the chat and come back to the Live broadcast activity
- **THEN** A is still left out, C is still listed, and going live streams to B and C only

#### Scenario: Nobody publishes

- **GIVEN** a meeting where nobody publishes audio or video
- **WHEN** a moderator opens the Live broadcast activity
- **THEN** going live is disabled and the activity asks to share audio or video first
