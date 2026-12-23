# Proposal

## Decisions

1. **Code waits for #338.** The change is written now on top of `feat/redesign-room-wizard`; no code is written until the wizard redesign (openvidu-meet#338) is merged; it was merged on 2026-12-23 and the change moved onto `main`. User, 2026-12-23.
2. **Controls.** Format and quality is three choices, Orientation (landscape, portrait), Resolution (720p, 1080p) and Frame rate (30, 60 fps), which together name one of the eight `MeetRecordingEncodingPreset` values. Design: canvas "Wizard redesign", page "Encoding v1". User, 2026-12-23.
3. **Custom encoding.** A room whose encoding is an options object set through the REST API shows it as a read-only card with its video and audio values, keeps it as it is on save, and offers "Use a preset instead", which preselects the closest preset. User, 2026-12-23.
4. **Estimates.** Under the choices the step shows an estimate: for recording the size per hour, for live broadcast the upload per destination and, with destinations saved, the total. User, 2026-12-23.
5. **No feature deck.** The canvas page "Encoding v1" is the design; it extends the wizard over a contract that already exists. User, 2026-12-23.
6. **Step overview.** The Recording and Live broadcast summaries add the format only when it is not the default (`H264_720P_30`), and read "Custom" for an options object. User, 2026-12-23.
7. **Out of scope.** The room detail page does not show the encoding in this change. User, 2026-12-23.
8. **One upload estimate.** This change takes over the open change `fix-broadcast-upload-cost-note`: the wizard's existing upload note follows `broadcast.encoding` (no second note), the meeting's Live broadcast activity prices destinations at the room's encoding before going live and at the reported `encoding` while live, and that change is removed as superseded. User, 2026-12-23.
9. **Rounding.** Upload is shown in Mbps with one decimal (3.1, 4.6, 6.1 per destination), and a total is the sum of the unrounded uploads, rounded once. User, 2026-12-23.
10. **Extension seam for layouts that are not encoded.** A layout option can declare that it ignores the encoding; while such a layout is selected the Format and quality section and the format in the summary are hidden. CE layouts all use the encoding. User, 2026-12-23.

## Assumptions

- The Format and quality section sits after the layout in both steps and is shown only while recording, or live broadcast, is allowed.
- The closest preset to a custom encoding is landscape when width is at least height, 1080p when the shorter side is 1080 or more (720p otherwise) and 60 fps from 45 fps up (30 otherwise).
- The estimates use the preset's nominal bitrates (video 3000, 4500, 4500 or 6000 kbps for 720p30, 720p60, 1080p30, 1080p60, plus 128 kbps of audio) or, for a custom encoding, its own video and audio bitrates, and say "about".
- Sizes use the console's recording size format (1 GB = 1024³ bytes), so the estimate matches what the recordings list shows later: an hour at `H264_720P_30` reads about 1.3 GB.
- In edit mode a custom encoding object is written back unchanged while untouched, which the server validates and keeps.

## Why

The REST API lets an integrator choose the encoding of a room's recordings and broadcasts (eight presets, portrait among them, or a full options object) but the console wizard offers none of it: a room manager cannot make a vertical recording or a 1080p broadcast without the API, and editing a room in the wizard gives no sign of the encoding it carries.

## What Changes

- The Recording and Live broadcast steps of the console room wizard gain a Format and quality section: Orientation, Resolution and Frame rate, preset to the room's encoding, saved as `recording.encoding` and `broadcast.encoding`.
- Below the choices, an estimate: size per hour of recording; for live broadcast the step's existing upload note, which now follows the chosen encoding instead of a fixed 3 Mbps.
- The meeting's Live broadcast activity shows the upload at the room's `broadcast.encoding` before going live and at the encoding the live broadcasts report while live.
- A room carrying an encoding options object shows it read-only, keeps it on save, and can switch to a preset.
- The step overview names a non-default format.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `rooms`: the Recording step offers the recording format and quality, and the step overview names a non-default format.
- `live-broadcast`: the Live broadcast step of the wizard offers the broadcast format and quality with the upload estimate, and "Going live from the activity" shows the upload at the room's encoding.

## Impact

- Console UI: the room wizard in `shared-meet-components` (rooms domain). Meeting UI: the upload estimates of the Live broadcast activity. No change to the REST API, webhooks, embedded API, typings, persisted data or deployment configuration; the wizard sends values the `roomCreate` and `roomUpdateConfig` contracts already accept.
- Extension seam for PRO: the layout options injected through `RECORDING_LAYOUT_OPTIONS` can say they are not encoded. PRO reuses the CE wizard steps; a PRO change of its own marks its layout, and its passthrough-layout e2e test is run once the steps change.
- openvidu.io: `docs/meet/features/rooms/management.md` (the Recording and Live broadcast steps of the wizard), `docs/meet/features/recordings/configuration.md` (encoding is no longer REST-only) and `docs/meet/features/meetings/live-broadcast.md` (the "Server upload" note). Screenshots are recaptured later with the rest of the app.
