const { app, BrowserWindow, ipcMain, shell, dialog, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const Store = require('electron-store');

let WebTorrent = null;
let parseTorrent = null;
async function loadWebTorrent() {
  if (!WebTorrent) {
    const mod = await import('webtorrent');
    WebTorrent = mod.default || mod;
    try {
      const ptMod = await import('parse-torrent');
      parseTorrent = ptMod.default || ptMod;
    } catch { /* pre-check unavailable; post-add guard still applies */ }
  }
  return WebTorrent;
}

// ---------------------------------------------------------------------------
// Application state
// ---------------------------------------------------------------------------
// Portable mode: electron-builder's portable launcher sets PORTABLE_EXECUTABLE_DIR.
// In that case keep ALL app data (config + downloads) next to the EXE so the
// whole installation stays self-contained (USB stick / any folder).
const PORTABLE_ROOT = process.env.PORTABLE_EXECUTABLE_DIR || null;
if (PORTABLE_ROOT) {
  app.setPath('userData', path.join(PORTABLE_ROOT, 'ModernTorrentData', 'Config'));
}

const store = new Store();
let mainWindow = null;
let client = null;
const torrents = new Map(); // infoHash -> torrent object
const pendingAdd = new Set(); // infoHashes currently being added (dedupe)
// webtorrent 2.x TorrentFile has no .selected property — track deselected files ourselves
const deselectedFiles = new Map(); // infoHash -> Set(fileIndex)
const addedAtMap = new Map(); // infoHash -> timestamp added
// Per-wire speed sampling (webtorrent wires expose byte totals, not rates)
const wireSpeeds = new WeakMap(); // wire -> { up, down, ts, upSpeed, downSpeed }

function sampleWireSpeeds(wire) {
  let s = wireSpeeds.get(wire);
  const now = Date.now();
  if (!s) {
    s = { up: wire.uploaded || 0, down: wire.downloaded || 0, ts: now, upSpeed: 0, downSpeed: 0 };
    wireSpeeds.set(wire, s);
  }
  const dt = (now - s.ts) / 1000;
  if (dt >= 0.5) {
    const up = wire.uploaded || 0;
    const down = wire.downloaded || 0;
    s.upSpeed = Math.max(0, (up - s.up) / dt);
    s.downSpeed = Math.max(0, (down - s.down) / dt);
    s.up = up; s.down = down; s.ts = now;
  }
  return s;
}

const DEFAULT_DOWNLOADS = PORTABLE_ROOT
  ? path.join(PORTABLE_ROOT, 'ModernTorrentData', 'Downloads')
  : path.join(app.getPath('downloads'), 'ModernTorrent');
const DOWNLOADS_DIR = store.get('downloadsDir') || DEFAULT_DOWNLOADS;
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function sendToWindow(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

/**
 * Normalize a torrent identifier:
 *  - magnet URI string          -> pass through
 *  - 40-char hex info hash      -> pass through
 *  - path to a .torrent file    -> read into a Buffer (parse-torrent rejects paths)
 */
function normalizeSource(source) {
  if (typeof source !== 'string' || !source.trim()) {
    throw new Error('No torrent source provided');
  }
  const s = source.trim();
  if (s.startsWith('magnet:')) return s;
  if (/^[a-f0-9]{40}$/i.test(s)) return s;
  // Treat as a filesystem path to a .torrent file
  const p = path.resolve(s);
  if (!fs.existsSync(p)) throw new Error(`File not found: ${s}`);
  const buf = fs.readFileSync(p);
  if (buf.length === 0) throw new Error('Torrent file is empty');
  return buf;
}

// ---------------------------------------------------------------------------
// Window creation
// ---------------------------------------------------------------------------
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'ModernTorrent',
    backgroundColor: '#0f172a',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
    icon: path.join(__dirname, 'assets', 'icon.png'),
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'Add Torrent File...', accelerator: 'CmdOrCtrl+O', click: () => addTorrentFile() },
        { label: 'Add Magnet Link...', accelerator: 'CmdOrCtrl+M', click: () => sendToWindow('open-add-modal') },
        { type: 'separator' },
        { label: 'Settings...', accelerator: 'CmdOrCtrl+,', click: () => { showSection('settings'); } },
        { type: 'separator' },
        { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', role: 'undo' },
        { label: 'Redo', role: 'redo' },
        { type: 'separator' },
        { label: 'Cut', role: 'cut' },
        { label: 'Copy', role: 'copy' },
        { label: 'Paste', role: 'paste' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Developer Tools', accelerator: 'CmdOrCtrl+Shift+I', click: () => mainWindow.webContents.toggleDevTools() },
        { type: 'separator' },
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => mainWindow.webContents.reload() },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'maximize' }, { role: 'close' }],
    },
    {
      label: 'Help',
      submenu: [{ label: 'About ModernTorrent', click: () => { showSection('about'); } }],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Tell the renderer which section to show (menu-driven navigation)
function showSection(id) {
  sendToWindow('navigate', id);
}

// ---------------------------------------------------------------------------
// App lifecycle — single instance + magnet protocol (Windows)
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

function extractMagnet(argv) {
  const arg = argv.find((a) => a.startsWith('magnet:'));
  return arg || null;
}

// Second instance launched (e.g. user clicked a magnet link) — forward it
app.on('second-instance', (_event, argv) => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  const magnet = extractMagnet(argv);
  if (magnet) sendToWindow('magnet-received', magnet);
});

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Register as the default handler for magnet: links (Windows registry, HKCU)
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('magnet', process.execPath, [path.resolve(process.argv[1])]);
  }
} else {
  app.setAsDefaultProtocolClient('magnet');
}

// ---------------------------------------------------------------------------
// WebTorrent client lifecycle
// ---------------------------------------------------------------------------
const EXTRA_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
  'udp://exodus.desync.com:6969/announce',
];

async function ensureClient() {
  if (!client) {
    const WT = await loadWebTorrent();
    client = new WT({
      dht: true,
      utp: false, // utp-native optional dep is not installed; TCP is fine
    });

    client.on('error', (err) => {
      console.error('WebTorrent client error:', err);
      sendToWindow('client-error', String(err));
    });

    client.on('warning', (msg) => {
      console.warn('WebTorrent warning:', msg);
    });
  }
  return client;
}

function serializeTorrent(torrent) {
  if (!torrent) return null;
  const deselected = deselectedFiles.get(torrent.infoHash);
  const files = (torrent.files || []).map((f, index) => ({
    name: f.name,
    length: f.length,
    path: f.path,
    downloaded: f.downloaded,
    progress: f.progress,
    selected: deselected ? !deselected.has(index) : true,
  }));
  return {
    infoHash: torrent.infoHash,
    name: torrent.name || 'Fetching metadata…',
    progress: torrent.progress || 0,
    downloaded: torrent.downloaded || 0,
    uploaded: torrent.uploaded || 0,
    size: torrent.length || 0,
    downloadSpeed: torrent.downloadSpeed || 0,
    uploadSpeed: torrent.uploadSpeed || 0,
    numPeers: torrent.numPeers || 0,
    numSeeds: torrent.numSeeds || 0,
    ratio: torrent.downloaded > 0 ? (torrent.uploaded || 0) / torrent.downloaded : 0,
    numPieces: torrent.pieces ? torrent.pieces.length : 0,
    pieceLength: torrent.pieceLength || 0,
    addedAt: addedAtMap.get(torrent.infoHash) || null,
    timeRemaining: torrent.timeRemaining, // milliseconds (Infinity when unknown)
    ready: torrent.ready,
    paused: torrent.paused,
    done: torrent.done,
    path: torrent.path,
    magnetURI: torrent.magnetURI,
    files,
  };
}

function broadcastTorrents() {
  sendToWindow('torrents-updated', Array.from(torrents.values()).map(serializeTorrent));
}

// ---------------------------------------------------------------------------
// Core torrent operations (shared by IPC + menu)
// ---------------------------------------------------------------------------
async function addTorrent(source, savePath) {
  await ensureClient();
  const id = normalizeSource(source);

  // Pre-check duplicates (webtorrent's own duplicate path emits a client 'error')
  if (parseTorrent) {
    const parsed = await parseTorrent(id).catch(() => null);
    if (parsed && (torrents.has(parsed.infoHash) || pendingAdd.has(parsed.infoHash))) {
      return serializeTorrent(torrents.get(parsed.infoHash));
    }
  }

  const torrent = client.add(id, {
    path: savePath || store.get('downloadsDir', DOWNLOADS_DIR),
    announce: EXTRA_TRACKERS,
  });

  const ih = torrent.infoHash;
  if (torrents.has(ih) || pendingAdd.has(ih)) {
    // Duplicate — stop listening to the new instance immediately
    try { client.remove(torrent, { destroyStore: false }); } catch { /* noop */ }
    return serializeTorrent(torrents.get(ih));
  }
  pendingAdd.add(ih);
  torrents.set(ih, torrent);
  if (!addedAtMap.has(ih)) addedAtMap.set(ih, Date.now());

  torrent.on('metadata', () => {
    pendingAdd.delete(ih);
    broadcastTorrents();
    sendToWindow('torrent-metadata', serializeTorrent(torrent));
  });
  torrent.on('noPeers', () => broadcastTorrents());
  torrent.on('ready', () => broadcastTorrents());
  torrent.on('done', () => {
    broadcastTorrents();
    sendToWindow('torrent-done', serializeTorrent(torrent));
  });
  torrent.on('error', (err) => {
    console.error(`Torrent ${ih} error:`, err);
    sendToWindow('torrent-error', { infoHash: ih, message: String(err) });
  });

  broadcastTorrents();
  return serializeTorrent(torrent);
}

async function addTorrentFile() {
  const result = await dialog.showOpenDialog(mainWindow, {
    filters: [{ name: 'Torrent Files', extensions: ['torrent'] }],
    title: 'Select Torrent File',
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) return;
  try {
    await addTorrent(result.filePaths[0]);
  } catch (err) {
    dialog.showErrorBox('Add Torrent Failed', String(err.message || err));
  }
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------
ipcMain.handle('get-torrents', () => {
  return Array.from(torrents.values()).map(serializeTorrent);
});

ipcMain.handle('get-settings', () => ({
  downloadsDir: store.get('downloadsDir', DOWNLOADS_DIR),
  maxConnections: store.get('maxConnections', 100),
  maxUploads: store.get('maxUploads', 10),
  dhtEnabled: store.get('dhtEnabled', true),
  pexEnabled: store.get('pexEnabled', true),
  autoStart: store.get('autoStart', false),
  seedRatioLimit: store.get('seedRatioLimit', 2),
  seedTimeLimit: store.get('seedTimeLimit', 0),
}));

ipcMain.handle('set-settings', async (_event, settings) => {
  const allowed = ['downloadsDir', 'maxConnections', 'maxUploads', 'dhtEnabled', 'pexEnabled', 'autoStart', 'seedRatioLimit', 'seedTimeLimit'];
  for (const key of allowed) {
    if (key in settings) store.set(key, settings[key]);
  }
  return { success: true };
});

ipcMain.handle('add-torrent', async (_event, { source, path: savePath }) => {
  return addTorrent(source, savePath);
});

ipcMain.handle('remove-torrent', async (_event, { infoHash, deleteFiles }) => {
  const torrent = torrents.get(infoHash);
  if (!torrent) throw new Error('Torrent not found');
  try {
    await client.remove(torrent, { destroyStore: !!deleteFiles });
  } finally {
    torrents.delete(infoHash);
    pendingAdd.delete(infoHash);
    deselectedFiles.delete(infoHash);
    broadcastTorrents();
  }
  return { success: true };
});

ipcMain.handle('pause-torrent', async (_event, infoHash) => {
  const torrent = torrents.get(infoHash);
  if (!torrent) throw new Error('Torrent not found');
  torrent.pause();
  broadcastTorrents();
  return { success: true };
});

ipcMain.handle('resume-torrent', async (_event, infoHash) => {
  const torrent = torrents.get(infoHash);
  if (!torrent) throw new Error('Torrent not found');
  torrent.resume();
  broadcastTorrents();
  return { success: true };
});

ipcMain.handle('select-file', async (_event, { infoHash, index, selected }) => {
  const torrent = torrents.get(infoHash);
  if (!torrent) throw new Error('Torrent not found');
  const file = torrent.files[index];
  if (!file) throw new Error('File not found');
  let deselected = deselectedFiles.get(infoHash);
  if (!deselected) {
    deselected = new Set();
    deselectedFiles.set(infoHash, deselected);
  }
  if (selected) {
    deselected.delete(index);
    file.select();
  } else {
    deselected.add(index);
    file.deselect();
  }
  broadcastTorrents();
  return { success: true };
});

ipcMain.handle('get-torrent-peers', async (_event, infoHash) => {
  const torrent = torrents.get(infoHash);
  if (!torrent) return [];
  const peers = [];
  for (const peer of torrent._peers.values()) {
    if (!peer.wire || !peer.connected) continue;
    const wire = peer.wire;
    const s = sampleWireSpeeds(wire);
    const hand = wire.peerExtendedHandshake || {};
    // Fraction of pieces the peer has
    let have = 0, total = 0;
    try {
      if (wire.peerPieces && torrent.pieces) {
        total = torrent.pieces.length;
        for (let i = 0; i < total; i++) if (wire.peerPieces.get(i)) have++;
      }
    } catch { /* bitfield not ready */ }
    peers.push({
      addr: peer.addr || peer.id || 'unknown',
      client: typeof hand.v === 'string' ? hand.v.trim() : (hand.v ? String(hand.v) : 'Unknown'),
      progress: total > 0 ? have / total : 0,
      downSpeed: s.downSpeed,
      upSpeed: s.upSpeed,
      downloaded: wire.downloaded || 0,
      uploaded: wire.uploaded || 0,
      isSeed: total > 0 && have >= total,
    });
  }
  // Sort: seeds first, then by download speed (what they can give us)
  peers.sort((a, b) => (b.isSeed - a.isSeed) || (b.downSpeed - a.downSpeed));
  return peers;
});

ipcMain.handle('get-torrent-trackers', async (_event, infoHash) => {
  const torrent = torrents.get(infoHash);
  if (!torrent) return [];
  const announce = Array.isArray(torrent.announce) ? torrent.announce : [];
  const seen = new Set();
  const trackers = [];
  for (const url of announce) {
    const u = String(url);
    if (seen.has(u)) continue;
    seen.add(u);
    let type = 'http';
    if (u.startsWith('udp://')) type = 'udp';
    else if (u.startsWith('wss://')) type = 'wss';
    else if (u.startsWith('ws://')) type = 'ws';
    const tier = trackers.length;
    trackers.push({
      url: u,
      type,
      tier,
      status: torrent.numPeers > 0 ? 'Working' : (torrent.ready ? 'No peers yet' : 'Starting…'),
    });
  }
  trackers.push({
    url: '** [DHT] **',
    type: 'dht',
    tier: -1,
    status: store.get('dhtEnabled', true) ? 'Working' : 'Disabled',
  });
  return trackers;
});

ipcMain.handle('open-folder', async (_event, targetPath) => {
  if (!targetPath || typeof targetPath !== 'string') throw new Error('No path provided');
  if (fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()) {
    shell.showItemInFolder(targetPath);
  } else if (fs.existsSync(targetPath)) {
    await shell.openPath(targetPath);
  } else {
    // Folder may not exist yet (no files downloaded) — open its parent
    await shell.openPath(path.dirname(targetPath));
  }
});

ipcMain.handle('choose-download-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
    title: 'Select Downloads Folder',
    defaultPath: store.get('downloadsDir', DOWNLOADS_DIR),
  });
  if (!result.canceled && result.filePaths[0]) {
    store.set('downloadsDir', result.filePaths[0]);
    return { path: result.filePaths[0] };
  }
  return null;
});

// ---------------------------------------------------------------------------
// Periodic UI refresh (speeds/ETA only change over time, not per event)
// ---------------------------------------------------------------------------
setInterval(broadcastTorrents, 1000);
