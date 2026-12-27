# Design

The video is anchored to its corner with CSS (`right`/`bottom` and so on inside `#layout`) instead of being placed with a drag offset computed from the size of the layout. A panel, the captions band or the window changing the video area moves it with no code, which removes the repositioning, containment and settling logic of `base-layout.component.ts`.

- `models/layout/floating-tile.model.ts` (new): pure functions for the corner nearest to the tile and the corner an arrow key leads to.
- `services/layout/floating-tile.service.ts` (new): the corner and the chosen width as a signal, read from and written to `MeetStorageService` under one new key, `floatingTilePlacement`, as `{ corner, width? }`. `width` is in px and absent until the participant resizes, so a video that was only moved keeps following the area. `ParticipantService.setLocalCameraFloating(false)`, the choice to dock, resets it.
- `base-layout.component`: the drag offset exists only during a drag. Releasing clears it, sets the corner and glides from the old box to the new one with one `transform` animation, skipped under `prefers-reduced-motion`. The same glide takes the video from its grid tile to its corner.
- `stream.component`: the floating tile takes focus, and focus inside it shows the controls as hovering does. Only `:focus-visible` counts, so a click or a drag does not leave them shown.
- Resizing keeps the corner opposite to the handle still, so the handle follows the pointer, and glides back to the margin when released.
- While the file viewer is beside the videos the tile is one more of the column: no corner, tab stop or arrow keys, and what is remembered is untouched.
- The width that fits the area is a CSS limit over the remembered one, which comes back when there is room.

Everything is local to the browser: replicas are not involved.
