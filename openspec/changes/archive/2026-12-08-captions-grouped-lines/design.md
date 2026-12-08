# Design

Frontend only, in `shared-meet-components` (`domains/meeting/`): no architecture decision, nothing new to the
codebase, and no state outside the participant's browser, so the number of Meet replicas plays no part.

## Approach

**Blocks instead of sentences.** `MeetingCaptionsService` keeps a list of caption blocks. A block belongs to one
participant and one transcribed track, and holds the segments of that source's speech in order. A transcription is
placed by its segment key (`lk.segment_id`, falling back to the transcribed track, as today): an update of a known
segment changes that segment in place; a segment stops being known once its final text arrives, as today, so the
next transcription with the same key starts a new segment. A new segment is appended to the last block when that
block belongs to the same participant and transcribed track, and opens a new block otherwise. The `Caption` model
keeps `participantIdentity`, `participantName` and `participantColor` and carries the block's `segments` (`id`,
`text`, `isFinal`) in order; the template renders each segment as its own span separated by a space, so only the
segment still being transcribed is dimmed and announced again by the `aria-live` region.

**Bounded state.** Every block takes at least one line, so the service keeps only the last three blocks, and a block
keeps only its last 10 segments, so a speaker who never pauses for 5 seconds does not grow it without limit.

**Three lines in CSS.** The caption font size and line height move from the inline `.caption-text` to the captions
column (`.captions-wrapper`), with one rule per breakpoint as today, so the blocks inherit them and the column's
`3lh` is three caption lines. The column hides what overflows at its top and is bottom-aligned, but holds an inner
block that is at least as tall as the column with the blocks stacked from its top, with no vertical gap: while the
text fits it fills the column from the top line down, so a growing sentence keeps its place, and once it is taller
each new line pushes the oldest one out and a block longer than three lines shows its last three. Only then
(the component compares the inner block's height with the column's after each render) a `mask-image` gradient fades the top line, lightly, to 70 %.
The per-block scroll container goes away: the column itself does the clipping. The speaker name stays inline on the first line of its block, so it never adds a line.

**Band height.** `--ov-footer-height`, which sizes the band and the space the video grid gives up for it
(`meeting-custom-layout`), becomes the three-line column plus its padding and 50 px of room split above and
below the text, instead of 250 px. `lh` cannot reach the
layout, so the variable gets an explicit value per breakpoint (`calc(3 * <font size> * <line height> + <padding>)`)
on an element above both components, replacing both `250px` fallbacks.

**One silence timer.** The per-caption timers are replaced by one timer that every transcription that is shown
restarts (blank text, interim text with interim display off and unknown speakers are dropped before it); when it
fires after 5 seconds the list is emptied. Turning captions off and `destroy()` clear it as they clear the list today.

**No configuration.** `meeting.component.ts` passes exactly the service defaults today and PRO does not use
`CaptionsConfig`, so `initialize()` drops its configuration argument, `CaptionsConfig` is removed and the 5 second
silence timeout is a constant of the service.

## Files

- `domains/meeting/models/captions.model.ts`: `Caption` with its segments; `CaptionsConfig` removed.
- `domains/meeting/services/meeting-captions.service.ts` and its spec: blocks, the caps, the silence timer.
- `domains/meeting/customization/meeting-captions/`: segment spans, the three-line column, the top fade, no scroll
  container.
- `domains/meeting/customization/meeting-custom-layout/`: the band height.
- `domains/meeting/pages/meeting/meeting.component.ts`: `initialize()` without configuration.
- `meet-ce/frontend/e2e/captions.test.ts`: the scenarios of the delta that need a real layout.

## Risks / Trade-offs

- [`CaptionsConfig` is exported through the library's `public-api.ts`] → PRO does not reference it (checked in
  `meet-pro`); the implementation clones `meet-pro` so that `./meet.sh verify` builds PRO and runs its unit suites.
- [A long first sentence pushes its speaker's name out at the top] → accepted: the band shows the last three lines,
  and the spec's "Speakers take turns" scenario is stated for one-line sentences.
