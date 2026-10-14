# Proposal

## Why

Every rate limit of Meet counts in the memory of the replica that receives the request, so a deployment with N replicas behind a load balancer gives each client address up to N times each allowance, login brute-force protection included. The `deployment` requirement "Rate limits count across the cluster" and the `authentication` scenario "Attempts spread over replicas" already state the intended behavior and fail today.

## What Changes

- Every rate limit (login, token refresh and logout, sensitive actions, room member token issuance, general API, REST API reference and embedded bundles) counts the requests of a client address in Redis, shared by all replicas, instead of in each replica's memory. Limits, windows, the `429` body and the `RateLimit` headers stay as they are.
- While a replica cannot reach Redis it keeps enforcing every limit with its own count, as today, and goes back to the shared count once Redis is reachable; rate limiting never makes a request wait for Redis or fail because of it. This outage behavior is new and is added to the `deployment` requirement.
- The stale comment of the sensitive-action limiter is corrected: it covers password resets and changes and API key management, not user management nor webhook tests.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `deployment`: "Rate limits count across the cluster" gains the behavior while Redis is unreachable. With the change, its scenario "Requests spread over two replicas" and the `authentication` scenario "Attempts spread over replicas" (requirement "Login rate limit") pass.

## Impact

- Surfaces: deployment behavior only. REST API, webhooks, embedded API, meeting UI and console UI do not change; no public contract changes. No new configuration variable.
- Code: the rate limit middleware of the backend gets a Redis-backed counter store; the Redis service exposes whether it is connected. No persisted field, no migration.
- Dependencies: none added (see design.md, Decision 1).
- Operations: one Redis round trip per rate-limited request; counter keys expire with their window.
- openvidu.io: none. No page documents the rate limits per replica.

## Decisions to confirm

- While Redis is unreachable each replica counts on its own (per-replica limits, as today); the alternative is to let every request through (fail open) or to answer `503`.
- The counter is a small in-house store over the existing Redis connection; the alternative is the `rate-limit-redis` package plus a wrapper for the outage fallback.
- Counting keeps today's fixed window that starts with a client's first request; a sliding window is the alternative, at more Redis cost.
