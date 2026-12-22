'use strict';
// Browser end-to-end for the console + Mafia: GM creates a room, 6 phones join, the TV shows the story,
// a full game is played through the real UI to the end. Screenshots → tests/out/mafia/
//   BASE=http://localhost:3000 node tests/mafia-e2e.js
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = path.join(__dirname, 'out', 'mafia');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAMES = ['Ana', 'Ben', 'Carla', 'Dev', 'Eli', 'Faye'];

(async () => {
  const browser = await chromium.launch({ args: ['--no-proxy-server'] });
  const shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') });
  const errors = [];
  const watch = (p, who) => { p.on('pageerror', (e) => errors.push(`${who}: ${e.message}`)); };

  // ── Console home ──
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  const home = await desk.newPage(); watch(home, 'home');
  await home.goto(BASE + '/');
  await home.keyboard.press('ArrowRight');
  await sleep(300);
  if ((await home.textContent('#label')) !== 'Mafia') throw new Error('arrow key did not select Mafia');
  await shot(home, '01-console-dark');
  const light = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  const hl = await light.newPage(); await hl.goto(BASE + '/'); await sleep(200); await shot(hl, '01-console-light');
  const phoneHome = await browser.newContext({ ...devices['Pixel 7'] });
  const ph = await phoneHome.newPage(); await ph.goto(BASE + '/'); await sleep(200); await ph.screenshot({ path: path.join(OUT, '01-console-phone.png') });

  // ── GM creates a room ──
  await home.click('.tile[data-game="mafia"]'); // second click on the selected tile opens it
  await home.waitForURL('**/mafia/new');
  await shot(home, '02-setup');
  await home.fill('#title', 'Friday Noir');
  await home.selectOption('#preset', 'custom');
  await home.fill('#customRoles input[data-role=thug]', '1'); await home.uncheck('#customRoles input[data-role=godfather]'); await home.check('#customRoles input[data-role=detective]'); await home.check('#customRoles input[data-role=nurse]');
  await home.selectOption('#gang', 'The Outfit');
  await home.click('details.pending summary');
  await shot(home, '02b-setup-roles');
  await home.fill('#tDisc', '3');
  await home.click('#createBtn');
  await home.waitForURL('**/room/*/host#k=*');
  await home.waitForSelector('#dash:not([hidden])');
  const code = home.url().split('/room/')[1].split('/')[0];
  console.log('room', code);

  // ── TV display ──
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const [tv] = await Promise.all([desk.waitForEvent('page'), home.click('#openScreen')]);
  const screenUrl = tv.url();
  await tv.close();
  const disp = await tvCtx.newPage(); watch(disp, 'tv');
  await disp.goto(screenUrl);
  await disp.waitForSelector('.join img');

  // ── Phones join through the home page join box and the QR link ──
  const phones = [];
  for (let i = 0; i < NAMES.length; i++) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    const p = await ctx.newPage(); watch(p, NAMES[i]);
    if (i === 0) {
      await p.goto(BASE + '/');
      await p.click('#joinBtn'); await p.fill('#code', code); await p.click('#jf .btn.pri');
      await p.waitForURL('**/room/*/play');
    } else await p.goto(`${BASE}/join/${code}`); // QR target redirects to the Mafia player page
    await p.waitForSelector('#jname');
    await p.fill('#jname', NAMES[i]);
    await p.click('#jbtn');
    await p.waitForSelector('#readyBtn');
    if (i < 5) await p.click('#readyBtn');
    phones.push({ p, name: NAMES[i] });
  }
  await sleep(400);
  await shot(disp, '03-tv-lobby');
  await shot(home, '04-gm-lobby');
  await phones[0].p.screenshot({ path: path.join(OUT, '05-phone-lobby.png') });

  // Reload one phone: seat must survive
  await phones[3].p.reload();
  await phones[3].p.waitForSelector('#readyBtn');

  // ── Start: GM confirms "1 not ready" ──
  await home.click('#nextBtn');
  await home.waitForSelector('#dlg[open]');
  await home.click('#dYes');
  await home.waitForFunction(() => document.querySelector('#hTitle').textContent.includes('Welcome'));
  // Every phone reveals its role (press & hold)
  const roles = {};
  for (const ph of phones) {
    const p = ph.p;
    await p.waitForSelector('#hold');
    const box = await p.locator('#hold').boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.waitForSelector('#card:not([hidden])');
    roles[ph.name] = (await p.textContent('#card h3')).trim();
    if (ph === phones[0]) await p.screenshot({ path: path.join(OUT, '06-phone-role-revealed.png') });
    if (ph === phones[0]) await p.screenshot({ path: path.join(OUT, '06-phone-role-card-full.png'), fullPage: true });
    await p.mouse.up();
    if (!(await p.isHidden('#card'))) throw new Error('card did not hide on release');
    await p.click('#gotit');
  }
  console.log('roles (test only):', roles);
  await phones[1].p.click('#t-role');
  await phones[1].p.waitForSelector('#guide .guide li');
  await phones[1].p.evaluate(() => document.querySelector('#guideHead').scrollIntoView());
  await phones[1].p.screenshot({ path: path.join(OUT, '06c-phone-role-guide.png') });
  await phones[1].p.click('#t-action');
  const byRole = (r) => phones.filter((x) => roles[x.name] === r);
  await sleep(300);
  await shot(disp, '07-tv-intro');

  const gmNext = async () => {
    await home.click('#nextBtn');
    const dlg = await home.waitForSelector('#dlg[open]', { timeout: 800 }).catch(() => null);
    if (dlg) await home.click('#dYes');
    await sleep(400);
  };
  async function act(ph, targetName) {
    const p = ph.p;
    if (await p.$('#sleep')) { await p.click('#sleep'); return; }
    await p.click(`.tgt:has-text("${targetName}")`);
    await p.click((await p.$('[data-submit]')) ? '[data-submit]' : '#submit');
    await p.click('#cYes');
    await sleep(150);
  }

  // ── Night 1 (no kill) ──
  await gmNext();
  await sleep(300);
  await shot(disp, '08-tv-night');
  const maf = byRole('Thug')[0], det = byRole('Detective')[0], nur = byRole('Nurse')[0];
  const town = phones.filter((x) => x !== maf);
  await maf.p.screenshot({ path: path.join(OUT, '09-phone-mafia-first-night.png') });
  await act(maf);
  await det.p.click(`.tgt:has-text("${maf.name}")`);
  await det.p.screenshot({ path: path.join(OUT, '10-phone-detective-night.png') });
  await det.p.click('[data-submit]'); await det.p.click('#cYes'); await sleep(150);
  await act(nur, nur.name);
  for (const ph of phones.filter((x) => roles[x.name] === 'Bystander')) await act(ph, town.find((t) => t !== ph).name);
  await sleep(300);
  await shot(home, '11-gm-night');
  const chk = await home.textContent('#check');
  if (!/6 \/ 6/.test(chk)) throw new Error('night checklist not complete: ' + chk);

  // ── Dawn: detective result private ──
  await gmNext();
  await det.p.click('#t-history');
  await det.p.waitForSelector('#history li:has-text("is with The Outfit")');
  await det.p.screenshot({ path: path.join(OUT, '12-phone-detective-history.png') });
  await det.p.click('#t-action');
  // The GM isn't playing here, so the dashboard shows what happened at night (the blind GM case is in mafia-security.js)
  await home.waitForSelector('.nightplan:has-text("What happened on night 1")');
  await shot(home, '12b-gm-night-report');
  await shot(disp, '13-tv-dawn');

  // ── Day: discussion → nomination → voting ──
  await gmNext(); // discussion
  await shot(disp, '14-tv-discussion');
  await gmNext(); // nomination
  await act(det, maf.name);
  await act(nur, maf.name);
  await sleep(200);
  await shot(disp, '15-tv-nomination');
  await gmNext(); // voting
  for (const ph of town) await act(ph, maf.name);
  await maf.p.click('#abstain'); await maf.p.click('#cYes');
  await sleep(200);
  await phones.find((x) => x !== maf).p.screenshot({ path: path.join(OUT, '16-phone-voted.png') });
  await shot(disp, '17-tv-voting');
  await gmNext(); // elimination
  await disp.waitForSelector('#reveal:not([hidden])');
  await sleep(2200);
  await shot(disp, '18-tv-reveal');
  await sleep(5200);
  await shot(disp, '19-tv-verdict');
  await gmNext(); // game over (town wins)
  await sleep(400);
  await shot(disp, '20-tv-gameover');
  await shot(home, '21-gm-gameover');
  await phones[1].p.screenshot({ path: path.join(OUT, '22-phone-gameover.png') });
  const over = await disp.textContent('#title');
  if (!/town prevails/i.test(over)) throw new Error('unexpected end: ' + over);

  // Narrow 320px phone
  const tiny = await browser.newContext({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const tp = await tiny.newPage();
  await tp.goto(`${BASE}/room/${code}/play`);
  await tp.waitForSelector('#jname');
  const sw = await tp.evaluate(() => document.documentElement.scrollWidth);
  if (sw > 320) throw new Error('horizontal scroll at 320px: ' + sw);

  if (errors.length) throw new Error('page errors:\n' + errors.join('\n'));
  console.log('Mafia e2e passed. Screenshots in', OUT);
  await browser.close();
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });
