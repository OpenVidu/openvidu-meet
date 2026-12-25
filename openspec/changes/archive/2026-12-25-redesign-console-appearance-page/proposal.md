# Proposal

## Decisions

All taken by the user on 2026-12-25.

1. Scope of the redesign, among "full redesign", "redesign without a preview" and "visual retouch only": the full redesign. The light or dark base becomes two visual choices instead of a drop-down, each color shows its swatch, its description and a hexadecimal field, and the page shows a live preview of the meeting with the chosen colors.
2. What the hexadecimal field accepts, among "the four forms the API accepts" and "`#RRGGBB` only": the four forms of `configUpdateRoomsAppearance` (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`). An invalid value marks the field and blocks saving. The browser's picker has no transparency, so a color picked with it is opaque.
3. What the page shows when the stored theme cannot be read, among "an error with a retry action" and "as today, a notice and the default form": an error with a retry action instead of the form, so nothing can be saved over the stored theme.
4. What happens when the save made by turning the switch off fails, among "the switch returns to on" and "it stays off with a notice": the switch returns to on, the form shows the stored theme and the failure is reported.

## Assumptions

- The preview is a drawing, not a running meeting: a meeting background, two dark participant tiles whose name labels are in the secondary color, a side panel with a highlighted item, and a toolbar with the logo on the secondary color, its main controls, one active control and the leave button. It shows where each of the five colors lands and uses the text colors of the chosen base.
- The preview and the form are shown only while the switch is on, as the form is today.
- A hexadecimal field left empty is invalid, like any other value outside the four forms.
- Colors are compared without regard to letter case, so `#FFFFFF` stored through the API equals the default `#ffffff`.
- A color is stored as typed. The browser's picker opens on the opaque color of a value that carries transparency.
- The base choices are named in the console's language. The page title, the switch and the two actions keep their texts.
- While a save is in flight every control of the form is disabled, so there is never a second request or an edit the save does not include.
- Resetting the colors and changing the base treat a field with an invalid value as an edit: reset restores it, a change of base keeps it.
- No change to the appearance API, to the stored theme or to how the meeting applies it.

## Why

The Configuration page lets an admin brand every meeting, but it is hard to use for that:

- The five colors are bare squares. What each one paints is hidden in a tooltip, and nothing shows the result until a meeting is opened in another tab.
- A brand color comes as a hexadecimal code, and the page has no field to type or paste one.
- The base is a drop-down with two options, named in English in every language.

Its logic also fails in ways an admin can hit:

- Meet's own default colors carry transparency (`#d6d6d6ff`), which the browser's picker cannot hold: it opens on black.
- When the stored theme cannot be read, the page shows the default form, and saving it replaces the stored theme.
- When the save made by turning the switch off fails, the switch stays off while the theme is still on for every meeting.
- Pressing save twice sends two requests.

## What Changes

- The base theme is chosen between two visual choices, light and dark, named in the console's language.
- Each color has a swatch that opens the browser's picker, its name, its description in view, and a hexadecimal field that accepts `#RGB`, `#RGBA`, `#RRGGBB` and `#RRGGBBAA`.
- A live preview of a meeting shows the base and the five colors of the form as they change, before saving.
- An invalid color marks its field and keeps the save action disabled.
- A stored theme that cannot be read shows an error with a retry action instead of the form.
- A failed save on turning the switch off returns the switch to on with the stored theme.
- Every control of the form is disabled while a save is in flight.
- Resetting the colors also clears an invalid value, and with nothing stored returns to the defaults of the selected base.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `appearance`: the console Configuration page gains the visual base choice, the hexadecimal fields, the live preview and the behavior on a failed read, a failed switch-off and a save in flight.

## Impact

- Console UI: the Configuration page.
- REST API, webhooks, embedded API, meeting UI, deployment configuration: not affected. No public contract changes; the page keeps calling `configGetRoomsAppearance` and `configUpdateRoomsAppearance` as it does today.
- PRO: no new extension seam. `ConfigComponent` stays exported and its members change, so PRO is built against this change before merging.
- Code: `meet-ce/frontend/projects/shared-meet-components/src/lib/domains/console/` (the `config` page, a preview component, the theme rules, the ten `lang/` files, the icon list) and `meet-ce/frontend/e2e/console/appearance.test.ts`.
- openvidu.io: `docs/meet/features/rooms/management.md` (Room Appearance), its text and its screenshot of the page.
