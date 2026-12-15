# Mafia rules: house rules and open questions

The official rulebook for the physical game hasn't been supplied. The project owner approved **playable house versions of every role** (ruleset `house-full@2` in `games/mafia/catalog.js`). They are our own mechanics, not the physical game's verified rules. Rulesets are versioned: when the real rules arrive, they become a new version, so finished games are never reinterpreted.

Sides follow the owner's card artwork: **green = Town**, **red = the gang** (its name is set per game: Mafia, The Family, The Outfit… or a custom name), **gold = independents and the rival Yakuza**.

## Roles (house rules)

| Side | Role | What it does |
|---|---|---|
| Town | Bystander | No power. At night notes a private suspect so every phone looks busy. |
| Town | Detective | Each night: learns whether someone is in a gang. The Godfather and the Impostor look innocent. |
| Town | Sheriff | Once per game, from night 2: shoots someone (optional). |
| Town | Jailer | Each night: jails someone. Their power fails and they can't be attacked. |
| Town | Priest | Each night: learns the true role of one eliminated player. |
| Town | Judge | Their vote counts twice. |
| Town | Nurse | Each night: protects someone from attacks. Self-protection and repeat protection are toggles. |
| Town | Bodyguard | Each night: guards someone and dies in their place if they are attacked. |
| Town | Journalist | Once per game: publishes someone's true role to everyone at dawn (optional). |
| Town | Lawyer | Each night: takes a client. If the town votes the client out the next day, the verdict is overturned. |
| Gang | Mafioso | Kills with the family. Has no card art yet; a drawn noir card is shown. |
| Gang | Godfather | Leads: his pick is the family's kill. Looks innocent to the Detective. |
| Gang | Thug | Kills with the family and survives the first attack. |
| Gang | Vixen | Kills with the family; each night seduces someone so their power fails. |
| Gang | Snitch | Kills with the family; each night learns someone's exact role. |
| Yakuza | Yakuza | A rival gang with its own nightly kill. Wins by ruling the city alone. |
| Independent | Psycho | Kills each night from night 2. Wins as one of the last two alive. |
| Independent | Loner | Wins alone if the town votes them out. |
| Independent | Thief | Each night: robs someone, so their power fails. Wins by surviving to the end. |
| Independent | Hypnotist | Each night: someone can't vote the next day (announced). Wins by surviving. |
| Independent | Femme Fatale | Each night: marks someone. If she is eliminated, her mark goes with her. Wins by surviving. |
| Independent | Impostor | Looks innocent and is revealed as a Bystander if eliminated. Wins by surviving. |

**Night order:** jail → blocks (Vixen, Thief; a jailed blocker does nothing) → protection (Nurse, Bodyguard, Lawyer's client) → information (Detective, Snitch, Priest, Journalist) → marks and hypnosis → attacks (gang kills, Psycho, Sheriff) → death effects (Femme Fatale).

**Gang kill:** no kill on night 1. A living Godfather decides; otherwise every living member must pick the same target, or nobody is attacked. Blocked members don't count.

**Victory:**
- Town wins when no gang member and no Psycho remain.
- A gang wins when it is the only killer side left and equals or outnumbers everyone else.
- The Psycho wins as one of the last two alive.
- The Loner wins when voted out.
- Surviving Thief, Hypnotist, Femme Fatale and Impostor share whichever win ends the game.

Rounds repeat (night → dawn → discussion → nomination → vote) until one of these happens.

## Still to confirm against the official rulebook

- Each role's real power, side and win condition. The card colours suggested the sides; the powers are ours.
- Whether a gang kill needs a leader, a majority or unanimity.
- Whether protection saves are announced.
- Vote rules: plurality vs majority, secret vs public, ties (default: nobody out; house rule: one revote).
- Official deck tables per player count (Beginner, Standard, Advanced, Mystery, Loner, Yakuza are our own).
- Whether a player killed in the night still receives their night result. Here they do.

## Not built yet

- Sound and background audio.
- Automated storyteller mode.
- Spectator mode.
