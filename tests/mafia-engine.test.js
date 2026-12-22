'use strict';
// Unit tests for the Mafia engine (node --test tests/mafia-engine.test.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../games/mafia/engine');
const { ROLES } = require('../games/mafia/catalog');

function game(n = 6, config = {}) {
  const G = E.createGame({ code: 'TEST1', title: 'Test', mode: 'moderator_only', config: { preset: 'custom', custom: { thug: 1, detective: 1, nurse: 1 }, ...config } });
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
  const err = (custom, n, preset = 'custom') => E.buildDeck({ preset, custom }, n).errors.join(' ');
  assert.match(err({ thug: 3 }, 6), /equal to or larger/);
  assert.match(err({ thug: 2, detective: 1, nurse: 1, sheriff: 1, judge: 1 }, 5), /special roles/);
  assert.match(err({ detective: 1 }, 6), /killer/);
  assert.match(err({ godfather: 2, thug: 1 }, 12), /one Godfather/);
  assert.match(err({ detective: 2, thug: 2 }, 12), /one Detective/);
  assert.equal(err({ thug: 3, yakuza: 2 }, 16), '', 'Thugs, Yakuza and Bystanders may repeat');
  assert.match(E.buildDeck({ preset: 'standard' }, 4).errors.join(), /At least 5/);
  assert.match(E.buildDeck({ preset: 'mystery' }, 6).errors.join(), /Mystery needs/);
  const d = E.buildDeck({ preset: 'standard' }, 12);
  assert.deepEqual(d.counts, { godfather: 1, thief: 1, thug: 1, detective: 1, nurse: 1, sheriff: 1, bodyguard: 1, bystander: 5 });
  assert.equal(d.errors.length, 0);
  const all = (preset) => Object.keys(E.buildDeck({ preset }, 40).counts);
  assert.ok(!all('advanced').some((id) => ['loner', 'yakuza', 'psycho', 'femme_fatale'].includes(id)), 'Advanced: Civilians vs. Mafia only');
  assert.ok(['loner', 'yakuza', 'psycho', 'femme_fatale'].every((id) => all('rivals').includes(id)), 'Rivals adds the independents');
  assert.match(E.buildDeck({ preset: 'custom', custom: { femme_fatale: 1, psycho: 1 } }, 8).warnings.join(), /no Mafia/);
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
  assert.deepEqual(G.pub.deck, { thug: 1, detective: 1, nurse: 1, bystander: 2 });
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
  const G = cast(['thug', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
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
  const G = cast(['thug', 'thug', 'nurse', 'bystander', 'bystander', 'bystander', 'bystander']);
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

test('the family kill is a weighted majority: the Godfather counts twice; the Godfather looks innocent', () => {
  const G = cast(['godfather', 'thug', 'thug', 'detective', 'bystander', 'bystander', 'bystander', 'bystander']);
  E.nightAction(G, 'p3', 'p0');
  nextNight(G);
  assert.match(hist(G, 'p3'), /Player 0 is not a criminal/);
  G.pub.mode = 'host_player';
  assert.ok(!JSON.stringify(E.hostView(G)).includes('not a criminal'), 'results never reach a playing GM');
  G.pub.mode = 'moderator_only';
  // Godfather (2) vs two Thugs (1 + 1) on different names: 2 of 4 is not a majority; with all picks in, Godfather leads
  E.nightAction(G, 'p0', 'p4', 'kill');
  assert.equal(E.playerView(G, 'p1').me.night.kill.decided, null, '2 of 4 is not yet a majority');
  E.nightAction(G, 'p1', 'p5', 'kill');
  E.nightAction(G, 'p2', 'p6', 'kill');
  assert.equal(E.playerView(G, 'p1').me.night.kill.decided, 'p4', 'all picked: the Godfather’s double weight wins');
  E.nightAction(G, 'p3', 'p1');
  dawn(G);
  assert.equal(isAlive(G, 'p4'), false);
  assert.match(hist(G, 'p3'), /Player 1 is with Mafia/);
  // Two Thugs outvote the Godfather
  const H = cast(['godfather', 'thug', 'thug', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  nextNight(H);
  E.nightAction(H, 'p0', 'p3', 'kill'); E.nightAction(H, 'p1', 'p4', 'kill');
  assert.equal(E.playerView(H, 'p0').me.night.kill.decided, null);
  E.nightAction(H, 'p2', 'p4', 'kill');
  assert.equal(E.playerView(H, 'p0').me.night.kill.decided, null, '2 vs 2 with everyone in: a tie');
  assert.equal(E.playerView(H, 'p0').me.night.kill.stuck, true);
  dawn(H);
  assert.equal(H.pub.players.filter((p) => !p.alive).length, 0, 'tie: nobody attacked');
  const J = cast(['godfather', 'thug', 'thug', 'thug', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  nextNight(J);
  E.nightAction(J, 'p0', 'p5', 'kill'); E.nightAction(J, 'p1', 'p5', 'kill');
  assert.equal(E.playerView(J, 'p2').me.night.kill.decided, 'p5', '3 of 5 weight decides early');
  assert.ok(E.nightAction(J, 'p2', 'p6', 'kill').error, 'decided: locked');
});

test('custom gang name appears in narration and Detective results', () => {
  const G = cast(['thug', 'detective', 'bystander', 'bystander', 'bystander', 'bystander'], { gangName: 'The Outfit' });
  assert.match(G.pub.narration.text, /The Outfit/);
  E.nightAction(G, 'p1', 'p0');
  dawn(G);
  assert.match(hist(G, 'p1'), /with The Outfit/);
  assert.equal(E.playerView(G, 'p0').me.role.factionName, 'The Outfit');
});

test('Nurse saves; Bodyguard is eliminated instead; Jailer blocks, protects and learns the side', () => {
  const G = cast(['thug', 'nurse', 'bodyguard', 'jailer', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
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
  assert.match(hist(G, 'p3'), /Player 6 is not a criminal/);

  const T = cast(['thug', 'thug', 'sheriff', 'jailer', 'detective', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  assert.deepEqual(E.playerView(T, 'p2').me.night.ability.targets, [], 'no shot on night 1');
  nextNight(T);
  E.nightAction(T, 'p3', 'p1'); // jail a Thug: blocked from the kill, Jailer learns the side
  E.nightAction(T, 'p4', 'p0');
  E.nightAction(T, 'p2', 'p0'); // sheriff shoots the other Thug
  kill(T, ['p0', 'p1'], 'p5');
  dawn(T);
  assert.equal(isAlive(T, 'p0'), false, 'sheriff shot');
  assert.match(hist(T, 'p3'), /Player 1 is with Mafia/);
  assert.equal(isAlive(T, 'p5'), false, 'the free Thug still killed');
  assert.equal(E.playerView(T, 'p2').me.role.id, 'sheriff');
});

test('Vixen (Civilian) and Thief (Mafia) block powers; a blocked member is left out of the kill', () => {
  const G = cast(['thief', 'thug', 'vixen', 'detective', 'nurse', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  assert.equal(E.playerView(G, 'p0').me.role.faction, 'mafia');
  assert.equal(E.playerView(G, 'p2').me.role.faction, 'town');
  nextNight(G);
  E.nightAction(G, 'p0', 'p4'); // thief robs the nurse
  E.nightAction(G, 'p4', 'p5'); // nurse would save p5
  E.nightAction(G, 'p2', 'p3'); // vixen distracts the detective (her own side: allowed, but costly)
  E.nightAction(G, 'p3', 'p1');
  kill(G, ['p0', 'p1'], 'p5');
  dawn(G);
  assert.equal(isAlive(G, 'p5'), false, 'robbed nurse did not save');
  assert.match(G.sec.private.p3.at(-1).text, /power failed/, 'distracted detective learns nothing');
});

test('Lawyer learns exact roles; Snitch framing fools investigators; Journalist compares sides; Priest/Detective shoot once', () => {
  const G = cast(['thug', 'snitch', 'lawyer', 'priest', 'journalist', 'detective', 'bystander', 'bystander', 'bystander', 'bystander']);
  E.nightAction(G, 'p2', 'p5'); // lawyer → detective
  E.nightAction(G, 'p1', 'p6'); // snitch frames p6
  E.nightAction(G, 'p5', 'p6'); // detective investigates p6
  assert.ok(E.nightAction(G, 'p4', 'p0', 'ability', {}).error, 'journalist needs two names');
  E.nightAction(G, 'p4', 'p0', 'ability', { target2: 'p7' }); // thug vs bystander
  E.nightAction(G, 'p3', 'p1'); // priest investigates the snitch
  assert.ok(E.playerView(G, 'p3').me.night.ability.modes[1].targets.length === 0, 'no shot on night 1');
  nextNight(G);
  assert.match(hist(G, 'p2'), /Player 5 is the Detective/);
  assert.match(hist(G, 'p5'), /Player 6 is with Mafia/, 'framed');
  assert.match(hist(G, 'p4'), /Player 0 and Player 7 are on different sides/);
  assert.match(hist(G, 'p3'), /Player 1 is with Mafia/);
  // Night 2: the Detective uses the one-time shot instead of investigating
  const v = E.playerView(G, 'p5').me.night.ability;
  assert.deepEqual(v.modes.map((m) => m.verb), ['Investigate', 'Eliminate']);
  assert.ok(E.nightAction(G, 'p5', 'p0', 'ability', { mode: 'alt' }).ok);
  E.nightAction(G, 'p4', 'p6', 'ability', { target2: 'p7' }); // two civilians, no frame tonight
  dawn(G);
  assert.equal(isAlive(G, 'p0'), false, 'detective shot the thug');
  assert.match(hist(G, 'p4'), /Player 6 and Player 7 are on the same side/);
  go(G); go(G); go(G); // discussion, nomination (none) → night 3
  assert.equal(E.playerView(G, 'p5').me.night.ability.modes[1].usesLeft, 0, 'one shot per game');
});

test('Godfather silences a voter; Hypnotist redirects a vote; Judge counts twice', () => {
  const G = cast(['godfather', 'hypnotist', 'judge', 'thug', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  E.nightAction(G, 'p0', 'p4');                                  // silence p4
  E.nightAction(G, 'p1', 'p7', 'ability', { target2: 'p3' });    // p7's vote goes to p3
  dawn(G);
  assert.deepEqual(G.pub.silenced, ['p4']);
  assert.match(G.pub.narration.text, /Player 4 is silenced/);
  go(G); go(G);
  E.nominate(G, 'p6', 'p3'); E.nominate(G, 'p7', 'p6');
  go(G);
  assert.match(E.vote(G, 'p4', 'p3').error, /silenced/);
  E.vote(G, 'p2', 'p3'); // judge: 2 votes
  E.vote(G, 'p7', 'p6'); // hypnotised: counts for p3
  E.vote(G, 'p8', 'p6');
  go(G);
  assert.equal(G.pub.tally.counts.p3, 3);
  assert.equal(G.pub.tally.counts.p6, 1);
  assert.equal(isAlive(G, 'p3'), false);
});

test('Femme Fatale takes her mark down; the Impostor is an independent who looks innocent, shows as a Bystander and wins by surviving', () => {
  const G = cast(['thug', 'femme_fatale', 'impostor', 'detective', 'bystander', 'bystander', 'bystander', 'bystander']);
  assert.equal(E.playerView(G, 'p2').me.role.faction, 'neutral');
  assert.deepEqual(E.playerView(G, 'p0').me.team.map((t) => t.id).sort(), ['p1'], 'the Impostor is not in the family');
  assert.ok(!(E.playerView(G, 'p2').me.team || []).length, 'the Impostor knows nobody');
  E.nightAction(G, 'p1', 'p4');
  E.nightAction(G, 'p3', 'p2');
  dawn(G);
  assert.match(hist(G, 'p3'), /Player 2 is not a criminal/);
  go(G); go(G);
  E.nominate(G, 'p5', 'p1');
  go(G);
  for (const p of ['p0', 'p2', 'p3', 'p5', 'p6']) E.vote(G, p, 'p1');
  go(G);
  assert.equal(isAlive(G, 'p1'), false); assert.equal(isAlive(G, 'p4'), false, 'mark taken down');
  // Voted out: shown as a Bystander
  const V = cast(['thug', 'impostor', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  dawn(V); go(V); go(V);
  E.nominate(V, 'p2', 'p1'); go(V);
  for (const p of ['p0', 'p2', 'p3']) E.vote(V, p, 'p1');
  go(V);
  assert.equal(V.pub.players.find((p) => p.id === 'p1').revealed.roleName, 'Bystander');
  // Alive at the end: wins alongside the winning side
  const I = cast(['thug', 'impostor', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  dawn(I); go(I); go(I);
  E.nominate(I, 'p2', 'p0'); go(I);
  for (const p of ['p1', 'p2', 'p3', 'p4']) E.vote(I, p, 'p0');
  go(I);
  assert.equal(I.pub.outcome.winner, 'town', 'the Impostor does not keep the Mafia alive');
  while (I.pub.phase !== 'GAME_OVER') go(I);
  assert.deepEqual(I.pub.outcome.survivors, ['p1'], 'the surviving Impostor wins too');
});

test('Psycho kills from night 2 and wins in the last two; Loner wins when voted out', () => {
  const G = cast(['psycho', 'thug', 'bystander', 'bystander', 'bystander']);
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

  const L = cast(['thug', 'loner', 'bystander', 'bystander', 'bystander', 'bystander']);
  dawn(L); go(L); go(L);
  E.nominate(L, 'p2', 'p1'); go(L);
  for (const p of ['p0', 'p2', 'p3']) E.vote(L, p, 'p1');
  go(L);
  assert.equal(L.pub.outcome.winner, 'loner');
});

test('two gangs: Yakuza and Mafia each kill; a gang wins only when it is the last killer', () => {
  const G = cast(['thug', 'yakuza', 'yakuza', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander']);
  nextNight(G);
  kill(G, ['p0'], 'p1');
  kill(G, ['p1', 'p2'], 'p0');
  dawn(G);
  assert.equal(isAlive(G, 'p0'), false); assert.equal(isAlive(G, 'p1'), false);
  assert.equal(G.pub.outcome, null);
});

test('votes: eliminated players cannot vote, a vote cannot be changed, plurality eliminates', () => {
  const G = cast(['thug', 'detective', 'nurse', 'bystander', 'bystander', 'bystander']);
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
    const G = cast(['thug', 'bystander', 'bystander', 'bystander', 'bystander', 'bystander'], { revealMode: mode });
    dawn(G); go(G); go(G);
    E.nominate(G, 'p2', 'p1'); go(G);
    for (const p of ['p0', 'p2', 'p3']) E.vote(G, p, 'p1');
    go(G);
    assert.ok(check(G.pub.players.find((p) => p.id === 'p1').revealed), mode);
  }
});

test('blind views: host (when playing) and display payloads contain no secret assignments', () => {
  const G = game(8, { custom: { thug: 2, detective: 1, nurse: 1 } });
  G.pub.mode = 'host_player';
  toNight(G);
  const ids = Object.keys(ROLES).join('|');
  const strip = (v) => { const { deck, catalog, presets, config, deckPreview, guide, ...rest } = v; for (const k of ['roles', 'acted', 'nightPlan', 'nightReports']) { assert.ok(rest[k] == null, k); delete rest[k]; } rest.log = rest.log.filter((l) => !l.text.startsWith('Roles are dealt')); return JSON.stringify(rest); };
  for (const s of [strip(E.hostView(G)), strip(E.displayView(G))]) {
    assert.ok(!new RegExp(`"(${ids})"`, 'i').test(s), 'no role ids outside the public deck summary');
    assert.ok(!s.includes('"roles"') && !s.includes('"kill"') && !s.includes('"votes"') && !s.includes('"private"'));
  }
  const d = byRole(G, 'detective')[0];
  const v = E.playerView(G, d);
  assert.equal(v.me.role.id, 'detective');
  assert.equal(v.me.team, null);
  const m = byRole(G, 'thug');
  assert.deepEqual(E.playerView(G, m[0]).me.team.map((x) => x.id), [m[1]]);
});

test('the Femme Fatale is on the Mafia team list (shown as Mafia) and the Mafia cannot target her', () => {
  const G = cast(['thug', 'thug', 'femme_fatale', 'detective', 'bystander', 'bystander', 'bystander', 'bystander']);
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

test('a Game Master who does not play sees every role, the night sequence and the resolution report', () => {
  const G = game(8, { custom: { godfather: 1, thug: 1, thief: 1, detective: 1, nurse: 1 } });
  toNight(G);
  const h = E.hostView(G);
  assert.equal(Object.keys(h.roles).length, 8);
  for (const p of G.pub.players) assert.equal(h.roles[p.id].id, G.sec.roles[p.id]);
  assert.ok(h.acted && Object.keys(h.acted).length === 8);
  const plan = h.nightPlan.map((r) => r.role);
  assert.ok(plan.indexOf('Thief') < plan.indexOf('Nurse') && plan.indexOf('Nurse') < plan.indexOf('Detective'), 'resolution order');
  for (const mode of ['host_player', 'organizer_only']) { G.pub.mode = mode; const v = E.hostView(G); assert.equal(v.roles, null, mode); assert.equal(v.nightPlan, null); assert.equal(v.nightReports, null); }
  G.pub.mode = 'moderator_only';
  const det = byRole(G, 'detective')[0];
  E.nightAction(G, det, byRole(G, 'thug')[0]);
  assert.ok(E.hostView(G).nightPlan.some((r) => r.role === 'Detective' && r.done && r.choice));
  dawn(G);
  assert.ok(E.hostView(G).nightReports.at(-1).lines.some((l) => /investigated/.test(l.text)));
  const gang = [...byRole(G, 'godfather'), ...byRole(G, 'thug'), ...byRole(G, 'thief')];
  go(G); go(G); go(G);
  for (const id of gang) {
    const v = E.playerView(G, id);
    assert.equal(v.me.team.length, 2);
    for (const t of v.me.team) { assert.equal(t.side, 'Mafia'); assert.equal(t.role, undefined); }
    const s = JSON.stringify(v.me.team) + JSON.stringify(v.me.night || {});
    assert.ok(!/Godfather|Thief|Thug|leaderName/.test(s), 'no teammate role names leak');
  }
});

test('narration never asks players to close their eyes', () => {
  const G = cast(['thug', 'bystander', 'bystander', 'bystander', 'bystander']);
  assert.ok(!/eyes/i.test(G.pub.narration.text));
  nextNight(G);
  assert.ok(!/eyes/i.test(G.pub.narration.text));
});

test('validation: dead players, wrong targets and duplicate actions are rejected', () => {
  const G = cast(['thug', 'detective', 'nurse', 'bystander', 'bystander', 'bystander']);
  assert.ok(E.nightAction(G, 'p1', 'p1').error, 'cannot investigate yourself');
  assert.ok(E.nightAction(G, 'p1', 'nobody').error);
  assert.ok(E.nightAction(G, 'p1', 'p0').ok);
  assert.equal(E.nightAction(G, 'p1', 'p0').duplicate, true);
  assert.ok(E.nightAction(G, 'p1', 'p2').error, 'locked');
  assert.ok(E.nightAction(G, 'p3', 'p0', 'ability', { mode: 'alt' }).ok, 'a role without a second power ignores the mode');
  nextNight(G);
  kill(G, ['p0'], 'p1'); dawn(G);
  assert.equal(isAlive(G, 'p1'), false);
  go(G); go(G);
  assert.match(E.nominate(G, 'p1', 'p0').error, /eliminated/);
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
