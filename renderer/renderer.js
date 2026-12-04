/* ==========================================================================
   ModernTorrent — Renderer logic
   ========================================================================== */

// --- Elements ---
const els = {
  sections: document.querySelectorAll('.section'),
  navItems: document.querySelectorAll('.nav-item'),
  pageTitle: document.getElementById('page-title'),
  pageSubtitle: document.getElementById('page-subtitle'),

  torrentsBody: document.getElementById('torrents-body'),
  emptyTorrents: document.getElementById('empty-torrents'),

  // Action bar
  btnAddBar: document.getElementById('btn-add-bar'),
  btnStart: document.getElementById('btn-start'),
  btnStop: document.getElementById('btn-stop'),
  btnResume: document.getElementById('btn-resume'),
  btnDelete: document.getElementById('btn-delete'),
  actionHint: document.getElementById('action-hint'),

  // Detail panel
  detailPanel: document.getElementById('detail-panel'),
  detailTitle: document.getElementById('detail-title'),
  detailInfo: document.getElementById('detail-info'),
  speedGraph: document.getElementById('speed-graph'),
  detailFilesBody: document.getElementById('detail-files-body'),
  peersBody: document.getElementById('peers-body'),
  peersEmpty: document.getElementById('peers-empty'),
  trackersBody: document.getElementById('trackers-body'),
  trackersEmpty: document.getElementById('trackers-empty'),

  // Status bar
  statDht: document.getElementById('stat-dht'),
  statActive: document.getElementById('stat-active'),
  statDown: document.getElementById('stat-down'),
  statDownTotal: document.getElementById('stat-down-total'),
  statUp: document.getElementById('stat-up'),
  statUpTotal: document.getElementById('stat-up-total'),

  filesEmpty: document.getElementById('files-empty'),
  filesDetail: document.getElementById('files-detail'),
  filesTorrentName: document.getElementById('files-torrent-name'),
  filesTorrentMeta: document.getElementById('files-torrent-meta'),
  filesBody: document.getElementById('files-body'),

  btnAddTorrent: document.getElementById('btn-add-torrent'),
  btnAddMagnet: document.getElementById('btn-add-magnet'),
  btnEmptyAdd: document.getElementById('btn-empty-add'),

  // Settings
  settingDownloadsDir: document.getElementById('setting-downloads-dir'),
  settingDht: document.getElementById('setting-dht'),
  settingAutostart: document.getElementById('setting-autostart'),
  settingMaxConnections: document.getElementById('setting-max-connections'),
  settingMaxUploads: document.getElementById('setting-max-uploads'),
  settingSeedRatio: document.getElementById('setting-seed-ratio'),
  btnChooseDir: document.getElementById('btn-choose-dir'),
  btnSaveSettings: document.getElementById('btn-save-settings'),

  // Add-torrent modal
  modalAdd: document.getElementById('modal-add'),
  modalAddClose: document.getElementById('modal-add-close'),
  modalAddCancel: document.getElementById('modal-add-cancel'),
  modalAddConfirm: document.getElementById('modal-add-confirm'),
  inputMagnet: document.getElementById('input-magnet'),
  inputSavePath: document.getElementById('input-save-path'),
  btnModalChooseDir: document.getElementById('btn-modal-choose-dir'),
};

let selectedInfoHash = null;
let torrents = []; // latest list pushed from main process

// Detail panel state
let activeDetailTab = 'overview';
const speedHistory = { down: [], up: [] };
const MAX_SAMPLES = 150;
let dhtEnabled = true;

// ==========================================================================
// Format helpers
// ==========================================================================
function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))} ${sizes[i]}`;
}

function formatSpeed(bps) {
  return formatBytes(bps) + '/s';
}

// WebTorrent reports timeRemaining in MILLISECONDS (Infinity when unknown)
function formatEta(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return '∞';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function statusBadge(t) {
  if (t.paused) return '<span class="badge badge-paused">Paused</span>';
  if (t.done) return '<span class="badge badge-seeding">Seeding</span>';
  if (!t.ready) return '<span class="badge badge-idle">Fetching</span>';
  if (t.downloadSpeed > 0) return '<span class="badge badge-downloading">Downloading</span>';
  if (t.progress >= 1) return '<span class="badge badge-seeding">Complete</span>';
  return '<span class="badge badge-idle">Idle</span>';
}

// ==========================================================================
// Section navigation
// ==========================================================================
function showSection(id) {
  els.sections.forEach((s) => s.classList.toggle('active', s.id === `section-${id}`));
  els.navItems.forEach((n) => n.classList.toggle('active', n.dataset.section === id));
  const titles = {
    torrents: ['Torrents', 'Manage your downloads'],
    files: ['Files', 'Browse and select files per torrent'],
    settings: ['Settings', 'Configure ModernTorrent'],
    about: ['About', 'Learn more about ModernTorrent'],
  };
  const [t, s] = titles[id] || titles.torrents;
  els.pageTitle.textContent = t;
  els.pageSubtitle.textContent = s;
  if (id === 'files') renderFiles();
}

els.navItems.forEach((n) => {
  n.addEventListener('click', () => showSection(n.dataset.section));
});

document.getElementById('btn-files-goto-torrents').addEventListener('click', () => showSection('torrents'));

// ==========================================================================
// Torrent table — rendered directly from the pushed list (no refetch loop)
// ==========================================================================
function renderTorrents() {
  const tbody = els.torrentsBody;
  tbody.textContent = '';

  els.emptyTorrents.classList.toggle('hidden', torrents.length > 0);

  for (const t of torrents) {
    const tr = document.createElement('tr');
    tr.dataset.infoHash = t.infoHash;
    if (t.infoHash === selectedInfoHash) tr.classList.add('selected');

    const pct = Math.min((t.progress * 100), 100).toFixed(1);
    const meta = t.size > 0
      ? `${formatBytes(t.downloaded)} / ${formatBytes(t.size)}`
      : 'Waiting for metadata…';

    tr.innerHTML = `
      <td class="col-name">
        <div class="torrent-info">
          <div class="torrent-name" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</div>
          <div class="torrent-meta">${escapeHtml(meta)} · ETA ${escapeHtml(formatEta(t.timeRemaining))}</div>
        </div>
      </td>
      <td class="col-size">${t.size > 0 ? formatBytes(t.size) : '—'}</td>
      <td class="col-progress">
        <div class="progress-wrap">
          <div class="progress-track"><div class="progress-bar" style="width:${pct}%"></div></div>
          <div class="progress-pct">${pct}%</div>
        </div>
      </td>
      <td class="col-status">${statusBadge(t)}</td>
      <td class="col-speed"><span class="speed-value ${t.downloadSpeed === 0 ? 'zero' : ''}">${formatSpeed(t.downloadSpeed)}</span></td>
      <td class="col-speed"><span class="speed-value ${t.uploadSpeed === 0 ? 'zero' : ''}">${formatSpeed(t.uploadSpeed)}</span></td>
      <td class="col-peers"><span class="peers-value">${t.numPeers}</span></td>
      <td class="col-actions">
        <div class="action-btns">
          <button class="icon-btn ${t.paused ? 'resume' : 'pause'}" data-act="toggle" title="${t.paused ? 'Resume' : 'Pause'}">${t.paused ? '▶' : '⏸'}</button>
          <button class="icon-btn folder" data-act="folder" title="Open folder">📂</button>
          <button class="icon-btn remove" data-act="remove" title="Remove">🗑</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  }

  updateToolbar();
  syncDetailPanel();
}

// Event delegation — robust regardless of file names / paths
els.torrentsBody.addEventListener('click', async (e) => {
  const tr = e.target.closest('tr[data-info-hash]');
  if (!tr) return;
  const infoHash = tr.dataset.infoHash;
  const t = torrents.find((x) => x.infoHash === infoHash);
  if (!t) return;

  const btn = e.target.closest('button[data-act]');
  if (btn) {
    const act = btn.dataset.act;
    try {
      if (act === 'toggle') {
        if (t.paused) await window.torrentAPI.resumeTorrent(infoHash);
        else await window.torrentAPI.pauseTorrent(infoHash);
      } else if (act === 'folder') {
        await window.torrentAPI.openFolder(t.path);
      } else if (act === 'remove') {
        if (confirm('Remove this torrent? (Downloaded files are kept)')) {
          await window.torrentAPI.removeTorrent(infoHash, false);
          if (selectedInfoHash === infoHash) selectedInfoHash = null;
        }
      }
    } catch (err) {
      alert(String(err.message || err));
    }
    return;
  }

  // Plain click selects the torrent (drives the Files view + detail panel)
  if (selectedInfoHash !== infoHash) {
    speedHistory.down = [];
    speedHistory.up = [];
  }
  selectedInfoHash = infoHash;
  renderTorrents();
  if (document.getElementById('section-files').classList.contains('active')) renderFiles();
});

// ==========================================================================
// Action bar — Start / Stop / Resume / Delete (operate on selected torrent)
// ==========================================================================
function getSelectedTorrent() {
  return torrents.find((x) => x.infoHash === selectedInfoHash) || null;
}

function updateToolbar() {
  const t = getSelectedTorrent();
  const has = !!t;

  // Start/Resume enabled when paused; Stop enabled when actively downloading/seeding
  els.btnStart.disabled = !has || !t.paused;
  els.btnResume.disabled = !has || !t.paused;
  els.btnStop.disabled = !has || t.paused;
  els.btnDelete.disabled = !has;

  els.actionHint.textContent = has
    ? `Selected: ${t.name}`
    : 'Select a torrent to enable actions';
}

async function safeAction(fn) {
  try {
    await fn();
  } catch (err) {
    alert(String(err.message || err));
  }
}

els.btnAddBar.addEventListener('click', openAddModal);

els.btnStart.addEventListener('click', () => {
  const t = getSelectedTorrent();
  if (t) safeAction(() => window.torrentAPI.resumeTorrent(t.infoHash));
});

els.btnResume.addEventListener('click', () => {
  const t = getSelectedTorrent();
  if (t) safeAction(() => window.torrentAPI.resumeTorrent(t.infoHash));
});

els.btnStop.addEventListener('click', () => {
  const t = getSelectedTorrent();
  if (t) safeAction(() => window.torrentAPI.pauseTorrent(t.infoHash));
});

els.btnDelete.addEventListener('click', () => {
  const t = getSelectedTorrent();
  if (!t) return;
  if (confirm(`Delete "${t.name}"?\n(Downloaded files are kept on disk)`)) {
    safeAction(async () => {
      await window.torrentAPI.removeTorrent(t.infoHash, false);
      if (selectedInfoHash === t.infoHash) selectedInfoHash = null;
      renderTorrents();
    });
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Delete' || !selectedInfoHash) return;
  if (!els.modalAdd.classList.contains('hidden')) return; // modal open
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  els.btnDelete.click();
});

// ==========================================================================
// Files — shared row builder (Files view + detail Files tab)
// ==========================================================================
function renderFileRowsInto(container, t) {
  container.textContent = '';
  if (!t || !t.files || t.files.length === 0) {
    const p = document.createElement('p');
    p.className = 'muted peers-empty';
    p.textContent = t && !t.ready ? 'Waiting for metadata…' : 'No files.';
    container.appendChild(p);
    return;
  }
  t.files.forEach((f, index) => {
    const row = document.createElement('div');
    row.className = 'file-row';
    row.innerHTML = `
      <label class="file-select">
        <input type="checkbox" data-index="${index}" ${f.selected ? 'checked' : ''} />
        <span class="file-name" title="${escapeHtml(f.path)}">${escapeHtml(f.name)}</span>
      </label>
      <span class="file-size">${formatBytes(f.length)}</span>
      <span class="file-progress">${(f.progress * 100).toFixed(0)}%</span>
    `;
    row.querySelector('input').addEventListener('change', async (e) => {
      try {
        await window.torrentAPI.selectFile(t.infoHash, index, e.target.checked);
      } catch (err) {
        alert(String(err.message || err));
        e.target.checked = !e.target.checked;
      }
    });
    container.appendChild(row);
  });
}

function renderFiles() {
  const t = torrents.find((x) => x.infoHash === selectedInfoHash);

  if (!t || !t.files || t.files.length === 0) {
    els.filesEmpty.classList.remove('hidden');
    els.filesDetail.classList.add('hidden');
    if (t && !t.ready) {
      els.filesEmpty.querySelector('h3').textContent = 'Waiting for metadata…';
      els.filesEmpty.querySelector('p').textContent = 'File list appears once the torrent metadata is downloaded.';
    }
    return;
  }

  els.filesEmpty.classList.add('hidden');
  els.filesDetail.classList.remove('hidden');
  els.filesTorrentName.textContent = t.name;
  els.filesTorrentMeta.textContent =
    `${Math.min((t.progress * 100), 100).toFixed(1)}% · ${formatBytes(t.downloaded)} of ${formatBytes(t.size)}`;

  renderFileRowsInto(els.filesBody, t);
}

// ==========================================================================
// Detail panel — Overview (graph + info) / Files / Peers / Trackers
// ==========================================================================
function syncDetailPanel() {
  const t = getSelectedTorrent();

  if (!t) {
    els.detailPanel.classList.add('hidden');
    return;
  }
  els.detailPanel.classList.remove('hidden');
  els.detailTitle.textContent = t.name;
  els.detailTitle.title = t.name;

  if (activeDetailTab === 'overview') renderOverview(t);
  else if (activeDetailTab === 'files') renderFileRowsInto(els.detailFilesBody, t);
}

function switchDetailTab(tab) {
  activeDetailTab = tab;
  document.querySelectorAll('.detail-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  ['overview', 'files', 'peers', 'trackers'].forEach((name) => {
    document.getElementById(`tab-${name}`).classList.toggle('hidden', name !== tab);
  });
  syncDetailPanel();
}

document.querySelectorAll('.detail-tab').forEach((b) => {
  b.addEventListener('click', () => switchDetailTab(b.dataset.tab));
});

// --- Overview: info grid + live speed graph ---
function infoItem(label, value) {
  return `<div class="info-item"><span class="info-label">${escapeHtml(label)}</span><span class="info-value">${value}</span></div>`;
}

function renderOverview(t) {
  const pct = Math.min((t.progress * 100), 100).toFixed(1);
  els.detailInfo.innerHTML = [
    infoItem('State', statusBadge(t)),
    infoItem('Progress', `${pct}% (${formatBytes(t.downloaded)} of ${formatBytes(t.size > 0 ? t.size : 0)})`),
    infoItem('Download speed', `<span class="down">${formatSpeed(t.downloadSpeed)}</span>`),
    infoItem('Upload speed', `<span class="up">${formatSpeed(t.uploadSpeed)}</span>`),
    infoItem('Seeds', `${t.numSeeds} connected`),
    infoItem('Peers', `${t.numPeers} connected`),
    infoItem('Ratio', t.ratio != null ? t.ratio.toFixed(2) : '—'),
    infoItem('ETA', formatEta(t.timeRemaining)),
    infoItem('Pieces', t.numPieces > 0 ? `${t.numPieces} × ${formatBytes(t.pieceLength)}` : '—'),
    infoItem('Added', t.addedAt ? new Date(t.addedAt).toLocaleString() : '—'),
    infoItem('Info hash', t.infoHash),
    infoItem('Save path', escapeHtml(t.path || '—')),
  ].join('');
}

function drawGraph() {
  const canvas = els.speedGraph;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const pad = { l: 70, r: 12, t: 12, b: 22 };
  ctx.clearRect(0, 0, W, H);

  const downs = speedHistory.down;
  const ups = speedHistory.up;
  const maxSample = Math.max(1, ...downs, ...ups);
  // Round the axis max up to a nice value
  const pow = Math.pow(10, Math.floor(Math.log10(maxSample)));
  const yMax = Math.ceil(maxSample / pow) * pow;

  // Grid + axis labels
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.15)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px "Segoe UI", sans-serif';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + ((H - pad.t - pad.b) * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(W - pad.r, y);
    ctx.stroke();
    ctx.fillText(formatBytes(yMax * (1 - i / 4), 1), 6, y + 4);
  }

  if (downs.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.fillText('Collecting speed samples…', pad.l + 8, H / 2);
    return;
  }

  const drawSeries = (data, stroke, fill) => {
    const n = data.length;
    const x = (i) => pad.l + ((W - pad.l - pad.r) * i) / (MAX_SAMPLES - 1);
    const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / yMax);
    ctx.beginPath();
    ctx.moveTo(x(0), y(data[0]));
    for (let i = 1; i < n; i++) ctx.lineTo(x(i), y(data[i]));
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
    // Fill under the curve
    ctx.lineTo(x(n - 1), H - pad.b);
    ctx.lineTo(x(0), H - pad.b);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };

  drawSeries(ups, '#22c55e', 'rgba(34, 197, 94, 0.12)');
  drawSeries(downs, '#38bdf8', 'rgba(56, 189, 248, 0.15)');

  // Legend
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(`▼ ${formatSpeed(downs[downs.length - 1] || 0)}`, pad.l + 8, pad.t + 12);
  ctx.fillStyle = '#22c55e';
  ctx.fillText(`▲ ${formatSpeed(ups[ups.length - 1] || 0)}`, pad.l + 110, pad.t + 12);
}

// --- Peers / Trackers polling ---
async function pollPeers() {
  const t = getSelectedTorrent();
  if (!t || activeDetailTab !== 'peers') return;
  let peers = [];
  try {
    peers = await window.torrentAPI.getTorrentPeers(t.infoHash);
  } catch { return; }

  els.peersEmpty.classList.toggle('hidden', peers.length > 0);
  els.peersBody.textContent = '';
  for (const p of peers) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(p.addr)}</td>
      <td title="${escapeHtml(p.client)}">${escapeHtml(p.client)}</td>
      <td><span class="peer-flag ${p.isSeed ? 'seed' : 'leech'}">${p.isSeed ? 'Seed' : 'Leech'}</span></td>
      <td>${(p.progress * 100).toFixed(1)}%</td>
      <td class="down">${formatSpeed(p.downSpeed)}</td>
      <td class="up">${formatSpeed(p.upSpeed)}</td>
      <td>${formatBytes(p.downloaded)}</td>
      <td>${formatBytes(p.uploaded)}</td>
    `;
    els.peersBody.appendChild(tr);
  }
}

async function pollTrackers() {
  const t = getSelectedTorrent();
  if (!t || activeDetailTab !== 'trackers') return;
  let trackers = [];
  try {
    trackers = await window.torrentAPI.getTorrentTrackers(t.infoHash);
  } catch { return; }

  els.trackersEmpty.classList.toggle('hidden', trackers.length > 0);
  els.trackersBody.textContent = '';
  for (const trk of trackers) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${trk.tier >= 0 ? trk.tier + 1 : '—'}</td>
      <td style="max-width:420px;overflow:hidden;text-overflow:ellipsis" title="${escapeHtml(trk.url)}">${escapeHtml(trk.url)}</td>
      <td>${escapeHtml(trk.type.toUpperCase())}</td>
      <td>${escapeHtml(trk.status)}</td>
    `;
    els.trackersBody.appendChild(tr);
  }
}

setInterval(() => { pollPeers(); pollTrackers(); }, 2000);

// --- Session status bar ---
function updateStatusBar() {
  let down = 0, up = 0, totDown = 0, totUp = 0, active = 0;
  for (const t of torrents) {
    down += t.downloadSpeed || 0;
    up += t.uploadSpeed || 0;
    totDown += t.downloaded || 0;
    totUp += t.uploaded || 0;
    if (!t.paused && t.downloadSpeed > 0) active++;
  }
  els.statDown.textContent = `⬇ ${formatSpeed(down)}`;
  els.statDownTotal.textContent = `↓ ${formatBytes(totDown)}`;
  els.statUp.textContent = `⬆ ${formatSpeed(up)}`;
  els.statUpTotal.textContent = `↑ ${formatBytes(totUp)}`;
  els.statActive.textContent = `Active: ${active}`;
  els.statDht.textContent = `DHT: ${dhtEnabled ? 'On' : 'Off'}`;
}

// ==========================================================================
// Events from main process
// ==========================================================================
window.torrentEvents.onTorrentsUpdated((list) => {
  torrents = list || [];
  renderTorrents();
  updateStatusBar();

  // Feed the speed graph for the selected torrent (1 sample per push ≈ 1s)
  const t = getSelectedTorrent();
  if (t) {
    speedHistory.down.push(t.downloadSpeed || 0);
    speedHistory.up.push(t.uploadSpeed || 0);
    if (speedHistory.down.length > MAX_SAMPLES) speedHistory.down.shift();
    if (speedHistory.up.length > MAX_SAMPLES) speedHistory.up.shift();
    if (activeDetailTab === 'overview' && !els.detailPanel.classList.contains('hidden')) {
      renderOverview(t);
      drawGraph();
    }
  }

  if (document.getElementById('section-files').classList.contains('active')) renderFiles();
});

window.torrentEvents.onTorrentMetadata((t) => {
  selectedInfoHash = t.infoHash;
});

window.torrentEvents.onTorrentError((err) => {
  console.error('Torrent error:', err);
});

window.torrentEvents.onClientError((msg) => {
  console.error('Client error:', msg);
});

// Menu-driven navigation + magnet protocol + "Add Magnet Link..."
window.torrentEvents.onNavigate((id) => showSection(id));
window.torrentEvents.onOpenAddModal(() => openAddModal());
window.torrentEvents.onMagnetReceived((url) => {
  openAddModal();
  els.inputMagnet.value = url;
  els.inputMagnet.focus();
});

// ==========================================================================
// Add-torrent modal
// ==========================================================================
function openAddModal() {
  els.modalAdd.classList.remove('hidden');
  els.inputMagnet.value = '';
  els.inputMagnet.focus();
}

function closeAddModal() {
  els.modalAdd.classList.add('hidden');
}

async function confirmAdd() {
  const source = els.inputMagnet.value.trim();
  if (!source) return;
  els.modalAddConfirm.disabled = true;
  try {
    await window.torrentAPI.addTorrent({ source, path: els.inputSavePath.value || undefined });
    closeAddModal();
  } catch (err) {
    alert('Failed to add torrent: ' + String(err.message || err));
  } finally {
    els.modalAddConfirm.disabled = false;
  }
}

els.btnAddTorrent.addEventListener('click', openAddModal);
els.btnAddMagnet.addEventListener('click', openAddModal);
els.btnEmptyAdd.addEventListener('click', openAddModal);
els.modalAddClose.addEventListener('click', closeAddModal);
els.modalAddCancel.addEventListener('click', closeAddModal);
els.modalAddConfirm.addEventListener('click', confirmAdd);
els.modalAdd.addEventListener('click', (e) => {
  if (e.target === els.modalAdd) closeAddModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.modalAdd.classList.contains('hidden')) closeAddModal();
});
els.inputMagnet.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    confirmAdd();
  }
});

// ==========================================================================
// Settings
// ==========================================================================
async function loadSettings() {
  const s = await window.torrentAPI.getSettings();
  els.settingDownloadsDir.value = s.downloadsDir;
  els.settingDht.checked = s.dhtEnabled;
  els.settingAutostart.checked = s.autoStart;
  els.settingMaxConnections.value = s.maxConnections;
  els.settingMaxUploads.value = s.maxUploads;
  els.settingSeedRatio.value = s.seedRatioLimit;
  els.inputSavePath.value = s.downloadsDir;
  dhtEnabled = s.dhtEnabled;
}

els.btnChooseDir.addEventListener('click', async () => {
  const r = await window.torrentAPI.chooseDownloadDir();
  if (r) els.settingDownloadsDir.value = r.path;
});

els.btnModalChooseDir.addEventListener('click', async () => {
  const r = await window.torrentAPI.chooseDownloadDir();
  if (r) els.inputSavePath.value = r.path;
});

els.btnSaveSettings.addEventListener('click', async () => {
  try {
    await window.torrentAPI.setSettings({
      downloadsDir: els.settingDownloadsDir.value,
      dhtEnabled: els.settingDht.checked,
      autoStart: els.settingAutostart.checked,
      maxConnections: parseInt(els.settingMaxConnections.value) || 100,
      maxUploads: parseInt(els.settingMaxUploads.value) || 10,
      seedRatioLimit: parseFloat(els.settingSeedRatio.value) || 2,
      seedTimeLimit: 0,
    });
    els.btnSaveSettings.textContent = 'Saved ✓';
    setTimeout(() => { els.btnSaveSettings.textContent = 'Save Settings'; }, 1500);
  } catch (err) {
    alert(String(err.message || err));
  }
});

// ==========================================================================
// Init
// ==========================================================================
async function init() {
  await loadSettings();
  torrents = await window.torrentAPI.getTorrents();
  renderTorrents();
  showSection('torrents');
}

init();
