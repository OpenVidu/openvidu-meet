# Webcomponent (`@openvidu-meet/webcomponent`)

Publishes `<openvidu-meet>`: the full Meet experience embedded **inline** in a host application's
DOM (no iframe), built with Angular Elements. The host app keeps its own business layer on top and
drives Meet through attributes/properties, DOM events and imperative methods.

This is a separate Angular project that reuses the same `@openvidu-meet/shared-components` library as
the SPA. It contains only the embedding shell: element registration, shadow-DOM plumbing, the
attribute→route mapping and the lazy loader. **Feature work belongs in the library**, not here.

The embedded API itself is specified elsewhere, and this file does not repeat it:

- Behavior: `openspec/specs/embedded-api` (rules shared by every attribute, command and event),
  `openspec/specs/embedded-distribution` (bundle URLs, caching, loading) and the capability of each
  feature (`meeting-join`, `meetings`, `meeting-media`, `recordings`, `raise-hand`, …).
- Reference: the TSDoc of `meet-ce/typings/src/embedded/`, published on openvidu.io.

## Bundles and how they are served

`pnpm run build:wc:bundle` = `build:wc:angular` (Angular build, entry `src/main.wc.ts`) →
`build:wc:post` (`scripts/concat-wc.js` bundles with esbuild, then `scripts/deploy-to-backend.js`).

esbuild wraps the entry module of the ESM in a function, because the lazy chunks import from it.
`scripts/eager-entry.js` parenthesizes that function in the minified bundle, for the reason its comment
gives, and fails the build when esbuild stops wrapping the entry that way; a dev build (`WC_DEV`) is left
as esbuild wrote it.

Two artifacts are produced and deployed into `meet-ce/backend/public/webcomponent/`:

| Artifact | Served at | Purpose |
| -------- | --------- | ------- |
| `openvidu-meet-loader.js` | `<basePath>/v1/openvidu-meet.js` | Tiny (~KB) lazy loader: the **stable public URL** hosts embed |
| `openvidu-meet-wc.esm.js` | `<basePath>/v1/openvidu-meet.esm.js` | The heavy Angular+LiveKit ESM, `import()`ed on first use (CORS-enabled) |

The deploy script writes a `.sha256` sidecar next to each file; the backend serves both `no-cache`
with that hash as a strong ETag. Backend unit tests and the `bundle-caching` e2e spec lock this down.
It also writes each file compressed with Brotli at its highest quality, named after that hash
(`<file>.<sha256>.br`), which the backend sends as is to a client that accepts Brotli; the name ties it
to the content, so it is never sent for another build. The dev watch loop (`WC_DEV`) writes none and
removes the ones a production build left.

The ESM is deliberately ONE file: esbuild `splitting: true` was tried and reverted (product decision)
because the emitted `chunk-*.js` files would need more public URLs, and the distribution surface stays
at exactly the two URLs above.

## Loader delegation (`src/main.loader.ts`)

The loader registers `<openvidu-meet>` immediately without loading Angular. On first
`connectedCallback` it sets `globalThis.__OV_MEET_SKIP_AUTODEFINE__`, `import()`s the ESM (which then
registers the real element as `openvidu-meet-impl`), and delegates to an inner `<openvidu-meet-impl>`:
attributes/properties are mirrored, imperative calls made before load are rejected with a console
warning and resolve `not_available` (no command can run before the device setup screen), and events are
re-dispatched on the outer element. The wrapper rejects them the same way while the Angular component does
not exist yet (`src/command-rejection.ts`).

- The ESM is imported from the sibling of the loader's own `src` (`document.currentScript`) and, if
  that fails, from `<meet server>/v1/openvidu-meet.esm.js` derived from `room-url` / `recording-url`
  with the same `computeServerUrl()` the app uses to find the API. That fallback URL is read when the
  sibling fails, not up front, because a framework may bind `room-url` right after the element
  connects.
- The delegated surface is derived from `EmbeddedAttribute` / `EmbeddedCommandName` /
  `EmbeddedEventName` in `@openvidu-meet/typings`. Adding a public attribute/command/event means
  editing the typings first; the loader then picks it up automatically.
- `TEARDOWN_GRACE_MS` (10 ms) keeps a live meeting alive across a DOM *move* (re-parenting fires
  disconnect+connect synchronously); only a genuine removal tears it down. Don't shorten it.
- The loader is built straight from TS with esbuild, so it must not import Angular (that would defeat
  the whole lazy-loading design).

## Element internals

- Attributes are kebab-case and their properties camelCase. Either `room-url` or `recording-url` is
  required.
- Events: `EmbeddedEventBusService`'s queue only ever carries canonical names. `src/app/app.ts` emits
  both outputs of an event, canonical and deprecated 3.8.0 alias (until 3.12.0), from a single switch
  on the canonical name; the iframe bridge posts the second `postMessage` through
  `deprecatedEmbeddedEventAliasOf()` from the typings.
- `participantJoined` is built a microtask after LiveKit announces the participant, because its
  `joinDate` is read from the participant info LiveKit holds. `participantLeft` maps the LiveKit
  disconnect reason with the same `participantLeaveReasonOf()` the webhook uses.
- `broadcastStarted`/`broadcastUpdated`/`broadcastEnded` relay the server's broadcast signal as-is,
  one broadcast per destination: the first signal this client hears of a broadcast is always
  `broadcastStarted`, for a late joiner too, and the destination URL comes redacted.
- `recordingStarted`/`recordingUpdated`/`recordingEnded` relay the server's recording signal as-is, the
  same way: the first report this client hears of a recording is always `recordingStarted`, for a late
  joiner too, and `recordingEnded` carries the final state.
- Methods: every command runs through `EmbeddedCommandService.run()`, which enforces the permission
  and which commands work from the prejoin screen, and each method returns the promise of its
  `EmbeddedCommandResult`, which always resolves. `src/app/custom-element/wrapper.ts` adds the
  `on()` / `once()` / `off()` listener API and keeps the 3.8.0 method names as aliases that forward
  to the canonical method, so `src/app/app.ts` and `EmbeddedCommandService` only declare canonical
  names. The iframe bridge accepts both wire names through `resolveEmbeddedCommandName()` and applies
  no gating of its own beyond rejecting commands that arrive before the meeting page, so both
  transports accept and reject identically.
- `broadcastStart({destinationIds?, destinations?})` runs one broadcast per destination asked for, or per
  room destination not streamed to yet when `destinationIds` is omitted; `broadcastStop({broadcastId})`
  ends that broadcast and `broadcastStopAll()` every running one. All need `broadcastControl`.
- No `.d.ts` is published; hosts declare the subset they use (see
  `testapp/src/app/openvidu-meet-element.ts`).
- `src/main.wc.ts`: `bootstrapOpenViduMeet(tagName?)` creates the Angular application, flips
  `RuntimeConfigService.enableWebcomponentMode()` **before** registering the element, then registers.
  Auto-defines `openvidu-meet` unless `__OV_MEET_SKIP_AUTODEFINE__` is set. Also injects the
  Roboto/Material font `<link>`s into the host document.
- `src/main.ts`: dev-only SPA harness (`ng serve`), same registration path.
- `src/app/app.ts`: root component, `ViewEncapsulation.ShadowDom`. Maps host inputs to a `WcRoute`,
  drives `WcRouterService`, renders the route's library component, and bridges events both ways.
  Effect order is significant: the server-base-URL effect must run before the navigate effect, because
  route guards call the API. Re-navigation is keyed on `wcRouteIdentity` so an unrelated attribute
  change doesn't yank the user off an interrupt view (login, recordings…).
- **No Angular Router**: there is no URL to own inside a host page, so `domains/embedded/` in the
  library provides a mini-router (`WcRouterService`, `WcRouteName`, `wcRouteFromAttributes`) that the
  HTTP interceptor also consults for the "current page".
- **Shadow DOM**: Meet's styles live only in the shadow root. `shadow-dom/shared-styles-host.ts`
  keeps Angular from adding the host page's `<head>` as a style host, so no Meet rule reaches the
  host page and no host rule is copied in. `shadow-dom/overlay-container.service.ts` re-hosts the
  CDK overlay container inside the shadow root, and `shadow-dom/body-nodes.service.ts` moves there
  the CDK accessibility nodes appended to `document.body`, which those styles keep hidden.

## Commands

```bash
pnpm run build:wc:bundle   # build + bundle + deploy to backend/public/webcomponent
pnpm run dev               # watch the bundle build and deploy it (scripts/dev.js); the testapp starts with ./meet.sh dev --testapp
pnpm run deploy:backend    # re-deploy an existing dist/ build
pnpm run test:unit         # Jest (ts-jest ESM, jsdom) over tests/unit
pnpm run test:e2e          # Playwright, project `webcomponent`
```

## Tests

- **Unit** (`tests/unit/`): loader delegation, wrapper API and the `deploy-to-backend` script
  contract (stable names + `.sha256` sidecars + `.br` files, exercised hermetically via `MEET_WC_DIST_DIR` /
  `MEET_BACKEND_PUBLIC_DIR`): framework-agnostic logic. The Angular shell is covered by e2e instead
  of a TestBed. Config: `jest.config.mjs` (ts-jest ESM, typings mapped to source, SCSS stubbed).
- **E2E** (`tests/e2e/`): `attributes`, `bundle-caching`, `command-results`, `commands`, `events`,
  `room`, `identified-guest-state`, `webhooks`. They load the real bundle into the **testapp** (see
  `testapp/CLAUDE.md`) and require a full environment; endpoints in `tests/config.ts`, overridable by
  env:
  - backend `http://localhost:6080/meet` (`MEET_API_URL`, `MEET_API_KEY`)
  - testapp `http://localhost:5080` (`MEET_TESTAPP_URL`) + webhook bridge on `:5081`
  - bundle `http://localhost:6080/meet/v1/openvidu-meet.js` (`MEET_WEBCOMPONENT_SRC`)

  Bring the environment up with `./meet.sh dev --testapp` from the repo root (or `./meet.sh dev` plus
  `./meet.sh start-testapp` in a second terminal). An `ERR_CONNECTION_REFUSED :5080` means the
  environment isn't up, not a code failure. `./meet.sh doctor` says who holds `:5080`/`:5081`: a
  testapp from another checkout there serves that checkout's code.

  Isolated, without the default ports: `./meet.sh stack up <name> --testapp` starts a backend, a
  testapp and its bridge of this checkout on ports of their own, with the stack's webhook pointed at
  that testapp; then `./meet.sh stack run <name> -- ./meet.sh test-e2e-webcomponent --skip-install --
  <specs>` (it exports `MEET_API_URL`, `MEET_TESTAPP_URL` and `MEET_WEBCOMPONENT_SRC`), and
  `./meet.sh stack down <name>`. The Playwright browser installs without `--with-deps`, so no sudo is
  needed.

  CI splits the specs into three jobs (the `wc-e2e` matrix in `.github/workflows/ci.yaml`, each passing
  its files through `./meet.sh test-e2e-webcomponent -- <args>`); the last one runs every spec the others
  do not list, so a new spec file runs there until it is given a group.

## Gotchas

- Two embedding modes share this API surface: this inline webcomponent and a cross-document
  `<iframe>` (bridged by `IframeBridgeService` in the library over `postMessage`). Keep the
  attribute/command/event contract identical for both; both are parametrized in the e2e suites.
- `IframeBridgeService` starts from an app initializer of the SPA shell (`src/app/app.config.ts`), so
  the iframe listens and posts events on every screen. It imports `EmbeddedCommandService` as a type
  only: the meeting page (`MeetingComponent`) attaches it, which keeps LiveKit out of the eager
  bundle. A command received before that is rejected with the phase warning.
- After changing the library, rebuild the bundle and re-deploy: the loader serves whatever is in the
  backend's `public/webcomponent/`, so a stale bundle silently masks your change.
- The Angular `wc` configuration builds with `outputHashing: none` and optimization on.
