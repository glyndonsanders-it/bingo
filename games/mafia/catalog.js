'use strict';
// Role catalog and versioned rulesets for the Mafia game.
//
// Rules source: the official rulebook has not been supplied. The project owner approved playable house
// versions of every role in the brief (status `house_rule`). Sides follow the owner's card artwork:
// green = Town, red = Mafia (the gang name is configurable), gold = independents / the rival Yakuza.
// These are our own mechanics, not verified rules. A corrected rulebook becomes a new ruleset version.
//
// The owner specified the sides and powers (Civilian leaders/specialists/bystanders, Mafia mobsters/thugs, rival
// Yakuza and independents). This is our own ruleset for a classic party game, not a copy of any published edition.
// Night order (engine.js): jail → block → frame → protect/guard → information → mark/silence/hypnotise → attacks
//   → death effects. Card art: /mafia/cards/<id>.jpg.

const ROLES = {
  // ── Civilians (green) ──
  // Leaders
  jailer: { faction: 'town', category: 'Leader', summary: 'Each night, jail one person: their power fails, they can’t be attacked, and you learn whether they are a criminal.',
    ability: { kind: 'jail', verb: 'Jail', title: 'Jail someone tonight', help: 'They are blocked and safe until morning. You learn their side.' } },
  priest: { faction: 'town', category: 'Leader', summary: 'Each night, either learn whether someone is a criminal, or (once per game, from the second night) eliminate them.',
    ability: { kind: 'investigate', verb: 'Investigate', title: 'Investigate someone', help: 'The result appears in History in the morning.' },
    alt: { kind: 'shoot', verb: 'Eliminate', title: 'Eliminate someone', help: 'Once per game. They are eliminated in the morning unless protected.', uses: 1, from: 2 } },
  detective: { faction: 'town', category: 'Leader', summary: 'Each night, either learn whether someone is a criminal, or (once per game, from the second night) eliminate them.',
    ability: { kind: 'investigate', verb: 'Investigate', title: 'Investigate someone', help: 'The result appears in History in the morning. The Godfather and the Impostor look innocent.' },
    alt: { kind: 'shoot', verb: 'Eliminate', title: 'Eliminate someone', help: 'Once per game. They are eliminated in the morning unless protected.', uses: 1, from: 2 } },
  judge: { faction: 'town', category: 'Leader', summary: 'Each night, learn whether someone is a criminal. In the day vote, your vote secretly counts twice.',
    passive: 'double_vote', ability: { kind: 'investigate', verb: 'Investigate', title: 'Investigate someone', help: 'The result appears in History in the morning. Your vote counts twice.' } },
  sheriff: { faction: 'town', category: 'Leader', summary: 'Once per game, from the second night, eliminate someone. Choose carefully.',
    ability: { kind: 'shoot', verb: 'Shoot', title: 'Take your one shot?', help: 'One bullet for the whole game. You can save it.', uses: 1, optional: true, from: 2 } },
  // Specialists
  nurse: { faction: 'town', category: 'Specialist', summary: 'Each night, protect one person. If they are attacked, they survive.',
    ability: { kind: 'protect', verb: 'Protect', title: 'Protect someone', help: 'If anyone attacks them tonight, they survive.', targets: 'alive_any' } },
  bodyguard: { faction: 'town', category: 'Specialist', summary: 'Each night, guard one person. If they are attacked, you are eliminated in their place.',
    ability: { kind: 'guard', verb: 'Guard', title: 'Guard someone', help: 'If they are attacked tonight, you take the hit instead.' } },
  vixen: { faction: 'town', category: 'Specialist', summary: 'Each night, distract one person so their night power fails.',
    ability: { kind: 'block', verb: 'Distract', title: 'Distract someone', help: 'Their night power does nothing tonight.' } },
  hypnotist: { faction: 'town', category: 'Specialist', summary: 'Each night, pick a voter and a name: tomorrow, that voter’s vote counts for the name you chose (if it is on the ballot).',
    ability: { kind: 'redirect', verb: 'Hypnotise', title: 'Hypnotise a voter', help: 'First pick the voter, then the name their vote will go to tomorrow.', pick2: 'Their vote goes to…' } },
  journalist: { faction: 'town', category: 'Specialist', summary: 'Each night, compare two people and learn whether they are on the same side.',
    ability: { kind: 'compare', verb: 'Compare', title: 'Compare two people', help: 'Pick two people. You learn whether they are on the same side.', pick2: 'Compare with…', targets: 'alive_any' } },
  bystander: { faction: 'town', category: 'Bystander', summary: 'No night power. Your weapon is your voice and your vote.',
    ability: { kind: 'note', verb: 'Note', title: 'Note a suspect', help: 'Just for you. It changes nothing, but keeps every phone looking busy.' } },
  // ── Mafia (red): mobsters and thugs. Every member also helps choose the family's victim. ──
  godfather: { faction: 'mafia', category: 'Mobster', summary: 'Your pick counts twice when the family chooses a victim. You look innocent to investigators. Each night, you may stop one person from voting tomorrow.',
    leader: true, killWeight: 2, appearsInnocent: true,
    ability: { kind: 'silence', verb: 'Silence', title: 'Silence a voter', help: 'They can’t vote tomorrow. Everyone is told.', optional: true } },
  thief: { faction: 'mafia', category: 'Mobster', summary: 'Each night, steal one person’s power so it fails.',
    ability: { kind: 'block', verb: 'Rob', title: 'Rob someone', help: 'Their night power does nothing tonight.' } },
  lawyer: { faction: 'mafia', category: 'Mobster', summary: 'Each night, dig into one person and learn their exact role.',
    ability: { kind: 'snoop', verb: 'Look into', title: 'Look into someone', help: 'You learn their exact role in the morning.' } },
  snitch: { faction: 'mafia', category: 'Mobster', summary: 'Each night, frame one person: tonight, investigators see them as a member of the family.',
    ability: { kind: 'frame', verb: 'Frame', title: 'Frame someone', help: 'Any investigation of them tonight says they are with the family.' } },
  thug: { faction: 'mafia', category: 'Thug', summary: 'No power of your own. Each night, help your family choose a victim.', ability: null },
  // ── Rival gang (gold) ──
  yakuza: { faction: 'yakuza', category: 'Rival gang', summary: 'A rival gang. Each night, choose a victim with your clan. Win when your clan equals or outnumbers everyone left and the Mafia is gone.', ability: null },
  // ── Independents (gold) ──
  loner: { faction: 'neutral', category: 'Independent', summary: 'You win alone if the town votes you out. Act suspicious, but not too suspicious.',
    winsAs: 'loner', ability: { kind: 'note', verb: 'Note', title: 'Note a suspect', help: 'Your goal is to be voted out by the town.' } },
  femme_fatale: { faction: 'neutral', category: 'Independent', summary: 'You work with the Mafia: you know them, they know you, and they can’t target you. Each night, mark someone. If you are eliminated, your mark goes down with you. Win by surviving to the end.',
    winsAs: 'survive', ability: { kind: 'mark', verb: 'Mark', title: 'Mark someone', help: 'If you are eliminated, the person you marked last is eliminated too.' } },
  impostor: { faction: 'neutral', category: 'Independent', summary: 'You work alone and pass for an ordinary Civilian: investigators see you as innocent and, if eliminated, you are revealed as a Bystander. Win by surviving to the end, whichever side wins.',
    appearsInnocent: true, revealAs: 'bystander', winsAs: 'survive', ability: null },
  psycho: { faction: 'neutral', category: 'Independent', summary: 'From the second night, eliminate one person each night. Win by being one of the last two left.',
    winsAs: 'psycho', ability: { kind: 'kill', verb: 'Strike', title: 'Choose a victim', help: 'They are eliminated in the morning unless protected.', from: 2 } },
};
const NAMES = { femme_fatale: 'Femme Fatale' };
for (const [id, r] of Object.entries(ROLES)) {
  r.id = id;
  r.name = NAMES[id] || id[0].toUpperCase() + id.slice(1);
  r.art = r.art === null ? null : `/mafia/cards/${id}.jpg`;
  r.status = 'house_rule';
}
const GANGS = ['mafia', 'yakuza']; // factions that share a night kill
const CRIMINAL = new Set(['mafia', 'yakuza']);

const RULESETS = {
  'classic-basic@1': { id: 'classic-basic', version: 1, label: 'Classic (basic)', minPlayers: 4, maxPlayers: 40, firstNightKill: false },
  'house-full@2': { id: 'house-full', version: 2, label: 'House rules (all roles)', minPlayers: 4, maxPlayers: 40, firstNightKill: false },
  'city@3': { id: 'city', version: 3, label: 'Civilians vs. Mafia', minPlayers: 5, maxPlayers: 40, firstNightKill: false },
};
const CURRENT_RULESET = 'city@3';

// Roles that can appear more than once in a deck. Every other card is unique.
const MULTI = new Set(['bystander', 'thug', 'yakuza']);
// Which roles each game mode allows (Custom allows all).
const TOWN_MAFIA = Object.keys(ROLES).filter((id) => ['town', 'mafia'].includes(ROLES[id].faction));
const MODE_ROLES = { standard: TOWN_MAFIA, advanced: TOWN_MAFIA, rivals: Object.keys(ROLES) };

// Presets are data: [roleId, count, minPlayers?]. Counts may be "n/4"-style ratios or "max(2,n/4)";
// "fill:EXPR" tops the role's faction up to EXPR members.
const PRESETS = {
  standard: { label: 'Standard', min: 6, max: 16, blurb: 'Civilians vs. the Mafia. A Godfather, a Thief and Thugs against a Detective, a Nurse, a Sheriff and Bystanders.',
    deck: [['godfather', 1], ['thief', 1, 9], ['thug', 'fill:max(2,n/4)'], ['detective', 1], ['nurse', 1], ['sheriff', 1, 8], ['bodyguard', 1, 11], ['vixen', 1, 13]] },
  advanced: { label: 'Advanced', min: 10, max: 40, blurb: 'Every Civilian leader and specialist against a full Mafia family of mobsters and thugs.',
    deck: [['godfather', 1], ['thief', 1], ['snitch', 1, 12], ['lawyer', 1, 14], ['thug', 'fill:n/4'],
      ['detective', 1], ['nurse', 1], ['jailer', 1], ['sheriff', 1, 11], ['priest', 1, 12], ['bodyguard', 1, 13], ['vixen', 1, 14], ['journalist', 1, 15], ['judge', 1, 16], ['hypnotist', 1, 18]] },
  rivals: { label: 'Rival gangs & independents', min: 10, max: 40, blurb: 'Adds the Yakuza clan, the Loner, the Femme Fatale, the Impostor and the Psycho, each with their own way to win.',
    deck: [['godfather', 1], ['thief', 1, 12], ['snitch', 1, 16], ['thug', 'fill:max(2,n/5)'], ['yakuza', 'max(2,n/8)'], ['loner', 1], ['femme_fatale', 1, 12], ['impostor', 1, 13], ['psycho', 1, 15],
      ['detective', 1], ['nurse', 1], ['jailer', 1, 11], ['sheriff', 1, 12], ['bodyguard', 1, 14], ['priest', 1, 16], ['journalist', 1, 18]] },
  custom: { label: 'Custom', blurb: 'Choose exactly which roles to use. Bystanders fill the remaining seats. The setup checks your deck against the number of players.' },
  mystery: { label: 'Mystery', min: 8, max: 40, blurb: 'Roles are drawn at random, and the deck is kept secret.', mystery: true },
};

const GANG_NAMES = ['Mafia', 'The Family', 'The Syndicate', 'Cosa Nostra', 'The Outfit', 'The Cartel', 'The Mob'];

module.exports = { ROLES, RULESETS, CURRENT_RULESET, PRESETS, GANGS, CRIMINAL, GANG_NAMES, MULTI, MODE_ROLES };
