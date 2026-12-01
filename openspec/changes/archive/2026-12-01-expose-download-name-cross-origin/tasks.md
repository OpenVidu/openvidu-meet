# Tasks

## 1. Server

- [x] 1.1 Expose `Content-Disposition` to other origins; verify with a backend integration test that `recordingDownload` called from another origin exposes it, and update the exposed-headers assertion of `generate-room-member-token.test.ts`.

## 2. Element

- [x] 2.1 Name the element's cross-origin download from `Content-Disposition`, falling back to the recording's `filename` or `{recordingId}.mp4`; verify with library unit tests of a response named by the header, one with `filename*`, and one without the header.

## 3. Release surfaces

- [x] 3.1 `CHANGELOG.md`, `## 3.11.0 (unreleased)` → `### Improved` → `#### Integration`: "- **Cross-origin access:** The server exposes `Content-Disposition` to other origins next to `RateLimit`, and the `<openvidu-meet>` element saves each recording it downloads under the name the server gives it."
- [x] 3.2 openvidu.io: none (see the proposal).
