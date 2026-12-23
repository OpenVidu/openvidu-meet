# Tasks

## 1. Viewer

- [x] 1.1 With a file open, where side panels open beside the grid and the viewer gets at least 480 px next to the column, the videos stay in a column on the left and the viewer takes the rest up to the side panel; otherwise it covers the videos as today
- [x] 1.2 While the column shows, the own floating video is a tile of the column and floats again where it was on close; live captions show under the viewer and the column together
- [x] 1.3 Karma spec of the placement; the e2e of the viewer checks that the bounding box of a remote tile lies left of the viewer's box, without overlap, while a PDF is open, and that the tiles fill the area again on close

## 2. Messages and input

- [x] 2.1 A PDF preview shows a footer with the `chatFileKindOf` chip, its name and its size, with its Karma spec (PDF shows the footer, PNG does not)
- [x] 2.2 `FILES_LIMITS_HINT` without the types in every locale and `limits` without `types`; the Karma spec expects `10 50 MB` and the e2e asserts no `Types:`

## 2b. Mention notice

- [x] 2b.1 Replying from the mention notice takes one from the unread count of the chat button; the Karma spec and the e2e of the reply from the notice expect it

## 3. Release surfaces

- [x] 3.1 openvidu.io `docs/meet/features/meetings/chat.md` (lines 38, 44 and 49): PDF preview footer, the viewer beside the column of videos, the input naming number and size (the page has no screenshot of the viewer to retake)
- [x] 3.2 `CHANGELOG.md`: reword the Chat files entry of 3.11.0: the viewer opens beside the videos of the meeting, which move to a column on its left, and a PDF preview shows its name and size
