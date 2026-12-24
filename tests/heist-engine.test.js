'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../games/heist/engine');

function room(n = 6) {
  const G = E.createGame({ code: 'TEST1' });
  for (let i = 0; i < n; i++) E.addPlayer(G, { id: `p${i}`, name: `P${i}` });
  G.players.forEach((p, i) => E.setTeam(G, p.id, i % 2 ? 'teal' : 'coral'));
  return G;
}
const idxOf = (G, k) => G.board.findIndex((c) => !c.open && c.k === k);
const planner = (G, t) => G.players.find((p) => p.team === t && p.planner).id;
const guesser = (G, t) => G.players.find((p) => p.team === t && !p.planner).id;

test('start: 25 words, 9/8/7/1 split, a Planner per crew, starting crew has 9', () => {
  const G = room();
  assert.equal(E.startGame(G).ok, true);
  assert.equal(G.board.length, 25);
  const n = (k) => G.board.filter((c) => c.k === k).length;
  assert.equal(n(G.start), 9); assert.equal(n(G.start === 'coral' ? 'teal' : 'coral'), 8); assert.equal(n('neutral'), 7); assert.equal(n('alarm'), 1);
  assert.ok(planner(G, 'coral') && planner(G, 'teal'));
  assert.equal(new Set(G.board.map((c) => c.w)).size, 25);
});

test('needs 2 players per crew; custom words need 25', () => {
  const G = room(3);
  assert.match(E.startGame(G).error, /at least 2/);
  const H = room(4);
  E.setSettings(H, { pack: 'custom', custom: 'a,b,c' });
  assert.match(E.startGame(H).error, /at least 25/);
});

test('the key reaches Planners only, and everyone after the game', () => {
  const G = room(); E.startGame(G);
  const t = G.turn;
  assert.ok(E.playerView(G, planner(G, t)).board.every((c) => c.k));
  assert.ok(E.playerView(G, guesser(G, t)).board.every((c) => c.k === null));
  assert.ok(E.publicView(G).board.every((c) => c.k === null));
  assert.ok(E.hostView(G).board.every((c) => c.k === null));
  E.abandon(G);
  assert.ok(E.publicView(G).board.every((c) => c.k));
});

test('clues: only the turn Planner, one word, not a board word', () => {
  const G = room(); E.startGame(G);
  const t = G.turn, w = G.board[0].w;
  assert.match(E.giveClue(G, guesser(G, t), 'ocean', 2).error, /Only the Planner/);
  assert.match(E.giveClue(G, planner(G, t), 'two words', 2).error, /one word/);
  assert.match(E.giveClue(G, planner(G, t), w, 2).error, /too close/);
  assert.match(E.giveClue(G, planner(G, t), w + 's', 2).error, /too close/);
  assert.equal(E.giveClue(G, planner(G, t), 'zzqx', 2).ok, true);
  assert.equal(G.left, 3);
});

test('guessing: own box continues, empty passes the turn, guesses run out', () => {
  const G = room(); E.startGame(G);
  const t = G.turn, g = guesser(G, t);
  E.giveClue(G, planner(G, t), 'zzqx', 1);
  assert.match(E.open(G, guesser(G, t === 'coral' ? 'teal' : 'coral'), 0).error, /not your crew/);
  assert.match(E.stopGuessing(G, g).error, /at least one/);
  assert.equal(E.open(G, g, idxOf(G, t)).result, 'hit');
  assert.equal(G.turn, t);
  const r = E.open(G, g, idxOf(G, t));
  assert.equal(r.turnOver, true);
  assert.notEqual(G.turn, t);
  const u = G.turn;
  E.giveClue(G, planner(G, u), 'zzqy', 3);
  assert.equal(E.open(G, guesser(G, u), idxOf(G, 'neutral')).result, 'empty');
  assert.equal(G.turn, t);
});

test('the alarm loses on the spot; cracking every box wins', () => {
  const G = room(); E.startGame(G);
  const t = G.turn;
  E.giveClue(G, planner(G, t), 'zzqx', 'any');
  assert.equal(E.open(G, guesser(G, t), idxOf(G, 'alarm')).result, 'alarm');
  assert.equal(G.phase, 'OVER'); assert.notEqual(G.winner, t);
  const H = room(); E.startGame(H);
  const s = H.turn;
  E.giveClue(H, planner(H, s), 'zzqx', 'any');
  let r; while (idxOf(H, s) >= 0) r = E.open(H, guesser(H, s), idxOf(H, s));
  assert.equal(r.result, 'win'); assert.equal(H.winner, s); assert.equal(H.score[s], 1);
});

test('picks are per player and cleared on open; timer passes the turn', () => {
  const G = room(); E.setSettings(G, { timer: 60 }); E.startGame(G, 1000);
  const t = G.turn, g = guesser(G, t);
  E.giveClue(G, planner(G, t), 'zzqx', 2, 1000);
  E.pick(G, g, 3);
  assert.deepEqual(E.publicView(G).picks[3], [G.players.find((p) => p.id === g).name]);
  assert.equal(E.playerView(G, g).me.myPick, 3);
  assert.equal(E.tick(G, 1000 + 59000), false);
  assert.equal(E.tick(G, 1000 + 61000), true);
  assert.notEqual(G.turn, t);
  assert.deepEqual(G.picks, {});
});

test('crews lock during a game; late joiners join the smaller crew', () => {
  const G = room(5); E.startGame(G);
  assert.match(E.setTeam(G, 'p0', 'teal').error, /locked/);
  E.addPlayer(G, { id: 'late', name: 'Late' });
  assert.equal(G.players.find((p) => p.id === 'late').team, 'teal');
  E.abandon(G);
  assert.equal(E.setTeam(G, 'p0', 'teal').ok, true);
  assert.equal(E.toLobby(G).ok, true); assert.equal(G.board.length, 0);
});
