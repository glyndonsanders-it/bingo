'use strict';
// Role catalog and versioned rulesets for the Mafia game.
//
// Source-of-truth policy: the physical game's rulebook has not been supplied. Only four roles have mechanics,
// and those mechanics are GENERAL social-deduction conventions (not verified game-specific rules). Every other
// role named in the brief is listed with status `needs_rulebook_verification`: it has no ability, cannot be put
// in a deck, and is shown to hosts as "rules pending". See RULES_GAPS.md.

const ROLES = {
  // ── Playable now (general social-deduction mechanics, clearly labelled as such) ──
  mafioso: {
    id: 'mafioso', name: 'Mafioso', faction: 'mafia', category: 'Killing', status: 'general_convention',
    summary: 'Each night, agree with your family on one person to eliminate.',
    ability: { kind: 'team_kill', window: 'night', from: 2, optional: false, targets: 'alive_non_mafia', priority: 30 },
    privateResult: 'Sees teammates and their picks during the night.',
    publicReveal: 'Mafia', victory: 'Mafia wins when Mafia equal or outnumber everyone else.',
  },
  detective: {
    id: 'detective', name: 'Detective', faction: 'town', category: 'Investigative', status: 'general_convention',
    summary: 'Each night, investigate one person to learn whether they are Mafia.',
    ability: { kind: 'investigate', window: 'night', from: 1, optional: false, targets: 'alive_other', priority: 20 },
    privateResult: '"<name> is Mafia" or "<name> is not Mafia", shown only to you.',
    publicReveal: 'Town', victory: 'Town wins when no Mafia remain.',
  },
  nurse: {
    id: 'nurse', name: 'Nurse', faction: 'town', category: 'Protective', status: 'general_convention',
    summary: 'Each night, protect one person. If the Mafia target them, they survive.',
    ability: { kind: 'protect', window: 'night', from: 1, optional: false, targets: 'alive_any', priority: 10 },
    privateResult: 'None. Nobody is told who was protected.',
    publicReveal: 'Town', victory: 'Town wins when no Mafia remain.',
  },
  bystander: {
    id: 'bystander', name: 'Bystander', faction: 'town', category: 'Ordinary citizen', status: 'general_convention',
    summary: 'No night power. Your weapon is your voice and your vote.',
    ability: { kind: 'none', window: 'night', from: 1, optional: false, targets: 'alive_other', priority: 99 },
    privateResult: 'At night you note a suspect, so every phone looks equally busy.',
    publicReveal: 'Town', victory: 'Town wins when no Mafia remain.',
  },
};

// Named in the brief; rules unknown. Never assignable until the rulebook is supplied and verified.
const PENDING = ['Jailer', 'Priest', 'Judge', 'Sheriff', 'Bodyguard', 'Vixen', 'Hypnotist', 'Journalist', 'Thug', 'Thief',
  'Godfather', 'Lawyer', 'Snitch', 'Loner', 'Yakuza', 'Femme Fatale', 'Psycho', 'Impostor'];
for (const name of PENDING) {
  const id = name.toLowerCase().replace(/\s+/g, '_');
  ROLES[id] = { id, name, faction: null, category: 'Unknown', status: 'needs_rulebook_verification',
    summary: 'Rules pending: needs the official rulebook.', ability: null };
}
// The brief's "Detective", "Nurse" and "Bystander" exist in the physical game too; their real rules may differ.
for (const id of ['detective', 'nurse', 'bystander']) ROLES[id].note = 'Mechanic is a general convention; verify against the rulebook.';

const RULESETS = {
  'classic-basic@1': {
    id: 'classic-basic', version: 1, label: 'Classic (basic)',
    roles: ['mafioso', 'detective', 'nurse', 'bystander'],
    minPlayers: 4, maxPlayers: 40,
    firstNightKill: false, // BUILD_PLAN: first night produces no Mafia kill
  },
};
const CURRENT_RULESET = 'classic-basic@1';

// Presets are data. Counts for a given player count: mafia = max(minMafia, floor(n / mafiaPer)).
const PRESETS = {
  beginner: { label: 'Beginner', min: 5, max: 8, mafiaPer: 5, minMafia: 1, detective: 1, nurse: 1, blurb: 'One Mafioso, a Detective and a Nurse.' },
  standard: { label: 'Standard', min: 7, max: 16, mafiaPer: 4, minMafia: 2, detective: 1, nurse: 1, blurb: 'About one Mafioso per four players.' },
  advanced: { label: 'Advanced', min: 12, max: 40, mafiaPer: 4, minMafia: 3, detective: 2, nurse: 2, blurb: 'Bigger family, two Detectives, two Nurses.' },
  mystery: { label: 'Mystery', disabled: 'Needs the official rulebook (hidden setup rules unknown).' },
  loner: { label: 'Loner', disabled: 'Needs the Loner role rules from the rulebook.' },
  yakuza: { label: 'Yakuza', disabled: 'Needs the Yakuza role rules from the rulebook.' },
  custom: { label: 'Custom', blurb: 'Choose exact numbers. Bystanders fill the rest.' },
};

module.exports = { ROLES, RULESETS, CURRENT_RULESET, PRESETS };
