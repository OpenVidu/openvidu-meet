# Tasks

No typings, backend or contract work: the change stays in the `shared-meet-components` library and its e2e suite.

## 1. Caption blocks and the silence timer

- [x] 1.1 Change `Caption` in `domains/meeting/models/captions.model.ts` to carry its `segments`, remove `CaptionsConfig`, and call `initialize()` without configuration from `meeting.component.ts`; clone `meet-pro` with `./meet.sh clone-pro` and verify CE and PRO with `./meet.sh verify`.
- [x] 1.2 Rework `MeetingCaptionsService` into blocks per participant and transcribed track: a known segment updates in place, a finished segment is forgotten, a new segment joins the last block of the same source or opens a new one, at most three blocks and 10 segments per block are kept; verify with unit specs for "Several sentences in a row", "Speakers take turns", "Two participants speak at once", "Microphone and shared tab" and "Speech settles", and rewrite the specs that expect one caption per sentence of the same speaker (separate tracks, finished vs next speech, three most recent captions, speech pushed out).
- [x] 1.3 Replace the per-caption timers with one 5 second silence timer restarted by every transcription that is shown and cleared on turning off and on `destroy()`; verify with unit specs (fake clock) for "Silence" and "Speech continues", and keep the existing specs for turning off, a refused start and late transcriptions passing.

## 2. Three-line band

- [x] 2.1 Render each segment of a caption as its own span, move the caption font size and line height to the captions column per breakpoint, make that column `3lh` tall, bottom-anchored with no gap between blocks and clipping at the top with a fading mask, remove the per-block scroll container and its `afterRenderEffect`, and give `--ov-footer-height` an explicit three-line value per breakpoint above both the captions and the custom layout components; verify with `./meet.sh verify` and visually with the two-person conversation scenario.
- [x] 2.2 In `e2e/captions.test.ts`, move the `.caption-interim` and `.caption-final` selectors of "should update a caption in place while it is transcribed" to the segment spans, and add the band height ("Turning captions on"), the line limit ("A fourth caption arrives", "A fourth line starts", "A long sentence") measured on the band, and the block-per-turn scenarios with two speech agents; run `captions.test.ts` on a stack through `./meet.sh stack run`.

## 3. Release surfaces

- [x] 3.1 Add a `CHANGELOG.md` line under the first `#### UI` of the unreleased `Improved`: live captions show the last three lines in a band only that tall, group the sentences of a speaker under one name and clear after 5 seconds of silence. Reword the unreleased `Fixed` > `UI` live captions line so it no longer says each sentence keeps its own caption ("the final text of a sentence no longer overwrites the next one").
- [ ] 3.2 Recapture the openvidu.io `enable-captions` videos (dark and light) of `docs/meet/features/meetings/live-captions.md` with the `meet-docs-sync` skill on the `next` branch; the page text needs no change.

## Workflow follow-up

- Archive the change in the same pull request, then run `./meet.sh verify --only openspec --all`.
