# Mafia rules gaps

The official rulebook for the physical game hasn't been supplied, and the box photo can't verify any rules. This file lists every rule the app needs that is missing or ambiguous. Each entry says what the app does for now (clearly labelled in the UI) and what it needs from the project owner.

Rulesets are versioned (`classic-basic@1` in `games/mafia/catalog.js`). Once a rule is confirmed, it becomes a new ruleset version, so finished games are never reinterpreted.

## Roles that can't be dealt yet (status `needs_rulebook_verification`)

These roles are in the catalog with no ability. Hosts see them under "Other roles (rules pending)":

Jailer, Priest, Judge, Sheriff, Bodyguard, Vixen, Hypnotist, Journalist, Thug, Thief, Godfather, Lawyer, Snitch, Loner, Yakuza, Femme Fatale, Psycho, Impostor.

For each role, we need:

- faction and victory condition;
- action window (which nights or days), and whether the action is optional;
- target restrictions (self, same person twice, dead players);
- how it interacts with blocks, protection, jail, redirection and deception;
- resolution order relative to other roles;
- what becomes public and what is private;
- what happens when this role is eliminated;
- edge cases.

Role-specific questions:

- **Judge:** is there vote weighting, and how much?
- **Godfather / Impostor:** does the Detective see them as innocent?
- **Psycho / Loner:** are they independent killers, and how do they win?
- **Vixen / Hypnotist / Jailer:** which ones block and which ones redirect?
- **Snitch / Journalist:** what exactly do they learn?

## Mechanics the app uses for now (general conventions, not verified)

| # | Topic | What the app does now | Needs confirming |
|---|---|---|---|
| 1 | Playable roles | Mafioso (team kill), Detective (learns Mafia / not Mafia), Nurse (protects one), Bystander (no power) | Whether the physical game's Detective, Nurse and Bystander work this way |
| 2 | Generic Mafia member | Called "Mafioso" because the rules for "Thug" are unknown | Which card the basic Mafia member is |
| 3 | First night | No Mafia kill (from BUILD_PLAN) | Do the Detective and Nurse act on night 1? Configurable; default yes |
| 4 | Mafia decision | Every living Mafioso must pick the same target; teammates see each other's picks; disagreement means no kill | Unanimous, majority, or a designated leader? |
| 5 | Mafia targets | Can't target fellow Mafia | Can the Mafia kill their own? |
| 6 | Protection | A Nurse-protected target survives. The public is told only "No one was taken." | Is a save announced publicly? |
| 7 | Nurse limits | May protect self; may repeat the same person (both are house-rule toggles) | Official limits |
| 8 | Detective result | Delivered at dawn even if the Detective was killed that night | Does a killed Detective still get the result? |
| 9 | Resolution order | Protect (10) → investigate (20) → kill (30) | Official priority list |
| 10 | Nominations | Each living player nominates at most one person; a name needs N nominations (default 1) to reach the ballot; nominations can't be withdrawn | Seconding rules, nomination limits, defense speeches |
| 11 | Voting | Secret, final, plurality among nominees; abstaining allowed (toggle) | Majority vs plurality; whether votes are public or secret |
| 12 | Ties | Default: nobody is eliminated. House rule: one revote between the tied names | Official tie rule |
| 13 | Reveal on elimination | Configurable: full role / faction only / nothing | Official reveal rule |
| 14 | Victory | Town: no Mafia left. Mafia: Mafia ≥ everyone else. Checked after dawn and after each elimination | Neutral roles' conditions; whether parity ends the game immediately |
| 15 | Bystanders at night | Note a private "suspect" so every phone looks equally busy (no effect on the game) | Keep as house rule? |
| 16 | Player leaves mid-game | The host marks "Player left": treated as an elimination, reveal mode applies, written to the audit log | Official handling |
| 17 | Post-game | All roles revealed to everyone at game over | Fine as is? |
| 18 | Presets | Beginner, Standard and Advanced use only the four roles above. Mystery, Loner and Yakuza are disabled until their rules are known | Official deck tables per player count |

## Not built yet (from MASTER_PROMPT / BUILD_PLAN)

- Sound and background audio controls.
- Automated storyteller mode.
- Spectator mode.
- Character portraits per role. Every role currently uses the same original fedora silhouette.
- Technology: the app is integrated into the existing Node, Express, Socket.IO and SQLite app on Railway instead of Next.js, Supabase and Vercel (see README). The security model is the same: server-authoritative state, per-audience payloads and server-only secrets.
