# Appearance Specification

## Purpose

The rooms appearance configuration holds one custom theme, a light or dark base and five colors, that applies to the meetings of every room of the deployment, so a deployment can carry its organization's brand. Admins set it from the console; participants see it on the join screen and in the meeting, on every embedding mode.

Surfaces: internal REST API `configGetRoomsAppearance` and `configUpdateRoomsAppearance` (`/internal-api/v1/config/rooms/appearance`, `meet-ce/backend/openapi/config/`), the console Configuration page, the join screen and the meeting. Documented in openvidu.io `docs/meet/features/rooms/management.md` (Room Appearance).

## Requirements

### Requirement: One deployment-wide theme
Meet SHALL hold one appearance configuration for the whole deployment, applied to the meetings of every room. It SHALL not be part of a room's `config` (see `room-config`) and SHALL not be exposed through the public REST API.

#### Scenario: Every room shares the theme
- **GIVEN** an enabled custom theme with a dark base
- **WHEN** participants open meetings in two different rooms
- **THEN** both meetings use the dark base and the theme's colors

### Requirement: No theme by default

A deployment SHALL start with no custom theme: `configGetRoomsAppearance` SHALL return `{ "appearance": { "themes": [] } }` until an admin saves one, and meetings SHALL use Meet's default look.

#### Scenario: Fresh deployment

- **GIVEN** a deployment where no theme was ever saved
- **WHEN** a client calls `configGetRoomsAppearance`
- **THEN** the server answers `200` with an empty `themes` list

### Requirement: Reading the configuration needs no credential

`configGetRoomsAppearance` (`GET /internal-api/v1/config/rooms/appearance`) SHALL answer any caller without a credential, because the join screen reads it before any session exists.

#### Scenario: Anonymous read

- **WHEN** a browser without any token calls `configGetRoomsAppearance`
- **THEN** the server answers `200` with the stored configuration

### Requirement: Only admins update the configuration

`configUpdateRoomsAppearance` (`PUT /internal-api/v1/config/rooms/appearance`) SHALL accept only an access token of a user with role `admin`. A user with another role SHALL get `403`; the API key or no credential SHALL get `401`.

#### Scenario: Admin updates the theme

- **WHEN** an admin calls `configUpdateRoomsAppearance` with a valid theme
- **THEN** the server answers `200` with the stored configuration

#### Scenario: Room manager is refused

- **WHEN** a `room_manager` calls `configUpdateRoomsAppearance`
- **THEN** the server answers `403`

#### Scenario: API key is not accepted

- **WHEN** a client calls `configUpdateRoomsAppearance` with the API key
- **THEN** the server answers `401`

### Requirement: Exactly one theme

`configUpdateRoomsAppearance` SHALL require `appearance.themes` to hold exactly one theme and SHALL answer `422` to an empty list, to more than one theme, or to an `appearance` or `themes` of the wrong type.

#### Scenario: Two themes

- **WHEN** an admin sends two themes
- **THEN** the server answers `422` and the stored configuration is unchanged

#### Scenario: Empty list

- **WHEN** an admin sends `{ "appearance": { "themes": [] } }`
- **THEN** the server answers `422`

### Requirement: Theme validation
A theme SHALL have a `name` of 1 to 50 letters, digits, hyphens or underscores, a boolean `enabled` and a `baseTheme` of `light` or `dark`; each of `backgroundColor`, `primaryColor`, `secondaryColor`, `accentColor` and `surfaceColor` is optional and SHALL be a hex color `#RGB`, `#RGBA`, `#RRGGBB` or `#RRGGBBAA`. Any violation SHALL get `422`; a malformed JSON body SHALL get `400`.

#### Scenario: Name with a space
- **WHEN** an admin sends a theme named `my theme`
- **THEN** the server answers `422`

#### Scenario: Color with alpha
- **WHEN** an admin sends `primaryColor` `#1976d2cc`
- **THEN** the server stores it and answers `200`

#### Scenario: Invalid color
- **WHEN** an admin sends `backgroundColor` `red`
- **THEN** the server answers `422`

#### Scenario: Missing base theme
- **WHEN** an admin sends a theme without `baseTheme`
- **THEN** the server answers `422`

### Requirement: Update replaces the theme and keeps omitted colors

`configUpdateRoomsAppearance` SHALL replace the stored theme's `name`, `enabled` and `baseTheme`, and each color the request omits SHALL keep the value of the stored theme. The response and later reads SHALL return the resulting configuration.

#### Scenario: Omitted color kept

- **GIVEN** a stored theme with `backgroundColor` `#ffffff` and `primaryColor` `#1976d2`
- **WHEN** an admin updates it with a dark base and only `primaryColor` `#bb86fc`
- **THEN** `configGetRoomsAppearance` returns the dark base, `primaryColor` `#bb86fc` and `backgroundColor` `#ffffff`

### Requirement: Enabled theme styles the meeting
While the stored theme is `enabled`, the join screen and the meeting SHALL use its base theme and its colors: `backgroundColor` for the meeting background, `primaryColor` for the main controls, `secondaryColor` for logos, icons and borders, `accentColor` for active and highlighted items, and `surfaceColor` for panels and dialogs. A color the theme does not set SHALL keep the base theme's default.

#### Scenario: Branded meeting
- **GIVEN** an enabled theme with a light base and `primaryColor` `#e30613`
- **WHEN** a participant opens a meeting
- **THEN** the join screen and the meeting are light with red main controls

#### Scenario: Embedded meeting
- **GIVEN** an enabled theme
- **WHEN** a host application embeds a meeting with the webcomponent or an iframe
- **THEN** the embedded meeting uses the theme

### Requirement: Theme overrides the participant's preference
While the stored theme is `enabled`, the meeting SHALL use its base theme over the participant's own light or dark preference, SHALL hide the meeting's theme selector, and SHALL leave the participant's stored preference unchanged.

#### Scenario: Participant prefers dark
- **GIVEN** a participant whose stored preference is dark
- **AND** an enabled theme with a light base
- **WHEN** they open a meeting
- **THEN** the meeting is light and offers no theme selector
- **AND** their stored preference is still dark

### Requirement: Disabled theme leaves the default look
While no theme is stored or the stored theme is not `enabled`, the meeting SHALL use the participant's light or dark preference with Meet's default colors and SHALL offer its theme selector. A disabled theme SHALL stay stored, so enabling it again restores its colors.

#### Scenario: Theme switched off
- **GIVEN** a stored theme with `enabled` `false`
- **WHEN** a participant opens a meeting
- **THEN** the meeting uses their own theme preference and the default colors
- **AND** the settings offer the theme selector

### Requirement: Theme applied when the meeting loads
The meeting SHALL read the appearance configuration when the participant's page loads. A participant who opens a meeting after a change SHALL see it; a participant already in a meeting SHALL keep the previous look until the page is reloaded.

#### Scenario: Change during a meeting
- **GIVEN** a participant in a meeting
- **WHEN** an admin enables a new theme
- **THEN** the participant's meeting keeps its previous look
- **AND** a participant joining afterwards sees the new theme

### Requirement: Console configuration page

The console Configuration page, reachable by users with role `admin` only (see `console`), SHALL show the stored theme with a switch to use a custom design. While the switch is on it SHALL show a choice between a light and a dark base, named in the console's language, and one control per color (meeting background, main controls, secondary elements, highlights and accents, panels and dialogs) with its name, its description, a color picker and a hexadecimal field, each showing the base theme's default until the admin sets a color.

#### Scenario: Nothing stored yet

- **GIVEN** a deployment with no stored theme
- **WHEN** an admin opens the Configuration page
- **THEN** the custom design switch is off
- **AND** turning it on shows the light base with the default light colors

#### Scenario: Base named in the console's language

- **GIVEN** an admin whose console language is Spanish
- **WHEN** they turn the custom design on
- **THEN** the two base choices are named in Spanish

### Requirement: Saving from the console stores a complete theme

Saving from the Configuration page SHALL store one theme named `default` with the chosen base theme, the switch state and all five colors, filling every color the admin did not pick with the base theme's default, and SHALL confirm the save or report its failure. The save action SHALL stay disabled until the form differs from the stored theme, while a color is invalid and while a save is in flight. While a save is in flight, whether from the save action or from turning the switch off, the switch, the base choice, the color controls and the reset action SHALL not accept changes. A failed save SHALL keep the form as the admin left it.

#### Scenario: Only one color picked

- **GIVEN** an admin turns the custom design on, keeps the light base and picks only the main controls color
- **WHEN** they save
- **THEN** the stored theme is `default`, enabled, with the picked main controls color and the light defaults for the other four colors
- **AND** a confirmation is shown

#### Scenario: Save pressed twice

- **GIVEN** an admin changed a color
- **WHEN** they press save twice before the server answers
- **THEN** one `configUpdateRoomsAppearance` request is sent
- **AND** the switch and the color controls are disabled until the server answers

#### Scenario: Save fails

- **GIVEN** an admin changed two colors
- **WHEN** they save and the server answers with an error
- **THEN** the failure is reported and both colors keep the values the admin set
- **AND** the save action is enabled again

### Requirement: Turning the custom design off saves at once

Turning off the switch of a stored enabled theme SHALL save immediately the stored theme with `enabled` `false`, discarding unsaved edits, without pressing save. When that save fails, the switch SHALL return to on, the form SHALL show the stored theme and the failure SHALL be reported.

#### Scenario: Admin switches the theme off

- **GIVEN** a stored enabled theme
- **WHEN** an admin turns the custom design switch off
- **THEN** the stored theme becomes disabled with its colors kept

#### Scenario: Switching off fails

- **GIVEN** a stored enabled theme
- **WHEN** an admin turns the custom design switch off and the server answers with an error
- **THEN** the switch is on again with the colors of the stored theme
- **AND** the failure is reported

### Requirement: Changing the base theme in the console

Changing the base theme on the Configuration page SHALL replace each color still equal to the previous base's default with the new base's default, and SHALL keep every color the admin customized. A field with an invalid value SHALL count as customized and keep what the admin typed.

#### Scenario: From light to dark

- **GIVEN** a form with a light base, a custom main controls color and the other colors at their light defaults
- **WHEN** the admin selects the dark base
- **THEN** the main controls color is kept and the other four colors switch to the dark defaults

#### Scenario: Invalid value kept

- **GIVEN** a light base and a color field where the admin typed `red`
- **WHEN** the admin selects the dark base
- **THEN** that field still shows `red`, marked as invalid

### Requirement: Resetting colors in the console

The Configuration page SHALL offer to reset the colors, which SHALL restore the colors of the stored theme, and the default of the selected base for each color the stored theme does not set. That action SHALL be disabled while every field already holds those values; a field with an invalid value SHALL enable it.

#### Scenario: Undo unsaved color edits

- **GIVEN** an admin changed two colors without saving
- **WHEN** they press reset colors
- **THEN** both colors return to the stored values and the reset action becomes disabled

#### Scenario: Reset clears an invalid value

- **GIVEN** a stored theme and a color field where the admin typed `red`
- **WHEN** they press reset colors
- **THEN** the field shows the stored color, is no longer marked as invalid and the reset action becomes disabled

#### Scenario: Reset with nothing stored

- **GIVEN** no stored theme, the dark base selected and one color changed
- **WHEN** the admin presses reset colors
- **THEN** the five colors are the dark defaults

### Requirement: Colors typed as hexadecimal

The hexadecimal field of a color on the Configuration page SHALL accept the forms `configUpdateRoomsAppearance` accepts: `#RGB`, `#RGBA`, `#RRGGBB` and `#RRGGBBAA`. A valid value SHALL become the color of the form as it is typed. Any other value, an empty field included, SHALL mark the field as invalid. A color picked with the picker SHALL be written in the field as `#RRGGBB`.

#### Scenario: Brand color typed

- **WHEN** an admin types `#e30613` in the field of the main controls color
- **THEN** the swatch of that color shows it and the save action is enabled

#### Scenario: Color with transparency

- **WHEN** an admin types `#1976d2cc` in a field and saves
- **THEN** the stored theme holds `#1976d2cc` for that color

#### Scenario: Invalid value

- **WHEN** an admin types `red` in a field
- **THEN** the field is marked as invalid and the save action is disabled

#### Scenario: Color picked with the picker

- **WHEN** an admin picks a color with the picker of the highlights and accents color
- **THEN** its field shows the picked color as `#RRGGBB`

### Requirement: Live preview of the theme

While the custom design switch is on, the Configuration page SHALL show a preview of a meeting drawn with the base theme and the five colors of the form, and SHALL update it on every change to them, before anything is saved. Each color SHALL paint in the preview what it paints in the meeting (see `Enabled theme styles the meeting`). A color whose field is invalid SHALL keep its last valid value in the preview.

#### Scenario: Color changed

- **GIVEN** the custom design switch is on
- **WHEN** an admin sets the meeting background color to `#101828`
- **THEN** the background of the preview is `#101828` without saving

#### Scenario: Every color is visible

- **GIVEN** a form with five different colors
- **WHEN** the admin looks at the preview
- **THEN** the background, the main controls, the secondary elements, the highlighted items and the panel each show their own color

#### Scenario: Base changed

- **GIVEN** a light base with no color changed
- **WHEN** the admin selects the dark base
- **THEN** the preview shows the dark defaults

### Requirement: Stored theme that cannot be read

When the Configuration page cannot read the appearance configuration, it SHALL show an error with a retry action in place of the switch and the form, so that nothing can be saved over the stored theme. Retrying SHALL read the configuration again and show the page once it is read.

#### Scenario: Read fails, then works

- **GIVEN** `configGetRoomsAppearance` answers with an error
- **WHEN** an admin opens the Configuration page
- **THEN** the page shows an error and a retry action, and no switch, form or save action
- **AND** pressing retry once the server answers shows the stored theme
