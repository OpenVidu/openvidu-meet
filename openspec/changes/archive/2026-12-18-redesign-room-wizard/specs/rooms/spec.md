## ADDED Requirements

### Requirement: Wizard step overview

The console room wizard SHALL show its users (see "Console room wizard") a short summary of each step's current settings, or the reason of its validation warning while it has one, and SHALL let them open any step from that overview. On narrow screens the overview SHALL open from the wizard's progress header. The wizard content SHALL scroll with the page, each step SHALL open at its top, and the actions SHALL stay visible at the bottom of the screen.

#### Scenario: Summaries of a new room

- **GIVEN** a user who opened the advanced wizard and changed nothing
- **WHEN** they look at the step overview
- **THEN** Meeting reads "No participant limit · No time limit", Recording "On · Manually · Grid Layout", Live broadcast "Off" and Room Access "Moderator and speaker links"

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

### Requirement: Save and Finish in the wizard

The console room wizard SHALL offer, on every step but the last, a "Save and Finish" action that creates the room, or saves the edited room, with the values entered so far and the defaults of the steps not visited (the room's current settings when editing), exactly as finishing on the last step would. It SHALL be disabled whenever finishing is blocked (see "Wizard validation").

#### Scenario: Creating from the Recording step

- **GIVEN** a user creating a room in the advanced wizard who turned recording off on the Recording step
- **WHEN** they choose "Save and Finish" there
- **THEN** the room is created with recording disabled and the default access settings, and the browser opens the room's join screen

#### Scenario: Saving an edit from the Meeting step

- **GIVEN** an idle room open in the wizard in edit mode
- **WHEN** its owner turns chat off on the Meeting step and chooses "Save and Finish"
- **THEN** the room detail page opens and the room's `chat.enabled` is `false`

#### Scenario: Blocked like Finish

- **GIVEN** the wizard with participant limit 31
- **WHEN** the user looks at the actions of any step
- **THEN** "Save and Finish" is disabled

#### Scenario: Last step

- **WHEN** the user opens the Room Access step
- **THEN** "Save and Finish" is not shown and the finish action is

### Requirement: Blocked wizard actions name their reason

While the finish action or "Save and Finish" of the console room wizard is disabled, the wizard SHALL show next to them the reason that blocks them, the first by the precedence of "Wizard step overview", as a link that opens the step concerned and puts the focus on the control that resolves it.

#### Scenario: Blocked action names its reason

- **GIVEN** a user creating a room who allowed live broadcast and saved no destination
- **WHEN** they open the Room Access step
- **THEN** Finish is disabled and the action bar reads "Live broadcast needs a destination. Add one"
- **AND** following that link opens the Live broadcast step with the focus on "Add destination"

### Requirement: Recording trigger choice in the wizard

The Recording step of the console room wizard SHALL show every recording trigger (manually, and each `autoStart` mode of `room-config`) as an option with its description, all visible at once, the selected one marked.

#### Scenario: Choosing a trigger

- **GIVEN** the wizard on the Recording step with recording allowed
- **WHEN** the user selects "A moderator joins"
- **THEN** that option is marked as selected, the others are not, and the created room's `recording.autoStart` is `when_moderator_joins`

## MODIFIED Requirements

### Requirement: Console room wizard

The console SHALL let `admin` and `room_manager` users create a room either by name only or through a wizard with the steps Meeting, Recording, Live broadcast and Room Access, and SHALL take the user into the new room's join screen once it is created. The wizard header SHALL hold the room's own settings, its name and its auto-deletion date with the auto-deletion policies, editable from any step while creating and shown read-only while editing. A failed creation SHALL keep the wizard and its input and show the server's message. Every wizard session SHALL start from the defaults, never from an abandoned one.

#### Scenario: Basic creation

- **GIVEN** a `room_manager` user on the Rooms page
- **WHEN** they create a room giving only its name
- **THEN** the room is created with the default settings and the browser opens the room's join screen

#### Scenario: Room settings in the header

- **GIVEN** a user creating a room in the advanced wizard, on the Recording step
- **WHEN** they rename the room "Product Team" in the header and set its auto-deletion to a date two days ahead with the policy to keep the recordings
- **THEN** the header reads "Product Team" and the deletion date, and the room is created with that name, that `autoDeletionDate` and `autoDeletionPolicy.withRecordings` `close`

#### Scenario: Failed creation keeps the input

- **GIVEN** a user filling the advanced wizard
- **WHEN** the server rejects the creation
- **THEN** the wizard stays open with every value as entered and shows the server's message

#### Scenario: Members added in the wizard

- **GIVEN** a user who added room members in the Room Access step
- **WHEN** the room is created and one member cannot be added
- **THEN** the room is created and a warning names the members that failed (see `room-members`)
