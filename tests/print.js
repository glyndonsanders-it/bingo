// Printable cards: 2 and 4 cards per A4 for every theme; every question fits above its writing line;
// the PDF has the right number of A4 pages.
// Usage: BASE=http://localhost:3000 node tests/print.js   (needs `playwright`; pdfinfo/pdftoppm for the page check)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, 'out', 'print');
fs.mkdirSync(OUT, { recursive: true });

const prompts = [
  'Has a pet', 'Plays guitar', 'Born abroad', 'Loves karaoke', 'Can juggle', 'Early riser',
  'Has traveled to at least three different countries in Asia in the last year',
  'Can name every book of the Bible in order without looking at any notes',
  'Has volunteered at a community outreach or feeding program this month',
  'Has a twin', 'Runs marathons', 'Bakes bread', 'Collects stamps', 'Knows sign language', 'Has been on TV',
  'Loves spicy food', 'Reads every day', 'Has a tattoo', 'Is left-handed', 'Plays chess', 'Went camping',
  'Can whistle', 'Hates coffee', 'Was born in a different province or city from where they live today',
];

(async () => {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/');
  for (const theme of ['general', 'christmas', 'fun', 'team', 'youth', 'minimal']) {
    for (const per of [2, 4]) {
      await page.evaluate(([t, p, pr]) => localStorage.setItem('hb2:print', JSON.stringify({ title: 'Youth Night Bingo', size: 5, free: true, winMode: 'line', theme: t, prompts: pr, count: 6, per: p, code: 'VGHTG' })), [theme, per, prompts]);
      await page.goto(BASE + '/print');
      await page.waitForSelector('.sheet .card');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      const r = await page.evaluate(() => {
        const sheets = [...document.querySelectorAll('.sheet')];
        const cut = [...document.querySelectorAll('.sq:not(.free)')].filter((sq) => {
          const p = sq.querySelector('.p').getBoundingClientRect();
          const w = sq.querySelector('.w').getBoundingClientRect();
          return p.bottom > w.top + 1 || sq.querySelector('.p').scrollWidth > sq.clientWidth + 1;
        }).length;
        const cardsPerSheet = sheets.map((s) => s.querySelectorAll('.card').length);
        const card = document.querySelector('.card').getBoundingClientRect();
        return { sheets: sheets.length, cardsPerSheet, cut, cardMm: [Math.round(card.width / 3.7795), Math.round(card.height / 3.7795)], minFont: Math.min(...[...document.querySelectorAll('.sq .p')].map((p) => parseFloat(getComputedStyle(p).fontSize))) };
      });
      assert.strictEqual(r.cut, 0, `${theme}/${per}: ${r.cut} questions don't fit`);
      assert.strictEqual(r.sheets, Math.ceil(6 / per));
      assert.strictEqual(r.cardsPerSheet[0], per);
      if (per === 2 || theme === 'general') await page.locator('.sheet').first().screenshot({ path: `${OUT}/${theme}-${per}.png` });
      if (theme === 'christmas' || theme === 'minimal') {
        const pdf = path.join(OUT, `${theme}-${per}.pdf`);
        await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true });
        const info = execFileSync('pdfinfo', [pdf]).toString();
        const pages = +info.match(/Pages:\s+(\d+)/)[1];
        const size = info.match(/Page size:\s+([\d.]+) x ([\d.]+)/);
        assert.strictEqual(pages, Math.ceil(6 / per), `${theme}/${per}: PDF has ${pages} pages`);
        assert(Math.abs(+size[1] - 595) < 3 && Math.abs(+size[2] - 842) < 3, `not A4: ${size[0]}`);
        execFileSync('pdftoppm', ['-png', '-r', '60', '-f', '1', '-l', '1', pdf, pdf.replace('.pdf', '-pdf')]);
        console.log(`  ✓ ${theme}, ${per} per A4: ${r.sheets} sheets, card ${r.cardMm.join('×')} mm, all questions fit (smallest text ${r.minFont.toFixed(1)}px) · PDF: ${pages} A4 pages`);
      } else {
        console.log(`  ✓ ${theme}, ${per} per A4: ${r.sheets} sheets, card ${r.cardMm.join('×')} mm, all questions fit (smallest text ${r.minFont.toFixed(1)}px)`);
      }
    }
  }
  // black & white option
  await page.check('#bw');
  await page.waitForTimeout(200);
  const acc = await page.$eval('.card', (c) => getComputedStyle(c).getPropertyValue('--acc').trim());
  assert.strictEqual(acc, '#111');
  console.log('  ✓ black & white option removes the accent color');
  // the host page's button opens the print page with the current game
  const hp = await ctx.newPage();
  await hp.goto(BASE + '/host');
  await hp.click('.theme-opt[data-theme="christmas"]');
  await hp.fill('#cnt', '8');
  const [pp] = await Promise.all([ctx.waitForEvent('page'), hp.click('#printb')]);
  await pp.waitForSelector('.sheet .card.t-christmas');
  const n = await pp.$$eval('.card', (c) => c.length);
  assert.strictEqual(n, 8);
  console.log(`  ✓ host “Print paper cards” opens the preview: ${n} Christmas cards on ${await pp.$$eval('.sheet', (s) => s.length)} sheets`);
  await browser.close();
  console.log('PRINT PASSED');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
