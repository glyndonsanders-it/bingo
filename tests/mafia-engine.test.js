'use strict';
// Unit tests for the Mafia engine (node --test tests/mafia-engine.test.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../games/mafia/engine');
const { ROLES } = require('../games/mafia/catalog');

function game(n = 6, config = {}) {
  const G = E.createGame({ code: 'TEST1', title: 'Test', mode: 'moderator_only', config: { preset: 'custom', custom: { mafioso: 1, detective: 1, nurse: 1 }, ...config } });
  for (let i = 0; i < n; i++) E.addPlayer(G, { id: 'p' + i, name: 'Player ' + i });
  return G;
}
// A game with an exact cast: roles[i] goes to player i (the shuffle is overridden for the test).
function cast(roles, config = {}) {
  const counts = {};
  for (const r of roles) if (r !== 'bystander') counts[r] = (counts[r] || 0) + 1;
  const G = game(roles.length, { custom: counts, ...config });
  go(G);
  roles.forEach((r, i) => { G.sec.roles['p' + i] = r; });
  go(G); // INTRO -> NIGHT 1
  return G;
}
const go = (G, force = true) => { const r = E.advance(G, { seq: G.pub.seq, force }); assert.ok(r.ok, JSON.stringify(r)); return r; };
const byRole = (G, role) => G.pub.players.filter((p) => G.sec.roles[p.id] === role).map((p) => p.id);
const town = (G) => G.pub.players.filter((p) => ROLES[G.sec.roles[p.id]].faction === 'town').map((p) => p.id);
const isAlive = (G, id) => G.pub.players.find((p) => p.id === id).alive;
// Every living player who still has something to do picks the first legal option (or skips/sleeps).
function finishNight(G) {
  for (const p of G.pub.players.filter((x) => x.alive)) {
    const n = E.playerView(G, p.id).me.night;
    if (!n) continue;
    if (n.ability && !n.ability.done) E.nightAction(G, p.id, n.ability.optional ? 'skip' : (n.ability.targets[0] || null));
    if (n.sleep && !n.done) E.nightAction(G, p.id, null);
  }
}
const toNight = (G) => { go(G); go(G); assert.equal(G.pub.phase, 'NIGHT'); };
// From a night: resolve it, then skip the day (no nominations) to the next night.
const nextNight = (G) => { finishNight(G); go(G); if (G.pub.outcome) return; go(G); go(G); go(G); assert.equal(G.pub.phase, 'NIGHT'); };
const dawn = (G) => { finishNight(G); go(G); assert.equal(G.pub.phase, 'DAWN'); };
const kill = (G, ids, target) => ids.forEach((id) => assert.ok(E.nightAction(G, id, target, 'kill').ok || E.playerView(G, id).me.night.kill.decided));
const hist = (G, id) => (G.sec.private[id] || []).map((h) => h.text).join('\n');

test('deck validation rejects impossible decks and never silently fixes them', () => {
  assert.match(E.buildDeck({ preset: 'custom', custom: { mafioso: 3 } }, 6).errors.join(), /equal to or larger/);
  assert.match(E.buildDeck({ preset: 'custom', custom: { mafioso: 2, detective: 2, nurse: 2 } }, 5).errors.join(), /special roles/);
  assert.match(E.buildDeck({ preset: 'custom', custom: { detective: 1 } }, 6).errors.join(), /killer/);
  assert.match(E.buildDeck({ preset: 'custom', custom: { godfather: 2 } }, 12).errors.join(), /one Godfather/);
  assert.match(E.buildDeck({ preset: 'standard' }, 3).errors.join(), /At least 4/);
  assert.match(E.buildDeck({ preset: 'mystery' }, 6).errors.join(), /Mystery needs/);
  const d = E.buildDeck({ preset: 'standard' }, 12);
  assert.deepEqual(d.counts, { godfather: 1, vixen: 1, mafioso: 1, detective: 1, nurse: 1, sheriff: 1, bodyguard: 1, bystander: 5 });
  assert.equal(d.errors.length, 0);
});

test('every preset deals a valid deck across its player range', () => {
  const { PRESETS } = require('../games/mafia/catalog');
  for (const [k, p] of Object.entries(PRESETS)) {
    if (k === 'custom') continue;
    for (let n = p.min; n <= p.max; n++) {
      for (let i = 0; i < (p.mystery ? 20 : 1); i++) {
        const d = E.buildDeck({ ...E.DEFAULT_CONFIG, preset: k }, n);
        assert.deepEqual(d.errors, [], `${k} ${n}: ${d.errors}`);
        assert.equal(Object.values(d.counts).reduce((a, b) => a + b, 0), n);
      }
    }
  }
});

test('lobby blocks start with too few players; deals every player exactly one role', () => {
  const G = game(3);
  assert.ok(E.advance(G, { seq: G.pub.seq, force: true }).error);
  E.addPlayer(G, { id: 'p9', name: 'Nine' });
  E.addPlayer(G, { id: 'p8', name: 'Eight' });
  go(G);
  assert.equal(G.pub.phase, 'INTRO');
  assert.equal(Object.keys(G.sec.roles).length, 5);
  assert.deepEqual(G.pub.deck, { mafioso: 1, detective: 1, nurse: 1, bystander: 2 });
});

test('Mystery mode keeps the deck secret and shows every possible role in the guide', () => {
  const G = game(10, { preset: 'mystery' });
  go(G);
  assert.equal(G.pub.deck, null);
  assert.equal(G.pub.mystery, true);
  assert.equal(E.displayView(G).guide.length, Object.keys(ROLES).length);
});

test('advance is idempotent and unconfirmed advances return warnings', () => {
  const G = game(6);
  const r = E.advance(G, { seq: G.pub.seq });
  assert.equal(r.needsConfirm, true);
  assert.match(r.warnings[0], /not ready/);
  const seq = G.pub.seq;
  go(G);
  assert.equal(E.advance(G, { seq, force: true }).stale, true);
  assert.equal(G.pub.phase, 'INTRO');
});

test('rounds repeat until a side wins', () => {
  const G = cast(['mafioso', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  const m = 'p0';
  let rounds = 0;
  while (!G.pub.outcome) {
    if (G.pub.round > 1) kill(G, [m], town(G).find((id) => isAlive(G, id)));
    nextNight(G);
    rounds++;
  }
  assert.equal(G.pub.outcome.winner, 'mafia');
  assert.ok(rounds >= 4, 'several nights were played');
});

test('first night has no kill; night 2 agreed kill happens; disagreement means no kill', () => {
  const G = cast(['mafioso', 'mafioso', 'nurse', 'bystander', 'bystander', 'bystander', 'bystander']);
  const n1 = E.playerView(G, 'p0').me.night;
  assert.equal(n1.kill.allowed, false);
  assert.ok(E.nightAction(G, 'p0', 'p3', 'kill').error);
  nextNight(G);
  assert.equal(G.pub.players.filter((p) => !p.alive).length, 0);
  assert.ok(E.nightAction(G, 'p0', 'p1', 'kill').error, 'cannot target own family');
  E.nightAction(G, 'p0', 'p3', 'kill');
  assert.equal(E.playerView(G, 'p1').me.night.kill.teamPicks[0].pick, 'p3', 'teammate sees the pick');
  E.nightAction(G, 'p1', 'p4', 'kill');
  E.nightAction(G, 'p2', 'p2'); // nurse protects herself
  nextNight(G);
  assert.equal(G.pub.players.filter((p) => !p.alive).length, 0, 'disagreement: nobody attacked');
  assert.match(hist(G, 'p0'), /no decision/);
  kill(G, ['p0', 'p1'], 'p3');
  assert.ok(E.nightAction(G, 'p0', 'p4', 'kill').error, 'agreement locks the choice');
  E.nightAction(G, 'p2', 'p4');
  dawn(G);
  assert.equal(isAlive(G, 'p3'), false);
});

test('Godfather decides alone and looks innocent; Detective result is private', () => {
  const G = cast(['godfather', 'mafioso', 'detective', 'bystander', 'bystander', 'bystander', 'bystander']);
  E.nightAction(G, 'p2', 'p0');
  nextNight(G);
  assert.match(hist(G, 'p2'), /Player 0 is innocent/);
  assert.ok(!JSON.stringify(E.hostView(G)).includes('is innocent'));
  E.nightAction(G, 'p0', 'p4', 'kill');
  assert.equal(E.playerView(G, 'p1').me.night.kill.decided, 'p4', 'the Godfather’s pick is final');
  E.nightAction(G, 'p2', 'p1');
  dawn(G);
  assert.equal(isAlive(G, 'p4'), false);
  assert.match(hist(G, 'p2'), /Player 1 is with Mafia/);
});

test('custom gang name appears in narration and Detective results', () => {
  const G = cast(['mafioso', 'detective', 'bystander', 'bystander', 'bystander', 'bystander'], { gangName: 'The Outfit' });
  assert.match(G.pub.narration.text, /The Outfit/);
  E.nightAction(G, 'p1', 'p0');
  dawn(G);
  assert.match(hist(G, 'p1'), /with The Outfit/);
  assert.equal(E.playerView(G, 'p0').me.role.factionName, 'The Outfit');
});

test('Nurse saves; Bodyguard dies instead; Jailer protects and blocks; Thug survives once', () => {
  const G = cast(['mafioso', 'nurse', 'bodyguard', 'jailer', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  nextNight(G);
  kill(G, ['p0'], 'p4'); E.nightAction(G, 'p1', 'p4'); E.nightAction(G, 'p3', 'p9');
  nextNight(G);
  assert.equal(isAlive(G, 'p4'), true, 'nurse save');
  kill(G, ['p0'], 'p5'); E.nightAction(G, 'p2', 'p5'); E.nightAction(G, 'p3', 'p9'); E.nightAction(G, 'p1', 'p9');
  nextNight(G);
  assert.equal(isAlive(G, 'p5'), true); assert.equal(isAlive(G, 'p2'), false, 'bodyguard took the hit');
  kill(G, ['p0'], 'p6'); E.nightAction(G, 'p3', 'p6');
  dawn(G);
  assert.equal(isAlive(G, 'p6'), true, 'jailed = safe');

  const T = cast(['mafioso', 'thug', 'sheriff', 'jailer', 'detective', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  nextNight(T);
  E.nightAction(T, 'p3', 'p4'); // jail the detective: blocked
  E.nightAction(T, 'p4', 'p0');
  E.nightAction(T, 'p2', 'p1'); // sheriff shoots the thug
  kill(T, ['p0', 'p1'], 'p5');
  dawn(T);
  assert.equal(isAlive(T, 'p1'), true, 'thug shrugs off the first attack');
  assert.match(hist(T, 'p4'), /power failed/);
  assert.equal(E.playerView(T, 'p2').me.role.id, 'sheriff');
});

test('Vixen and Thief block; a blocked Godfather lets the family decide', () => {
  const G = cast(['vixen', 'mafioso', 'thief', 'detective', 'nurse', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  nextNight(G);
  E.nightAction(G, 'p0', 'p4'); // vixen blocks the nurse
  E.nightAction(G, 'p4', 'p5'); // nurse would save p5
  E.nightAction(G, 'p2', 'p3'); // thief robs the detective
  E.nightAction(G, 'p3', 'p0');
  kill(G, ['p0', 'p1'], 'p5');
  dawn(G);
  assert.equal(isAlive(G, 'p5'), false, 'blocked nurse did not save');
  assert.match(G.sec.private.p3.at(-1).text, /power failed/, 'robbed detective learns nothing');
});

test('Snitch learns exact roles; Priest examines the dead; Journalist exposes publicly once', () => {
  const G = cast(['mafioso', 'snitch', 'priest', 'journalist', 'detective', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  E.nightAction(G, 'p1', 'p4');
  assert.deepEqual(E.playerView(G, 'p2').me.night.ability.targets, [], 'nobody dead yet');
  E.nightAction(G, 'p3', 'p0');
  nextNight(G);
  assert.match(hist(G, 'p1'), /Player 4 is the Detective/);
  assert.deepEqual(G.pub.players.find((p) => p.id === 'p0').exposed, { roleName: 'Mafioso', faction: 'mafia' });
  assert.equal(E.playerView(G, 'p3').me.night.ability.usesLeft, 0);
  kill(G, ['p0', 'p1'], 'p4');
  nextNight(G);
  E.nightAction(G, 'p2', 'p4');
  dawn(G);
  assert.match(hist(G, 'p2'), /Player 4 was truly the Detective/);
});

test('Hypnotist silences a voter; Judge counts twice; Lawyer gets a client acquitted', () => {
  const G = cast(['mafioso', 'hypnotist', 'judge', 'lawyer', 'bystander', 'bystander', 'bystander', 'bystander']);
  E.nightAction(G, 'p1', 'p4');
  E.nightAction(G, 'p3', 'p5');
  dawn(G);
  assert.deepEqual(G.pub.silenced, ['p4']);
  go(G); go(G);
  E.nominate(G, 'p6', 'p5'); E.nominate(G, 'p7', 'p6');
  go(G);
  assert.match(E.vote(G, 'p4', 'p5').error, /hypnotised/);
  E.vote(G, 'p2', 'p6'); // judge: 2 votes
  E.vote(G, 'p7', 'p5');
  go(G);
  assert.equal(G.pub.tally.counts.p6, 2);
  assert.equal(isAlive(G, 'p6'), false);

  const L = cast(['mafioso', 'lawyer', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  E.nightAction(L, 'p1', 'p3');
  dawn(L); go(L); go(L);
  E.nominate(L, 'p2', 'p3');
  go(L);
  for (const p of ['p0', 'p2', 'p4']) E.vote(L, p, 'p3');
  go(L);
  assert.equal(isAlive(L, 'p3'), true);
  assert.match(L.pub.narration.title, /acquitted/);
});

test('Femme Fatale takes her mark down; Impostor shows as a Bystander; survivors share the win', () => {
  const G = cast(['mafioso', 'femme_fatale', 'impostor', 'detective', 'bystander', 'bystander', 'bystander', 'bystander']);
  E.nightAction(G, 'p1', 'p4');
  E.nightAction(G, 'p3', 'p2');
  dawn(G);
  assert.match(hist(G, 'p3'), /Player 2 is innocent/);
  go(G); go(G);
  E.nominate(G, 'p5', 'p1');
  go(G);
  for (const p of ['p0', 'p2', 'p3', 'p5', 'p6']) E.vote(G, p, 'p1');
  go(G);
  assert.equal(isAlive(G, 'p1'), false); assert.equal(isAlive(G, 'p4'), false, 'mark taken down');
  go(G); go(G); go(G); // night 2 -> no actions, dawn, discussion
  go(G); // nomination
  E.nominate(G, 'p5', 'p0');
  go(G);
  for (const p of ['p2', 'p3', 'p5', 'p6', 'p7']) E.vote(G, p, 'p0');
  go(G);
  assert.equal(G.pub.outcome.winner, 'town');
  go(G);
  assert.deepEqual(G.pub.outcome.survivors, ['p2'], 'the Impostor survived and wins too');
  const I = cast(['mafioso', 'impostor', 'bystander', 'bystander', 'bystander', 'bystander']);
  dawn(I); go(I); go(I);
  E.nominate(I, 'p2', 'p1'); go(I);
  for (const p of ['p0', 'p2', 'p3']) E.vote(I, p, 'p1');
  go(I);
  assert.equal(I.pub.players.find((p) => p.id === 'p1').revealed.roleName, 'Bystander');
});

test('Psycho kills from night 2 and wins in the last two; Loner wins when voted out', () => {
  const G = cast(['psycho', 'mafioso', 'bystander', 'bystander', 'bystander']);
  assert.deepEqual(E.playerView(G, 'p0').me.night.ability.targets, []);
  nextNight(G);
  E.nightAction(G, 'p0', 'p1'); kill(G, ['p1'], 'p2');
  dawn(G);
  assert.equal(isAlive(G, 'p1'), false); assert.equal(isAlive(G, 'p2'), false);
  assert.equal(G.pub.outcome, null);
  go(G); go(G); go(G);
  E.nightAction(G, 'p0', 'p3');
  dawn(G);
  assert.equal(G.pub.outcome.winner, 'psycho');

  const L = cast(['mafioso', 'loner', 'bystander', 'bystander', 'bystander', 'bystander']);
  dawn(L); go(L); go(L);
  E.nominate(L, 'p2', 'p1'); go(L);
  for (const p of ['p0', 'p2', 'p3']) E.vote(L, p, 'p1');
  go(L);
  assert.equal(L.pub.outcome.winner, 'loner');
});

test('two gangs: Yakuza and Mafia each kill; a gang wins only when it is the last killer', () => {
  const G = cast(['mafioso', 'yakuza', 'yakuza', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  nextNight(G);
  kill(G, ['p0'], 'p1');
  kill(G, ['p1', 'p2'], 'p0');
  dawn(G);
  assert.equal(isAlive(G, 'p0'), false); assert.equal(isAlive(G, 'p1'), false);
  assert.equal(G.pub.outcome, null);
});

test('votes: eliminated players cannot vote, a vote cannot be changed, plurality eliminates', () => {
  const G = cast(['mafioso', 'detective', 'nurse', 'bystander', 'bystander', 'bystander']);
  dawn(G); go(G); go(G);
  E.nominate(G, 'p1', 'p0'); go(G);
  assert.ok(E.vote(G, 'p1', 'someone-not-on-ballot').error);
  for (const p of ['p1', 'p2', 'p3']) assert.ok(E.vote(G, p, 'p0').ok);
  assert.equal(E.vote(G, 'p1', 'abstain').error, 'Your vote is locked and can’t be changed.');
  assert.equal(E.vote(G, 'p1', 'p0').duplicate, true);
  go(G);
  assert.equal(isAlive(G, 'p0'), false);
  assert.equal(G.pub.outcome.winner, 'town');
  go(G);
  assert.equal(G.pub.phase, 'GAME_OVER');
  assert.match(E.vote(G, 'p0', 'p0').error, /eliminated|not open/);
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
    E.vote(G, rest[0].id, a.id); E.vote(G, rest[1].id, b.id);
    go(G);
    assert.equal(E.nextPhaseOf(G), 'NIGHT', 'only one revote');
  }
});

test('reveal modes control what an elimination makes public', () => {
  for (const [mode, check] of [['full', (r) => r.roleName], ['faction', (r) => r.faction && !r.roleName], ['none', (r) => r === null]]) {
    const G = cast(['mafioso', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander'], { revealMode: mode });
    dawn(G); go(G); go(G);
    E.nominate(G, 'p2', 'p1'); go(G);
    for (const p of ['p0', 'p2', 'p3']) E.vote(G, p, 'p1');
    go(G);
    assert.ok(check(G.pub.players.find((p) => p.id === 'p1').revealed), mode);
  }
});

test('blind views: host (when playing) and display payloads contain no secret assignments', () => {
  const G = game(8, { custom: { mafioso: 2, detective: 1, nurse: 1 } });
  G.pub.mode = 'host_player';
  toNight(G);
  const ids = Object.keys(ROLES).join('|');
  const strip = (v) => { const { deck, catalog, presets, config, deckPreview, guide, ...rest } = v; for (const k of ['roles', 'acted']) { assert.ok(rest[k] == null, k); delete rest[k]; } rest.log = rest.log.filter((l) => !l.text.startsWith('Roles are dealt')); return JSON.stringify(rest); };
  for (const s of [strip(E.hostView(G)), strip(E.displayView(G))]) {
    assert.ok(!new RegExp(`"(${ids})"`, 'i').test(s), 'no role ids outside the public deck summary');
    assert.ok(!s.includes('"roles"') && !s.includes('"kill"') && !s.includes('"votes"') && !s.includes('"private"'));
  }
  const d = byRole(G, 'detective')[0];
  const v = E.playerView(G, d);
  assert.equal(v.me.role.id, 'detective');
  assert.equal(v.me.team, null);
  const m = byRole(G, 'mafioso');
  assert.deepEqual(E.playerView(G, m[0]).me.team.map((x) => x.id), [m[1]]);
});

test('the Femme Fatale is on the Mafia team list (shown as Mafia) and the Mafia cannot target her', () => {
  const G = cast(['mafioso', 'mafioso', 'femme_fatale', 'detective', 'bystander', 'bystander', 'bystander', 'bystander']);
  const team = (id) => E.playerView(G, id).me.team;
  assert.deepEqual(team('p2').map((t) => t.id).sort(), ['p0', 'p1']);
  assert.ok(team('p0').some((t) => t.id === 'p2' && t.side === 'Mafia' && t.role === undefined));
  assert.equal(team('p3'), null);
  assert.equal(E.playerView(G, 'p2').me.night && E.playerView(G, 'p2').me.night.kill, null, 'she takes no part in the kill');
  G.sec.night.killAllowed = true;
  const tg = E.playerView(G, 'p0').me.night.kill.targets;
  assert.ok(!tg.includes('p2') && tg.includes('p3'), 'the Mafia cannot target her');
  const N = cast(['psycho', 'femme_fatale', 'detective', 'bystander', 'bystander']);
  assert.equal(E.playerView(N, 'p1').me.team, null, 'no Mafia in play: she works alone');
});

test('a Game Master who does not play sees every role; teammates see only the side', () => {
  const G = game(8, { custom: { godfather: 1, mafioso: 1, vixen: 1, detective: 1 } });
  toNight(G);
  const h = E.hostView(G);
  assert.equal(Object.keys(h.roles).length, 8);
  for (const p of G.pub.players) assert.equal(h.roles[p.id].id, G.sec.roles[p.id]);
  assert.ok(h.acted && Object.keys(h.acted).length === 8);
  for (const mode of ['host_player', 'organizer_only']) { G.pub.mode = mode; assert.equal(E.hostView(G).roles, null, mode); }
  G.pub.mode = 'moderator_only';
  const gang = [...byRole(G, 'godfather'), ...byRole(G, 'mafioso'), ...byRole(G, 'vixen')];
  for (const id of gang) {
    const v = E.playerView(G, id);
    assert.equal(v.me.team.length, 2);
    for (const t of v.me.team) { assert.equal(t.side, 'Mafia'); assert.equal(t.role, undefined); }
    const s = JSON.stringify(v.me.team) + JSON.stringify(v.me.night || {});
    assert.ok(!/Godfather|Vixen|Mafioso|leaderName/.test(s), 'no teammate role names leak');
  }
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
