// @ts-nocheck

// Role catalog and versioned rulesets for the Mafia game.
//
// Rules source: the official rulebook has not been supplied. The project owner approved playable house
// versions of every role in the brief (status `house_rule`). Sides follow the owner's card artwork:
// green = Town, red = Mafia (the gang name is configurable), gold = independents / the rival Yakuza.
// These are our own mechanics, not verified rules. A corrected rulebook becomes a new ruleset version.
//
// Night order (engine.js): jail → block → protect/guard/defend → investigate/snoop/autopsy/expose
//   → mark/silence → attacks → death effects. Card art: /mafia/cards/<id>.jpg (the Mafioso has none yet; it gets a drawn noir card).

const ROLES = {
  // ── Town (green) ──
  bystander: { faction: 'town', category: 'Citizen', summary: 'No night power. Your weapon is your voice and your vote.',
    ability: { kind: 'note', verb: 'Note', title: 'Note a suspect', help: 'Just for you. It changes nothing, but keeps every phone looking busy.' } },
  detective: { faction: 'town', category: 'Investigative', summary: 'Each night, investigate one person to learn whether they belong to a criminal gang.',
    ability: { kind: 'investigate', verb: 'Investigate', title: 'Investigate someone', help: 'The result appears in History at dawn. The Godfather and the Impostor look innocent.' } },
  sheriff: { faction: 'town', category: 'Killing', summary: 'Once per game, from the second night, shoot someone. Choose carefully.',
    ability: { kind: 'shoot', verb: 'Shoot', title: 'Take your one shot?', help: 'One bullet for the whole game. You can save it.', uses: 1, optional: true, from: 2 } },
  jailer: { faction: 'town', category: 'Protective', summary: 'Each night, jail one person: their power fails and they can’t be attacked.',
    ability: { kind: 'jail', verb: 'Jail', title: 'Jail someone tonight', help: 'They are blocked and safe until morning.' } },
  priest: { faction: 'town', category: 'Investigative', summary: 'Each night, learn the true role of one eliminated player.',
    ability: { kind: 'autopsy', verb: 'Examine', title: 'Examine the departed', help: 'You learn their true role, even if it was hidden.', targets: 'dead' } },
  judge: { faction: 'town', category: 'Voting', summary: 'Your vote counts twice in every vote. Nobody else knows.',
    passive: 'double_vote', ability: { kind: 'note', verb: 'Note', title: 'Note a suspect', help: 'Your power works during the vote: your vote counts twice.' } },
  nurse: { faction: 'town', category: 'Protective', summary: 'Each night, protect one person. If they are attacked, they survive.',
    ability: { kind: 'protect', verb: 'Protect', title: 'Protect someone', help: 'If anyone attacks them tonight, they survive.', targets: 'alive_any' } },
  bodyguard: { faction: 'town', category: 'Protective', summary: 'Each night, guard one person. If they are attacked, you die in their place.',
    ability: { kind: 'guard', verb: 'Guard', title: 'Guard someone', help: 'If they are attacked tonight, you take the hit instead.' } },
  journalist: { faction: 'town', category: 'Investigative', summary: 'Once per game, publish an exposé: one person’s true role is revealed to everyone at dawn.',
    ability: { kind: 'expose', verb: 'Expose', title: 'Publish an exposé?', help: 'One use per game. Everyone learns their true role at dawn.', uses: 1, optional: true } },
  lawyer: { faction: 'town', category: 'Protective', summary: 'Each night, take on a client. If the town votes your client out the next day, you get them acquitted.',
    ability: { kind: 'defend', verb: 'Defend', title: 'Choose your client', help: 'If they are voted out tomorrow, the verdict is overturned.', targets: 'alive_any' } },
  // ── Mafia (red) ──
  mafioso: { faction: 'mafia', category: 'Killing', summary: 'Each night, choose a victim with your family.', ability: null, art: null },
  godfather: { faction: 'mafia', category: 'Leader', summary: 'You lead the family: your pick is the kill. You look innocent to the Detective.',
    leader: true, appearsInnocent: true, ability: null },
  thug: { faction: 'mafia', category: 'Muscle', summary: 'Kill with your family. You survive the first attack against you.', toughOnce: true, ability: null },
  vixen: { faction: 'mafia', category: 'Support', summary: 'Kill with your family, and each night seduce one person so their power fails.',
    ability: { kind: 'block', verb: 'Seduce', title: 'Seduce someone', help: 'Their night power does nothing tonight.' } },
  snitch: { faction: 'mafia', category: 'Investigative', summary: 'Kill with your family, and each night snoop on one person to learn their exact role.',
    ability: { kind: 'snoop', verb: 'Snoop on', title: 'Snoop on someone', help: 'You learn their exact role at dawn. Find the Detective.' } },
  // ── Rival gang (gold) ──
  yakuza: { faction: 'yakuza', category: 'Killing', summary: 'A rival gang. Each night, choose a victim with your clan. Win when you rule the city alone.', ability: null },
  // ── Independents (gold) ──
  psycho: { faction: 'neutral', category: 'Killing', summary: 'From the second night, kill one person each night. Win by being one of the last two alive.',
    winsAs: 'psycho', ability: { kind: 'kill', verb: 'Kill', title: 'Choose a victim', help: 'They die at dawn unless protected.', from: 2 } },
  loner: { faction: 'neutral', category: 'Chaos', summary: 'You win alone if the town votes you out. Act suspicious, but not too suspicious.',
    winsAs: 'loner', ability: { kind: 'note', verb: 'Note', title: 'Note a suspect', help: 'Your goal is to be voted out by the town.' } },
  thief: { faction: 'neutral', category: 'Support', summary: 'Each night, steal one person’s power so it fails. Win by surviving to the end, whoever wins.',
    winsAs: 'survive', ability: { kind: 'block', verb: 'Rob', title: 'Rob someone', help: 'Their night power does nothing tonight.' } },
  hypnotist: { faction: 'neutral', category: 'Support', summary: 'Each night, hypnotise someone so they can’t vote the next day. Win by surviving to the end.',
    winsAs: 'survive', ability: { kind: 'silence', verb: 'Hypnotise', title: 'Hypnotise someone', help: 'They can’t vote tomorrow. Everyone is told.' } },
  femme_fatale: { faction: 'neutral', category: 'Killing', summary: 'Each night, mark someone. If you are eliminated, your mark goes down with you. Win by surviving to the end.',
    winsAs: 'survive', ability: { kind: 'mark', verb: 'Mark', title: 'Mark someone', help: 'If you are eliminated, the person you marked last is eliminated too.' } },
  impostor: { faction: 'neutral', category: 'Deception', summary: 'You look innocent to the Detective and, if eliminated, are revealed as a Bystander. Win by surviving to the end.',
    winsAs: 'survive', appearsInnocent: true, revealAs: 'bystander', ability: { kind: 'note', verb: 'Note', title: 'Note a suspect', help: 'Blend in. Survive to the end.' } },
};
const NAMES = { femme_fatale: 'Femme Fatale' };
for (const [id, r] of Object.entries(ROLES)) {
  r.id = id;
  r.name = NAMES[id] || id[0].toUpperCase() + id.slice(1);
  r.art = r.art === null ? null : `https://cdn.jsdelivr.net/gh/glyndonsanders-it/bingo@0bad3b31e792cada8ec9dd57fa9835a6dc6ad0eb/public/mafia/cards/${id}.jpg`;
  r.status = 'house_rule';
}
const GANGS = ['mafia', 'yakuza']; // factions that share a night kill
const CRIMINAL = new Set(['mafia', 'yakuza']);

const RULESETS = {
  'classic-basic@1': { id: 'classic-basic', version: 1, label: 'Classic (basic)', minPlayers: 4, maxPlayers: 40, firstNightKill: false },
  'house-full@2': { id: 'house-full', version: 2, label: 'House rules (all roles)', minPlayers: 4, maxPlayers: 40, firstNightKill: false },
};
const CURRENT_RULESET = 'house-full@2';

// Presets are data: [roleId, count, minPlayers?]. Counts may be "n/4"-style ratios or "max(2,n/4)";
// "fill:EXPR" tops the role's faction up to EXPR members.
const PRESETS = {
  beginner: { label: 'Beginner', min: 5, max: 8, blurb: 'Mafiosi, a Detective and a Nurse.',
    deck: [['mafioso', 'fill:max(1,n/5)'], ['detective', 1], ['nurse', 1]] },
  standard: { label: 'Standard', min: 7, max: 16, blurb: 'A Godfather and family; Detective, Nurse, Sheriff, Bodyguard and a Vixen.',
    deck: [['godfather', 1], ['vixen', 1, 10], ['mafioso', 'fill:max(2,n/4)'], ['detective', 1], ['nurse', 1], ['sheriff', 1, 9], ['bodyguard', 1, 12]] },
  advanced: { label: 'Advanced', min: 12, max: 40, blurb: 'Every kind of power, plus independents who play for themselves.',
    deck: [['godfather', 1], ['vixen', 1], ['snitch', 1, 14], ['thug', 1, 18], ['mafioso', 'fill:n/4'],
      ['detective', 1], ['nurse', 1], ['jailer', 1], ['sheriff', 1], ['priest', 1, 13], ['bodyguard', 1, 14], ['journalist', 1, 15], ['judge', 1, 16], ['lawyer', 1, 17],
      ['detective', 1, 26], ['nurse', 1, 26], ['psycho', 1, 14], ['thief', 1, 18], ['hypnotist', 1, 20], ['impostor', 1, 22], ['femme_fatale', 1, 24]] },
  mystery: { label: 'Mystery', min: 8, max: 40, blurb: 'Roles are drawn at random from the whole catalog, and the deck is kept secret.', mystery: true },
  loner: { label: 'Loner', min: 7, max: 20, blurb: 'Standard, plus a Loner who wins by getting voted out.',
    deck: [['godfather', 1], ['mafioso', 'fill:max(2,n/4)'], ['detective', 1], ['nurse', 1], ['sheriff', 1, 10], ['loner', 1]] },
  yakuza: { label: 'Yakuza', min: 10, max: 40, blurb: 'Two rival gangs fight over the city while the town tries to survive.',
    deck: [['godfather', 1], ['mafioso', 'fill:max(2,n/6)'], ['yakuza', 'max(2,n/6)'], ['detective', 1], ['nurse', 1], ['jailer', 1, 12], ['sheriff', 1, 14], ['bodyguard', 1, 16]] },
  custom: { label: 'Custom', blurb: 'Choose exact numbers for every role. Bystanders fill the rest.' },
};

const GANG_NAMES = ['Mafia', 'The Family', 'The Syndicate', 'Cosa Nostra', 'The Outfit', 'The Cartel', 'The Mob'];

export { ROLES, RULESETS, CURRENT_RULESET, PRESETS, GANGS, CRIMINAL, GANG_NAMES };
