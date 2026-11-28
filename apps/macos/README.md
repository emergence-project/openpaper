# OpenPaper on a Mac, like an app (fork extension)

Upstream ships a desktop app for Windows only. On a Mac this fork runs OpenPaper from the clone as an app:

```sh
apps/macos/install.sh
```

1. Installs dependencies and builds when the clone changed.
2. Adds a LaunchAgent (`~/Library/LaunchAgents/io.github.emergence-project.openpaper.plist`) that starts the server at
   login and restarts it after a crash. A normal stop stays stopped. Log: `~/Library/Logs/OpenPaper/server.log`.
3. Opens the editor at `http://127.0.0.1:29880`.

Then, once:

- **Safari** (macOS 14+): File › Add to Dock…
- **Chrome / Edge**: ⋮ › Cast, save and share › Install page as app… (or the install icon in the address bar)

OpenPaper then opens from the Dock, Launchpad or Spotlight in its own window, with its own icon. The editor has a web app
manifest (`apps/editor/public/manifest.webmanifest`) for the name, icon and standalone window.

- After `git pull`, run `install.sh` again: it rebuilds and restarts the server.
- `apps/macos/uninstall.sh` stops the server and removes the LaunchAgent. Designs in `~/.openpaper` stay.
- Agents still connect over MCP at `http://127.0.0.1:29880/mcp`, as before.
- Another port: `OPENPAPER_PORT=29881 apps/macos/install.sh`.

A native Mac build of the Tauri app in `apps/desktop` (its own window without a browser, tray, updates) is possible
later; it needs Rust and Xcode on the Mac, and signing to give to others.
