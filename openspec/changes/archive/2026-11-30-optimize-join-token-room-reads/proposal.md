# Proposal

## Decisions

- How far to reuse: the whole request reads the room once. `authorizeRoomMemberTokenGeneration` reads it with every field the token path needs, answers the `404` and the signed-in user's access from it, and hands it to `generateRoomMemberToken`, which passes it down; the room is passed explicitly, not through a per-request cache. Taken by the USER (2026-11-30).
- No unit test counts the repository reads; the reads per join were measured instead (room reads of two token requests: 7.1 to 2.1). Taken by the USER (2026-11-30).

## Why

Every request for a join token reads the same room document four to six times from MongoDB, and a token regeneration reads it five times. Regeneration is now the fallback of every refused renewal and runs after each permission change, so a wave of 30 participants joining costs about 150 room reads.

## What Changes

- The join token request reads the room once, in its middleware, with `status`, `roles`, `config`, `access`, `owner` and `rolesUpdatedAt`, and passes it to the permission-source and join-token steps that each read it again.
- The same pull request applies the rule to the other reads of a join: `RoomService.getRequestRoom(roomId, fields)` replaces `getRequestRoomConfig` and `getRequestRoomName` and serves any field from the room the room member token validator read, which `GET /api/v1/rooms/{roomId}` now uses; `REQUEST_ROOM_FIELDS` adds `status`, `owner` and `roles`, so every request authenticated with a room member token reads them; the `participant_joined` webhook hands the room its revoked-token check read to the recording auto-start.
- Measured on a local deployment, Mongo operations per anonymous join go from 22.7 to 13.6 and room reads from 17 to 8.3.
- No observable change: same tokens, same checks, same order.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None (`skip_specs: true`).

## Impact

- REST API and embedded API: no contract change; fewer MongoDB queries per join and regeneration.
- Webhooks, meeting UI, console UI, deployment configuration: not affected.
- Code: `generateRoomMemberToken`, `resolvePermissionSourceFromSecret` and `generateTokenForJoiningMeeting` in `meet-ce/backend/src/services/room-member.service.ts`, and the secret check in `room-member.middleware.ts`; `RoomService.getRequestRoom` and its callers (the room and room config controllers, `recording.middleware.ts`, the hand and reaction gates of `MeetingService`); `REQUEST_ROOM_FIELDS` in `request-context.model.ts`; `RoomAccessService.canUserAccessFetchedRoom`; `LivekitWebhookService` and `RecordingService.startAutoRecordingIfNeeded`.
- openvidu.io: none.

## Source

3.10.0 pre-release audit, findings TK-8 and RM-10 (low, verified-live), introduced by #142 and #131.
