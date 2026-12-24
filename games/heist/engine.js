'use strict';
// Word Heist: two crews race to crack their own vault boxes on a 5×5 board of words.
// Each crew has one Planner who sees the key and gives one-word clues; the rest of the crew guesses.
// Pure game logic: no I/O. The key (which box belongs to whom) lives only in G.board[].k and is sent
// to Planners only (and to everyone once the game is over).

const crypto = require('crypto');
const { PACKS } = require('./words');

const TEAMS = ['coral', 'teal'];
const TEAM_NAME = { coral: 'Coral crew', teal: 'Teal crew' };
const other = (t) => (t === 'coral' ? 'teal' : 'coral');
const MAX_PLAYERS = 40;
const MAX_NAME = 20;
const TIMERS = [0, 60, 90, 120, 180, 240];
const UNLIMITED = 99;

const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const norm = (w) => String(w || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

function customWords(text) {
  return [...new Set(String(text || '').split(/[\n,;]+/).map((w) => clean(w, 24).toLowerCase()).filter(Boolean))].slice(0, 400);
}

function validateSettings(s = {}, prev = {}) {
  const out = { ...{ pack: 'everyday', timer: 0, custom: '' }, ...prev };
  if (s.pack !== undefined && (PACKS[s.pack] || s.pack === 'custom')) out.pack = s.pack;
  if (s.timer !== undefined && TIMERS.includes(Number(s.timer))) out.timer = Number(s.timer);
  if (s.custom !== undefined) out.custom = String(s.custom).slice(0, 6000);
  return out;
}

function createGame({ code, title, settings }) {
  return {
    code, title: clean(title, 40) || 'Word Heist', createdAt: Date.now(),
    phase: 'LOBBY', settings: validateSettings(settings), round: 0,
    players: [], board: [], start: null, turn: null, stage: null, clue: null, left: 0, guessed: 0,
    picks: {}, log: [], winner: null, reason: '', endsAt: null, score: { coral: 0, teal: 0 }, n: 0,
  };
}

const P = (G, id) => G.players.find((p) => p.id === id);
const crew = (G, t) => G.players.filter((p) => p.team === t);
const plannerOf = (G, t) => G.players.find((p) => p.team === t && p.planner);
const leftFor = (G, t) => G.board.filter((c) => c.k === t && !c.open).length;
const bump = (G) => { G.n++; return { ok: true }; };

function addPlayer(G, { id, name }) {
  const nm = clean(name, MAX_NAME);
  if (!nm) return { error: 'Enter your name.' };
  if (G.players.length >= MAX_PLAYERS) return { error: 'This room is full.' };
  if (G.players.some((p) => p.name.toLowerCase() === nm.toLowerCase())) return { error: `Someone is already called ${nm}. Add an initial.` };
  // Late joiners go to the smaller crew so they can play straight away.
  const team = G.phase === 'LOBBY' ? null : crew(G, 'coral').length <= crew(G, 'teal').length ? 'coral' : 'teal';
  G.players.push({ id, name: nm, team, planner: false });
  return bump(G);
}

function removePlayer(G, id) {
  const p = P(G, id);
  if (!p) return { error: 'No such player.' };
  G.players = G.players.filter((x) => x !== p);
  for (const k of Object.keys(G.picks)) if (G.picks[k] === id) delete G.picks[k];
  return bump(G);
}

const canReseat = (G) => G.phase !== 'PLAY';
function setTeam(G, id, team) {
  const p = P(G, id);
  if (!p) return { error: 'No such player.' };
  if (!TEAMS.includes(team)) return { error: 'Pick a crew.' };
  if (!canReseat(G) && p.team) return { error: 'Crews are locked until this game ends.' };
  if (p.team !== team) p.planner = false;
  p.team = team;
  return bump(G);
}
function setPlanner(G, id, on, { force = false } = {}) {
  const p = P(G, id);
  if (!p) return { error: 'No such player.' };
  if (!canReseat(G)) return { error: 'Planners are locked until this game ends.' };
  if (!p.team) return { error: 'Join a crew first.' };
  if (on) {
    const cur = plannerOf(G, p.team);
    if (cur && cur !== p && !force) return { error: `${cur.name} is already the ${TEAM_NAME[p.team]} Planner.` };
    if (cur) cur.planner = false;
  }
  p.planner = !!on;
  return bump(G);
}
function shuffleCrews(G) {
  if (!canReseat(G)) return { error: 'Crews are locked until this game ends.' };
  const all = shuffle(G.players);
  all.forEach((p, i) => { p.team = TEAMS[i % 2]; p.planner = false; });
  return bump(G);
}
function setSettings(G, s) {
  if (G.phase === 'PLAY') return { error: 'Settings lock while a game is running.' };
  G.settings = validateSettings(s, G.settings);
  if (s.title !== undefined) G.title = clean(s.title, 40) || G.title;
  return bump(G);
}

function wordPool(G) {
  return G.settings.pack === 'custom' ? customWords(G.settings.custom) : PACKS[G.settings.pack].words;
}

// Start (or restart) a game. Each crew needs a Planner and at least one guesser.
function startGame(G, now = Date.now()) {
  if (G.phase === 'PLAY') return { error: 'A game is already running.' };
  for (const t of TEAMS) {
    const c = crew(G, t);
    if (c.length < 2) return { error: `The ${TEAM_NAME[t]} needs at least 2 players.` };
    if (!plannerOf(G, t)) {
      // Rotate: whoever has planned least recently takes it.
      const next = c.slice().sort((a, b) => (a.planned || 0) - (b.planned || 0))[0];
      next.planner = true;
    }
  }
  const pool = wordPool(G);
  if (pool.length < 25) return { error: `Custom words: add at least 25 different words (you have ${pool.length}).` };
  const words = shuffle(pool).slice(0, 25);
  const first = TEAMS[crypto.randomInt(2)];
  const keys = shuffle([...Array(9).fill(first), ...Array(8).fill(other(first)), ...Array(7).fill('neutral'), 'alarm']);
  G.board = words.map((w, i) => ({ w, k: keys[i], open: false, by: null }));
  G.round++;
  for (const t of TEAMS) { const pl = plannerOf(G, t); pl.planned = G.round; }
  Object.assign(G, { phase: 'PLAY', start: first, turn: first, stage: 'clue', clue: null, left: 0, guessed: 0, picks: {}, log: [], winner: null, reason: '' });
  G.endsAt = G.settings.timer ? now + G.settings.timer * 1000 : null;
  return bump(G);
}

function endTurn(G, now = Date.now(), why = '') {
  if (G.phase !== 'PLAY') return { error: 'No game is running.' };
  if (G.log.length && why) G.log[G.log.length - 1].end = why;
  Object.assign(G, { turn: other(G.turn), stage: 'clue', clue: null, left: 0, guessed: 0, picks: {} });
  G.endsAt = G.settings.timer ? now + G.settings.timer * 1000 : null;
  return bump(G);
}

function finish(G, winner, reason) {
  Object.assign(G, { phase: 'OVER', winner, reason, stage: null, picks: {}, endsAt: null });
  if (winner) G.score[winner]++;
  return bump(G);
}

// A clue is one word (hyphens allowed) that is not a word on the board, and doesn't contain one.
function checkClue(G, word) {
  const w = clean(word, 24);
  if (!w) return { error: 'Type a one-word clue.' };
  if (/\s/.test(w)) return { error: 'Clues are one word. Use a hyphen for compounds (e.g. ice-cream).' };
  if (!/^[\p{L}\p{N}][\p{L}\p{N}'’-]*$/u.test(w)) return { error: 'Letters, numbers and hyphens only.' };
  const n = norm(w);
  for (const c of G.board) {
    if (c.open) continue;
    const b = norm(c.w);
    if (n === b || (b.length >= 3 && n.includes(b)) || (n.length >= 3 && b.includes(n))) return { error: `“${w}” is too close to “${c.w}” on the board.` };
  }
  return { ok: true, word: w };
}

function giveClue(G, id, word, count, now = Date.now()) {
  const p = P(G, id);
  if (G.phase !== 'PLAY' || G.stage !== 'clue') return { error: 'It is not time for a clue.' };
  if (!p || !p.planner || p.team !== G.turn) return { error: 'Only the Planner whose turn it is can give a clue.' };
  const c = checkClue(G, word);
  if (c.error) return c;
  const unl = count === 'any' || count === UNLIMITED;
  const n = unl ? UNLIMITED : Math.floor(Number(count));
  if (!unl && !(n >= 0 && n <= 9)) return { error: 'The number is 0–9, or “any”.' };
  G.clue = { word: c.word, n, team: G.turn };
  G.left = n === 0 || n === UNLIMITED ? UNLIMITED : n + 1; // one bonus guess, the usual house rule
  G.guessed = 0;
  G.stage = 'guess';
  G.log.push({ team: G.turn, word: c.word, n, picks: [] });
  if (G.settings.timer) G.endsAt = now + G.settings.timer * 1000;
  return bump(G);
}

const isGuesser = (G, p) => p && p.team === G.turn && !p.planner;
function pick(G, id, idx) {
  const p = P(G, id);
  if (G.phase !== 'PLAY' || G.stage !== 'guess') return { error: 'Wait for your Planner’s clue.' };
  if (!isGuesser(G, p)) return { error: 'It is not your crew’s turn to guess.' };
  if (idx === null) { delete G.picks[id]; return bump(G); }
  const c = G.board[idx];
  if (!c || c.open) return { error: 'That box is already open.' };
  if (G.picks[id] === idx) delete G.picks[id]; else G.picks[id] = idx;
  return bump(G);
}

function open(G, id, idx, now = Date.now()) {
  const p = P(G, id);
  if (G.phase !== 'PLAY' || G.stage !== 'guess') return { error: 'Wait for your Planner’s clue.' };
  if (!isGuesser(G, p)) return { error: 'It is not your crew’s turn to guess.' };
  const c = G.board[Number(idx)];
  if (!c || c.open) return { error: 'That box is already open.' };
  c.open = true; c.by = G.turn;
  G.picks = {};
  G.guessed++;
  const entry = G.log[G.log.length - 1];
  if (entry) entry.picks.push({ w: c.w, k: c.k, by: p.name });
  const t = G.turn;
  if (c.k === 'alarm') return Object.assign(finish(G, other(t), `${TEAM_NAME[t]} opened the alarm box (“${c.w}”).`), { result: 'alarm', key: c.k });
  if (!leftFor(G, t)) return Object.assign(finish(G, t, `${TEAM_NAME[t]} cracked every one of their boxes.`), { result: 'win', key: c.k });
  if (!leftFor(G, other(t))) return Object.assign(finish(G, other(t), `${TEAM_NAME[t]} opened the last ${TEAM_NAME[other(t)]} box for them.`), { result: 'gift', key: c.k });
  if (c.k === t) {
    if (G.left !== UNLIMITED && --G.left <= 0) { endTurn(G, now, 'out of guesses'); return { ok: true, result: 'hit', key: c.k, turnOver: true }; }
    return Object.assign(bump(G), { result: 'hit', key: c.k });
  }
  endTurn(G, now, c.k === 'neutral' ? 'empty box' : 'rival box');
  return { ok: true, result: c.k === 'neutral' ? 'empty' : 'rival', key: c.k, turnOver: true };
}

function stopGuessing(G, id, now = Date.now()) {
  const p = P(G, id);
  if (G.phase !== 'PLAY' || G.stage !== 'guess') return { error: 'Nothing to stop.' };
  if (!isGuesser(G, p)) return { error: 'It is not your crew’s turn.' };
  if (!G.guessed) return { error: 'Open at least one box first.' };
  return endTurn(G, now, 'stopped');
}

// Timer expiry: the turn passes. Returns true when something changed.
function tick(G, now = Date.now()) {
  if (G.phase !== 'PLAY' || !G.endsAt || now < G.endsAt) return false;
  endTurn(G, now, 'time ran out');
  return true;
}

function toLobby(G) {
  if (G.phase === 'PLAY') return { error: 'End the game first.' };
  Object.assign(G, { phase: 'LOBBY', board: [], turn: null, stage: null, clue: null, picks: {}, log: [], winner: null, reason: '', endsAt: null });
  return bump(G);
}

function abandon(G) {
  if (G.phase !== 'PLAY') return { error: 'No game is running.' };
  return finish(G, null, 'The host ended the game.');
}

// ── Views ──
function boardView(G, withKey) {
  const reveal = withKey || G.phase === 'OVER';
  return G.board.map((c) => ({ w: c.w, open: c.open, k: c.open || reveal ? c.k : null }));
}
function publicView(G) {
  const name = (id) => (P(G, id) || {}).name;
  const picks = {};
  for (const [pid, idx] of Object.entries(G.picks)) (picks[idx] = picks[idx] || []).push(name(pid));
  return {
    code: G.code, title: G.title, phase: G.phase, round: G.round, settings: { pack: G.settings.pack, timer: G.settings.timer },
    players: G.players.map((p) => ({ id: p.id, name: p.name, team: p.team, planner: p.planner })),
    board: boardView(G, false), turn: G.turn, start: G.start, stage: G.stage, clue: G.clue, left: G.left, guessed: G.guessed,
    remaining: G.board.length ? { coral: leftFor(G, 'coral'), teal: leftFor(G, 'teal') } : null,
    picks, log: G.log, winner: G.winner, reason: G.reason, endsAt: G.endsAt, score: G.score, n: G.n,
  };
}
function hostView(G) {
  return { ...publicView(G), custom: G.settings.custom, packs: Object.fromEntries(Object.entries(PACKS).map(([k, v]) => [k, v.label])) };
}
function playerView(G, id) {
  const p = P(G, id);
  const v = publicView(G);
  if (!p) return { ...v, me: null };
  if (p.planner && G.phase === 'PLAY') v.board = boardView(G, true);
  v.me = { id: p.id, name: p.name, team: p.team, planner: p.planner, myPick: G.picks[id] ?? null };
  return v;
}

module.exports = {
  TEAMS, TEAM_NAME, UNLIMITED, TIMERS, PACKS,
  createGame, validateSettings, addPlayer, removePlayer, setTeam, setPlanner, shuffleCrews, setSettings,
  startGame, toLobby, giveClue, pick, open, stopGuessing, endTurn, tick, abandon, checkClue,
  publicView, hostView, playerView,
};
