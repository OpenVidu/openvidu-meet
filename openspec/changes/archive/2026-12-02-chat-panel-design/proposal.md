# Proposal

## Decisions

Third change of phase 1 of the chat roadmap, after `chat-history` and `chat-history-across-meetings`. The product record
is the review deck "Chat · Fases 1 a 5" and the design canvas of the chat panel; the rest are the user's answers in the
sessions named below.

- The chat panel follows the phase 1 design canvas: its notices, the dividers between meetings, the composer, the
  loading line, the empty state, the new-messages button, the dark theme and the phone layout. The designs were
  validated by the user, 2026-12-01.
- This change goes in the same branch and pull request as the two before it (`feat/chat-history`, #287), as a change
  of its own because `chat-history-across-meetings` is near the limit of spec deltas: the user, 2026-12-01.
- A room that saves its chat says so at the top of the panel: "Messages in this room will be saved". It says so with
  every value of `chat.history`, `none` included, because the messages are stored: the user, 2026-12-01.
- In an encrypted meeting a participant cannot be told that a message they could not decrypt was sent: LiveKit's client
  library drops it in the receiver's browser before Meet sees it. So the panel does not show an "unknown sender" message. Instead it adds an amber chat
  notice among the messages, "Someone joined with a different encryption key. You won't receive their messages and
  they won't see yours", with its own time and no name of that person: the user, 2026-12-01.
- That notice appears once for each participant who joins with a different key, when they join; a participant who joins
  a meeting where someone already has a different key gets a single notice: the user, 2026-12-01. With the chat panel
  closed the notice raises no new-message notice, sound or unread count; it is seen on opening the panel: the user,
  2026-12-01.
- With the panel open and the participant scrolled up, a message from another participant does not move the list; a
  button counting the new messages takes them to the end. The participant's own message still scrolls to the end:
  the user, 2026-12-01. This replaces "Open chat follows the conversation".
- On a phone the chat panel keeps today's layout, full width above the meeting toolbar, and a back arrow replaces the
  close button: the user, 2026-12-01. The "Press Enter to send" hint is not shown there, as in the phone design the user
  validated, 2026-12-01.
- The empty panel of a room that saves its chat says "No messages yet" and, unless `chat.history` is `none`, "What is
  written here will be seen by people who join later": the user, 2026-12-01.
- Meetings are separated by a centered line divider labelled "Meeting of Nov 11", "Yesterday" or "Today", replacing the
  date chip of `chat-history-across-meetings`: the user's validation of the designs, 2026-12-01.
- The "Room notice" system message of the canvas belongs to `chat-integration-api`, which adds system messages: the deck,
  phase 1.

## Assumptions

- Two meetings shown that started on the same day add the start time to their divider ("Today · 10:00"), as the chip
  did.
- The different-key notice is not stored: after a reload it is rebuilt from the participants present, and a
  participant who rejoins during the meeting adds no second notice.
- The dark theme is the panel in Meet's existing dark palette; no new theme setting.
- The phone layout applies at 790 px wide or narrower, the breakpoint where side panels already take the full width.
- English strings below are the source; the other languages translate them.

## Why

The phase 1 chat works but its panel predates the saved chat: it says nothing when messages are saved, shows earlier
meetings with chips that read as noise in long histories, gives no feedback while earlier messages load, jumps away
from what a participant is reading in the history, and warns about a different encryption key with a banner that does
not say when it happened. The validated designs fix these before phase 1 ships.

## What Changes

- The top of the chat panel says whether messages are saved: "Messages in this room will be saved" in a room that saves
  its chat; "Messages are removed when the meeting ends" in one that does not; in an encrypted meeting a green notice,
  "End-to-end encrypted. Only people in this meeting can read these messages. They are not saved when it ends".
- The banner about participants with a different encryption key is replaced by an amber chat notice among the messages,
  at the time each such participant joins.
- Earlier meetings are separated by a line divider with the meeting's date instead of a chip.
- While earlier messages load, a "Loading earlier messages" line shows at the top of the list.
- An empty panel of a room that saves its chat says "No messages yet" and, unless `chat.history` is `none`, who will see
  what is written.
- Scrolled up, new messages from others no longer move the list; an "N new messages" button takes the participant to the
  end.
- The composer shows the hint "Press Enter to send", except on a phone, as in the validated phone design.
- On a phone a back arrow replaces the close button of the chat panel.
- The panel is restyled to the canvas, in light and dark theme, and the read-only notice reads "You can read the chat,
  but you are not allowed to send messages in this room".

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: what the panel says about saving (and in encrypted meetings), the different-key notice, the dividers between meetings, loading
  and empty states, the new-messages button that replaces following the conversation, the send hint and the phone
  layout.

## Impact

- Meeting UI: the chat panel of the `shared-meet-components` library (`chat-panel` component, its styles, `ChatService`,
  `ParticipantService`, `ParticipantModel` and the meeting's translation files). The SPA, the webcomponent and the iframe show it alike.
- No public contract changes: REST API, webhooks, embedded API, room config and permissions stay as they are.
- No persisted data, migration or backend change.
- openvidu.io: `docs/meet/features/meetings/e2e-encryption.md` (the different-key notice),
  `docs/meet/features/meetings/configuration.md` (the divider between meetings) and the chat screenshots that
  show the panel, recaptured with `meet-docs-sync`.
