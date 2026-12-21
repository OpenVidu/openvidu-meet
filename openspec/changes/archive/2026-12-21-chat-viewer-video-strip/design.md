# Design

## Viewer and the column of videos

`FileViewerService` already says whether a file is open. `MeetingViewComponent` reads it and, when the side panel would open beside the grid (`SidenavLayoutDirective` mode SIDE) and the area beside the panel leaves the viewer at least 480 px next to the column, marks the main area as holding the viewer. Then `#layout-container` keeps a column on the left of the main area (a fixed width, about a fifth of it, between 180 and 280 px) and the viewer is placed from that column's right edge up to the side panel, instead of from the left edge. The layout already re-lays its tiles when its container resizes (`BaseLayoutComponent`'s `ResizeObserver`), so the tiles stack in the column with no change to the layout code, and take the whole area back when the viewer closes. Nothing else of the meeting changes: the participant keeps hearing, the toolbar and the side panel stay where they are.

Otherwise the viewer keeps covering the videos as today.

While the column shows, the layout treats the participant's own floating video as a regular tile, and returns it to its floating position and size when the viewer closes. The captions band, rendered inside the layout template today, is placed at the bottom of the whole meeting area (column and viewer) while the column shows. The "alone in the meeting" invite, also rendered in the layout, stays within the column.

## PDF footer

`ChatFileComponent`'s `preview` shape gets, for a PDF only, a footer under the image with the chip of `chatFileKindOf`, the name and `formatFileSize` of the size, as `ChatFileCardComponent` shows them; the whole block stays one button that opens the viewer, with its current label.

## Limits line

`PANEL.CHAT.FILES_LIMITS_HINT` drops `{types}` in every locale and `limits` (`chat-conversation.component.ts`) drops `types`; the Karma spec expects `10 50 MB`.
