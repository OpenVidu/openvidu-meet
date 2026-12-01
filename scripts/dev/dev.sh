# Sourced by meet.sh for the dev command only, so no CI workflow watches this file.

# Check if meet-pro directory exists and is a valid git repository
check_meet_pro_exists() {
  local pro_dir="meet-pro"

  # Check if directory exists
  if [ ! -d "$pro_dir" ]; then
    return 1
  fi

  # Check if it's a git repository
  if [ ! -d "$pro_dir/.git" ]; then
    return 1
  fi

  # Check if the git remote matches the expected repository
  local remote_url
  remote_url=$(git -C "$pro_dir" config --get remote.origin.url 2>/dev/null || echo "")

  if echo "$remote_url" | grep -q "OpenVidu/openvidu-meet-pro"; then
    return 0
  else
    return 1
  fi
}

# Helper: Prompt user to select edition (CE or PRO)
select_edition() {
  # Stores the result in SELECTED_EDITION rather than printing it, so the prompt reaches the terminal.
  if [ -n "$EDITION" ]; then
    if [ "$EDITION" = "pro" ]; then
      require_meet_pro
    fi

    SELECTED_EDITION="$EDITION"
    return
  fi

  if ! check_meet_pro_exists; then
    SELECTED_EDITION="ce"
    return
  fi

  if [ ! -t 0 ]; then
    echo -e "${YELLOW}meet-pro is cloned but stdin is not a terminal: running CE (pass --pro or --ce to choose).${NC}"
    SELECTED_EDITION="ce"
    return
  fi

  echo -e "${YELLOW}Meet PRO repository detected!${NC}"
  echo -e "${GREEN}Which edition do you want to run?${NC}"
  echo -e "  ${BLUE}1)${NC} Community Edition (CE)"
  echo -e "  ${BLUE}2)${NC} Professional Edition (PRO)"
  echo
  printf "Enter your choice (1 or 2): "
  read CHOICE
  echo

  case "$CHOICE" in
    1)
      echo -e "${GREEN}Starting Community Edition (CE)...${NC}"
      SELECTED_EDITION="ce"
      ;;
    2)
      echo -e "${GREEN}Starting Professional Edition (PRO)...${NC}"
      SELECTED_EDITION="pro"
      ;;
    *)
      echo -e "${YELLOW}Invalid choice. Defaulting to Community Edition (CE)...${NC}"
      SELECTED_EDITION="ce"
      ;;
  esac
}

# Helper: Add common commands (typings)
add_common_dev_commands() {
  # Typings watcher. It generates the typings-ready.flag file when done for other watchers to wait on.
  CMD_NAMES+=("typings-ce")
  CMD_COLORS+=("bgGreen.black")
  CMD_COMMANDS+=("./scripts/dev/watch-typings.sh ce")
}

add_testapp_commands() {
  local edition="$1"
  local wc_public_dir=""

  if [ "$edition" = "pro" ]; then
    wc_public_dir="MEET_BACKEND_PUBLIC_DIR=$(pwd)/meet-pro/backend/public "
  fi

  # Testapp (Angular UI + webhook bridge on :5080/:5081)
  CMD_NAMES+=("testapp")
  CMD_COLORS+=("bgMagenta.white")
  CMD_COMMANDS+=("node ./scripts/dev/watch-with-typings-guard.mjs 'pnpm run dev:testapp'")

  # The testapp loads the webcomponent bundle the backend serves, so it must be rebuilt alongside
  CMD_NAMES+=("webcomponent")
  CMD_COLORS+=("bgBlue.white")
  CMD_COMMANDS+=("${wc_public_dir}node ./scripts/dev/watch-with-typings-guard.mjs 'pnpm run dev:webcomponent'")
}

# Helper: Add CE-specific commands (backend, frontend)
add_ce_commands() {
  # REST API docs watcher
  CMD_NAMES+=("rest-api-docs")
  CMD_COLORS+=("bgGray")
  CMD_COMMANDS+=("pnpm run dev:rest-api-docs")

  # Run backend
  CMD_NAMES+=("backend")
  CMD_COLORS+=("cyan")
  CMD_COMMANDS+=("node ./scripts/dev/watch-with-typings-guard.mjs 'pnpm run dev:backend'")

  # Run frontend
  CMD_NAMES+=("frontend")
  CMD_COLORS+=("magenta")
  CMD_COMMANDS+=("node ./scripts/dev/watch-with-typings-guard.mjs 'pnpm run dev:frontend'")
}

# Helper: Add PRO-specific commands. The PRO frontend compiles the library from source like CE, and the PRO
# backend runs on the CE backend's dist, so the CE backend is rebuilt on change.
add_pro_commands() {
  CMD_NAMES+=("typings-pro")
  CMD_COLORS+=("bgGreen.black")
  CMD_COMMANDS+=("./scripts/dev/watch-typings.sh pro @openvidu-meet-pro/typings")

  CMD_NAMES+=("backend-ce-watch")
  CMD_COLORS+=("bgCyan.white")
  CMD_COMMANDS+=("node ./scripts/dev/watch-with-typings-guard.mjs 'pnpm run --filter @openvidu-meet/backend build:watch'")

  CMD_NAMES+=("backend-pro")
  CMD_COLORS+=("cyan")
  CMD_COMMANDS+=("node ./scripts/dev/watch-with-typings-guard.mjs 'pnpm run dev:pro-backend'")

  CMD_NAMES+=("frontend-pro")
  CMD_COLORS+=("magenta")
  CMD_COMMANDS+=("node ./scripts/dev/watch-with-typings-guard.mjs 'pnpm run dev:pro-frontend'")
}

# Helper: Launch all development watchers using concurrently
launch_dev_watchers() {
  local edition="$1"

  echo -e "${YELLOW}⏳ Launching all development watchers...${NC}"
  echo -e "${BLUE}Edition: ${edition}${NC}"
  echo -e "${BLUE}Processes: ${#CMD_NAMES[@]}${NC}"
  echo

  # Build concurrently arguments from arrays
  local names_arg=$(IFS=,; echo "${CMD_NAMES[*]}")
  local colors_arg=$(IFS=,; echo "${CMD_COLORS[*]}")

  # Not through `pnpm exec`: on Ctrl+C it returns before the watchers stop, so their output lands after the prompt
  ./node_modules/.bin/concurrently -k \
    --names "$names_arg" \
    --prefix-colors "$colors_arg" \
    "${CMD_COMMANDS[@]}"
}

# Start development mode with watchers
dev() {
  local include_testapp=false

  for arg in "$@"; do
    case "$arg" in
      --testapp)
        include_testapp=true
        ;;
      --pro|--ce)
        ;;
      --skip-install|--skip-build|--skip-typings)
        ;;
      --webcomponent)
        echo -e "${RED}Error: '--webcomponent' is not a flag. The webcomponent bundle watcher starts with '--testapp'.${NC}"
        exit 1
        ;;
      *)
        echo -e "${RED}Error: Unknown option '$arg' for 'dev'. Supported: --testapp, --pro, --ce${NC}"
        exit 1
        ;;
    esac
  done

  echo -e "${BLUE}=============================================${NC}"
  echo -e "${BLUE}  🚀 Starting OpenVidu Meet in dev mode...${NC}"
  echo -e "${BLUE}=============================================${NC}"
  echo

  install_dependencies

  # Determine which edition to run (CE or PRO)
  select_edition
  local edition=${SELECTED_EDITION:-ce}
  echo

  # Initialize command arrays
  CMD_NAMES=()
  CMD_COLORS=()
  CMD_COMMANDS=()

  # Add common commands (typings)
  add_common_dev_commands

  if [ "$include_testapp" = true ]; then
    add_testapp_commands "$edition"
  fi

  # Add edition-specific commands
  if [ "$edition" = "pro" ]; then
    add_pro_commands
  else
    add_ce_commands
  fi

  # Launch all watchers
  launch_dev_watchers "$edition"
}
