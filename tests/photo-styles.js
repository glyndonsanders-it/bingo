// Big-screen photo styles: Christmas tree (+ spotlight), scrolling photos, grid; bigger late-join box.
// Usage: BASE=http://localhost:3000 node tests/photo-styles.js   (needs `playwright` and `socket.io-client`)
const { chromium } = require('playwright');
const { io } = require('socket.io-client');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, 'out', 'photo-styles');
fs.mkdirSync(OUT, { recursive: true });
const call = (s, ev, d) => new Promise((res) => s.timeout(10000).emit(ev, d, (err, r) => res(err ? { ok: false } : r)));
const ok = (m) => console.log('  ✓ ' + m);

(async () => {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  const gen = await browser.newPage();
  await gen.goto(BASE);
  const shots = await gen.evaluate(() => [[900, 1200], [1200, 800], [900, 1200], [1000, 1000], [800, 1200], [1200, 900]].map(([w, h], i) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = `hsl(${i * 55 + 10},55%,60%)`; x.fillRect(0, 0, w, h);
    x.fillStyle = '#ffe0c8'; x.beginPath(); x.arc(w * 0.38, h * 0.45, Math.min(w, h) * 0.16, 0, 7); x.fill(); x.beginPath(); x.arc(w * 0.64, h * 0.47, Math.min(w, h) * 0.15, 0, 7); x.fill();
    x.fillStyle = '#222'; x.font = 'bold 70px sans-serif'; x.textAlign = 'center'; x.fillText(w > h ? 'LANDSCAPE' : h > w ? 'PORTRAIT' : 'SQUARE', w / 2, h * 0.85);
    x.fillStyle = '#e11'; [[0, 0], [w - 70, 0], [0, h - 70], [w - 70, h - 70]].forEach(([a, b]) => x.fillRect(a, b, 70, 70));
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  }));
  const jpgs = shots.map((b) => Buffer.from(b, 'base64'));
  const prompts = Array.from({ length: 24 }, (_, i) => `Square ${i + 1}`);
  const room = await fetch(BASE + '/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Christmas Party', size: 5, free: true, theme: 'christmas', prompts }) }).then((r) => r.json());
  const host = io(BASE, { transports: ['websocket'] });
  await new Promise((r) => host.on('connect', r));
  const auth = await call(host, 'host:auth', { code: room.code, key: room.hostKey });
  const players = [];
  for (let i = 0; i < 12; i++) {
    const s = io(BASE, { transports: ['websocket'], forceNew: true });
    await new Promise((r) => s.on('connect', r));
    const r = await call(s, 'player:join', { code: room.code, name: ['Maria', 'Jon', 'Ana', 'Paolo', 'Bea', 'Carlo', 'Joy', 'Miguel', 'Grace', 'Rafael', 'Kim', 'Luis'][i] });
    players.push({ s, token: r.token });
  }
  await call(host, 'host:start');
  await new Promise((r) => setTimeout(r, 300));
  let n = 0;
  async function upload(k) {
    for (let j = 0; j < k; j++, n++) {
      const p = players[n % 12];
      const cell = [0, 1, 2, 3][Math.floor(n / 12)];
      await call(p.s, 'player:mark', { cell, name: ['Ben', 'Cara', 'Dee', 'Eli', 'Fay', 'Gus'][n % 6], photo: false });
      const res = await fetch(BASE + '/api/photo', { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-player-token': p.token, 'x-cell': String(cell) }, body: jpgs[n % jpgs.length] });
      assert(res.ok);
    }
  }
  const sp = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await sp.goto(`${BASE}/screen/${room.code}#d=${auth.state.displayKey}`);
  await sp.waitForSelector('#liveV.on');

  console.log('▶ Bigger late-join box');
  const qr = await sp.$eval('#qrS', (i) => i.closest('.qrbox').getBoundingClientRect().width);
  assert(qr >= 1080 * 0.24, `join QR only ${qr}px`);
  ok(`late-join QR is ${Math.round(qr)}px on a 1080p screen (was ~184px)`);

  console.log('▶ Christmas theme → photo tree by default');
  await upload(7);
  await sp.waitForFunction(() => document.querySelectorAll('.wall-tree .orn img').length === 7);
  await sp.waitForTimeout(1200);
  const t = await sp.evaluate(() => {
    const wall = document.querySelector('#wall').getBoundingClientRect();
    const orns = [...document.querySelectorAll('.orn')].map((o) => o.getBoundingClientRect());
    const out = orns.filter((r) => r.left < wall.left - 2 || r.right > wall.right + 2 || r.top < wall.top - 30 || r.bottom > wall.bottom + 2).length;
    const spot = document.querySelector('.xt-spot img');
    return { out, balls: document.querySelectorAll('.orn.ball').length, spotFit: getComputedStyle(spot).objectFit, spotLoaded: spot.complete && spot.naturalWidth > 0, cap: document.querySelector('.xt-spot figcaption').textContent, lit: document.querySelectorAll('.orn.lit').length };
  });
  assert.strictEqual(t.out, 0, 'ornaments outside the wall');
  assert(t.spotLoaded && t.spotFit === 'contain' && t.lit === 1);
  ok(`7 photo ornaments + ${t.balls} decorative baubles on a 4-row tree; spotlight shows the whole photo: “${t.cap}”`);
  await sp.screenshot({ path: `${OUT}/tree-7.png` });
  const cap1 = t.cap;
  await sp.waitForFunction((c) => document.querySelector('.xt-spot figcaption').textContent !== c, cap1, { timeout: 6000 });
  ok('spotlight moves to the next ornament every few seconds');
  await upload(14);
  await sp.waitForFunction(() => document.querySelectorAll('.wall-tree .orn img').length === 21);
  await sp.waitForTimeout(1200);
  await sp.screenshot({ path: `${OUT}/tree-21.png` });
  ok('21 photos fill a 6-row tree');
  await upload(6);
  await sp.waitForFunction(() => /1\/2/.test(document.querySelector('#wallH').textContent));
  ok(`more than 21 photos → the tree pages: “${await sp.textContent('#wallH')}”`);

  console.log('▶ Scrolling photos');
  await call(host, 'host:setPhotoStyle', { style: 'scroll' });
  await sp.waitForSelector('.wall-scroll .ps-track figure img');
  await sp.waitForTimeout(2000);
  const sc = await sp.evaluate(() => {
    const imgs = [...document.querySelectorAll('.ps-track img')].filter((i) => i.naturalWidth);
    const whole = imgs.every((i) => Math.abs(i.clientWidth / i.clientHeight - i.naturalWidth / i.naturalHeight) < 0.03);
    return { rows: document.querySelectorAll('.ps-row').length, n: imgs.length / 2, whole, t0: getComputedStyle(document.querySelector('.ps-track')).transform };
  });
  await sp.waitForTimeout(800);
  const t1 = await sp.$eval('.ps-track', (e) => getComputedStyle(e).transform);
  assert(sc.whole, 'scrolling photos are cropped');
  assert.notStrictEqual(sc.t0, t1, 'not scrolling');
  ok(`${sc.n} whole photos (natural shape, no cropping) scrolling in ${sc.rows} rows`);
  await sp.screenshot({ path: `${OUT}/scroll.png` });

  console.log('▶ Grid still works');
  await call(host, 'host:setPhotoStyle', { style: 'grid' });
  await sp.waitForSelector('.wall-grid figure img');
  ok('grid style restored');
  await call(host, 'host:setPhotoStyle', { style: 'auto' });
  await sp.waitForSelector('.wall-tree .orn');
  ok('“Theme default” goes back to the tree for Christmas');
  await call(host, 'host:setTheme', { theme: 'general' });
  await sp.waitForSelector('.wall-grid figure');
  ok('other themes default to the grid');

  players.forEach((p) => p.s.close());
  host.close();
  await browser.close();
  console.log('PHOTO STYLES PASSED');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
