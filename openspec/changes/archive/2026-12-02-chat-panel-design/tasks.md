# Tasks

`chat-history` and `chat-history-across-meetings` are archived before this change, which renames and modifies
requirements they add.

## 1. Frontend: chat panel

- [x] 1.1 Top notices: "Messages in this room will be saved" when the meeting saves its chat (every `chat.history`
      value), "Messages are removed when the meeting ends" when it does not, and the green end-to-end encryption notice in
      an encrypted meeting, styled as the canvas (Main, GapNotSaved, Encrypted); Karma tests for the three cases
- [x] 1.2 Different-key notice: keep in `ParticipantService` whether a remote participant's name failed to decrypt;
      in `ChatService` add one notice row per participant whose name cannot be decrypted, once per participant during the
      meeting, and a single one for those present at the local join, with its time and no name, not using the `.message`
      class, raising no
      new-message notice, sound or unread count; remove the banner and `ENCRYPTION_KEY_MISMATCH`; Karma tests for one,
      two and already-present participants
- [x] 1.3 Dividers between meetings: replace the chip with the canvas line divider labelled "Today", "Yesterday" or
      "Meeting of <date>", plus the start time when two shown meetings started the same day; update the Karma tests of the
      chip
- [x] 1.4 Loading line: expose whether a history page is loading, the first one included, and show "Loading earlier messages" at the top of
      the list while an earlier page loads (GapLoading), removed when the page fails too; Karma tests
- [x] 1.5 Empty state of a room that saves its chat, shown once the history has loaded or failed: "No messages yet", with "What is written here will be seen by people who join later" in a room
      that saves its chat unless `chat.history` is `none` (GapEmpty); Karma tests for both and for no empty state while the first page loads
- [x] 1.6 New-messages button: follow the end only while at the end or for the participant's own message, otherwise
      count and show "N new messages" (GapNewMessages), cleared on use or on reaching the end; a notice row follows the end but is not counted; Karma tests for the three
      scenarios of the requirement
- [x] 1.7 Composer and read-only notice: the canvas composer with the hint "Press Enter to send" and the read-only
      text "You can read the chat, but you are not allowed to send messages in this room"; light and dark theme through
      the theme variables (GapDark); at 790 px or narrower a back arrow replaces the close button, the panel staying above the toolbar (GapPhone), where the send hint is hidden
- [x] 1.8 Translations of every new or changed string in every language file of `domains/meeting/lang/`; remove the
      keys no longer used
- [x] 1.9 E2E (`spa`): in `meet-ce/frontend/e2e/chat.test.ts` "Room that saves its chat", "Room that does not save
      its chat", "Empty panel with no earlier messages", "Scrolled up when a message arrives" (replacing the test of the
      removed jump to the newest message, lines 105-172), "Sending while scrolled up", "Opening the chat on a phone" and the
      updated "Two meetings on different days", and the subtitle match of line 344 updated to the new text; in
      `meet-ce/frontend/e2e/e2ee.test.ts` "Different key" (three browsers, two keys), extending the test of lines 340-349;
      update any other e2e test that quotes the old chip, banner, subtitle or read-only text

## 2. Release surfaces

- [x] 2.1 `CHANGELOG.md`, `Improved` → UI, one line, since following the conversation and the different-key banner
      are released behavior: "**Chat panel:** Says whether messages are saved, shows a notice among the messages when
      someone joins an encrypted meeting with a different key, and no longer jumps to new messages while a participant
      reads earlier ones." The "Saved chat" entry is reworded if it quotes the chip
- [x] 2.2 openvidu.io on `next`: `docs/meet/features/meetings/e2e-encryption.md` (lines 22 and 75, the different-key
      notice in the chat) and `docs/meet/features/meetings/configuration.md` (line 58, the date chip becomes a divider)
- [x] 2.4 Archive after `chat-history-across-meetings`

## Workflow follow-up

- Left after the archive (2026-12-02), before the release (the user: screenshots go last): 2.3 Recapture with `meet-docs-sync` the openvidu.io screenshots that show the chat panel
