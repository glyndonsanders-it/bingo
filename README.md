# Party Console: Human Bingo, Mafia and Word Heist

The home page (`/`) is a console-style game picker. Use ← → or a game controller to choose a game, then **Host** it or **Join with code**. One join box works for every game: the server knows which game a code belongs to. "My rooms" lists the rooms you host on this device, in every game. Every game shares the room-code space, the QR codes and the big-screen idea: phones play, and the TV shows what everyone should see.

| Game | Host | Phones | Big screen |
|---|---|---|---|
| Human Bingo | `/host` | `/join/CODE` | `/screen/CODE#d=…` |
| Mafia | `/mafia/new` → `/room/CODE/host#k=…` | `/room/CODE/play` (the QR's `/join/CODE` redirects there) | `/room/CODE/display#d=…` |
| Word Heist | `/heist/new` → `/heist/CODE/host#k=…` (the host page is the big screen) | `/heist/CODE/play` (the QR's `/join/CODE` redirects there) | same as host |

## Word Heist

An original team word game for 4–40 players. Two crews (Coral and Teal) race to crack their own boxes on a 5×5 board of words.

- **Setup:** players pick a crew on their phone; one per crew volunteers as **Planner** (or the host picks, or one is chosen automatically, rotating each game). The host can move or remove players and shuffle the crews.
- **Planners** see the key on their phone: 9 boxes for the starting crew, 8 for the other, 7 empty, 1 alarm. They give a **one-word clue and a number** (0–9 or ∞). Clues that are on the board, or contain a board word, are refused.
- **The crew** taps a word (everyone sees who picked what, on the TV too) and opens it. Their own box: keep going, up to the number plus one. Empty or rival box: the turn passes. **Alarm:** the crew loses at once. First crew to open all its boxes wins.
- **Options:** word pack (Everyday, Party night, both, or your own list of 25+ words), turn timer (off, 1–4 minutes), running score across games.
- **Secrets:** the key is sent only to the two Planners while a game runs. The host page goes on the TV, so it never receives the key. Everyone sees the full board when the game ends.

Tests: `node --test tests/heist-engine.test.js` and `BASE=http://localhost:3000 node tests/heist-e2e.js`.

## Mafia

A cinematic social-deduction game with a **blind Game Master**. The server deals the roles. The GM dashboard runs the story but never receives who is who.

**Three screens**
- **Story display (TV):** a 16:9 noir scene with a rainy skyline, the chapter and phase title, narration, a server-timed countdown, a phase timeline, player portraits, and the deck composition. It covers the lobby with QR and code, introduction, night, dawn, discussion, nomination counts, voting progress ("5 of 8 votes in"), vote tallies (counts only, never who voted), a full-screen elimination reveal, pause, and the epilogue, where every role is revealed. Press F for full screen.
- **Player phone:**
  - **Role:** press and hold to reveal your role; the card hides when you let go. It shows the role's card art, side, ability and, for gang members, teammates and their roles.
  - **Night:** each role's own night power (with optional skips and uses left), the gang's kill with teammates' picks, a confirm step and a lock state.
  - **Day:** nominating and voting, both final.
  - **Tabs:** private history (Detective results), the public log, and connection status. Your seat survives refreshes and reconnects.
  - Works at 320 px wide.
- **Game Master dashboard:** the phase track, a big **Next** button, pause and resume, +1 min, and editing or replaying the narration.
  - Checklist bars show counts only ("Finished tonight 5 / 7"), so the GM sees who hasn't acted without learning roles or targets.
  - Players show online/ready status, and the public event feed and audit log sit alongside.
  - Exceptional actions (remove a player in the lobby, "Player left", end game, hand off control) ask for confirmation and are written to the audit log.

**Hosting modes:** Game Master only; Game Master who also plays (they join on their own phone, and the dashboard stays blind); Organizer (sets up, then **hands off control**: a new GM link is issued and the old one stops working; the organizer never gets a seat or a role).

**Rules (ruleset `house-full@2`).** All 22 roles are playable as owner-approved house rules, each with its own card art. Sides follow the art: green Town, red gang, gold independents and the rival Yakuza. The full list, night order and win conditions are in [RULES_GAPS.md](RULES_GAPS.md).
- Rounds repeat (night → dawn → discussion → nomination → vote) until a side wins.
- No kill on the first night. A living Godfather decides the family's kill; otherwise the family must agree.
- Votes are secret, final, and decided by plurality (the Judge counts twice).
- Ties: nobody is eliminated, or one revote (house rule).
- Reveal mode on elimination: full role, side only, or nothing.
- **Gang name:** pick Mafia, The Family, The Syndicate, Cosa Nostra, The Outfit, The Cartel, The Mob, or type your own. It is used on cards, in narration and in Detective results.
- Presets: Beginner, Standard, Advanced, Mystery (random secret deck), Loner, Yakuza and Custom (a count for every role). Decks are validated: warnings are shown and impossible decks are blocked, never "fixed" silently.
- **Role guide:** the phone's Roles tab lists every role in the game with its card and what it does (every possible role in Mystery mode), so players can review the cards any time without revealing their own.

**Solo demo with practice bots.** Host a Mafia room, press **Add 5 practice bots** in the lobby (up to 15), join on your own phone, and open the big screen. Bots ready up, act at night, nominate and vote by themselves, so one person can run a whole game.

**Security model**
- The engine (`games/mafia/engine.js`) keeps public state (`G.pub`) and secrets (`G.sec`: roles, night actions, who voted for whom, private results) apart.
- The GM and the TV get views built from public state plus counts. Each phone gets only its own slice. Nothing secret is sent and then hidden with CSS.
- Separate socket rooms per audience. Each phone receives its own state; there is no shared channel carrying state.
- The host key and player tokens are stored hashed. Every action re-checks the session, the phase, eligibility and targets.
- Next requests carry a sequence number, so a double click advances once. Votes have a database uniqueness constraint (immutable record).
- Secrets live in a separate `mafia_secrets` table. Finished games are deleted after 7 days, and abandoned ones after 3.
- Games survive a server restart.

**Tech note:** the brief suggested Next.js, Supabase and Vercel. To keep everything in **one app on the existing Railway deployment** (one link, one QR flow, one database), Mafia runs inside the current Node, Express, Socket.IO and SQLite server. It adds no new dependencies apart from a font package. Validation is hand-written, tests use the built-in `node:test` plus Playwright, and the app is installable as a PWA (manifest plus a small service worker that never caches game data).

```bash
node --test tests/mafia-engine.test.js
```

```bash
BASE=http://localhost:3000 node tests/mafia-security.js
```

```bash
BASE=http://localhost:3000 node tests/mafia-e2e.js
```

```bash
BASE=http://localhost:3000 node tests/mafia-demo.js
```

---

# Find Someone Who… — Human Bingo with live rooms

A mingling bingo game for big groups. The host builds a card from fully editable categories, creates a room with a **short code (up to 5 letters/numbers)**, and puts the code and QR code on screen. Players join on their phones, find people who fit each square, add a name or photo, and call bingo when they complete a row, column or diagonal.

Tested with **300 and 600 simulated players in one room** (see *Scale* below).

## What's in it

**Host** (`/host`)
- **Customizable categories:** the four starter lists (Icebreakers, Team & work, Party, Classroom) are fully editable. You can rename them, change the card title, edit the squares, duplicate, delete, add new categories, restore the built-ins, and export or import them as a JSON file to use on another device. You can also save any squares you typed as a new category.
- Card size 3 × 3, 4 × 4 or 5 × 5, with an optional free center. If you add more squares than a card holds, every player gets a different shuffled card.
- **How to win:** **1 line** (any row, column or diagonal) or **Blackout** (fill the whole card). It locks when the game starts.
- **Party themes:** pick **General**, **Christmas**, **Fun activities**, **Team building**, **Youthful** or **Minimal**. Each theme has its own colors, fonts, card style and name-tag style, plus a different **big-screen layout**:
  - **Christmas:** centered festive layout, falling snow, gift-wrapped QR
  - **Fun activities:** QR on the right like a sticker, polaroid photos, confetti
  - **Team building:** dashboard with a header bar, side stats and numbered squares
  - **Youthful:** neon sticker collage with a giant code
  - **Minimal:** black and white, lots of whitespace

  You can change the theme at any time, even mid-game; every phone and the big screen restyle instantly.
- **Checking cards:** with **Check each finished card before it counts** on (the default), a finished card shows as **"needs your check."** You open it, look at the names and photos, then tap **✓ Confirm winner** or **✗ Not valid**. A rejected player is told to fix their card and is checked again when they finish. Places follow the order players finished. The big screen shows "Checking: Ana…" and only celebrates once you confirm.
- **End automatically after N winners** (e.g. 3 or 5, or Off). You can change this mid-game too. The game ends by itself once the first N finishers are confirmed; an earlier unchecked card keeps it open, so nobody is skipped.
- **Room codes:** you get a random 5-character code (no look-alike characters such as 0/O or 1/I), or you can type your own (1–5 letters/numbers).
- A live dashboard with the code, a QR code, the join link, player counts (joined/online), every player's progress, and the winners in the order the server received them. Tap any player to see their card **with their photos**, and tap a photo to enlarge it.
- **Photo wall:** the newest photos stream in live on the host page, each shown whole (never cropped).
- **Big-screen photo style** (changeable any time):
  - **Grid** (default for most themes): every photo shown whole.
  - **Scrolling photos**: whole photos glide across in one or two rows.
  - **🎄 Christmas tree** (default for the Christmas theme): photos hang as ornaments on a tree, 21 at a time, paging through the newest 120. A spotlight beside the tree shows each photo in full.
- **Download all photos (.zip):** one click saves every uploaded photo, named like `001-Ana-with-Ben-Has a pet.jpg`. Ending the game deletes the photos, so you get a reminder to download first, both on **End game** and when confirming the winner that triggers auto-stop.
- **Big screen** (**Open big screen** or **Copy big-screen link**): a separate full-screen page for the projector, with its own view-only link that can't control the game. It shows only audience-friendly content:
  - **Before the start:** a giant room code and QR code, the join address, the "how to win" rule, the player count, and a **"Just joined"** row. From 12 players on, **everyone's name scrolls in a marquee** along the bottom (1–3 rows, alternating directions, styled per theme; still for viewers who reduce motion). Tested with 500 names in every theme.
  - **During the game:** a full-screen **BINGO! / BLACKOUT!** celebration (with confetti) for every winner, the winners list, and the photo wall. The wall is an **auto-grid**: tiles are sized to fill the panel and every photo is shown **whole**, never cropped. When there are more photos than fit at a comfortable size, it pages through them every 8 seconds, so everyone's photo appears; a new photo jumps to the front. The host can switch photos on or off for the big screen; when off, the big-screen link can't load photos at all. A large "Late? Join" QR and code stay at the top for latecomers. With many winners, the list switches to two columns and ends with "+ N more winners".
  - **After the game:** "Game over!" with a winners podium.
  - Press **Full screen** (or the F key). The mouse cursor hides itself.
- **Start / End / Resume.** Players who join before the start wait on a "get ready" screen. Late arrivals get a card immediately.
- Squares stay editable in the lobby and lock when the game starts. You can remove players.
- **Printable paper cards** (**Print paper cards**): a preview page with **2 cards per A4** (half A4 each) or **4 per A4** (quarter A4).
  - Cards follow the party theme's fonts and motif with **one accent color** to save ink, and there's a **black & white** option.
  - Every card is shuffled differently and has a name line, the win rule, and a writing line in every square. Long questions shrink to fit.
  - Dashed cut lines show where to cut. Print at 100%.

**Players** (`/join/CODE`, or **Join with code** on the home page)
- **Long questions** always show in full: square text shrinks to fit (never below 10 px), and a row grows taller when it has to.
- **Photo first, then the name:** tapping an empty square opens the phone's camera/photo picker straight away, then the name box appears (already focused) with the photo shown. If they close the picker, they can still just type a name. Tapping a filled square opens it for checking or editing.
- Progress syncs to the server, so refreshing or losing signal doesn't lose the card. Changes made offline sync on reconnect.
- **Photos are a temporary session.** While the game runs, a smaller copy of each photo is uploaded so the host can see it. **Only the host and the player who took it can open it.** When the host presses **End game**, every uploaded photo is **deleted from the server**. Players keep the full-size originals on their own phones. As a safety net, an hourly sweep also deletes photos from rooms that ended or are older than a day.
- **Save card & photos:** creates one picture of the whole card (photos, names and the title) plus a captioned picture for each photo. Every photo appears **whole**, with the question above it and the name below it, never cropped. Players press and hold a picture to save it, which works on Android and iPhone, or use **Share** / **Download**, or just take a screenshot.
- Everyone sees the first 20 winners announced. Each player always sees their own place ("BINGO! You're #7").

## Run locally

Requires Node 22.5+ (uses the built-in `node:sqlite`).

```bash
npm install
npm start
```

Open http://localhost:3000. The terminal also prints this computer's Wi-Fi address (like `http://192.168.1.23:3000`).

**Hosting a party from your laptop (free):**
- Open the host page on the Wi-Fi address, not `localhost`. QR codes and join links use the address the host page is opened on, so phones can follow them.
- Phones must be on the same Wi-Fi. If Windows asks, allow Node through the firewall.
- Keep the laptop plugged in and awake for the whole event.
- Players on other networks or mobile data: run a free tunnel such as `cloudflared tunnel --url http://localhost:3000` and open the host page on the address it prints.
- Games and photos are stored in the `data` folder.

| Env var | Default | |
|---|---|---|
| `PORT` | 3000 | |
| `DATA_DIR` | `./data` | SQLite database (`bingo.db`) |
| `MAX_PLAYERS` | 600 | Per room |
| `ROOMS_PER_IP_PER_HOUR` | 40 | Room-creation limit per network |
| `PHOTO_BUDGET_MB` | 400 | Safety limit for all stored photos together. When it's reached, new photos stay on players' phones and the game carries on. |

## Deploy free on Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/glyndonsanders-it/bingo)

Sign in with GitHub, click **Deploy Blueprint**, and you get a free `https://party-console-xxxx.onrender.com` address (settings in `render.yaml`). No credit card is needed.
Free instances sleep after 15 minutes without visitors; the first visit after that takes about a minute, so open the site a few minutes before the event.
Saved rooms and photos reset when it sleeps or redeploys, and games in progress are fine while people are playing.

## Deploy on Railway

The repo includes a `Dockerfile` and `railway.json` (health check `/healthz`, single replica).

1. In Railway, open your service and go to **Settings → Source → Connect Repo**, then choose this repository. Every push to `main` redeploys.
2. Optional, but recommended: add a **Volume** mounted at `/data` so rooms survive redeploys.
3. Under **Settings → Networking**, the service's public domain is the address players use.

Keep **one replica**: rooms and live updates run in a single process. That process handles hundreds of players easily (see below).

## Scale

`tests/load-test.js` simulates a join rush (about 50 phones/second), a game start, and every player filling the whole card over about 40 seconds:

| Players | Joins | Cards dealt | Square saves (p95 / max) | Peak server memory |
|---|---|---|---|---|
| 300 (+1,800 photo uploads) | 300/300 | 59 ms | 3 ms / 16 ms (photos: 7 ms / 20 ms) | ~120 MB |
| 600 | 600/600 | 49 ms | 10 ms / 61 ms | — |

Photos are stored temporarily under `DATA_DIR/photos` (about 40–60 KB each: a 720 px copy, while the phone keeps the original) and deleted when each game ends.

**3 rooms × 500 players at the same time**, on one CPU core:
- 1,500 joins, 36,000 square saves and 1,500 host checks, with none failing.
- 99% of saves took under 0.1 s.
- Memory peaked at about 256 MB, under the 0.5 GB of Railway's Free plan.
- With 12,000 photos the 400 MB photo limit was reached. The extra photos stayed on phones and the games were unaffected.

The host dashboard and lobby counts are batched (at most a few updates per second), so a join rush doesn't flood phones.

```bash
BASE=http://localhost:3000 PLAYERS=300 node tests/load-test.js
```

```bash
BASE=http://localhost:3000 node tests/e2e.js
```

```bash
BASE=http://localhost:3000 node tests/themes.js
```

```bash
BASE=http://localhost:3000 node tests/wall.js
```

```bash
BASE=http://localhost:3000 node tests/long-text.js
```

```bash
BASE=http://localhost:3000 node tests/print.js
```

```bash
BASE=http://localhost:3000 node tests/marquee.js
```

The browser tests need `playwright`. They cover the full game flow, screenshots of every theme, the photo wall (no overlaps, whole photos, projector and iPad sizes, the zip download, saved pictures) and long questions on phones.
