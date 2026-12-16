// @ts-nocheck
// Socket-style real-time layer on top of AppDeploy: clients call POST /api/rt with {ns, ev, data, cid}
// (cid = their WebSocket connection id) and get the handler's reply back; the server pushes events
// to connection ids with ws.send. The browser shim (public/rt.js) makes this look like socket.io.
import crypto from 'node:crypto';
import { db, ws, isAppDatabaseError } from '@appdeploy/sdk';

export const now = () => Date.now();
export const rid = (n = 12) => crypto.randomBytes(n).toString('base64url');
export const hash = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex');
export const safeEq = (a, b) => {
  const x = Buffer.from(String(a == null ? '' : a));
  const y = Buffer.from(String(b == null ? '' : b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
export const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const log = (m) => console.log(`[${new Date().toISOString()}] ${m}`);

// ── Database helpers ──
export async function getOne(table, id, consistent = true) {
  for (let i = 0; ; i++) {
    try {
      const [r] = await db.get(table, [String(id)], { consistent });
      return r || null;
    } catch (e) {
      if (i < 3 && isAppDatabaseError(e) && (e.code === 'AppDatabaseReadIncomplete' || e.code === 'AppDatabaseGatewayUnavailable')) { await sleep(80 * (i + 1)); continue; }
      throw e;
    }
  }
}
export async function getMany(table, ids, consistent = false) {
  const out = [];
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    for (let k = 0; ; k++) {
      try { out.push(...(await db.get(table, part, { consistent }))); break; } catch (e) {
        if (k < 3 && isAppDatabaseError(e) && (e.code === 'AppDatabaseReadIncomplete' || e.code === 'AppDatabaseGatewayUnavailable')) { await sleep(80 * (k + 1)); continue; }
        throw e;
      }
    }
  }
  return out;
}
// Merge top-level fields into a record (undefined removes a field). Returns false when the record is missing or `cond` fails.
export async function patch(table, id, fields, cond) {
  const item = { id: String(id), record: fields };
  if (cond) item.if = cond;
  const [ok] = await db.tx.update(table, [item], { patch: true });
  return ok;
}
// Create with a chosen id; returns false if the id is already used.
export async function addNew(table, id, record) {
  const [r] = await db.tx.add(table, [{ ...record, id: String(id) }]);
  return !!r;
}
export async function put(table, id, record) {
  const [ok] = await db.tx.update(table, [{ id: String(id), record: { ...record, id: String(id) } }]);
  return ok;
}
export async function del(table, ids) {
  for (let i = 0; i < ids.length; i += 400) await db.delete(table, ids.slice(i, i + 400).map(String));
}

// Room codes are shared by every game: one table reserves them.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export async function reserveCode(game, wanted) {
  if (wanted) return (await addNew('codes', wanted, { game, at: now() })) ? wanted : null;
  for (let len = 5, tries = 0; ; tries++) {
    let c = '';
    for (let i = 0; i < len; i++) c += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (await addNew('codes', c, { game, at: now() })) return c;
    if (tries > 20) throw new Error('No free room code');
  }
}
export const gameOf = async (code) => {
  const r = await getOne('codes', normCode(code), false);
  return r ? r.game : null;
};

// ── Connections ──
// Each WebSocket connection that joined something has a record: {ns, game, code, role, pid, th}.
export const connGet = (cid) => (cid ? getOne('rt_conns', cid, true) : null);
export const connSet = (cid, rec) => put('rt_conns', cid, { ...rec, at: now() });
export const connDel = (cid) => del('rt_conns', [cid]);

// Push one event to many connection ids. Big payloads go in pieces (WebSocket frames are size-limited);
// the shim stitches them back together.
const CHUNK = 24000;
export async function send(cids, ns, ev, data, extra) {
  cids = [...new Set((cids || []).filter(Boolean))];
  if (!cids.length) return;
  const msg = { ns, ev, ...(extra || {}) };
  if (data !== undefined) msg.data = data;
  const text = JSON.stringify(msg);
  const sendAll = async (payload) => {
    for (let i = 0; i < cids.length; i += 100) {
      try { await ws.send(cids.slice(i, i + 100), payload); } catch (e) { console.warn(`ws.send failed: ${e && e.message}`); }
    }
  };
  if (text.length <= CHUNK) return sendAll(msg);
  const id = rid(6);
  const n = Math.ceil(text.length / CHUNK);
  for (let i = 0; i < n; i++) await sendAll({ ch: id, i, n, s: text.slice(i * CHUNK, (i + 1) * CHUNK) });
}

// Connection-id fields stored on a game record: x_<cid> = {r: role, p: playerId, at}
export function connsOf(rec, role, pid) {
  const out = [];
  for (const k in rec) {
    if (!k.startsWith('x_')) continue;
    const v = rec[k];
    if (!v) continue;
    if (role && v.r !== role) continue;
    if (pid && v.p !== pid) continue;
    out.push(k.slice(2));
  }
  return out;
}
