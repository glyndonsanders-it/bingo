'use strict';
// Mafia: persistence (SQLite), HTTP routes and the /mafia Socket.IO namespace.
// Security model: every request is authorised here on the server; clients only REQUEST changes.
//   host socket    → room `h:CODE`  receives hostView (blind: no roles, no actions, no voter identities)
//   display socket → room `d:CODE`  receives displayView (public only)
//   player socket  → room `p:ID`    receives playerView for that one player only
// There is no shared "everyone" channel carrying state, so a secret can't ride along to the wrong client.

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const E = require('./engine');

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOMS_PER_IP_PER_HOUR = Number(process.env.ROOMS_PER_IP_PER_HOUR) || 40;
const now = () => Date.now();
const rid = (n = 18) => crypto.randomBytes(n).toString('base64url');
const hash = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

module.exports = function attachMafia({ app, io, db, express, QRCode, pub, dataDir, otherCodeTaken, log = console.log }) {
  // Player photos are temporary: stored only while a game runs, deleted when it ends (or the player is removed).
  const PHOTO_DIR = path.join(dataDir || path.join(__dirname, '..', '..', 'data'), 'mafia-photos');
  fs.mkdirSync(PHOTO_DIR, { recursive: true });
  const photoFile = (code, pid) => path.join(PHOTO_DIR, normCode(code), `${String(pid).replace(/[^\w-]/g, '')}.jpg`);
  const purgePhotos = (code) => fs.rmSync(path.join(PHOTO_DIR, normCode(code)), { recursive: true, force: true });
  db.exec(`
  CREATE TABLE IF NOT EXISTS mafia_games (
    code TEXT PRIMARY KEY, host_key_hash TEXT NOT NULL, display_key TEXT NOT NULL,
    pub_json TEXT NOT NULL, phase TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER
  );
  -- Server-only: role assignments, night actions, who-voted-for-whom, private results. Never sent to host or display.
  CREATE TABLE IF NOT EXISTS mafia_secrets (code TEXT PRIMARY KEY REFERENCES mafia_games(code) ON DELETE CASCADE, sec_json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS mafia_players (
    id TEXT PRIMARY KEY, code TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS mafia_players_code ON mafia_players(code);
  -- Immutable vote record: one row per voter per stage; the primary key rejects a second vote.
  CREATE TABLE IF NOT EXISTS mafia_votes (
    code TEXT NOT NULL, round INTEGER NOT NULL, stage TEXT NOT NULL, voter_id TEXT NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (code, round, stage, voter_id)
  );
  CREATE TABLE IF NOT EXISTS mafia_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS mafia_audit_code ON mafia_audit(code);
  `);
  const q = {
    game: db.prepare('SELECT * FROM mafia_games WHERE code = ?'),
    sec: db.prepare('SELECT sec_json FROM mafia_secrets WHERE code = ?'),
    insertGame: db.prepare('INSERT INTO mafia_games (code, host_key_hash, display_key, pub_json, phase, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    insertSec: db.prepare('INSERT INTO mafia_secrets (code, sec_json) VALUES (?, ?)'),
    saveGame: db.prepare('UPDATE mafia_games SET pub_json = ?, phase = ?, updated_at = ?, ended_at = ? WHERE code = ?'),
    saveSec: db.prepare('UPDATE mafia_secrets SET sec_json = ? WHERE code = ?'),
    setHostKey: db.prepare('UPDATE mafia_games SET host_key_hash = ? WHERE code = ?'),
    insertPlayer: db.prepare('INSERT INTO mafia_players (id, code, token_hash, name, created_at) VALUES (?, ?, ?, ?, ?)'),
    playerByToken: db.prepare('SELECT * FROM mafia_players WHERE token_hash = ?'),
    revoke: db.prepare('UPDATE mafia_players SET revoked = 1 WHERE id = ?'),
    setToken: db.prepare('UPDATE mafia_players SET token_hash = ?, revoked = 0 WHERE id = ? AND code = ?'),
    insertVote: db.prepare('INSERT OR IGNORE INTO mafia_votes (code, round, stage, voter_id, target, at) VALUES (?, ?, ?, ?, ?, ?)'),
    insertAudit: db.prepare('INSERT INTO mafia_audit (code, at, text) VALUES (?, ?, ?)'),
    old: db.prepare('SELECT code FROM mafia_games WHERE (ended_at IS NOT NULL AND ended_at < ?) OR updated_at < ?'),
    del: ['mafia_games', 'mafia_secrets', 'mafia_players', 'mafia_votes', 'mafia_audit'].map((t) => db.prepare(`DELETE FROM ${t} WHERE code = ?`)),
  };

  // ── In-memory cache, write-through to SQLite ──
  const games = new Map();
  function load(code) {
    code = normCode(code);
    if (games.has(code)) return games.get(code);
    const row = q.game.get(code);
    if (!row) return null;
    const G = { pub: JSON.parse(row.pub_json), sec: JSON.parse(q.sec.get(code).sec_json) };
    E.migrate(G);
    G.auditSaved = G.sec.audit.length;
    games.set(code, G);
    return G;
  }
  function save(G) {
    const ended = G.pub.phase === 'GAME_OVER' ? (G.pub.endedAt = G.pub.endedAt || now()) : null;
    if (ended && G.pub.players.some((p) => p.photo)) { purgePhotos(G.pub.code); G.pub.players.forEach((p) => { p.photo = 0; }); }
    db.exec('BEGIN');
    try {
      q.saveGame.run(JSON.stringify(G.pub), G.pub.phase, now(), ended, G.pub.code);
      q.saveSec.run(JSON.stringify(G.sec), G.pub.code);
      for (const a of G.sec.audit.slice(G.auditSaved || 0)) q.insertAudit.run(G.pub.code, a.at, a.text);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    G.auditSaved = G.sec.audit.length;
  }
  const exists = (code) => !!q.game.get(normCode(code));

  // Retention: finished games are deleted after 7 days, abandoned ones after 3 days without activity.
  function sweep() {
    for (const { code } of q.old.all(now() - 7 * 864e5, now() - 3 * 864e5)) { q.del.forEach((s) => s.run(code)); games.delete(code); }
    for (const dir of fs.readdirSync(PHOTO_DIR)) { const row = q.game.get(dir); if (!row || row.phase === 'GAME_OVER') purgePhotos(dir); }
  }
  setInterval(sweep, 3600e3).unref();
  sweep();

  // ── Pages ──
  const page = (f) => (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(pub, 'mafia', f)); };
  app.get('/room/:code/host', page('host.html'));
  app.get('/room/:code/play', page('play.html'));
  app.get('/room/:code/display', page('display.html'));
  app.get('/mafia/new', page('host.html'));

  const createLog = new Map();
  app.post('/api/mafia/rooms', express.json({ limit: '16kb' }), (req, res) => {
    const ip = req.ip || 'x';
    const recent = (createLog.get(ip) || []).filter((t) => now() - t < 3600e3);
    if (recent.length >= ROOMS_PER_IP_PER_HOUR) return res.status(429).json({ error: 'Too many rooms from this network. Try again later.' });
    const b = req.body || {};
    let code;
    if (b.code) {
      code = normCode(b.code);
      if (!code) return res.status(400).json({ error: 'Room codes use letters and numbers only (max 5).' });
      if (exists(code) || otherCodeTaken(code)) return res.status(409).json({ error: `Room code ${code} is already taken. Try another.` });
    } else {
      do { code = Array.from({ length: 5 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join(''); } while (exists(code) || otherCodeTaken(code));
    }
    const hostKey = rid(18), displayKey = rid(12);
    const G = E.createGame({ code, title: b.title, mode: b.mode, config: b.config });
    q.insertGame.run(code, hash(hostKey), displayKey, JSON.stringify(G.pub), G.pub.phase, now(), now());
    q.insertSec.run(code, JSON.stringify(G.sec));
    G.auditSaved = 0; save(G);
    games.set(code, G);
    recent.push(now()); createLog.set(ip, recent);
    log(`[mafia ${code}] room created`);
    res.json({ code, hostKey, displayKey });
  });

  // ── Player photos (temporary) ──
  app.post('/api/mafia/photo', express.raw({ type: () => true, limit: 1024 * 1024 }), (req, res) => {
    const prow = q.playerByToken.get(hash(String(req.get('x-player-token') || '')));
    if (!prow || prow.revoked) return res.status(401).json({ error: 'Join the room first.' });
    const G = load(prow.code);
    const p = G && G.pub.players.find((x) => x.id === prow.id);
    if (!p) return res.status(401).json({ error: 'Your seat is no longer in this game.' });
    if (G.pub.phase === 'GAME_OVER') return res.status(409).json({ error: 'The game is over; photos have been deleted.' });
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) return res.status(400).json({ error: 'Send a JPEG photo.' });
    try {
      fs.mkdirSync(path.dirname(photoFile(G.pub.code, p.id)), { recursive: true });
      fs.writeFileSync(photoFile(G.pub.code, p.id), buf);
    } catch (e) { return res.status(507).json({ error: 'Could not store the photo right now.' }); }
    p.photo = now();
    save(G); push(G.pub.code);
    res.json({ ok: true, v: p.photo });
  });
  // Viewable by the room only: the big screen (display key), the Game Master (host key) or a player of this room (token).
  app.get('/mafia/photo/:code/:pid.jpg', (req, res) => {
    const row = q.game.get(normCode(req.params.code));
    if (!row) return res.sendStatus(404);
    let ok = false;
    if (req.query.d) ok = safeEq(row.display_key, String(req.query.d));
    else if (req.query.k) ok = safeEq(row.host_key_hash, hash(String(req.query.k)));
    else if (req.query.t) { const pr = q.playerByToken.get(hash(String(req.query.t))); ok = !!pr && !pr.revoked && pr.code === row.code; }
    if (!ok) return res.sendStatus(403);
    const f = photoFile(row.code, req.params.pid);
    if (row.phase === 'GAME_OVER' || !fs.existsSync(f)) return res.sendStatus(404);
    res.set('Cache-Control', 'private, no-cache');
    res.type('image/jpeg').sendFile(f);
  });

  // Public role catalog for the setup screen (no game data).
  const C = require('./catalog');
  // Live deck check for the setup screen: the same validation the server applies when the game starts.
  app.post('/api/mafia/deck', express.json({ limit: '4kb' }), (req, res) => {
    const n = Math.max(0, Math.min(40, Math.floor(Number(req.body && req.body.players) || 0)));
    const cfg = E.validateConfig((req.body && req.body.config) || {});
    const d = E.buildDeck(cfg, n);
    res.json({ players: n, counts: d.hidden ? {} : d.counts, hidden: d.hidden, errors: d.errors, warnings: d.warnings });
  });
  app.get('/api/mafia/catalog', (req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({
      roles: Object.values(C.ROLES).map((r) => ({ id: r.id, name: r.name, faction: r.faction, category: r.category, summary: r.summary, art: r.art, multi: C.MULTI.has(r.id) })),
      modeRoles: C.MODE_ROLES,
      presets: Object.fromEntries(Object.entries(C.PRESETS).map(([k, v]) => [k, { label: v.label, blurb: v.blurb || '', min: v.min, max: v.max }])),
      gangNames: C.GANG_NAMES,
    });
  });

  app.get('/api/mafia/rooms/:code', (req, res) => {
    const G = load(req.params.code);
    if (!G) return res.status(404).json({ error: 'No room with that code.' });
    res.json({ code: G.pub.code, title: G.pub.title, phase: G.pub.phase });
  });

  // ── Real-time ──
  const nsp = io.of('/mafia');
  const online = new Map(); // playerId -> socket count
  const connected = (id) => online.has(id);
  const flushTimers = new Map();
  // Push fresh views to every audience of a room. Each player gets only their own view.
  function push(code, fx) {
    const G = load(code);
    if (!G) return;
    if (fx) {
      // fx carries public facts only (phase changes, public deaths with their public reveal, public tally)
      nsp.to(`h:${code}`).to(`d:${code}`).to(`r:${code}`).emit('fx', fx);
    }
    scheduleBots(code);
    if (flushTimers.has(code)) return;
    flushTimers.set(code, setTimeout(() => {
      flushTimers.delete(code);
      nsp.to(`h:${code}`).emit('state', E.hostView(G, connected));
      nsp.to(`d:${code}`).emit('state', E.displayView(G, connected));
      for (const p of G.pub.players) nsp.to(`p:${p.id}`).emit('state', E.playerView(G, p.id, connected));
    }, fx ? 0 : 60));
  }

  // ── Practice bots: server-side seats for solo demos. One bot acts every 1.2–2.7 s. ──
  const BOT_NAMES = ['Bot Vince', 'Bot Lola', 'Bot Marco', 'Bot Rita', 'Bot Sal', 'Bot Gina', 'Bot Tony', 'Bot Iris', 'Bot Nico', 'Bot Vera', 'Bot Leo', 'Bot Mae', 'Bot Otto', 'Bot Pia', 'Bot Ray'];
  const botTimers = new Map();
  const rand = (a) => a[crypto.randomInt(a.length)];
  function addBots(G, n) {
    if (G.pub.phase !== 'LOBBY') return { error: 'Bots can only join in the lobby.' };
    const have = G.pub.players.filter((p) => p.bot).length;
    n = Math.min(15 - have, Math.max(1, Math.floor(Number(n)) || 5));
    if (n <= 0) return { error: 'That is the most practice bots a room can have (15).' };
    let added = 0;
    for (const name of BOT_NAMES) {
      if (added >= n) break;
      if (G.pub.players.some((p) => p.name === name)) continue;
      const r = E.addPlayer(G, { id: rid(8), name, bot: true });
      if (r.error) return added ? { ok: true } : r;
      added++;
    }
    return { ok: true };
  }
  function scheduleBots(code) {
    const G = load(code);
    if (!G || botTimers.has(code) || G.pub.paused || G.pub.phase === 'GAME_OVER' || !G.pub.players.some((p) => p.bot)) return;
    botTimers.set(code, setTimeout(() => { botTimers.delete(code); botStep(code); }, 1200 + crypto.randomInt(1500)));
  }
  function botAct(G, b) {
    const ph = G.pub.phase;
    if (ph === 'LOBBY') return b.ready ? null : E.setReady(G, b.id, true);
    if (ph === 'INTRO') return b.seenRole ? null : E.seenRole(G, b.id);
    if (!b.alive) return null;
    const me = E.playerView(G, b.id).me;
    if (ph === 'NIGHT' && me.night) {
      const { kill: k, ability: a } = me.night;
      if (k && k.allowed && !k.decided && k.targets.length) {
        // Bots follow the first mate who picked (so the family agrees), or pick at random.
        const mate = (k.teamPicks.find((x) => x.pick) || {}).pick;
        const want = k.pick ? null : mate || rand(k.targets);
        if (want && k.targets.includes(want)) return E.nightAction(G, b.id, want, 'kill');
      }
      if (a && !a.done) {
        const m = a.modes.find((x) => x.targets.length && !(x.usesLeft === 1 && crypto.randomInt(3))) || a.modes[0];
        if (!m.targets.length) return E.nightAction(G, b.id, a.canSkip ? 'skip' : null);
        if (m.optional && crypto.randomInt(4)) return E.nightAction(G, b.id, 'skip');
        const t = rand(m.targets);
        return E.nightAction(G, b.id, t, 'ability', { mode: m.mode, target2: m.pick2 ? rand(m.second[t]) : null });
      }
      if (me.night.sleep && !me.night.done) return E.nightAction(G, b.id, null);
      return null;
    }
    if (ph === 'NOMINATION' && !me.nomination.mine) {
      const others = G.pub.players.filter((p) => p.alive && p.id !== b.id);
      const named = Object.keys(G.pub.nominations).filter((id) => others.some((o) => o.id === id));
      const t = named.length && crypto.randomInt(3) ? rand(named) : rand(others).id; // bots pile on, so practice games reach a vote
      const r = E.nominate(G, b.id, t);
      if (r.ok) q.insertVote.run(G.pub.code, G.pub.round, 'nomination', b.id, t, now());
      return r;
    }
    if (ph === 'VOTING' && !me.vote.mine && !me.silenced) {
      const choices = G.pub.ballot.filter((id) => id !== b.id);
      const t = choices.length ? rand(choices) : 'abstain';
      const r = E.vote(G, b.id, t);
      if (r.ok) q.insertVote.run(G.pub.code, G.pub.round, G.pub.inRevote ? 'revote' : 'vote', b.id, t, now());
      return r;
    }
    return null;
  }
  function botStep(code) {
    const G = load(code);
    if (!G || G.pub.paused) return;
    let acted = false;
    for (const b of G.pub.players.filter((p) => p.bot)) {
      const r = botAct(G, b);
      if (r && r.ok && !r.duplicate) {
        acted = true;
        if (G.pub.phase !== 'LOBBY' && G.pub.phase !== 'INTRO') break; // in the lobby/intro every bot acts at once
      }
    }
    if (acted) { save(G); push(code); }
  }

  nsp.on('connection', (socket) => {
    const ack = (cb, v) => typeof cb === 'function' && cb(v);
    const fail = (cb, error, extra) => ack(cb, { ok: false, error, ...extra });
    const result = (cb, G, r, logMsg) => {
      if (!r || r.error || r.needsConfirm) return ack(cb, { ok: false, ...r });
      save(G);
      if (logMsg) log(`[mafia ${G.pub.code}] ${logMsg}`);
      push(G.pub.code, r.fx);
      ack(cb, { ok: true });
    };

    // ── Host (blind Game Master) ──
    socket.on('host:auth', ({ code, key } = {}, cb) => {
      const row = q.game.get(normCode(code));
      if (!row || !safeEq(row.host_key_hash, hash(key))) return fail(cb, 'This host link is not valid for that room.');
      const G = load(row.code);
      socket.data = { role: 'host', code: row.code };
      socket.join(`h:${row.code}`);
      ack(cb, { ok: true, displayKey: row.display_key, state: E.hostView(G, connected) });
    });
    const host = (cb) => {
      if (socket.data.role !== 'host') return fail(cb, 'Only the host can do that.'), null;
      return load(socket.data.code);
    };
    const hostOp = (name, fn) => socket.on(name, (arg = {}, cb) => {
      const G = host(cb);
      if (G) result(cb, G, fn(G, arg || {}), null);
    });
    hostOp('host:config', (G, a) => E.configure(G, a));
    hostOp('host:advance', (G, a) => E.advance(G, { seq: a.seq, force: !!a.force }));
    hostOp('host:pause', (G) => E.pause(G));
    hostOp('host:resume', (G) => E.resume(G));
    hostOp('host:extend', (G, a) => E.extend(G, a.sec));
    hostOp('host:narrate', (G, a) => E.narrate(G, a));
    hostOp('host:replay', (G) => E.replay(G));
    hostOp('host:addBots', (G, a) => addBots(G, a.n));
    hostOp('host:end', (G, a) => (a.confirm ? E.endGame(G) : { error: 'Confirm to end the game.' }));
    hostOp('host:left', (G, a) => (a.confirm ? E.playerLeft(G, a.playerId) : { error: 'Confirm first.' }));
    socket.on('host:kick', ({ playerId } = {}, cb) => {
      const G = host(cb);
      if (!G) return;
      const r = E.removeFromLobby(G, playerId);
      if (r.ok) { q.revoke.run(playerId); fs.rmSync(photoFile(G.pub.code, playerId), { force: true }); nsp.to(`p:${playerId}`).emit('kicked'); nsp.in(`p:${playerId}`).disconnectSockets(true); }
      result(cb, G, r);
    });
    // Rejoin: a player lost their seat on this device (new phone, other browser, cleared data). The GM issues a fresh
    // link for that seat; the old one stops working, so only the person holding the new QR code can take the seat.
    socket.on('host:rejoin', async ({ playerId, origin } = {}, cb) => {
      const G = host(cb);
      if (!G) return;
      const p = G.pub.players.find((x) => x.id === playerId);
      if (!p || p.bot) return fail(cb, 'No such player.');
      if (G.pub.phase === 'GAME_OVER') return fail(cb, 'The game is over.');
      const token = rid(18);
      if (!q.setToken.run(hash(token), p.id, G.pub.code).changes) return fail(cb, 'No such player.');
      for (const s of await nsp.in(`p:${p.id}`).fetchSockets()) s.data.tokenHash = null; // an old open page loses the seat
      nsp.to(`p:${p.id}`).emit('moved');
      G.sec.audit.push({ at: now(), text: `Game Master issued a rejoin link for ${p.name}` });
      save(G);
      const base = /^https?:\/\/[\w.-]+(:\d+)?$/.test(String(origin || '')) ? origin : '';
      const url = `${base}/room/${G.pub.code}/play#t=${token}`;
      const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#14163a', light: '#ffffff' } });
      ack(cb, { ok: true, url, svg, name: p.name });
    });
    // Organizer hand-off: a new GM link is issued and the old one stops working at once.
    socket.on('host:handoff', (_, cb) => {
      const G = host(cb);
      if (!G) return;
      const key = rid(18);
      q.setHostKey.run(hash(key), G.pub.code);
      G.sec.audit.push({ at: now(), text: 'Control handed off: a new Game Master link was issued' });
      save(G);
      ack(cb, { ok: true, hostKey: key });
      setTimeout(() => nsp.in(`h:${G.pub.code}`).except(socket.id).disconnectSockets(true), 50);
      setTimeout(() => socket.disconnect(true), 400);
    });

    // ── Public display ──
    socket.on('display:auth', ({ code, key } = {}, cb) => {
      const row = q.game.get(normCode(code));
      if (!row || !safeEq(row.display_key, key)) return fail(cb, 'This big-screen link is not valid.');
      socket.data = { role: 'display', code: row.code };
      socket.join(`d:${row.code}`);
      ack(cb, { ok: true, state: E.displayView(load(row.code), connected) });
    });

    // ── Players ──
    function attach(G, prow) {
      socket.data = { role: 'player', code: G.pub.code, playerId: prow.id, tokenHash: prow.token_hash };
      socket.join(`p:${prow.id}`); socket.join(`r:${G.pub.code}`);
      online.set(prow.id, (online.get(prow.id) || 0) + 1);
      push(G.pub.code);
    }
    socket.on('player:join', ({ code, name } = {}, cb) => {
      const G = load(code);
      if (!G) return fail(cb, 'No room with that code. Check it and try again.');
      const id = rid(8), token = rid(18);
      const r = E.addPlayer(G, { id, name });
      if (r.error) return fail(cb, r.error);
      q.insertPlayer.run(id, G.pub.code, hash(token), G.pub.players.find((p) => p.id === id).name, now());
      save(G);
      attach(G, { id, token_hash: hash(token) });
      ack(cb, { ok: true, token, state: E.playerView(G, id, connected) });
    });
    socket.on('player:resume', ({ code, token } = {}, cb) => {
      const prow = q.playerByToken.get(hash(token));
      if (!prow || prow.code !== normCode(code)) return fail(cb, 'unknown');
      if (prow.revoked) return fail(cb, 'revoked');
      const G = load(prow.code);
      if (!G || !G.pub.players.some((p) => p.id === prow.id)) return fail(cb, 'unknown');
      attach(G, prow);
      ack(cb, { ok: true, state: E.playerView(G, prow.id, connected) });
    });
    // Every player action re-checks the session (so a revoked token stops working even on an open socket).
    const player = (cb) => {
      if (socket.data.role !== 'player') return fail(cb, 'Join the room first.'), null;
      const prow = q.playerByToken.get(socket.data.tokenHash);
      if (!prow || prow.revoked) return fail(cb, 'Your session has ended. Rejoin the room.'), null;
      return { G: load(socket.data.code), id: prow.id };
    };
    const playerOp = (name, fn) => socket.on(name, (arg = {}, cb) => {
      const c = player(cb);
      if (c) result(cb, c.G, fn(c.G, c.id, arg || {}));
    });
    playerOp('player:ready', (G, id, a) => E.setReady(G, id, a.ready));
    playerOp('player:seen', (G, id) => E.seenRole(G, id));
    playerOp('player:night', (G, id, a) => E.nightAction(G, id, a.target === undefined ? null : a.target, a.part === 'kill' ? 'kill' : 'ability', { mode: a.mode === 'alt' ? 'alt' : 'main', target2: typeof a.target2 === 'string' ? a.target2 : null }));
    playerOp('player:nominate', (G, id, a) => {
      const r = E.nominate(G, id, a.target);
      if (r.ok && !r.duplicate) q.insertVote.run(G.pub.code, G.pub.round, 'nomination', id, a.target, now());
      return r;
    });
    playerOp('player:vote', (G, id, a) => {
      const stage = G.pub.inRevote ? 'revote' : 'vote';
      const r = E.vote(G, id, a.target);
      if (r.ok && !r.duplicate && !q.insertVote.run(G.pub.code, G.pub.round, stage, id, String(a.target), now()).changes) return { error: 'Your vote is already recorded.' };
      return r;
    });

    socket.on('disconnect', () => {
      const { role, playerId, code } = socket.data || {};
      if (role !== 'player') return;
      const n = (online.get(playerId) || 1) - 1;
      if (n > 0) online.set(playerId, n); else online.delete(playerId);
      push(code);
    });
  });

  return {
    exists,
    lookup: (code) => (exists(code) ? { game: 'mafia', url: `/room/${normCode(code)}/play` } : null),
    qrUrl: (code) => (exists(code) ? `/room/${normCode(code)}/play` : null),
    _games: games,
  };
};
