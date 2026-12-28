## MODIFIED Requirements

### Requirement: Tiles

Each tile SHALL show the participant's name, and a screen share tile SHALL add "(your screen)" for the sharer and "(screen)" for everyone else. The floating own video SHALL show the name and its resize marks only while it is pointed at or has the keyboard focus, and always on a touch screen. A camera SHALL fill its tile while a shared screen SHALL be shown whole, the viewer's own camera SHALL be mirrored for them, and a speaking participant's tile SHALL be highlighted. A tile's controls SHALL appear when the pointer moves over it and hide 2 seconds after it stops.

#### Scenario: Own screen share

- **GIVEN** participant A sharing their screen with participant B
- **WHEN** both look at the screen share tile
- **THEN** A sees it labelled as their screen
- **AND** B sees it labelled as A's screen

#### Scenario: Tile controls

- **GIVEN** a participant hovering a tile
- **WHEN** the pointer rests outside the controls for 2 seconds
- **THEN** the tile controls hide

#### Scenario: Name of the floating own video

- **GIVEN** a floating own video on a device with a mouse
- **WHEN** the pointer is not over it and it does not have the keyboard focus
- **THEN** neither its name nor its resize marks are shown

### Requirement: Own video floats while others are present

When the first remote participant joins, or when the participant joins a meeting where others already are, their own camera SHALL float over the layout at its remembered corner, the bottom-right one by default, unless they chose to dock it in an earlier meeting. When the last remote participant leaves, it SHALL dock back into the grid, but not while the meeting is reconnecting, and a full reconnect SHALL keep it floating where it was.

#### Scenario: First remote participant joins

- **GIVEN** a participant alone in a meeting, who never moved or docked their video
- **WHEN** another participant joins
- **THEN** their own video floats at the bottom-right corner of the layout

#### Scenario: Last remote participant leaves

- **GIVEN** a participant whose own video floats
- **WHEN** the last remote participant leaves
- **THEN** their own video is back in the grid

#### Scenario: Docked choice remembered

- **GIVEN** a participant who docked their own video in an earlier meeting in the same browser
- **WHEN** another participant joins their meeting
- **THEN** their own video stays in the grid

### Requirement: Moving and resizing the floating video

The floating own video SHALL be draggable across the meeting area and, when released, SHALL rest at the nearest corner of the layout, 12 px from both of its edges and above the captions band. It SHALL start at 16% of the layout's width, from 160 to 280 px, and SHALL be resizable from any of its corners keeping its aspect ratio, from 160 px wide up to 90% of the layout's width and never taller than the layout less its two margins. Floating it SHALL NOT change the room the grid takes.

#### Scenario: Released over another participant

- **GIVEN** a floating own video at the bottom-right corner
- **WHEN** the participant drags it over the middle of a tile in the upper left of the layout and releases it
- **THEN** it rests at the top-left corner of the layout

#### Scenario: Default size

- **GIVEN** a participant who never resized their floating video
- **WHEN** it floats in a layout 1425 px wide
- **THEN** it is 228 px wide
- **AND** it is 160 px wide in a layout 400 px wide

#### Scenario: Resizing

- **GIVEN** a floating own video in a layout high enough for it
- **WHEN** the participant drags one of its corners outwards past 90% of the layout's width
- **THEN** the video grows keeping its aspect ratio and stops at 90% of the layout's width

#### Scenario: Over the captions

- **GIVEN** a participant with captions on and their own video floating
- **WHEN** they release the video over the captions band at the right of the meeting area
- **THEN** the video rests at the bottom-right corner of the layout, above the captions

### Requirement: The floating video stays reachable

The floating own video SHALL stay entirely inside the layout, at its corner, when a side panel opens or closes, when the captions band shows or hides and when the window is resized. A size that does not fit the layout SHALL be reduced to the largest that fits and SHALL come back when there is room again.

#### Scenario: Window shrinks

- **GIVEN** a floating own video at the bottom-right corner
- **WHEN** the browser window shrinks
- **THEN** the video is at the new bottom-right corner, fully visible

#### Scenario: Panel opens

- **GIVEN** a floating own video at the right edge
- **WHEN** the participant opens the chat panel beside the grid
- **THEN** the video moves left so the panel does not cover it

#### Scenario: Size that does not fit

- **GIVEN** a floating own video enlarged to 800 px
- **WHEN** the window shrinks until it does not fit and then grows back
- **THEN** the video is reduced to fit, and is 800 px wide again

## ADDED Requirements

### Requirement: Floating video corner and size remembered

The corner and the size the participant gave their floating own video SHALL be remembered per browser and used the next time it floats. Docking it from its float button or from Your video SHALL forget both, so that floating it again brings back the default corner and size; docking because it was pinned or because the last remote participant left SHALL keep them. A size reduced to fit SHALL NOT replace the remembered one, and a video that was only moved SHALL keep the default size.

#### Scenario: Next meeting

- **GIVEN** a participant who moved their floating video to the top-left corner and enlarged it
- **WHEN** they join another meeting with others in the same browser
- **THEN** their video floats at the top-left corner with that size

#### Scenario: Docked by hand

- **GIVEN** a participant who moved and enlarged their floating video
- **WHEN** they dock it with its button and float it again
- **THEN** it floats at the bottom-right corner with its default size

#### Scenario: Docked by pinning it

- **GIVEN** a participant who moved and enlarged their floating video
- **WHEN** they pin it, unpin it and float it again
- **THEN** it floats at the corner and with the size they gave it

### Requirement: Floating video with the keyboard

The floating own video SHALL be reachable with the Tab key and SHALL tell a screen reader what it is and how to move it. While it or one of its controls has the keyboard focus, its controls SHALL be shown and reachable with Tab, and each arrow key SHALL move it to the corner on that side. Focus taken by a click or a drag SHALL NOT keep the controls shown.

#### Scenario: Moving with the arrows

- **GIVEN** a floating own video at the bottom-right corner that has the keyboard focus
- **WHEN** the participant presses the left arrow and then the up arrow
- **THEN** it rests at the top-left corner

#### Scenario: Docking without a mouse

- **GIVEN** a floating own video that has the keyboard focus
- **WHEN** the participant tabs to its dock button and presses Enter
- **THEN** their own video is back in the grid
