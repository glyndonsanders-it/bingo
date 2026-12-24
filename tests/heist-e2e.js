'use strict';
// Word Heist end to end: host on a "TV", four phones, one full turn, screenshots.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, 'out', 'heist');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] });
  const errors = [];
  const tv = await b.newPage({ viewport: { width: 1440, height: 860 } });
  tv.on('pageerror', (e) => errors.push('tv: ' + e.message));
  await tv.goto(BASE + '/heist/new');
  await tv.fill('#title', 'Games night');
  await tv.click('#createBtn');
  await tv.waitForURL(/\/heist\/[A-Z0-9]{5}\/host#k=/);
  const code = tv.url().match(/heist\/([A-Z0-9]{5})/)[1];
  await tv.waitForSelector('#lobby:not([hidden])');

  // The home-page join box and /join/CODE both find the room
  const lk = await (await fetch(`${BASE}/api/lookup/${code}`)).json();
  assert.equal(lk.game, 'heist');

  const names = ['Ana', 'Ben', 'Cara', 'Dan'];
  const phones = [];
  for (const [i, n] of names.entries()) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(n + ': ' + e.message));
    await p.goto(`${BASE}/join/${code}`);
    await p.waitForSelector('#joinForm:not([hidden])');
    await p.fill('#name', n);
    await p.click('#joinBtn');
    await p.waitForSelector('#lobby:not([hidden])');
    await p.click(`.crewbtn[data-team="${i % 2 ? 'teal' : 'coral'}"]`);
    phones.push(p);
  }
  await phones[0].click('#plannerBtn'); // Ana plans for Coral
  await phones[0].waitForSelector('text=You’re the Planner');
  await tv.waitForFunction(() => document.querySelectorAll('#pCoral .prow').length === 2 && document.querySelectorAll('#pTeal .prow').length === 2);
  await tv.waitForSelector('#pCoral .tag');
  await phones[1].screenshot({ path: path.join(OUT, '02-phone-lobby.png') });
  await tv.screenshot({ path: path.join(OUT, '01-tv-lobby.png') });

  await tv.click('#startBtn');
  await tv.waitForSelector('#game:not([hidden]) .card');
  await tv.waitForFunction(() => document.querySelectorAll('#board .card').length === 25);
  const turn = await tv.evaluate(() => (document.querySelector('#sCoral.on') ? 'coral' : 'teal'));
  const plannerIdx = turn === 'coral' ? 0 : await (async () => { for (const i of [1, 3]) if (await phones[i].$('text=Your turn: give your crew a clue.')) return i; return 1; })();
  const pl = phones[plannerIdx];
  await pl.waitForSelector('#clueForm:not([hidden])');
  // Guessers see no key; the planner does
  const keyed = await pl.$$eval('#board .card', (cs) => cs.filter((c) => /key-/.test(c.className)).length);
  assert.equal(keyed, 25, 'the Planner sees the key');
  const guesserIdx = turn === 'coral' ? 2 : plannerIdx === 1 ? 3 : 1;
  const gp = phones[guesserIdx];
  assert.equal(await gp.$$eval('#board .card', (cs) => cs.filter((c) => /key-|k-/.test(c.className)).length), 0, 'guessers see no key');
  await pl.screenshot({ path: path.join(OUT, '03-phone-planner.png') });
  // A clue that is on the board is refused
  const boardWord = await pl.$eval('#board .card .w', (e) => e.textContent.toLowerCase());
  await pl.fill('#clueWord', boardWord);
  await pl.click('#sendClue');
  await pl.waitForSelector('#toast.bad');
  await pl.fill('#clueWord', 'zebrafish');
  await pl.click('#nums [data-n="2"]');
  await pl.click('#sendClue');
  await tv.waitForSelector('#clue .word');
  // Guess: pick one of our own boxes (the planner page tells us which)
  const mine = await pl.$eval(`#board .key-${turn}`, (e) => Number(e.dataset.i));
  await gp.waitForSelector('#board button.card');
  await gp.click(`#board [data-i="${mine}"]`);
  await gp.waitForSelector(`#board [data-i="${mine}"].mine`);
  await tv.waitForSelector(`#board [data-i="${mine}"] .who`);
  await gp.screenshot({ path: path.join(OUT, '04-phone-guesser.png') });
  await tv.screenshot({ path: path.join(OUT, '05-tv-guessing.png') });
  await gp.click('#openBtn');
  await tv.waitForSelector(`#board [data-i="${mine}"].open.k-${turn}`);
  await tv.waitForTimeout(1000);
  await tv.screenshot({ path: path.join(OUT, '06-tv-opened.png') });
  // Stop guessing passes the turn
  await gp.click('#stopBtn');
  await tv.waitForSelector(`#s${turn === 'coral' ? 'Teal' : 'Coral'}.on`);
  // Host ends the game: the board is revealed to everyone
  tv.once('dialog', (d) => d.accept());
  await tv.click('#endBtn');
  await tv.waitForSelector('#banner:not([hidden])');
  await gp.waitForFunction(() => document.querySelectorAll('#board .card.k-alarm').length === 1);
  await tv.screenshot({ path: path.join(OUT, '07-tv-over.png') });
  await gp.screenshot({ path: path.join(OUT, '08-phone-over.png') });
  // Back to the lobby
  await tv.click('#lobbyBtn');
  await tv.waitForSelector('#lobby:not([hidden])');
  await gp.waitForSelector('#lobby:not([hidden])');
  // Phone rejoin after reload keeps the seat
  await gp.reload();
  await gp.waitForSelector('#lobby:not([hidden])');
  assert.equal(await gp.$eval('#me b', (e) => e.textContent), names[guesserIdx]);
  // Narrow phone: no sideways scroll
  const sw = await gp.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(sw <= 390, 'no horizontal overflow ' + sw);
  assert.deepEqual(errors, []);
  await b.close();
  console.log('Word Heist e2e passed. Screenshots in ' + OUT);
})().catch((e) => { console.error(e); process.exit(1); });
