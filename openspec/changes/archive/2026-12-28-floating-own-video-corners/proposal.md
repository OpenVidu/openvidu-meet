# Proposal

## Decisions

Taken by the user on 2026-12-27, answering three rounds of questions:

1. **Where it stays when released**: the nearest of the four corners, with the same margin on both sides. It can no longer rest anywhere else.
2. **Default size**: 16% of the width of the video area, from 160 to 280 px.
3. **Remembered**: the corner and the size, per browser.
4. **Keyboard**: the video is reached with Tab, the arrow keys change its corner and its buttons work without a mouse.
5. **Captions**: the four corners are those of the video area, so the video never rests over the captions band. This replaces the current rule that allows it.
6. **Docking it by hand** forgets its corner and size, as today. It keeps them when it docks because everyone else left or because the participant pinned it.
7. **Name**: hidden until the video is pointed at or has the keyboard focus. On a touch screen it is always shown.
8. **Left out**: minimizing the video.

## Why

The participant's own floating video is 160 x 90 px on every screen (8% of a Full HD meeting, 39% of a phone), touches the edge of the meeting, shows its resize marks all the time and rests wherever it is dropped, on someone's face included. Each meeting starts over with the default, and none of its controls can be reached with the keyboard.

## What Changes

- Released after a drag, the floating own video glides to the nearest corner of the video area.
- Its default size follows the width of the video area.
- Its corner and size are remembered in the browser for the next meeting.
- It can be focused, moved between corners and docked with the keyboard.
- Its look: rounder corners, a shadow that separates it from the video behind, an even margin, and the name and resize marks only while it is pointed at or focused.

## Assumptions

- The margin is 12 px.
- Growing it stops at 90% of the width of the video area, as today, or earlier where it would not fit the height of the area with its margins.
- Resizing stays a pointer gesture.
- The resize marks are shown when the name is.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-layout`: where the floating own video rests, its default size, what is remembered, when its name shows and its use with the keyboard.

## Impact

- Meeting UI, standalone and embedded. No REST API, webhook, embedded API, console or deployment change, and no public contract changes.
- One new key in the browser's storage. Nothing stored before is read differently.
- openvidu.io: `docs/meet/features/meetings/smart-layout.md`, "Your own video".
