// Long questions: on a 5×5 phone card every square must show its whole question (no cut-off text),
// including squares with a name tag and with a photo; also the host's card viewer.
// Usage: BASE=http://localhost:3000 node tests/long-text.js   (needs `playwright`)
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, 'out', 'long-text');
fs.mkdirSync(OUT, { recursive: true });
const long = [
  'Has traveled to at least three different countries in Asia in the last year',
  'Can name every book of the Bible in order without looking at any notes',
  'Has volunteered at a community outreach or feeding program this month',
  'Knows how to play a musical instrument and has performed on a stage',
  'Was born in a different province or city from where they live today',
  'Has a pet with a really unusual name — ask them to tell you the story',
];
const prompts = Array.from({ length: 24 }, (_, i) => `${long[i % long.length]} (${i + 1})`.slice(0, 80));

async function check(page, sel, label) {
  const bad = await page.$$eval(`${sel} .cell:not(.free)`, (cells) => cells.map((c) => {
    const q = c.querySelector('.q');
    const nm = c.querySelector('.nm');
    const cr = c.getBoundingClientRect();
    const limit = nm ? nm.getBoundingClientRect().top + 2 : cr.bottom - parseFloat(getComputedStyle(c).paddingBottom) + 1;
    const qr = q.getBoundingClientRect();
    return { cut: q.scrollHeight > q.clientHeight + 1 || qr.bottom > limit || getComputedStyle(q).webkitLineClamp !== 'none', size: parseFloat(getComputedStyle(q).fontSize) };
  }));
  const over = await page.$eval(sel, (g) => { const r = g.getBoundingClientRect(); return r.right > document.documentElement.clientWidth + 1 || [...g.children].some((c) => c.getBoundingClientRect().right > r.right + 1); });
  const dims = await page.$eval(sel, (g) => JSON.stringify({ grid: g.getBoundingClientRect().width, right: g.getBoundingClientRect().right, doc: document.documentElement.clientWidth, cells: [...g.children].slice(0, 5).map((c) => Math.round(c.getBoundingClientRect().width)), cols: getComputedStyle(g).gridTemplateColumns, main: document.querySelector('main') && document.querySelector('main').getBoundingClientRect().width, body: document.body.scrollWidth }));
  assert(!over, `${label}: card is wider than the screen ${dims}`);
  const tiny = bad.filter((b) => b.size < 9.9).length;
  assert.strictEqual(tiny, 0, `${label}: ${tiny} squares have text under 10px`);
  const cut = bad.filter((b) => b.cut).length;
  assert.strictEqual(cut, 0, `${label}: ${cut} squares still cut off`);
  const sizes = bad.map((b) => b.size);
  console.log(`  ✓ ${label}: all ${bad.length} questions fully visible (text ${Math.min(...sizes)}–${Math.max(...sizes)}px)`);
}

(async () => {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  const hp = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  await hp.goto(BASE);
  const room = await hp.evaluate((p) => fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Long questions', size: 5, free: true, prompts: p }) }).then((r) => r.json()), prompts);
  hp.on('dialog', (d) => d.accept());
  await hp.goto(`${BASE}/host/${room.code}#k=${room.hostKey}`);
  await hp.waitForSelector('#roomv:not([hidden])');
  const pp = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
  await pp.goto(`${BASE}/join/${room.code}`);
  await pp.fill('#name', 'Ana');
  await pp.click('#go');
  await pp.waitForSelector('#wait:not([hidden])');
  await hp.click('#startBtn');
  await pp.waitForSelector('#grid .cell');
  const photo = path.join(__dirname, 'out', 'wall', 'portrait.jpg');
  for (const [i, nm, withPhoto] of [[0, 'Maria Clara', true], [1, 'Jonathan', false], [7, 'Lee', false]]) {
    const [fc] = await Promise.all([pp.waitForEvent('filechooser'), pp.click(`#grid .cell[data-i="${i}"]`)]);
    await fc.setFiles(withPhoto && fs.existsSync(photo) ? photo : []);
    await pp.waitForSelector('#dlg[open]');
    await pp.fill('#dn', nm);
    await pp.click('#ds');
  }
  await pp.waitForTimeout(500);
  await check(pp, '#grid', 'phone 5×5 card (Pixel 7)');
  await pp.screenshot({ path: `${OUT}/phone.png` });
  await pp.setViewportSize({ width: 360, height: 760 });
  await pp.waitForTimeout(300);
  await check(pp, '#grid', 'small phone 360px wide');
  await hp.click('#plist .prow');
  await hp.waitForSelector('#cardDlg[open] #cardGrid .cell');
  await hp.waitForTimeout(300);
  await check(hp, '#cardGrid', 'host card viewer');
  await hp.screenshot({ path: `${OUT}/host-card.png` });
  await browser.close();
  console.log('LONG TEXT PASSED');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
