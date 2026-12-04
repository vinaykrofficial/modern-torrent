// Engine smoke test — mirrors main.js flows:
//   1. seed a local file            (not used directly by the app, proves engine health)
//   2. add a .torrent file BUFFER   (the "Add Torrent File..." dialog path)
//   3. duplicate add                (app pre-checks in main.js; verify no crash + original intact)
//   4. file select/deselect, pause/resume
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function main() {
  const m = await import('webtorrent');
  const WT = m.default || m;
  const { default: createTorrent } = await import('create-torrent');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-test-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'file A payload '.repeat(100));
  fs.writeFileSync(path.join(dir, 'b.bin'), 'file B binary '.repeat(200));

  const client = new WT({ dht: false, tracker: false, lsd: false, utp: false });
  client.on('error', () => {}); // duplicate-add noise in step 3 is expected & handled by app pre-check
  let failures = 0;
  const check = (name, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failures++; };

  // 1) Seed file A (engine health)
  const seedT = client.seed(path.join(dir, 'a.txt'), { name: 'a.txt' });
  await new Promise((res) => seedT.on('ready', res).on('error', res));
  check('seed: metadata ready', seedT.ready && /^[a-f0-9]{40}$/.test(seedT.infoHash));
  check('seed: files populated', seedT.files.length === 1 && seedT.length > 0);

  // 2) Add torrent file BUFFER (the exact flow for "Add Torrent File..." dialog)
  const buf = await new Promise((res, rej) => createTorrent(path.join(dir, 'b.bin'), (e, b) => e ? rej(e) : res(b)));
  const addT = client.add(buf, { path: dir });
  await new Promise((res) => addT.on('ready', res).on('error', res));
  check('add buffer: metadata ready', addT.ready && /^[a-f0-9]{40}$/.test(addT.infoHash));
  check('add buffer: file visible', addT.files.length === 1 && addT.files[0].name === 'b.bin');
  check('add buffer: serialize fields', typeof addT.length === 'number' && addT.length > 0 && typeof addT.timeRemaining === 'number');

  // 3) Duplicate add of the same buffer — must not crash, original must survive
  client.add(buf, { path: dir });
  await new Promise((res) => setTimeout(res, 300));
  check('duplicate add: no crash, original intact', !addT.destroyed && addT.infoHash.length === 40);

  // 4) Selective download toggles + pause/resume
  const f = addT.files[0];
  let ok = true;
  try { f.deselect(); f.select(); } catch { ok = false; }
  check('file.deselect()/select() execute cleanly', ok);

  addT.pause();
  check('torrent.pause()', addT.paused === true);
  addT.resume();
  check('torrent.resume()', addT.paused === false);

  client.destroy(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(failures === 0 ? 'ALL SMOKE TESTS PASSED' : failures + ' FAILURES');
    process.exit(failures === 0 ? 0 : 1);
  });
}

main().catch((e) => { console.error('FATAL:', e); process.exit(1); });
