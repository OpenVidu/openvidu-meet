# Backend (`@openvidu-meet/backend`)

Node.js + Express 5 REST API in TypeScript. ESM (`"type": "module"`): every relative import needs an
explicit `.js` extension, even when the source file is `.ts`. Deliberately framework-light: no Nest,
no ORM beyond Mongoose. Dependencies: MongoDB (state), Redis (locks / ephemeral state / WebSocket relay),
LiveKit (media), and S3 / Azure Blob / GCS (recordings).

Entry point: `src/server.ts`. It also serves the built SPA and the webcomponent bundle out of
`public/` (generated, never edit).

What each endpoint does, who may call it and how it fails is specified in `openspec/specs/` (one
capability per feature, plus `deployment` for operator-facing behavior); this file covers how the
code is organized.

## Layers

`routes → middlewares → request-validators → controllers → services → repositories → MongoDB`

- **routes/**: one file per resource; composes auth, rate limit, validation and authorization
  middleware, then the controller. This is where the security posture of an endpoint is declared, so
  read the route before changing a controller.
- **middlewares/request-validators/**: Zod validation. Parsed output is written to
  `res.locals.validatedQuery`; controllers read that, **not** `req.query`.
- **controllers/**: thin. Resolve services from the container, log, call the service, shape the
  response, and funnel failures through `handleError(res, error, '<doing something>')`.
- **services/**: all business logic. `src/services/storage/` abstracts the blob providers behind
  `StorageProvider` + `StorageKeyBuilder`.
- **repositories/**: Mongoose access only. Concrete repos extend `BaseRepository<TDomain, TDocument>`
  and implement `toDomain()`; keep persistence-only fields out of the domain type.

## Public vs internal API

Two OpenAPI specs, two base paths (`src/config/internal-config.ts`):

- **Public** `/api/v1`: the documented, supported, backwards-compatible surface: `users`, `rooms`
  (incl. room members), `meetings` (incl. broadcasts), `recordings`, `webhooks`. Docs at `<basePath>/api/v1/docs`.
- **Internal** `/internal-api/v1`: consumed by our own frontend/webcomponent, no compatibility
  promise: `auth`, `api-keys`, `config`, `analytics`, `ai`, plus internal room/user
  routes. Docs only served in `NODE_ENV=development`.

Some routers export both (`roomRouter` + `internalRoomRouter`). The OpenAPI under `openapi/` is the
wire contract: a change to an endpoint updates it in the same OpenSpec change that updates the
behavior. See `openapi/README.md` for the file layout; validate with `pnpm run lint:api` (Redocly)
before generating HTML.

## Authentication and authorization

`middlewares/auth.middleware.ts` composes `withAuth(...validators)`. Validators are sorted by
priority and only the ones whose credentials are *present* run; the first success passes, the first
present-but-invalid one rejects immediately:

1. `apiKeyValidator` (4): `x-api-key` header, service-to-service.
2. `roomMemberTokenValidator` (3): `x-room-member-token`, scoped to one room.
3. `accessTokenValidator(...roles)` (2): user JWT, `MeetUserRole` = `admin` | `room_manager` | `room_member`.
4. `allowAnonymous` (1).

Tokens are Bearer headers, never cookies; `accessToken` / `roomMemberToken` may also arrive as query
params (`utils/token.utils.ts`) because `<video>` requests cannot set headers.

Tokens carry an `iat` that is compared against `user.roleUpdatedAt`, `room.rolesUpdatedAt` and
`roomMember.permissionsUpdatedAt`: bumping one of those timestamps is how a permission change
invalidates live tokens. Keep that invariant when touching roles, room access or member permissions.

Coarse role checks happen in `withAuth`; fine-grained checks live in `room.middleware.ts` /
`room-member.middleware.ts` (`authorizeRoomAccess`, `authorizeRoomManagement`, …), which ask
`RoomAccessService` what the requester may do in the room. Effective member
permissions (`MeetRoomMemberPermissions`) are also pushed into LiveKit grants, so a permission must
be enforced **both** at the API and in the token grant to be real.

## Permission naming migration (old names removed in 3.12.0)

The `permissions` spec states the contract (both key sets accepted and returned, `422` on a
conflicting pair, tokens normalized). The code rules behind it:

- `MEET_PERMISSION_ALIASES` in the typings package is the one place that maps each old name to its
  new name; never hardcode a pair anywhere else.
- Both key sets are serialized through `helpers/permission-naming.helper.ts`, shared by the REST
  controllers and `webhook-dispatcher.service.ts`. Several response paths bypass `applyFieldFilters`,
  so don't assume that helper already covers them.
- `recording.middleware.ts` checks three permissions (`recordingList`, `recordingPlay`,
  `recordingDownload`) where the old `canRetrieveRecordings` was one.
- The database stores only the new names (migrations `room` v3→v4, `roomMember` v1→v2). A new
  permission goes into `MEET_PERMISSION_KEYS` too: Mongoose silently drops any key it doesn't
  recognize, so a missed entry reads as `false` instead of raising an error. It also needs a
  migration **step of its own** that re-runs the permission normalization (`room` v4→v5 and
  `roomMember` v2→v3 for `participantMute`, v5→v6 / v3→v4 for `participantLowerHand`, v6→v7 / v4→v5
  for `participantSendReaction`, v8→v9 / v5→v6 for the broadcast permissions, v9→v10 / v6→v7 for the
  locked room permissions, v13→v14 / v7→v8 for `chatAdmin`, v14→v15 / v8→v9 for `fileShare`): documents already at the previous version are up to date as far as the
  runner is concerned, so extending the previous step would never reach them.
- Decoding a token normalizes old names through the same `MeetPermissionsSchema` the API uses.

The plan behind it: `../openvidu-competitors/meet-update-plan/api-naming-migration-phase.md`.

Live broadcast keeps two kinds of state apart: the real destination URLs, stream key included, live
only in the document-only room field `broadcastDestinationUrls` (stripped in
`RoomRepository.toDomain()`); the domain and every API response carry the redacted URL. A
broadcast is one destination: the broadcasts of a meeting share one room-composite egress, which
the first one starts and the next ones join through `updateStream`, one URL per call. LiveKit
reports streams redacted and in no reliable order, so each URL is added as a destination whose id is
its broadcast id, which the egress reports back as `StreamInfo.id`; a broadcast reads only the entry
with its own id, and is removed by its real URL. The running broadcasts are one Redis hash
(`BroadcastStateService`, a field per room, no TTL) mutated only under the room's broadcast lock, so
any replica can answer the egress webhooks or a request. Nothing expires it: `room_finished` and the
reconciliation (`BroadcastService.reconcile`, on the egress `participant_left`, on every start and in
the `broadcastsReconciliationGC` sweep) settle what LiveKit's webhooks never told.

## Cross-cutting infrastructure

- **DI (Inversify 8)**: `src/config/dependency-injector.config.ts`. Bindings are grouped in
  `ContainerModule`s and loaded in one order-independent `container.load(...)`; every binding is a
  lazy singleton. Injection is fully explicit `@inject(...)`: decorator metadata emission is **off**
  and there is no `reflect-metadata`, so a missing `@inject` fails at runtime. Only the edge of the
  app (`config/`, `server.ts`, routes, controllers, middlewares) resolves from `container`; anywhere
  else in `src`, ESLint (`no-restricted-imports`) refuses to import it. Importing it puts a module
  in an import cycle with `dependency-injector.config.ts`, where evaluation order decides whether
  `@inject(X)` reads `X` or an uninitialized binding. A construction cycle between services means a
  shared piece belongs lower down (a repository, a smaller service or a pure helper), never behind a
  lazy lookup. Startup work that must happen before listening goes in `initializeEagerServices()`.
- **Request context**: `initRequestContext` must stay the first middleware after body parsing; it
  opens the `AsyncLocalStorage` scope that `RequestSessionService` (authenticated user, room member
  token info) relies on. Anything outside a request (schedulers, webhooks) has no session.
- **Logging**: `LoggerService` (Winston), injected like any other service. Request-id correlation is
  stamped at logger level, not in the transport formatter.
- **Errors**: `models/error.model.ts` defines them: `OpenViduMeetError` and its factories
  (`errorUnauthorized()`, `errorProFeature()`, …). `middlewares/error-handler.middleware.ts` answers
  them: `handleError` for controllers, `rejectRequestFromMeetError` for middleware,
  `rejectUnprocessableRequest` for validators. Unknown errors must be logged and masked as 500;
  `globalErrorHandler` is the last resort and is registered after every route.
- **Distributed coordination**: `MutexService` (redlock-universal via `models/redis-lock.model.ts`).
  Meet runs multi-replica (OpenVidu High Availability, see the `deployment` spec): any garbage
  collection, migration, recording or broadcast state transition must be lock-guarded. Lock TTLs cap
  at 24h. Cross-replica state lives in Redis keys, never in process memory.
- **WebSocket channel**: `WebSocketService` serves WebSockets at `<basePath>internal-api/v1/ws` on
  the HTTP server's `upgrade` event, outside Express (no middleware, no request validators). A
  feature calls `register({ credential, resolve, onOpen, onPong, onClose, onMessage, onRecheck })`:
  the query parameter that carries its credential, how it resolves to a room and address (and to a
  context the connection keeps and every hook receives), and hooks that run only for its own
  connections. A replica keeps one connection per room and address: of two, the one whose upgrade reached it
  last stays (its order is taken before the rate limit and the credential are checked) and the other is closed
  with `REPLACED`. `onMessage` receives what a client sends on the connection (anything else the
  server ignores), and a hook can close its connection with a code. `send` / `sendMany` publish on
  the one Redis channel `ov_meet:realtime:<db>`, which every replica subscribes to and delivers to
  its local connections; `recheck(roomId, address?)` publishes on it, without awaiting, the notice
  that makes the replica holding a connection run its `onRecheck`, so a change handled by one
  replica reaches the connection another holds. This is the only pub/sub between replicas. Nothing
  is resent when a replica's subscription comes back, so a feature sends its state with
  `connection.send` (straight to the socket) from `onOpen` and `onPong`, and recovers from a lost
  message or notice on its own (a periodic check at the ping cycle). Do not rely on
  `redisDisconnected` to detect an outage: ioredis retries forever and emits `end` only when it
  gives up, which it never does here.
- **Waiting participants** (`services/waiting-participants/`): the participants waiting to join a locked room live
  only in Redis and change only through the Lua scripts of `WaitingParticipantStateService` (one file per change,
  each takes its time from Redis `TIME` and sets a TTL on every wait that ends). `WaitingParticipantService` is the
  one entry point and each use case is one script followed by its notifications; it depends on a few low-level
  services only, because `RoomService`, the meeting end, `MeetingDurationLimitService` and `LivekitWebhookService`
  call it and `WaitingParticipantAdmissionPolicy` holds the pure rules (the waiting gate, the permissions of a token
  without a participant identity). A wait is identified by `sha256(ticket)`; the ticket itself is never stored or
  logged.
- **Chat saving**: a meeting that saves its chat (the config in its LiveKit room metadata) saves it through the saving
  connections of its participants (`ChatSaveRealtimeHandler`): nothing joins the meeting and no replica holds it. Each
  participant who can send opens a saving connection on the realtime channel at their first message, reaction change, edit or deletion of the meeting and
  keeps it until they leave (a participant who only reads costs nothing; the client reopens one that does not answer
  within 5 seconds), opened with their room member token and addressed by their identity. Any replica stores what it
  receives, as that participant, and confirms on the same socket (`chat.saved`). Everything ends in
  `ChatMessageStoreService.store`, which drops what it cannot store and queues the rest: one write runs at a time, a lone
  message through `ChatMessageRepository.save` and what queued meanwhile through `saveMany` (one unordered bulk write of
  the same upserts and one read of what it inserted). It sends the `chatMessageReceived` webhook of each message it
  stored and tells each caller whether its message is confirmed. A reaction change (`chat.react`), an edit
  (`chat.edit`) and a deletion (`chat.delete`) go through `ChatChangeStoreService` (`react`, `edit`, `delete`) instead:
  one atomic update of the stored message (its document-only `reactionEntries`, or its `text` and `editDate`, an edit
  matching only a message of the connection's participant, or its `deleteDate` and `deletedBy` with `text` emptied and
  the reactions and edit mark unset) whose filter a no-op does not match (so a resend sends no second webhook) and a
  deleted message never matches. Every request names its `channel` (`all` when absent): the stored message and each
  change are looked up by it too, so a change that names the wrong chat finds nothing and is answered `chat.missing`,
  and a value that is neither chat is never stored, only confirmed (as a refused text is). A request for `moderators`,
  and a deletion of another sender's message, first read the participant's current metadata from LiveKit, the one
  browsers read, once per request and kept nowhere (`ChatAccessService.canWrite`), and ask `chatAccessOf` of the
  typings whether they write in that chat (a deletion also needs `chatAdmin`). Three outcomes: allowed (stored), listed
  without the right (confirmed, not stored) and LiveKit unreadable or the participant not listed (unconfirmed: the
  client sends it again, and the connection of one who left is closed by its recheck). A change is answered
  `chat.saved` with its `changeId`, or `chat.missing` when the message is not stored yet in that chat. The internal history
  of a chat (`chatListMeetingMessages`, `channel`) answers `403` for `moderators` unless the token's badge is the moderator
  role, and `ChatMessageRepository` filters by `channel` through indexes that include it. The API key has its own two public operations on `rooms/{roomId}/chat/messages`:
  `chatListMessages`, every saved message of the room (`ChatHistoryService.listRoomMessages`), and `chatDeleteMessage`
  (`ChatChangeStoreService.deleteAsSystem`, `deletedBy.type` `system`), which signals the meeting in progress from the
  server. `ChatSaveRealtimeHandler.onMessage` asks
  `ChatSaveLimiter` first: a token bucket in the process per room and participant identity (`CHAT_SAVE_BURST`,
  `CHAT_SAVE_RATE_PER_SECOND`), not shared between replicas and not keyed by connection; what exceeds it is neither
  stored nor confirmed and its sender sends it again. The handler checks the right to open a connection (a current
  token holding `chatRead` and `chatWrite`, the participant listed in a Meet meeting that saves its chat, read through
  `findRoom` and `findParticipant` so that a failure to ask is thrown, answered as try again, and never taken for a
  refusal) when it opens, on every `recheck` and at the ping cycle after `CHAT_SAVE_RECHECK_INTERVAL`. A check that
  cannot be made leaves the connection open. `recheck` is published by
  `ParticipantTokenRevocationService.revokeIssuedTokens`, `FrontendEventService.sendParticipantPermissionsUpdatedSignal`
  and the `participant_left` and `room_finished` webhooks. The integration tests put their participants in the meeting
  with the `lk` CLI (`tests/helpers/chat-client.ts`), so what the media server delivers is proven by the Playwright
  suites only.
- **Chat files** (`FileService`, `FileRepository`, `file.controller.ts`): a file is uploaded as the raw body of
  `POST /internal-api/v1/meetings/{roomId}/chat/files` (name in `X-File-Name`), which streams it to the storage under
  `files/<roomId>/<fileId>` (`BlobStorageService.putFile`, never buffered) after the checks of the server (meeting,
  `Content-Length`, limit, extension and the start of the content); any other body type answers `415`. An upload that
  fails removes its own content, also when its record went with the room (`discardFailedUpload`). The limit of 10 unsent files
  holds under concurrent uploads because the count and the record happen under the participant's lock
  (`MeetLock.getChatFilesLock`, `createWithinUnsentLimit`), answering `503` when it is not taken in about 2 seconds. The record (`MeetFile`) is written before the content
  and deleted after it, and a record with `deleting` is no longer served, so a replica that stops half way leaves nothing
  a participant reaches and the `fileCleanupGC` task (`FileService.cleanUp`) finishes it: it also deletes the files of a
  meeting that is over and no stored message lists, and those of rooms that no longer exist. A file belongs to one
  participant of one meeting until `POST .../chat/files/send` gives it to a message (`assignToMessage`, one conditional update);
  a saved chat stores it with the message (`ChatMessageStoreService` reads the records, never the client's copy) and
  sets `kept`. Downloads go through `fileDownload` (public, `/api/v1/rooms/{roomId}/chat/files/{fileId}`), which checks
  that a participant is in the meeting and reads the chat of the file, and serves the API key and the access token of
  who manages the room (`authorizeChatFileDownload`). They also have, on `rooms/{roomId}/chat/files`, the list of the
  room's stored files (`chatListFiles`), the deletion of one (`chatDeleteFile`) or several (`chatBulkDeleteFiles`) and
  the ZIP of several (`chatBulkDownloadFiles`, written by `writeZip` of `utils/zip.utils.ts`, as the recordings ZIP).
  A deletion (`ChatChangeStoreService.deleteFileAsSystem`) marks the record `deleting` before it stores the deletion in
  the message, so a stored deletion is never of a file still served; it then removes the content, sends the
  `chatMessageUpdated` webhook and signals the meeting. The message keeps the entry of the file, with its `deleteDate`
  and its `name`, `mimeType` and `size` emptied. The other file routes are internal, under `meetings/{roomId}/chat/files`
  (their list is `chatListMeetingFiles`); the preview download is registered before `apiLimiter`. Never wait on a request stream with `read(size)` plus `once('readable')`: `takeHead` iterates it.
- **Scheduled tasks**: `TaskSchedulerService` + `*-scheduled-tasks.service.ts` (cron), plus
  `MeetingDurationLimitService`, which owns its sweep next to the per-meeting timers. Intervals,
  batch sizes and concurrency limits are all constants in `config/internal-config.ts`; reuse them
  instead of hardcoding numbers, and use `utils/concurrency.utils.ts` (`runConcurrently`) for fan-out.

## MongoDB schema migrations

Documents carry an internal `schemaVersion` (stripped from API responses). Migrations are
forward-only, run at startup under a distributed lock, and registered in
`src/migrations/migration-registry.ts`. A schema change requires: a migration function, bumping the
`*_SCHEMA_VERSION` in `config/internal-config.ts`, **and** updating the `MIGRATION_REV` timestamp on
that line (it exists to force merge conflicts between concurrent migration branches). Full details in
`src/migrations/README.md`.

## Configuration

- `src/environment.ts` → `MEET_ENV`. Almost every variable is `MEET_*` prefixed (LiveKit ones are
  not). Add new options here with a sane default; `logEnvVars()` prints the effective config at boot.
  A new operator-facing variable is a `deployment` spec change.
- `src/config/internal-config.ts` → `INTERNAL_CONFIG`: non-user-facing tuning constants (timeouts,
  TTLs, batch sizes, schema versions). `setInternalConfig()` exists for tests only.

## Tests

```bash
pnpm run test:unit                 # tests/unit, no external services needed
pnpm run test:integration-rooms    # one of many focused integration scripts
pnpm run test:types                # tsc --noEmit -p tsconfig.test.json: type-checks tests/**, CI-gated
pnpm run lint                      # --max-warnings 0
```

- Jest with `@swc/jest` (transpile only, no type-checking during a test run). `test:types` is the
  separate `tsc --noEmit` pass over `tests/**` (its own `tsconfig.test.json`, extending
  `tsconfig.prod.json` without the `**/*.test.ts` exclusion); run it after editing tests, since a
  Jest pass alone won't catch a type error there. Wired into the `Backend unit` CI job as its own step.
- `--experimental-vm-modules` is required and must not be dropped: ESM-only deps (chalk 5) and the
  cloud SDKs' internal dynamic `import()` need it, and `import.meta.url` is used in `path.utils.ts`.
- `tests/integration/**` hits a **real** MongoDB, Redis, LiveKit and S3/MinIO via supertest; they run
  one file at a time with `--forceExit` and are grouped into separate npm scripts so CI can shard them.
  They cannot pass without that infrastructure. Each file boots the whole app in the same process and
  the heap keeps growing across files, so a big shard (`test:integration-room-management`) runs in one
  worker that Jest recycles past 1 GB (`--maxWorkers=1 --workerIdleMemoryLimit=1GB`) instead of
  `--runInBand`, which ran out of heap in CI.
- `@openvidu-meet/typings` is mapped to the typings _source_ in `jest.config.mjs`, so unit tests do
  not need a typings build.
- No test waits out a product time bound in real time. `environment.ts` loads `.env.test` under
  `NODE_ENV` `test` or `ci`, so the integration tests and the backends of the e2e suites run with the
  bounds a test has to see pass shortened (the meeting departure timeout, the minute of the meeting
  duration limit, the WebSocket ping, the waiting participant timeouts and sweep), which
  `internal-config.ts` reads from `process.env` when it is first imported, so the `integration` Jest project loads
  `.env.test` before every test file (`tests/helpers/load-test-env.ts`): otherwise a file that imports
  `internal-config.ts` first runs with production bounds that the backend of the run does not share. A unit test
  imports no environment, keeps the production values and moves the clock instead; an integration test may also shrink a constant with
  `setInternalConfig()`.
