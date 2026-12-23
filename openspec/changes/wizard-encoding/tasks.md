# Tasks

Paths are relative to `meet-ce/frontend/projects/shared-meet-components/src/lib/`.

## 1. Encoding helpers

- [x] 1.1 In `shared/models/broadcast.model.ts`, replace `BROADCAST_MBPS_PER_DESTINATION` with the upload of one destination from a preset or an options object, and make `broadcastUploadMbps()` take the encoding with the number of destinations, summing before rounding to one decimal. Unit spec: `H264_720P_30` 3.1, `H264_1080P_60` 6.1 and two destinations 12.3, options of 5000 + 128 kbps 5.1.
- [x] 1.2 Add `domains/rooms/utils/encoding.utils.ts` (preset split and join, closest preset, bytes per hour) with its unit spec: 1920×1080 at 25 fps gives `H264_1080P_30`, a square size is landscape, `H264_720P_30` reads about 1.3 GB per hour in the recording size format.

## 2. Wizard

- [x] 2.1 Add the `encoding` control to the recording and broadcast forms of `domains/rooms/services/wizard-state.service.ts`: loaded from the room in edit mode, a custom object written back unchanged while untouched, a chosen preset sent as its string.
- [x] 2.2 Add the optional `encoded` flag to `LayoutOption`, true when absent.
- [x] 2.3 Add `domains/rooms/components/wizard-encoding/` (choices, recording size note, custom card with "Use a preset instead") and place it after the layout in the Recording and Live broadcast steps, shown only while the feature is allowed and the layout is encoded. Price the existing broadcast upload note at the chosen encoding and drop "at 720p" from `ROOMS.WIZARD.BROADCAST.COST_NOTE` in every locale. Only the Recording step and its summary check `encoded`; the Live broadcast step offers only `DEFAULT_LAYOUT_OPTIONS`, so it shows Format and quality whenever broadcast is allowed.
- [x] 2.4 Append the format to the Recording and Live broadcast overview summaries as the `rooms` delta says.
- [x] 2.5 Translations in the ten languages and the new Material Symbols.
- [x] 2.6 e2e in `meet-ce/frontend/e2e/console/room-wizard.test.ts` for every wizard scenario of the `rooms` and `live-broadcast` deltas: vertical recording, defaults, edited preset, custom kept, custom broadcast kept, custom replaced, summary with a format, broadcast in 1080p, upload with two destinations.

## 3. Meeting

- [x] 3.1 In `domains/meeting/openvidu-components/components/panel/activities-panel/broadcast-activity/broadcast-activity.component.ts`, price the chosen destinations at the room's `broadcast.encoding` and the live ones at their reported `encoding`; check the `COST_NOTE`, `COST_NOTE_ONE` and `UPLOAD_ESTIMATE` strings of `domains/meeting/lang/*.json` name no resolution. A room without `broadcast.encoding` is priced at `H264_720P_30`, as in the wizard.
- [x] 3.2 Prove "Upload at 1080p": in `broadcast-activity.component.spec.ts`, a room encoded `H264_1080P_60` with two chosen destinations shows 6.1 Mbps each and 12.3 in total, and a live broadcast with options of 8000 + 128 kbps shows 8.1 Mbps.

## 4. Superseded change and PRO

- [x] 4.1 Remove `openspec/changes/fix-broadcast-upload-cost-note/`, whose work this change takes over (proposal, decision 8).
- [ ] 4.2 Run the PRO wizard e2e (`passthrough-recording-player`, "Passthrough layout in the room wizard") on a PRO stack. Marking the PRO passthrough layout `encoded: false` is a PRO change of its own.

## 5. Release surfaces

- [x] 5.1 `CHANGELOG.md`: extend the **Room wizard** bullet of the unreleased release, Improved › UI, with choosing the format and quality of recordings and broadcasts. Live broadcast shipped in 3.10.0, so the upload estimate that now follows the room's broadcast encoding, in the wizard and in the meeting, gets one bullet under Fixed › UI, merged into a **Live broadcasting** bullet if another change already added one there: `- **Live broadcasting:** Fixed the server upload estimate of the room wizard and the meeting, which assumed 720p; it now follows the room's broadcast encoding.`
- [ ] 5.2 openvidu.io `next`, `docs/meet/features/rooms/management.md`: the Recording and Live broadcast steps of the wizard mention Format and quality.
- [ ] 5.3 openvidu.io `next`, `docs/meet/features/recordings/configuration.md`: drop "only available through the REST API" and say in "Recording encoding" that the Recording step sets the preset while encoding options stay REST-only, and replace the warning "Encoding is configured through the REST API only" with a note that only encoding options objects need the REST API.
- [ ] 5.4 openvidu.io `next`, `docs/meet/features/meetings/live-broadcast.md`, "Server upload" note: the upload per destination follows the room's broadcast encoding, about 3.1 Mbps at the default 720p and up to about 6.1 Mbps at 1080p and 60 fps.
