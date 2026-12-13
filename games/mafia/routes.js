'use strict';
// Mafia: persistence (SQLite), HTTP routes and the /mafia Socket.IO namespace.
// Security model: every request is authorised here on the server; clients only REQUEST changes.
//   host socket    → room `h:CODE`  receives hostView (blind: no roles, no actions, no voter identities)
//   display socket → room `d:CODE`  receives displayView (public only)
//   player socket  → room `p:ID`    receives playerView for that one player only
// There is no shared "everyone" channel carrying state, so a secret can't ride along to the wrong client.

const path = require('path');
const crypto = require('crypto');
const E = require('./engine');

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOMS_PER_IP_PER_HOUR = Number(process.env.ROOMS_PER_IP_PER_HOUR) || 40;
const now = () => Date.now();
const rid = (n = 18) => crypto.randomBytes(n).toString('base64url');
const hash = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

module.exports = function attachMafia({ app, io, db, express, QRCode, pub, otherCodeTaken, log = console.log }) {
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
    G.auditSaved = G.sec.audit.length;
    games.set(code, G);
    return G;
  }
  function save(G) {
    const ended = G.pub.phase === 'GAME_OVER' ? (G.pub.endedAt = G.pub.endedAt || now()) : null;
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
    if (flushTimers.has(code)) return;
    flushTimers.set(code, setTimeout(() => {
      flushTimers.delete(code);
      nsp.to(`h:${code}`).emit('state', E.hostView(G, connected));
      nsp.to(`d:${code}`).emit('state', E.displayView(G, connected));
      for (const p of G.pub.players) nsp.to(`p:${p.id}`).emit('state', E.playerView(G, p.id, connected));
    }, fx ? 0 : 60));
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
    hostOp('host:end', (G, a) => (a.confirm ? E.endGame(G) : { error: 'Confirm to end the game.' }));
    hostOp('host:left', (G, a) => (a.confirm ? E.playerLeft(G, a.playerId) : { error: 'Confirm first.' }));
    socket.on('host:kick', ({ playerId } = {}, cb) => {
      const G = host(cb);
      if (!G) return;
      const r = E.removeFromLobby(G, playerId);
      if (r.ok) { q.revoke.run(playerId); nsp.to(`p:${playerId}`).emit('kicked'); nsp.in(`p:${playerId}`).disconnectSockets(true); }
      result(cb, G, r);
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
    playerOp('player:night', (G, id, a) => E.nightAction(G, id, a.target));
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
