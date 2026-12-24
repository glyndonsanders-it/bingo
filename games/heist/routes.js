'use strict';
// Word Heist: persistence (SQLite), pages and the /heist Socket.IO namespace.
// The key (which box belongs to whom) is sent only to each crew's Planner while a game runs.
// The host screen is meant for the TV, so it gets the public view only, like every guesser.

const path = require('path');
const crypto = require('crypto');
const E = require('./engine');

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOMS_PER_IP_PER_HOUR = Number(process.env.ROOMS_PER_IP_PER_HOUR) || 40;
const now = () => Date.now();
const rid = (n = 18) => crypto.randomBytes(n).toString('base64url');
const hash = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex');
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

module.exports = function attachHeist({ app, io, db, express, pub, otherCodeTaken, log = console.log }) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS heist_games (code TEXT PRIMARY KEY, host_key_hash TEXT NOT NULL, state_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS heist_players (id TEXT PRIMARY KEY, code TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS heist_players_code ON heist_players(code);
  `);
  const q = {
    game: db.prepare('SELECT * FROM heist_games WHERE code = ?'),
    insert: db.prepare('INSERT INTO heist_games (code, host_key_hash, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'),
    save: db.prepare('UPDATE heist_games SET state_json = ?, updated_at = ? WHERE code = ?'),
    insertPlayer: db.prepare('INSERT INTO heist_players (id, code, token_hash, created_at) VALUES (?, ?, ?, ?)'),
    playerByToken: db.prepare('SELECT * FROM heist_players WHERE token_hash = ?'),
    delPlayer: db.prepare('DELETE FROM heist_players WHERE id = ?'),
    old: db.prepare('SELECT code FROM heist_games WHERE updated_at < ?'),
    del: ['heist_games', 'heist_players'].map((t) => db.prepare(`DELETE FROM ${t} WHERE code = ?`)),
  };

  const games = new Map();
  function load(code) {
    code = normCode(code);
    if (games.has(code)) return games.get(code);
    const row = q.game.get(code);
    if (!row) return null;
    const G = JSON.parse(row.state_json);
    games.set(code, G);
    return G;
  }
  const save = (G) => q.save.run(JSON.stringify(G), now(), G.code);
  const exists = (code) => !!q.game.get(normCode(code));

  // Rooms are deleted after 3 days without activity.
  function sweep() { for (const { code } of q.old.all(now() - 3 * 864e5)) { q.del.forEach((s) => s.run(code)); games.delete(code); } }
  setInterval(sweep, 3600e3).unref();
  sweep();

  const page = (f) => (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(pub, 'heist', f)); };
  app.get(['/heist/new', '/heist/:code/host'], page('host.html'));
  app.get('/heist/:code/play', page('play.html'));

  const createLog = new Map();
  app.post('/api/heist/rooms', express.json({ limit: '16kb' }), (req, res) => {
    const ip = req.ip || 'x';
    const recent = (createLog.get(ip) || []).filter((t) => now() - t < 3600e3);
    if (recent.length >= ROOMS_PER_IP_PER_HOUR) return res.status(429).json({ error: 'Too many rooms from this network. Try again later.' });
    const b = req.body || {};
    let code;
    do { code = Array.from({ length: 5 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join(''); } while (exists(code) || otherCodeTaken(code));
    const hostKey = rid(18);
    const G = E.createGame({ code, title: b.title, settings: b.settings });
    q.insert.run(code, hash(hostKey), JSON.stringify(G), now(), now());
    games.set(code, G);
    recent.push(now()); createLog.set(ip, recent);
    log(`[heist ${code}] room created`);
    res.json({ code, hostKey });
  });

  // ── Real-time ──
  const nsp = io.of('/heist');
  const online = new Map(); // playerId -> socket count
  const timers = new Map();
  function schedule(G) {
    clearTimeout(timers.get(G.code));
    if (G.phase !== 'PLAY' || !G.endsAt) return timers.delete(G.code);
    timers.set(G.code, setTimeout(() => { if (E.tick(G)) { save(G); push(G.code); } }, Math.max(0, G.endsAt - now()) + 50));
  }
  function push(code, fx) {
    const G = load(code);
    if (!G) return;
    const on = (id) => online.has(id);
    const hv = E.hostView(G);
    hv.players.forEach((p) => { p.online = on(p.id); });
    nsp.to(`h:${G.code}`).emit('state', hv);
    for (const p of G.players) nsp.to(`p:${p.id}`).emit('state', E.playerView(G, p.id));
    if (fx) nsp.to(`h:${G.code}`).emit('fx', fx);
    schedule(G);
  }
  // Resume timers after a restart.
  for (const row of db.prepare("SELECT code FROM heist_games WHERE state_json LIKE '%\"phase\":\"PLAY\"%'").all()) { const G = load(row.code); if (G) schedule(G); }

  const ack = (cb, x) => typeof cb === 'function' && cb(x);
  const fail = (cb, error) => ack(cb, { ok: false, error });
  function result(cb, G, r, fx) {
    if (r && r.error) return fail(cb, r.error);
    save(G); push(G.code, fx);
    ack(cb, { ok: true, ...r });
  }

  nsp.on('connection', (socket) => {
    socket.on('host:auth', ({ code, key } = {}, cb) => {
      const row = q.game.get(normCode(code));
      if (!row || row.host_key_hash !== hash(key)) return fail(cb, 'This host link isn’t valid.');
      socket.data = { role: 'host', code: row.code };
      socket.join(`h:${row.code}`);
      const G = load(row.code);
      const hv = E.hostView(G);
      hv.players.forEach((p) => { p.online = online.has(p.id); });
      ack(cb, { ok: true, state: hv });
    });
    const hostOp = (name, fn) => socket.on(name, (a = {}, cb) => {
      if (socket.data.role !== 'host') return fail(cb, 'Not the host.');
      const G = load(socket.data.code);
      const r = fn(G, a || {});
      result(cb, G, r, r && r.fx);
    });
    hostOp('host:settings', (G, a) => E.setSettings(G, a));
    hostOp('host:shuffle', (G) => E.shuffleCrews(G));
    hostOp('host:team', (G, a) => E.setTeam(G, a.id, a.team));
    hostOp('host:planner', (G, a) => E.setPlanner(G, a.id, a.on !== false, { force: true }));
    hostOp('host:start', (G) => E.startGame(G));
    hostOp('host:endturn', (G) => E.endTurn(G, now(), 'host passed the turn'));
    hostOp('host:abandon', (G) => E.abandon(G));
    hostOp('host:lobby', (G) => E.toLobby(G));
    hostOp('host:kick', (G, a) => { const r = E.removePlayer(G, a.id); if (r.ok) { q.delPlayer.run(a.id); nsp.to(`p:${a.id}`).emit('kicked'); } return r; });

    function attach(G, id) {
      socket.data = { role: 'player', code: G.code, playerId: id };
      socket.join(`p:${id}`);
      online.set(id, (online.get(id) || 0) + 1);
      push(G.code);
    }
    socket.on('player:join', ({ code, name } = {}, cb) => {
      const G = load(code);
      if (!G) return fail(cb, 'No room with that code.');
      const id = rid(9), token = rid(18);
      const r = E.addPlayer(G, { id, name });
      if (r.error) return fail(cb, r.error);
      q.insertPlayer.run(id, G.code, hash(token), now());
      save(G);
      attach(G, id);
      ack(cb, { ok: true, token, state: E.playerView(G, id) });
    });
    socket.on('player:resume', ({ code, token } = {}, cb) => {
      const prow = q.playerByToken.get(hash(token));
      if (!prow || prow.code !== normCode(code)) return fail(cb, 'unknown');
      const G = load(prow.code);
      if (!G || !G.players.some((p) => p.id === prow.id)) return fail(cb, 'unknown');
      attach(G, prow.id);
      ack(cb, { ok: true, state: E.playerView(G, prow.id) });
    });
    const playerOp = (name, fn) => socket.on(name, (a = {}, cb) => {
      if (socket.data.role !== 'player') return fail(cb, 'Join the room first.');
      const G = load(socket.data.code);
      if (!G || !G.players.some((p) => p.id === socket.data.playerId)) return fail(cb, 'You are no longer in this room.');
      const r = fn(G, socket.data.playerId, a || {});
      result(cb, G, r, r && r.result ? { type: r.result, key: r.key } : null);
    });
    playerOp('player:team', (G, id, a) => E.setTeam(G, id, a.team));
    playerOp('player:planner', (G, id, a) => E.setPlanner(G, id, !!a.on));
    playerOp('player:clue', (G, id, a) => E.giveClue(G, id, a.word, a.n));
    playerOp('player:pick', (G, id, a) => E.pick(G, id, a.idx === null ? null : Number(a.idx)));
    playerOp('player:open', (G, id, a) => E.open(G, id, Number(a.idx)));
    playerOp('player:stop', (G, id) => E.stopGuessing(G, id));
    playerOp('player:leave', (G, id) => { const r = E.removePlayer(G, id); if (r.ok) q.delPlayer.run(id); return r; });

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
    lookup: (code) => (exists(code) ? { game: 'heist', url: `/heist/${normCode(code)}/play` } : null),
    qrUrl: (code) => (exists(code) ? `/heist/${normCode(code)}/play` : null),
  };
};
