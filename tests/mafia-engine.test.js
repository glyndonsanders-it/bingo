'use strict';
// Unit tests for the Mafia engine (node --test tests/mafia-engine.test.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../games/mafia/engine');

function game(n = 6, config = {}) {
  const G = E.createGame({ code: 'TEST1', title: 'Test', mode: 'moderator_only', config: { preset: 'custom', custom: { mafioso: 1, detective: 1, nurse: 1 }, ...config } });
  for (let i = 0; i < n; i++) E.addPlayer(G, { id: 'p' + i, name: 'Player ' + i });
  return G;
}
const go = (G, force = true) => { const r = E.advance(G, { seq: G.pub.seq, force }); assert.ok(r.ok, JSON.stringify(r)); return r; };
const byRole = (G, role) => G.pub.players.filter((p) => G.sec.roles[p.id] === role).map((p) => p.id);
const town = (G) => G.pub.players.filter((p) => G.sec.roles[p.id] !== 'mafioso').map((p) => p.id);
function finishNight(G) {
  for (const p of G.pub.players.filter((x) => x.alive)) {
    const v = E.playerView(G, p.id);
    if (v.me.night.done || v.me.night.pick) continue;
    const t = v.me.night.targets;
    E.nightAction(G, p.id, t.length ? t[0] : null);
  }
}
const toNight = (G) => { go(G); go(G); assert.equal(G.pub.phase, 'NIGHT'); };

test('deck validation rejects impossible decks and never silently fixes them', () => {
  assert.match(E.buildDeck({ preset: 'custom', custom: { mafioso: 3, detective: 0, nurse: 0 } }, 6).errors.join(), /win at once/);
  assert.match(E.buildDeck({ preset: 'custom', custom: { mafioso: 2, detective: 2, nurse: 2 } }, 5).errors.join(), /special roles/);
  assert.match(E.buildDeck({ preset: 'standard' }, 3).errors.join(), /At least 4/);
  const d = E.buildDeck({ preset: 'standard' }, 12);
  assert.deepEqual(d.counts, { mafioso: 3, detective: 1, nurse: 1, bystander: 7 });
  assert.equal(d.errors.length, 0);
});

test('lobby blocks start with too few players; deals every player exactly one role', () => {
  const G = game(3);
  const r = E.advance(G, { seq: G.pub.seq, force: true });
  assert.ok(r.error);
  E.addPlayer(G, { id: 'p9', name: 'Nine' });
  E.addPlayer(G, { id: 'p8', name: 'Eight' });
  go(G);
  assert.equal(G.pub.phase, 'INTRO');
  assert.equal(Object.keys(G.sec.roles).length, 5);
  assert.equal(byRole(G, 'mafioso').length, 1);
  assert.deepEqual(G.pub.deck, { mafioso: 1, detective: 1, nurse: 1, bystander: 2 });
});

test('advance is idempotent: a stale or repeated seq is ignored', () => {
  const G = game(6);
  const seq = G.pub.seq;
  go(G);
  const again = E.advance(G, { seq, force: true });
  assert.equal(again.stale, true);
  assert.equal(G.pub.phase, 'INTRO');
});

test('unconfirmed advance returns warnings (counts only) instead of moving', () => {
  const G = game(6);
  const r = E.advance(G, { seq: G.pub.seq });
  assert.equal(r.needsConfirm, true);
  assert.match(r.warnings[0], /not ready/);
  assert.equal(G.pub.phase, 'LOBBY');
});

test('first night produces no Mafia kill', () => {
  const G = game(6);
  toNight(G);
  const m = byRole(G, 'mafioso')[0];
  assert.deepEqual(E.playerView(G, m).me.night.targets, []);
  assert.ok(E.nightAction(G, m, town(G)[0]).error);
  finishNight(G);
  go(G);
  assert.equal(G.pub.phase, 'DAWN');
  assert.equal(G.pub.players.filter((p) => !p.alive).length, 0);
});

test('night 2: agreed Mafia kill happens; Nurse protection saves; ineligible players cannot act', () => {
  const G = game(7, { custom: { mafioso: 2, detective: 1, nurse: 1 } });
  toNight(G); finishNight(G); go(G); // dawn 1
  go(G); go(G); // discussion, nomination
  go(G); // no nominees -> night 2
  assert.equal(G.pub.phase, 'NIGHT'); assert.equal(G.pub.round, 2);
  const [m1, m2] = byRole(G, 'mafioso');
  const nurse = byRole(G, 'nurse')[0];
  const victim = town(G).find((id) => id !== nurse);
  assert.ok(E.nightAction(G, m1, m2).error, 'Mafia cannot target Mafia');
  E.nightAction(G, m1, victim);
  assert.equal(E.playerView(G, m2).me.night.teamPicks[0].pick, victim, 'teammate sees the pick');
  assert.equal(E.checklist(G).done < E.checklist(G).alive, true);
  E.nightAction(G, m2, victim);
  assert.ok(E.nightAction(G, m1, nurse).error, 'agreement locks the choice');
  E.nightAction(G, nurse, nurse); // protects herself, not the victim
  finishNight(G);
  go(G);
  assert.equal(G.pub.players.find((p) => p.id === victim).alive, false);
  assert.equal(G.pub.players.find((p) => p.id === victim).out, 'night');

  // Night 3 with protection on the target
  go(G); go(G); go(G);
  const v2 = town(G).find((id) => id !== nurse && G.pub.players.find((p) => p.id === id).alive);
  const fam = byRole(G, 'mafioso').filter((id) => G.pub.players.find((p) => p.id === id).alive);
  fam.forEach((id) => E.nightAction(G, id, v2));
  E.nightAction(G, nurse, v2);
  finishNight(G);
  go(G);
  assert.equal(G.pub.players.find((p) => p.id === v2).alive, true, 'protected player survives');
});

test('Mafia disagreement means no kill', () => {
  const G = game(7, { custom: { mafioso: 2, detective: 1, nurse: 1 } });
  toNight(G); finishNight(G); go(G); go(G); go(G); go(G);
  const [m1, m2] = byRole(G, 'mafioso');
  const t = town(G);
  E.nightAction(G, m1, t[0]); E.nightAction(G, m2, t[1]);
  finishNight(G);
  go(G);
  assert.equal(G.pub.players.filter((p) => !p.alive).length, 0);
  assert.match(G.sec.private[m1].at(-1).text, /did not agree/);
});

test('Detective result is private to the Detective', () => {
  const G = game(6);
  toNight(G);
  const d = byRole(G, 'detective')[0];
  const m = byRole(G, 'mafioso')[0];
  E.nightAction(G, d, m);
  finishNight(G); go(G);
  assert.match(E.playerView(G, d).me.history.at(-1).text, /is MAFIA/);
  for (const p of G.pub.players.filter((x) => x.id !== d)) assert.ok(!JSON.stringify(E.playerView(G, p.id)).includes('is MAFIA'));
  assert.ok(!JSON.stringify(E.hostView(G)).includes('is MAFIA'));
});

function toVoting(G, nominee) {
  go(G); go(G); // discussion, nomination
  const voters = G.pub.players.filter((p) => p.alive && p.id !== nominee);
  E.nominate(G, voters[0].id, nominee);
  go(G);
  assert.equal(G.pub.phase, 'VOTING');
}

test('votes: eliminated players cannot vote, a vote cannot be changed, plurality eliminates', () => {
  const G = game(6);
  toNight(G); finishNight(G); go(G); // dawn
  const m = byRole(G, 'mafioso')[0];
  toVoting(G, m);
  const voters = G.pub.players.filter((p) => p.alive);
  assert.ok(E.vote(G, voters[0].id, 'someone-not-on-ballot').error);
  for (const p of voters) if (p.id !== m) assert.ok(E.vote(G, p.id, m).ok);
  const changer = voters.find((p) => p.id !== m);
  assert.equal(E.vote(G, changer.id, 'abstain').error, 'Your vote is locked and can’t be changed.');
  assert.equal(E.vote(G, changer.id, m).duplicate, true, 'repeat of the same vote is harmless');
  go(G);
  assert.equal(G.pub.phase, 'ELIMINATION');
  assert.equal(G.pub.players.find((p) => p.id === m).alive, false);
  assert.equal(G.pub.outcome.winner, 'town');
  go(G);
  assert.equal(G.pub.phase, 'GAME_OVER');
  // eliminated players can't act
  assert.match(E.vote(G, m, m).error, /eliminated|not open/);
});

test('ties: "none" eliminates nobody; "revote" holds one second vote', () => {
  for (const rule of ['none', 'revote']) {
    const G = game(6, { tieRule: rule });
    toNight(G); finishNight(G); go(G);
    go(G); go(G);
    const [a, b, ...rest] = G.pub.players;
    E.nominate(G, rest[0].id, a.id); E.nominate(G, rest[1].id, b.id);
    go(G);
    E.vote(G, rest[0].id, a.id); E.vote(G, rest[1].id, b.id);
    go(G);
    assert.equal(G.pub.tally.tie, true);
    assert.equal(G.pub.players.filter((p) => !p.alive).length, 0);
    if (rule === 'none') { assert.equal(E.nextPhaseOf(G), 'NIGHT'); continue; }
    assert.equal(E.nextPhaseOf(G), 'VOTING');
    go(G);
    assert.deepEqual(G.pub.ballot.sort(), [a.id, b.id].sort());
    E.vote(G, rest[0].id, a.id); E.vote(G, rest[1].id, b.id); // tie again
    go(G);
    assert.equal(E.nextPhaseOf(G), 'NIGHT', 'only one revote');
  }
});

test('reveal modes control what an elimination makes public', () => {
  for (const [mode, check] of [['full', (r) => r.roleName], ['faction', (r) => r.faction && !r.roleName], ['none', (r) => r === null]]) {
    const G = game(6, { revealMode: mode });
    toNight(G); finishNight(G); go(G);
    const t = town(G)[0];
    toVoting(G, t);
    for (const p of G.pub.players) if (p.id !== t) E.vote(G, p.id, t);
    go(G);
    assert.ok(check(G.pub.players.find((p) => p.id === t).revealed), mode);
  }
});

test('victory: Mafia wins at parity', () => {
  const G = game(4, { custom: { mafioso: 1, detective: 0, nurse: 0 } });
  toNight(G); finishNight(G); go(G);
  const t = town(G);
  toVoting(G, t[0]);
  for (const p of G.pub.players) if (p.id !== t[0]) E.vote(G, p.id, t[0]);
  go(G);
  assert.equal(G.pub.outcome, null); // 1 mafia vs 2 town
  go(G); // night 2
  E.nightAction(G, byRole(G, 'mafioso')[0], t[1]);
  finishNight(G); go(G);
  assert.equal(G.pub.outcome.winner, 'mafia');
});

test('blind views: host and display payloads contain no secret assignments', () => {
  const G = game(8, { custom: { mafioso: 2, detective: 1, nurse: 1 } });
  toNight(G);
  const strip = (v) => { const { deck, catalog, presets, config, deckPreview, ...rest } = v; rest.log = rest.log.filter((l) => !l.text.startsWith("Roles are dealt")); return JSON.stringify(rest); };
  for (const s of [strip(E.hostView(G)), strip(E.displayView(G))]) {
    assert.ok(!/mafioso|detective|nurse|bystander/i.test(s), 'no role ids outside the public deck summary');
    assert.ok(!s.includes('"roles"') && !s.includes('"picks"') && !s.includes('"votes"') && !s.includes('"private"'));
  }
  // A player's view holds only their own role (+ teammates if Mafia)
  const d = byRole(G, 'detective')[0];
  const v = E.playerView(G, d);
  assert.equal(v.me.role.id, 'detective');
  assert.equal(v.me.team, null);
  const m = byRole(G, 'mafioso');
  assert.deepEqual(E.playerView(G, m[0]).me.team.map((x) => x.id), [m[1]]);
});

test('game over reveals every role publicly', () => {
  const G = game(5);
  toNight(G);
  E.endGame(G);
  assert.equal(G.pub.phase, 'GAME_OVER');
  assert.ok(G.pub.players.every((p) => p.revealed && p.revealed.roleName));
});

test('pause freezes the server timer; extend adds time', () => {
  const G = game(5, { discussionSec: 120 });
  toNight(G); finishNight(G); go(G); go(G);
  assert.equal(G.pub.phase, 'DISCUSSION');
  assert.ok(G.pub.timer.endsAt);
  E.pause(G);
  assert.equal(G.pub.timer.endsAt, null);
  assert.ok(G.pub.timer.remaining > 119000);
  assert.ok(E.advance(G, { seq: G.pub.seq, force: true }).error, 'cannot advance while paused');
  E.extend(G, 60);
  assert.ok(G.pub.timer.remaining > 179000);
  E.resume(G);
  assert.ok(G.pub.timer.endsAt > Date.now() + 179000);
});
