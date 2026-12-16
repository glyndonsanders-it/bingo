// @ts-nocheck
// Human Bingo ("Find Someone Who…") on AppDeploy.
//
// Storage
//   bingo_rooms/<CODE>    settings + one small field per player, so a whole room is ONE read:
//                         p_<pid> {n,t} player · k_<pid> kicked · g_<pid> {f,l,tot} progress · o_<pid> sockets online
//                         c_<pid> {kind,at,s} bingo claim · x_<cid> {r,p} live connection
//                         Separate fields mean phones can write at the same time without overwriting each other.
//   bingo_players/<pid>   card + marks (m_<cell> {n,p,u}); token = "<pid>.<secret>"
//   bph_<CODE>/<pid>_<cell>  index of uploaded photos (files live in storage: photos/<CODE>/<pid>_<cell>.jpg)
import { db, storage, increment } from '@appdeploy/sdk';
import QRCode from 'qrcode';
import { now, rid, safeEq, normCode, log, getOne, getMany, patch, addNew, put, del, reserveCode, gameOf, connGet, connSet, connDel, send, connsOf, hash } from './rt';

const MAX_PLAYERS = 600;
const MAX_PROMPTS = 300;
const MAX_PROMPT_LEN = 80;
const MAX_TITLE = 40;
const MAX_NAME = 24;
const ROOMS_PER_IP_PER_HOUR = 40;
const PHOTO_BUDGET = 300 * 1024 * 1024; // per room; photos are deleted when the game ends
const MAX_PHOTO_BYTES = 700 * 1024;
const THEMES = ['general', 'christmas', 'fun', 'team', 'youth', 'minimal'];
const ROOMS = 'bingo_rooms';
const PLAYERS = 'bingo_players';
const phTable = (code) => `bph_${code}`;
const phPath = (code, pid, cell) => `photos/${code}/${pid}_${cell}.jpg`;

const clean = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
const clampStop = (n) => Math.max(0, Math.min(100, Math.floor(Number(n) || 0)));
const cleanTheme = (t) => (THEMES.includes(t) ? t : 'general');
const cellsNeeded = (size, free) => size * size - (free && size % 2 === 1 ? 1 : 0);
const winKind = (r) => (r.win_mode === 'blackout' ? 'blackout' : 'bingo');

function validateSettings(b) {
  const size = Number(b.size);
  if (![3, 4, 5].includes(size)) return { error: 'Card size must be 3, 4 or 5' };
  const free = !!b.free && size % 2 === 1;
  const title = clean(b.title, MAX_TITLE) || 'Find Someone Who…';
  const seen = new Set();
  const prompts = (Array.isArray(b.prompts) ? b.prompts : [])
    .map((p) => clean(p, MAX_PROMPT_LEN))
    .filter((p) => p && !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase()))
    .slice(0, MAX_PROMPTS);
  const need = cellsNeeded(size, free);
  if (prompts.length < need) return { error: `Add at least ${need} different squares for a ${size} × ${size} card` };
  return { title, size, free, prompts, winMode: b.winMode === 'blackout' ? 'blackout' : 'line', verify: b.verify !== false, stopAfter: clampStop(b.stopAfter), theme: cleanTheme(b.theme) };
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function dealCard(r) {
  const k = r.size * r.size;
  const free = !!r.free && r.size % 2 === 1;
  const cells = shuffle(r.prompts.slice()).slice(0, k - (free ? 1 : 0)).map((t) => ({ t }));
  if (free) cells.splice((k - 1) / 2, 0, { t: 'Free', f: 1 });
  return cells;
}
const LINES = {};
for (const z of [3, 4, 5]) {
  const R = [...Array(z).keys()];
  const L = [];
  R.forEach((i) => { L.push(R.map((j) => i * z + j)); L.push(R.map((j) => j * z + i)); });
  L.push(R.map((i) => i * z + i));
  L.push(R.map((i) => i * z + z - 1 - i));
  LINES[z] = L;
}
function progressOf(card, marks) {
  if (!card) return { filled: 0, total: 0, lines: 0 };
  const z = Math.round(Math.sqrt(card.length));
  const on = card.map((c, i) => !!c.f || !!marks[i]);
  return { filled: on.filter(Boolean).length, total: card.length, lines: LINES[z].filter((l) => l.every((i) => on[i])).length };
}
const marksOf = (p) => {
  const m = {};
  for (const k in p) if (k.startsWith('m_') && p[k]) m[k.slice(2)] = p[k];
  return m;
};

// ── Reading a room record ──
async function room(code, consistent = true) {
  const r = await getOne(ROOMS, normCode(code), consistent);
  return r && r.code ? r : null;
}
// Everyone who ever joined, in join order (join numbers count removed players too, like the original).
function people(r) {
  const all = [];
  for (const k in r) if (k.startsWith('p_') && r[k]) all.push({ id: k.slice(2), name: r[k].n, t: r[k].t });
  all.sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
  all.forEach((p, i) => { p.join_no = i + 1; p.kicked = !!r['k_' + p.id]; });
  return all.filter((p) => !p.kicked);
}
function labelMap(players) {
  const count = {};
  for (const p of players) count[p.name.toLowerCase()] = (count[p.name.toLowerCase()] || 0) + 1;
  const m = {};
  for (const p of players) m[p.id] = count[p.name.toLowerCase()] > 1 ? `${p.name} #${p.join_no}` : p.name;
  return m;
}
function standings(r, players, labels) {
  const live = new Set(players.map((p) => p.id));
  const names = labels || labelMap(players);
  const all = [];
  for (const k in r) if (k.startsWith('c_') && r[k] && live.has(k.slice(2))) all.push({ ...r[k], playerId: k.slice(2) });
  all.sort((a, b) => a.at - b.at || (a.playerId < b.playerId ? -1 : 1));
  let place = 0;
  return all.filter((w) => w.kind === winKind(r)).map((w) => ({ kind: w.kind, name: names[w.playerId], playerId: w.playerId, at: w.at, status: w.s, place: w.s === 'verified' ? ++place : 0 }));
}
const online = (r, id) => Math.max(0, Number(r['o_' + id]) || 0) > 0;
const prog = (r, id) => r['g_' + id] || { filled: 0, total: 0, lines: 0 };

function roomView(r, players = people(r)) {
  const labels = labelMap(players);
  return {
    code: r.code, title: r.title, size: r.size, free: !!r.free, winMode: r.win_mode, theme: r.theme, verify: !!r.verify, stopAfter: r.stop_after,
    status: r.status, playerCount: players.length,
    winners: standings(r, players, labels).filter((w) => w.place).slice(0, 50),
  };
}
function screenView(r, players = people(r)) {
  const labels = labelMap(players);
  const st = standings(r, players, labels);
  return {
    code: r.code, title: r.title, status: r.status, winMode: r.win_mode, theme: r.theme, showPhotos: !!r.show_photos, photoStyle: r.photo_style,
    playerCount: players.length,
    recent: players.slice(-18).reverse().map((p) => labels[p.id]),
    names: players.slice(0, 1000).map((p) => labels[p.id]),
    stopAfter: r.stop_after,
    winners: st.filter((w) => w.place).slice(0, 40).map((w) => ({ name: w.name, at: w.at, place: w.place })),
    winnerCount: st.filter((w) => w.place).length,
    checking: st.filter((w) => w.status === 'pending').slice(0, 8).map((w) => w.name),
  };
}
function hostRow(r, p, labels, rank, pending) {
  return { id: p.id, name: labels[p.id], joinNo: p.join_no, online: online(r, p.id), ...prog(r, p.id), rank: rank[p.id] || 0, pending: !!pending[p.id] };
}
function hostBits(r, players) {
  const labels = labelMap(players);
  const win = standings(r, players, labels);
  const rank = {};
  const pending = {};
  win.forEach((w) => { if (w.place) rank[w.playerId] = w.place; if (w.status === 'pending') pending[w.playerId] = true; });
  return { labels, win, rank, pending };
}
function hostSummary(r, players, win) {
  return {
    confirmed: win.filter((w) => w.place).length,
    photoCount: r.status === 'live' ? Math.max(0, Number(r.phc) || 0) : 0,
    photoStoragePct: Math.round(((Number(r.phb) || 0) / PHOTO_BUDGET) * 100),
    playerCount: players.length,
    onlineCount: players.filter((p) => online(r, p.id)).length,
  };
}
function hostView(r, players = people(r)) {
  const { labels, win, rank, pending } = hostBits(r, players);
  return {
    code: r.code, title: r.title, size: r.size, free: !!r.free, winMode: r.win_mode, theme: r.theme, verify: !!r.verify, stopAfter: r.stop_after,
    displayKey: r.display_key, showPhotos: !!r.show_photos, photoStyle: r.photo_style, prompts: r.prompts, status: r.status, createdAt: r.created_at,
    ...hostSummary(r, players, win),
    players: players.map((p) => hostRow(r, p, labels, rank, pending)),
    winners: win,
  };
}
function meView(p, r, players) {
  let claim = null;
  if (r) {
    const mine = standings(r, players || people(r)).find((w) => w.playerId === p.id);
    if (mine) claim = { status: mine.status, place: mine.place };
  }
  const marks = marksOf(p);
  const photosOk = r && r.status === 'live';
  for (const i in marks) marks[i] = { n: marks[i].n, p: !!marks[i].p && photosOk && marks[i].g === (r.pgen || 0), u: marks[i].u };
  return { id: p.id, name: p.name, card: p.card || null, marks, claim };
}

// ── Pushing ──
async function pushAll(code, r) {
  r = r || (await room(code));
  if (!r) return;
  const players = people(r);
  await Promise.all([
    send(connsOf(r, 'host'), '/', 'state', hostView(r, players)),
    send(connsOf(r, 'player'), '/', 'room', roomView(r, players)),
    send(connsOf(r, 'screen'), '/', 'screen', screenView(r, players)),
  ]);
}
// A single player's row changed: hosts merge it into the list they already have.
async function pushHostRow(r, pid) {
  const hosts = connsOf(r, 'host');
  if (!hosts.length) return;
  const players = people(r);
  const p = players.find((x) => x.id === pid);
  const { labels, win, rank, pending } = hostBits(r, players);
  const merge = { list: 'players', key: 'id', items: p ? [hostRow(r, p, labels, rank, pending)] : [], remove: p ? [] : [pid], set: hostSummary(r, players, win) };
  await send(hosts, '/', 'state', undefined, { merge });
}
const fxTo = (cids, fx) => send(cids, '/', 'fx', fx);

async function endGame(r, reason) {
  if (!(await patch(ROOMS, r.code, { status: 'ended', ended_at: now() }, { status: 'live' }))) return;
  await purgePhotos(r.code);
  log(`[${r.code}] game ended (${reason}) — uploaded photos deleted`);
  const fresh = await room(r.code);
  await pushAll(r.code, fresh);
  const confirmed = standings(fresh, people(fresh)).filter((w) => w.place).length;
  await fxTo([...connsOf(fresh, 'player'), ...connsOf(fresh, 'screen'), ...connsOf(fresh, 'host')], { type: 'end', reason, winners: confirmed });
}
async function checkAutoStop(code) {
  const r = await room(code);
  if (!r || r.status !== 'live' || !r.stop_after) return;
  let confirmed = 0;
  for (const w of standings(r, people(r))) {
    if (w.status === 'pending') return;
    if (w.place && ++confirmed >= r.stop_after) return endGame(r, 'auto');
  }
}
async function announceWinner(r, playerId) {
  const players = people(r);
  const w = standings(r, players).find((x) => x.playerId === playerId);
  if (!w || !w.place) return;
  const fx = { type: 'winner', kind: w.kind, name: w.name, place: w.place, playerId };
  await fxTo([...connsOf(r, 'host'), ...connsOf(r, 'player', playerId), ...connsOf(r, 'screen')], fx);
  if (w.place <= 20) {
    const mine = new Set(connsOf(r, 'player', playerId));
    await fxTo(connsOf(r, 'player').filter((c) => !mine.has(c)), fx);
  }
  log(`[${r.code}] WINNER #${w.place}: ${w.name}`);
}

// ── Photos ──
async function listPhotos(code, limit) {
  const items = [];
  let nextToken;
  do {
    const page = await db.list(phTable(code), { limit: 500, nextToken });
    items.push(...page.items);
    nextToken = page.nextToken;
  } while (nextToken && items.length < 3000);
  items.sort((a, b) => b.at - a.at);
  return limit ? items.slice(0, limit) : items;
}
async function photoRows(r, limit) {
  const rows = await listPhotos(r.code, limit);
  const players = people(r);
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  const keep = rows.filter((m) => byId[m.pid]);
  const ids = [...new Set(keep.map((m) => m.pid))];
  const recs = await getMany(PLAYERS, ids);
  const cards = Object.fromEntries(ids.map((id, i) => [id, recs[i]]));
  return keep.map((m) => {
    const p = cards[m.pid] || {};
    const card = p.card || [];
    const mk = p['m_' + m.cell];
    return { playerId: m.pid, cell: m.cell, at: m.at, prompt: card[m.cell] ? card[m.cell].t : '', with: mk ? mk.n : '', player: byId[m.pid].name };
  });
}
async function purgePhotos(code) {
  const rows = await listPhotos(code);
  if (rows.length) {
    const paths = rows.map((m) => phPath(code, m.pid, m.cell));
    for (let i = 0; i < paths.length; i += 200) await storage.delete(paths.slice(i, i + 200));
    await del(phTable(code), rows.map((m) => `${m.pid}_${m.cell}`));
  }
  await patch(ROOMS, code, { phc: 0, phb: 0, pgen: increment(1) });
}
async function deletePhoto(code, pid, cell) {
  const existed = !!(await getOne(phTable(code), `${pid}_${cell}`));
  await storage.delete([phPath(code, pid, cell)]);
  if (existed) {
    await del(phTable(code), [`${pid}_${cell}`]);
    await patch(ROOMS, code, { phc: increment(-1) });
  }
}

// ── Room creation rate limit (per network per hour) ──
async function allowCreate(ip) {
  const id = hash(`${ip}|${Math.floor(now() / 3600e3)}`).slice(0, 40);
  await addNew('ratelimit', id, { n: 0 });
  await patch('ratelimit', id, { n: increment(1) });
  const r = await getOne('ratelimit', id);
  return !r || r.n <= ROOMS_PER_IP_PER_HOUR;
}
export const viewerIp = (event) => String((event && event.headers && (event.headers['x-appdeploy-viewer-ip'] || event.headers['x-forwarded-for'])) || 'x').split(',')[0].trim();

// ── HTTP ──
const out = (status, body) => ({ status, body });
export const http = {
  async createRoom(body, event) {
    if (!(await allowCreate(viewerIp(event)))) return out(429, { error: 'Too many rooms created from this network. Try again later.' });
    const s = validateSettings(body || {});
    if (s.error) return out(400, { error: s.error });
    let code;
    if (body.code) {
      const want = normCode(body.code);
      if (!want) return out(400, { error: 'Room codes use letters and numbers only (max 5)' });
      code = await reserveCode('bingo', want);
      if (!code) return out(409, { error: `Room code ${want} is already taken — try another` });
    } else code = await reserveCode('bingo');
    const key = rid(18);
    await put(ROOMS, code, {
      code, host_key: key, display_key: rid(12), title: s.title, size: s.size, free: s.free ? 1 : 0, prompts: s.prompts, status: 'lobby',
      win_mode: s.winMode, verify: s.verify ? 1 : 0, stop_after: s.stopAfter, theme: s.theme, photo_style: 'auto', show_photos: 1,
      created_at: now(), started_at: null, ended_at: null, phc: 0, phb: 0, pgen: 0,
    });
    log(`[${code}] room created (${s.size}×${s.size}, ${s.prompts.length} squares)`);
    return out(200, { code, hostKey: key });
  },
  async roomInfo(code) {
    const r = await room(code, false);
    if (!r) return out(404, { error: 'No room with that code' });
    return out(200, { code: r.code, title: r.title, status: r.status, theme: r.theme });
  },
  async photoUpload(body) {
    const b = body || {};
    const p = await playerByToken(b.token);
    if (!p || p.kicked) return out(401, { error: 'Join the room first' });
    const r = await room(p.code);
    if (!r || r.status !== 'live') return out(409, { error: 'Photos can only be added while the game is running' });
    const cell = Number(b.cell);
    const card = p.card;
    if (!card || !Number.isInteger(cell) || cell < 0 || cell >= card.length || card[cell].f) return out(400, { error: 'Not a square on your card' });
    const data = String(b.data || '').replace(/^data:image\/jpeg;base64,/, '');
    const bytes = Math.floor((data.length * 3) / 4);
    if (!data.startsWith('/9j/') || bytes < 100) return out(400, { error: 'Send a JPEG photo' });
    if (bytes > MAX_PHOTO_BYTES) return out(400, { error: 'That photo is too big' });
    if ((Number(r.phb) || 0) + bytes > PHOTO_BUDGET) return out(507, { error: 'Photo storage is full — your photo stays on your phone', full: true });
    const [ok] = await storage.write([{ path: phPath(r.code, p.id, cell), content: data, contentType: 'image/jpeg' }]);
    if (!ok) return out(507, { error: 'Photo storage is full — your photo stays on your phone', full: true });
    const t = now();
    const isNew = await addNew(phTable(r.code), `${p.id}_${cell}`, { pid: p.id, cell, at: t });
    if (!isNew) await put(phTable(r.code), `${p.id}_${cell}`, { pid: p.id, cell, at: t });
    await patch(ROOMS, r.code, isNew ? { phc: increment(1), phb: increment(bytes) } : { phb: increment(bytes) });
    const prev = p['m_' + cell];
    const mark = { n: prev ? prev.n : '', p: 1, g: r.pgen || 0, u: t };
    await patch(PLAYERS, p.id, { ['m_' + cell]: mark });
    const marks = { ...marksOf(p), [cell]: mark };
    const pr = progressOf(card, marks);
    await patch(ROOMS, r.code, { ['g_' + p.id]: pr });
    const fresh = await room(r.code);
    const fx = { type: 'photo', playerId: p.id, cell, at: t, prompt: card[cell].t, with: mark.n, player: p.name };
    await fxTo(connsOf(fresh, 'host'), fx);
    if (fresh.show_photos) await fxTo(connsOf(fresh, 'screen'), fx);
    await pushHostRow(fresh, p.id);
    return out(200, { ok: true, v: t });
  },
  // Signed link to a stored photo, for <img> tags. Same rules as before: host key, big-screen key, or the player's own token.
  async photoLink(code, pid, cell, q) {
    const r = await room(code, false);
    if (!r) return out(404, { error: 'not found' });
    let ok = false;
    if (q.k) ok = safeEq(r.host_key, q.k);
    else if (q.d) ok = !!r.show_photos && !!r.display_key && safeEq(r.display_key, q.d);
    else if (q.t) {
      const p = await playerByToken(q.t);
      ok = !!p && p.id === pid && p.code === r.code;
    }
    if (!ok) return out(403, { error: 'forbidden' });
    if (r.status !== 'live') return out(404, { error: 'gone' });
    const [u] = await storage.url([phPath(r.code, String(pid).replace(/[^\w-]/g, ''), Number(cell) | 0)]);
    if (!u || !u.url) return out(404, { error: 'gone' });
    return { redirect: u.url };
  },
  // Host only: every photo of the room with a short-lived link and a file name; the host's browser builds the .zip.
  async photoList(code, k) {
    const r = await room(code);
    if (!r || !safeEq(r.host_key, k)) return out(403, { error: 'forbidden' });
    if (r.status !== 'live') return out(200, { files: [] });
    const rows = (await photoRows(r)).reverse();
    const fileSafe = (s) => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    const urls = rows.length ? await storage.url(rows.map((m) => phPath(r.code, m.playerId, m.cell))) : [];
    const files = rows.map((m, i) => ({
      url: urls[i] && urls[i].url,
      at: m.at,
      name: `${String(i + 1).padStart(3, '0')}-${fileSafe(m.player)}${m.with ? '-with-' + fileSafe(m.with) : ''}-${fileSafe(m.prompt || 'square ' + (m.cell + 1))}.jpg`,
    })).filter((f) => f.url);
    return out(200, { files });
  },
};

export async function qrSvg(code, origin) {
  code = normCode(code);
  const game = await gameOf(code);
  if (!game) return null;
  const o = /^https?:\/\/[\w.-]+(:\d+)?$/.test(String(origin || '')) ? origin : 'https://party-console-svg7xt.v2.appdeploy.ai';
  const target = game === 'bingo' ? `/join/${code}` : `/room/${code}/play`;
  return QRCode.toString(o + target, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#14163a', light: '#ffffff' } });
}

async function playerByToken(token) {
  const [pid, sec] = String(token || '').split('.');
  if (!pid || !sec) return null;
  const p = await getOne(PLAYERS, pid);
  if (!p || !safeEq(p.sec, sec)) return null;
  p.id = pid;
  const r = await room(p.code, false);
  p.kicked = !r || !!r['k_' + pid];
  return p;
}

// ── Real-time events (namespace "/") ──
const ok = (v) => ({ ok: true, ...(v || {}) });
const fail = (error) => ({ ok: false, error });

async function hostRoom(ctx) {
  const c = ctx.conn;
  if (!c || c.role !== 'host' || c.game !== 'bingo') return [null, fail('Not the host')];
  const r = await room(c.code);
  if (!r) return [null, fail('Room not found')];
  return [r, null];
}
async function me(ctx) {
  const c = ctx.conn;
  if (!c || c.role !== 'player' || c.game !== 'bingo') return [null, fail('Join a room first')];
  const [p, r] = await Promise.all([getOne(PLAYERS, c.pid), room(c.code)]);
  if (!p || !r || r['k_' + c.pid]) return [null, fail('You were removed from this room')];
  p.id = c.pid;
  return [{ p, r }, null];
}
async function attach(ctx, r, pid) {
  await connSet(ctx.cid, { ns: '/', game: 'bingo', code: r.code, role: 'player', pid });
  await patch(ROOMS, r.code, { ['x_' + ctx.cid]: { r: 'player', p: pid, at: now() }, ['o_' + pid]: increment(1) });
}

const H = {};
H['host:auth'] = async (ctx, { code, key } = {}) => {
  const r = await room(code);
  if (!r || !safeEq(r.host_key, key)) return fail('This host link is not valid for that room');
  await connSet(ctx.cid, { ns: '/', game: 'bingo', code: r.code, role: 'host' });
  await patch(ROOMS, r.code, { ['x_' + ctx.cid]: { r: 'host', at: now() } });
  return ok({ state: hostView(r) });
};
H['host:showPhotos'] = async (ctx, { on } = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  await patch(ROOMS, r.code, { show_photos: on ? 1 : 0 });
  await pushAll(r.code);
  return ok();
};
H['screen:auth'] = async (ctx, { code, key } = {}) => {
  const r = await room(code);
  if (!r || !r.display_key || !safeEq(r.display_key, key)) return fail('This big-screen link is not valid');
  await connSet(ctx.cid, { ns: '/', game: 'bingo', code: r.code, role: 'screen' });
  await patch(ROOMS, r.code, { ['x_' + ctx.cid]: { r: 'screen', at: now() } });
  const photos = r.show_photos && r.status === 'live' ? await photoRows(r, 120) : [];
  return ok({ state: screenView(r), photos });
};
H['host:update'] = async (ctx, body = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  if (r.status !== 'lobby') return fail('Squares are locked once the game starts');
  const s = validateSettings(body);
  if (s.error) return fail(s.error);
  await patch(ROOMS, r.code, { title: s.title, size: s.size, free: s.free ? 1 : 0, prompts: s.prompts, win_mode: s.winMode, verify: s.verify ? 1 : 0, stop_after: s.stopAfter }, { status: 'lobby' });
  await pushAll(r.code);
  return ok();
};
H['host:start'] = async (ctx) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  if (r.status !== 'lobby') return fail('The game already started');
  if (!(await patch(ROOMS, r.code, { status: 'live', started_at: r.started_at || now(), ended_at: null }, { status: 'lobby' }))) return fail('The game already started');
  const players = people(r);
  const recs = await getMany(PLAYERS, players.map((p) => p.id), true);
  const updates = [];
  players.forEach((p, i) => { if (recs[i] && !recs[i].card) updates.push({ id: p.id, record: { card: dealCard(r) } }); });
  for (let i = 0; i < updates.length; i += 200) await db.tx.update(PLAYERS, updates.slice(i, i + 200), { patch: true });
  const fresh = await room(r.code);
  const dealt = await getMany(PLAYERS, players.map((p) => p.id), true);
  await Promise.all(players.map((p, i) => dealt[i] && send(connsOf(fresh, 'player', p.id), '/', 'me', meView({ ...dealt[i], id: p.id }, fresh, players))));
  await pushAll(r.code, fresh);
  await fxTo([...connsOf(fresh, 'player'), ...connsOf(fresh, 'screen')], { type: 'start' });
  log(`[${r.code}] game started with ${players.length} players`);
  return ok();
};
H['host:end'] = async (ctx) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  if (r.status !== 'live') return fail('The game is not running');
  await endGame(r, 'host');
  return ok();
};
H['host:resume'] = async (ctx) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  if (r.status !== 'ended') return fail('The game has not ended');
  await patch(ROOMS, r.code, { status: 'live', ended_at: null });
  const fresh = await room(r.code);
  await pushAll(r.code, fresh);
  await fxTo(connsOf(fresh, 'player'), { type: 'resume' });
  return ok();
};
H['host:verify'] = async (ctx, { playerId, ok: yes } = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  const pid = String(playerId || '');
  const c = r['c_' + pid];
  if (!c || c.kind !== winKind(r)) return fail('That player has no bingo to check');
  if (c.s !== 'pending') return fail('Already confirmed');
  if (yes) {
    await patch(ROOMS, r.code, { ['c_' + pid]: { ...c, s: 'verified', rv: now() } });
  } else {
    await patch(ROOMS, r.code, { ['c_' + pid]: undefined });
    await fxTo(connsOf(r, 'player', pid), { type: 'rejected' });
    log(`[${r.code}] claim rejected for player ${pid}`);
  }
  const fresh = await room(r.code);
  if (yes) await announceWinner(fresh, pid);
  const p = await getOne(PLAYERS, pid);
  if (p) await send(connsOf(fresh, 'player', pid), '/', 'me', meView({ ...p, id: pid }, fresh));
  await pushAll(r.code, fresh);
  await checkAutoStop(r.code);
  return ok();
};
H['host:setTheme'] = async (ctx, { theme } = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  await patch(ROOMS, r.code, { theme: cleanTheme(theme) });
  await pushAll(r.code);
  return ok();
};
H['host:setPhotoStyle'] = async (ctx, { style } = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  await patch(ROOMS, r.code, { photo_style: ['auto', 'grid', 'scroll', 'tree'].includes(style) ? style : 'auto' });
  await pushAll(r.code);
  return ok();
};
H['host:setStopAfter'] = async (ctx, { n } = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  await patch(ROOMS, r.code, { stop_after: clampStop(n) });
  await pushAll(r.code);
  await checkAutoStop(r.code);
  return ok();
};
H['host:kick'] = async (ctx, { playerId } = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  const pid = String(playerId || '');
  if (!r['p_' + pid]) return fail('No such player');
  await patch(ROOMS, r.code, { ['k_' + pid]: 1 });
  await send(connsOf(r, 'player', pid), '/', 'kicked');
  await pushAll(r.code);
  return ok();
};
H['host:photos'] = async (ctx, { limit } = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  return ok({ photos: r.status === 'live' ? await photoRows(r, Math.min(200, Number(limit) || 40)) : [] });
};
H['host:card'] = async (ctx, { playerId } = {}) => {
  const [r, e] = await hostRoom(ctx);
  if (e) return e;
  const pid = String(playerId || '');
  const p = r['p_' + pid] && (await getOne(PLAYERS, pid));
  if (!p) return fail('No such player');
  p.id = pid;
  const m = meView(p, r);
  return ok({ name: p.name, ...m, progress: progressOf(p.card, m.marks) });
};

H['player:join'] = async (ctx, { code, name } = {}) => {
  const r = await room(code);
  if (!r) return fail('No room with that code — check it and try again');
  if (r.status === 'ended') return fail('This game has ended');
  const nm = clean(name, MAX_NAME);
  if (!nm) return fail('Enter your name');
  if (people(r).length >= MAX_PLAYERS) return fail('This room is full');
  const id = rid(8);
  const sec = rid(18);
  const t = now();
  await put(PLAYERS, id, { code: r.code, sec, name: nm, joined: t, card: r.status === 'live' ? dealCard(r) : null });
  await patch(ROOMS, r.code, { ['p_' + id]: { n: nm, t } });
  await attach(ctx, r, id);
  const fresh = await room(r.code);
  const players = people(fresh);
  const p = await getOne(PLAYERS, id);
  p.id = id;
  await pushHostRow(fresh, id);
  await send(connsOf(fresh, 'screen'), '/', 'screen', screenView(fresh, players));
  // Phones see the head count; during a big join rush only every 10th join is broadcast.
  if (players.length <= 60 || players.length % 10 === 0) await send(connsOf(fresh, 'player'), '/', 'room', roomView(fresh, players));
  return ok({ token: `${id}.${sec}`, room: roomView(fresh, players), me: meView(p, fresh, players) });
};
H['player:resume'] = async (ctx, { code, token } = {}) => {
  const p = await playerByToken(token);
  if (!p || (code && p.code !== normCode(code))) return fail('unknown');
  if (p.kicked) return fail('kicked');
  const r = await room(p.code);
  await attach(ctx, r, p.id);
  const fresh = await room(p.code);
  await pushHostRow(fresh, p.id);
  return ok({ room: roomView(fresh), me: meView(p, fresh) });
};
H['player:mark'] = async (ctx, { cell, name, photo } = {}) => {
  const [c, e] = await me(ctx);
  if (e) return e;
  const { p, r } = c;
  if (r.status !== 'live') return fail(r.status === 'ended' ? 'The game has ended' : 'The game has not started yet');
  const card = p.card;
  cell = Number(cell);
  if (!card || !Number.isInteger(cell) || cell < 0 || cell >= card.length || card[cell].f) return fail('Not a square on your card');
  const nm = clean(name, MAX_NAME);
  const prev = p['m_' + cell];
  const prevPhoto = !!prev && !!prev.p && prev.g === (r.pgen || 0);
  // The photo flag is set by the upload itself; a mark can only keep or drop it.
  const keepPhoto = !!photo && prevPhoto;
  if (prevPhoto && !photo) await deletePhoto(r.code, p.id, cell);
  let mark;
  if (nm || keepPhoto || photo) mark = { n: nm, p: keepPhoto ? 1 : 0, g: r.pgen || 0, u: now() };
  await patch(PLAYERS, p.id, { ['m_' + cell]: mark });
  const marks = { ...marksOf(p) };
  if (mark) marks[cell] = mark; else delete marks[cell];
  const pr = progressOf(card, marks);
  await patch(ROOMS, r.code, { ['g_' + p.id]: pr });
  // A finished card becomes a claim: 'pending' until the host checks it (or confirmed at once if checks are off).
  const kind = winKind(r);
  const done = kind === 'blackout' ? pr.filled === pr.total : pr.lines > 0;
  let claimed = false;
  if (done && !r['c_' + p.id]) claimed = await patch(ROOMS, r.code, { ['c_' + p.id]: { kind, at: now(), s: r.verify ? 'pending' : 'verified' } }, { ['c_' + p.id]: undefined });
  const fresh = await room(r.code);
  if (claimed) {
    const players = people(fresh);
    const st = standings(fresh, players);
    const mine = st.find((w) => w.playerId === p.id);
    const order = mine ? st.indexOf(mine) + 1 : st.length;
    const fx = { type: 'claim', kind, name: mine ? mine.name : p.name, order, playerId: p.id, pending: !!r.verify };
    await fxTo([...connsOf(fresh, 'host'), ...connsOf(fresh, 'player', p.id), ...connsOf(fresh, 'screen')], fx);
    if (order <= 20) {
      const own = new Set(connsOf(fresh, 'player', p.id));
      await fxTo(connsOf(fresh, 'player').filter((x) => !own.has(x)), fx);
    }
    log(`[${r.code}] ${kind.toUpperCase()} claim #${order}: ${fx.name}${r.verify ? ' (waiting for host check)' : ''}`);
    if (!r.verify) await announceWinner(fresh, p.id);
    await pushAll(r.code, fresh);
    if (!r.verify) await checkAutoStop(r.code);
  } else await pushHostRow(fresh, p.id);
  return ok({ progress: pr });
};
H['player:clearAll'] = async (ctx) => {
  const [c, e] = await me(ctx);
  if (e) return e;
  if (c.r.status !== 'live') return fail('The game is not running');
  const marks = marksOf(c.p);
  const fields = {};
  for (const i in marks) {
    if (marks[i].p && marks[i].g === (c.r.pgen || 0)) await deletePhoto(c.r.code, c.p.id, Number(i));
    fields['m_' + i] = undefined;
  }
  if (Object.keys(fields).length) await patch(PLAYERS, c.p.id, fields);
  await patch(ROOMS, c.r.code, { ['g_' + c.p.id]: progressOf(c.p.card, {}) });
  await pushHostRow(await room(c.r.code), c.p.id);
  return ok();
};

export const handlers = H;

export async function onDisconnect(cid, conn) {
  if (!conn || conn.game !== 'bingo') return;
  const fields = { ['x_' + cid]: undefined };
  if (conn.role === 'player' && conn.pid) fields['o_' + conn.pid] = increment(-1);
  const okp = await patch(ROOMS, conn.code, fields);
  if (okp && conn.role === 'player') {
    const r = await room(conn.code);
    if (r) await pushHostRow(r, conn.pid);
  }
}
