// Lobby marquee with 500 names: rows scroll, the QR stays clear of the marquee, all themes, reduced motion.
// Usage: BASE=http://localhost:3000 node tests/marquee.js   (needs `playwright` and `socket.io-client`)
const { chromium } = require('playwright');
const { io } = require('socket.io-client');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, 'out', 'marquee');
fs.mkdirSync(OUT, { recursive: true });
const call = (s, ev, d) => new Promise((res) => s.timeout(10000).emit(ev, d, (err, r) => res(err ? { ok: false } : r)));
const first = ['Maria', 'Jon', 'Ana', 'Paolo', 'Bea', 'Carlo', 'Joy', 'Miguel', 'Grace', 'Rafael', 'Kim', 'Andrea', 'Luis', 'Faith', 'Gab', 'Trish', 'Enzo', 'Lia', 'Marco', 'Hope'];
const last = ['Santos', 'Reyes', 'Cruz', 'Bautista', 'Garcia', 'Mendoza', 'Torres', 'Flores', 'Ramos', 'Lim'];

(async () => {
  const prompts = Array.from({ length: 24 }, (_, i) => `Square ${i + 1}`);
  const room = await fetch(BASE + '/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Youth Night Bingo', size: 5, free: true, prompts }) }).then((r) => r.json());
  const host = io(BASE, { transports: ['websocket'] });
  await new Promise((r) => host.on('connect', r));
  const auth = await call(host, 'host:auth', { code: room.code, key: room.hostKey });
  const socks = [];
  for (let i = 0; i < 500; i++) {
    const s = io(BASE, { transports: ['websocket'], forceNew: true });
    socks.push(s);
    await new Promise((r) => s.on('connect', r));
    await call(s, 'player:join', { code: room.code, name: `${first[i % 20]} ${last[Math.floor(i / 20) % 10]}${i >= 200 ? ' ' + (i + 1) : ''}` });
  }
  console.log('  ✓ 500 players joined');
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  for (const reduced of [false, true]) {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
    const sp = await ctx.newPage();
    await sp.goto(`${BASE}/screen/${room.code}#d=${auth.state.displayKey}`);
    await sp.waitForSelector('#marquee:not([hidden]) .mq-track span');
    for (const theme of reduced ? ['general'] : ['general', 'christmas', 'fun', 'team', 'youth', 'minimal']) {
      await call(host, 'host:setTheme', { theme });
      await sp.waitForFunction((t) => document.documentElement.dataset.party === t, theme);
      await sp.waitForTimeout(1500);
      const r = await sp.evaluate(() => {
        const q = document.querySelector('#lobbyV .a-qr').getBoundingClientRect();
        const m = document.querySelector('#marquee').getBoundingClientRect();
        const rows = document.querySelectorAll('.mq-row').length;
        const shown = document.querySelectorAll('.mq-track span').length / 2;
        const cnt = document.querySelector('#lobbyV [data-count]').textContent;
        const t0 = getComputedStyle(document.querySelector('.mq-track')).transform;
        const names = document.querySelector('#names');
        const nb = names.getBoundingClientRect();
        const chips = [...names.querySelectorAll('span')];
        const clipped = getComputedStyle(names).display !== 'none' && chips.length > 0 && chips.some((c) => { const r = c.getBoundingClientRect(); return r.bottom > nb.bottom + 1 || r.bottom > m.top + 1; });
        return { overlap: q.bottom > m.top + 1, clipped, rows, shown, cnt, t0, qr: Math.round(q.width) };
      });
      await sp.waitForTimeout(700);
      const t1 = await sp.evaluate(() => getComputedStyle(document.querySelector('.mq-track')).transform);
      assert(!r.overlap, `${theme}: QR overlaps the marquee`);
      assert(!r.clipped, `${theme}: "Just joined" names are cut off`);
      assert.strictEqual(r.rows, 3);
      assert.strictEqual(r.shown, 500, `${theme}: marquee shows ${r.shown} names`);
      if (!reduced) assert.notStrictEqual(t0OrNone(r.t0), t0OrNone(t1), `${theme}: marquee isn't moving`);
      else assert.strictEqual(r.t0, 'none');
      await sp.screenshot({ path: `${OUT}/${theme}${reduced ? '-reduced' : ''}.png` });
      console.log(`  ✓ ${theme}${reduced ? ' (reduced motion: still)' : ''}: ${r.cnt} players, all ${r.shown} names in ${r.rows} ${reduced ? 'static' : 'scrolling'} rows, QR ${r.qr}px clear of the marquee`);
    }
    await ctx.close();
  }
  socks.forEach((s) => s.close());
  host.close();
  await browser.close();
  console.log('MARQUEE PASSED');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
function t0OrNone(t) { return t || 'none'; }
