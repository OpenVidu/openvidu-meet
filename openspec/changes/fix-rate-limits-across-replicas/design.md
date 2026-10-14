# Design

## Context

The six limiters of `meet-ce/backend/src/middlewares/rate-limit.middleware.ts` are `express-rate-limit` instances created at module import with the library's default in-memory store, so each replica keeps its own counters (see proposal.md, Why). All of them run behind one wrapper that skips limiting when `NODE_ENV` is `development`, `test` or `ci`.

Redis is already shared by every replica (`RedisService`, one `ioredis` connection). That connection is created with `maxRetriesPerRequest: null`: while Redis is down, commands queue until it comes back instead of failing. Scheduled tasks already pause on the `redisDisconnected` event and resume on `redisConnected`.

## Goals / Non-Goals

**Goals:**
- One count per limiter and client address for the whole cluster.
- A Redis outage never blocks, delays or fails a request because of rate limiting.

**Non-Goals:**
- Changing limits, windows, which routes each limiter covers, the API key exemption or the `429` response.
- Rate limiting in `development`, `test` and `ci`, which stays off.

## Decisions

### 1. An in-house `express-rate-limit` store over the existing Redis connection

Each limiter gets its own instance of a small store implementing the library's `Store` interface (`init`, `increment`, `decrement`, `resetKey`), created with a distinct prefix. The library rejects a store shared by two limiters, and distinct prefixes keep the login count apart from the API count of the same address.

- `increment(key)` runs one Lua script: `INCR`, `PEXPIRE` with the window when the count is 1, and `PTTL`; it returns `{ totalHits, resetTime }` from the count and the remaining TTL. One atomic round trip, so concurrent increments on several replicas never lose a hit, and the window is timed by Redis, not by replica clocks.
- `decrement(key)` (used by the login limiter, which does not count successful logins) decrements only when the key exists, through a second Lua script, so it never creates a key without expiry or a negative count.
- `resetKey(key)` deletes the key.
- The store resolves `RedisService` lazily from the container on first use, as the backend `CLAUDE.md` asks for objects created at import time.

Alternative: the `rate-limit-redis` package. It covers the shared count, but the outage fallback (Decision 3) would still need a wrapper store around it, and it brings a dependency for about forty lines of code.

### 2. Keys and TTLs

- Key: `ov_meet:rate_limit:<limiter>:<client key>`, under the existing `REDIS_KEY_PREFIX`, with `<limiter>` one of `login`, `auth`, `sensitive`, `token`, `api`, `static`, and `<client key>` the one `express-rate-limit` already derives from the client address (IPv6 grouped by subnet).
- TTL: the limiter's window (1 or 5 minutes), set by the first hit of the window. The number of keys is bounded by the active addresses of the last window; nothing has to be cleaned up.
- Window: fixed, starting at the client's first request, the same behavior as the in-memory store today.

### 3. Redis unreachable: count locally, never wait

Each store also holds the library's in-memory store and uses it when Redis cannot answer:

- When `RedisService` reports it is not connected (a new public `isReady()` over its existing `isConnected` flag), the request is counted locally at once, without sending a command.
- When a command is sent but no answer arrives within a short timeout (`INTERNAL_CONFIG.RATE_LIMIT_REDIS_TIMEOUT`, 500 ms), or it fails, the request is counted locally. This covers the gap before the disconnection event fires, during which `ioredis` would otherwise hold the command in its offline queue.
- The first fallback after a healthy period logs one warning; returning to Redis logs one info line, so an outage does not flood the log.

During an outage each replica enforces each limit on its own, which is today's behavior. Once Redis is back, new hits go to the shared count, whose keys either expired during the outage or still hold the hits counted before it.

Alternatives: let every request through while Redis is down (fail open), which drops login brute-force protection for the whole outage; or answer `503`, which turns a Redis outage into a full API outage although most endpoints would still work.

### 4. Several replicas

Every replica runs the same scripts against the same keys, so a client's hits add up whichever replica serves them, and `RateLimit` headers show the same remaining count on every replica. No lock is needed: `INCR` is atomic. Replicas always run the same version (`deployment`), so no replica keeps counting in memory alongside the others after an upgrade.

## Risks / Trade-offs

- [One Redis round trip per limited request] → A single `EVALSHA` per request on a connection that is already open; Redis serves it in well under a millisecond on the master nodes. The API key exemption still skips the count for server-to-server traffic.
- [A command queued by `ioredis` during the outage may run after Redis comes back, adding one hit to the shared count] → Bounded by the requests of the timeout gap; it can only make a limit trip slightly earlier for one window.
- [A `decrement` may reach a different counter than its `increment` when Redis drops in between] → Affects only the login limiter's successful-login refund during a transition; the conditional decrement never creates or underflows a key.

## Migration Plan

No data migration: counters are ephemeral and expire with their window. Upgrading resets the counts, as any restart does today. Rolling back restores per-replica counting; leftover keys expire within five minutes.
