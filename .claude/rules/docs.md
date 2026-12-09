---
paths:
    - 'meet-ce/typings/src/embedded/**'
    - 'meet-ce/backend/openapi/**'
    - 'openspec/**'
    - 'CHANGELOG.md'
---

# Documentation (openvidu.io)

The user documentation lives in the openvidu.io repository, expected as a sibling checkout at
`../openvidu.io`. Meet changes go to its `next` branch (the version in development), edited and
committed in place, without a worktree. Each spec's `## Purpose` names the pages that document it.

- Feature pages: `docs/meet/` (features, embedded tutorials and reference, deployment).
- Embedded API reference: when `meet-ce/typings/src/embedded/` changes, regenerate it with
  `./meet.sh build-webcomponent-doc ../openvidu.io/shared/meet` (writes
  `shared/meet/webcomponent/{attributes,commands,events}.md`; without a target directory it lands in
  the git-ignored `docs/webcomponent/`).
- REST API reference: when the public OpenAPI changes, regenerate it with
  `./meet.sh build-rest-api-doc ../openvidu.io/docs/meet/embedded/reference/api.html`.
- Screenshots and videos (`docs/assets/{images,videos}/meet/`): the `meet-docs-sync` skill lists the stale
  ones and recaptures them in place with `meet-screenshots` and `meet-videos`.
- Release notes (`docs/meet/releases.md`) are written on release day, not by each change.
