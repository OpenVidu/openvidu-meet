#!/bin/bash

set -e

# Colors for messages
BLUE='\033[0;34m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Global flags (can be set via environment or arguments)
SKIP_INSTALL=${SKIP_INSTALL:-false}
SKIP_BUILD=${SKIP_BUILD:-false}
SKIP_TYPINGS=${SKIP_TYPINGS:-false}
BASE_HREF=${BASE_HREF:-/}
EDITION=${EDITION:-}

# pnpm at the version `packageManager` pins. When it is missing, Corepack (shipped with Node 24) installs
# it into a folder of the user, without a prompt or sudo, so a new machine, an agent or CI never stops here.
check_pnpm() {
  local bin_dir="$HOME/.local/share/openvidu-meet/bin"

  if command -v pnpm >/dev/null 2>&1; then
    return 0
  fi

  export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

  if [ ! -x "$bin_dir/pnpm" ]; then
    if ! command -v corepack >/dev/null 2>&1; then
      printf "${RED}Error: pnpm is not installed and this Node.js has no Corepack. Install Node.js 24 or pnpm $(node -p "require('./package.json').packageManager.split('@')[1]") (https://pnpm.io/installation).${NC}\n"
      exit 1
    fi

    printf "${YELLOW}pnpm is not installed: installing the pinned version with Corepack into $bin_dir${NC}\n"
    mkdir -p "$bin_dir"
    corepack enable pnpm --install-directory "$bin_dir" || exit 1
    printf "${YELLOW}Add $bin_dir to your PATH to use pnpm outside meet.sh.${NC}\n"
  fi

  export PATH="$bin_dir:$PATH"
}


# Parse global flags from arguments
parse_global_flags() {
  SKIP_INSTALL=false
  SKIP_BUILD=false
  SKIP_TYPINGS=false
  BASE_HREF="/"
  EDITION=""

  while [ $# -gt 0 ]; do
    case "$1" in
      --skip-install)
        SKIP_INSTALL=true
        ;;
      --skip-build)
        SKIP_BUILD=true
        ;;
      --skip-typings)
        SKIP_TYPINGS=true
        ;;
      --base-href)
        shift
        BASE_HREF="$1"
        ;;
      --base-href=*)
        BASE_HREF="${1#*=}"
        ;;
      --pro)
        EDITION=pro
        ;;
      --ce)
        EDITION=ce
        ;;
      *)
        # Unknown argument, ignore
        ;;
    esac
    shift
  done
}


# Function to display help
show_help() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   OpenVidu Meet - Build Script${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo
  echo -e "${GREEN}Usage:${NC} ./meet.sh [command] [options]"
  echo
  echo -e "${GREEN}Global Options (can be used with any command):${NC}"
  echo -e "  ${YELLOW}--skip-install${NC}    Skip dependency installation (useful in CI)"
  echo -e "  ${YELLOW}--skip-build${NC}      Skip build steps (for testing only)"
  echo -e "  ${YELLOW}--skip-typings${NC}    Skip typings build (when already built)"
  echo -e "  ${YELLOW}--base-href <path>${NC} Set base href for frontend build (default: /)"
  echo -e "  ${YELLOW}--pro${NC}             Act on the PRO edition (./meet-pro, see clone-pro) in build, start, dev, stack up"
  echo "                     and build-docker; without it they act on CE"
  echo
  echo -e "${GREEN}Commands:${NC}"
  echo
  echo -e "  ${BLUE}install${NC}"
  echo "    Install all dependencies (pnpm install)"
  echo
  echo -e "  ${BLUE}doctor${NC}"
  echo "    Check the local environment (dependencies, built bundles, Docker deployment, LAN IP), one line per check"
  echo "    --fix: apply the fixes marked (auto): install, typings, Docker deployment, LiveKit webhooks, Playwright browsers"
  echo
  echo -e "  ${BLUE}verify${NC}"
  echo "    Tell whether the current change is ready: formatting, OpenSpec, OpenAPI and the unit suites it affects"
  echo -e "    ${YELLOW}Options:${NC} --base <ref>   Diff against <ref> (default: merge base with origin/main)"
  echo -e "             ${NC} --all          Every check, regardless of the diff"
  echo -e "             ${NC} --only <ids>   Only these checks (format, openspec, openapi, agents, affected, static, backend-unit, frontend-unit, wc-unit)"
  echo -e "             ${NC} --list         Print what would run and why"
  echo -e "             ${NC} --fix          Format the files the format check would fail"
  echo -e "             ${NC} --pro          Verify the PRO edition (./meet-pro): format, shared versions, OpenSpec, build, backend and frontend unit tests"
  echo
  echo -e "  ${BLUE}affected${NC}"
  echo "    Say which integration and e2e tests the current change needs to run locally, with the commands"
  echo -e "    ${YELLOW}Options:${NC} --base <ref>   Diff against <ref> (default: merge base with origin/main)"
  echo -e "             ${NC} --stdin        Read the changed files from stdin instead of the diff"
  echo -e "             ${NC} --check        Fail when a test or an OpenSpec capability is missing from the map"
  echo
  echo -e "  ${BLUE}stack up|run|env|list|down <name>${NC}"
  echo "    Isolated backend on the shared Docker deployment: its own port, Mongo database, Redis DB and S3 subbucket"
  echo -e "    ${YELLOW}Usage:${NC} stack up <name> [--primary] [--testapp] [--pro] | stack run <name> -- <command> | stack env <name> | stack list | stack down <name>"
  echo "    --testapp also starts the webcomponent testapp and its webhook bridge on ports of their own, wired to the stack"
  echo "    --pro runs the PRO backend (meet-pro/backend) instead of the CE one; build it first with 'build --pro'"
  echo "    MEET_CHAT_SAVE_TRANSPORT=websocket before 'stack up' and 'stack run' starts the backend and runs the tests with that chat save transport"
  echo
  echo -e "  ${BLUE}build${NC}"
  echo "    Build all project components (typings, frontend, backend, webcomponent)"
  echo "    --pro builds the PRO edition: CE typings, backend and webcomponent, then the PRO typings, backend and frontend"
  echo
  echo -e "  ${BLUE}build-typings${NC}"
  echo "    Build only the shared typings"
  echo
  echo -e "  ${BLUE}build-webcomponent${NC}"
  echo "    Build only the webcomponent package"
  echo
  echo -e "  ${BLUE}build-testapp${NC}"
  echo "    Build the webcomponent testapp"
  echo
  echo -e "  ${BLUE}test-unit-webcomponent${NC}"
  echo "    Run unit tests for the webcomponent project"
  echo
  echo -e "  ${BLUE}test-unit-backend${NC}"
  echo "    Run unit tests for the backend project"
  echo
  echo -e "  ${BLUE}test-unit-frontend${NC}"
  echo "    Run unit tests for the frontend shared-meet-components library (Karma, headless Chrome)"
  echo
  echo -e "  ${BLUE}lint-backend${NC}"
  echo "    Run ESLint over the backend project (fails on any error or warning)"
  echo
  echo -e "  ${BLUE}lint-frontend${NC}"
  echo "    Run ESLint over the frontend project (fails on any error or warning)"
  echo
  echo -e "  ${BLUE}lint-webcomponent${NC}"
  echo "    Run ESLint over the webcomponent project only (fails on any error or warning)"
  echo
  echo -e "  ${BLUE}test-e2e-webcomponent${NC}"
  echo "    Run end-to-end tests for the webcomponent project (Playwright '--project=webcomponent')"
  echo -e "    ${YELLOW}Options:${NC} --force-install-browsers    Force reinstall of Playwright browsers"
  echo -e "             ${NC} --skip-install-browsers     Skip Playwright browsers installation"
  echo -e "             ${NC} -- <args>                   Pass the rest to Playwright (spec files, --grep...)"
  echo
  echo -e "  ${BLUE}test-e2e-frontend${NC}"
  echo "    Run end-to-end tests for the frontend project (Playwright '--project=spa')"
  echo -e "    ${YELLOW}Options:${NC} --force-install-browsers    Force reinstall of Playwright browsers"
  echo -e "             ${NC} --skip-install-browsers     Skip Playwright browsers installation"
  echo -e "             ${NC} -- <args>                   Pass the rest to Playwright (spec files, --grep...)"
  echo
  echo -e "  ${BLUE}test-e2e-console${NC}"
  echo "    Run end-to-end tests of the console pages (Playwright '--project=console')"
  echo -e "    ${YELLOW}Options:${NC} same as test-e2e-frontend"
  echo
  echo -e "  ${BLUE}dev${NC}"
  echo "    Start development mode with watchers"
  echo -e "    ${YELLOW}Options:${NC} --testapp            Include testapp + webhook bridge (:5080/:5081) and webcomponent watcher"
  echo -e "             ${NC} --pro | --ce         Edition to run; without either it asks when meet-pro is cloned and"
  echo "                                  stdin is a terminal, and runs CE otherwise"
  echo
  echo -e "  ${BLUE}start${NC}"
  echo "    Start OpenVidu Meet in production or CI mode"
  echo -e "    ${YELLOW}Options:${NC} --prod    Start in production mode"
  echo -e "            ${NC} --ci      Start in CI mode"
  echo -e "            ${NC} --pro     Start the PRO backend (its frontend must be built: build --pro)"
  echo
  echo -e "  ${BLUE}start-testapp${NC}"
  echo "    Start the webcomponent testapp (Angular UI + webhook bridge on :5080/:5081)"
  echo "    Required by the webcomponent Playwright e2e suite in CI workflows"
  echo
  echo -e "  ${BLUE}build-webcomponent-doc${NC} [output_dir]"
  echo "    Generate webcomponent documentation"
  echo
  echo -e "  ${BLUE}build-rest-api-doc${NC} [output_dir] [--pro]"
  echo "    Generate REST API documentation (with --pro, the PRO edition's: its backend's doc:api script)"
  echo
  echo -e "  ${BLUE}build-info${NC}"
  echo "    Stamp the real git commit + build date into the backend's info.json (GET /info)."
  echo "    No-op outside a git checkout. Also run automatically by 'build', 'start' and 'build-docker'."
  echo
  echo -e "  ${BLUE}build-docker${NC} <image-name> [--demos] [--pro]"
  echo "    Build Docker image (use --demos for demo deployment, --pro for the PRO edition)"
  echo
  echo -e "  ${BLUE}help${NC}"
  echo "    Show this help message"
  echo
  echo -e "  ${BLUE}clone-pro${NC}"
  echo "    Clone the private 'meet-pro' repository into ./meet-pro if you have access (in a worktree, from the main checkout's clone)"
  echo
  echo -e "  ${BLUE}set-version${NC} <version>"
  echo "    Set the \"version\" field in the root, backend, frontend and meet-demo package.json at once,"
  echo "    add the new release to CHANGELOG.md as \"(unreleased)\" if missing, and drop \"(unreleased)\""
  echo "    from every other release, and from the new one too when the version has no prerelease suffix"
  echo "    Examples: ./meet.sh set-version 3.10.0-dev (opens 3.10.0, marks 3.9.0 as released)"
  echo "              ./meet.sh set-version 3.10.0 (marks 3.10.0 as released)"
  echo
}

# Install dependencies
install_dependencies() {
  if [ "$DEPENDENCIES_INSTALLED" = true ]; then
    return 0
  fi

  if [ "$SKIP_INSTALL" = true ]; then
    echo -e "${YELLOW}Skipping dependency installation (--skip-install flag)${NC}"
    return 0
  fi

  check_pnpm
  echo -e "${BLUE}Installing dependencies...${NC}"

  if [ -f meet-pro/backend/package.json ] || [ -f meet-pro/frontend/package.json ]; then
    install_with_meet_pro
  else
    pnpm install --frozen-lockfile
  fi

  DEPENDENCIES_INSTALLED=true
}

# The committed lockfile covers meet-ce only, so an install with meet-pro cloned can never be frozen.
# It resolves meet-pro on top of the lockfile and puts the lockfile back, unless a meet-ce manifest
# changed and the lockfile has to follow it.
install_with_meet_pro() {
  local committed_lockfile
  local ce_dependencies_changed=false

  git diff --quiet HEAD -- pnpm-lock.yaml pnpm-workspace.yaml package.json patches testapp/package.json \
    ':(glob)meet-ce/**/package.json' 2>/dev/null || ce_dependencies_changed=true

  local status=0

  committed_lockfile=$(mktemp)
  cp pnpm-lock.yaml "$committed_lockfile"
  pnpm install --no-frozen-lockfile || status=$?

  if [ "$ce_dependencies_changed" = false ]; then
    cp "$committed_lockfile" pnpm-lock.yaml
  elif ! cmp -s "$committed_lockfile" pnpm-lock.yaml; then
    echo -e "${YELLOW}pnpm-lock.yaml now holds meet-pro entries: regenerate it in a checkout without meet-pro (a git worktree has none) before committing it.${NC}"
  fi

  rm -f "$committed_lockfile"
  return "$status"
}

# Stamps the real git commit + build date into the backend's info.json (surfaced by GET
# /info). Only does this inside a git checkout; outside one (e.g. the Docker builder stage,
# which doesn't copy .git) it leaves the file untouched, keeping whatever was already stamped
# into it. info.json is gitignored (a commit can't correctly embed its own hash) and often
# just absent — system-info.utils.ts falls back to 'unknown' when it can't read it. It sits
# next to the backend's package.json, outside src/, so it isn't part of the TypeScript compile
# and this can run at any point in the pipeline, not just right before tsc.
require_meet_pro() {
  if [ ! -f meet-pro/backend/package.json ]; then
    echo -e "${RED}Error: --pro needs the meet-pro repository at ./meet-pro. Run './meet.sh clone-pro' first.${NC}"
    exit 1
  fi
}

stamp_backend_info() {
  local backend_dir="meet-ce/backend"

  if [ "$EDITION" = "pro" ]; then
    backend_dir="meet-pro/backend"
  fi

  local info_file="$backend_dir/info.json"

  if ! git -C "$backend_dir" rev-parse HEAD >/dev/null 2>&1; then
    return 0
  fi

  local git_commit
  local build_date
  git_commit=$(git -C "$backend_dir" rev-parse HEAD)
  build_date=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

  cat > "$info_file" <<EOF
{
	"gitCommit": "${git_commit}",
	"buildDate": "${build_date}"
}
EOF

  echo -e "${GREEN}✓ Stamped backend info.json (commit ${git_commit:0:12}, ${build_date})${NC}"
}

# Build typings
build_typings() {
  if [ "$TYPINGS_BUILT" = true ]; then
    return 0
  fi

  if [ "$SKIP_TYPINGS" = true ]; then
    echo -e "${YELLOW}Skipping typings build (--skip-typings flag)${NC}"
    return 0
  fi

  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Building Typings${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo
  install_dependencies
  pnpm run build:typings
  TYPINGS_BUILT=true
  echo -e "${GREEN}✓ Typings built successfully!${NC}"
}

# Build entire project
build_project() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Building OpenVidu Meet${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies
  echo

  stamp_backend_info

  export BASE_HREF

  if [ "$EDITION" = "pro" ]; then
    require_meet_pro
    echo -e "${GREEN}Building the PRO edition...${NC}"
    pnpm run build:pro
  else
    echo -e "${GREEN}Building all components...${NC}"
    pnpm run build
  fi

  echo
  echo -e "${GREEN}✓ Build completed successfully!${NC}"
}

# Build only webcomponent
build_webcomponent() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Building Webcomponent${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies
  build_typings
  echo

  echo -e "${GREEN}Building webcomponent...${NC}"
  pnpm run build:webcomponent

  echo
  echo -e "${GREEN}✓ Webcomponent build completed successfully!${NC}"
}

# Build testapp
build_testapp() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Building TestApp${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies
  build_typings
  echo

  echo -e "${GREEN}Building testapp...${NC}"
  pnpm run build:testapp
  echo -e "${GREEN}✓ Testapp build completed successfully!${NC}"
}

# Run unit tests for webcomponent
test_unit_webcomponent() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Running Webcomponent Unit Tests${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies

  echo -e "${GREEN}Running webcomponent unit tests...${NC}"
  pnpm run test:unit-webcomponent
}

# Run unit tests for backend
test_unit_backend() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Running Backend Unit Tests${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies

  echo -e "${GREEN}Running backend unit tests...${NC}"
  pnpm run test:unit-backend
}

# Run ESLint over the backend project
lint_backend() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Linting Backend (ESLint)${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies
  # The backend uses type-checked lint rules, which resolve @openvidu-meet/typings
  # from its built output, so the typings package must exist beforehand.
  build_typings

  echo -e "${GREEN}Running ESLint on the backend...${NC}"
  pnpm --filter @openvidu-meet/backend run lint

  echo -e "${GREEN}Running the API naming lint...${NC}"
  node scripts/lint-api-naming.mjs
}

# Run ESLint over the frontend project
lint_frontend() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Linting Frontend (ESLint)${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies

  echo -e "${GREEN}Running ESLint on the frontend...${NC}"
  pnpm --filter @openvidu-meet/frontend run lint
}

# Run ESLint over the webcomponent project only (webcomponent/src + webcomponent/tests), so a
# webcomponent-only change gets linted without pulling in the frontend/library sources lint-frontend
# also covers.
lint_webcomponent() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Linting WebComponent (ESLint)${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies

  echo -e "${GREEN}Running ESLint on the webcomponent...${NC}"
  pnpm --filter @openvidu-meet/frontend run lint:webcomponent
}

# Run unit tests for the frontend shared-meet-components library (Karma)
test_unit_frontend() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Running Frontend Library Unit Tests${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies
  # The library imports @openvidu-meet/typings, which is not path-mapped to source,
  # so its built output must exist before Karma compiles the specs.
  build_typings

  # Karma needs a Chrome/Chromium binary. Honor an explicit CHROME_BIN or a
  # system Chrome; otherwise fall back to the Playwright-managed Chromium so the
  # runner needs nothing preinstalled.
  if [ -z "$CHROME_BIN" ] \
    && ! command -v google-chrome >/dev/null 2>&1 \
    && ! command -v google-chrome-stable >/dev/null 2>&1 \
    && ! command -v chromium >/dev/null 2>&1 \
    && ! command -v chromium-browser >/dev/null 2>&1; then
    ensure_playwright_chromium false false
    CHROME_BIN="$(node -e 'console.log(require("playwright-core").chromium.executablePath())')"
    export CHROME_BIN
    echo -e "${YELLOW}Using Playwright Chromium for Karma: ${CHROME_BIN}${NC}"
  fi

  echo -e "${GREEN}Running frontend library unit tests...${NC}"
  pnpm run test:unit-frontend
}

# Ensure Playwright Chromium browser is installed in a shared cache
ensure_playwright_chromium() {
  local force_install="$1"
  local skip_install_browsers="$2"

  # Exported so the Playwright run that follows finds the browsers where they were installed, as in CI.
  export PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS_PATH:-/tmp/ms-playwright}

  if [ "$skip_install_browsers" = true ]; then
    echo -e "${YELLOW}Skipping Playwright browsers installation (--skip-install-browsers flag).${NC}"
    return 0
  fi

  echo -e "${GREEN}Preparing Playwright browsers (chromium)...${NC}"
  mkdir -p "$PLAYWRIGHT_BROWSERS_PATH"

  MARKER_FILE="$PLAYWRIGHT_BROWSERS_PATH/.playwright_chromium_installed"

  local force_arg=""
  if [ "$force_install" = true ]; then
    echo -e "${YELLOW}Force install requested. Reinstalling Playwright browsers (chromium).${NC}"
    force_arg="--force"
  fi

  echo -e "${GREEN}Installing Playwright browsers (chromium)...${NC}"
  # Use a single deterministic CLI path to avoid version-resolution discrepancies.
  node ./node_modules/@playwright/test/cli.js install chromium $force_arg
  PLAYWRIGHT_VER=$(node ./node_modules/@playwright/test/cli.js --version 2>/dev/null || true)

  echo "installed_at=$(date --iso-8601=seconds)" > "$MARKER_FILE" || true
  echo "playwright_version=$PLAYWRIGHT_VER" >> "$MARKER_FILE" || true
}

# Runs a Playwright suite of the frontend package: run_e2e <title> <package script> [flags] [-- <playwright args>]
run_e2e() {
  local title="$1" script="$2"
  shift 2

  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Running ${title} Tests${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  FORCE_INSTALL=false
  SKIP_INSTALL_BROWSERS=false
  PLAYWRIGHT_ARGS=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --force-install-browsers|--force-install|-f)
        FORCE_INSTALL=true
        ;;
      --skip-install-browsers)
        SKIP_INSTALL_BROWSERS=true
        ;;
      --)
        shift
        PLAYWRIGHT_ARGS=("$@")
        break
        ;;
    esac
    shift
  done

  install_dependencies

  ensure_playwright_chromium "$FORCE_INSTALL" "$SKIP_INSTALL_BROWSERS"

  pnpm --filter @openvidu-meet/frontend run "$script" "${PLAYWRIGHT_ARGS[@]}"
}

# Start OpenVidu Meet services in prod or ci mode
start() {
  MODE=""
  for arg in "$@"; do
    case "$arg" in
      --prod)
        MODE="prod" ;;
      --ci)
        MODE="ci" ;;
    esac
  done

  if [ -z "$MODE" ]; then
    echo -e "${RED}Error: start command requires --prod or --ci option${NC}"
    echo -e "${YELLOW}Usage: ./meet.sh start --prod  or  ./meet.sh start --ci${NC}"
    exit 1
  fi

  local backend_dir="meet-ce/backend"

  if [ "$EDITION" = "pro" ]; then
    require_meet_pro
    backend_dir="meet-pro/backend"
  fi

  if [ "$SKIP_BUILD" != true ]; then
    echo -e "${BLUE}Building backend...${NC}"
    install_dependencies
    build_typings
    stamp_backend_info
    pnpm run build:backend

    if [ "$EDITION" = "pro" ]; then
      pnpm run build:pro-typings
      pnpm run build:pro-backend
    fi
  fi

  # Run from the backend directory so dotenv resolves '.env.test' / '.env.dev' relative to it.
  case "$MODE" in
    prod)
      echo -e "${BLUE}Starting in production mode...${NC}"
      cd "$backend_dir" && NODE_ENV=production node dist/src/server.js
      ;;
    ci)
      echo -e "${BLUE}Starting in CI mode...${NC}"
      cd "$backend_dir" && NODE_ENV=ci node dist/src/server.js
      ;;
  esac
}

# Start the webcomponent testapp
start_testapp() {
  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Starting Webcomponent TestApp${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  install_dependencies
  echo -e "${GREEN}Starting webcomponent testapp (ng serve + webhook bridge)...${NC}"
  pnpm run start:testapp
}

# Build webcomponent documentation
build_webcomponent_doc() {
  local output_dir="$1"

  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Building Webcomponent Docs${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  check_pnpm

  echo -e "${GREEN}Generating webcomponent documentation...${NC}"
  pnpm run build:webcomponent-doc

  if [ -n "$output_dir" ]; then
    output_dir="${output_dir%/}"

    if [ ! -d "$output_dir" ]; then
      echo -e "${YELLOW}Creating output directory: $output_dir${NC}"
      mkdir -p "$output_dir"
    fi

    if [ -f "docs/webcomponent/events.md" ] && \
       [ -f "docs/webcomponent/commands.md" ] && \
       [ -f "docs/webcomponent/attributes.md" ]; then
      echo -e "${GREEN}Copying documentation to: $output_dir/webcomponent${NC}"
      mkdir -p "$output_dir"/webcomponent
      cp docs/webcomponent/{events,commands,attributes}.md "$output_dir"/webcomponent/
      echo -e "${GREEN}✓ Documentation copied successfully!${NC}"
      rm -f docs/webcomponent/{events,commands,attributes}.md
      rmdir docs/webcomponent 2>/dev/null || true
    else
      echo -e "${RED}Error: Documentation files not found in docs/webcomponent/ directory${NC}"
      exit 1
    fi
  else
    echo -e "${YELLOW}No output directory specified. Documentation remains in docs/ directory.${NC}"
    output_dir="docs"
  fi

  local abs_path
  if command -v realpath >/dev/null 2>&1; then
    abs_path=$(realpath "$output_dir")
  elif command -v readlink >/dev/null 2>&1; then
    abs_path=$(readlink -f "$output_dir" 2>/dev/null || (cd "$output_dir" && pwd))
  else
    abs_path=$(cd "$output_dir" && pwd)
  fi

  echo
  echo -e "${GREEN}✓ Webcomponent documentation generated successfully!${NC}"
  echo -e "${YELLOW}Output directory: ${abs_path}${NC}"
}


# Build REST API documentation
build_rest_api_doc() {
  local output_target=""
  local arg

  # The target may come before or after the edition flags
  for arg in "$@"; do
    case "$arg" in
      --*) ;;
      *) output_target="$arg" ;;
    esac
  done

  local rest_api_doc_dir="meet-ce/backend/public/openapi/"

  if [ "$EDITION" = "pro" ]; then
    require_meet_pro

    if ! node -e "process.exit(require('./meet-pro/backend/package.json').scripts?.['doc:api'] ? 0 : 1)"; then
      echo -e "${RED}Error: --pro needs the 'doc:api' script in meet-pro/backend/package.json, which writes meet-pro/backend/public/openapi/public.html.${NC}"
      exit 1
    fi

    rest_api_doc_dir="meet-pro/backend/public/openapi/"
  fi

  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Building REST API Docs${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  check_pnpm

  # Solo instalar si no existen dependencias locales del backend
  if [ ! -d "node_modules" ] || [ ! -d "meet-ce/backend/node_modules" ]; then
    echo -e "${YELLOW}Backend dependencies not found. Installing minimal backend deps...${NC}"
    pnpm --filter @openvidu-meet/backend install
  else
    echo -e "${GREEN}Backend dependencies already present. Skipping install.${NC}"
  fi

  echo -e "${GREEN}Generating REST API documentation...${NC}"

  if [ "$EDITION" = "pro" ]; then
    pnpm --filter @openvidu-meet-pro/backend run doc:api || exit 1
  else
    pnpm run build:rest-api-docs
  fi

  # Determinar si el parámetro es archivo o directorio
  local output_dir output_file
  if [[ "$output_target" =~ \.html$ ]]; then
    output_dir=$(dirname "$output_target")
    output_file="$output_target"
  else
    output_dir="${output_target%/}"
    output_file="$output_dir/public.html"
  fi

  # Crear carpeta contenedora si no existe
  if [ ! -d "$output_dir" ]; then
    echo -e "${YELLOW}Creating output directory: $output_dir${NC}"
    mkdir -p "$output_dir"
  fi

  # Preguntar si el archivo ya existe
  if [ -f "$output_file" ]; then
    echo -e "${YELLOW}Warning: '$output_file' already exists.${NC}"
    read -rp "Do you want to overwrite it? [y/N]: " confirm
    if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
      echo -e "${RED}Operation cancelled by user.${NC}"
      exit 1
    fi
  fi

  # Copiar documentación
  if [ -f "$rest_api_doc_dir/public.html" ]; then
    echo -e "${GREEN}Copying REST API documentation to: $output_file${NC}"
    cp "$rest_api_doc_dir/public.html" "$output_file"
    echo -e "${GREEN}✓ Documentation copied successfully!${NC}"
  else
    echo -e "${RED}Error: REST API documentation files not found${NC}"
    exit 1
  fi

  echo
  echo -e "${GREEN}✓ REST API documentation generated successfully!${NC}"
  echo -e "${YELLOW}Output file: $(cd "$(dirname "$output_file")" && pwd)/$(basename "$output_file")${NC}"
}

# Set the version field across the root, backend and frontend package.json in one shot, then
# mirror the resolved version into meet-demo/package.json. meet-demo isn't a pnpm workspace member
# (see pnpm-workspace.yaml), so pnpm can't touch it directly and it's patched separately below.
# Resolving via the root package.json (rather than reusing "$new_version" verbatim) also makes this
# correct when a bump keyword (patch/minor/major/...) is passed instead of an explicit version.
set_version() {
  local new_version="$1"

  if [ -z "$new_version" ]; then
    echo -e "${RED}Error: set-version requires a version argument${NC}"
    echo -e "${YELLOW}Usage: ./meet.sh set-version <version>${NC}"
    exit 1
  fi

  check_pnpm
  pnpm version "$new_version" \
    --filter openvidu-meet-workspace \
    --filter @openvidu-meet/backend \
    --filter @openvidu-meet/frontend \
    --no-git-tag-version \
    --no-git-checks

  local resolved_version
  resolved_version=$(node -pe "require('./package.json').version")

  local demo_pkg="meet-demo/package.json"
  if ! grep -q '"version":' "$demo_pkg"; then
    echo -e "${RED}Error: could not find a \"version\" field in ${demo_pkg}${NC}"
    exit 1
  fi

  sed -i "s/\"version\": \"[^\"]*\"/\"version\": \"${resolved_version}\"/" "$demo_pkg"
  echo -e "${GREEN}✓ ${demo_pkg} -> ${resolved_version}${NC}"

  local release="${resolved_version%%-*}"
  local heading="^## ${release}( |$)"

  if ! grep -qE "$heading" CHANGELOG.md; then
    sed -i "0,/^## /s//## ${release} (unreleased)\n\n&/" CHANGELOG.md
  fi

  if [ "$resolved_version" = "$release" ]; then
    sed -i -E "s/^(## [0-9.]+) \(unreleased\)$/\1/" CHANGELOG.md
    echo -e "${GREEN}✓ CHANGELOG.md: ${release} is released, no release left unreleased${NC}"
  else
    sed -i -E "/${heading}/! s/^(## [0-9.]+) \(unreleased\)$/\1/" CHANGELOG.md
    echo -e "${GREEN}✓ CHANGELOG.md: ${release} is the only release left unreleased${NC}"
  fi
}

# Clone private meet-pro repository into repository root
clone_meet_pro() {
  local ssh_url="git@github.com:OpenVidu/openvidu-meet-pro.git"
  local https_url="https://github.com/OpenVidu/openvidu-meet-pro.git"
  local repo_url="${MEET_PRO_REPO_URL:-}"
  local target_dir="meet-pro"

  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Cloning meet-pro (private)${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  if [ -d "$target_dir" ]; then
    echo -e "${YELLOW}Directory '$target_dir' already exists. Skipping clone.${NC}"
    return 0
  fi

  # A worktree copies the main checkout's clone: no network, no SSH key prompt.
  local main_checkout
  main_checkout="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
  if [ -z "$repo_url" ] && [ "$main_checkout" != "$(git rev-parse --show-toplevel)" ] && [ -d "$main_checkout/$target_dir/.git" ]; then
    echo -e "${GREEN}Cloning the main checkout's ./$target_dir into ./$target_dir...${NC}"
    git clone -q "$main_checkout/$target_dir" "$target_dir" || return 1
    git -C "$target_dir" remote set-url origin "$(git -C "$main_checkout/$target_dir" remote get-url origin)"
    echo -e "${GREEN}✓ Repository cloned into ./$target_dir. Next: ./meet.sh install${NC}"
    return 0
  fi

  # SSH when this machine has a key GitHub accepts, HTTPS with the git credentials (or gh) otherwise.
  if [ -z "$repo_url" ]; then
    if GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=5" git ls-remote "$ssh_url" HEAD >/dev/null 2>&1; then
      repo_url="$ssh_url"
    else
      repo_url="$https_url"
    fi
  fi

  echo -e "${GREEN}Cloning '$repo_url' into ./$target_dir...${NC}"

  if GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes" git clone "$repo_url" "$target_dir"; then
    echo
    echo -e "${GREEN}✓ Repository cloned into ./$target_dir. Next: ./meet.sh install${NC}"
    return 0
  fi

  echo
  echo -e "${RED}✗ Failed to clone '$repo_url'.${NC}"
  echo -e "${YELLOW}OpenVidu/openvidu-meet-pro is private: your GitHub account needs access to it, and git needs credentials:${NC}"
  echo "  - an SSH key added to your GitHub account (ssh -T git@github.com must greet you), or"
  echo "  - the GitHub CLI: gh auth login && gh auth setup-git"
  echo "  MEET_PRO_REPO_URL overrides the URL."
  return 1
}

# Build Docker image
build_docker() {
  local image_name="$1"
  shift || true  # Remove first argument (image name)

  # Validate arguments
  if [ -z "$image_name" ]; then
    echo -e "${RED}Error: You need to specify an image name${NC}"
    echo -e "${YELLOW}Usage: ./meet.sh build-docker <image-name> [--demos]${NC}"
    exit 1
  fi

  # Parse flags
  local is_demos=false

  while [ $# -gt 0 ]; do
    case "$1" in
      --demos)
        is_demos=true
        shift
        ;;
      *)
        # ignore unknown flags for forward compatibility
        shift
        ;;
    esac
  done

  # Prepare metadata
  local final_image_name="$image_name"
  local base_href="/"
  local dockerfile="meet-ce/docker/Dockerfile"

  if [ "$EDITION" = "pro" ]; then
    require_meet_pro
    dockerfile="meet-pro/docker/Dockerfile"
  fi
  if [ "$is_demos" = true ]; then
    final_image_name="${image_name}-demos"
    base_href="/openvidu-meet/"
    echo -e "${GREEN}Building demos image: $final_image_name${NC}"
  else
    echo -e "${GREEN}Building production image: $final_image_name${NC}"
  fi

  echo -e "${BLUE}=====================================${NC}"
  echo -e "${BLUE}   Building Docker Image${NC}"
  echo -e "${BLUE}=====================================${NC}"
  echo

  echo -e "${GREEN}Using BASE_HREF: $base_href${NC}"

  # The Docker builder stage doesn't copy .git, so stamp real build info here on the host
  # before the source tree is sent as the build context.
  stamp_backend_info

  export BUILDKIT_PROGRESS=plain
  if docker build --pull --no-cache --rm=true -f "$dockerfile" -t "$final_image_name" --build-arg BASE_HREF="$base_href" .; then
    echo
    echo -e "${GREEN}✓ Docker image '$final_image_name' built successfully!${NC}"
  else
    echo
    echo -e "${RED}✗ Failed to build Docker image '$final_image_name'${NC}"
    exit 1
  fi


}

# Main script logic
main() {
  if [ $# -eq 0 ]; then
    echo -e "${YELLOW}No command specified.${NC}"
    echo
    show_help
    exit 1
  fi

  command="$1"
  shift

  case "$command" in
    help|--help|-h|clone-pro) ;;
    doctor) PATH="$HOME/.local/share/openvidu-meet/bin:$PATH" ;;
    *) check_pnpm ;;
  esac

  # Parse global flags
  parse_global_flags "$@"

  case "$command" in
    install)
      SKIP_INSTALL=false  # Force install even if flag was set
      install_dependencies
      ;;
    doctor)
      node "$(dirname "$0")/scripts/dev/doctor.mjs" "$@"
      ;;
    stack)
      node "$(dirname "$0")/scripts/dev/stack.mjs" "$@"
      ;;
    verify)
      node "$(dirname "$0")/scripts/verify.mjs" "$@"
      ;;
    affected)
      node "$(dirname "$0")/scripts/dev/affected-tests.mjs" "$@"
      ;;
    build)
      build_project
      ;;
    build-typings)
      SKIP_TYPINGS=false  # Force build typings
      build_typings
      ;;
    build-webcomponent)
      build_webcomponent
      ;;
    build-testapp)
      build_testapp
      ;;
    test-unit-webcomponent)
      test_unit_webcomponent
      ;;
    test-unit-backend)
      test_unit_backend
      ;;
    test-unit-frontend)
      test_unit_frontend
      ;;
    lint-backend)
      lint_backend
      ;;
    lint-frontend)
      lint_frontend
      ;;
    lint-webcomponent)
      lint_webcomponent
      ;;
    test-e2e-webcomponent)
      run_e2e "Webcomponent E2E" e2e:playwright:wc "$@"
      ;;
    test-e2e-frontend)
      run_e2e "Frontend E2E" e2e:playwright:spa "$@"
      ;;
    test-e2e-console)
      run_e2e "Console E2E" e2e:playwright:console "$@"
      ;;
    dev)
      # "$@" must be forwarded: dev() parses its own --testapp flag,
      # and parse_global_flags above silently ignores unknown arguments.
      source ./scripts/dev/dev.sh
      dev "$@"
      ;;
    start)
      start "$@"
      ;;
    start-testapp)
      start_testapp
      ;;
    build-webcomponent-doc)
      build_webcomponent_doc "$1"
      ;;
    build-rest-api-doc)
      build_rest_api_doc "$@"
      ;;
    build-info)
      stamp_backend_info
      ;;
    build-docker)
      build_docker "$@"
      ;;
    clone-pro)
      clone_meet_pro
      ;;
    set-version)
      set_version "$1"
      ;;
    help|--help|-h)
      show_help
      ;;
    *)
      echo -e "${RED}Error: Unknown command '$command'${NC}"
      echo
      show_help
      exit 1
      ;;
  esac
}

# Run main function with all arguments
main "$@"
