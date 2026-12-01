# Proposal

Level: `spec`. The server exposes one more response header to other origins, which a host application of the
embedded element can observe, and the element's downloads take their name from it.

## Decisions

Taken by the user on 2026-12-01:

1. The server exposes `Content-Disposition` to other origins, next to `RateLimit`.
2. A download made by the embedded element from another origin is saved with the file name the server gives
   in `Content-Disposition`. Without that header it keeps today's name: the recording's `filename`, or
   `{recordingId}.mp4`.

## Assumptions

- Nothing else is exposed: other headers stay hidden from other origins.

## Why

The `<openvidu-meet>` element downloads a recording from another origin with a request that cannot read
`Content-Disposition`, because the server exposes only `RateLimit` to other origins. So the element names every
recording it downloads itself, from the recording's `filename` or `{recordingId}.mp4`, even when the server names the
attachment otherwise.

## What Changes

- The server's cross-origin answers expose `Content-Disposition` as well as `RateLimit`.
- The element's cross-origin downloads are saved with the name the server gives them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `embedded-distribution`: "Cross-origin requests to the Meet server" also exposes `Content-Disposition`, and
  the element's downloads keep the server's file name.

## Impact

- REST API: `Content-Disposition` joins `RateLimit` among the headers exposed to other origins (additive). No
  operation, payload or status changes.
- Embedded API: the element's downloads keep the server's file name; for every recording CE makes today that is
  the same name as before.
- Extension seam: the element keeps the download name the server chooses, so an edition whose server names a
  download differently from the recording's `filename` gets that name across origins too; CE's own names do not
  change.
- Meeting UI, console UI, deployment configuration: no change.

## openvidu.io pages (branch `next`)

None: the Meet pages do not describe cross-origin access, and the download names are unchanged for CE's
recordings.
