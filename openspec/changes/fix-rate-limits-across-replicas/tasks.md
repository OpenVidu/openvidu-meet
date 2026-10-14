# Tasks

## 1. Redis connection state

- [ ] 1.1 Add a public `isReady()` to `RedisService` returning its connection state, and verify with `pnpm run test:types` and `pnpm run lint` in `meet-ce/backend`.

## 2. Cluster-wide store

- [ ] 2.1 Add `RATE_LIMIT_REDIS_TIMEOUT` (500 ms) to `INTERNAL_CONFIG` and a `RATE_LIMIT` entry (`ov_meet:rate_limit:`) to `RedisKeyName`; verify by type-check.
- [ ] 2.2 Implement the Redis-backed `express-rate-limit` store of design.md (Lua increment with `PEXPIRE` on the first hit and `PTTL`, conditional decrement, `resetKey`, in-memory fallback when `isReady()` is false or a command fails or times out, one warning per outage), with `RedisService` resolved lazily; verify with unit tests in a new `tests/unit/middlewares/rate-limit.middleware.test.ts` (the middleware has no test file yet) that two limiter instances over one shared fake Redis answer `429` to the 501st request spread over both, matching the `deployment` scenario "Requests spread over two replicas".
- [ ] 2.3 In the same test file, verify the fallback: with `isReady()` false, and with a command that never answers, the 501st request is answered `429` by the local count and no request waits longer than the timeout (scenario "Redis unreachable"); once `isReady()` is true again, hits go back to the shared count (scenario "Redis back").
- [ ] 2.4 In the same test file, verify that the login limiter's successful-login refund decrements the shared count and never creates a key, and that 5 failed logins split over two limiter instances make the 6th answer `429` (`authentication` scenario "Attempts spread over replicas").

## 3. Limiters on the shared store

- [ ] 3.1 Give each of the six limiters its own store instance with its prefix (`login`, `auth`, `sensitive`, `token`, `api`, `static`), keeping limits, windows, the API key skip, the `429` handler and the `development`/`test`/`ci` bypass; verify the existing unit and integration suites still pass and that a `NODE_ENV=production` run against the local Redis shows keys `ov_meet:rate_limit:api:*` with a TTL of at most 60 s.
- [ ] 3.2 Correct the `sensitiveActionLimiter` comment to the routes it covers (password reset and change, API key management) and drop narrative comments in the file; verify `pnpm run lint` passes.

## 4. Release surfaces

- [ ] 4.1 Add under `## 3.10.0 (unreleased)` → `### Fixed` → `#### Deployment` of `CHANGELOG.md`: "Each Meet replica counted the rate limits on its own, so a deployment with several replicas allowed a client several times each limit. The limits now count across all replicas."
- [ ] 4.2 openvidu.io: none. No page documents how rate limits are counted.
