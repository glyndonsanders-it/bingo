'use strict';
// Mafia game engine: a pure, server-authoritative state machine. No I/O here (store.js persists, routes.js talks to clients).
//
// State is split on purpose:
//   G.pub  – public state. Safe for the big screen, the blind Game Master and every phone.
//   G.sec  – secrets (role assignments, night actions, nominations/votes by voter, private results). Server only.
// Views (bottom of file) are the ONLY way state leaves the server. hostView/displayView read G.pub plus numbers
// counted from G.sec, never G.sec itself. playerView adds only that player's own slice of G.sec.

const crypto = require('crypto');
const { ROLES, RULESETS, CURRENT_RULESET, PRESETS } = require('./catalog');

const PHASES = ['LOBBY', 'INTRO', 'NIGHT', 'DAWN', 'DISCUSSION', 'NOMINATION', 'VOTING', 'ELIMINATION', 'GAME_OVER'];
const TIMED = { NIGHT: 'nightSec', DISCUSSION: 'discussionSec', NOMINATION: 'nominationSec', VOTING: 'votingSec' };
const MAX_NAME = 20;
const LOG_MAX = 200;

const now = () => Date.now();
const clean = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const pick = (v, list, d) => (list.includes(v) ? v : d);
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ───────────────────────── Configuration ─────────────────────────
const DEFAULT_CONFIG = {
  preset: 'standard',
  custom: { mafioso: 2, detective: 1, nurse: 1 },
  discussionSec: 300, nominationSec: 90, votingSec: 60, nightSec: 0,
  revealMode: 'full',            // full | faction | none   (what an elimination reveals)
  tieRule: 'none',               // none | revote           (house rule; rulebook unknown)
  nominationThreshold: 1,        // nominations needed to reach the ballot
  allowAbstain: true,
  tallyDisplay: 'counts',        // counts | result         (voter identities are never shown)
  detectiveFirstNight: true,
  nurseSelf: true,
  nurseRepeat: true,             // may protect the same person on consecutive nights
  city: 'Port Noir',
};

function validateConfig(input = {}, prev = DEFAULT_CONFIG) {
  const c = { ...prev };
  if ('preset' in input) c.preset = pick(input.preset, Object.keys(PRESETS).filter((k) => !PRESETS[k].disabled), prev.preset);
  if (input.custom && typeof input.custom === 'object') {
    c.custom = { mafioso: int(input.custom.mafioso, 1, 20, 1), detective: int(input.custom.detective, 0, 10, 0), nurse: int(input.custom.nurse, 0, 10, 0) };
  }
  for (const [k, lo, hi] of [['discussionSec', 0, 3600], ['nominationSec', 0, 1800], ['votingSec', 0, 1800], ['nightSec', 0, 900]]) {
    if (k in input) c[k] = int(input[k], lo, hi, prev[k]);
  }
  if ('revealMode' in input) c.revealMode = pick(input.revealMode, ['full', 'faction', 'none'], prev.revealMode);
  if ('tieRule' in input) c.tieRule = pick(input.tieRule, ['none', 'revote'], prev.tieRule);
  if ('nominationThreshold' in input) c.nominationThreshold = int(input.nominationThreshold, 1, 5, prev.nominationThreshold);
  if ('tallyDisplay' in input) c.tallyDisplay = pick(input.tallyDisplay, ['counts', 'result'], prev.tallyDisplay);
  for (const k of ['allowAbstain', 'detectiveFirstNight', 'nurseSelf', 'nurseRepeat']) if (k in input) c[k] = !!input[k];
  if ('city' in input) c.city = clean(input.city, 24) || prev.city;
  return c;
}

// Deck for n players. Returns { counts, errors[], warnings[] }; never silently "fixes" an invalid deck.
function buildDeck(config, n) {
  const rs = RULESETS[CURRENT_RULESET];
  const errors = [], warnings = [];
  let counts;
  if (config.preset === 'custom') counts = { ...config.custom };
  else {
    const p = PRESETS[config.preset];
    counts = { mafioso: Math.max(p.minMafia, Math.floor(n / p.mafiaPer)), detective: p.detective, nurse: p.nurse };
    if (n && (n < p.min || n > p.max)) warnings.push(`${p.label} is designed for ${p.min}–${p.max} players (you have ${n}).`);
  }
  for (const id of Object.keys(counts)) if (!rs.roles.includes(id)) errors.push(`${ROLES[id] ? ROLES[id].name : id} is not in this ruleset.`);
  const special = counts.mafioso + counts.detective + counts.nurse;
  counts.bystander = Math.max(0, n - special);
  if (n < rs.minPlayers) errors.push(`At least ${rs.minPlayers} players are needed (you have ${n}).`);
  if (n > rs.maxPlayers) errors.push(`At most ${rs.maxPlayers} players.`);
  if (counts.mafioso < 1) errors.push('The deck needs at least one Mafioso.');
  if (special > n) errors.push(`The deck has ${special} special roles but only ${n} players.`);
  if (n && counts.mafioso * 2 >= n) errors.push('The Mafia would start equal to or larger than the town and win at once.');
  else if (n && counts.mafioso * 3 > n) warnings.push('Heavy Mafia: more than a third of players are Mafia.');
  if (!counts.detective) warnings.push('No Detective: the town has no investigations.');
  if (n && n < 5) warnings.push('Classic Mafia plays best with 5 or more.');
  return { counts, errors, warnings };
}

// ───────────────────────── Narration (original text, public data only) ─────────────────────────
// Scenes receive only public facts (names of the dead, publicly revealed roles). They can't see secrets.
function scene(id, facts = {}, config = DEFAULT_CONFIG) {
  const city = config.city || 'the city';
  switch (id) {
    case 'LOBBY': return { title: 'Take your seat', text: `Scan the code to join. ${city} is waiting.` };
    case 'INTRO': return { title: `Welcome to ${city}`, text: 'Look at your phone and hold to learn who you are. Tell no one.' };
    case 'NIGHT': return facts.round === 1
      ? { title: 'The first night', text: 'Close your eyes and follow your phone. The family meets in the shadows. No blood tonight.' }
      : { title: 'Night falls', text: 'The streets go quiet. Close your eyes and follow your phone.' };
    case 'DAWN': return facts.victim
      ? { title: 'The city awakens', text: `${facts.victim} was found at dawn${facts.revealText ? ` — ${facts.revealText}` : ''}. Another day in the city, but not everyone saw the sunrise.` }
      : { title: 'The city awakens', text: 'Another night survived. No one was taken.' };
    case 'DISCUSSION': return { title: 'Discussion', text: 'Share your thoughts. Find the truth.' };
    case 'NOMINATION': return { title: 'Name your suspects', text: `Nominate on your phone. A name needs ${facts.threshold} nomination${facts.threshold === 1 ? '' : 's'} to stand trial.` };
    case 'VOTING': return { title: 'The vote', text: facts.revote ? 'A tie. Vote again between the tied names.' : 'Cast your vote on your phone. Votes are final.' };
    case 'ELIMINATION': return facts.victim
      ? { title: `${facts.victim} is eliminated`, text: facts.revealText ? `They were ${facts.revealText}.` : 'Their secret goes with them.' }
      : { title: 'No verdict', text: facts.reason || 'The city could not agree. Nobody is eliminated today.' };
    case 'GAME_OVER': return facts.winner === 'mafia'
      ? { title: 'The family takes the city', text: 'The Mafia now rule the streets.' }
      : { title: 'The town prevails', text: 'Every Mafioso has been found. The city can sleep.' };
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
      players: [], deck: null, nominations: {}, ballot: [], votesIn: 0, tally: null, revote: false,
      narration: { scene: 'LOBBY', ...scene('LOBBY', {}, cfg), n: 1, edited: false },
      log: [], outcome: null, createdAt: now(),
    },
    sec: { roles: {}, night: null, nominations: {}, votes: {}, private: {}, audit: [], nurseLast: {} },
  };
  audit(G, `Room created (${G.pub.mode.replace('_', ' ')})`);
  return G;
}

function publicLog(G, text, kind = 'info') {
  G.pub.log.push({ at: now(), text, kind });
  if (G.pub.log.length > LOG_MAX) G.pub.log.splice(0, G.pub.log.length - LOG_MAX);
}
function privately(G, pid, text) { (G.sec.private[pid] = G.sec.private[pid] || []).push({ at: now(), round: G.pub.round, text }); }
function audit(G, text) { G.sec.audit.push({ at: now(), text }); if (G.sec.audit.length > 500) G.sec.audit.shift(); }

const P = (G, id) => G.pub.players.find((p) => p.id === id);
const alive = (G) => G.pub.players.filter((p) => p.alive);
const roleOf = (G, id) => G.sec.roles[id];
const isMafia = (G, id) => ROLES[roleOf(G, id)] && ROLES[roleOf(G, id)].faction === 'mafia';

function addPlayer(G, { id, name }) {
  if (G.pub.phase !== 'LOBBY') return { error: 'The game has already started. Ask the host for the next round.' };
  const nm = clean(name, MAX_NAME);
  if (!nm) return { error: 'Enter your name.' };
  if (G.pub.players.length >= RULESETS[CURRENT_RULESET].maxPlayers) return { error: 'This room is full.' };
  if (G.pub.players.some((p) => p.name.toLowerCase() === nm.toLowerCase())) return { error: 'Someone already has that name. Add an initial.' };
  const joinNo = G.pub.players.reduce((m, p) => Math.max(m, p.joinNo), 0) + 1;
  G.pub.players.push({ id, name: nm, joinNo, alive: true, ready: false, seenRole: false, revealed: null, out: null });
  publicLog(G, `${nm} joined.`);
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

// ───────────────────────── Checklist (counts only — no identities) ─────────────────────────
// What the blind GM sees: how many of the living have finished, never who or what.
function nightDone(G, id) {
  const n = G.sec.night;
  if (!n) return false;
  if (isMafia(G, id) && n.killAllowed) return !!n.agreed;
  return !!n.done[id];
}
function checklist(G) {
  const living = alive(G);
  const c = { alive: living.length, total: G.pub.players.length };
  switch (G.pub.phase) {
    case 'LOBBY': c.ready = G.pub.players.filter((p) => p.ready).length; break;
    case 'INTRO': c.seen = G.pub.players.filter((p) => p.seenRole).length; break;
    case 'NIGHT': c.done = living.filter((p) => nightDone(G, p.id)).length; break;
    case 'NOMINATION': c.nominated = living.filter((p) => G.sec.nominations[p.id]).length; break;
    case 'VOTING': c.voted = living.filter((p) => G.sec.votes[p.id]).length; break;
    default: break;
  }
  return c;
}

// ───────────────────────── Phase transitions ─────────────────────────
// The GM's "Next" only REQUESTS a transition. `seq` makes it idempotent: a repeated or stale click is ignored.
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

// Things the GM should confirm before advancing (not secrets: counts and rule warnings only).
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
  if (G.pub.phase === 'VOTING' && c.voted < c.alive) w.push(`${c.alive - c.voted} of ${c.alive} players haven't voted. Missing votes count as no vote.`);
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
    pub.nominations = {}; pub.ballot = []; pub.votesIn = 0; pub.tally = null; pub.revote = false; pub.inRevote = false;
    G.sec.nominations = {}; G.sec.votes = {};
    const rs = RULESETS[pub.ruleset];
    G.sec.night = { round: pub.round, killAllowed: pub.round > 1 || rs.firstNightKill, picks: {}, done: {}, agreed: null };
    if (pub.phase === 'NOMINATION') publicLog(G, 'No one stood trial. Night falls.');
  }
  if (to === 'DAWN') fx = resolveNight(G);
  if (to === 'DISCUSSION') publicLog(G, `Day ${pub.round}: discussion is open.`);
  if (to === 'NOMINATION') { pub.nominations = {}; G.sec.nominations = {}; publicLog(G, 'Nominations are open.'); }
  if (to === 'VOTING') {
    pub.inRevote = pub.phase === 'ELIMINATION'; // a second vote between tied names
    if (!pub.inRevote) pub.ballot = qualified(G);
    pub.revote = false;
    G.sec.votes = {}; pub.votesIn = 0; pub.tally = null;
    publicLog(G, `Voting is open: ${pub.ballot.map((id) => P(G, id).name).join(', ')}.`);
  }
  if (to === 'ELIMINATION') fx = tallyVotes(G);
  if (to === 'GAME_OVER') fx = finish(G);
  pub.phase = to;
  if (to !== 'DAWN' && to !== 'ELIMINATION' && to !== 'GAME_OVER') {
    setScene(G, to, { round: pub.round, threshold: pub.config.nominationThreshold, revote: pub.inRevote });
  }
  startTimer(G);
  return fx;
}

function dealRoles(G) {
  const n = G.pub.players.length;
  const { counts } = buildDeck(G.pub.config, n);
  const deck = [];
  for (const [id, k] of Object.entries(counts)) for (let i = 0; i < k; i++) deck.push(id);
  shuffle(deck);
  G.pub.players.forEach((p, i) => { G.sec.roles[p.id] = deck[i]; p.seenRole = false; p.ready = false; });
  G.pub.deck = counts; // the composition is public; who holds what is not
  publicLog(G, `Roles are dealt: ${describeDeck(counts)}.`);
  audit(G, 'Roles dealt by the server (assignments not visible to the host)');
}
const describeDeck = (c) => Object.entries(c).filter(([, k]) => k).map(([id, k]) => `${k} ${ROLES[id].name}${k > 1 ? 's' : ''}`).join(', ');

// What an elimination makes public, according to the reveal mode.
function reveal(G, id) {
  const role = ROLES[roleOf(G, id)];
  const mode = G.pub.config.revealMode;
  if (mode === 'full') return { role: role.id, roleName: role.name, faction: role.faction };
  if (mode === 'faction') return { faction: role.faction };
  return null;
}
const revealText = (r) => (!r ? '' : r.roleName ? `the ${r.roleName}` : r.faction === 'mafia' ? 'one of the Mafia' : 'a member of the town');

function eliminate(G, id, how) {
  const p = P(G, id);
  p.alive = false; p.out = how; p.revealed = reveal(G, id);
  return p;
}

function resolveNight(G) {
  const n = G.sec.night;
  const living = alive(G);
  // 1. Protection (priority 10)
  const protectedIds = new Set();
  for (const p of living) if (roleOf(G, p.id) === 'nurse' && n.picks[p.id]) {
    protectedIds.add(n.picks[p.id]);
    G.sec.nurseLast[p.id] = n.picks[p.id];
  }
  // 2. Investigations (priority 20) — private results only
  for (const p of living) if (roleOf(G, p.id) === 'detective' && n.picks[p.id]) {
    const t = P(G, n.picks[p.id]);
    privately(G, p.id, `Night ${n.round}: ${t.name} is ${isMafia(G, t.id) ? 'MAFIA' : 'not Mafia'}.`);
  }
  // 3. Mafia kill (priority 30): only when every living Mafioso agreed on one target
  let victim = null;
  if (n.killAllowed && n.agreed) {
    if (protectedIds.has(n.agreed)) audit(G, 'A night attack was prevented');
    else victim = eliminate(G, n.agreed, 'night');
  }
  for (const p of living) if (isMafia(G, p.id) && n.killAllowed && !n.agreed) privately(G, p.id, `Night ${n.round}: your family did not agree, so nobody was attacked.`);
  G.sec.night = null;
  const rt = victim ? revealText(victim.revealed) : '';
  publicLog(G, victim ? `${victim.name} was found at dawn${rt ? ` (${rt})` : ''}.` : 'Nobody died in the night.', victim ? 'death' : 'info');
  setScene(G, 'DAWN', { victim: victim && victim.name, revealText: rt });
  checkVictory(G);
  return { type: 'dawn', victim: victim ? { id: victim.id, name: victim.name, revealed: victim.revealed } : null, gameOver: !!G.pub.outcome };
}

function qualified(G) {
  return Object.entries(G.pub.nominations).filter(([id, k]) => k >= G.pub.config.nominationThreshold && P(G, id) && P(G, id).alive).map(([id]) => id);
}

function tallyVotes(G) {
  const counts = {};
  let abstain = 0;
  for (const id of G.pub.ballot) counts[id] = 0;
  for (const p of alive(G)) {
    const v = G.sec.votes[p.id];
    if (v === 'abstain') abstain++;
    else if (v && v in counts) counts[v]++;
  }
  const top = Math.max(0, ...Object.values(counts));
  const leaders = Object.keys(counts).filter((id) => counts[id] === top && top > 0);
  let victim = null, reason = '';
  G.pub.revote = false;
  if (leaders.length === 1) victim = eliminate(G, leaders[0], 'vote');
  else if (leaders.length > 1 && G.pub.config.tieRule === 'revote' && !G.pub.inRevote) {
    G.pub.revote = true; G.pub.ballot = leaders; reason = 'A tie. The tied names go to a second vote.';
  } else reason = top === 0 ? 'Nobody received a vote.' : 'A tie. Nobody is eliminated today.';
  G.pub.tally = { counts, abstain, result: victim ? victim.id : null, tie: leaders.length > 1 };
  const rt = victim ? revealText(victim.revealed) : '';
  publicLog(G, victim ? `The town voted out ${victim.name}${rt ? ` (${rt})` : ''}.` : reason, victim ? 'death' : 'info');
  setScene(G, 'ELIMINATION', { victim: victim && victim.name, revealText: rt, reason });
  if (victim) checkVictory(G);
  return { type: 'verdict', victim: victim ? { id: victim.id, name: victim.name, revealed: victim.revealed } : null, tally: G.pub.config.tallyDisplay === 'counts' ? G.pub.tally : null, gameOver: !!G.pub.outcome };
}

function checkVictory(G) {
  const living = alive(G);
  const mafia = living.filter((p) => isMafia(G, p.id)).length;
  const others = living.length - mafia;
  if (mafia === 0) G.pub.outcome = { winner: 'town', reason: 'No Mafia remain.' };
  else if (mafia >= others) G.pub.outcome = { winner: 'mafia', reason: 'The Mafia equal or outnumber the town.' };
  return G.pub.outcome;
}

function finish(G) {
  if (!G.pub.outcome) G.pub.outcome = { winner: null, reason: 'The host ended the game.' };
  // Post-game reveal: once the game is over, every role becomes public.
  for (const p of G.pub.players) {
    const r = ROLES[roleOf(G, p.id)];
    if (r) p.revealed = { role: r.id, roleName: r.name, faction: r.faction };
  }
  G.pub.timer = { endsAt: null, remaining: null, total: 0 };
  G.pub.paused = false;
  if (G.pub.outcome.winner) setScene(G, 'GAME_OVER', { winner: G.pub.outcome.winner });
  else G.pub.narration = { scene: 'GAME_OVER', title: 'Case closed', text: 'The host ended the game. Here is who everyone really was.', n: G.pub.narration.n + 1 };
  publicLog(G, G.pub.outcome.winner ? `Game over: ${G.pub.outcome.winner === 'town' ? 'the town' : 'the Mafia'} wins.` : 'The host ended the game.', 'end');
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

// Exceptional case: a player leaves mid-game. Treated as an elimination (reveal mode applies), with audit.
function playerLeft(G, id) {
  const p = P(G, id);
  if (!p || !p.alive) return { error: 'That player is not in play.' };
  if (G.pub.phase === 'LOBBY' || G.pub.phase === 'GAME_OVER') return { error: 'Not during a game.' };
  eliminate(G, id, 'left');
  if (G.sec.night) recomputeAgreement(G);
  delete G.sec.votes[id]; delete G.sec.nominations[id];
  const rt = revealText(p.revealed);
  publicLog(G, `${p.name} left the game${rt ? ` (${rt})` : ''}.`, 'death');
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

function nightTargets(G, id) {
  const role = ROLES[roleOf(G, id)];
  const n = G.sec.night;
  if (!role || !n) return [];
  const living = alive(G);
  if (role.id === 'mafioso') return n.killAllowed ? living.filter((p) => !isMafia(G, p.id)).map((p) => p.id) : [];
  if (role.id === 'detective') return (n.round === 1 && !G.pub.config.detectiveFirstNight) ? [] : living.filter((p) => p.id !== id).map((p) => p.id);
  if (role.id === 'nurse') {
    return living.filter((p) => (G.pub.config.nurseSelf || p.id !== id) && (G.pub.config.nurseRepeat || G.sec.nurseLast[id] !== p.id)).map((p) => p.id);
  }
  return living.filter((p) => p.id !== id).map((p) => p.id); // bystander: private suspicion note
}

function recomputeAgreement(G) {
  const n = G.sec.night;
  const fam = alive(G).filter((p) => isMafia(G, p.id));
  const picks = fam.map((p) => n.picks[p.id]);
  n.agreed = fam.length && picks.every((t) => t && t === picks[0]) ? picks[0] : null;
}

function nightAction(G, id, target) {
  const err = requireAlive(G, id);
  if (err) return { error: err };
  if (G.pub.phase !== 'NIGHT' || !G.sec.night) return { error: 'It is not night.' };
  const n = G.sec.night;
  const role = roleOf(G, id);
  const targets = nightTargets(G, id);
  if (target == null || target === 'none') {
    // Acts with no target: the Mafia on the first night, a Detective on a no-investigation first night.
    if (targets.length) return { error: 'Choose someone.' };
    n.done[id] = true;
    return { ok: true };
  }
  if (!targets.includes(target)) return { error: 'You can’t choose that person tonight.' };
  if (role === 'mafioso') {
    if (n.agreed) return { error: 'Your family has already agreed. The choice is locked.' };
    n.picks[id] = target; n.done[id] = true;
    recomputeAgreement(G);
    return { ok: true, team: true };
  }
  if (n.done[id]) {
    if (n.picks[id] === target) return { ok: true, duplicate: true };
    return { error: 'Your choice is locked for tonight.' };
  }
  n.picks[id] = target; n.done[id] = true;
  if (role === 'bystander') privately(G, id, `Night ${n.round}: you noted ${P(G, target).name} as a suspect.`);
  if (role === 'nurse') privately(G, id, `Night ${n.round}: you protected ${P(G, target).name}.`);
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
  if (target === 'abstain' && !G.pub.config.allowAbstain) return { error: 'Abstaining is off for this game.' };
  if (target !== 'abstain' && !G.pub.ballot.includes(target)) return { error: 'That person is not on the ballot.' };
  if (G.sec.votes[id]) return G.sec.votes[id] === target ? { ok: true, duplicate: true } : { error: 'Your vote is locked and can’t be changed.' };
  G.sec.votes[id] = target;
  G.pub.votesIn = Object.keys(G.sec.votes).length;
  return { ok: true };
}

// Host edits to public narration only; it can't see or reference private data.
function narrate(G, { title, text }) {
  if (G.pub.phase === 'GAME_OVER' && !text) return { error: 'Nothing to edit.' };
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
const roleCard = (id) => {
  const r = ROLES[id];
  return r && { id: r.id, name: r.name, faction: r.faction, category: r.category, summary: r.summary, note: r.note || null };
};
function publicPlayers(G, connected) {
  return G.pub.players.map((p) => ({ id: p.id, name: p.name, alive: p.alive, out: p.out, revealed: p.revealed, ready: p.ready, seenRole: p.seenRole, online: connected ? !!connected(p.id) : undefined }));
}
function tallyFor(G) {
  if (!G.pub.tally) return null;
  return G.pub.config.tallyDisplay === 'counts' ? G.pub.tally : { result: G.pub.tally.result, tie: G.pub.tally.tie };
}
function common(G) {
  const p = G.pub;
  return {
    code: p.code, title: p.title, mode: p.mode, ruleset: RULESETS[p.ruleset].label, phase: p.phase, round: p.round, seq: p.seq,
    paused: p.paused, timer: p.timer, narration: p.narration, deck: p.deck, ballot: p.ballot, votesIn: p.votesIn,
    nominations: p.phase === 'NOMINATION' || p.phase === 'VOTING' ? p.nominations : {},
    threshold: p.config.nominationThreshold, tally: tallyFor(G), revote: p.revote, outcome: p.outcome,
    log: p.log.slice(-40), serverNow: now(),
    rules: { revealMode: p.config.revealMode, tieRule: p.config.tieRule, allowAbstain: p.config.allowAbstain, city: p.config.city },
  };
}
function displayView(G, connected) {
  return { ...common(G), players: publicPlayers(G, connected).map(({ ready, seenRole, ...x }) => x), check: checklist(G) };
}
function hostView(G, connected) {
  const next = nextPhaseOf(G);
  const pw = G.pub.phase === 'GAME_OVER' ? { blockers: [], warnings: [] } : pendingWarnings(G);
  return {
    ...common(G), players: publicPlayers(G, connected), check: checklist(G), config: G.pub.config,
    next, blockers: pw.blockers, warnings: pw.warnings,
    deckPreview: G.pub.phase === 'LOBBY' ? buildDeck(G.pub.config, G.pub.players.length) : null,
    audit: G.sec.audit.slice(-30), // audit entries are written without secrets
    presets: Object.fromEntries(Object.entries(PRESETS).map(([k, v]) => [k, { label: v.label, blurb: v.blurb || '', disabled: v.disabled || '', min: v.min, max: v.max }])),
    catalog: Object.values(ROLES).map((r) => ({ id: r.id, name: r.name, status: r.status, summary: r.summary })),
  };
}
function playerView(G, id, connected) {
  const me = P(G, id);
  const base = { ...common(G), players: publicPlayers(G, connected).map(({ ready, seenRole, online, ...x }) => x) };
  if (!me) return { ...base, me: null };
  const roleId = G.sec.roles[id];
  const out = { id, name: me.name, alive: me.alive, ready: me.ready, seenRole: me.seenRole, role: roleCard(roleId), team: null, night: null, nomination: null, vote: null };
  if (roleId && isMafia(G, id)) out.team = G.pub.players.filter((p) => p.id !== id && isMafia(G, p.id)).map((p) => ({ id: p.id, name: p.name, alive: p.alive }));
  if (G.pub.phase === 'NIGHT' && G.sec.night && me.alive) {
    const n = G.sec.night;
    const kind = ROLES[roleId].ability.kind;
    out.night = { kind, targets: nightTargets(G, id), pick: n.picks[id] || null, done: nightDone(G, id), round: n.round, killAllowed: n.killAllowed };
    if (kind === 'team_kill') {
      out.night.teamPicks = alive(G).filter((p) => isMafia(G, p.id) && p.id !== id).map((p) => ({ id: p.id, name: p.name, pick: n.picks[p.id] || null }));
      out.night.agreed = n.agreed;
    }
  }
  if (G.pub.phase === 'NOMINATION' && me.alive) out.nomination = { mine: G.sec.nominations[id] || null };
  if (G.pub.phase === 'VOTING' && me.alive) out.vote = { mine: G.sec.votes[id] || null };
  out.history = (G.sec.private[id] || []).slice(-30);
  return { ...base, me: out };
}

module.exports = {
  PHASES, DEFAULT_CONFIG, validateConfig, buildDeck, createGame, addPlayer, removeFromLobby, configure,
  advance, pause, resume, extend, narrate, replay, endGame, playerLeft, setReady, seenRole, nightAction, nominate, vote,
  checklist, hostView, displayView, playerView, nextPhaseOf, scene,
};
