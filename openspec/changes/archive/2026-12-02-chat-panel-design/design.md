# Design

Frontend only, in the `chat-panel` component of `shared-meet-components`
(`domains/meeting/openvidu-components/components/panel/chat-panel/`), its `ChatService` and the meeting translation
files (`domains/meeting/lang/*.json`). No typings, backend, contract or stored data change, so replicas are unaffected.
The visual source is the phase 1 design canvas (artboards Main, Encrypted, ReadOnly, GapLoading, GapNotSaved,
GapEmpty, GapNewMessages, GapDark and GapPhone): spacing, colors and type are taken from it, mapped onto the existing
theme variables so the dark palette follows Meet's theme switch.

## Decisions

- **Rows carry notices.** `rows()` already interleaves meeting chips with messages; it becomes a list of rows of three
  kinds (divider, message, different-key notice), so the notice sits after the messages shown when it was raised and
  scrolls with them.
- **Who has a different key.** A remote participant counts as having a different key once their name cannot be
  decrypted: the client always sends the name encrypted in an encrypted room, so the signal arrives at the join, even
  from a participant who publishes nothing. The media error (`ParticipantModel.hasEncryptionError`) is not used: it
  comes later and never resets. `ChatService` keeps the identities already notified, adds one notice when a new one
  appears after the local participant joined, and one single notice for those present at the join. The banner
  `ENCRYPTION_KEY_MISMATCH` and `hasEncryptionKeyMismatch` go away.
- **Following the end.** A notice row follows the end like a message while at the end, and is not counted by the
  new-messages button. `scrollEffect` scrolls on an appended message only when the list was at its end (within a
  few pixels) or the message is the participant's own; otherwise it counts it. The button resets the count on use and
  when `onScroll` reaches the end. Pages of earlier messages keep the current position as today.
- **Loading line and empty state.** `ChatService` exposes as a signal whether a page of the history is loading, the
  first one (`loadFirstPage`) included; the loading line shows for earlier pages and the empty state waits for it.
- **Phone.** At 790 px or narrower (`SIDENAV_WIDTH_LIMIT_MODE`) the header shows a back arrow in place of the close
  button; both call the same close. The panel already takes the full width above the toolbar there, and keeps it. The send hint is hidden in that mode.

## Risks / Trade-offs

- Reading the name-decryption result needs `ParticipantService` to keep whether the mask was used; today it only keeps
  the resulting string. Comparing with the mask text would break if a participant chose `******` as their name.
- The divider label "Meeting of Nov 11" uses the interface language's short date, which differs per language.
