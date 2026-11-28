#!/bin/bash
# OpenPaper fork extension: stop the background server that install.sh set up and remove its LaunchAgent.
# Your designs (~/.openpaper) and the Dock web app stay; remove the web app from ~/Applications if you like.
set -euo pipefail
LABEL="io.github.emergence-project.openpaper"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
rm -f "$PLIST"
echo "The OpenPaper background server is stopped and will not start at login."
