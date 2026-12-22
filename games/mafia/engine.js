'use strict';
// Mafia game engine: a pure, server-authoritative state machine. No I/O here (routes.js persists and talks to clients).
//
// State is split on purpose:
//   G.pub  – public state. Safe for the big screen, the blind Game Master and every phone.
//   G.sec  – secrets (role assignments, night actions, who nominated/voted for whom, private results). Server only.
// Views (bottom of file) are the ONLY way state leaves the server. hostView/displayView read G.pub plus numbers
// counted from G.sec, never G.sec itself. playerView adds only that player's own slice of G.sec.
//
// Rounds repeat NIGHT → DAWN → DISCUSSION → NOMINATION → VOTING → ELIMINATION → NIGHT … until a side wins.

const crypto = require('crypto');
const { ROLES, RULESETS, CURRENT_RULESET, PRESETS, GANGS, CRIMINAL, GANG_NAMES, MULTI, MODE_ROLES } = require('./catalog');

const PHASES = ['LOBBY', 'INTRO', 'NIGHT', 'DAWN', 'DISCUSSION', 'NOMINATION', 'VOTING', 'ELIMINATION', 'GAME_OVER'];
const TIMED = { NIGHT: 'nightSec', DISCUSSION: 'discussionSec', NOMINATION: 'nominationSec', VOTING: 'votingSec' };
const MAX_NAME = 20;
const LOG_MAX = 200;
const ASSIGNABLE = Object.keys(ROLES).filter((id) => id !== 'bystander');

const now = () => Date.now();
const clean = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const pick = (v, list, d) => (list.includes(v) ? v : d);
const rnd = (a) => a[crypto.randomInt(a.length)];
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ───────────────────────── Configuration ─────────────────────────
const DEFAULT_CONFIG = {
  preset: 'standard',
  custom: { godfather: 1, thug: 1, detective: 1, nurse: 1 },
  gangName: 'Mafia',
  discussionSec: 300, nominationSec: 90, votingSec: 60, nightSec: 0,
  revealMode: 'full',            // full | faction | none   (what an elimination reveals)
  tieRule: 'none',               // none | revote
  nominationThreshold: 1,
  allowAbstain: true,
  tallyDisplay: 'counts',        // counts | result         (voter identities are never shown)
  detectiveFirstNight: true,
  nurseSelf: true,
  nurseRepeat: true,
  city: 'Port Noir',
};

function validateConfig(input = {}, prev = DEFAULT_CONFIG) {
  const c = { ...DEFAULT_CONFIG, ...prev };
  if ('preset' in input) c.preset = pick(input.preset, Object.keys(PRESETS), c.preset);
  if (input.custom && typeof input.custom === 'object') {
    c.custom = {};
    for (const id of ASSIGNABLE) { const k = int(input.custom[id], 0, 20, 0); if (k) c.custom[id] = k; }
  }
  if ('gangName' in input) c.gangName = clean(input.gangName, 24) || 'Mafia';
  for (const [k, lo, hi] of [['discussionSec', 0, 3600], ['nominationSec', 0, 1800], ['votingSec', 0, 1800], ['nightSec', 0, 900]]) {
    if (k in input) c[k] = int(input[k], lo, hi, c[k]);
  }
  if ('revealMode' in input) c.revealMode = pick(input.revealMode, ['full', 'faction', 'none'], c.revealMode);
  if ('tieRule' in input) c.tieRule = pick(input.tieRule, ['none', 'revote'], c.tieRule);
  if ('nominationThreshold' in input) c.nominationThreshold = int(input.nominationThreshold, 1, 5, c.nominationThreshold);
  if ('tallyDisplay' in input) c.tallyDisplay = pick(input.tallyDisplay, ['counts', 'result'], c.tallyDisplay);
  for (const k of ['allowAbstain', 'detectiveFirstNight', 'nurseSelf', 'nurseRepeat']) if (k in input) c[k] = !!input[k];
  if ('city' in input) c.city = clean(input.city, 24) || c.city;
  return c;
}

// "max(2,n/4-1)" style counts from preset data (a tiny evaluator, no eval()).
function countOf(expr, n) {
  if (typeof expr === 'number') return expr;
  const m = /^max\((\d+),(.+)\)$/.exec(expr);
  if (m) return Math.max(Number(m[1]), countOf(m[2], n));
  const r = /^n\/(\d+)(?:-(\d+))?$/.exec(expr);
  if (r) return Math.max(0, Math.floor(n / Number(r[1])) - Number(r[2] || 0));
  return 0;
}

function mysteryDeck(n) {
  const counts = { godfather: 1 };
  const add = (id) => { counts[id] = (counts[id] || 0) + 1; };
  const mobsters = shuffle(['thief', 'snitch', 'lawyer', 'impostor']);
  const crim = Math.max(2, Math.floor(n / 4));
  for (let i = 1; i < crim; i++) add(mobsters.length && crypto.randomInt(2) ? mobsters.pop() : 'thug');
  const indies = shuffle(['psycho', 'femme_fatale', 'loner']);
  for (let i = 0, k = Math.floor(n / 10); i < k; i++) if (crypto.randomInt(3)) add(indies.pop());
  const town = shuffle(['jailer', 'priest', 'judge', 'sheriff', 'nurse', 'bodyguard', 'vixen', 'hypnotist', 'journalist']);
  for (const r of ['detective', ...town.slice(0, Math.max(1, Math.floor((n - crim) / 2) - 1))]) add(r);
  return counts;
}

// Deck for n players. Returns { counts, errors[], warnings[], hidden }; never silently "fixes" an invalid deck.
function buildDeck(config, n) {
  const errors = [], warnings = [];
  let counts = {};
  const p = PRESETS[config.preset] || PRESETS.standard;
  if (config.preset === 'custom') counts = { ...config.custom };
  else if (p.mystery) counts = n >= p.min ? mysteryDeck(n) : {};
  else {
    const facOf = (id) => ROLES[id].faction;
    const isFill = (e) => typeof e === 'string' && e.startsWith('fill:');
    for (const [id, expr, min] of p.deck) if (!(min && n < min) && !isFill(expr)) counts[id] = (counts[id] || 0) + countOf(expr, n);
    for (const [id, expr, min] of p.deck) {
      if ((min && n < min) || !isFill(expr)) continue;
      const have = Object.entries(counts).filter(([r]) => facOf(r) === facOf(id)).reduce((s, [, k]) => s + k, 0);
      counts[id] = (counts[id] || 0) + Math.max(0, countOf(expr.slice(5), n) - have);
    }
  }
  for (const id of Object.keys(counts)) if (!counts[id] || !ROLES[id]) delete counts[id];
  if (n && p.min && (n < p.min || n > p.max)) warnings.push(`${p.label} is designed for ${p.min}–${p.max} players (you have ${n}).`);
  const rs = RULESETS[CURRENT_RULESET];
  const special = Object.values(counts).reduce((s, k) => s + k, 0);
  counts.bystander = Math.max(0, n - special);
  const fac = (f) => Object.entries(counts).filter(([id]) => ROLES[id].faction === f).reduce((s, [, k]) => s + k, 0);
  const crim = fac('mafia') + fac('yakuza') + (counts.psycho || 0);
  if (n < rs.minPlayers) errors.push(`At least ${rs.minPlayers} players are needed (you have ${n}).`);
  if (n > rs.maxPlayers) errors.push(`At most ${rs.maxPlayers} players.`);
  if (special > n) errors.push(`The deck has ${special} special roles but only ${n} players.`);
  if (p.mystery && n < p.min) errors.push(`Mystery needs at least ${p.min} players.`);
  else if (!crim) errors.push('The deck needs at least one killer (a gang member or a Psycho).');
  for (const [id, k] of Object.entries(counts)) if (k > 1 && !MULTI.has(id)) errors.push(`Only one ${ROLES[id].name} per game (you have ${k}).`);
  const allowed = MODE_ROLES[config.preset];
  if (allowed) for (const id of Object.keys(counts)) if (!allowed.includes(id)) errors.push(`The ${ROLES[id].name} is not used in ${p.label} mode.`);
  if (counts.femme_fatale && !fac('mafia')) warnings.push('The Femme Fatale works with the Mafia, but there is no Mafia in this deck.');
  if (fac('yakuza') === 1) warnings.push('A lone Yakuza can’t form a clan; consider two.');
  if (n && crim * 2 >= n) errors.push('The killers would start equal to or larger than everyone else.');
  else if (n && crim * 3 > n) warnings.push('Heavy: more than a third of players are killers.');
  if (n && !['detective', 'priest', 'judge', 'jailer', 'journalist'].some((r) => counts[r])) warnings.push('No investigators: the Civilians have no way to learn who is who.');
  if (n && fac('mafia') > 2 && !counts.godfather) warnings.push('A family this size usually has a Godfather.');
  if (n && n < 5) warnings.push('Mafia plays best with 5 or more.');
  return { counts, errors, warnings, hidden: !!p.mystery };
}

// ───────────────────────── Names & narration (public data only) ─────────────────────────
const gangLabel = (G, f) => (f === 'mafia' ? G.pub.config.gangName || 'Mafia' : f === 'yakuza' ? 'Yakuza' : f === 'town' ? 'Civilians' : 'Independent');
function scene(id, facts = {}, config = DEFAULT_CONFIG) {
  const city = config.city || 'the city';
  const gang = config.gangName || 'Mafia';
  switch (id) {
    case 'LOBBY': return { title: 'Take your seat', text: `Scan the code to join. ${city} is waiting.` };
    case 'INTRO': return { title: `Welcome to ${city}`, text: 'Look at your phone and hold to learn who you are. Tell no one.' };
    case 'NIGHT': return facts.round === 1
      ? { title: 'The first night', text: `Follow your phone and keep your screen to yourself. ${gang} meets in the shadows. No blood tonight.` }
      : { title: `Night ${facts.round}`, text: 'The streets go quiet. Follow your phone and keep your screen to yourself.' };
    case 'DAWN': {
      const v = facts.victims || [];
      const extra = (facts.news || []).join(' ');
      if (!v.length) return { title: 'The city awakens', text: `Another night survived. No one was taken.${extra ? ' ' + extra : ''}` };
      const list = v.map((x) => x.name + (x.revealText ? ` (${x.revealText})` : '')).join(v.length > 2 ? ', ' : ' and ');
      return { title: 'The city awakens', text: `${list} ${v.length > 1 ? 'were' : 'was'} found at dawn.${extra ? ' ' + extra : ''}` };
    }
    case 'DISCUSSION': return { title: `Day ${facts.round}: discussion`, text: facts.silenced && facts.silenced.length ? `Share your thoughts. ${facts.silenced.join(', ')} ${facts.silenced.length > 1 ? 'are' : 'is'} silenced and can’t vote today.` : 'Share your thoughts. Find the truth.' };
    case 'NOMINATION': return { title: 'Name your suspects', text: `Nominate on your phone. A name needs ${facts.threshold} nomination${facts.threshold === 1 ? '' : 's'} to stand trial.` };
    case 'VOTING': return { title: 'The vote', text: facts.revote ? 'A tie. Vote again between the tied names.' : 'Cast your vote on your phone. Votes are final.' };
    case 'ELIMINATION': return facts.victim
      ? { title: `${facts.victim} is eliminated`, text: (facts.revealText ? `They were ${facts.revealText}.` : 'Their secret goes with them.') + (facts.news && facts.news.length ? ' ' + facts.news.join(' ') : '') }
      : { title: facts.acquitted ? `${facts.acquitted} is acquitted` : 'No verdict', text: facts.reason || 'The city could not agree. Nobody is eliminated today.' };
    case 'GAME_OVER': return ({
      town: { title: 'The town prevails', text: 'Every killer has been found. The city can sleep.' },
      mafia: { title: `${gang} takes the city`, text: `${gang} now rule the streets.` },
      yakuza: { title: 'The Yakuza take the city', text: 'The rival clan rules the streets.' },
      psycho: { title: 'The Psycho stands alone', text: 'Nobody saw it coming.' },
      loner: { title: 'The Loner wins', text: 'The town voted them out — exactly what they wanted.' },
    })[facts.winner] || { title: 'Case closed', text: '' };
    default: return { title: '', text: '' };
  }
}

// ───────────────────────── Creation & players ─────────────────────────
function createGame({ code, title, mode, config }) {
  const cfg = validateConfig(config || {}, DEFAULT_CONFIG);
  const G = {
    pub: {
      code, title: clean(title, 40) || 'Mafia', mode: pick(mode, ['host_player', 'moderator_only', 'organizer_only'], 'moderator_only'),
      ruleset: CURRENT_RULESET, config: cfg,
      phase: 'LOBBY', round: 0, seq: 1, paused: false,
      timer: { endsAt: null, remaining: null, total: 0 },
      players: [], deck: null, mystery: false, nominations: {}, ballot: [], votesIn: 0, tally: null, revote: false, inRevote: false, silenced: [],
      narration: { scene: 'LOBBY', ...scene('LOBBY', {}, cfg), n: 1, edited: false },
      log: [], outcome: null, createdAt: now(),
    },
    sec: freshSec(),
  };
  audit(G, `Room created (${G.pub.mode.replace('_', ' ')})`);
  return G;
}
const freshSec = () => ({ roles: {}, night: null, nominations: {}, votes: {}, private: {}, audit: [], nurseLast: {}, uses: {}, marks: {}, redirect: {}, reports: [] });

function publicLog(G, text, kind = 'info') {
  G.pub.log.push({ at: now(), text, kind });
  if (G.pub.log.length > LOG_MAX) G.pub.log.splice(0, G.pub.log.length - LOG_MAX);
}
function privately(G, pid, text) { (G.sec.private[pid] = G.sec.private[pid] || []).push({ at: now(), round: G.pub.round, text }); }
function audit(G, text) { G.sec.audit.push({ at: now(), text }); if (G.sec.audit.length > 500) G.sec.audit.shift(); }

const P = (G, id) => G.pub.players.find((p) => p.id === id);
const alive = (G) => G.pub.players.filter((p) => p.alive);
const R = (G, id) => ROLES[G.sec.roles[id]];
const factionOf = (G, id) => (R(G, id) ? R(G, id).faction : null);
const gangOf = (G, id) => (GANGS.includes(factionOf(G, id)) ? factionOf(G, id) : null);
// The Femme Fatale works with the Mafia: she and the Mafia see each other (all shown as Mafia) and the Mafia
// can't target her. She keeps her own power, takes no part in the kill and still wins by surviving.
const ALLIES = { femme_fatale: 'mafia' };
const allyOf = (G, id) => { const a = ALLIES[G.sec.roles[id]]; return a && G.pub.players.some((p) => factionOf(G, p.id) === a) ? a : null; };
const sideOf = (G, id) => gangOf(G, id) || allyOf(G, id);

function addPlayer(G, { id, name, bot }) {
  if (G.pub.phase !== 'LOBBY') return { error: 'This game has already started. Already playing? Ask the Game Master for your rejoin QR code.' };
  const nm = clean(name, MAX_NAME);
  if (!nm) return { error: 'Enter your name.' };
  if (G.pub.players.length >= RULESETS[CURRENT_RULESET].maxPlayers) return { error: 'This room is full.' };
  if (G.pub.players.some((p) => p.name.toLowerCase() === nm.toLowerCase())) return { error: 'Someone already has that name. Add an initial.' };
  const joinNo = G.pub.players.reduce((m, p) => Math.max(m, p.joinNo), 0) + 1;
  G.pub.players.push({ id, name: nm, joinNo, alive: true, ready: false, seenRole: false, revealed: null, exposed: null, out: null, ...(bot ? { bot: true } : {}) });
  publicLog(G, `${nm} joined${bot ? ' (practice bot)' : ''}.`);
  return { ok: true };
}
function removeFromLobby(G, id) {
  if (G.pub.phase !== 'LOBBY') return { error: 'Players can only be removed in the lobby. Use “Player left” during a game.' };
  const p = P(G, id);
  if (!p) return { error: 'No such player.' };
  G.pub.players = G.pub.players.filter((x) => x.id !== id);
  audit(G, `Host removed ${p.name} from the lobby`);
  return { ok: true, name: p.name };
}

// ───────────────────────── Timer & pause ─────────────────────────
function startTimer(G) {
  const key = TIMED[G.pub.phase];
  const sec = key ? G.pub.config[key] : 0;
  G.pub.timer = sec ? { endsAt: now() + sec * 1000, remaining: null, total: sec } : { endsAt: null, remaining: null, total: 0 };
}
function pause(G) {
  if (G.pub.paused || G.pub.phase === 'GAME_OVER') return { error: 'Already paused.' };
  G.pub.paused = true;
  if (G.pub.timer.endsAt) G.pub.timer = { ...G.pub.timer, remaining: Math.max(0, G.pub.timer.endsAt - now()), endsAt: null };
  audit(G, 'Paused'); publicLog(G, 'The game is paused.');
  return { ok: true };
}
function resume(G) {
  if (!G.pub.paused) return { error: 'Not paused.' };
  G.pub.paused = false;
  if (G.pub.timer.remaining != null) G.pub.timer = { ...G.pub.timer, endsAt: now() + G.pub.timer.remaining, remaining: null };
  audit(G, 'Resumed'); publicLog(G, 'The game continues.');
  return { ok: true };
}
function extend(G, sec) {
  sec = int(sec, 10, 600, 60);
  const t = G.pub.timer;
  if (t.remaining != null) t.remaining += sec * 1000;
  else if (t.endsAt) t.endsAt = Math.max(t.endsAt, now()) + sec * 1000;
  else G.pub.timer = { endsAt: G.pub.paused ? null : now() + sec * 1000, remaining: G.pub.paused ? sec * 1000 : null, total: sec };
  G.pub.timer.total += sec;
  audit(G, `Timer extended by ${sec}s`);
  return { ok: true };
}
function setScene(G, id, facts = {}) {
  G.pub.narration = { scene: id, ...scene(id, facts, G.pub.config), n: (G.pub.narration.n || 0) + 1, edited: false };
}

// ───────────────────────── Night: abilities and gang kills ─────────────────────────
// A role has one night power (`ability`) and may have a second one (`alt`, e.g. the Detective's one-time shot).
// The player picks which to use each night; n.mode[id] remembers the choice.
const actionsOf = (G, id) => { const r = R(G, id); return r ? [r.ability, r.alt].filter(Boolean) : []; };
const actionOf = (G, id, mode) => { const r = R(G, id); if (!r) return null; const m = mode !== undefined ? mode : G.sec.night && G.sec.night.mode[id]; return m === 'alt' && r.alt ? r.alt : r.ability; };
function usesLeft(G, id, a = actionOf(G, id)) {
  return a && a.uses ? a.uses - ((G.sec.uses[id] || {})[a.kind] || 0) : Infinity;
}
// Who this player's power may target tonight: null = no power, [] = power unavailable tonight.
function abilityTargets(G, id, mode) {
  const a = actionOf(G, id, mode);
  const n = G.sec.night;
  if (!a || !n) return null;
  if (a.from && n.round < a.from) return [];
  if (a.kind === 'investigate' && n.round === 1 && !G.pub.config.detectiveFirstNight) return [];
  if (usesLeft(G, id, a) <= 0) return [];
  const living = alive(G);
  if (a.kind === 'protect') return living.filter((p) => (G.pub.config.nurseSelf || p.id !== id) && (G.pub.config.nurseRepeat || G.sec.nurseLast[id] !== p.id)).map((p) => p.id);
  if (a.targets === 'alive_any') return living.map((p) => p.id);
  return living.filter((p) => p.id !== id).map((p) => p.id);
}
// Second pick for two-person powers (Journalist, Hypnotist): anyone alive except the first pick (and yourself).
const secondTargets = (G, id, first) => alive(G).filter((p) => p.id !== first && p.id !== id).map((p) => p.id);
const killTargets = (G, id) => {
  const g = gangOf(G, id);
  return g && G.sec.night && G.sec.night.killAllowed ? alive(G).filter((p) => sideOf(G, p.id) !== g).map((p) => p.id) : [];
};
const killWeight = (G, id) => R(G, id).killWeight || 1;
// Gang decision by weighted majority: each living member picks; the Godfather's pick counts twice.
// A name wins as soon as it holds more than half of the family's weight. Once everyone has picked (or at
// morning, `final`), the name with the most weight wins; a tie means nobody is attacked.
// `skip` = members who can't take part tonight (jailed or blocked).
function gangDecision(G, gang, skip = new Set(), final = false) {
  const n = G.sec.night;
  const fam = alive(G).filter((p) => gangOf(G, p.id) === gang && !skip.has(p.id));
  if (!fam.length) return null;
  const total = fam.reduce((s, p) => s + killWeight(G, p.id), 0);
  const w = {};
  for (const p of fam) if (n.kill[p.id]) w[n.kill[p.id]] = (w[n.kill[p.id]] || 0) + killWeight(G, p.id);
  const best = Object.entries(w).sort((a, b) => b[1] - a[1]);
  if (best.length && best[0][1] * 2 > total) return best[0][0];
  const everyone = fam.every((p) => n.kill[p.id]);
  if ((everyone || final) && best.length && (best.length === 1 || best[0][1] > best[1][1])) return best[0][0];
  return null;
}
const gangStuck = (G, gang) => { const fam = alive(G).filter((p) => gangOf(G, p.id) === gang); return fam.every((p) => G.sec.night.kill[p.id]) && !gangDecision(G, gang); };
function nightDone(G, id) {
  const n = G.sec.night;
  if (!n) return false;
  const g = gangOf(G, id);
  const killing = g && n.killAllowed;
  if (killing && !gangDecision(G, g) && !n.kill[id]) return false;
  const t = abilityTargets(G, id);
  if (t && t.length) return id in n.act;
  return killing ? true : id in n.act; // nothing to choose: just confirm "asleep"
}
function checklist(G) {
  const living = alive(G);
  const c = { alive: living.length, total: G.pub.players.length };
  switch (G.pub.phase) {
    case 'LOBBY': c.ready = G.pub.players.filter((p) => p.ready).length; break;
    case 'INTRO': c.seen = G.pub.players.filter((p) => p.seenRole).length; break;
    case 'NIGHT': c.done = living.filter((p) => nightDone(G, p.id)).length; break;
    case 'NOMINATION': c.nominated = living.filter((p) => G.sec.nominations[p.id]).length; break;
    case 'VOTING': c.voters = living.filter((p) => !G.pub.silenced.includes(p.id)).length; c.voted = living.filter((p) => G.sec.votes[p.id]).length; break;
    default: break;
  }
  return c;
}

// ───────────────────────── Phase transitions ─────────────────────────
function qualified(G) {
  return Object.entries(G.pub.nominations).filter(([id, k]) => k >= G.pub.config.nominationThreshold && P(G, id) && P(G, id).alive).map(([id]) => id);
}
function nextPhaseOf(G) {
  switch (G.pub.phase) {
    case 'LOBBY': return 'INTRO';
    case 'INTRO': return 'NIGHT';
    case 'NIGHT': return 'DAWN';
    case 'DAWN': return G.pub.outcome ? 'GAME_OVER' : 'DISCUSSION';
    case 'DISCUSSION': return 'NOMINATION';
    case 'NOMINATION': return qualified(G).length ? 'VOTING' : 'NIGHT';
    case 'VOTING': return 'ELIMINATION';
    case 'ELIMINATION': return G.pub.outcome ? 'GAME_OVER' : (G.pub.revote ? 'VOTING' : 'NIGHT');
    default: return null;
  }
}
function pendingWarnings(G) {
  const c = checklist(G);
  const w = [];
  if (G.pub.phase === 'LOBBY') {
    const d = buildDeck(G.pub.config, G.pub.players.length);
    if (d.errors.length) return { blockers: d.errors, warnings: [] };
    if (c.ready < c.total) w.push(`${c.total - c.ready} player(s) are not ready.`);
    w.push(...d.warnings);
  }
  if (G.pub.phase === 'INTRO' && c.seen < c.total) w.push(`${c.total - c.seen} player(s) haven't looked at their role.`);
  if (G.pub.phase === 'NIGHT' && c.done < c.alive) w.push(`${c.alive - c.done} of ${c.alive} players haven't finished tonight. Unfinished actions are skipped.`);
  if (G.pub.phase === 'NOMINATION' && !qualified(G).length) w.push('No one has enough nominations. The day ends without a vote.');
  if (G.pub.phase === 'VOTING' && c.voted < c.voters) w.push(`${c.voters - c.voted} of ${c.voters} voters haven't voted. Missing votes count as no vote.`);
  return { blockers: [], warnings: w };
}

function advance(G, { seq, force } = {}) {
  if (Number(seq) !== G.pub.seq) return { error: 'stale', stale: true };
  if (G.pub.paused) return { error: 'Resume the game first.' };
  if (G.pub.phase === 'GAME_OVER') return { error: 'The game is over.' };
  const { blockers, warnings } = pendingWarnings(G);
  if (blockers.length) return { error: blockers[0], blockers };
  if (warnings.length && !force) return { needsConfirm: true, warnings };
  const from = G.pub.phase;
  const to = nextPhaseOf(G);
  const fx = enter(G, to);
  G.pub.seq++;
  audit(G, `Advanced ${from} → ${to}${warnings.length ? ' (confirmed: ' + warnings.join(' ') + ')' : ''}`);
  return { ok: true, from, to: G.pub.phase, fx };
}

function enter(G, to) {
  const pub = G.pub;
  let fx = { type: 'phase', phase: to };
  if (to === 'INTRO') dealRoles(G);
  if (to === 'NIGHT') {
    pub.round++;
    pub.nominations = {}; pub.ballot = []; pub.votesIn = 0; pub.tally = null; pub.revote = false; pub.inRevote = false; pub.silenced = [];
    G.sec.nominations = {}; G.sec.votes = {}; G.sec.redirect = {};
    G.sec.night = { round: pub.round, killAllowed: pub.round > 1 || !!(RULESETS[pub.ruleset] || {}).firstNightKill, kill: {}, act: {}, mode: {}, second: {} };
    if (pub.phase === 'NOMINATION') publicLog(G, 'No one stood trial. Night falls.');
  }
  if (to === 'DAWN') fx = resolveNight(G);
  if (to === 'DISCUSSION') publicLog(G, `Day ${pub.round}: discussion is open.`);
  if (to === 'NOMINATION') { pub.nominations = {}; G.sec.nominations = {}; publicLog(G, 'Nominations are open.'); }
  if (to === 'VOTING') {
    pub.inRevote = pub.phase === 'ELIMINATION';
    if (!pub.inRevote) pub.ballot = qualified(G);
    pub.revote = false;
    G.sec.votes = {}; pub.votesIn = 0; pub.tally = null;
    publicLog(G, `Voting is open: ${pub.ballot.map((id) => P(G, id).name).join(', ')}.`);
  }
  if (to === 'ELIMINATION') fx = tallyVotes(G);
  if (to === 'GAME_OVER') fx = finish(G);
  pub.phase = to;
  if (!['DAWN', 'ELIMINATION', 'GAME_OVER'].includes(to)) {
    setScene(G, to, { round: pub.round, threshold: pub.config.nominationThreshold, revote: pub.inRevote, silenced: pub.silenced.map((id) => P(G, id).name) });
  }
  startTimer(G);
  return fx;
}

function dealRoles(G) {
  const n = G.pub.players.length;
  const { counts, hidden } = buildDeck(G.pub.config, n);
  const deck = [];
  for (const [id, k] of Object.entries(counts)) for (let i = 0; i < k; i++) deck.push(id);
  shuffle(deck);
  G.pub.players.forEach((p, i) => { G.sec.roles[p.id] = deck[i]; p.seenRole = false; p.ready = false; });
  G.pub.mystery = hidden;
  G.pub.deck = hidden ? null : counts; // the composition is public (unless Mystery); who holds what is not
  publicLog(G, hidden ? 'Roles are dealt. In Mystery mode nobody knows which roles are in play.' : `Roles are dealt: ${describeDeck(counts)}.`);
  audit(G, 'Roles dealt by the server (assignments not visible to the host)');
}
const describeDeck = (c) => Object.entries(c).filter(([, k]) => k).map(([id, k]) => `${k} ${ROLES[id].name}${k > 1 ? 's' : ''}`).join(', ');

// What an elimination makes public, according to the reveal mode. The Impostor shows its disguise.
function reveal(G, id) {
  const real = R(G, id);
  const shown = real.revealAs ? ROLES[real.revealAs] : real;
  const mode = G.pub.config.revealMode;
  if (mode === 'full') return { role: shown.id, roleName: shown.name, faction: shown.faction };
  if (mode === 'faction') return { faction: shown.faction };
  return null;
}
function revealText(G, r) {
  if (!r) return '';
  if (r.roleName) return `the ${r.roleName}`;
  return r.faction === 'town' ? 'a member of the town' : r.faction === 'neutral' ? 'an independent' : `one of ${gangLabel(G, r.faction)}`;
}

// Eliminate with death effects (the Femme Fatale takes her mark). Pushes news lines and the dead.
function eliminate(G, id, how, news = [], dead = []) {
  const p = P(G, id);
  if (!p || !p.alive) return news;
  p.alive = false; p.out = how; p.revealed = reveal(G, id);
  dead.push(p);
  if (R(G, id).id === 'femme_fatale') {
    const mp = P(G, G.sec.marks[id]);
    if (mp && mp.alive) {
      eliminate(G, mp.id, 'taken', news, dead);
      news.push(`${p.name} took ${mp.name} down with them${mp.revealed ? ` (${revealText(G, mp.revealed)})` : ''}.`);
    }
  }
  return news;
}

// Investigators see sides, not roles. The Snitch's frame makes someone look like the family for one night;
// the Godfather and the Impostor look innocent (unless framed).
function apparentSide(G, id, framed) {
  if (framed.has(id)) return framed.get(id);
  if (R(G, id).appearsInnocent) return 'town';
  return factionOf(G, id);
}
const STEPS = ['jail', 'block', 'frame', 'protect', 'guard', 'investigate', 'compare', 'snoop', 'mark', 'silence', 'redirect', 'gang', 'shoot', 'kill', 'note'];

function resolveNight(G) {
  const n = G.sec.night;
  const living = alive(G);
  const nm = (id) => P(G, id).name;
  const acts = {};
  for (const p of living) {
    const t = n.act[p.id];
    if (actionOf(G, p.id) && t && t !== 'skip' && P(G, t)) acts[p.id] = t;
  }
  const kind = (id) => actionOf(G, id).kind;
  const ids = Object.keys(acts);
  const report = []; // for the Game Master who isn't playing: what happened, in resolution order
  const log = (actor, text) => report.push({ actor: actor ? nm(actor) : null, role: actor ? R(G, actor).name : null, text });
  // 1. Jail (blocks + protects). 2. Blocks (Thief, Vixen): a jailed blocker does nothing.
  const jailed = new Set(ids.filter((id) => kind(id) === 'jail').map((id) => acts[id]));
  const blocked = new Set();
  for (const id of ids.filter((x) => kind(x) === 'block')) if (!jailed.has(id)) blocked.add(acts[id]);
  const voided = (id) => jailed.has(id) || blocked.has(id);
  for (const id of ids) {
    if (kind(id) === 'jail') log(id, `jailed ${nm(acts[id])}`);
    else if (voided(id)) { privately(G, id, `Night ${n.round}: something stopped you. Your power failed tonight.`); log(id, `tried to target ${nm(acts[id])}, but was ${jailed.has(id) ? 'jailed' : 'blocked'}`); }
    else if (kind(id) === 'block') log(id, `blocked ${nm(acts[id])}`);
  }
  const live = ids.filter((id) => !voided(id) || kind(id) === 'jail');
  const of = (k) => live.filter((id) => kind(id) === k);
  const use = (id) => { const k = kind(id); const u = (G.sec.uses[id] = G.sec.uses[id] || {}); u[k] = (u[k] || 0) + 1; };
  // 3. Frames
  const framed = new Map();
  for (const id of of('frame')) { framed.set(acts[id], gangOf(G, id) || 'mafia'); privately(G, id, `Night ${n.round}: you framed ${nm(acts[id])}.`); log(id, `framed ${nm(acts[id])}`); }
  // 4. Protection
  const safe = new Set(jailed);
  for (const id of of('protect')) { safe.add(acts[id]); G.sec.nurseLast[id] = acts[id]; privately(G, id, `Night ${n.round}: you protected ${nm(acts[id])}.`); log(id, `protected ${nm(acts[id])}`); }
  const guards = {};
  for (const id of of('guard')) { guards[acts[id]] = id; privately(G, id, `Night ${n.round}: you guarded ${nm(acts[id])}.`); log(id, `guarded ${nm(acts[id])}`); }
  // 5. Information
  const sideWord = (f) => (CRIMINAL.has(f) ? `with ${gangLabel(G, f)}` : 'not a criminal');
  for (const id of [...of('jail'), ...of('investigate')]) {
    const t = acts[id];
    const text = `${nm(t)} is ${sideWord(apparentSide(G, t, framed))}.`;
    privately(G, id, `Night ${n.round}: ${text}`);
    log(id, `${kind(id) === 'jail' ? 'questioned' : 'investigated'} ${nm(t)}: “${text}”`);
  }
  for (const id of of('compare')) {
    const a = acts[id], b = n.second[id];
    if (!P(G, b)) continue;
    const grp = (f) => (CRIMINAL.has(f) ? f : 'not criminal');
    const same = grp(apparentSide(G, a, framed)) === grp(apparentSide(G, b, framed));
    const text = `${nm(a)} and ${nm(b)} are ${same ? 'on the same side' : 'on different sides'}.`;
    privately(G, id, `Night ${n.round}: ${text}`);
    log(id, `compared ${nm(a)} and ${nm(b)}: “${text}”`);
  }
  for (const id of of('snoop')) { const t = acts[id]; privately(G, id, `Night ${n.round}: ${nm(t)} is the ${R(G, t).name}.`); log(id, `looked into ${nm(t)}: ${R(G, t).name}`); }
  const news = [];
  for (const id of of('mark')) { G.sec.marks[id] = acts[id]; privately(G, id, `Night ${n.round}: you marked ${nm(acts[id])}.`); log(id, `marked ${nm(acts[id])}`); }
  const silenced = [...new Set(of('silence').map((id) => { log(id, `silenced ${nm(acts[id])}`); privately(G, id, `Night ${n.round}: ${nm(acts[id])} can’t vote tomorrow.`); return acts[id]; }))];
  G.sec.redirect = {};
  for (const id of of('redirect')) {
    const b = n.second[id];
    if (!P(G, b)) continue;
    G.sec.redirect[acts[id]] = b;
    privately(G, id, `Night ${n.round}: tomorrow, ${nm(acts[id])}’s vote counts for ${nm(b)} if ${nm(b)} is on the ballot.`);
    log(id, `hypnotised ${nm(acts[id])}: their vote goes to ${nm(b)}`);
  }
  for (const id of of('note')) privately(G, id, `Night ${n.round}: you noted ${nm(acts[id])} as a suspect.`);
  // 6. Attacks: gang kills (jailed/blocked members don't count), the one-time shots, the Psycho.
  const attacks = [];
  if (n.killAllowed) {
    const skip = new Set(living.filter((p) => voided(p.id)).map((p) => p.id));
    for (const g of GANGS) {
      const fam = living.filter((p) => gangOf(G, p.id) === g);
      if (!fam.length) continue;
      const t = gangDecision(G, g, skip, true);
      if (t) { attacks.push(t); log(null, `${gangLabel(G, g)} attacked ${nm(t)}`); }
      else { log(null, `${gangLabel(G, g)} made no decision`); for (const p of fam) privately(G, p.id, `Night ${n.round}: your ${g === 'yakuza' ? 'clan' : 'family'} made no decision, so nobody was attacked.`); }
    }
  }
  for (const id of [...of('shoot'), ...of('kill')]) { if (kind(id) === 'shoot') use(id); attacks.push(acts[id]); log(id, `attacked ${nm(acts[id])}`); }
  const dead = [];
  for (const t of attacks) {
    const tp = P(G, t);
    if (!tp || !tp.alive) continue;
    if (safe.has(t)) { audit(G, 'A night attack was prevented'); log(null, `${nm(t)} was attacked but protected`); continue; }
    const bg = guards[t];
    if (bg && P(G, bg).alive) { delete guards[t]; eliminate(G, bg, 'night', news, dead); log(null, `${nm(bg)} took the hit for ${nm(t)}`); continue; }
    eliminate(G, t, 'night', news, dead);
    log(null, `${nm(t)} was eliminated`);
  }
  G.pub.silenced = silenced.filter((id) => P(G, id).alive);
  if (G.pub.silenced.length) news.push(`${G.pub.silenced.map((id) => P(G, id).name).join(', ')} ${G.pub.silenced.length > 1 ? 'are' : 'is'} silenced and can’t vote today.`);
  G.sec.reports.push({ round: n.round, lines: report });
  if (G.sec.reports.length > 30) G.sec.reports.shift();
  G.sec.night = null;
  const victims = dead.filter((p) => p.out === 'night').map((p) => ({ id: p.id, name: p.name, revealed: p.revealed, revealText: revealText(G, p.revealed) }));
  publicLog(G, victims.length ? `${victims.map((v) => v.name + (v.revealText ? ` (${v.revealText})` : '')).join(', ')} eliminated in the night.` : 'Nobody was eliminated in the night.', victims.length ? 'death' : 'info');
  for (const line of news) publicLog(G, line, 'death');
  setScene(G, 'DAWN', { victims, news });
  checkVictory(G);
  return { type: 'dawn', victim: victims[0] || null, victims, news, gameOver: !!G.pub.outcome };
}

function tallyVotes(G) {
  const counts = {};
  let abstain = 0;
  for (const id of G.pub.ballot) counts[id] = 0;
  for (const p of alive(G)) {
    const v = G.sec.votes[p.id];
    const w = R(G, p.id).passive === 'double_vote' ? 2 : 1; // Judge
    const to = v && v !== 'abstain' && G.sec.redirect[p.id] in counts ? G.sec.redirect[p.id] : v; // Hypnotist
    if (v === 'abstain') abstain++;
    else if (to && to in counts) counts[to] += w;
  }
  const top = Math.max(0, ...Object.values(counts));
  const leaders = Object.keys(counts).filter((id) => counts[id] === top && top > 0);
  let victim = null, reason = '', acquitted = null;
  const news = [], dead = [];
  G.pub.revote = false;
  if (leaders.length === 1) {
    const v = P(G, leaders[0]);
    victim = v;
    eliminate(G, v.id, 'vote', news, dead);
    if (R(G, v.id).winsAs === 'loner') G.pub.outcome = { winner: 'loner', reason: 'The town voted out the Loner.' };
  } else if (leaders.length > 1 && G.pub.config.tieRule === 'revote' && !G.pub.inRevote) {
    G.pub.revote = true; G.pub.ballot = leaders; reason = 'A tie. The tied names go to a second vote.';
  } else reason = top === 0 ? 'Nobody received a vote.' : 'A tie. Nobody is eliminated today.';
  G.pub.tally = { counts, abstain, result: victim ? victim.id : null, tie: leaders.length > 1 };
  const rt = victim ? revealText(G, victim.revealed) : '';
  publicLog(G, victim ? `The town voted out ${victim.name}${rt ? ` (${rt})` : ''}.` : reason, victim ? 'death' : 'info');
  for (const line of news) publicLog(G, line, 'death');
  setScene(G, 'ELIMINATION', { victim: victim && victim.name, revealText: rt, reason, news, acquitted });
  if (victim && !G.pub.outcome) checkVictory(G);
  return { type: 'verdict', victim: victim ? { id: victim.id, name: victim.name, revealed: victim.revealed } : null, news, tally: G.pub.config.tallyDisplay === 'counts' ? G.pub.tally : null, gameOver: !!G.pub.outcome };
}

// Town: no gang member and no Psycho left. A gang: the only killers left and at least half the living.
// Psycho: one of the last two alive. Loner: voted out (checked at the vote). Survivors share any win.
function checkVictory(G) {
  if (G.pub.outcome) return G.pub.outcome;
  const living = alive(G);
  const cnt = (f) => living.filter((p) => factionOf(G, p.id) === f).length;
  const M = cnt('mafia'), Y = cnt('yakuza');
  const psy = living.filter((p) => R(G, p.id).winsAs === 'psycho').length;
  const N = living.length;
  if (!N) G.pub.outcome = { winner: null, reason: 'Nobody is left.' };
  else if (!M && !Y && !psy) G.pub.outcome = { winner: 'town', reason: 'No killers remain.' };
  else if (psy && N <= 2) G.pub.outcome = { winner: 'psycho', reason: 'The Psycho is one of the last two standing.' };
  else if (M && !Y && !psy && M * 2 >= N) G.pub.outcome = { winner: 'mafia', reason: `${gangLabel(G, 'mafia')} equal or outnumber everyone else.` };
  else if (Y && !M && !psy && Y * 2 >= N) G.pub.outcome = { winner: 'yakuza', reason: 'The Yakuza equal or outnumber everyone else.' };
  return G.pub.outcome;
}

function finish(G) {
  if (!G.pub.outcome) G.pub.outcome = { winner: null, reason: 'The host ended the game.' };
  if (G.pub.outcome.winner) G.pub.outcome.survivors = alive(G).filter((p) => R(G, p.id) && R(G, p.id).winsAs === 'survive').map((p) => p.id);
  for (const p of G.pub.players) { // post-game reveal: every true role becomes public
    const r = R(G, p.id);
    if (r) p.revealed = { role: r.id, roleName: r.name, faction: r.faction };
  }
  G.pub.timer = { endsAt: null, remaining: null, total: 0 };
  G.pub.paused = false;
  if (G.pub.outcome.winner) setScene(G, 'GAME_OVER', { winner: G.pub.outcome.winner });
  else G.pub.narration = { scene: 'GAME_OVER', title: 'Case closed', text: 'The game is over. Here is who everyone really was.', n: G.pub.narration.n + 1 };
  const surv = (G.pub.outcome.survivors || []).map((id) => P(G, id).name);
  publicLog(G, G.pub.outcome.winner ? `Game over: ${G.pub.narration.title}.${surv.length ? ` ${surv.join(', ')} survived and win too.` : ''}` : 'The game is over.', 'end');
  return { type: 'gameover', outcome: G.pub.outcome };
}

function endGame(G) {
  if (G.pub.phase === 'GAME_OVER') return { error: 'Already over.' };
  if (G.pub.phase === 'LOBBY') G.pub.outcome = { winner: null, reason: 'Closed before the start.' };
  const fx = enter(G, 'GAME_OVER');
  G.pub.seq++;
  audit(G, 'Host ended the game');
  return { ok: true, fx };
}

function playerLeft(G, id) {
  const p = P(G, id);
  if (!p || !p.alive) return { error: 'That player is not in play.' };
  if (G.pub.phase === 'LOBBY' || G.pub.phase === 'GAME_OVER') return { error: 'Not during a game.' };
  const news = eliminate(G, id, 'left');
  delete G.sec.votes[id]; delete G.sec.nominations[id];
  const rt = revealText(G, p.revealed);
  publicLog(G, `${p.name} left the game${rt ? ` (${rt})` : ''}.`, 'death');
  for (const line of news) publicLog(G, line, 'death');
  audit(G, `Host marked ${p.name} as having left`);
  checkVictory(G);
  return { ok: true };
}

// ───────────────────────── Player actions (all validated here) ─────────────────────────
function requireAlive(G, id) {
  const p = P(G, id);
  if (!p) return 'You are not in this game.';
  if (!p.alive) return 'You have been eliminated. You can watch, but not act.';
  if (G.pub.paused) return 'The game is paused.';
  return null;
}
function setReady(G, id, ready) {
  const p = P(G, id);
  if (!p) return { error: 'You are not in this game.' };
  if (G.pub.phase !== 'LOBBY') return { error: 'The game has started.' };
  p.ready = !!ready;
  return { ok: true };
}
function seenRole(G, id) {
  const p = P(G, id);
  if (!p || !G.sec.roles[id]) return { error: 'No role yet.' };
  p.seenRole = true;
  return { ok: true };
}

// part: 'kill' (the gang's choice) or 'ability' (own power; target 'skip' to hold back, null to just rest).
// opts.mode: 'alt' to use the role's second power; opts.target2: the second person for two-person powers.
function nightAction(G, id, target, part = 'ability', opts = {}) {
  const err = requireAlive(G, id);
  if (err) return { error: err };
  if (G.pub.phase !== 'NIGHT' || !G.sec.night) return { error: 'It is not night.' };
  const n = G.sec.night;
  if (part === 'kill') {
    const g = gangOf(G, id);
    if (!g || !n.killAllowed) return { error: 'You have no kill to choose tonight.' };
    if (!killTargets(G, id).includes(target)) return { error: 'You can’t choose that person tonight.' };
    const decided = gangDecision(G, g);
    if (decided) return n.kill[id] === target ? { ok: true, duplicate: true } : { error: 'Your family has decided. The choice is locked.' };
    n.kill[id] = target;
    return { ok: true };
  }
  if (target === undefined) target = null;
  const mode = opts.mode === 'alt' && R(G, id).alt ? 'alt' : 'main';
  const a = actionOf(G, id, mode);
  if (id in n.act) return n.act[id] === target && (n.mode[id] || 'main') === mode ? { ok: true, duplicate: true } : { error: 'Your choice is locked for tonight.' };
  const targets = abilityTargets(G, id, mode);
  if (target === 'skip') {
    if (!a || !(a.optional || R(G, id).alt)) return { error: 'Choose someone.' };
    n.act[id] = 'skip';
    return { ok: true };
  }
  if (target === null) {
    if (actionsOf(G, id).some((x, i) => !x.optional && (abilityTargets(G, id, i ? 'alt' : 'main') || []).length)) return { error: 'Choose someone.' };
    n.act[id] = null;
    return { ok: true };
  }
  if (!targets || !targets.includes(target)) return { error: 'You can’t choose that person tonight.' };
  if (a.pick2) {
    if (!secondTargets(G, id, target).includes(opts.target2)) return { error: 'Choose a second person.' };
    n.second[id] = opts.target2;
  }
  n.act[id] = target;
  n.mode[id] = mode;
  return { ok: true };
}

function nominate(G, id, target) {
  const err = requireAlive(G, id);
  if (err) return { error: err };
  if (G.pub.phase !== 'NOMINATION') return { error: 'Nominations are not open.' };
  if (G.sec.nominations[id]) return G.sec.nominations[id] === target ? { ok: true, duplicate: true } : { error: 'You already nominated someone.' };
  const t = P(G, target);
  if (!t || !t.alive || target === id) return { error: 'You can’t nominate that person.' };
  G.sec.nominations[id] = target;
  G.pub.nominations[target] = (G.pub.nominations[target] || 0) + 1;
  return { ok: true };
}
function vote(G, id, target) {
  const err = requireAlive(G, id);
  if (err) return { error: err };
  if (G.pub.phase !== 'VOTING') return { error: 'Voting is not open.' };
  if (G.pub.silenced.includes(id)) return { error: 'You are silenced and can’t vote today.' };
  if (target === 'abstain' && !G.pub.config.allowAbstain) return { error: 'Abstaining is off for this game.' };
  if (target !== 'abstain' && !G.pub.ballot.includes(target)) return { error: 'That person is not on the ballot.' };
  if (G.sec.votes[id]) return G.sec.votes[id] === target ? { ok: true, duplicate: true } : { error: 'Your vote is locked and can’t be changed.' };
  G.sec.votes[id] = target;
  G.pub.votesIn = Object.keys(G.sec.votes).length;
  return { ok: true };
}

function narrate(G, { title, text }) {
  G.pub.narration = { ...G.pub.narration, title: clean(title, 60) || G.pub.narration.title, text: clean(text, 280) || G.pub.narration.text, n: G.pub.narration.n + 1, edited: true };
  audit(G, 'Host edited the narration');
  return { ok: true };
}
function replay(G) { G.pub.narration = { ...G.pub.narration, n: G.pub.narration.n + 1 }; return { ok: true }; }
function configure(G, input) {
  if (G.pub.phase !== 'LOBBY') return { error: 'Settings lock when the game starts.' };
  G.pub.config = validateConfig(input.config || input, G.pub.config);
  if (input.title != null) G.pub.title = clean(input.title, 40) || G.pub.title;
  if (input.mode) G.pub.mode = pick(input.mode, ['host_player', 'moderator_only', 'organizer_only'], G.pub.mode);
  setScene(G, 'LOBBY');
  return { ok: true };
}

// ───────────────────────── Views ─────────────────────────
const roleCard = (G, id) => {
  const r = ROLES[id];
  return r && { id: r.id, name: r.name, faction: r.faction, factionName: gangLabel(G, r.faction), category: r.category, summary: r.summary, art: r.art };
};
// Public role guide: the roles in this game's deck (every role in Mystery mode; a preview in the lobby).
function guide(G) {
  let ids;
  if (G.pub.deck) ids = Object.keys(G.pub.deck).filter((id) => G.pub.deck[id]);
  else if (G.pub.phase === 'LOBBY' && !(PRESETS[G.pub.config.preset] || {}).mystery) ids = Object.keys(buildDeck(G.pub.config, Math.max(G.pub.players.length, 8)).counts);
  else ids = Object.keys(ROLES);
  return ids.map((id) => ({ ...roleCard(G, id), count: G.pub.deck ? G.pub.deck[id] : null }));
}
function publicPlayers(G, connected) {
  return G.pub.players.map((p) => ({ id: p.id, name: p.name, bot: !!p.bot, alive: p.alive, out: p.out, revealed: p.revealed, exposed: p.exposed || null, silenced: G.pub.silenced.includes(p.id), photo: p.photo || 0, ready: p.ready, seenRole: p.seenRole, online: connected ? (p.bot || !!connected(p.id)) : undefined }));
}
function tallyFor(G) {
  if (!G.pub.tally) return null;
  return G.pub.config.tallyDisplay === 'counts' ? G.pub.tally : { result: G.pub.tally.result, tie: G.pub.tally.tie };
}
function common(G) {
  const p = G.pub;
  return {
    code: p.code, title: p.title, mode: p.mode, ruleset: RULESETS[p.ruleset] ? RULESETS[p.ruleset].label : p.ruleset, phase: p.phase, round: p.round, seq: p.seq,
    paused: p.paused, timer: p.timer, narration: p.narration, deck: p.deck, mystery: p.mystery, ballot: p.ballot, votesIn: p.votesIn,
    nominations: p.phase === 'NOMINATION' || p.phase === 'VOTING' ? p.nominations : {},
    threshold: p.config.nominationThreshold, tally: tallyFor(G), revote: p.revote, outcome: p.outcome,
    log: p.log.slice(-40), serverNow: now(), guide: guide(G),
    rules: { revealMode: p.config.revealMode, tieRule: p.config.tieRule, allowAbstain: p.config.allowAbstain, city: p.config.city, gangName: p.config.gangName || 'Mafia' },
  };
}
function displayView(G, connected) {
  return { ...common(G), players: publicPlayers(G, connected).map(({ ready, seenRole, ...x }) => x), check: checklist(G) };
}
function hostView(G, connected) {
  const pw = G.pub.phase === 'GAME_OVER' ? { blockers: [], warnings: [] } : pendingWarnings(G);
  const dp = G.pub.phase === 'LOBBY' ? buildDeck(G.pub.config, G.pub.players.length) : null;
  return {
    ...common(G), players: publicPlayers(G, connected), check: checklist(G), config: G.pub.config,
    next: nextPhaseOf(G), blockers: pw.blockers, warnings: pw.warnings,
    deckPreview: dp && (dp.hidden ? { ...dp, counts: {} } : dp),
    audit: G.sec.audit.slice(-30), // audit entries are written without secrets
    presets: Object.fromEntries(Object.entries(PRESETS).map(([k, v]) => [k, { label: v.label, blurb: v.blurb || '', min: v.min, max: v.max }])),
    catalog: Object.values(ROLES).map((r) => ({ id: r.id, name: r.name, faction: r.faction, summary: r.summary })),
    gangNames: GANG_NAMES,
    // The Game Master who doesn't play ("GM only") sees every role. In the other modes the dashboard stays blind.
    roles: gmSeesRoles(G) ? Object.fromEntries(G.pub.players.filter((p) => G.sec.roles[p.id]).map((p) => [p.id, roleCard(G, G.sec.roles[p.id])])) : null,
    acted: gmSeesRoles(G) && G.pub.phase === 'NIGHT' && G.sec.night ? Object.fromEntries(alive(G).map((p) => [p.id, nightDone(G, p.id)])) : null,
    nightPlan: gmSeesRoles(G) && G.pub.phase === 'NIGHT' && G.sec.night ? nightPlan(G) : null,
    nightReports: gmSeesRoles(G) ? G.sec.reports.slice(-3) : null,
  };
}
const gmSeesRoles = (G) => G.pub.mode === 'moderator_only';
// The night sequence for the Game Master who isn't playing: every role's choice so far, in resolution order.
function nightPlan(G) {
  const n = G.sec.night;
  const nm = (id) => (P(G, id) ? P(G, id).name : '?');
  const rows = [];
  for (const p of alive(G)) {
    const r = R(G, p.id);
    const a = r && actionOf(G, p.id);
    if (!a || a.kind === 'note') continue;
    const t = n.act[p.id];
    const done = p.id in n.act;
    rows.push({ step: STEPS.indexOf(a.kind), role: r.name, faction: r.faction, player: p.name, action: done ? a.verb : actionsOf(G, p.id).map((x) => x.verb).join(' or '),
      choice: !done ? null : t === 'skip' || t === null ? 'held back' : nm(t) + (n.second[p.id] ? ` → ${nm(n.second[p.id])}` : ''), done });
  }
  if (n.killAllowed) for (const g of GANGS) {
    const fam = alive(G).filter((p) => gangOf(G, p.id) === g);
    if (!fam.length) continue;
    const d = gangDecision(G, g);
    rows.push({ step: STEPS.indexOf('gang'), role: gangLabel(G, g), faction: g, player: fam.map((p) => `${p.name}${killWeight(G, p.id) > 1 ? ' (×2)' : ''}: ${n.kill[p.id] ? nm(n.kill[p.id]) : '…'}`).join(' · '),
      action: 'Victim', choice: d ? nm(d) : gangStuck(G, g) ? 'tied: nobody unless they agree' : null, done: !!d });
  }
  return rows.sort((a, b) => a.step - b.step);
}
function playerView(G, id, connected) {
  const me = P(G, id);
  const base = { ...common(G), players: publicPlayers(G, connected).map(({ ready, seenRole, online, ...x }) => (G.pub.phase === 'LOBBY' ? { ...x, ready } : x)) }; // who's ready is only shown in the lobby
  if (!me) return { ...base, me: null };
  const roleId = G.sec.roles[id];
  const out = { id, name: me.name, alive: me.alive, ready: me.ready, seenRole: me.seenRole, silenced: G.pub.silenced.includes(id), role: roleCard(G, roleId), team: null, night: null, nomination: null, vote: null };
  const g = roleId && gangOf(G, id);
  const side = roleId && sideOf(G, id);
  if (side) out.team = G.pub.players.filter((p) => p.id !== id && sideOf(G, p.id) === side).map((p) => ({ id: p.id, name: p.name, alive: p.alive, side: gangLabel(G, side) })); // teammates see the side, never each other's exact role
  if (G.pub.phase === 'NIGHT' && G.sec.night && me.alive) {
    const n = G.sec.night;
    const night = { round: n.round, done: nightDone(G, id), kill: null, ability: null };
    if (g) {
      const fam = alive(G).filter((p) => gangOf(G, p.id) === g);
      const leader = fam.find((p) => R(G, p.id).leader);
      night.kill = {
        allowed: n.killAllowed, targets: killTargets(G, id), pick: n.kill[id] || null, decided: n.killAllowed ? gangDecision(G, g) : null,
        isLeader: !!leader && leader.id === id, hasLeader: !!leader, weight: killWeight(G, id), stuck: !!(n.killAllowed && gangStuck(G, g)), // the boss is never named to the others: that would reveal their role
        teamPicks: fam.filter((p) => p.id !== id).map((p) => ({ id: p.id, name: p.name, pick: n.kill[p.id] || null })),
      };
    }
    const acts = actionsOf(G, id);
    if (acts.length) {
      const modes = acts.map((a, i) => {
        const m = i ? 'alt' : 'main';
        const t = abilityTargets(G, id, m) || [];
        const left = usesLeft(G, id, a);
        return { mode: m, kind: a.kind, verb: a.verb, title: a.title, help: a.help, optional: !!a.optional, pick2: a.pick2 || null, targets: t,
          second: a.pick2 ? Object.fromEntries(t.map((x) => [x, secondTargets(G, id, x)])) : null, usesLeft: Number.isFinite(left) ? left : null };
      });
      const used = n.mode[id] === 'alt' ? modes[1] : modes[0];
      night.ability = { ...modes[0], modes, done: id in n.act, pick: n.act[id] || null, pick2nd: n.second[id] || null, used: { mode: used.mode, verb: used.verb },
        canSkip: modes.some((m) => m.optional) || modes.length > 1 };
    }
    night.sleep = !night.ability && !(night.kill && night.kill.allowed);
    out.night = night;
  }
  if (G.pub.phase === 'NOMINATION' && me.alive) out.nomination = { mine: G.sec.nominations[id] || null };
  if (G.pub.phase === 'VOTING' && me.alive) out.vote = { mine: G.sec.votes[id] || null };
  out.history = (G.sec.private[id] || []).slice(-30);
  return { ...base, me: out };
}

// Older saved games (before night modes, frames and reports) get the fields they're missing.
function migrate(G) {
  const sec = G.sec;
  sec.redirect = sec.redirect || {}; sec.reports = sec.reports || []; sec.uses = sec.uses || {}; sec.marks = sec.marks || {};
  for (const id of Object.keys(sec.roles || {})) if (!ROLES[sec.roles[id]]) sec.roles[id] = sec.roles[id] === 'mafioso' ? 'thug' : 'bystander'; // retired cards
  if (sec.night) { sec.night.mode = sec.night.mode || {}; sec.night.second = sec.night.second || {}; }
  return G;
}

module.exports = {
  migrate, PHASES, DEFAULT_CONFIG, validateConfig, buildDeck, createGame, addPlayer, removeFromLobby, configure,
  advance, pause, resume, extend, narrate, replay, endGame, playerLeft, setReady, seenRole, nightAction, nominate, vote,
  checklist, hostView, displayView, playerView, nextPhaseOf, scene,
};
