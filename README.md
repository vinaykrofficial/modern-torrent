# ModernTorrent

A modern, fast, ad-free BitTorrent client for Windows, inspired by qBittorrent's architecture.

## Architecture

| Layer | Technology |
|-------|-----------|
| UI | Electron + HTML/CSS/JS (modern dark theme) |
| Torrent engine | [WebTorrent](https://webtorrent.io) (pure-JavaScript BitTorrent client) |
| Persistence | `electron-store` (JSON config on disk) |
| Packaging | `electron-builder` (NSIS installer for Windows) |

> **Dependency note:** `package.json` pins `"overrides": { "uint8-util": "2.2.5" }`.
> uint8-util ≥ 2.3.0 broke `arr2hex` for hex strings, which crashes webtorrent 2.x on every
> `client.add()` (`TypeError: The first argument must be of type string or an instance of Buffer`).
> webtorrent 3.x fixes it but requires Node ≥ 22 (Electron 31 ships Node 20), so the override is
> required until an Electron upgrade. See `scripts/smoke-test.js` to re-verify after changes.

Like qBittorrent (Qt + libtorrent), ModernTorrent separates the UI from the transfer engine. Instead of libtorrent's C++ DHT/PEX/LSD, WebTorrent provides DHT, tracker, and WebRTC peer discovery entirely in JavaScript.

## Features

- Magnet links and `.torrent` file support
- Selective file download per torrent
- DHT, tracker, and PEX-style peer discovery
- Pause / resume / remove torrents
- Per-file priority selection
- Downloads folder configuration
- Modern dark Windows-native UI
- Protocol handler: click `magnet:` links to open them in ModernTorrent

## Getting Started

### Development

```bash
cd modern-torrent
npm install
npm start        # runs Electron in dev mode
```

### Build Windows Portable EXE

```bash
npm run package:portable   # single-file portable EXE -> dist/ModernTorrent-Portable-<ver>.exe
npm run package:installer  # NSIS installer build (optional)
npm run package:dir        # unpacked folder build (optional)
```

**Portable mode:** when the packaged EXE runs, it detects `PORTABLE_EXECUTABLE_DIR`
(set by electron-builder's portable launcher) and keeps **all** app data — settings and
downloads — inside a `ModernTorrentData/` folder next to the EXE. Nothing is written to
the registry or AppData, so you can run it from a USB stick or any folder and remove it
by simply deleting the files. (First launch of a single-file portable EXE is slower:
Windows extracts it to a temp dir each run.)

> Dev mode (`npm start`) is *not* portable: it stores config in `%APPDATA%` and downloads
> in the user's Downloads folder, like a normal installed app.

## Project Structure

```
modern-torrent/
├── main.js              # Electron main process + WebTorrent engine bridge
├── preload.js           # ContextBridge API exposed to renderer
├── package.json         # App manifest + electron-builder config
├── renderer/
│   ├── index.html       # Main UI
│   ├── style.css        # Modern dark-theme styles
│   └── renderer.js      # Renderer logic / UI event handlers
├── scripts/
│   ├── gen-icon.js      # Generates assets/icon.png (no image libs needed)
│   └── smoke-test.js    # Engine verification: seed, add, duplicate, select, pause/resume
└── assets/
    ├── icon.svg         # App icon (source)
    └── icon.png         # App icon (generated, 256x256)
```

Run `node scripts/smoke-test.js` to verify the engine end-to-end after any dependency change.

## Controls

- `Ctrl+O` — Add a `.torrent` file
- `Ctrl+M` — Add a magnet link (via the "+ Add Torrent" button)
- `Ctrl+,` — Open Settings
- Sidebar — switch between Torrents, Files, Settings, About

## License

MIT
