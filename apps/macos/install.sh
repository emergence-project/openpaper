#!/bin/bash
# OpenPaper fork extension: run OpenPaper from this clone as a Mac app.
#
#  1. Installs dependencies and builds when the clone changed (as OpenPaper.bat does on Windows).
#  2. Keeps the server running in the background: a LaunchAgent starts it at login and restarts it
#     if it crashes (a normal stop stays stopped).
#  3. Opens the editor. Then use Safari  File › Add to Dock…  (or Chrome  ⋮ › Cast, save and share ›
#     Install page as app…) once: OpenPaper gets its own window and Dock icon.
#
# Run it again after `git pull`: it rebuilds and restarts the server. Undo with uninstall.sh.
set -euo pipefail

LABEL="io.github.emergence-project.openpaper"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLI="$ROOT/packages/server/dist/cli.js"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOGS="$HOME/Library/Logs/OpenPaper"
PORT="${OPENPAPER_PORT:-29880}"
URL="http://127.0.0.1:$PORT"

cd "$ROOT"
NODE="$(command -v node || true)"
if [[ -z "$NODE" ]]; then
  echo "Node.js was not found. Install Node.js 20.19+ (https://nodejs.org or 'brew install node') and run this again."
  exit 1
fi
if ! "$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>20||(a===20&&b>=19)?0:1)'; then
  echo "OpenPaper needs Node.js 20.19 or newer (found $("$NODE" -v))."
  exit 1
fi

# Newer than $1? (any file under the other arguments)
newer_than() {
  local target="$1"; shift
  [[ -e "$target" ]] || return 0
  [[ -n "$(find "$@" -newer "$target" -type f -print -quit 2>/dev/null)" ]]
}

if newer_than node_modules/.package-lock.json package-lock.json package.json packages/core/package.json packages/server/package.json apps/editor/package.json; then
  echo "Installing dependencies…"
  npm install
fi
if newer_than "$CLI" packages/core/src packages/server/src packages/server/scripts apps/editor/src apps/editor/public apps/editor/index.html apps/editor/vite.config.ts node_modules/.package-lock.json; then
  echo "Building OpenPaper…"
  npm run build
fi

# A server started some other way (npm start, OpenPaper.command) would hold the port.
if [[ ! -f "$PLIST" ]] && "$NODE" "$CLI" status >/dev/null 2>&1; then
  "$NODE" "$CLI" stop >/dev/null || true
  sleep 2
fi

mkdir -p "$HOME/Library/LaunchAgents" "$LOGS"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$CLI</string>
    <string>serve</string>
    <string>--no-open</string>
    <string>--port</string>
    <string>$PORT</string>
  </array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(dirname "$NODE"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>OPENPAPER_BACKGROUND</key><string>1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOGS/server.log</string>
  <key>StandardErrorPath</key><string>$LOGS/server.log</string>
</dict>
</plist>
PLIST

DOMAIN="gui/$(id -u)"
launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
# bootout returns before the old server has stopped; bootstrapping while it is still
# unloading fails with "Bootstrap failed: 5: Input/output error". Wait, then retry.
for _ in $(seq 1 20); do
  launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break
  sleep 0.5
done
for attempt in 1 2 3 4 5; do
  if launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null; then break; fi
  if [ "$attempt" = 5 ]; then
    # Still loaded: restart the loaded job instead.
    launchctl kickstart -k "$DOMAIN/$LABEL"
    break
  fi
  sleep 1
done

echo -n "Starting the server"
for _ in $(seq 1 30); do
  if curl -fsS "$URL/api/health" >/dev/null 2>&1; then break; fi
  echo -n "."
  sleep 1
done
echo
if ! curl -fsS "$URL/api/health" >/dev/null 2>&1; then
  echo "The server did not answer at $URL. See $LOGS/server.log"
  exit 1
fi

echo "OpenPaper is running at $URL (starts by itself at login)."
echo "To use it like an app: in Safari choose File › Add to Dock…, or in Chrome ⋮ › Cast, save and share › Install page as app…"
open "$URL"
