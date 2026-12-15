// Solo demo: one Game Master, one real phone and practice bots play a full game to the end.
//   BASE=http://localhost:3000 NODE_PATH=... node tests/mafia-demo.js
const { chromium, devices } = require('playwright');
const path = require('path');
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, 'out', 'mafia');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  const errors = [];
  const watch = (p, who) => p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  const gm = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage(); watch(gm, 'gm');
  await gm.goto(BASE + '/mafia/new');
  await gm.waitForSelector('#preset option[value=standard]', { state: 'attached' });
  await gm.selectOption('#preset', 'standard');
  await gm.selectOption('#gang', '__custom');
  await gm.fill('#gangCustom', 'The Westside Crew');
  await gm.fill('#tDisc', '0'); await gm.fill('#tNom', '0'); await gm.fill('#tVote', '0');
  await gm.click('#createBtn');
  await gm.waitForSelector('#dash:not([hidden])');
  const code = gm.url().split('/room/')[1].split('/')[0];

  const me = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage(); watch(me, 'phone');
  await me.goto(`${BASE}/join/${code}`);
  await me.fill('#jname', 'Me');
  await me.click('#jbtn');
  await me.waitForSelector('#readyBtn');
  await me.click('#readyBtn');
  for (let i = 0; i < 2; i++) {
    await gm.click('#addBots', { force: true });
    await gm.waitForFunction((n) => document.querySelectorAll('#plist li').length >= n, 1 + 5 * (i + 1) - (i ? 1 : 0), { timeout: 5000 }).catch(() => {});
    await sleep(400);
  }
  await gm.waitForFunction(() => /11 \/ 11/.test(document.querySelector('#check').textContent), null, { timeout: 30000 });
  await gm.screenshot({ path: path.join(OUT, '30-demo-gm-lobby-bots.png') });

  const next = async () => {
    await gm.click('#nextBtn');
    const dlg = await gm.waitForSelector('#dlg[open]', { timeout: 600 }).catch(() => null);
    if (dlg) await gm.click('#dYes');
    await sleep(300);
  };
  // The human phone does whatever its screen offers.
  async function play() {
    for (let i = 0; i < 3; i++) {
      const tgt = await me.$('#action .tgt:not(:disabled)');
      if (await me.$('#sleep')) { await me.click('#sleep'); await sleep(200); continue; }
      if (tgt) {
        await tgt.click();
        const btn = (await me.$('[data-submit]:not(:disabled)')) || (await me.$('#submit:not(:disabled)'));
        if (btn) { await btn.click(); await me.click('#cYes'); await sleep(250); continue; }
      }
      break;
    }
  }
  await next(); // deal
  await me.click('#t-role');
  const hold = await me.locator('#hold').boundingBox();
  await me.mouse.move(hold.x + hold.width / 2, hold.y + hold.height / 2); await me.mouse.down();
  await me.waitForSelector('#card:not([hidden])');
  await me.screenshot({ path: path.join(OUT, '31-demo-phone-card.png') });
  await me.mouse.up();
  await me.waitForSelector('#gotit:not([disabled])');
  await me.click('#gotit');
  await gm.waitForFunction(() => /11 \/ 11/.test(document.querySelector('#check').textContent), null, { timeout: 30000 });

  let guard = 0, nights = 0;
  while (guard++ < 80) {
    const phase = await gm.evaluate(() => document.querySelector('#nextBtn').textContent);
    if (phase.trim() === 'Game over') break;
    await play();
    const state = await gm.evaluate(() => document.querySelector('#hChap').textContent);
    if (/^Night/.test(state)) {
      nights++;
      if (nights === 2) await me.screenshot({ path: path.join(OUT, '32-demo-phone-night2.png') });
      await gm.waitForFunction(() => { const t = document.querySelector('#check').textContent.match(/(\d+) \/ (\d+)/); return t && t[1] === t[2]; }, null, { timeout: 30000 }).catch(() => {});
    } else await sleep(2500 + Math.random() * 1500); // bots nominate / vote
    await next();
  }
  const title = await gm.textContent('#hTitle');
  await gm.screenshot({ path: path.join(OUT, '33-demo-gm-gameover.png') });
  await me.click('#t-action');
  await me.screenshot({ path: path.join(OUT, '34-demo-phone-gameover.png') });
  console.log(`game over after ${nights} night(s): ${title}`);
  if (!nights || !/prevails|takes the city|stands alone|wins/i.test(title)) throw new Error('game did not finish: ' + title);
  if (errors.length) throw new Error('page errors:\n' + errors.join('\n'));
  console.log('Mafia solo demo passed.');
  await browser.close();
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });
