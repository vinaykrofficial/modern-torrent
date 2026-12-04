const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods to the renderer process
contextBridge.exposeInMainWorld('torrentAPI', {
  getTorrents: () => ipcRenderer.invoke('get-torrents'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (settings) => ipcRenderer.invoke('set-settings', settings),
  addTorrent: (opts) => ipcRenderer.invoke('add-torrent', opts),
  removeTorrent: (infoHash, deleteFiles) => ipcRenderer.invoke('remove-torrent', { infoHash, deleteFiles }),
  pauseTorrent: (infoHash) => ipcRenderer.invoke('pause-torrent', infoHash),
  resumeTorrent: (infoHash) => ipcRenderer.invoke('resume-torrent', infoHash),
  selectFile: (infoHash, index, selected) => ipcRenderer.invoke('select-file', { infoHash, index, selected }),
  getTorrentPeers: (infoHash) => ipcRenderer.invoke('get-torrent-peers', infoHash),
  getTorrentTrackers: (infoHash) => ipcRenderer.invoke('get-torrent-trackers', infoHash),
  openFolder: (filePath) => ipcRenderer.invoke('open-folder', filePath),
  chooseDownloadDir: () => ipcRenderer.invoke('choose-download-dir'),
});

contextBridge.exposeInMainWorld('torrentEvents', {
  onTorrentsUpdated: (cb) => ipcRenderer.on('torrents-updated', (_, data) => cb(data)),
  onTorrentMetadata: (cb) => ipcRenderer.on('torrent-metadata', (_, data) => cb(data)),
  onTorrentDone: (cb) => ipcRenderer.on('torrent-done', (_, data) => cb(data)),
  onTorrentError: (cb) => ipcRenderer.on('torrent-error', (_, data) => cb(data)),
  onClientError: (cb) => ipcRenderer.on('client-error', (_, data) => cb(data)),
  onOpenAddModal: (cb) => ipcRenderer.on('open-add-modal', () => cb()),
  onNavigate: (cb) => ipcRenderer.on('navigate', (_, id) => cb(id)),
  onMagnetReceived: (cb) => ipcRenderer.on('magnet-received', (_, url) => cb(url)),
});
