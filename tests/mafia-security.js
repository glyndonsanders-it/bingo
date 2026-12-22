'use strict';
// Server-side authorization tests for Mafia over real sockets.
//   BASE=http://localhost:3000 node tests/mafia-security.js
const { io } = require('socket.io-client');
const assert = require('node:assert/strict');
const BASE = process.env.BASE || 'http://localhost:3000';
const ROLE_WORDS = new RegExp(`"(${Object.keys(require("../games/mafia/catalog").ROLES).join("|")})"`);

const conn = () => new Promise((res) => { const s = io(BASE + '/mafia', { transports: ['websocket'], forceNew: true }); s.on('connect', () => res(s)); });
const emit = (s, ev, data = {}) => new Promise((res) => s.emit(ev, data, res));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (name) => { passed++; console.log('  ✓ ' + name); };

(async () => {
  const mk = async (body) => (await fetch(BASE + '/api/mafia/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const room = await mk({ title: 'Security', mode: 'host_player', config: { preset: 'custom', custom: { thug: 2, detective: 1, nurse: 1 } } });
  const otherRoom = await mk({ title: 'Other room' });
  const jx0 = await emit(await conn(), 'player:join', { code: otherRoom.code, name: 'Outsider' });

  // Host + display + 8 players
  const host = await conn();
  assert.equal((await emit(host, 'host:auth', { code: room.code, key: 'wrong' })).ok, false); ok('wrong host key is rejected');
  const ha = await emit(host, 'host:auth', { code: room.code, key: room.hostKey });
  assert.ok(ha.ok);
  const disp = await conn();
  assert.equal((await emit(disp, 'display:auth', { code: room.code, key: 'nope' })).ok, false); ok('wrong display key is rejected');
  assert.ok((await emit(disp, 'display:auth', { code: room.code, key: room.displayKey })).ok);

  const hostSeen = [], dispSeen = [];
  host.on('state', (s) => hostSeen.push(JSON.stringify(s)));
  host.on('fx', (s) => hostSeen.push(JSON.stringify(s)));
  disp.on('state', (s) => dispSeen.push(JSON.stringify(s)));
  disp.on('fx', (s) => dispSeen.push(JSON.stringify(s)));

  const players = [];
  for (let i = 0; i < 8; i++) {
    const s = await conn();
    const r = await emit(s, 'player:join', { code: room.code, name: 'P' + i });
    assert.ok(r.ok, r.error);
    const p = { s, token: r.token, id: r.state.me.id, name: 'P' + i, states: [] };
    s.on('state', (st) => { p.last = st; p.states.push(JSON.stringify(st)); });
    players.push(p);
  }
  // Players cannot drive the game
  for (const ev of ['host:advance', 'host:end', 'host:config', 'host:kick', 'host:handoff']) {
    const r = await emit(players[0].s, ev, { seq: 1, confirm: true });
    assert.equal(r.ok, false, ev);
  }
  ok('a player socket cannot advance, end, configure, kick or hand off');

  const adv = async (force = true) => { const st = JSON.parse(hostSeen.at(-1) || JSON.stringify(ha.state)); const r = await emit(host, 'host:advance', { seq: st.seq, force }); await sleep(120); return r; };
  // Duplicate transition (double-click) is ignored
  const seq = ha.state.seq;
  const [a1, a2] = await Promise.all([emit(host, 'host:advance', { seq, force: true }), emit(host, 'host:advance', { seq, force: true })]);
  assert.equal([a1, a2].filter((r) => r.ok).length, 1);
  ok('a double-clicked Next advances exactly once (idempotent)');
  await sleep(150);

  // Each player sees only their own role
  const roleOf = {};
  for (const p of players) {
    assert.ok(p.last && p.last.me && p.last.me.role, 'player has role');
    roleOf[p.id] = p.last.me.role.id;
    const others = p.last.players.filter((x) => x.id !== p.id);
    assert.ok(others.every((o) => o.revealed === null), 'no one else revealed');
  }
  const mafia = players.filter((p) => roleOf[p.id] === 'thug');
  const det = players.find((p) => roleOf[p.id] === 'detective');
  const nurse = players.find((p) => roleOf[p.id] === 'nurse');
  for (const p of players) {
    const team = p.last.me.team;
    if (roleOf[p.id] === 'thug') assert.deepEqual(team.map((t) => t.id), mafia.filter((m) => m !== p).map((m) => m.id));
    else assert.equal(team, null);
  }
  ok('player A receives only their own role; only Mafia see Mafia teammates');

  // Host + display never received role assignments
  const noSecrets = (arr, who) => arr.forEach((j) => {
    const o = JSON.parse(j);
    for (const k of ['roles', 'acted', 'nightPlan', 'nightReports']) { assert.ok(o[k] == null, `${who} got ${k}`); delete o[k]; }
    delete o.deck; delete o.guide; delete o.gangNames; delete o.catalog; delete o.presets; delete o.config; delete o.deckPreview;
    if (o.log) o.log = o.log.filter((l) => !l.text.startsWith('Roles are dealt'));
    const s = JSON.stringify(o);
    assert.ok(!ROLE_WORDS.test(s), `${who} payload leaked a role: ${s.slice(0, 300)}`);
    assert.ok(!/"(roles|picks|votes|private|team)"/.test(s), `${who} payload has a secret field`);
  });
  noSecrets(hostSeen, 'host'); noSecrets(dispSeen, 'display');
  ok('blind GM and public display never receive role assignments (host is also a player here)');

  // Revoked / unknown sessions
  assert.equal((await emit(await conn(), 'player:resume', { code: room.code, token: 'forged-token' })).ok, false);
  ok('a forged session token cannot resume a seat');
  const fresh = await conn();
  assert.equal((await emit(fresh, 'player:night', { target: players[1].id })).ok, false);
  ok('an unauthenticated socket cannot submit actions');

  // INTRO → NIGHT 1
  await adv();
  // Detective investigates a Mafioso; Nurse protects; others note
  assert.ok((await emit(det.s, 'player:night', { target: mafia[0].id })).ok);
  assert.equal((await emit(det.s, 'player:night', { target: nurse.id })).ok, false, 'locked');
  ok('a submitted night action cannot be changed');
  const dup = await emit(det.s, 'player:night', { target: mafia[0].id });
  assert.ok(dup.ok && true);
  ok('a duplicate identical action is handled idempotently');
  // first night: mafia cannot kill
  assert.equal((await emit(mafia[0].s, 'player:night', { target: det.id, part: 'kill' })).ok, false);
  ok('first night: the Mafia cannot target anyone');
  // Bystanders cannot use other roles' powers (target validation)
  const by = players.find((p) => roleOf[p.id] === 'bystander');
  assert.equal((await emit(by.s, 'player:night', { target: by.id })).ok, false);
  ok('ineligible targets are rejected server-side');
  await sleep(100);
  // Host checklist counts only
  const hs = JSON.parse(hostSeen.at(-1));
  assert.equal(typeof hs.check.done, 'number');
  ok('GM checklist shows counts only');

  // Night → dawn: detective's result private
  await adv();
  await sleep(150);
  assert.ok(det.last.me.history.some((h) => /is with Mafia/.test(h.text)));
  for (const p of players.filter((x) => x !== det)) assert.ok(!p.states.some((j) => j.includes('is with Mafia')), 'leak to ' + p.name);
  assert.ok(!hostSeen.some((j) => j.includes('is with Mafia')) && !dispSeen.some((j) => j.includes('is with Mafia')));
  ok('investigation result reaches only the Detective');

  // Dawn → discussion → nomination
  await adv(); await adv();
  const nominator = players.find((p) => p !== mafia[0]);
  const other = players.find((p) => p !== mafia[0] && p !== nominator);
  assert.ok((await emit(nominator.s, 'player:nominate', { target: mafia[0].id })).ok);
  assert.equal((await emit(nominator.s, 'player:nominate', { target: other.id })).ok, false);
  await adv(); // voting
  const voters = players.filter((p) => p !== mafia[0]);
  // Simultaneous votes
  const rs = await Promise.all(voters.map((p) => emit(p.s, 'player:vote', { target: mafia[0].id })));
  assert.ok(rs.every((r) => r.ok));
  ok('simultaneous votes are all recorded without corruption');
  assert.equal((await emit(voters[0].s, 'player:vote', { target: 'abstain' })).ok, false);
  ok('a locked vote cannot be changed');
  await sleep(100);
  assert.equal(JSON.parse(hostSeen.at(-1)).votesIn, voters.length);
  await adv(); // elimination
  await sleep(150);
  const dead = mafia[0];
  assert.equal(dead.last.me.alive, false);
  assert.equal((await emit(dead.s, 'player:nominate', { target: players[1].id })).ok, false);
  ok('eliminated players cannot act');
  // Who-voted-for-whom never sent to anyone
  for (const arr of [hostSeen, dispSeen, ...players.map((p) => p.states)]) for (const j of arr) assert.ok(!/"votes"\s*:\s*\{/.test(j));
  ok('no client ever receives voter identities');

  // Rejoin: only the GM can issue it; the new link takes the seat (same role) and the old one stops working
  const lost = players.find((p) => p.last.me.alive && p !== det);
  assert.equal((await emit(players[0].s, 'host:rejoin', { playerId: lost.id })).ok, false);
  const rj = await emit(host, 'host:rejoin', { playerId: lost.id, origin: BASE });
  assert.ok(rj.ok && rj.url.includes('#t=') && rj.svg.startsWith('<svg'), rj.error);
  const newTok = rj.url.split('#t=')[1];
  await sleep(100);
  assert.equal((await emit(lost.s, 'player:nominate', { target: players[1].id })).ok, false);
  assert.equal((await emit(await conn(), 'player:resume', { code: room.code, token: lost.token })).ok, false);
  const back = await emit(await conn(), 'player:resume', { code: room.code, token: newTok });
  assert.ok(back.ok && back.state.me.id === lost.id && back.state.me.role.id === roleOf[lost.id]);
  ok('GM rejoin code restores the same seat and role; the old session stops working; players cannot issue one');

  // Photos: stored per player, visible only to this room, deleted when the game ends
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]);
  const up = (tok, body = jpg) => fetch(BASE + '/api/mafia/photo', { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-player-token': tok }, body });
  assert.equal((await up('forged')).status, 401);
  const ph = players.filter((p) => p !== lost); // the rejoined seat's old token is dead by design
  assert.equal((await up(ph[0].token, Buffer.from('not a jpeg, just some text that is long enough to pass the size check'.repeat(3)))).status, 400);
  assert.equal((await up(ph[0].token)).status, 200);
  const purl = `${BASE}/mafia/photo/${room.code}/${ph[0].id}.jpg`;
  assert.equal((await fetch(purl)).status, 403);
  assert.equal((await fetch(purl + '?d=wrong')).status, 403);
  assert.equal((await fetch(purl + '?t=' + jx0.token)).status, 403, 'a player of another room');
  assert.equal((await fetch(purl + '?d=' + room.displayKey)).status, 200);
  assert.equal((await fetch(purl + '?k=' + room.hostKey)).status, 200);
  assert.equal((await fetch(purl + '?t=' + ph[1].token)).status, 200);
  await sleep(100);
  assert.ok(ph[2].last.players.find((x) => x.id === ph[0].id).photo > 0);
  assert.ok((await emit(host, 'host:end', { confirm: true })).ok);
  await sleep(150);
  assert.equal((await fetch(purl + '?d=' + room.displayKey)).status, 404);
  assert.equal((await up(ph[0].token)).status, 409);
  if (process.env.DATA_DIR) assert.ok(!require('fs').existsSync(require('path').join(process.env.DATA_DIR, 'mafia-photos', room.code)), 'photo folder deleted');
  ok('player photos: room-only access, JPEG only, deleted when the game ends');

  // Kick only in lobby; organizer hand-off revokes old link
  const room2 = await mk({ title: 'Org', mode: 'organizer_only' });
  const org = await conn();
  await emit(org, 'host:auth', { code: room2.code, key: room2.hostKey });
  const pX = await conn();
  const jx = await emit(pX, 'player:join', { code: room2.code, name: 'Kicked' });
  assert.ok((await emit(org, 'host:kick', { playerId: jx.state.me.id })).ok);
  await sleep(100);
  const again = await conn();
  assert.equal((await emit(again, 'player:resume', { code: room2.code, token: jx.token })).ok, false);
  ok('a revoked (kicked) session cannot come back');
  const h2 = await emit(org, 'host:handoff', {});
  assert.ok(h2.ok && h2.hostKey);
  await sleep(500);
  assert.equal((await emit(await conn(), 'host:auth', { code: room2.code, key: room2.hostKey })).ok, false);
  assert.ok((await emit(await conn(), 'host:auth', { code: room2.code, key: h2.hostKey })).ok);
  const st2 = (await emit(await conn(), 'host:auth', { code: room2.code, key: h2.hostKey })).state;
  assert.equal(st2.players.length, 0);
  ok('organizer hand-off: old link stops working, organizer has no player seat or role');

  console.log(`\n${passed} security checks passed`);
  process.exit(0);
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
