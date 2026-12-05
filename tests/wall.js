// Photo check: big-screen auto-grid (no overlap, whole photos) at projector and iPad sizes,
// the host's "Download all photos" zip, and a player's saved pictures showing whole photos.
// Usage: BASE=http://localhost:3000 node tests/wall.js   (needs `playwright` and `socket.io-client`)
const { chromium, devices } = require('playwright');
const { io } = require('socket.io-client');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, 'out', 'wall');
fs.mkdirSync(OUT, { recursive: true });
const call = (s, ev, d) => new Promise((res) => s.timeout(10000).emit(ev, d, (err, r) => res(err ? { ok: false, error: String(err) } : r)));
const ok = (m) => console.log('  ✓ ' + m);

(async () => {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  const gen = await browser.newPage();
  await gen.goto(BASE);
  // Sample photos: portrait and landscape, with a marker in every corner so cropping would be obvious.
  const shots = await gen.evaluate(() => {
    const sizes = [[900, 1200], [1200, 800], [900, 1200], [1000, 1000], [800, 1200], [1200, 900]];
    return sizes.map(([w, h], i) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d');
      x.fillStyle = `hsl(${i * 55},60%,55%)`; x.fillRect(0, 0, w, h);
      x.fillStyle = '#fff'; x.beginPath(); x.arc(w / 2, h / 2, Math.min(w, h) / 4, 0, 7); x.fill();
      x.fillStyle = '#000'; x.font = 'bold 90px sans-serif'; x.textAlign = 'center'; x.fillText(w > h ? 'LANDSCAPE' : h > w ? 'PORTRAIT' : 'SQUARE', w / 2, h / 2 + 30);
      x.fillStyle = '#e11'; [[0, 0], [w - 80, 0], [0, h - 80], [w - 80, h - 80]].forEach(([a, b]) => x.fillRect(a, b, 80, 80));
      return c.toDataURL('image/jpeg', 0.85).split(',')[1];
    });
  });
  const jpgs = shots.map((b) => Buffer.from(b, 'base64'));
  fs.writeFileSync(path.join(OUT, 'portrait.jpg'), jpgs[0]);

  const prompts = Array.from({ length: 24 }, (_, i) => `Square ${i + 1}`);
  const room = await fetch(BASE + '/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Party Bingo', size: 5, free: true, theme: 'christmas', winMode: 'blackout', prompts }) }).then((r) => r.json());
  const host = io(BASE, { transports: ['websocket'] });
  await new Promise((r) => host.on('connect', r));
  const auth = await call(host, 'host:auth', { code: room.code, key: room.hostKey });
  const screenUrl = `${BASE}/screen/${room.code}#d=${auth.state.displayKey}`;
  await call(host, 'host:setPhotoStyle', { style: 'grid' }); // this test checks the grid (Christmas defaults to the tree)
  const players = [];
  for (let i = 0; i < 12; i++) {
    const s = io(BASE, { transports: ['websocket'], forceNew: true });
    await new Promise((r) => s.on('connect', r));
    const r = await call(s, 'player:join', { code: room.code, name: `Player ${i + 1}` });
    players.push({ s, token: r.token, me: null });
    s.on('me', (m) => { players[i].me = m; });
  }
  await call(host, 'host:start');
  await new Promise((r) => setTimeout(r, 400));
  let uploaded = 0;
  async function upload(n) {
    for (let k = 0; k < n; k++) {
      const p = players[uploaded % players.length];
      const cell = [0, 1, 2, 3, 5, 6, 7][Math.floor(uploaded / players.length)];
      await call(p.s, 'player:mark', { cell, name: `Friend ${uploaded + 1}`, photo: false });
      const res = await fetch(BASE + '/api/photo', { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-player-token': p.token, 'x-cell': String(cell) }, body: jpgs[uploaded % jpgs.length] });
      assert(res.ok, await res.text());
      uploaded++;
    }
  }

  async function checkWall(page, label) {
    await page.waitForTimeout(1000); // let the pop-in animation of new photos finish
    const r = await page.evaluate(() => {
      const wall = document.querySelector('#wall').getBoundingClientRect();
      const figs = [...document.querySelectorAll('#wall figure')].map((f) => f.getBoundingClientRect());
      let overlap = 0;
      figs.forEach((a, i) => figs.forEach((b, j) => { if (i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlap++; }));
      const outside = figs.filter((a) => a.left < wall.left - 1 || a.right > wall.right + 1 || a.top < wall.top - 1 || a.bottom > wall.bottom + 1).length;
      const dbg = outside ? JSON.stringify({ wall, bad: figs.filter((a) => a.left < wall.left - 1 || a.right > wall.right + 1 || a.top < wall.top - 1 || a.bottom > wall.bottom + 1), anim: document.querySelectorAll('#wall figure.new').length, cols: document.querySelector('#wall').style.gridTemplateColumns, rows: document.querySelector('#wall').style.gridTemplateRows }) : '';
      const imgs = [...document.querySelectorAll('#wall img')];
      // every photo must sit inside its own tile (catches a photo stretching over the screen)
      const strays = imgs.filter((im) => { const a = im.getBoundingClientRect(), f = im.closest('figure').getBoundingClientRect(); return a.left < f.left - 1 || a.right > f.right + 1 || a.top < f.top - 1 || a.bottom > f.bottom + 1; }).length;
      const top = document.elementFromPoint(innerWidth / 2, 40);
      if (strays || (top && top.closest('#wall') && !top.closest('figure'))) {
        const im = imgs[0], a = im.getBoundingClientRect(), f = im.closest('figure').getBoundingClientRect(), pic = im.parentElement.getBoundingClientRect();
        return { dbg: `photo escaped its tile: strays=${strays} img=${JSON.stringify([a.left, a.top, a.width, a.height])} pic=${JSON.stringify([pic.left, pic.top, pic.width, pic.height])} fig=${JSON.stringify([f.left, f.top, f.width, f.height])} pos=${getComputedStyle(im).position}`, n: 0, overlap: 0, outside: 1 };
      }
      return { dbg, n: figs.length, overlap, outside, fit: getComputedStyle(imgs[0]).objectFit, loaded: imgs.every((i) => i.complete && i.naturalWidth > 0), tile: figs[0] && Math.round(figs[0].width) };
    });
    assert.strictEqual(r.overlap, 0, `${label}: tiles overlap`);
    assert.strictEqual(r.outside, 0, `${label}: tiles spill out of the wall ${r.dbg}`);
    assert.strictEqual(r.fit, 'contain');
    assert(r.loaded, `${label}: images not loaded`);
    ok(`${label}: ${r.n} photos, ${r.tile}px tiles, no overlap, whole photos (object-fit: contain)`);
  }

  console.log('▶ Big screen photo wall (projector 1920×1080 and iPad 1180×820)');
  const sctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const sp = await sctx.newPage();
  const ictx = await browser.newContext({ ...devices['iPad Pro 11 landscape'] });
  const ip = await ictx.newPage();
  await upload(3);
  for (const pg of [sp, ip]) { await pg.goto(screenUrl); await pg.waitForSelector('#liveV.on'); }
  await checkWall(sp, 'projector, 3 photos');
  await sp.screenshot({ path: `${OUT}/screen-3.png` });
  await upload(9);
  await sp.waitForFunction(() => document.querySelectorAll('#wall figure').length === 12);
  await checkWall(sp, 'projector, 12 photos (live updates)');
  await sp.screenshot({ path: `${OUT}/screen-12.png` });
  await upload(30);
  await sp.waitForFunction(() => /\d+\/\d+/.test(document.querySelector('#wallH').textContent));
  await checkWall(sp, `projector, 42 photos → ${await sp.textContent('#wallH')}`);
  await sp.screenshot({ path: `${OUT}/screen-42.png` });
  // the wall pages every 8 s: across the pages, every photo must appear
  const seen = new Set();
  const t0 = Date.now();
  while (seen.size < 42 && Date.now() - t0 < 60000) {
    (await sp.$$eval('#wall figcaption', (c) => c.map((x) => x.textContent))).forEach((c) => seen.add(c));
    await sp.waitForTimeout(1000);
  }
  assert.strictEqual(seen.size, 42, `only ${seen.size} of 42 photos shown across pages`);
  ok(`all 42 photos appear as the wall pages through them (${Math.round((Date.now() - t0) / 1000)}s)`);
  await ip.waitForFunction(() => /\d+\/\d+/.test(document.querySelector('#wallH').textContent));
  await checkWall(ip, `iPad, 42 photos → ${await ip.textContent('#wallH')}`);
  await ip.screenshot({ path: `${OUT}/ipad-42.png` });
  await ip.reload();
  await ip.waitForSelector('#liveV.on');
  await ip.waitForFunction(() => document.querySelectorAll('#wall figure').length > 0);
  await checkWall(ip, 'iPad after reload');

  console.log('▶ Host: download all photos as a zip');
  const zres = await fetch(`${BASE}/api/rooms/${room.code}/photos.zip?k=${encodeURIComponent(room.hostKey)}`);
  assert.strictEqual(zres.status, 200);
  const zipPath = path.join(OUT, 'photos.zip');
  fs.writeFileSync(zipPath, Buffer.from(await zres.arrayBuffer()));
  const list = require('child_process').execFileSync('unzip', ['-l', zipPath]).toString();
  const count = (list.match(/\.jpg/g) || []).length;
  assert.strictEqual(count, 42, list);
  require('child_process').execFileSync('unzip', ['-tq', zipPath]);
  ok(`zip has all ${count} photos and passes an integrity test; e.g. ${list.split('\n')[3].trim().split(/\s+/).slice(3).join(' ')}`);
  const denied = await fetch(`${BASE}/api/rooms/${room.code}/photos.zip?k=wrong`);
  assert.strictEqual(denied.status, 403);
  ok('zip needs the host key (403 otherwise)');

  console.log('▶ Player: saved pictures show whole photos');
  const pctx = await browser.newContext({ ...devices['Pixel 7'] });
  const pp = await pctx.newPage();
  await pp.goto(`${BASE}/join/${room.code}`);
  await pp.fill('#name', 'Ana');
  await pp.click('#go');
  await pp.waitForSelector('#grid .cell');
  const [fc] = await Promise.all([pp.waitForEvent('filechooser'), pp.click('#grid .cell[data-i="0"]')]);
  await fc.setFiles(path.join(OUT, 'portrait.jpg'));
  await pp.waitForSelector('#dlg[open] #pv:not([hidden])');
  await pp.fill('#dn', 'Ben');
  await pp.click('#ds');
  await pp.click('#save');
  await pp.waitForFunction(() => [...document.querySelectorAll('#saveList img')].filter((i) => i.complete && i.naturalWidth > 0).length === 2);
  const tile = await pp.$$eval('#saveList img', (imgs) => [imgs[1].naturalWidth, imgs[1].naturalHeight]);
  // portrait 900×1200 drawn at full width 1080 → 1440 tall photo + caption + name bars
  assert(tile[1] > 1440, `tile ${tile} should contain the full 1080×1440 photo`);
  ok(`photo picture ${tile.join('×')}: the whole portrait photo (1080×1440) plus prompt and name bars`);
  await pp.screenshot({ path: `${OUT}/phone-save.png` });
  fs.writeFileSync(path.join(OUT, 'saved-tile.jpg'), Buffer.from((await pp.$$eval('#saveList img', (i) => i[1].src)).split(',')[1], 'base64'));
  fs.writeFileSync(path.join(OUT, 'saved-card.jpg'), Buffer.from((await pp.$$eval('#saveList img', (i) => i[0].src)).split(',')[1], 'base64'));

  players.forEach((p) => p.s.close());
  host.close();
  await browser.close();
  console.log('WALL PASSED');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
