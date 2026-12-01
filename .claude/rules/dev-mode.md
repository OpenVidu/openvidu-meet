---
paths:
    - 'scripts/dev/**'
    - 'meet.sh'
    - '**/nodemon*.json'
---

# Development mode mechanics

`./meet.sh dev` runs watchers under `concurrently` (typings, REST API docs, backend, frontend). Both
frontends compile the library from source, so there is no library watcher. `dev --pro` runs the PRO
edition: CE and PRO typings, a `build:watch` of the CE backend (the PRO backend runs on its `dist`),
the PRO backend and the PRO frontend, which writes into `meet-pro/backend/public/frontend`. Without
`--pro` or `--ce` it asks only when meet-pro is cloned and stdin is a terminal, and runs CE otherwise.
Two details matter when things look stale:

- The typings watcher writes `meet-ce/typings/dist/typings-ready.flag`; every other watcher runs
  behind `scripts/dev/watch-with-typings-guard.mjs`, which waits for that flag and restarts its
  child when typings recompile. A typings compile error therefore stalls the other watchers by
  design.
- The frontend `ng build --watch` writes **directly into `meet-ce/backend/public/frontend`**, and
  the webcomponent build deploys into `meet-ce/backend/public/webcomponent`. The backend serves
  those directories. `public/` is git-ignored; a stale bundle there is the usual cause of "my change
  isn't showing up"; rebuild rather than debugging the running app.
