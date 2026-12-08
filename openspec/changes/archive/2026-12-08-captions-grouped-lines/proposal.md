# Proposal

Level: `spec`. Live captions read like a conversation instead of a list of sentences: the band shows the last three
lines of text, the sentences a participant says in a row share one block with their name once, and the captions
clear after five seconds without speech.

## Decisions

Taken by the user on 2026-12-08, after watching a recorded two-person conversation with captions on:

1. The band shows at most the three most recent lines of text; when a new line starts, the lines above move up and
   the oldest leaves at the top. Today the limit is three captions of any length.
2. Consecutive sentences of the same participant continue one block, which shows their name once; a new block with
   the name starts when another participant speaks. When two participants speak at once each has their own block,
   and a participant who speaks again after someone else starts a new block.
3. Text leaves the band by moving out at the top, and the whole band clears 5 seconds after the last text arrived.
   This replaces today's lifetimes of 5 seconds for a final caption and 3 seconds for an unfinished one.
4. The limit is three lines on every window size, narrow windows included.

Taken by the user on 2026-12-08, on the first review of this change:

5. The captions band is sized for three lines of caption text instead of today's fixed 250 px, and the video grid
   gives up only that height. After watching it, the user asked for 50 px more room around the text, on every
   window size (2026-12-08).
6. Each transcribed audio source of a participant (their microphone, the audio of a tab they share) has its own
   blocks; the sources of one participant never share a block.
7. Text fills the band from its top line down, so a sentence keeps its place as it grows, and the lines only move
   up once the band holds three; the line leaving at the top fades only slightly (taken after watching it,
   2026-12-08).

## Assumptions

- Only the sentence still being transcribed keeps today's dimmer look until its final text arrives, and is updated in
  place; the finished sentences of its block keep the normal look.
- The sentences of one block are joined with a space, in the order they were spoken.
- The change builds on the bottom-anchored, left-aligned layout of PR #307 (`fix/captions-robustness`) and is
  rebased on `main` once that pull request merges.

## Why

In a recorded conversation between two participants, each sentence opened its own caption with the speaker's name,
so a participant saying three sentences in a row showed "Carlos:" three times, and a long sentence could fill the
whole band while short ones took a full caption each. Captions also vanished one by one on their own timers, so the
text moved while it was being read.

## What Changes

- The captions band is limited to three lines of text, which roll up as new lines start, and is sized for those
  three lines instead of a fixed 250 px.
- Sentences of the same participant and audio source in a row share one block, with the participant's name only at
  its start.
- All captions clear together 5 seconds after the last text arrived, instead of each sentence on its own timer.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `live-captions`: "Captions display" sizes the band to three lines and names the speaker once per block of
  consecutive sentences; "Caption lifetime" limits the band to three lines and clears it after 5 seconds without
  new text.

## Impact

- Meeting UI only: the captions band of the meeting, in CE and in every embedding (webcomponent, iframe, direct
  link). The PRO edition shows the same band through the same library component.
- No public contract changes: no REST API, webhook, embedded API, room config field, permission or environment
  variable is touched, and nothing is stored.
- openvidu.io: `docs/meet/features/meetings/live-captions.md` does not describe how captions are laid out, so its
  text stays; its `enable-captions` videos (dark and light) show the band and are recaptured.
