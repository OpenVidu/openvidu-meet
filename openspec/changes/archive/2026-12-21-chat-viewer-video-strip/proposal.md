# Proposal

## Decisions

1. The file viewer no longer covers the videos of the meeting: it takes the area of the meeting video next to the side panel, and the videos move to a column on its left while it is open, so the participant keeps seeing the meeting. (User, 2026-12-21, after reviewing how Google Meet, Zoom, Teams, Webex, Slack and BigBlueButton show files: none covers the videos with a file; Webex and BigBlueButton put the videos in a strip.)
2. The column goes on the left, so the viewer sits next to the chat panel it was opened from. (User, 2026-12-21.)
3. A PDF with a preview shows a footer under the preview with the PDF icon, its name and its size, as messaging apps do; images keep the preview alone. (User, 2026-12-21.)
4. The input of the chat no longer lists the accepted extensions; it names the number of files and the size alone. (User, 2026-12-21.)

5. While a file is open, live captions show in a band under the viewer and the column together. (User, 2026-12-21, after spec review.)
6. While a file is open, the participant's own floating video becomes one more video of the column and floats again where it was when the viewer closes. (User, 2026-12-21, after spec review.)
7. Where the area next to the side panel cannot leave the viewer at least 480 px beside the column, the viewer covers the videos as before. (User, 2026-12-21, after spec review.)
8. Replying from a mention notice counts the message replied to as read: the unread count goes down by one. Before, the count stayed (slide `f2-aviso-4` of the mentions change). (User, 2026-12-21, while testing the phase.)

## Assumptions

- Where the side panels cover the meeting (790 px wide or narrower, `meeting-layout`), the viewer keeps taking the whole screen, as the accepted spec says.
- The column holds the same tiles the meeting shows, laid out by the existing layout in the narrower area.

## Why

Testing the whole phase showed that opening a file hid every video, against the phase's own decision that people stay heard and seen while the viewer is open. A PDF preview showed the page alone, with nothing to tell what file it is, and the input listed some twenty extensions that nobody reads.

## What Changes

- With the viewer open, the meeting video area becomes a column of videos on the left and the viewer takes the rest up to the side panel; closing it gives the whole area back to the videos.
- While the column shows, the participant's own floating video is a tile of it, and live captions show under the viewer and the column; where the viewer would get under 480 px beside the column, it covers the videos as before.
- The preview of a PDF in a message gets a footer with the PDF icon, the name and the size.
- The limits line of the chat input names the number of files and the size, without the extensions.
- Replying from a mention notice takes the message replied to off the unread count of the chat button.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-files`: How files show in a message; File limits of the deployment; File viewer; List of shared files.
- `meeting-chat`: Mention notice (a reply from the notice takes one from the unread count).

## Impact

- Meeting UI only: `MeetingViewComponent` and `FileViewerComponent` (placement), `BaseLayoutComponent` (own video in the column), `MeetingCustomLayoutComponent` (captions band), `ChatFileComponent` (PDF footer), `ChatService` and `ChatChannelState` (the reply from a mention notice counts its message as read), the `FILES_LIMITS_HINT` translation of every locale. No public contract, server or persisted data changes.
- openvidu.io: `docs/meet/features/meetings/chat.md` says how the viewer shows a file; reword it.
- `CHANGELOG.md`: reword the Chat files entry of 3.11.0: the viewer opens beside the videos of the meeting, which move to a column on its left, and a PDF preview shows its name and size.
