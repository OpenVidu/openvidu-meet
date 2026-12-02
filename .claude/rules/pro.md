---
paths:
    - 'meet-pro/**'
    - 'meet.sh'
    - 'scripts/**'
---

# PRO edition

PRO lives in the private repository cloned at `./meet-pro` and runs through the same `./meet.sh` with
`--pro`; without it every command acts on CE. `meet-pro/CLAUDE.md` holds how PRO extends CE and loads
when a file under `meet-pro/` is touched.

```bash
./meet.sh clone-pro                    # once: clones meet-pro into ./meet-pro (a worktree too), then ./meet.sh install
./meet.sh doctor                       # pro-backend / pro-frontend lines: is the PRO build up to date
./meet.sh build --pro                  # CE typings, backend and webcomponent, then PRO typings, backend and frontend
./meet.sh dev --pro                    # PRO watchers (never asks for the edition when --pro or --ce is given)
./meet.sh stack up <name> --pro        # isolated PRO backend (after build --pro); stack run / down as for CE
./meet.sh stack run <name> -- ./meet.sh test-e2e-frontend --skip-install -- <specs>   # CE suites on PRO
./meet.sh start --prod --pro           # run the built PRO backend
./meet.sh verify --pro                 # PRO's definition of done: format, shared versions, PRO OpenSpec, build, backend and frontend unit tests
./meet.sh build-docker <image> --pro   # PRO Docker image (meet-pro/docker/Dockerfile)
```

PRO is committed and pushed from `meet-pro/` (branch `master`, its own pull requests and its own CI,
which checks out CE `main` or the `ce-ref:` a PRO pull request names in its description). Its specs live in
`meet-pro/openspec/`; run the OpenSpec CLI from `meet-pro/` for them.
