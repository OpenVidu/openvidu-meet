## MODIFIED Requirements

### Requirement: Captions display

While a participant has captions on, the meeting SHALL show the captions in a band at the bottom of their view, sized to show three lines of caption text with room around them, and the video layout SHALL shrink to leave room for the band instead of being covered by it. The sentences one audio source of a participant says in a row SHALL share one caption, starting with the participant's name in their colour; another source's words in between SHALL start a new one.

#### Scenario: Turning captions on

- **GIVEN** a participant in a meeting with captions available
- **WHEN** they click the captions button
- **THEN** the captions band appears at the bottom of their view, sized for three lines of caption text
- **AND** the video grid shrinks above it by that height

#### Scenario: Someone speaks

- **GIVEN** a participant with captions on
- **WHEN** another participant speaks
- **THEN** a caption with the speaker's name and their words appears in the band

#### Scenario: Several sentences in a row

- **GIVEN** a participant with captions on
- **WHEN** participant B says two sentences in a row and nobody else speaks in between
- **THEN** both sentences appear in one caption, in the order they were said
- **AND** B's name appears once, at the start of that caption

#### Scenario: Speakers take turns

- **GIVEN** a participant with captions on
- **WHEN** participant B says a short sentence, then participant C, then B again, each fitting on one line
- **THEN** the band shows three captions, starting with B's name, C's name and B's name

#### Scenario: Two participants speak at once

- **GIVEN** a participant with captions on
- **WHEN** participants B and C speak at the same time
- **THEN** B's words and C's words appear in separate captions, each with its speaker's name

#### Scenario: Microphone and shared tab

- **GIVEN** a participant with captions on
- **WHEN** participant B speaks while the audio of a tab B shares is also transcribed
- **THEN** B's speech and the tab's audio appear in separate captions, each starting with B's name

### Requirement: Caption lifetime

The band SHALL fill from its top line down and show at most the three most recent lines of caption text; when a new line starts beyond the third, the oldest line SHALL leave the band. A sentence still being transcribed SHALL be updated in place until its final text arrives. Every caption SHALL leave the band 5 seconds after the last caption text arrived.

#### Scenario: Someone starts speaking

- **GIVEN** a participant with captions on and no caption on screen
- **WHEN** another participant starts speaking
- **THEN** the first line of their caption appears at the top of the band
- **AND** its next lines appear below it until the band holds three lines

#### Scenario: A fourth caption arrives

- **GIVEN** three lines of captions on screen
- **WHEN** another participant starts speaking
- **THEN** their caption appears on a new line at the bottom
- **AND** the oldest line leaves the band and three lines remain

#### Scenario: A fourth line starts

- **GIVEN** three lines of captions on screen
- **WHEN** the words being said start a fourth line
- **THEN** the oldest line leaves the band and three lines remain

#### Scenario: A long sentence

- **GIVEN** a participant with captions on
- **WHEN** a speaker says a sentence longer than three lines
- **THEN** the band shows its last three lines as it is transcribed

#### Scenario: Speech settles

- **GIVEN** a sentence being transcribed while the participant speaks
- **WHEN** the final text of that sentence arrives
- **THEN** the same caption shows the final text in place of the partial one

#### Scenario: Silence

- **GIVEN** captions on screen
- **WHEN** 5 seconds pass without new caption text
- **THEN** every caption leaves the band

#### Scenario: Speech continues

- **GIVEN** captions on screen
- **WHEN** new caption text keeps arriving less than 5 seconds apart for longer than 5 seconds
- **THEN** the band keeps the most recent lines on screen
