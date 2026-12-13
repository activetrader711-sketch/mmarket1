#!/usr/bin/env bash
# ============================================================================
# MIDAS MARKET v2.0 - Interactive Launcher
# ============================================================================
# Run:  bash launcher.sh   (or:  npm run launcher)
#
# Menu options:
#   1) First-time setup     - checks files, creates .env, installs deps
#   2) Start app            - npm start
#   3) Start dev mode       - npm run dev (auto-restart on file changes)
#   4) Docker setup         - docker compose up -d --build
#   5) ngrok tunnel         - exposes localhost:3030 over HTTPS
#   6) Health check         - curls all endpoints and reports status
#   7) Detect bugs / lint   - syntax-checks all JS files
#   8) Fix missing files    - recreates .env, uploads dir, etc.
#   9) Quit
# ============================================================================

set -e
cd "$(dirname "$0")"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

print_banner() {
  echo -e "${CYAN}"
  echo "  ╔═══════════════════════════════════════════════════════════╗"
  echo "  ║     MIDAS MARKET v2.0  -  Launcher                        ║"
  echo "  ║     Digital goods store  ·  Crypto checkout  ·  PWA       ║"
  echo "  ╚═══════════════════════════════════════════════════════════╝"
  echo -e "${NC}"
}

ok()    { echo -e "  ${GREEN}✓ $1${NC}"; }
warn()  { echo -e "  ${YELLOW}⚠ $1${NC}"; }
err()   { echo -e "  ${RED}✗ $1${NC}"; }
info()  { echo -e "  ${BLUE}ℹ $1${NC}"; }

check_file() {
  if [ -f "$1" ]; then ok "$1"; else err "$1 MISSING"; fi
}

menu_setup() {
  echo -e "\n${CYAN}[ First-time setup ]${NC}\n"
  echo "Checking required files..."
  check_file "package.json"
  check_file "server.js"
  check_file ".env.example"
  check_file "lib/store.js"
  check_file "lib/sheets.js"
  check_file "lib/auth.js"
  check_file "lib/payments.js"
  check_file "lib/notify.js"
  check_file "public/index.html"
  check_file "public/admin.html"
  check_file "public/css/styles.css"
  check_file "public/js/common.js"
  check_file "public/js/store.js"
  check_file "public/js/admin.js"
  check_file "apps-script/Code.gs"
  check_file "Dockerfile"
  check_file "docker-compose.yml"

  echo ""
  if [ ! -f ".env" ]; then
    info "Creating .env from .env.example..."
    cp .env.example .env
    ok ".env created"
    warn "Edit .env to set ADMIN_PASSWORD, MERCHANT_USDC_ADDRESS, etc."
  else
    ok ".env already exists"
  fi

  if [ ! -d "node_modules" ]; then
    info "Installing dependencies (npm install)..."
    npm install --no-audit --no-fund
    ok "Dependencies installed"
  else
    ok "node_modules already present"
  fi

  if [ ! -d "public/uploads" ]; then
    info "Creating public/uploads/ directory..."
    mkdir -p public/uploads
    touch public/uploads/.gitkeep
    ok "Uploads directory ready"
  fi

  echo ""
  ok "Setup complete! Run option 2 to start the app."
}

menu_start() {
  echo -e "\n${CYAN}[ Starting app (npm start) ]${NC}\n"
  PORT="${PORT:-3030}"
  info "App will run on http://localhost:${PORT}"
  info "Press Ctrl+C to stop."
  echo ""
  npm start
}

menu_dev() {
  echo -e "\n${CYAN}[ Starting dev mode (npm run dev) ]${NC}\n"
  info "Auto-restart on file changes. Press Ctrl+C to stop."
  echo ""
  npm run dev
}

menu_docker() {
  echo -e "\n${CYAN}[ Docker setup ]${NC}\n"
  if ! command -v docker >/dev/null 2>&1; then
    err "Docker not found. Install it first: https://docs.docker.com/get-docker/"
    return
  fi
  if ! docker compose version >/dev/null 2>&1; then
    err "Docker Compose v2 not found. Install it: https://docs.docker.com/compose/install/"
    return
  fi
  info "Building and starting containers..."
  docker compose up -d --build
  echo ""
  ok "Containers started"
  info "Store:  http://localhost:3030/"
  info "Admin:  http://localhost:3030/admin.html"
  if [ -f ".env" ] && grep -q "NGROK_AUTHTOKEN=." .env; then
    info "ngrok also started - check http://localhost:4040 for the public URL"
  fi
  echo ""
  docker compose ps
}

menu_ngrok() {
  echo -e "\n${CYAN}[ ngrok tunnel ]${NC}\n"
  if ! command -v ngrok >/dev/null 2>&1; then
    err "ngrok not found."
    info "Install it from https://ngrok.com/download"
    info "Or with snap:  sudo snap install ngrok"
    return
  fi
  PORT="${PORT:-3030}"
  # Check if server is already running on the port
  if curl -s "http://localhost:${PORT}/api/version" >/dev/null 2>&1; then
    ok "Server is running on port ${PORT}"
  else
    warn "Server is NOT running on port ${PORT}. Starting it in background..."
    (setsid node server.js > server.log 2>&1 &) ; sleep 2
    if curl -s "http://localhost:${PORT}/api/version" >/dev/null 2>&1; then
      ok "Server started"
    else
      err "Could not start server. Check server.log"
      return
    fi
  fi
  info "Starting ngrok tunnel on port ${PORT}..."
  echo ""
  info "Paste the ngrok URL into netlify/config.js:"
  echo -e "  ${YELLOW}window.MM_API_BASE = 'https://XXXX.ngrok-free.app';${NC}"
  echo ""
  ngrok http "${PORT}"
}

menu_health() {
  echo -e "\n${CYAN}[ Health check ]${NC}\n"
  PORT="${PORT:-3030}"
  BASE="http://localhost:${PORT}"
  if ! curl -s "${BASE}/api/version" >/dev/null 2>&1; then
    err "Server is NOT running on ${BASE}"
    info "Start it with option 2."
    return
  fi
  ok "Server is running"
  echo ""
  echo "Endpoint status:"
  for path in "/" "/admin.html" "/manifest.json" "/sw.js" "/icon.svg" "/api/version" "/api/settings" "/api/products" "/api/sync?since=0" "/api/qr?data=test" "/api/apps-script"; do
    code=$(curl -s -o /dev/null -w "%{http_code}" "${BASE}${path}")
    if [ "$code" = "200" ]; then
      ok "${path}  →  ${code}"
    else
      err "${path}  →  ${code}"
    fi
  done
  echo ""
  V=$(curl -s "${BASE}/api/version" | grep -o '"version":"[^"]*"' | cut -d'"' -f4)
  info "App version: ${V}"
  P=$(curl -s "${BASE}/api/products" | grep -o '"id":"[^"]*"' | wc -l)
  info "Products loaded: ${P}"
}

menu_detect() {
  echo -e "\n${CYAN}[ Detect bugs / syntax check ]${NC}\n"
  echo "Syntax-checking all JS files..."
  local failed=0
  for f in server.js lib/*.js public/js/*.js scripts/*.js; do
    if node -c "$f" >/dev/null 2>&1; then
      ok "$f"
    else
      err "$f - SYNTAX ERROR"
      node -c "$f" 2>&1 | sed 's/^/    /'
      failed=$((failed+1))
    fi
  done
  # apps-script/Code.gs uses .gs extension - copy to .js for syntax check
  if [ -f "apps-script/Code.gs" ]; then
    cp apps-script/Code.gs /tmp/_mm_code_check.js
    if node -c /tmp/_mm_code_check.js >/dev/null 2>&1; then
      ok "apps-script/Code.gs"
    else
      err "apps-script/Code.gs - SYNTAX ERROR"
      node -c /tmp/_mm_code_check.js 2>&1 | sed 's/^/    /'
      failed=$((failed+1))
    fi
    rm -f /tmp/_mm_code_check.js
  fi
  echo ""
  if [ "$failed" = "0" ]; then
    ok "All JS files passed syntax check"
  else
    err "${failed} file(s) have syntax errors - fix before running"
    return 1
  fi
  # Check for common issues
  echo ""
  echo "Checking for common issues..."
  if [ -f ".env" ]; then
    ok ".env exists"
    if grep -q "change-me-to-a-long-random-string" .env; then
      warn ".env still has the default SESSION_SECRET - change it!"
    fi
    if grep -q "midas2026" .env; then
      warn ".env still has the default ADMIN_PASSWORD - change it!"
    fi
    if grep -q "0xMIDAS_MERCHANT_WALLET_REPLACE_ME" .env; then
      warn ".env still has the placeholder USDC wallet - replace with your real address!"
    fi
  else
    err ".env is MISSING - run option 1 (First-time setup)"
  fi
  if [ ! -d "public/uploads" ]; then
    warn "public/uploads/ is missing - run option 1 or 8 to create it"
  fi
}

menu_fix() {
  echo -e "\n${CYAN}[ Fix missing files ]${NC}\n"
  if [ ! -f ".env" ]; then
    if [ -f ".env.example" ]; then
      cp .env.example .env
      ok ".env recreated from .env.example"
    else
      err ".env.example is also missing - cannot recreate .env"
    fi
  else
    ok ".env already exists"
  fi
  if [ ! -d "node_modules" ]; then
    info "Reinstalling dependencies..."
    npm install --no-audit --no-fund
    ok "node_modules recreated"
  else
    ok "node_modules already present"
  fi
  if [ ! -d "public/uploads" ]; then
    mkdir -p public/uploads
    touch public/uploads/.gitkeep
    ok "public/uploads/ recreated"
  else
    ok "public/uploads/ already exists"
  fi
  echo ""
  ok "Repair complete. Run option 6 to verify."
}

main() {
  while true; do
    print_banner
    echo "  1) First-time setup     (check files + create .env + npm install)"
    echo "  2) Start app            (npm start)"
    echo "  3) Start dev mode       (npm run dev - auto-restart)"
    echo "  4) Docker setup         (docker compose up -d --build)"
    echo "  5) ngrok tunnel         (expose localhost:3030 over HTTPS)"
    echo "  6) Health check         (curl all endpoints)"
    echo "  7) Detect bugs / lint   (syntax-check all JS files)"
    echo "  8) Fix missing files    (recreate .env, uploads dir, etc.)"
    echo "  9) Quit"
    echo ""
    read -rp "  Choose [1-9]: " choice
    case "$choice" in
      1) menu_setup ;;
      2) menu_start ;;
      3) menu_dev ;;
      4) menu_docker ;;
      5) menu_ngrok ;;
      6) menu_health ;;
      7) menu_detect ;;
      8) menu_fix ;;
      9) echo -e "\n${GREEN}Bye!${NC}\n"; exit 0 ;;
      *) warn "Invalid choice. Pick 1-9." ;;
    esac
    echo ""
    read -rp "  Press Enter to return to menu..." _
  done
}

main "$@"
