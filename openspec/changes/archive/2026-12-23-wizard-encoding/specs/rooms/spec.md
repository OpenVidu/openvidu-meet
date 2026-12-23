## ADDED Requirements

### Requirement: Recording format and quality in the wizard

While recording is allowed and the chosen layout uses an encoding, the Recording step of the console room wizard (for the users of "Console room wizard" and "Editing a room in the wizard") SHALL offer the orientation (landscape or portrait), the resolution (720p or 1080p) and the frame rate (30 or 60 fps) that together name the room's `recording.encoding` preset (see `room-config`), preset to the room's current one, and SHALL show about how much storage an hour of recording takes with it.

#### Scenario: Vertical recording

- **GIVEN** a user creating a room in the advanced wizard, on the Recording step
- **WHEN** they choose Portrait, 1080p and 60 fps and finish
- **THEN** the room is created with `recording.encoding` `PORTRAIT_H264_1080P_60`

#### Scenario: Defaults of a new room

- **GIVEN** a user who opened the advanced wizard
- **WHEN** they open the Recording step
- **THEN** Landscape, 720p and 30 fps are selected and the step reads about 1.3 GB per hour

#### Scenario: Room edited with its preset

- **GIVEN** a room whose `recording.encoding` is `H264_1080P_30`
- **WHEN** its owner opens it in the wizard, on the Recording step
- **THEN** Landscape, 1080p and 30 fps are selected

### Requirement: Custom encoding in the wizard

When a room's `recording.encoding` or `broadcast.encoding` is an encoding options object, the console room wizard (for the users of "Editing a room in the wizard") SHALL show its video and audio values read-only in place of the choices, SHALL keep it unchanged when the room is saved, and SHALL offer to use a preset instead, which shows the choices set to the closest preset and saves that preset.

#### Scenario: Custom encoding kept

- **GIVEN** a room whose `recording.encoding` is an options object of 1920×1080 at 25 fps
- **WHEN** its owner opens it in the wizard, opens the Recording step, turns chat off on the Meeting step and saves
- **THEN** the Recording step showed those values read-only and the room keeps the same `recording.encoding` object

#### Scenario: Custom broadcast encoding kept

- **GIVEN** a room with live broadcast allowed and one destination, whose `broadcast.encoding` is an options object of 1920×1080 at 25 fps with 5000 kbps of video and 128 kbps of audio
- **WHEN** its owner opens the Live broadcast step in the wizard and saves
- **THEN** the step showed those values read-only and about 5.1 Mbps of upload, and the room keeps the same `broadcast.encoding` object

#### Scenario: Custom encoding replaced by a preset

- **GIVEN** a room whose `recording.encoding` is an options object of 1920×1080 at 25 fps
- **WHEN** its owner chooses to use a preset instead and saves without changing the choices
- **THEN** the choices showed Landscape, 1080p and 30 fps and the room's `recording.encoding` is `H264_1080P_30`

## MODIFIED Requirements

### Requirement: Wizard step overview

The console room wizard SHALL show its users (see "Console room wizard") a short summary of each step's current settings, or the reason of its validation warning while it has one, and SHALL let them open any step from that overview. The Recording and Live broadcast summaries SHALL, while the feature is on and its layout uses an encoding, name the format when it is not `H264_720P_30` (the orientation only when portrait, as in "1080p 30 fps" or "Portrait 720p 60 fps"), or "Custom" for an encoding options object. On narrow screens the overview SHALL open from the wizard's progress header. The wizard content SHALL scroll with the page, each step SHALL open at its top, and the actions SHALL stay visible at the bottom of the screen.

#### Scenario: Summaries of a new room

- **GIVEN** a user who opened the advanced wizard and changed nothing
- **WHEN** they look at the step overview
- **THEN** Meeting reads "No participant limit · No time limit", Recording "On · Manually · Grid Layout", Live broadcast "Off" and Room Access "Moderator and speaker links"

#### Scenario: Summary names a format

- **GIVEN** the wizard on the Recording step
- **WHEN** the user chooses Portrait, 720p and 60 fps
- **THEN** the Recording step of the overview reads "On · Manually · Grid Layout · Portrait 720p 60 fps"

#### Scenario: Summary follows the form

- **GIVEN** the wizard on the Meeting step
- **WHEN** the user sets the participant limit to 10 and the duration limit to 60 minutes
- **THEN** the Meeting step of the overview reads "Up to 10 people · 60 min"

#### Scenario: Locked room summary

- **GIVEN** the wizard on the Room Access step
- **WHEN** the user locks the room and disables the anonymous moderator link
- **THEN** the Room Access step of the overview reads "Locked · Speaker link"

#### Scenario: Warning replaces the summary

- **GIVEN** the wizard with participant limit 1
- **WHEN** the user picks the trigger "Second participant joins"
- **THEN** the Meeting and Recording steps of the overview show a warning and the reason "Trigger unreachable" in place of their summaries

#### Scenario: Live broadcast without a destination

- **WHEN** the user allows live broadcast and saves no destination
- **THEN** the Live broadcast step of the overview shows a warning and the reason "Add a destination"

#### Scenario: Other invalid fields

- **WHEN** the user types 31 as participant limit
- **THEN** the Meeting step of the overview shows a warning and the reason "Invalid fields"
- **AND** while the recording trigger is also unreachable, the reason shown is "Trigger unreachable"

#### Scenario: Overview on a phone

- **GIVEN** the wizard open on a screen 390 pixels wide
- **WHEN** the user taps the "Step 3 of 4" header
- **THEN** a sheet lists the four steps with their summaries, and choosing one opens that step at its top

#### Scenario: Actions on a long step

- **GIVEN** the wizard on the Meeting step
- **WHEN** the user scrolls the page to its end and opens the Recording step
- **THEN** the Previous and Next actions stayed visible at the bottom of the screen and the Recording step opens at its top
